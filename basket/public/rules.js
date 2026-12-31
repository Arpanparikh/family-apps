// The rules of Basket: what every change to the list and the history does.
// Works on plain data in memory. The server uses this (saving is in src/store.js), and so does the
// app (sync.js), to show a change straight away and to keep working without a connection.
// Both must get the same result, so ids and times come with the change.

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const isId = (v) => typeof v === 'string' && /^[\w-]{8,64}$/.test(v);
const isTime = (v) => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v);
const newId = (v) => (isId(v) ? v : crypto.randomUUID());

// Changes whenever the purchase does, to notice that someone else was first
export const stampOf = (trip) => trip.updatedAt || trip.createdAt;

export function str(v, max = 200) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

// Clean a list of store names, using the spelling already known, and give new ones a tab
function saveStores(db, list) {
  const out = [];
  for (const entry of (Array.isArray(list) ? list : []).slice(0, 30)) {
    const name = str(entry, 80);
    if (!name) continue;
    let known = db.stores.find((s) => s.toLowerCase() === name.toLowerCase());
    if (!known) { known = name; db.stores.push(name); }
    if (!out.includes(known)) out.push(known);
  }
  return out;
}

function isDate(v) {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v));
}

// A currency code like "EUR", or '' for plain numbers
export function currency(v) {
  return typeof v === 'string' && /^[A-Z]{3}$/.test(v) ? v : '';
}

function money(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

function cleanItem(input) {
  return {
    name: str(input.name, 100),
    qty: str(input.qty, 30),
    category: str(input.category, 40) || 'Other',
    price: money(input.price),
  };
}

// An item of a purchase; `raw` is how the receipt spelled it
function cleanTripItem(input) {
  const item = cleanItem(input || {});
  const raw = str(input?.raw, 100);
  return raw ? { ...item, raw } : item;
}

// Remember what receipt texts mean ("gv whl mlk" is "Milk"), newest last
function learnAliases(db, list) {
  for (const pair of (Array.isArray(list) ? list : []).slice(0, 300)) {
    const key = str(pair?.key, 100).toLowerCase(), name = str(pair?.name, 100);
    if (!key || !name) continue;
    db.aliases = db.aliases.filter(([k]) => k !== key);
    db.aliases.push([key, name]);
  }
  db.aliases = db.aliases.slice(-1000);
}

// Add items to a purchase that is already in History. An item with `replaces` is the same thing
// as the item at that position: what is new is filled in, what was known stays.
function mergeIntoTrip(trip, body, items, { at, strict, usedIds }) {
  if (body.base !== stampOf(trip)) {
    if (strict) throw new HttpError(409, 'That purchase was just changed on another device. Check it and save again.');
    // the positions may be wrong now, so go by name
    items = items.map(({ item }) => ({ item, replaces: trip.items.findIndex((i) => i.name.toLowerCase() === item.name.toLowerCase()) }));
  }
  const totalWasSum = trip.total === null || trip.total === tripTotal(null, trip.items);
  const used = new Set();
  const added = [];
  items.forEach(({ item, replaces }) => {
    const old = Number.isInteger(replaces) && !used.has(replaces) ? trip.items[replaces] : null;
    if (!old) { added.push(item); return; }
    used.add(replaces);
    trip.items[replaces] = {
      ...old, ...item,
      qty: item.qty || old.qty,
      category: item.category === 'Other' ? old.category : item.category,
      price: item.price ?? old.price,
    };
  });
  const removed = new Set((Array.isArray(body.removed) ? body.removed : []).filter((i) => !used.has(i)));
  trip.items = trip.items.filter((_, i) => !removed.has(i)).concat(added);
  if (isDate(body.date)) trip.date = body.date;
  if (body.kind === 'online' || body.kind === 'in-store') trip.kind = body.kind;
  const total = money(body.total);
  if (total !== null) trip.total = total;
  else if (totalWasSum) trip.total = tripTotal(null, trip.items);
  if (body.receipt) trip.receipt = true;
  if (usedIds.length) trip.listIds = [...(trip.listIds || []), ...usedIds];
  trip.updatedAt = at;
}

// Trip total: use the entered total, otherwise the sum of item prices (if any)
function tripTotal(total, items) {
  const t = money(total);
  if (t !== null) return t;
  const priced = items.filter((i) => i.price !== null);
  return priced.length ? money(priced.reduce((s, i) => s + i.price, 0)) : null;
}

// ---------- summary of History ----------

// Purchases are only loaded when someone looks at them. Everything that needs all of History (last prices,
// search, running low, totals per month) uses this instead. It's kept short, because it's sent to phones:
//   trips: purchase id -> [number, date, store, total, createdAt]
//   items: lower-case name -> { name, category, last, buys: [[purchase number, quantity, price]] }
export const emptySummary = () => ({ next: 1, trips: {}, items: {} });
const own = (o, key) => (Object.hasOwn(o, key) ? o[key] : undefined);

function dropTrip(summary, id) {
  const old = own(summary.trips, id);
  if (!old) return;
  delete summary.trips[id];
  const dates = new Map(Object.values(summary.trips).map(([n, date]) => [n, date]));
  for (const [key, item] of Object.entries(summary.items)) {
    const buys = item.buys.filter(([n]) => n !== old[0]);
    if (buys.length === item.buys.length) continue;
    if (!buys.length) { delete summary.items[key]; continue; }
    item.buys = buys;
    item.last = buys.map(([n]) => dates.get(n)).sort().at(-1);
  }
}

// Bring the summary up to date with one purchase. `trip` is empty when it was deleted.
export function noteTrip(summary, id, trip) {
  dropTrip(summary, id);
  if (!trip) return;
  const n = summary.next++;
  summary.trips[id] = [n, trip.date, trip.store, trip.total ?? null, trip.createdAt];
  for (const i of trip.items) {
    const key = i.name.toLowerCase();
    if (key === '__proto__') continue;
    const item = own(summary.items, key) || (summary.items[key] = { name: i.name, category: i.category, last: '', buys: [] });
    if (trip.date >= item.last) Object.assign(item, { name: i.name, category: i.category, last: trip.date });
    item.buys.push([n, i.qty || '', i.price ?? null]);
  }
}

export function summarize(trips) {
  const summary = emptySummary();
  trips.forEach((t) => noteTrip(summary, t.id, t));
  return summary;
}

// The purchases in the summary, newest first
export const listTrips = (summary) => Object.entries(summary.trips)
  .map(([id, [n, date, store, total, createdAt]]) => ({ id, n, date, store, total, createdAt }))
  .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));

// The purchases a change is about
export const tripsOf = ({ resource, itemId, body }) => (resource === 'trips' ? [itemId || body.id, body.mergeInto] : resource === 'undo' ? [body.trip?.id] : [])
  .filter((id) => typeof id === 'string');

// ---------- suggestions while typing ----------

const plain = (s) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

// What you may be typing, best first: names that start with it, then a word in them, then anywhere.
// Equally good ones: what you buy most. `items` are { name, count, lastDate }.
export function suggest(items, typed, max = 5) {
  const q = plain(typed.trim());
  if (!q) return [];
  return items.map((item) => {
    const name = plain(item.name), at = name.indexOf(q);
    const rank = at < 0 ? 9 : at === 0 ? 0 : /[^\p{L}\p{N}]/u.test(name[at - 1]) ? 1 : q.length > 1 ? 2 : 9;
    return { item, rank };
  }).filter((x) => x.rank < 9)
    .sort((a, b) => a.rank - b.rank || (b.item.count || 0) - (a.item.count || 0) || (b.item.lastDate || '').localeCompare(a.item.lastDate || '') || a.item.name.localeCompare(b.item.name))
    .slice(0, max).map((x) => x.item);
}

// ---------- running low ----------

const DAY = 86400000;
const median = (list) => {
  const s = [...list].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const addDays = (day, n) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);

// Things you buy regularly and are probably about to run out of, most urgent first.
// `quiet` is what not to mention: item -> until which day, or 'never'. `skip` is what's on the list.
export function runningLow(summary, { day, quiet = {}, skip = new Set() }) {
  const from = addDays(day, -365);
  const dates = new Map(Object.values(summary.trips).map(([n, date]) => [n, date]));
  const out = [];
  for (const [key, { name, buys }] of Object.entries(summary.items)) {
    const bought = [...new Set(buys.map(([n]) => dates.get(n)))].filter((d) => d >= from && d <= day).sort();
    if (bought.length < 3 || skip.has(key) || quiet[key] >= day) continue; // 'never' comes after every date
    const days = bought.map((d) => Date.parse(d) / DAY);
    const gaps = days.slice(1).map((d, i) => d - days[i]).slice(-6);
    const every = Math.round(median(gaps));
    const ago = Date.parse(day) / DAY - days.at(-1);
    const regular = median(gaps.map((g) => Math.abs(g - every))) <= every / 2;
    const soon = ago >= every - Math.max(1, Math.round(every / 10));
    const stopped = ago > every * 2 + 7; // you don't seem to buy it any more
    if (every >= 2 && regular && soon && !stopped) out.push({ key, name, last: bought.at(-1), every, ago });
  }
  return out.sort((a, b) => b.ago / b.every - a.ago / a.every || a.name.localeCompare(b.name));
}

// Don't mention an item until a day, 'never', or '' to mention it again
function setQuiet(settings, { name, until } = {}, today) {
  const key = str(name, 100).toLowerCase();
  if (!key) return;
  const left = Object.entries(settings.quiet || {}).filter(([k, v]) => k !== key && v >= today);
  if (until === 'never' || isDate(until)) left.push([key, until]);
  if (left.length) settings.quiet = Object.fromEntries(left.slice(-500));
  else delete settings.quiet;
}

// ---------- notifications ----------

// Each device chooses what it wants: title, explanation, on at first
export const NOTICES = {
  added: ['Added to the list', 'When someone else adds things. Sent after a minute or two, as one message', true],
  shopping: ['Going shopping', 'When someone says they’re going to a store', true],
  bought: ['Purchases', 'When someone else saves a purchase', false],
  low: ['Running low', 'Things you’ll probably need soon, once a day at most', true],
  joined: ['New device', 'When a device joins the family', true],
};

// ---------- undo ----------

function restoredItem(db, input) {
  const { price, ...item } = cleanItem(input);
  return {
    id: input.id,
    ...item,
    stores: saveStores(db, input.stores),
    note: str(input.note, 200),
    addedBy: str(input.addedBy, 40),
    addedAt: isTime(input.addedAt) ? input.addedAt : '',
    checked: Boolean(input.checked),
    checkedBy: str(input.checkedBy, 40),
  };
}

function restoredTrip(input, at) {
  const items = (Array.isArray(input.items) ? input.items : []).map(cleanTripItem).filter((i) => i.name);
  const listIds = (Array.isArray(input.listIds) ? input.listIds : []).filter(isId);
  return {
    id: input.id,
    date: isDate(input.date) ? input.date : at.slice(0, 10),
    store: str(input.store, 80),
    total: money(input.total),
    kind: input.kind === 'online' ? 'online' : 'in-store',
    note: str(input.note, 300),
    items,
    createdBy: str(input.createdBy, 40),
    createdAt: isTime(input.createdAt) ? input.createdAt : at,
    ...(input.receipt ? { receipt: true } : {}),
    ...(listIds.length ? { listIds } : {}),
    ...(isTime(input.updatedAt) ? { updatedAt: input.updatedAt } : {}),
  };
}

// Put things back as they were. `items` return to the list. `trip` is { id, stamp, before }: the purchase
// gets its old contents back, or goes away if it didn't exist before. `stamp` is how the change left it.
function undo(db, { items, trip }, at) {
  if (trip) {
    const i = db.trips.findIndex((t) => t.id === trip.id);
    if ((i < 0 ? '' : stampOf(db.trips[i])) !== (trip.stamp || '')) {
      throw new HttpError(409, "That purchase was changed on another device, so this can't be undone");
    }
    const before = isId(trip.before?.id) ? [restoredTrip(trip.before, at)] : [];
    if (i < 0) db.trips.push(...before);
    else db.trips.splice(i, 1, ...before);
  }
  for (const item of Array.isArray(items) ? items : []) {
    if (!isId(item?.id) || !str(item.name, 100)) continue;
    const there = db.items.some((i) => i.id === item.id
      || (!i.checked && !item.checked && i.name.toLowerCase() === str(item.name, 100).toLowerCase()));
    const bought = db.trips.some((t) => t.listIds?.includes(item.id)); // someone else saved it as bought
    if (!there && !bought) db.items.push(restoredItem(db, item));
  }
}

// ---------- saved lists ----------

function cleanList(db, body, id) {
  const name = str(body.name, 60);
  if (!name) throw new HttpError(400, 'Give the list a name');
  if (db.lists.some((l) => l.id !== id && l.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, `There already is a list called ${name}`);
  const seen = new Set();
  const items = (Array.isArray(body.items) ? body.items : []).map((i) => {
    const { price, ...item } = cleanItem(i || {});
    const stores = [...new Set((Array.isArray(i?.stores) ? i.stores : []).map((s) => str(s, 80)).filter(Boolean))].slice(0, 30);
    return { ...item, stores };
  }).filter((i) => i.name && !seen.has(i.name.toLowerCase()) && seen.add(i.name.toLowerCase())).slice(0, 100);
  if (!items.length) throw new HttpError(400, 'Add at least one item');
  return { name, items };
}

function changeLists(db, { method, itemId, body, at }) {
  db.lists ||= []; // a copy from before version 1.7
  if (method === 'POST' && !itemId) {
    if (db.lists.some((l) => l.id === body.id)) return 200;
    if (db.lists.length >= 50) throw new HttpError(400, 'There are too many saved lists. Delete one first.');
    db.lists.push({ id: newId(body.id), ...cleanList(db, body), updatedAt: at });
    return 201;
  }
  const list = db.lists.find((l) => l.id === itemId);
  if (method === 'DELETE') {
    db.lists = db.lists.filter((l) => l !== list);
    return 200;
  }
  if (method !== 'PATCH') throw new HttpError(404, 'Not found');
  if (!list) throw new HttpError(404, 'That list was deleted');
  if (body.base !== list.updatedAt) throw new HttpError(409, 'That list was changed on another device. Check it and edit it again.');
  Object.assign(list, cleanList(db, body, itemId), { updatedAt: at });
  return 200;
}

// ---------- changes ----------

// Two people added the same thing: it's one item, so later changes to `from` are meant for `to`
export function redirect(change, from, to) {
  if (change.itemId === from) change.itemId = to;
  const rows = change.resource === 'trips' && change.body?.items;
  if (Array.isArray(rows)) rows.forEach((row) => { if (row?.listId === from) row.listId = to; });
}

// Apply one change to `db` and return the HTTP status. `by` is the name of whoever does it, `at` is when.
// `sameAs(from, to)` is called when a new item turns out to be on the list already.
export function change(db, todo, sameAs = () => {}) {
  if (todo.resource === 'trips' && todo.method === 'POST') todo = { ...todo, body: { ...todo.body, id: newId(todo.body.id) } };
  const status = apply(db, todo, sameAs);
  if (db.summary) for (const id of tripsOf(todo)) noteTrip(db.summary, id, db.trips.find((t) => t.id === id));
  return status;
}

function apply(db, { method, resource, itemId, body, by, at }, sameAs) {
  if (!isTime(at)) at = new Date().toISOString();

  if (resource === 'undo' && method === 'POST') {
    undo(db, body, at);
    return 200;
  }

  if (resource === 'lists') return changeLists(db, { method, itemId, body, at });

  // Settings shared by the whole family
  if (resource === 'settings' && method === 'PATCH') {
    if ('currency' in body) db.settings.currency = currency(body.currency);
    if ('quiet' in body) setQuiet(db.settings, body.quiet || {}, at.slice(0, 10));
    return 200;
  }

  // The store tabs
  if (resource === 'stores') {
    const name = str(body.name, 80);
    if (!name) throw new HttpError(400, 'Store name is required');
    if (method === 'POST') {
      saveStores(db, [name]);
      return 201;
    }
    if (method === 'DELETE') {
      const same = (s) => s.toLowerCase() === name.toLowerCase();
      if (db.items.some((i) => i.stores.some(same))) throw new HttpError(409, `There are still items for ${name} on the list`);
      db.stores = db.stores.filter((s) => !same(s));
      return 200;
    }
  }

  if (resource === 'items') {
    if (method === 'POST' && !itemId) {
      const { price, ...item } = cleanItem(body);
      if (!item.name) throw new HttpError(400, 'Item name is required');
      if (isId(body.id) && db.items.some((i) => i.id === body.id)) return 200;
      const dupe = db.items.find((i) => !i.checked && i.name.toLowerCase() === item.name.toLowerCase());
      const wanted = Array.isArray(body.stores) ? body.stores : [body.store];
      if (dupe) {
        if (isId(body.id)) sameAs(body.id, dupe.id);
        // Same item for another store: it stays one item, now for both stores
        const stores = dupe.stores.length ? saveStores(db, [...dupe.stores, ...wanted]) : [];
        if (stores.length === dupe.stores.length) {
          throw new HttpError(409, `"${dupe.name}" is already on the list (for ${dupe.stores.join(', ') || 'any store'})`);
        }
        dupe.stores = stores;
        if (item.qty && !dupe.qty) dupe.qty = item.qty;
        return 200;
      }
      db.items.push({
        id: newId(body.id),
        ...item,
        stores: saveStores(db, wanted),
        note: str(body.note, 200),
        addedBy: by,
        addedAt: at,
        checked: false,
        checkedBy: '',
      });
      return 201;
    }

    const item = db.items.find((i) => i.id === itemId);
    if (!item) throw new HttpError(404, "It's no longer on the list, so this wasn't saved");

    if (method === 'PATCH') {
      if ('name' in body) {
        const name = str(body.name, 100);
        if (!name) throw new HttpError(400, 'Item name is required');
        item.name = name;
      }
      if ('qty' in body) item.qty = str(body.qty, 30);
      if ('category' in body) item.category = str(body.category, 40) || 'Other';
      if ('note' in body) item.note = str(body.note, 200);
      if ('stores' in body) item.stores = saveStores(db, body.stores);
      if ('checked' in body) {
        item.checked = Boolean(body.checked);
        item.checkedBy = item.checked ? by : '';
      }
      return 200;
    }

    if (method === 'DELETE') {
      db.items = db.items.filter((i) => i.id !== itemId);
      return 200;
    }
  }

  if (resource === 'trips') {
    if (method === 'POST' && !itemId) {
      const store = str(body.store, 80);
      if (!store) throw new HttpError(400, 'Store is required');
      const date = [body.date, body.day].find(isDate) || at.slice(0, 10);

      let tripItems;
      let usedIds = [];
      if (body.fromList) {
        // "Done shopping": move all checked items from the list into history
        // optionally only some of them (e.g. just the items for the store you're in)
        const only = Array.isArray(body.itemIds) ? new Set(body.itemIds) : null;
        const checked = db.items.filter((i) => i.checked && (!only || only.has(i.id)));
        if (!checked.length) throw new HttpError(400, 'No items are ticked off');
        usedIds = checked.map((i) => i.id);
        const prices = body.prices && typeof body.prices === 'object' ? body.prices : {};
        tripItems = checked.map(({ id: itemId, name, qty, category }) => ({ name, qty, category, price: money(prices[itemId]) }));
      } else {
        // Manually logged purchase (e.g. an online order)
        // or one read from a receipt. Both can take items off the list and be added to a
        // purchase that's already there (mergeInto).
        // A receipt is checked on screen first, so it's refused when something changed meanwhile (listIds).
        // "Clear bought items" may be sent hours later, so it makes the best of it (listId on each item).
        const strict = Boolean(body.receipt || body.listIds);
        let rows = (Array.isArray(body.items) ? body.items : [])
          .slice(0, 300)
          .map((i) => ({ item: cleanTripItem(i), replaces: i?.replaces, listId: i?.listId }))
          .filter((r) => r.item.name);
        if (!rows.length) throw new HttpError(400, 'Add at least one item');
        usedIds = Array.isArray(body.listIds) ? body.listIds : [];
        if (usedIds.some((listId) => !db.items.some((i) => i.id === listId))) {
          throw new HttpError(409, 'The list was just changed on another device. Check the items and save again.');
        }
        if (!strict) {
          // someone else already saved these as bought
          rows = rows.filter((r) => !r.listId || db.items.some((i) => i.id === r.listId) || !db.trips.some((t) => t.listIds?.includes(r.listId)));
          if (!rows.length) return 200;
          usedIds = rows.map((r) => r.listId).filter(isId);
        }
        const trip = body.mergeInto && db.trips.find((t) => t.id === body.mergeInto);
        if (body.mergeInto && !trip && strict) throw new HttpError(409, 'That purchase was deleted. Check the items and save again.');
        if (trip) {
          mergeIntoTrip(trip, body, rows, { at, strict, usedIds });
          learnAliases(db, body.aliases);
          db.items = db.items.filter((i) => !usedIds.includes(i.id));
          return 200;
        }
        tripItems = rows.map((r) => r.item);
        learnAliases(db, body.aliases);
      }

      db.trips.push({
        id: newId(body.id),
        date,
        store,
        total: tripTotal(body.total, tripItems),
        kind: body.kind === 'online' ? 'online' : 'in-store',
        note: str(body.note, 300),
        items: tripItems,
        createdBy: by,
        createdAt: at,
        ...(body.receipt ? { receipt: true } : {}),
        ...(usedIds.length ? { listIds: usedIds } : {}), // what it took off the list
      });
      db.items = db.items.filter((i) => !usedIds.includes(i.id));
      return 201;
    }

    if (method === 'PATCH' && itemId) {
      // Edit a past purchase. `items` replaces all of its items
      const trip = db.trips.find((t) => t.id === itemId);
      if (!trip) throw new HttpError(404, 'That purchase was deleted');
      const store = 'store' in body ? str(body.store, 80) : trip.store;
      if (!store) throw new HttpError(400, 'Store is required');
      if (Array.isArray(body.items)) {
        if (body.base !== stampOf(trip)) throw new HttpError(409, 'That purchase was changed on another device. Check it and edit it again.');
        const items = body.items.slice(0, 300).map(cleanTripItem).filter((i) => i.name);
        if (!items.length) throw new HttpError(400, 'Add at least one item');
        trip.items = items;
        learnAliases(db, body.aliases);
      } else if (Array.isArray(body.prices)) { // sent by versions before 1.4
        trip.items.forEach((it, i) => { if (i < body.prices.length) it.price = money(body.prices[i]); });
      }
      trip.store = store;
      if (body.kind === 'online' || body.kind === 'in-store') trip.kind = body.kind;
      if (isDate(body.date)) trip.date = body.date;
      if ('total' in body) trip.total = tripTotal(body.total, trip.items);
      trip.updatedAt = at;
      return 200;
    }

    if (method === 'DELETE' && itemId) {
      const before = db.trips.length;
      db.trips = db.trips.filter((t) => t.id !== itemId);
      if (db.trips.length === before) throw new HttpError(404, 'Purchase not found');
      return 200;
    }
  }

  throw new HttpError(404, 'Not found');
}
