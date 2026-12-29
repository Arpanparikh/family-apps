// The rules of Basket: what every change to the list and the history does.
// Works on plain data in memory; reading and saving it is in store.js.

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const id = () => crypto.randomUUID();
const now = () => new Date().toISOString();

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
function mergeIntoTrip(trip, body, items) {
  if (body.base !== (trip.updatedAt || trip.createdAt)) {
    throw new HttpError(409, 'That purchase was just changed on another device. Check it and save again.');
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
  trip.updatedAt = now();
}

// Trip total: use the entered total, otherwise the sum of item prices (if any)
function tripTotal(total, items) {
  const t = money(total);
  if (t !== null) return t;
  const priced = items.filter((i) => i.price !== null);
  return priced.length ? money(priced.reduce((s, i) => s + i.price, 0)) : null;
}

// Apply one request to `db` and return the HTTP status. `by` is the name of whoever does it.
export function change(db, { method, resource, itemId, body, by }) {
  // Settings shared by the whole family
  if (resource === 'settings' && method === 'PATCH') {
    if ('currency' in body) db.settings.currency = currency(body.currency);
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
      const dupe = db.items.find((i) => !i.checked && i.name.toLowerCase() === item.name.toLowerCase());
      const wanted = Array.isArray(body.stores) ? body.stores : [body.store];
      if (dupe) {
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
        id: id(),
        ...item,
        stores: saveStores(db, wanted),
        note: str(body.note, 200),
        addedBy: by,
        addedAt: now(),
        checked: false,
        checkedBy: '',
      });
      return 201;
    }

    const item = db.items.find((i) => i.id === itemId);
    if (!item) throw new HttpError(404, 'Item not found');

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
      const date = isDate(body.date) ? body.date : now().slice(0, 10);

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
        // or one read from a receipt, which can also take items off the list (listIds)
        // and be added to a purchase that's already there (mergeInto)
        const rows = (Array.isArray(body.items) ? body.items : [])
          .slice(0, 300)
          .map((i) => ({ item: cleanTripItem(i), replaces: i?.replaces }))
          .filter((r) => r.item.name);
        if (!rows.length) throw new HttpError(400, 'Add at least one item');
        usedIds = Array.isArray(body.listIds) ? body.listIds : [];
        if (usedIds.some((listId) => !db.items.some((i) => i.id === listId))) {
          throw new HttpError(409, 'The list was just changed on another device. Check the items and save again.');
        }
        if (body.mergeInto) {
          const trip = db.trips.find((t) => t.id === body.mergeInto);
          if (!trip) throw new HttpError(409, 'That purchase was deleted. Check the items and save again.');
          mergeIntoTrip(trip, body, rows);
          learnAliases(db, body.aliases);
          db.items = db.items.filter((i) => !usedIds.includes(i.id));
          return 200;
        }
        tripItems = rows.map((r) => r.item);
        learnAliases(db, body.aliases);
      }

      db.trips.push({
        id: id(),
        date,
        store,
        total: tripTotal(body.total, tripItems),
        kind: body.kind === 'online' ? 'online' : 'in-store',
        note: str(body.note, 300),
        items: tripItems,
        createdBy: by,
        createdAt: now(),
        ...(body.receipt ? { receipt: true } : {}),
      });
      db.items = db.items.filter((i) => !usedIds.includes(i.id));
      return 201;
    }

    if (method === 'PATCH' && itemId) {
      // Edit a past purchase: store, date, total and per-item prices
      const trip = db.trips.find((t) => t.id === itemId);
      if (!trip) throw new HttpError(404, 'Purchase not found');
      if ('store' in body) {
        const store = str(body.store, 80);
        if (!store) throw new HttpError(400, 'Store is required');
        trip.store = store;
      }
      if ('date' in body && isDate(body.date)) trip.date = body.date;
      if (Array.isArray(body.prices)) {
        trip.items.forEach((it, i) => { if (i < body.prices.length) it.price = money(body.prices[i]); });
      }
      if ('total' in body) trip.total = tripTotal(body.total, trip.items);
      trip.updatedAt = now();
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
