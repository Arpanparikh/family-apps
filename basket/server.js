// Basket - family shopping list & purchase history
// Zero-dependency Node.js server: serves the PWA and a small JSON API.
// Data is stored in ./data/db.json

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const dgram = require('dgram');
const { createAuth } = require('./auth');
const { version: APP_VERSION } = require('./package.json');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const MAX_BODY = 200 * 1024;

// ---------- storage ----------

function loadDb() {
  try {
    const db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    return {
      version: Number(db.version) || 0,
      items: Array.isArray(db.items) ? db.items : [],
      stores: Array.isArray(db.stores) ? db.stores : [], // the store tabs
      trips: Array.isArray(db.trips) ? db.trips : [],
      settings: { currency: currency(db.settings?.currency) },
      aliases: Array.isArray(db.aliases) ? db.aliases : [], // [receipt text, your name for it]
    };
  } catch (err) {
    if (err.code !== 'ENOENT') {
      // Keep a copy of an unreadable file instead of silently overwriting it
      const backup = DB_FILE + '.corrupt-' + Date.now();
      try { fs.copyFileSync(DB_FILE, backup); } catch {}
      console.error(`Could not read ${DB_FILE} (${err.message}). Backed up to ${backup}.`);
    }
    return { version: 0, items: [], stores: [], trips: [], settings: { currency: '' }, aliases: [] };
  }
}

const db = loadDb();

// An item can be for several stores (none = any store). Older data had a single `store`.
for (const item of db.items) {
  if (!Array.isArray(item.stores)) item.stores = item.store ? [item.store] : [];
  delete item.store;
  item.stores = saveStores(item.stores);
}

const auth = createAuth(DATA_DIR);

function saveDb() {
  db.version++;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

// ---------- helpers ----------

const id = () => crypto.randomUUID();
const now = () => new Date().toISOString();

function str(v, max = 200) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

// Clean a list of store names, using the spelling already known, and give new ones a tab
function saveStores(list) {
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
function currency(v) {
  return typeof v === 'string' && /^[A-Z]{3}$/.test(v) ? v : '';
}

function money(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

function send(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

const state = () => ({ version: db.version, items: db.items, stores: db.stores, trips: db.trips, settings: db.settings, aliases: db.aliases });

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new HttpError(413, 'Request too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new HttpError(400, 'Invalid JSON')); }
    });
    req.on('error', reject);
  });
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
function learnAliases(list) {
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

// This computer's address on the Wi-Fi, for invite links created on the computer itself
// (where the browser only knows "localhost"). Connecting a UDP socket sends nothing;
// it just makes the system pick the network it would use.
function homeUrl() {
  return new Promise((resolve) => {
    const done = (ip) => resolve(ip ? `http://${ip}:${PORT}` : '');
    const fallback = () => {
      const all = Object.values(os.networkInterfaces()).flat();
      done(all.find((a) => a && a.family === 'IPv4' && !a.internal)?.address);
    };
    const sock = dgram.createSocket('udp4');
    sock.on('error', () => { sock.close(); fallback(); });
    sock.connect(53, '8.8.8.8', () => { const { address } = sock.address(); sock.close(); done(address); });
  });
}

// ---------- API ----------

// Joining, your own session, and managing the family's devices
async function handleAccess(req, res, device, resource, action, targetId) {
  const route = [req.method, resource, action].filter(Boolean).join(' ');

  if (route === 'GET session') {
    auth.renew(req, res);
    return send(res, 200, { name: device.name, appVersion: APP_VERSION });
  }
  if (route === 'PATCH session') {
    const name = str((await readBody(req))?.name, 40);
    if (!name) throw new HttpError(400, 'Please enter your name');
    auth.rename(device, name);
    return send(res, 200, { name });
  }
  if (route === 'DELETE session') {
    auth.leave(req, res, device);
    return send(res, 200, {});
  }

  const family = () => ({ code: auth.code(), devices: auth.devices(device) });
  if (route === 'GET family') return send(res, 200, family());
  if (route === 'POST family code') {
    auth.resetCode();
    return send(res, 200, family());
  }
  if (route === 'POST family invite') {
    return send(res, 201, { ...auth.createInvite(), homeUrl: await homeUrl() });
  }
  if (route === 'DELETE family devices') {
    if (targetId === device.id) throw new HttpError(400, 'Use "Sign out" for this device');
    if (!auth.removeDevice(targetId)) throw new HttpError(404, 'Device not found');
    return send(res, 200, family());
  }
  throw new HttpError(404, 'Not found');
}

async function handleJoin(req, res) {
  const body = (await readBody(req)) || {};
  const name = str(body.name, 40);
  if (!name) throw new HttpError(400, 'Please enter your name');
  const problem = auth.checkEntry(req, { invite: str(body.invite), code: str(body.code) });
  if (problem) throw new HttpError(problem.status, problem.message);
  auth.addDevice(req, res, name);
  send(res, 201, { name });
}

async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', resource, id?]
  const [, resource, itemId] = parts;
  const method = req.method;

  if (resource === 'join' && method === 'POST') return handleJoin(req, res);

  // Everything below is only for devices that have joined
  const device = auth.identify(req, res);
  if (!device) throw new HttpError(401, 'This device has not joined yet');
  if (resource === 'session' || resource === 'family') {
    return handleAccess(req, res, device, resource, parts[2], parts[3]);
  }

  if (resource === 'state' && method === 'GET') {
    return send(res, 200, state());
  }

  // Settings shared by the whole family
  if (resource === 'settings' && method === 'PATCH') {
    const body = (await readBody(req)) || {};
    if ('currency' in body) db.settings.currency = currency(body.currency);
    saveDb();
    return send(res, 200, state());
  }

  // The store tabs
  if (resource === 'stores') {
    const { name: given } = (await readBody(req)) || {};
    const name = str(given, 80);
    if (!name) throw new HttpError(400, 'Store name is required');
    if (method === 'POST') {
      saveStores([name]);
      saveDb();
      return send(res, 201, state());
    }
    if (method === 'DELETE') {
      const same = (s) => s.toLowerCase() === name.toLowerCase();
      if (db.items.some((i) => i.stores.some(same))) throw new HttpError(409, `There are still items for ${name} on the list`);
      db.stores = db.stores.filter((s) => !same(s));
      saveDb();
      return send(res, 200, state());
    }
  }

  if (resource === 'items') {
    if (method === 'POST' && !itemId) {
      const body = await readBody(req);
      const { price, ...item } = cleanItem(body);
      if (!item.name) throw new HttpError(400, 'Item name is required');
      const dupe = db.items.find((i) => !i.checked && i.name.toLowerCase() === item.name.toLowerCase());
      const wanted = Array.isArray(body.stores) ? body.stores : [body.store];
      if (dupe) {
        // Same item for another store: it stays one item, now for both stores
        const stores = dupe.stores.length ? saveStores([...dupe.stores, ...wanted]) : [];
        if (stores.length === dupe.stores.length) {
          throw new HttpError(409, `"${dupe.name}" is already on the list (for ${dupe.stores.join(', ') || 'any store'})`);
        }
        dupe.stores = stores;
        if (item.qty && !dupe.qty) dupe.qty = item.qty;
        saveDb();
        return send(res, 200, state());
      }
      db.items.push({
        id: id(),
        ...item,
        stores: saveStores(wanted),
        note: str(body.note, 200),
        addedBy: device.name,
        addedAt: now(),
        checked: false,
        checkedBy: '',
      });
      saveDb();
      return send(res, 201, state());
    }

    const item = db.items.find((i) => i.id === itemId);
    if (!item) throw new HttpError(404, 'Item not found');

    if (method === 'PATCH') {
      const body = await readBody(req);
      if ('name' in body) {
        const name = str(body.name, 100);
        if (!name) throw new HttpError(400, 'Item name is required');
        item.name = name;
      }
      if ('qty' in body) item.qty = str(body.qty, 30);
      if ('category' in body) item.category = str(body.category, 40) || 'Other';
      if ('note' in body) item.note = str(body.note, 200);
      if ('stores' in body) item.stores = saveStores(body.stores);
      if ('checked' in body) {
        item.checked = Boolean(body.checked);
        item.checkedBy = item.checked ? device.name : '';
      }
      saveDb();
      return send(res, 200, state());
    }

    if (method === 'DELETE') {
      db.items = db.items.filter((i) => i.id !== itemId);
      saveDb();
      return send(res, 200, state());
    }
  }

  if (resource === 'trips') {
    if (method === 'POST' && !itemId) {
      const body = await readBody(req);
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
          learnAliases(body.aliases);
          db.items = db.items.filter((i) => !usedIds.includes(i.id));
          saveDb();
          return send(res, 200, state());
        }
        tripItems = rows.map((r) => r.item);
        learnAliases(body.aliases);
      }

      db.trips.push({
        id: id(),
        date,
        store,
        total: tripTotal(body.total, tripItems),
        kind: body.kind === 'online' ? 'online' : 'in-store',
        note: str(body.note, 300),
        items: tripItems,
        createdBy: device.name,
        createdAt: now(),
        ...(body.receipt ? { receipt: true } : {}),
      });
      db.items = db.items.filter((i) => !usedIds.includes(i.id));
      saveDb();
      return send(res, 201, state());
    }

    if (method === 'PATCH' && itemId) {
      // Edit a past purchase: store, date, total and per-item prices
      const trip = db.trips.find((t) => t.id === itemId);
      if (!trip) throw new HttpError(404, 'Purchase not found');
      const body = await readBody(req);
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
      saveDb();
      return send(res, 200, state());
    }

    if (method === 'DELETE' && itemId) {
      const before = db.trips.length;
      db.trips = db.trips.filter((t) => t.id !== itemId);
      if (db.trips.length === before) throw new HttpError(404, 'Purchase not found');
      saveDb();
      return send(res, 200, state());
    }
  }

  throw new HttpError(404, 'Not found');
}

// ---------- static files ----------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function serveStatic(req, res, url) {
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { rel = '/'; }
  if (rel === '/') rel = '/index.html';
  const file = path.join(PUBLIC_DIR, path.normalize(rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }

  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      // the receipt-reading libraries are big and don't change
      'Cache-Control': rel.startsWith('/vendor/') ? 'public, max-age=2592000' : 'no-cache',
    });
    res.end(data);
  });
}

// ---------- server ----------

const server = http.createServer(async (req, res) => {
  let url;
  try { url = new URL(req.url, 'http://localhost'); }
  catch { res.writeHead(400); return res.end(); } // a malformed address must not stop the server
  if (url.pathname.startsWith('/api/')) {
    try {
      await handleApi(req, res, url);
    } catch (err) {
      const status = err.status || 500;
      if (status === 500) console.error(err);
      if (!res.headersSent) send(res, status, { error: status === 500 ? 'Server error' : err.message });
    }
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  serveStatic(req, res, url);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n  Basket is running!\n');
  console.log(`  On this computer:   http://localhost:${PORT}`);
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal) console.log(`  On your Wi-Fi:      http://${a.address}:${PORT}`);
    }
  }
  console.log(`\n  Family code:        ${auth.code()}   (enter it once on each device)`);
  console.log(`\n  Data file: ${DB_FILE}`);
  console.log('  Press Ctrl+C to stop.\n');
});
