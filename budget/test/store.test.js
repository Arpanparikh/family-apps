// The copy on the phone, with the real server behind it: offline, older months, undo

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addMonths, monthOf, today, totals } from '../public/calc.js';
import { day, expense, newServer } from './server.js';

let count = 0;
// One phone at a time: store.js uses the browser's own storage and connection
async function phone(browser, storage = new Map()) {
  const net = { mode: 'ok', asked: [] };
  globalThis.localStorage = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k) };
  globalThis.fetch = async (path, options) => {
    net.asked.push(path);
    if (net.mode === 'off') throw new TypeError('Failed to fetch');
    const res = await browser.raw(path, options);
    if (net.mode === 'lost') throw new TypeError('Failed to fetch');
    return res;
  };
  const s = await import(`../public/store.js?${++count}`);
  return { ...s, net, storage, reopen: () => phone(browser, storage) };
}
async function start() {
  const server = newServer(), sam = server.browser(), kim = server.browser();
  await sam.join('Sam'); await kim.join('Kim');
  return { ...server, sam, kim };
}
const now = monthOf(day(0)), spent = (p, month = now) => totals(p.store.state.totals, month).expense;

test('added offline: counted at once, kept after closing, and saved once when the answer was lost', async () => {
  const { db, sam } = await start();
  let p = await phone(sam);
  await p.sync();
  p.net.mode = 'off';
  p.saveTransaction(expense(1000));
  await p.sync();
  assert.deepEqual([spent(p), p.store.waiting.length, p.store.offline], [1000, 1, true]);
  p = await p.reopen();
  assert.equal(spent(p), 1000);
  p.net.mode = 'lost';
  await p.sync();
  assert.equal(p.store.waiting.length, 1);
  p.net.mode = 'ok';
  await p.sync();
  assert.deepEqual([spent(p), p.store.waiting.length, db.rows('SELECT amount FROM transactions')], [1000, 0, [{ amount: 1000 }]]);
});

test('changing something offline moves its amount to the other month and category', async () => {
  const { sam } = await start(), p = await phone(sam), t = expense(1000);
  await p.sync();
  p.saveTransaction(t); await p.sync();
  p.net.mode = 'off';
  p.saveTransaction({ ...t, amount: 700, category_id: 'c-misc', date: `${addMonths(now, -1)}-05` });
  await p.sync();
  assert.deepEqual([spent(p), totals(p.store.state.totals, addMonths(now, -1)).by['c-misc'], p.store.state.first], [0, 700, `${addMonths(now, -1)}-05`]);
});

test('opening asks only for what is new, and follows the other person', async () => {
  const { sam, kim } = await start();
  let p = await phone(sam);
  await p.sync();
  const t = expense(500);
  await kim.change('saveTransaction', t);
  p = await p.reopen();
  const { version } = p.store.state;
  await p.sync();
  assert.deepEqual([p.net.asked, spent(p)], [[`/api/state?today=${today()}&since=${version}`], 500]);
  await kim.change('deleteTransaction', { id: t.id });
  await p.sync();
  assert.deepEqual([p.store.state.transactions, spent(p)], [[], 0]);
});

test('older months are loaded when you look, and that is remembered', async () => {
  const { sam, kim } = await start();
  for (let n = 0; n < 20; n++) await kim.change('saveTransaction', expense(100, { date: `${addMonths(now, -n)}-01` }));
  let p = await phone(sam);
  await p.sync();
  const old = addMonths(now, -4), has = (m) => p.store.state.transactions.filter((t) => t.date.startsWith(m)).length;
  assert.deepEqual([p.store.state.transactions.length, spent(p, old), has(old)], [2, 100, 0]);
  assert.equal(p.monthsState(now, addMonths(now, -1)), 'ready');
  assert.equal(p.monthsState(addMonths(now, -30)), 'ready'); // nothing there, so nothing to load
  p.net.mode = 'off';
  assert.equal(await p.loadMonths(old, old), false);
  assert.equal(p.monthsState(old), 'offline');
  p.net.mode = 'ok';
  await p.sync();
  assert.equal(p.monthsState(old), 'loading');
  assert.equal(await p.loadMonths(old, old), true);
  p = await p.reopen();
  assert.deepEqual([p.monthsState(old), has(old)], ['ready', 1]);
  assert.equal(p.nextOlder(), addMonths(now, -2));
  await p.loadAll(); // for the download
  assert.deepEqual([p.store.state.transactions.length, p.nextOlder()], [20, undefined]);
  assert.equal(new Set(p.store.state.transactions.map((t) => t.id)).size, 20);
});

test('something deleted while its month is being loaded does not come back', async () => {
  const { sam, kim } = await start(), month = addMonths(now, -5), t = expense(100, { date: `${month}-01` });
  await kim.change('saveTransaction', t);
  await kim.change('saveTransaction', expense(200, { date: `${month}-02` }));
  const p = await phone(sam), real = globalThis.fetch;
  await p.sync();
  let first = true;
  globalThis.fetch = async (path, o) => {
    const answer = await real(path, o);
    if (path.includes('transactions?') && first) { first = false; await kim.change('deleteTransaction', { id: t.id }); await p.pull(); }
    return answer;
  };
  assert.equal(await p.loadMonths(month, month), true);
  assert.deepEqual(p.store.state.transactions.map((x) => x.amount), [200]);
});

test('two refreshes at the same time miss nothing', async () => {
  const { sam, kim } = await start(), p = await phone(sam);
  await p.sync();
  await kim.change('saveTransaction', expense(1));
  const one = p.pull(), change = p.change('saveCategory', { id: 'new', name: 'Pets' });
  await Promise.all([one, change]);
  assert.ok(p.store.state.categories.some((c) => c.id === 'new'));
  assert.equal(spent(p), 1);
});

test('undo of deleting', async () => {
  const { sam, kim } = await start(), t = expense(1000, { note: 'Market' });
  await kim.change('saveTransaction', t);
  const p = await phone(sam);
  await p.sync();
  const [before] = p.store.state.transactions, undo = await p.deleteTransaction(before);
  assert.equal(spent(p), 0);
  await undo();
  assert.deepEqual(p.store.state.transactions, [before]); // still added by Kim
  assert.equal(spent(p), 1000);
});

test('a copy from the previous version is shown at once, and replaced', async () => {
  const { sam, kim } = await start(), t = expense(900);
  await kim.change('saveTransaction', t);
  const old = await sam.call('state'), storage = new Map([['budget.state', JSON.stringify({ ...old, format: 2 })]]);
  const p = await phone(sam, storage);
  assert.deepEqual([spent(p), p.store.state.first, p.monthsState('2020-01')], [900, t.date, 'ready']);
  await p.sync();
  assert.match(p.net.asked[0], /since=$/);
  assert.deepEqual([spent(p), p.store.state.transactions.length], [900, 1]);
});

test('asks less often when nobody touches it, or when it fails', async (t) => {
  const { sam } = await start(), p = await phone(sam);
  await p.sync();
  let ahead = 0;
  const real = Date.now;
  t.mock.method(Date, 'now', () => real() + ahead);
  const during = async (minutes) => {
    let n = 0;
    for (let s = 0; s < minutes * 60; s += 20) { ahead += 20000; if (p.isTime()) { n++; await p.sync(); } }
    return n;
  };
  assert.ok(Math.abs(await during(2) - 6) <= 1);
  assert.ok(Math.abs(await during(8) - 8) <= 1);
  assert.ok(Math.abs(await during(60) - 12) <= 1);
  p.touched();
  p.net.mode = 'off';
  assert.ok(await during(10) <= 5);
});

test('signing out leaves nothing behind', async () => {
  const { sam } = await start(), p = await phone(sam);
  await p.sync();
  p.saveTransaction(expense(5)); await p.sync();
  await p.signOut();
  assert.deepEqual([...p.storage.keys()], []);
});

test('notes for suggestions arrive with the changes, and a copy from version 1.1 gets them', async () => {
  const { sam, kim } = await start();
  let p = await phone(sam);
  await p.sync();
  await kim.change('saveTransaction', expense(450, { note: 'Coffee' }));
  await p.sync();
  await kim.change('saveTransaction', expense(500, { note: 'coffee' }));
  await p.sync();
  assert.deepEqual(p.store.state.notes.map((n) => [n.note, n.amount, n.n]), [['coffee', 500, 2]]);
  const { notes, ...old } = JSON.parse(p.storage.get('budget.state'));
  p.storage.set('budget.state', JSON.stringify({ ...old, format: 3 }));
  p = await p.reopen();
  assert.deepEqual(p.store.state.notes, []);
  await p.sync();
  assert.equal(p.store.state.notes.length, 1);
});

test('a new version online is noticed', async () => {
  const { sam } = await start(), p = await phone(sam), mine = globalThis.VERSION;
  await p.sync();
  assert.equal(p.store.update, false);
  const real = globalThis.fetch;
  globalThis.fetch = async (...a) => { const r = await real(...a); r.headers.set('X-Version', 'newer'); return r; };
  await p.sync();
  assert.deepEqual([p.store.update, globalThis.VERSION], [true, mine]);
});
