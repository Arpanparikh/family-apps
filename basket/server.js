// Basket - family shopping list & purchase history
// Zero-dependency Node.js server: serves the PWA and a small JSON API.
// Data is stored in ./data/db.json

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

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
      trips: Array.isArray(db.trips) ? db.trips : [],
    };
  } catch (err) {
    if (err.code !== 'ENOENT') {
      // Keep a copy of an unreadable file instead of silently overwriting it
      const backup = DB_FILE + '.corrupt-' + Date.now();
      try { fs.copyFileSync(DB_FILE, backup); } catch {}
      console.error(`Could not read ${DB_FILE} (${err.message}). Backed up to ${backup}.`);
    }
    return { version: 0, items: [], trips: [] };
  }
}

const db = loadDb();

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

function isDate(v) {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v));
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

const state = () => ({ version: db.version, items: db.items, trips: db.trips });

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

// Trip total: use the entered total, otherwise the sum of item prices (if any)
function tripTotal(total, items) {
  const t = money(total);
  if (t !== null) return t;
  const priced = items.filter((i) => i.price !== null);
  return priced.length ? money(priced.reduce((s, i) => s + i.price, 0)) : null;
}

// ---------- API ----------

async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', resource, id?]
  const [, resource, itemId] = parts;
  const method = req.method;

  if (resource === 'state' && method === 'GET') {
    return send(res, 200, state());
  }

  if (resource === 'items') {
    if (method === 'POST' && !itemId) {
      const body = await readBody(req);
      const { price, ...item } = cleanItem(body);
      if (!item.name) throw new HttpError(400, 'Item name is required');
      const dupe = db.items.find((i) => !i.checked && i.name.toLowerCase() === item.name.toLowerCase());
      if (dupe) throw new HttpError(409, `"${dupe.name}" is already on the list` + (dupe.store ? ` (for ${dupe.store})` : ''));
      db.items.push({
        id: id(),
        ...item,
        store: str(body.store, 80),
        note: str(body.note, 200),
        addedBy: str(body.by, 40),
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
      if ('store' in body) item.store = str(body.store, 80);
      if ('checked' in body) {
        item.checked = Boolean(body.checked);
        item.checkedBy = item.checked ? str(body.by, 40) : '';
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
        tripItems = (Array.isArray(body.items) ? body.items : [])
          .slice(0, 300)
          .map(cleanItem)
          .filter((i) => i.name);
        if (!tripItems.length) throw new HttpError(400, 'Add at least one item');
      }

      db.trips.push({
        id: id(),
        date,
        store,
        total: tripTotal(body.total, tripItems),
        kind: body.kind === 'online' ? 'online' : 'in-store',
        note: str(body.note, 300),
        items: tripItems,
        createdBy: str(body.by, 40),
        createdAt: now(),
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
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

// ---------- server ----------

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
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
  console.log(`\n  Data file: ${DB_FILE}`);
  console.log('  Press Ctrl+C to stop.\n');
});
