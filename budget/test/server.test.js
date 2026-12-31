// Who gets in, and what is saved and sent

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addMonths, monthOf, tally } from '../public/calc.js';
import { day, expense, newServer, uuid } from './server.js';

test('nobody gets in without the code, and asking costs no database reads', async () => {
  const { db, browser } = newServer(), stranger = browser();
  db.prepare = () => { throw new Error('the database was used'); };
  for (const path of ['state', 'transactions?goal=x', 'code', 'push']) assert.equal((await stranger.call(path)).status, 401, path);
  assert.equal((await stranger.call('change', { op: 'deleteTransaction', id: 'x' })).status, 401);
});

test('two people can join, a third can not; their other devices can', async () => {
  const { browser } = newServer(), sam = browser(), kim = browser();
  assert.equal((await sam.join('Sam', 'AAAA-AAAA')).status, 403);
  assert.equal((await sam.join('Sam')).status, 200);
  assert.equal((await browser().join('sam')).status, 400); // choose yourself from the list
  assert.equal((await kim.join('Kim')).status, 200);
  assert.equal((await browser().join('Lee')).status, 403);
  const { people, canAdd } = await browser().call('enter', { code: 'testcode' });
  assert.deepEqual([people.map((p) => p.name), canAdd], [['Sam', 'Kim'], false]);
  assert.equal((await browser().call('join', { code: 'TESTCODE', person: people[0].id })).status, 200);
});

test('10 wrong codes block that connection; an invite still works, until it expires', async () => {
  const { db, browser } = newServer(), sam = browser('5.5.5.5');
  await sam.join('Sam');
  const { invite } = await sam.call('invite', {});
  const tries = await Promise.all(Array.from({ length: 14 }, () => browser('6.6.6.6').join('X', 'AAAA-AAAA')));
  assert.equal(tries.filter((t) => t.status === 403).length, 10);
  assert.notEqual((await browser('6.6.6.6').join('Kim')).status, 200);
  assert.equal((await browser('6.6.6.6').call('join', { invite, name: 'Kim' })).status, 200);
  db.exec('UPDATE invites SET expires_at = 1');
  assert.equal((await browser().call('enter', { invite })).status, 403);
});

test('a new code signs out all other devices; a removed person is out and the code changes', async () => {
  const { browser } = newServer(), sam = browser(), kim = browser();
  await sam.join('Sam'); await kim.join('Kim');
  const { code } = await sam.call('new-code', {});
  assert.deepEqual([(await kim.call('state')).status, (await sam.call('state')).status], [401, 200]);
  const { people } = await kim.call('enter', { code });
  const her = people.find((p) => p.name === 'Kim').id;
  await kim.call('join', { code, person: her });
  const { version } = await sam.call('state?since=');
  assert.equal((await sam.call('remove-person', { person: her })).status, 200);
  assert.equal((await kim.call('state')).status, 401);
  assert.notEqual((await sam.call('code')).code, code);
  assert.equal((await sam.call(`state?since=${version}`)).people.find((p) => p.id === her).active, 0);
});

async function start() {
  const server = newServer(), sam = server.browser();
  await sam.join('Sam');
  return { ...server, sam };
}
const order = (list) => list.filter((r) => r.n !== 0).map((r) => JSON.stringify(r, Object.keys(r).sort())).sort();
// the notes that are suggested, worked out from all transactions
const notesOf = (list) => {
  const all = new Map();
  for (const t of list.filter((x) => x.note && !x.split_id)) {
    const key = [t.note.toLowerCase(), t.kind, t.category_id || t.goal_id || ''].join('|');
    all.set(key, (all.get(key) || 0) + 1);
  }
  return [...all].map(([k, n]) => `${k}|${n}`).sort();
};
const notesFit = (db, what) => assert.deepEqual(db.rows('SELECT * FROM notes WHERE n <> 0').map((r) => [r.key, r.kind, r.item, r.n].join('|')).sort(), notesOf(db.rows('SELECT * FROM transactions')), what);
const sumsFit = (db, what) => assert.deepEqual(order(db.rows('SELECT month, kind, item, amount, n FROM totals')), order(tally(db.rows('SELECT * FROM transactions'))), what);

test('the sums always fit the transactions, and a phone that only gets changes has the same as a new one', async () => {
  const { db, browser, sam } = await start(), kim = browser();
  await kim.join('Kim');
  let phone = await kim.call('state?since=');
  const goal = uuid(), a = expense(1000, { note: 'Market' }), b = expense(-200, { category_id: 'c-misc', date: day(-40), note: 'market' }), split = uuid(), rent = expense(90000, { category_id: 'c-rent', note: 'Rent' });
  const put = { id: uuid(), kind: 'transfer', amount: 5000, goal_id: goal, date: day(0), note: 'For the trip' };
  const part = (amount, category_id, id = uuid()) => ({ id, amount, category_id });
  const p1 = part(300, 'c-misc', a.id), p2 = part(700, 'c-groceries');
  let deleted;
  const steps = {
    add: () => sam.change('saveTransaction', a), 'add again': () => sam.change('saveTransaction', a), refund: () => sam.change('saveTransaction', b),
    'other month and category': () => sam.change('saveTransaction', { ...b, category_id: 'c-health', date: day(-75), amount: 900 }),
    'split it': () => sam.change('saveSplit', { id: split, date: day(-1), note: 'x', parts: [p1, p2] }), 'split differently': () => sam.change('saveSplit', { id: split, date: day(-35), parts: [p1, part(5, 'c-kids')] }),
    goal: () => sam.change('saveGoal', { id: goal, name: 'Trip', target: 100000, start: 0 }), 'into the goal': () => sam.change('saveTransaction', put),
    'a repeat': () => sam.change('saveTransaction', { ...rent, repeat: 'week', date: day(-15) }), 'the repeat runs': () => sam.call(`state?today=${day(0)}&since=0`),
    'delete the split': async () => { deleted = db.rows(`SELECT * FROM transactions WHERE split_id = '${split}'`); await sam.change('deleteSplit', { id: split }); },
    undo: () => kim.change('restore', { transactions: deleted }), 'undo twice': () => kim.change('restore', { transactions: deleted }),
    'delete one': () => sam.change('deleteTransaction', { id: b.id }), 'delete it again': () => sam.change('deleteTransaction', { id: b.id }),
    limits: () => sam.change('saveLimits', { month: monthOf(day(0)), limits: { 'c-misc': 5000 } }), category: () => sam.change('saveCategory', { id: uuid(), name: 'Pets' }),
    account: () => sam.change('saveAccount', { id: 'acc', name: 'Bank', type: 'cash', currency: 'CAD', date: day(0), balances: [{ account_id: 'acc', amount: 5 }] }),
    'delete the goal': () => sam.change('deleteGoal', { id: goal }), 'remove a category': () => sam.change('deleteCategory', { id: 'c-rent' }).catch(() => {}),
  };
  for (const [name, step] of Object.entries(steps)) {
    await step();
    sumsFit(db, name);
    notesFit(db, name);
    const { since, removed = [], transactions = [], totals = [], status, same, ...rest } = await kim.call(`state?since=${phone.version}`);
    const gone = new Set([...removed, ...transactions.map((t) => t.id)]), changed = new Set(totals.map((r) => r.month + r.kind + r.item));
    phone = { ...phone, ...rest, transactions: [...phone.transactions.filter((t) => !gone.has(t.id)), ...transactions], totals: [...phone.totals.filter((r) => !changed.has(r.month + r.kind + r.item)), ...totals] };
    const all = await kim.call('state'), fresh = await kim.call('state?since=');
    assert.deepEqual(order(phone.transactions), order(all.transactions), name);
    assert.deepEqual(order(phone.totals), order(fresh.totals), name);
    for (const key of ['people', 'categories', 'limits', 'repeats', 'goals', 'accounts', 'balances', 'rates', 'first', 'version']) assert.deepEqual(phone[key], fresh[key], `${name}: ${key}`);
  }
  // who added it and when stays the same after undo
  assert.deepEqual(db.rows(`SELECT id, person_id, created_at FROM transactions WHERE split_id = '${split}' ORDER BY id`), deleted.map(({ id, person_id, created_at }) => ({ id, person_id, created_at })).sort((x, y) => (x.id < y.id ? -1 : 1)));
});

test('a budget from before version 1.1 gets its sums by itself', async () => {
  const { db, sam } = await start();
  await sam.change('saveTransaction', expense(1000, { note: 'Market' }));
  db.exec("DELETE FROM totals; DELETE FROM notes; DELETE FROM parts WHERE name IN ('totals', 'notes')");
  await sam.change('saveTransaction', expense(500, { date: day(-50) }));
  sumsFit(db);
  notesFit(db);
  const { totals } = await sam.call('state?since=');
  assert.equal(totals.length, 2);
});

test('a new device starts with two months, and gets older ones when asked', async () => {
  const { sam } = await start(), now = monthOf(day(0)), goal = uuid();
  await sam.change('saveGoal', { id: goal, name: 'Trip', target: 100, start: 0 });
  for (let n = 0; n < 6; n++) await sam.change('saveTransaction', expense(100 + n, { date: `${addMonths(now, -n)}-01` }));
  await sam.change('saveTransaction', { id: uuid(), kind: 'transfer', amount: 50, goal_id: goal, date: `${addMonths(now, -5)}-03` });
  const s = await sam.call(`state?today=${day(0)}&since=`);
  assert.deepEqual([s.from, s.transactions.length, s.totals.length, s.first], [addMonths(now, -1), 2, 7, `${addMonths(now, -5)}-01`]);
  const get = async (q) => (await sam.call(`transactions?${q}`)).transactions?.map((t) => t.amount).sort();
  assert.deepEqual(await get(`from=${addMonths(now, -3)}&to=${addMonths(now, -2)}`), [102, 103]);
  assert.deepEqual(await get(`goal=${goal}`), [50]);
  assert.equal((await sam.call('transactions?from=x')).status, 400);
});

test('repeats: added once, also by two phones at the same time, and not again after deleting', async () => {
  const { db, sam } = await start();
  const pay = { id: uuid(), kind: 'income', amount: 200000, date: day(-29), repeat: '2weeks' };
  await sam.change('saveTransaction', pay);
  await Promise.all([1, 2, 3].map(() => sam.call(`state?today=${day(0)}&since=0`)));
  const dates = () => db.rows('SELECT date FROM transactions ORDER BY date').map((r) => r.date);
  assert.deepEqual(dates(), [day(-29), day(-15), day(-1)]);
  await sam.change('deleteTransaction', { id: `${pay.id}:${day(-1)}` });
  await sam.call(`state?today=${day(0)}&since=0`);
  assert.deepEqual(dates(), [day(-29), day(-15)]);
  const [r] = db.rows('SELECT * FROM repeats');
  assert.deepEqual([r.every, r.next_date], ['2weeks', day(13)]);
  // change the rhythm
  const save = (more) => sam.change('saveRepeat', { id: pay.id, kind: 'income', amount: 210000, day: r.day, ...more });
  await assert.rejects(save({ every: 'year', next_date: day(-3) }), /after today/);
  await save({ every: 'year', next_date: day(20) });
  assert.deepEqual(db.rows('SELECT every, next_date, next_month FROM repeats'), [{ every: 'year', next_date: day(20), next_month: monthOf(day(20)) }]);
  await save({ every: 'month', day: Number(day(0).slice(8)) });
  await sam.call(`state?today=${day(0)}&since=0`);
  assert.equal(dates().length, 2); // today's turn isn't added straight away
});

test('wrong values are refused and change nothing', async () => {
  const { db, sam } = await start(), { version } = await sam.call('state?since=');
  const wrong = [
    ['saveTransaction', expense(0)], ['saveTransaction', expense(1.5)], ['saveTransaction', expense(5, { category_id: 'nope' })], ['saveTransaction', expense(5, { date: '2026-02-30' })],
    ['saveTransaction', { ...expense(-5), kind: 'income' }], ['saveTransaction', expense(5, { repeat: 'daily' })], ['saveTransaction', expense(5, { note: 'x'.repeat(201) })],
    ['saveSplit', { id: uuid(), date: day(0), parts: [] }], ['saveGoal', { id: uuid(), name: '', target: 5, start: 0 }], ['saveLimits', { month: '2026-13', limits: {} }],
    ['saveAccount', { id: uuid(), name: 'X', type: 'toString', currency: 'CAD', date: day(0) }], ['restore', { transactions: [{ id: "x' OR 1" }] }],
  ];
  for (const [op, values] of wrong) await assert.rejects(sam.change(op, values), undefined, op);
  assert.equal((await sam.call('change', { op: 'constructor' })).status, 400);
  assert.equal((await sam.call('state?since=')).version, version);
  assert.deepEqual(db.rows('SELECT * FROM transactions'), []);
});

test('everyday use never reads all transactions or all sums', async () => {
  const { db, sam, settle } = await start(), goal = uuid();
  await sam.change('saveGoal', { id: goal, name: 'Trip', target: 100, start: 0 });
  const hash = db.rows('SELECT token_hash FROM sessions')[0].token_hash;
  db.exec(`INSERT INTO push (token_hash, endpoint, p256dh, auth, settings, timezone, morning, evening) VALUES ('${hash}', 'https://fcm.googleapis.com/x', 'a', 'b', '{}', 'UTC', '', '')`);
  await sam.change('saveTransaction', expense(1));
  await settle();
  db.scans.length = 0;
  const t = expense(100), { version } = await sam.call('state?since='), split = uuid();
  await sam.change('saveTransaction', t);
  await sam.change('saveTransaction', { ...t, amount: 200 });
  await sam.change('saveSplit', { id: split, date: day(0), parts: [{ id: uuid(), amount: 5, category_id: 'c-misc' }, { id: uuid(), amount: 6, category_id: 'c-kids' }] });
  await sam.change('deleteSplit', { id: split });
  await sam.change('deleteTransaction', { id: t.id });
  await sam.call(`state?since=${version}`);
  await sam.call('transactions?from=2026-01&to=2026-02');
  await sam.call(`transactions?goal=${goal}`);
  await settle(); // the check for warnings
  assert.deepEqual(db.scans.filter((x) => ['transactions', 'totals', 'removed', 'notes'].includes(x)), []);
  await sam.call('state'); // the check itself works: this is how it was
  assert.ok(db.scans.includes('transactions'));
});

test('a note is remembered with its last amount, and forgotten when nothing has it any more', async () => {
  const { sam } = await start(), a = expense(450, { note: 'Coffee', date: day(-9), category_id: 'c-dining' }), b = expense(520, { note: 'coffee', date: day(-2), category_id: 'c-dining' });
  const first = await sam.call('state?since=');
  await sam.change('saveTransaction', b);
  await sam.change('saveTransaction', a); // an older one, added later
  const note = async (q) => (await sam.call(`state?since=${q}`)).notes.map(({ note, amount, n, item }) => [note, amount, n, item]);
  assert.deepEqual(await note(first.version), [['coffee', 520, 2, 'c-dining']]);
  assert.deepEqual(await note(''), [['coffee', 520, 2, 'c-dining']]);
  await sam.change('deleteTransaction', { id: a.id });
  await sam.change('saveTransaction', { ...b, note: 'Espresso' });
  assert.deepEqual(await note(''), [['Espresso', 520, 1, 'c-dining']]);
});
