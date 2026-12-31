// Talks to the server and keeps a copy on the phone, so the app opens at once and
// transactions can be added without a connection.

import { addMonths, adjustTotals, monthOf, tally, today, usedMonths } from './calc.js';
import { forgetPush } from './push.js';

const STATE = 'budget.state', WAITING = 'budget.waiting';
const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };

export class Offline extends Error { constructor() { super('No connection. Try again when you are online.'); } }
export class SignedOut extends Error { constructor() { super('You are signed out. Sign in again.'); } }

// Goes up when the server sends something new. A copy saved by an older version of the app
// is still shown, but everything is fetched again.
const FORMAT = 4;
// `transactions` are the ones on this device: all from month `from` on, those of `months`, and all of `goals`.
// `totals` has the sums of every month, also of those that aren't loaded.
let server = read(STATE, null);
if (server?.format === 3) server = { ...server, notes: [], version: '' };
else if (server && server.format !== FORMAT) {
  const spent = server.transactions.filter((t) => t.kind === 'expense').map((t) => t.date).sort();
  server = { goals: [], notes: [], ...server, totals: tally(server.transactions), first: spent[0] || '', from: '0000-00', months: [], goalsLoaded: [], version: '' };
}
// Transactions that aren't saved on the server yet. Usually one at a time, a split receipt has several.
let waiting = read(WAITING, []).map((w) => (w.txs ? w : { ...w, key: w.tx.id, txs: [w.tx], gone: [] }));
let listener = () => {};
let merged = null;

export const store = {
  signedOut: false,
  offline: false,
  update: false, // something newer was published since this page was opened
  onChange(fn) { listener = fn; },
  get waiting() { return waiting; },
  // What the server has, plus what is still waiting to be sent
  get state() {
    if (!server) return null;
    if (!merged) {
      const ids = new Set(waiting.flatMap((w) => [...w.txs.map((t) => t.id), ...w.gone]));
      const known = new Map(server.transactions.map((t) => [t.id, t]));
      const mine = waiting.flatMap((w) => w.txs.map((t, i) => ({ person_id: server.me, split_id: '', created_at: w.rev - i, ...(w.split ? { person_id: known.get(t.id)?.person_id || server.me } : known.get(t.id)), ...t, waiting: true, error: w.error })));
      // the sums, with what is waiting
      const old = server.transactions.filter((t) => ids.has(t.id));
      const spent = mine.filter((t) => t.kind === 'expense').map((t) => t.date);
      merged = {
        ...server,
        totals: waiting.length ? adjustTotals(server.totals, old, mine) : server.totals,
        first: [server.first, ...spent].filter(Boolean).sort()[0] || '',
        transactions: [...mine, ...server.transactions.filter((t) => !ids.has(t.id))]
          .sort((a, b) => (a.date === b.date ? b.created_at - a.created_at : a.date < b.date ? 1 : -1)),
      };
    }
    return merged;
  },
};

function changed() { merged = null; listener(); }

export async function api(path, body, wait = 20000) {
  let response, data;
  try {
    response = await fetch(`/api/${path}`, {
      method: body ? 'POST' : 'GET', cache: 'no-store', signal: AbortSignal.timeout(wait),
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    data = await response.json();
  } catch {
    store.offline = true;
    throw new Offline();
  }
  store.offline = false;
  const version = response.headers.get('X-Version');
  if (globalThis.VERSION && version && version !== globalThis.VERSION && !store.update) { store.update = true; setTimeout(changed); }
  if (response.status === 401) {
    store.signedOut = true;
    throw new SignedOut();
  }
  if (!response.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { status: response.status });
  return data;
}

// ---------- Getting the newest data

let generation = 0; // goes up when signing out, so late answers are dropped
export async function pull() {
  const born = generation, since = server?.version ?? '';
  const data = await api(`state?today=${today()}&since=${since}`);
  if (born !== generation || data.same) return false;
  if (data.since === undefined) {
    if (server?.version && server.version > data.version && since !== server.version) return false; // a newer answer was first
    server = { ...data, format: FORMAT, months: [], goalsLoaded: [] };
  } else if (server?.version !== data.since) return data.version > (server?.version || 0) ? pull() : false; // another answer came first: get the rest
  else add(data);
  write(STATE, server);
  merged = null;
  return true;
}

// Only what changed
function add({ since, removed, transactions, totals, notes, ...rest }) {
  const gone = new Set([...removed, ...transactions.map((t) => t.id)]), key = (r) => `${r.month} ${r.kind} ${r.item}`, changed = new Set(totals.map(key));
  const noteKey = (r) => `${r.key}\n${r.kind}\n${r.item}`, newNotes = new Set(notes.map(noteKey));
  server = {
    ...server, ...rest,
    transactions: [...server.transactions.filter((t) => !gone.has(t.id)), ...transactions],
    totals: [...server.totals.filter((r) => !changed.has(key(r))), ...totals],
    notes: [...server.notes.filter((r) => !newNotes.has(noteKey(r))), ...notes],
  };
}

// ---------- Older months

const loading = new Map(); // what's being loaded: key -> promise
const failed = new Set();
const isLoaded = (month) => month >= server.from || server.months.includes(month) || !server.totals.some((r) => r.month === month && r.n > 0);

function fetchOlder(key, query, done) {
  if (loading.has(key)) return loading.get(key);
  const work = (async () => {
    try {
      for (let i = 0; i < 3; i++) {
        const born = generation, version = server.version;
        const { transactions } = await api(`transactions?${query}`);
        if (born !== generation) return false;
        if (version !== server.version) continue; // something may have been deleted meanwhile
        const known = new Set(server.transactions.map((t) => t.id));
        server = { ...server, transactions: [...server.transactions, ...transactions.filter((t) => !known.has(t.id))] };
        done();
        write(STATE, server);
        return true;
      }
    } catch { /* tried again when there's a connection */ }
    failed.add(key);
    return false;
  })().finally(() => { loading.delete(key); changed(); });
  loading.set(key, work);
  return work;
}

// Makes sure the transactions of these months are on this device
export async function loadMonths(from, to) {
  const missing = usedMonths(server.totals).filter((m) => m >= from && m <= to && !isLoaded(m));
  if (!missing.length) return true;
  return fetchOlder(`${missing[0]} ${missing.at(-1)}`, `from=${missing[0]}&to=${missing.at(-1)}`, () => { server.months = [...server.months, ...missing]; });
}
export async function loadGoal(goal) {
  if (!server.goals.some((g) => g.id === goal) || server.goalsLoaded.includes(goal)) return true;
  return fetchOlder(goal, `goal=${encodeURIComponent(goal)}`, () => { server.goalsLoaded = [...server.goalsLoaded, goal]; });
}
// For drawing a screen: 'ready', 'loading' or 'offline'. The screen is drawn again when it's there.
export function monthsState(...months) {
  const missing = months.filter((m) => !isLoaded(m)).sort();
  if (!missing.length) return 'ready';
  if (failed.has(`${missing[0]} ${missing.at(-1)}`)) return 'offline';
  loadMonths(missing[0], missing.at(-1));
  return 'loading';
}
// The newest month that isn't on this device, or undefined when everything is
export const nextOlder = () => usedMonths(server.totals).filter((m) => !isLoaded(m)).at(-1);
export const oldestUsed = () => usedMonths(server.totals)[0] || monthOf(today());
export const loadAll = async () => {
  for (let m; (m = nextOlder());) if (!await loadMonths(addMonths(m, -11), m)) throw new Offline();
};

// ---------- How often to look

// Every question counts for the free plan of Cloudflare, so ask less often when nobody touches the app
let used = Date.now(), asked = 0, failures = 0;
export const touched = () => { used = Date.now(); };
export function isTime() {
  const still = Date.now() - used, usual = still < 120000 ? 20000 : still < 600000 ? 60000 : 300000;
  return Date.now() - asked >= Math.max(usual, failures ? Math.min(300000, 20000 * 2 ** failures) : 0) - 1000;
}

let syncing = null, again = false;
export function sync() {
  if (syncing) { again = true; return syncing; }
  syncing = (async () => {
    const before = store.offline, out = store.signedOut;
    let news = false;
    asked = Date.now();
    do {
      again = false;
      try {
        news = await send() || news;
        news = await pull() || news;
        failures = 0;
        if (failed.size) { failed.clear(); news = true; }
      } catch { failures++; /* shown as offline or signed out */ }
    } while (again && !store.offline && !store.signedOut);
    syncing = null;
    if (news || before !== store.offline || out !== store.signedOut) changed();
  })();
  return syncing;
}

async function send() {
  let sent = false;
  for (const entry of waiting.filter((w) => !w.error)) {
    const current = () => waiting.find((w) => w.rev === entry.rev);
    const [first] = entry.txs;
    try {
      await api('change', entry.split ? { op: 'saveSplit', today: today(), id: entry.key, date: first.date, note: first.note, parts: entry.txs }
        : { op: 'saveTransaction', today: today(), ...first, repeat: entry.repeat });
    } catch (e) {
      if (!e.status || e.status >= 500) throw e; // not the transaction's fault: try again later
      if (current()) current().error = e.message;
      write(WAITING, waiting);
      sent = true;
      continue;
    }
    // get the saved version first, so the transaction doesn't disappear for a moment
    await pull(); // if this fails it's simply sent again later, which does no harm
    waiting = waiting.filter((w) => w.rev !== entry.rev);
    write(WAITING, waiting);
    sent = true;
  }
  return sent;
}

// ---------- Changes

// Shown straight away, sent as soon as possible
function enqueue(entry) {
  const ids = new Set([...entry.txs.map((t) => t.id), ...entry.gone]);
  const old = waiting.filter((w) => w.key === entry.key || w.txs.some((t) => ids.has(t.id)));
  const next = [...waiting.filter((w) => !old.includes(w)), { ...entry, repeat: entry.repeat || (!entry.split && old.find((w) => w.repeat)?.repeat) || false, rev: Date.now() + Math.random() }];
  if (!write(WAITING, next)) throw new Error('This phone has no storage left for the app.');
  waiting = next;
  changed();
  sync();
}
export const saveTransaction = (tx, repeat = false) => enqueue({ key: tx.id, txs: [tx], gone: [], repeat });

// The parts of one receipt. With one part left it's an ordinary expense.
export function saveSplit(key, parts) {
  const gone = store.state.transactions.filter((t) => t.split_id === key && !parts.some((p) => p.id === t.id)).map((t) => t.id);
  enqueue({ key, split: true, txs: parts.map((p) => ({ ...p, kind: 'expense', goal_id: null, split_id: parts.length > 1 ? key : '' })), gone });
}

// A part of a split receipt takes the whole receipt with it. Gives back a function that undoes it.
export async function deleteTransaction(tx) {
  const mine = (t) => t.id === tx.id || (tx.split_id && t.split_id === tx.split_id);
  const gone = store.state.transactions.filter(mine).map(({ waiting: _, error, ...t }) => t);
  const onlyHere = waiting.some((w) => w.txs.some(mine)) && !server.transactions.some(mine);
  if (syncing) await syncing;
  if (!onlyHere || server.transactions.some(mine)) await api('change', { op: tx.split_id ? 'deleteSplit' : 'deleteTransaction', id: tx.split_id || tx.id, today: today() });
  waiting = waiting.filter((w) => !w.txs.some(mine));
  write(WAITING, waiting);
  await pull().catch(() => {});
  changed();
  return () => change('restore', { transactions: gone });
}

// Everything else needs a connection
export async function change(op, values) {
  const result = await api('change', { op, today: today(), ...values });
  await pull().catch(() => {});
  changed();
  return result;
}

// ---------- Signing in

export async function signedIn() {
  store.signedOut = false;
  // another person may have used this phone: get everything again
  server = null;
  await pull();
  changed();
  sync();
}

export async function signOut() {
  await forgetPush();
  try { await api('logout', {}); } catch (e) { if (!(e instanceof SignedOut)) throw e; }
  generation++;
  server = null;
  waiting = [];
  failed.clear();
  localStorage.removeItem(STATE);
  localStorage.removeItem(WAITING);
  store.signedOut = true;
  changed();
}
