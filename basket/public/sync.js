'use strict';
// Talks to the server and keeps a copy on this device. A change is applied here first, so it shows at
// once, and waits in a queue until the server has it. That also makes everything but importing
// receipts work without a connection.
//
//   server   what the server last sent
//   waiting  changes it doesn't have yet
//   state    the two together (in app.js): this is what's on screen

const Sync = (() => {
  const COPY = 'basket.copy', WAITING = 'basket.waiting', PROBLEMS = 'basket.problems';
  const MAX_SEND = 100, MAX_BYTES = 500 * 1024;

  const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
  }

  class Offline extends Error { constructor() { super("Can't reach Basket. Check your connection."); } }

  // Goes up when a copy from an older version of the app can't be continued. Then everything is fetched once.
  const FORMAT = 3, LAST_GOOD = 2;

  const saved = read(COPY, null);
  let server = saved && { ...saved.data || saved };
  let stale = Boolean(saved) && !(saved.format >= LAST_GOOD);
  let busy = 0;
  let asked = 0, used = Date.now(), failed = 0;
  for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => { used = Date.now(); }, { passive: true });
  let unsure = null; // a direct change that was sent, but whose answer never came
  const sameIds = new Map(); // new items that turned out to be on the list already

  // Read from storage every time: Basket can be open in two tabs
  const waiting = () => read(WAITING, []);
  function setWaiting(list) {
    if (write(WAITING, list)) return true;
    localStorage.removeItem(COPY); // make room: the copy can be fetched again, changes can't
    return write(WAITING, list);
  }

  // ---------- requests ----------

  // Plain request: returns the answer or throws. A 401 means this device hasn't joined
  // (or was removed), so the join screen takes over.
  async function request(method, path, body, wait = 20000) {
    let res, data;
    try {
      res = await fetch('/api/' + path, {
        method,
        cache: 'no-store',
        signal: AbortSignal.timeout(wait),
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined,
      });
      data = await res.json(); // the sign-in page of a shop's Wi-Fi isn't JSON
    } catch {
      setOnline(false);
      throw new Offline();
    }
    setOnline(true);
    checkVersion(res.headers.get('X-Version'));
    if (res.status === 401) showJoin();
    if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
    return data;
  }

  // Something newer was published since this page was opened
  function checkVersion(theirs) {
    if (globalThis.VERSION && theirs && theirs !== VERSION) $('#update').classList.remove('hidden');
  }

  // One at a time, so an old answer can't arrive after a newer one
  let line = Promise.resolve();
  function inLine(fn) {
    busy++;
    const mine = line.then(fn).finally(() => { busy--; });
    line = mine.catch(() => {});
    return mine;
  }

  // ---------- what's on screen ----------

  // The server's data with the waiting changes on top
  function rebuild() {
    const next = structuredClone(server);
    for (const c of waiting()) {
      try { Rules.change(next, { ...c, by: me }); } catch { /* the server decides, and says so */ }
    }
    // usually the server agrees with what's already shown
    const content = (s) => JSON.stringify({ ...s, version: 0, summary: Object.keys(s.summary.trips).sort() });
    if (state.version >= 0 && content(next) === content(state)) state.version = next.version;
    else applyState(next);
    showStatus();
  }

  // The server sends what changed since our version, or to begin with: the list, the summary and the newest purchases
  function receive({ since, removed, ...data }) {
    used = Date.now(); // someone is busy: more may follow
    if (since !== undefined) {
      data.summary = server.summary;
      removed.forEach((id) => Rules.noteTrip(data.summary, id));
      data.trips.forEach((t) => Rules.noteTrip(data.summary, t.id, t));
      const gone = new Set(removed), fresh = new Map(data.trips.map((t) => [t.id, t]));
      const kept = server.trips.filter((t) => fresh.has(t.id) || !gone.has(t.id)).map((t) => {
        const now = fresh.get(t.id) || t;
        fresh.delete(t.id);
        return now;
      });
      data.trips = [...kept, ...fresh.values()];
    }
    server = data;
    stale = false;
    keepCopy();
  }
  const keepCopy = () => write(COPY, { format: FORMAT, data: server }) || localStorage.removeItem(COPY);
  const have = () => (server && !stale ? server.version : undefined);

  // ---------- sending ----------

  function nextBatch(limit) {
    const batch = [];
    let size = 0;
    for (const c of waiting().slice(0, limit)) {
      size += new Blob([JSON.stringify(c)]).size;
      if (batch.length && size > MAX_BYTES) break;
      batch.push(c);
    }
    return batch;
  }

  // Refused, but there's nothing to tell: it's already gone, or already on the list
  const harmless = (c, { status }) => c.resource === 'items' && (
    (status === 404 && (c.method === 'DELETE' || Object.keys(c.body).join() === 'checked')) || (status === 409 && c.method === 'POST'));

  function finish(batch, results) {
    const handled = new Set(batch.map((c) => c.id));
    const left = waiting().filter((c) => !handled.has(c.id));
    for (const { same } of results) {
      if (!same) continue;
      sameIds.set(...same);
      left.forEach((c) => Rules.redirect(c, ...same));
    }
    setWaiting(left);
    const byId = new Map(batch.map((c) => [c.id, c]));
    const bad = results.filter((r) => r.error && !harmless(byId.get(r.id), r))
      .map((r) => `${byId.get(r.id).label ? byId.get(r.id).label + ': ' : ''}${r.error}`);
    if (bad.length) write(PROBLEMS, [...read(PROBLEMS, []), ...bad].slice(-10));
  }

  // Gives back true if the server sent its newest data along
  async function sendWaiting() {
    let limit = MAX_SEND, news = false;
    for (let batch; (batch = nextBatch(limit)).length;) {
      let data;
      try {
        data = await request('POST', 'changes', { changes: batch, since: have(), recent: true });
      } catch (err) {
        if (err.status !== 400 && err.status !== 413) throw err; // not the change's fault: try again later
        // find the one it's about, so it can't hold up the rest
        if (batch.length > 1) { limit = 1; continue; }
        finish(batch, [{ id: batch[0].id, status: err.status, error: err.message }]);
        continue;
      }
      if (joining) return true;
      receive(data.state);
      finish(batch, data.results);
      news = true;
    }
    return news;
  }

  async function pull() {
    // send the version we have: if nothing changed, the answer is tiny
    const data = await request('GET', 'state?recent=1' + (have() === undefined ? '' : '&since=' + have()));
    if (!joining && Array.isArray(data.items)) receive(data);
  }

  // Load purchases that aren't on this device yet. Gives back true if there were any
  const tried = new Map();
  async function need(ids) {
    if (!server) return false;
    const there = new Set(server.trips.map((t) => t.id));
    const missing = ids.filter((id) => !there.has(id) && Object.hasOwn(server.summary.trips, id) && !(Date.now() - tried.get(id) < 10000));
    if (!missing.length) return false;
    missing.forEach((id) => tried.set(id, Date.now()));
    try {
      return await inLine(async () => {
        for (let i = 0; i < missing.length; i += 50) {
          const { trips } = await request('GET', 'trips?ids=' + missing.slice(i, i + 50).join(','));
          if (joining || !server) return false;
          const now = new Set(server.trips.map((t) => t.id));
          server.trips.push(...trips.filter((t) => !now.has(t.id) && Object.hasOwn(server.summary.trips, t.id)));
        }
        keepCopy();
        rebuild();
        return true;
      });
    } catch {
      missing.forEach((id) => tried.delete(id)); // tried again when there's a connection
      return false;
    }
  }

  // How long to wait before asking for news again. Every question counts for the free plan, so ask less
  // often when nobody touches Basket and nothing happens, like on a laptop that's left open, or when it fails.
  function pace() {
    const still = Date.now() - used;
    const usual = still < 60000 ? 4000 : still < 600000 ? 20000 : 60000;
    return Math.max(usual, failed ? Math.min(30000, 4000 * 2 ** failed) : 0);
  }

  // Send what's waiting, then look for news
  let planned = null;
  function sync() {
    if (joining) return Promise.resolve();
    if (planned) return planned;
    const plan = planned = inLine(async () => {
      planned = null;
      try {
        if (!await sendWaiting() && !joining) await pull();
        failed = 0;
      } catch (err) {
        failed++;
        if (!err.status && !(err instanceof Offline)) console.error(err);
      }
      if (!joining && server) rebuild();
      showStatus();
    });
    return plan;
  }

  // ---------- changes ----------

  function makeChange(method, path, body, v = server.version) {
    const [resource, itemId] = path.split('/');
    const about = itemId && state[resource]?.find((x) => x.id === itemId);
    const isNew = method === 'POST' && !itemId && ['items', 'trips', 'lists'].includes(resource);
    const c = {
      id: crypto.randomUUID(), at: new Date().toISOString(), v, method, resource, ...(itemId ? { itemId } : {}),
      body: { ...(isNew ? { id: crypto.randomUUID() } : {}), ...body },
      label: body.name || body.store || about?.name || about?.store || '',
    };
    sameIds.forEach((to, from) => Rules.redirect(c, from, to));
    return c;
  }

  // Change the list or history. Returns the change, or null if it isn't possible (and says why).
  async function api(method, path, body = {}, v = undefined) {
    if (!server) { toast("Your list hasn't loaded yet", true); return null; }
    const c = makeChange(method, path, body, v);
    try {
      Rules.change(state, { ...c, by: me });
    } catch (err) {
      toast(err.message, true);
      return null;
    }
    if (!setWaiting([...waiting(), c])) {
      toast('This device has no storage left for Basket', true);
      rebuild();
      return null;
    }
    applyState(state);
    showStatus();
    sync();
    return c;
  }

  // The same, but only once the server has agreed. For receipts, which are checked against
  // the newest list and history.
  async function direct(method, path, body) {
    await sync();
    const key = JSON.stringify([method, path, body]);
    // the same thing again after a lost answer: the server may have it already
    const c = unsure?.key === key ? unsure.c : makeChange(method, path, body);
    unsure = null;
    try {
      return await inLine(async () => {
        if (waiting().length) throw new Offline();
        let data;
        try {
          data = await request('POST', 'changes', { changes: [c], since: have(), recent: true });
        } catch (err) {
          if (!err.status || err.status >= 500) unsure = { key, c };
          throw err;
        }
        if (joining) return null;
        receive(data.state);
        rebuild();
        if (data.results[0].error) throw Object.assign(new Error(data.results[0].error), { status: data.results[0].status });
        return c;
      });
    } catch (err) {
      if (err.status !== 401) toast(err.message, true);
      return null;
    }
  }

  // ---------- undo ----------

  // Call before a change with what it's going to touch. Gives a function that puts it back:
  // pass it the id of the purchase if that's new.
  function remember({ itemIds = [], tripId = '' }) {
    const v = server?.version; // what others did after this matters when it's undone
    const items = structuredClone(state.items.filter((i) => itemIds.includes(i.id)));
    const before = structuredClone(state.trips.find((t) => t.id === tripId) || null);
    return (newTripId = '') => {
      const id = tripId || newTripId;
      const after = state.trips.find((t) => t.id === id);
      const trip = id ? { trip: { id, before, stamp: after ? Rules.stampOf(after) : '' } } : {};
      return () => api('POST', 'undo', { items, ...trip }, v).then((ok) => ok && toast('Undone'));
    };
  }

  // ---------- status ----------

  function showStatus() {
    const n = waiting().length;
    $('#sync-status').textContent = online ? '' : `Offline${n ? ` · ${n} to send` : ''}`;
    const problems = read(PROBLEMS, []);
    $('#problems').classList.toggle('hidden', !problems.length);
    $('#problems-list').innerHTML = problems.map((p) => `<li>${esc(p)}</li>`).join('');
  }

  function setOnline(value) {
    if (online === value) return;
    online = value;
    showStatus();
    render(); // "loading" or "no connection", and purchases that couldn't be loaded
  }

  return {
    request, api, direct, sync, remember, need,
    waiting: () => waiting().length,
    // Show the copy from last time, before asking the server
    start() {
      // a copy from before version 1.6 has all purchases
      if (server) { server.summary ||= Rules.summarize(server.trips); rebuild(); }
      $('#problems-ok').addEventListener('click', () => { localStorage.removeItem(PROBLEMS); showStatus(); });
      window.addEventListener('storage', (e) => {
        if ((e.key === WAITING || e.key === PROBLEMS) && server && !joining) rebuild();
      });
      showStatus();
    },
    // Called every few seconds while Basket is on screen
    poll(now = false) {
      if (busy || (!now && Date.now() - asked < pace() - 500)) return;
      asked = Date.now();
      sync();
    },
    // Nothing stays readable on a device that was signed out or removed
    forget() {
      server = unsure = null;
      [COPY, WAITING, PROBLEMS].forEach((key) => localStorage.removeItem(key));
      showStatus();
    },
  };
})();

const { request, api } = Sync;
