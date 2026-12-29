// Loading and saving the family's data in Cloudflare's database (D1)

import { HttpError, currency } from './basket.js';

const TRIES = 6;

async function load(d1) {
  const [family, items, trips] = await d1.batch([
    d1.prepare('SELECT version, stores, settings, aliases FROM family WHERE id = 1'),
    d1.prepare('SELECT id, data FROM items ORDER BY rowid'),
    d1.prepare('SELECT id, data FROM trips ORDER BY rowid'),
  ]);
  const f = family.results[0];
  if (!f) throw new HttpError(503, 'Basket is not set up yet. Run "npm run setup".');
  const db = {
    version: f.version,
    items: items.results.map((r) => JSON.parse(r.data)),
    stores: JSON.parse(f.stores),
    trips: trips.results.map((r) => JSON.parse(r.data)),
    settings: { currency: currency(JSON.parse(f.settings).currency) },
    aliases: JSON.parse(f.aliases),
  };
  const before = {
    items: new Map(items.results.map((r) => [r.id, r.data])),
    trips: new Map(trips.results.map((r) => [r.id, r.data])),
  };
  return { db, before };
}

export const readAll = async (d1) => (await load(d1)).db;

// Save only what changed, all of it or nothing. Returns false if someone else saved first.
async function save(d1, db, before) {
  const work = [
    // When the version is no longer the one we read, this sets it to NULL. That isn't
    // allowed, so the database refuses the whole batch.
    d1.prepare(`UPDATE family SET version = CASE WHEN version = ?1 THEN ?1 + 1 END,
      stores = ?2, settings = ?3, aliases = ?4 WHERE id = 1`)
      .bind(db.version, JSON.stringify(db.stores), JSON.stringify(db.settings), JSON.stringify(db.aliases)),
  ];
  for (const table of ['items', 'trips']) {
    const kept = new Set(db[table].map((row) => row.id));
    const gone = [...before[table].keys()].filter((id) => !kept.has(id));
    const changed = db[table].filter((row) => before[table].get(row.id) !== JSON.stringify(row));
    if (gone.length) work.push(d1.prepare(`DELETE FROM ${table} WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(gone)));
    if (changed.length) {
      work.push(d1.prepare(`INSERT INTO ${table} (id, data)
        SELECT json_extract(value, '$.id'), json_extract(value, '$.data') FROM json_each(?) WHERE true
        ON CONFLICT (id) DO UPDATE SET data = excluded.data`)
        .bind(JSON.stringify(changed.map((row) => ({ id: row.id, data: JSON.stringify(row) })))));
    }
  }
  try {
    await d1.batch(work);
  } catch (err) {
    if (/NOT NULL constraint failed: family\.version/i.test(String(err.message) + String(err.cause?.message))) return false;
    throw err;
  }
  db.version++;
  return true;
}

// Read, change, save. If two people save at the same moment, the second one starts again
// from the newest data, so nobody's change is lost.
export async function update(d1, fn) {
  for (let i = 0; i < TRIES; i++) {
    const { db, before } = await load(d1);
    const status = fn(db);
    if (await save(d1, db, before)) return { status, db };
    await new Promise((done) => setTimeout(done, Math.random() * 60 * (i + 1)));
  }
  throw new HttpError(503, 'Basket is busy. Please try again.');
}
