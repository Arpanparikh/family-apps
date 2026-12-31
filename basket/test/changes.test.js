// Changes to the list and history, saved in a real (temporary) database. Several phones send them,
// sometimes late and sometimes twice.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyChanges, readAll, readRecent, readSince, readSummary, readTrips } from '../src/store.js';
import { change as applyLocally, listTrips, noteTrip, stampOf, summarize } from '../public/rules.js';
import { newDb } from './db.js';

let clock = Date.parse('2026-12-01T10:00:00.000Z');
const uuid = () => crypto.randomUUID();
const make = (method, path, body = {}) => {
  const [resource, itemId] = path.split('/');
  const isNew = method === 'POST' && resource !== 'undo';
  return { id: uuid(), at: new Date(clock += 1000).toISOString(), method, resource, itemId, body: { ...(isNew ? { id: uuid() } : {}), ...body } };
};
const add = (name, more) => make('POST', 'items', { name, ...more });
const tick = (item) => make('PATCH', 'items/' + item.body.id, { checked: true });
const clear = (store, adds, more) => make('POST', 'trips', { store, date: '2026-12-01', items: adds.map((a) => ({ listId: a.body.id, name: a.body.name })), ...more });
const names = (list) => list.map((i) => i.name).sort();

test('a shopping trip without a connection, sent later in one go', async () => {
  const db = newDb();
  const milk = add('Milk', { stores: ['Costco'] }), eggs = add('Eggs');
  const list = [milk, eggs, tick(milk), clear('Costco', [milk])];
  const { results, state } = await applyChanges(db, list, 'Sam');
  assert.ok(results.every((r) => !r.error));
  assert.deepEqual(names(state.items), ['Eggs']);
  assert.deepEqual(names(state.trips[0].items), ['Milk']);
  // the phone showed the same all along
  const phone = { version: 1, items: [], stores: [], trips: [], settings: { currency: '' }, aliases: [], lists: [] };
  list.forEach((c) => applyLocally(phone, { ...c, by: 'Sam' }));
  assert.deepEqual({ ...phone, version: 0 }, { ...await readAll(db), version: 0 });
});

test('sending again after a lost answer does not count twice', async () => {
  const db = newDb();
  const list = [add('Milk'), make('POST', 'trips', { store: 'Aldi', items: [{ name: 'Bread', price: 2 }] })];
  const first = await applyChanges(db, list, 'Sam');
  await applyChanges(db, [make('DELETE', 'items/' + list[0].body.id)], 'Kim');
  const second = await applyChanges(db, list, 'Sam');
  assert.deepEqual(second.results, first.results);
  assert.equal(second.state.items.length, 0);
  assert.equal(second.state.trips.length, 1);
});

test('two phones saving at the same moment both count', async () => {
  const db = newDb();
  await Promise.all(['Milk', 'Eggs', 'Bread'].map((n) => applyChanges(db, [add(n)], 'Sam')));
  assert.deepEqual(names((await readAll(db)).items), ['Bread', 'Eggs', 'Milk']);
});

test('a refused change does not stop the others', async () => {
  const db = newDb();
  const { results, state } = await applyChanges(db, [make('PATCH', 'items/' + uuid(), { name: 'X' }), add('Milk')], 'Sam');
  assert.equal(results[0].status, 404);
  assert.deepEqual(names(state.items), ['Milk']);
});

test('both added milk: ticking and clearing your own one works on the shared one', async () => {
  const db = newDb();
  const theirs = add('milk'), mine = add('Milk');
  await applyChanges(db, [theirs], 'Kim');
  const { results } = await applyChanges(db, [mine, tick(mine)], 'Sam');
  assert.deepEqual(results[0].same, [mine.body.id, theirs.body.id]);
  assert.equal((await readAll(db)).items[0].checked, true);
  // the answer was lost: the same changes come again, with one more
  const { state } = await applyChanges(db, [mine, tick(mine), clear('Aldi', [mine])], 'Sam');
  assert.equal(state.items.length, 0);
  assert.equal(state.trips.length, 1);
});

test('both cleared the same items: saved once. A deleted item that was bought is still saved', async () => {
  const db = newDb();
  const milk = add('Milk'), eggs = add('Eggs'), tea = add('Tea');
  await applyChanges(db, [milk, eggs, tea, clear('Aldi', [milk]), make('DELETE', 'items/' + tea.body.id)], 'Kim');
  const { state } = await applyChanges(db, [clear('Aldi', [milk, eggs, tea]), clear('Aldi', [milk])], 'Sam');
  assert.equal(state.items.length, 0);
  assert.deepEqual(state.trips.map((t) => names(t.items)), [['Milk'], ['Eggs', 'Tea']]);
});

test('clearing into a purchase that was changed or deleted meanwhile', async () => {
  const db = newDb();
  const trip = make('POST', 'trips', { store: 'Aldi', date: '2026-12-01', items: [{ name: 'Bread' }, { name: 'Milk', price: 3 }] });
  const milk = add('Milk'), eggs = add('Eggs');
  await applyChanges(db, [trip, milk, eggs], 'Kim');
  const base = stampOf((await readAll(db)).trips[0]);
  await applyChanges(db, [make('PATCH', 'trips/' + trip.body.id, { base, items: [{ name: 'Milk', price: 3 }, { name: 'Jam' }] })], 'Kim');
  const late = (list, i) => clear('Aldi', list, { mergeInto: trip.body.id, base, date: undefined, day: '2026-12-02', items: list.map((a) => ({ listId: a.body.id, name: a.body.name, replaces: i })) });
  let { state } = await applyChanges(db, [late([milk], 1)], 'Sam');
  assert.deepEqual(names(state.trips[0].items), ['Jam', 'Milk']);
  assert.equal(state.trips[0].items.find((i) => i.name === 'Milk').price, 3);
  ({ state } = await applyChanges(db, [make('DELETE', 'trips/' + trip.body.id), late([eggs], 0)], 'Sam'));
  assert.deepEqual([state.trips.length, state.trips[0].date, state.trips[0].items[0].name], [1, '2026-12-02', 'Eggs']);
});

test('a receipt is refused when the list changed while it was being checked', async () => {
  const db = newDb();
  const milk = add('Milk');
  await applyChanges(db, [milk, make('DELETE', 'items/' + milk.body.id)], 'Kim');
  const { results, state } = await applyChanges(db, [make('POST', 'trips', { store: 'Aldi', receipt: true, listIds: [milk.body.id], items: [{ name: 'Milk' }] })], 'Sam');
  assert.equal(results[0].status, 409);
  assert.equal(state.trips.length, 0);
});

test('editing a purchase: rename, add and remove items', async () => {
  const db = newDb();
  const trip = make('POST', 'trips', { store: 'Aldi', date: '2026-12-01', items: [{ name: 'Mlk', price: 3, raw: 'GV MLK' }, { name: 'Bag', price: 1 }] });
  await applyChanges(db, [trip], 'Sam');
  const base = trip.at;
  const edit = (items, more) => make('PATCH', 'trips/' + trip.body.id, { base, store: 'ALDI', kind: 'online', date: '2026-11-30', total: '', items, ...more });
  const good = edit([{ name: 'Milk', price: '3.50', raw: 'GV MLK' }, { name: 'Tea', qty: '2', price: '' }], { aliases: [{ key: 'gv mlk', name: 'Milk' }] });
  const { results, state } = await applyChanges(db, [edit([]), good, edit([{ name: 'Late' }])], 'Sam');
  assert.deepEqual(results.map((r) => r.status), [400, 200, 409]);
  const [t] = state.trips;
  assert.deepEqual([t.store, t.kind, t.date, t.total], ['ALDI', 'online', '2026-11-30', 3.5]);
  assert.deepEqual(t.items, [{ name: 'Milk', qty: '', category: 'Other', price: 3.5, raw: 'GV MLK' }, { name: 'Tea', qty: '2', category: 'Other', price: null }]);
  assert.deepEqual(state.aliases, [['gv mlk', 'Milk']]);
});

test('undo puts everything back exactly as it was', async () => {
  const db = newDb();
  const milk = add('Milk', { stores: ['Aldi'], note: 'the blue one', qty: '2 L' });
  const old = make('POST', 'trips', { store: 'Aldi', date: '2026-12-01', items: [{ name: 'Bread', price: 2 }] });
  const { state: before } = await applyChanges(db, [milk, tick(milk), old], 'Sam');
  const same = async () => assert.deepEqual({ ...await readAll(db), version: 0 }, { ...before, version: 0 });
  const undo = (items, trip) => make('POST', 'undo', { items, trip });

  const del = make('DELETE', 'items/' + milk.body.id);
  await applyChanges(db, [del, undo(before.items)], 'Sam');
  await same();
  const fresh = clear('Aldi', [milk]);
  await applyChanges(db, [fresh, undo(before.items, { id: fresh.body.id, before: null, stamp: fresh.at })], 'Sam');
  await same();
  const merge = clear('Aldi', [milk], { mergeInto: old.body.id, base: old.at });
  await applyChanges(db, [merge, undo(before.items, { id: old.body.id, before: before.trips[0], stamp: merge.at })], 'Sam');
  await same();
  const gone = make('DELETE', 'trips/' + old.body.id);
  await applyChanges(db, [gone, undo([], { id: old.body.id, before: before.trips[0], stamp: '' })], 'Sam');
  await same();
});

test("undo doesn't overwrite what someone else did since", async () => {
  const db = newDb();
  const milk = add('Milk'), save = clear('Aldi', [milk]);
  const { state } = await applyChanges(db, [milk], 'Sam');
  await applyChanges(db, [save, make('PATCH', 'trips/' + save.body.id, { total: 9 })], 'Kim');
  const { results, state: after } = await applyChanges(db, [make('POST', 'undo', { items: state.items, trip: { id: save.body.id, before: null, stamp: save.at } })], 'Sam');
  assert.equal(results[0].status, 409);
  assert.deepEqual([after.items.length, after.trips[0].total], [0, 9]);
  // undoing a delete doesn't bring back something that was bought, or is on the list again
  const { state: last } = await applyChanges(db, [make('POST', 'undo', { items: state.items }), add('Tea'), make('POST', 'undo', { items: [{ ...state.items[0], id: uuid(), name: 'tea' }] })], 'Sam');
  assert.deepEqual(names(last.items), ['Tea']);
});

test('a phone only gets the purchases it does not have yet', async () => {
  const db = newDb();
  const trip = (store) => make('POST', 'trips', { store, items: [{ name: 'Bread' }] });
  const [a, b, c] = ['A', 'B', 'C'].map(trip);
  const { state: { version } } = await applyChanges(db, [a, b], 'Kim');
  assert.deepEqual((await readSince(db, version)).trips, []);
  await applyChanges(db, [c], 'Kim');
  await applyChanges(db, [make('DELETE', 'trips/' + a.body.id), make('PATCH', 'trips/' + b.body.id, { total: 5 })], 'Kim');
  const news = await readSince(db, version);
  assert.deepEqual([news.since, news.trips.map((t) => t.store), news.removed], [version, ['B', 'C'], [a.body.id]]);
  // the answer to a change works the same way, and includes the change itself
  const d = trip('D');
  const { state } = await applyChanges(db, [{ ...d, v: news.version }], 'Sam', { since: news.version });
  assert.deepEqual([state.since, state.trips.map((t) => t.store), state.removed], [news.version, ['D'], []]);
  // a version from the future: an older backup was put back, so send everything
  const all = await readSince(db, 999);
  assert.deepEqual([all.since, all.trips.length], [undefined, 3]);
});

test('without reading all purchases, what others bought meanwhile still counts', async () => {
  const db = newDb();
  const milk = add('Milk');
  const { state: { version: v } } = await applyChanges(db, [milk], 'Kim');
  await applyChanges(db, [clear('Aldi', [milk])], 'Kim');
  const { state: { version: since } } = await applyChanges(db, [add('Tea')], 'Kim');
  // both were made when milk was still on the list; the phone has heard more since
  const late = [{ ...clear('Aldi', [milk]), v }, { ...make('POST', 'undo', { items: [{ id: milk.body.id, name: 'Milk' }] }), v }];
  const { state } = await applyChanges(db, late, 'Sam', { since });
  assert.deepEqual([names(state.items), state.trips.length, (await readAll(db)).trips.length], [['Tea'], 0, 1]);
});

// the numbers differ, depending on the order; what it says must be the same
const plain = (s) => {
  const ids = new Map(Object.entries(s.trips).map(([id, [n]]) => [n, id]));
  const items = Object.entries(s.items).map(([key, i]) => [key, i.last, i.buys.map(([n, ...rest]) => [ids.get(n), ...rest].join()).sort()]);
  return { trips: listTrips(s).map(({ n, ...t }) => t).sort((a, b) => a.id.localeCompare(b.id)), items: items.sort((a, b) => a[0].localeCompare(b[0])) };
};

test('the summary always says the same as all purchases together, on the server and on phones', async () => {
  const db = newDb();
  const trip = (date, ...list) => make('POST', 'trips', { store: 'Aldi', date, items: list.map((name, i) => ({ name, price: i + 1 })) });
  const a = trip('2026-11-01', 'Milk', 'Tea'), b = trip('2026-11-09', 'milk', 'constructor', '__proto__'), c = trip('2026-11-05', 'Eggs', 'Milk');
  const milk = add('Milk');
  let phone = await readRecent(db);
  const steps = [
    [a, b], [c, milk],
    [make('PATCH', 'trips/' + a.body.id, { base: a.at, date: '2026-12-01', items: [{ name: 'Oat milk', price: 4 }, { name: 'Tea' }] })],
    [clear('Aldi', [milk], { mergeInto: c.body.id, base: c.at, date: undefined })],
    [make('DELETE', 'trips/' + b.body.id)],
    [make('POST', 'undo', { trip: { id: b.body.id, stamp: '', before: { ...b.body, createdAt: b.at } } })],
    [make('DELETE', 'trips/' + a.body.id)],
  ];
  for (const step of steps) {
    await applyChanges(db, step, 'Kim');
    const all = plain(summarize((await readAll(db)).trips));
    assert.deepEqual(plain(await readSummary(db)), all);
    const news = await readSince(db, phone.version, true);
    news.removed.forEach((id) => noteTrip(phone.summary, id));
    news.trips.forEach((t) => noteTrip(phone.summary, t.id, t));
    phone = { ...news, summary: phone.summary };
    assert.deepEqual(plain(phone.summary), all);
  }
});

test('a new device starts with the 10 newest purchases and gets others when needed', async () => {
  const db = newDb();
  const all = Array.from({ length: 25 }, (_, i) => make('POST', 'trips', { store: 'S' + i, date: `2026-11-${String(i + 1).padStart(2, '0')}`, items: [{ name: 'Milk' }] }));
  await applyChanges(db, all, 'Kim');
  await db.prepare('DELETE FROM summary').run(); // from before version 1.6: made again
  const start = await readRecent(db);
  assert.deepEqual(start.trips.map((t) => t.store).sort(), all.slice(15).map((t) => t.body.store).sort());
  const order = listTrips(start.summary);
  assert.equal(order.length, 25);
  assert.deepEqual((await readTrips(db, order.slice(10, 12).map((t) => t.id))).map((t) => t.store).sort(), ['S13', 'S14']);
  // also with a change but without a version, and after an older backup was put back
  assert.equal((await applyChanges(db, [{ ...add('Tea'), v: start.version }], 'Sam', { recent: true })).state.trips.length, 10);
  assert.equal((await readSince(db, 999, true)).trips.length, 10);
});
