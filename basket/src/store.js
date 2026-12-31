// Loading and saving the family's data in Cloudflare's database (D1)

import { HttpError, change, currency, listTrips, redirect, summarize, tripsOf } from '../public/rules.js';

const TRIES = 6;
const EVERYTHING = -1;
const PAGE = 10; // purchases to start with; the rest is loaded when someone wants to see it
const MAX_PAGE = 50;

const tripsById = (d1, ids) => d1.prepare('SELECT data FROM trips WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids));

// All of History in short. Made from all purchases once, and kept up to date from then on.
export async function readSummary(d1) {
  for (let i = 0; i < TRIES; i++) {
    const row = await d1.prepare('SELECT data FROM summary WHERE id = 1').first();
    if (row) return JSON.parse(row.data);
    const [family, trips] = await d1.batch([d1.prepare('SELECT version FROM family WHERE id = 1'), d1.prepare('SELECT data FROM trips')]);
    const { version } = family.results[0] || {};
    // not if someone changed something in between
    await d1.prepare(`INSERT INTO summary (id, data) SELECT 1, ?1 WHERE (SELECT version FROM family WHERE id = 1) = ?2 ON CONFLICT (id) DO NOTHING`)
      .bind(JSON.stringify(summarize(trips.results.map((r) => JSON.parse(r.data)))), version ?? 0).run();
    if (version === undefined) break;
  }
  throw new HttpError(503, 'Basket is busy or not set up yet. Please try again.');
}

// Purchases are only read when needed: those changed after version `from`, and those in `tripIds`.
// The free plan counts every row that's read, and History keeps growing.
async function load(d1, { from = EVERYTHING, tripIds = [], changeIds = [], withSummary = false } = {}) {
  const [family, items, newTrips, namedTrips, removed, summary, handled] = await d1.batch([
    d1.prepare('SELECT version, stores, settings, aliases, lists FROM family WHERE id = 1'),
    d1.prepare('SELECT id, data FROM items ORDER BY rowid'),
    // two simple lookups: combined or sorted, the database reads the whole table after all
    from === EVERYTHING ? d1.prepare('SELECT rowid AS n, id, data, ver FROM trips')
      : d1.prepare('SELECT rowid AS n, id, data, ver FROM trips WHERE ver > ?').bind(from),
    d1.prepare('SELECT rowid AS n, id, data, ver FROM trips WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(from === EVERYTHING ? [] : tripIds)),
    d1.prepare('SELECT id, ver FROM removed WHERE ver > ?').bind(from === EVERYTHING ? Number.MAX_SAFE_INTEGER : from),
    d1.prepare('SELECT data FROM summary WHERE id = ?').bind(withSummary ? 1 : 0),
    ...(changeIds.length ? [d1.prepare('SELECT id, result FROM changes WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(changeIds))] : []),
  ]);
  const f = family.results[0];
  if (!f) throw new HttpError(503, 'Basket is not set up yet. Run "npm run setup".');
  // an older backup was put back: what the phone has may not be right any more
  if (from > f.version && from !== Number.MAX_SAFE_INTEGER) return load(d1, { changeIds, withSummary });
  const settings = JSON.parse(f.settings);
  const trips = [...new Map([...newTrips.results, ...namedTrips.results].map((r) => [r.id, r])).values()].sort((a, b) => a.n - b.n);
  const db = {
    version: f.version,
    items: items.results.map((r) => JSON.parse(r.data)),
    stores: JSON.parse(f.stores),
    trips: trips.map((r) => JSON.parse(r.data)),
    settings: { currency: currency(settings.currency), ...(settings.quiet ? { quiet: settings.quiet } : {}) },
    aliases: JSON.parse(f.aliases),
    lists: JSON.parse(f.lists),
    ...(summary.results[0] ? { summary: JSON.parse(summary.results[0].data) } : {}),
  };
  return {
    db,
    all: from === EVERYTHING,
    before: {
      summary: summary.results[0]?.data,
      items: new Map(items.results.map((r) => [r.id, r.data])),
      trips: new Map(trips.map((r) => [r.id, r.data])),
    },
    tripVersions: new Map(trips.map((r) => [r.id, r.ver])),
    removed: removed.results,
    handled: new Map((handled?.results || []).map((r) => [r.id, JSON.parse(r.result)])),
  };
}

export const readAll = async (d1) => (await load(d1)).db;

// What a phone that has version `since` doesn't have yet. The list is short, so that's always complete.
function newsFor(since, { db, all, tripVersions, removed }) {
  const { summary, ...rest } = db; // phones keep their own up to date
  if (all) return rest;
  return {
    ...rest,
    since,
    trips: db.trips.filter((t) => tripVersions.get(t.id) > since),
    removed: removed.filter((r) => r.ver > since).map((r) => r.id),
  };
}

export async function readSince(d1, since, recent = false) {
  const data = await load(d1, { from: since });
  return data.all && recent ? readRecent(d1) : newsFor(since, data);
}

// For a device that has nothing yet: the list, the summary and the newest purchases
export async function readRecent(d1) {
  await readSummary(d1); // makes it if needed
  const { db } = await load(d1, { from: Number.MAX_SAFE_INTEGER, withSummary: true });
  const ids = listTrips(db.summary).slice(0, PAGE).map((t) => t.id);
  return { ...db, trips: await readTrips(d1, ids) };
}

export const readTrips = async (d1, ids) => (ids.length ? (await tripsById(d1, ids.slice(0, MAX_PAGE)).all()).results : []).map((r) => JSON.parse(r.data));

// Save only what changed, all of it or nothing. Returns false if someone else saved first.
async function save(d1, { db, before, tripVersions, removed }, results, news, device) {
  const version = db.version + 1;
  const work = [
    // When the version is no longer the one we read, this sets it to NULL. That isn't
    // allowed, so the database refuses the whole batch.
    d1.prepare(`UPDATE family SET version = CASE WHEN version = ?1 THEN ?1 + 1 END,
      stores = ?2, settings = ?3, aliases = ?4, lists = ?5 WHERE id = 1`)
      .bind(db.version, JSON.stringify(db.stores), JSON.stringify(db.settings), JSON.stringify(db.aliases), JSON.stringify(db.lists)),
    d1.prepare(`INSERT INTO changes (id, result, at)
      SELECT json_extract(value, '$.id'), json_extract(value, '$.result'), ?2 FROM json_each(?1)`)
      .bind(JSON.stringify(results.map((r) => ({ id: r.id, result: JSON.stringify(r) }))), Date.now()),
  ];
  for (const table of ['items', 'trips']) {
    const isTrips = table === 'trips';
    const kept = new Set(db[table].map((row) => row.id));
    const gone = [...before[table].keys()].filter((id) => !kept.has(id));
    const changed = db[table].filter((row) => before[table].get(row.id) !== JSON.stringify(row));
    if (gone.length) {
      work.push(d1.prepare(`DELETE FROM ${table} WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(gone)));
      if (isTrips) {
        work.push(d1.prepare(`INSERT INTO removed (id, ver) SELECT value, ?2 FROM json_each(?1) WHERE true
          ON CONFLICT (id) DO UPDATE SET ver = excluded.ver`).bind(JSON.stringify(gone), version));
        removed.push(...gone.map((id) => ({ id, ver: version })));
      }
    }
    if (changed.length) {
      const rows = JSON.stringify(changed.map((row) => ({ id: row.id, data: JSON.stringify(row) })));
      work.push(isTrips
        ? d1.prepare(`INSERT INTO trips (id, data, ver)
            SELECT json_extract(value, '$.id'), json_extract(value, '$.data'), ?2 FROM json_each(?1) WHERE true
            ON CONFLICT (id) DO UPDATE SET data = excluded.data, ver = excluded.ver`).bind(rows, version)
        : d1.prepare(`INSERT INTO items (id, data)
            SELECT json_extract(value, '$.id'), json_extract(value, '$.data') FROM json_each(?) WHERE true
            ON CONFLICT (id) DO UPDATE SET data = excluded.data`).bind(rows));
      if (isTrips) changed.forEach((t) => tripVersions.set(t.id, version));
    }
  }
  const summary = JSON.stringify(db.summary);
  if (summary !== before.summary) work.push(d1.prepare('UPDATE summary SET data = ? WHERE id = 1').bind(summary));
  // only if there's another device to tell
  if (news.length) {
    work.push(d1.prepare(`INSERT INTO news (ref, kind, device_id, name, at)
      SELECT json_extract(value, '$.ref'), json_extract(value, '$.kind'), ?2, ?3, ?4 FROM json_each(?1)
      WHERE EXISTS (SELECT 1 FROM push WHERE device_id <> ?2) ON CONFLICT (ref) DO NOTHING`)
      .bind(JSON.stringify(news), device.id, device.name, Date.now()));
  }
  try {
    await d1.batch(work);
  } catch (err) {
    if (/NOT NULL constraint failed: family\.version/i.test(String(err.message) + String(err.cause?.message))) return false;
    throw err;
  }
  db.version = version;
  return true;
}

// Apply changes in order. Each gets a result: { id, status }, with `error` if it was refused, and
// `same: [from, to]` if a new item was on the list already. A refused change doesn't stop the others.
function run(db, list, handled, by) {
  const fresh = [], news = [];
  const moved = [];
  const results = list.map((entry) => {
    let result = handled.get(entry.id);
    if (!result) {
      const todo = structuredClone(entry);
      moved.forEach(([from, to]) => redirect(todo, from, to));
      result = { id: entry.id };
      try {
        result.status = change(db, { ...todo, by }, (from, to) => { result.same = [from, to]; });
      } catch (err) {
        if (!err.status) console.error(err);
        Object.assign(result, { status: err.status || 500, error: err.status ? err.message : 'Server error' });
      }
      fresh.push(result);
      // new on the list, or a new purchase
      const kind = { items: 'added', trips: 'bought' }[todo.resource];
      if (result.status === 201 && kind && todo.body.id) news.push({ kind, ref: todo.body.id });
    }
    if (result.same) moved.push(result.same);
    return result;
  });
  return { results, fresh, news };
}

// Read, change, save. If two people save at the same moment, the second one starts again
// from the newest data, so nobody's change is lost.
// `since` is the version the phone has: it gets what's new. Without it, it gets the newest purchases
// (`recent`), or everything if the app is older than version 1.6.
export async function applyChanges(d1, list, by, { since = EVERYTHING, recent = false, deviceId = '' } = {}) {
  // A change was made looking at version `v`. What others bought since then matters for it.
  const from = Math.min(since === EVERYTHING && recent ? Infinity : since, ...list.map((c) => (Number.isInteger(c.v) && c.v >= 0 ? c.v : EVERYTHING)));
  const need = { from, tripIds: list.flatMap(tripsOf), changeIds: list.map((c) => c.id), withSummary: list.some((c) => tripsOf(c).length || c.resource === 'trips') };
  if (need.withSummary) await readSummary(d1); // makes it if needed
  for (let i = 0; i < TRIES; i++) {
    const data = await load(d1, need);
    const { results, fresh, news } = run(data.db, list, data.handled, by);
    if (!fresh.length || await save(d1, data, fresh, news, { id: deviceId, name: by })) {
      return { results, state: recent && (data.all || since === EVERYTHING) ? await readRecent(d1) : newsFor(since, data) };
    }
    await new Promise((done) => setTimeout(done, Math.random() * 60 * (i + 1)));
  }
  throw new HttpError(503, 'Basket is busy. Please try again.');
}
