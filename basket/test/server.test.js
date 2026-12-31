// Who gets in, and what the server answers

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importSql } from '../scripts/import-data.mjs';
import { newServer } from './server.js';

const uuid = () => crypto.randomUUID();
const item = (name) => ({ id: uuid(), at: new Date().toISOString(), v: 1, method: 'POST', resource: 'items', body: { id: uuid(), name } });

test('nobody gets in without joining, and asking costs no database reads', async () => {
  const { db, browser } = newServer();
  const stranger = browser();
  db.prepare = () => { throw new Error('the database was used'); };
  for (const [method, path] of [['GET', 'state'], ['GET', 'trips?ids=x'], ['GET', 'family'], ['GET', 'push'], ['POST', 'changes'], ['POST', 'going'], ['DELETE', 'items/x']]) {
    assert.equal((await stranger.call(method, path)).status, 401, path);
  }
});

test('joining with the family code, however it is typed; a wrong one does not work', async () => {
  const { browser } = newServer();
  const sam = browser();
  assert.equal((await sam.join('Sam', 'WRONG-CODE')).status, 403);
  assert.equal((await sam.join('', 'TESTCODE')).status, 400);
  assert.equal((await sam.join('Sam', ' test code ')).status, 201);
  assert.equal((await sam.call('GET', 'session')).name, 'Sam');
  assert.match((await sam.raw('/api/session')).headers.get('Set-Cookie'), /HttpOnly; SameSite=Strict; Secure/);
  assert.equal((await sam.call('PATCH', 'session', { name: 'Samantha' })).name, 'Samantha');
  assert.equal((await sam.call('DELETE', 'session')).status, 200);
  assert.equal((await sam.call('GET', 'state')).status, 401);
});

test('10 wrong codes block that connection, also for the right code; others and invites still work', async () => {
  const { browser } = newServer();
  const kim = browser('5.6.7.8');
  await kim.join('Kim');
  const { token } = await kim.call('POST', 'family/invite');
  const tries = await Promise.all(Array.from({ length: 15 }, () => browser('2001:db8::1').join('X', 'AAAA-AAAA')));
  assert.equal(tries.filter((t) => t.status === 403).length, 10);
  assert.equal((await browser('2001:db8:0:0:9::1').join('X')).status, 429); // the same IPv6 connection
  assert.equal((await browser('9.9.9.9').join('Lee')).status, 201);
  assert.equal((await browser('2001:db8::1').call('POST', 'join', { name: 'Pat', invite: token })).status, 201);
});

test('a removed device is out at once, and the old code and invites stop working', async () => {
  const { db, browser } = newServer();
  const sam = browser(), lost = browser();
  await sam.join('Sam'); await lost.join('Lost');
  const { token } = await sam.call('POST', 'family/invite');
  const { devices, code } = await sam.call('GET', 'family');
  assert.equal(code, 'TEST-CODE');
  const mine = devices.find((d) => d.current);
  assert.equal((await sam.call('DELETE', 'family/devices/' + mine.id)).status, 400);
  const after = await sam.call('DELETE', 'family/devices/' + devices.find((d) => !d.current).id);
  assert.notEqual(after.code, code);
  assert.equal((await lost.call('GET', 'state')).status, 401);
  assert.equal((await lost.join('Lost')).status, 403);
  assert.equal((await lost.call('POST', 'join', { name: 'Lost', invite: token })).status, 403);
  assert.equal((await sam.call('GET', 'state')).status, 200);
  // only hashes are kept
  const [row] = (await db.prepare('SELECT * FROM devices').all()).results;
  assert.ok(!sam.cookie.includes(row.token_hash));
});

test('a device that was not used for 30 days has to join again; an invite lasts 30 minutes', async () => {
  const { db, browser } = newServer();
  const sam = browser();
  await sam.join('Sam');
  const { token } = await sam.call('POST', 'family/invite');
  db.exec(`UPDATE invites SET expires_at = ${Date.now() - 1}`);
  assert.equal((await browser().call('POST', 'join', { name: 'Kim', invite: token })).status, 403);
  db.exec(`UPDATE devices SET last_seen = ${Date.now() - 31 * 86400000}`);
  assert.equal((await sam.call('GET', 'state')).status, 401);
});

test('wrong requests get a clear answer and change nothing', async () => {
  const { browser } = newServer();
  const sam = browser();
  await sam.join('Sam');
  const c = item('Milk');
  for (const changes of [undefined, [], [{}], [c, c], [{ ...c, id: 'x' }], [{ ...c, body: null }], Array.from({ length: 201 }, () => item('x'))]) {
    assert.equal((await sam.call('POST', 'changes', { changes })).status, 400);
  }
  assert.equal((await sam.raw('/api/changes', { method: 'POST', body: '{oops' })).status, 400);
  assert.equal((await sam.raw('/api/changes', { method: 'POST', body: '"' + 'x'.repeat(1100000) + '"' })).status, 413);
  assert.equal((await sam.call('GET', 'nothing')).status, 404);
  assert.equal((await sam.call('POST', 'push', { endpoint: 'https://evil.example/', p256dh: 'x', auth: 'y' })).status, 400);
  const state = await sam.call('GET', 'state?recent=1');
  assert.deepEqual([state.version, state.items], [1, []]);
});

test('an app from before version 1.4 that is still open keeps working', async () => {
  const { browser } = newServer();
  const old = browser();
  await old.join('Old');
  const added = await old.call('POST', 'items', { name: 'Milk' });
  assert.deepEqual([added.status, added.items[0].name, added.items[0].addedBy], [201, 'Milk', 'Old']);
  assert.equal((await old.call('POST', 'items', { name: 'milk' })).status, 409);
  const done = await old.call('POST', 'trips', { store: 'Aldi', listIds: [added.items[0].id], items: [{ name: 'Milk', price: 2 }] });
  assert.deepEqual([done.items.length, done.trips.length], [0, 1]);
  assert.equal((await old.call('PATCH', 'trips/' + done.trips[0].id, { prices: [3], total: '' })).trips[0].total, 3);
  assert.equal((await old.call('GET', 'state')).trips.length, 1);
});

test("copying the laptop's data: everything arrives, with a summary", async () => {
  const { db, browser } = newServer();
  const sam = browser();
  await sam.join('Sam');
  const { version } = await sam.call('GET', 'state?recent=1');
  const trip = { id: uuid(), date: '2026-01-02', store: "Sam's", total: 3, kind: 'in-store', items: [{ name: 'Milk', qty: '', category: 'Other', price: 3 }], createdBy: 'A', createdAt: '2026-01-02T10:00:00.000Z' };
  db.exec(importSql({ stores: ['Aldi'], items: [{ id: uuid(), name: 'Tea', store: 'aldi' }], trips: [trip] }).sql);
  const fresh = await sam.call('GET', 'state?recent=1');
  assert.deepEqual([fresh.items[0].stores, fresh.trips, Object.keys(fresh.summary.items)], [['Aldi'], [trip], ['milk']]);
  assert.equal((await sam.call('GET', `state?recent=1&since=${version}`)).trips.length, 1);
});

test('everyday use never reads all purchases', async () => {
  const { db, browser } = newServer();
  const sam = browser();
  await sam.join('Sam');
  let s = await sam.call('GET', 'state?recent=1');
  const send = async (method, path, body) => {
    const [resource, itemId] = path.split('/');
    const r = await sam.call('POST', 'changes', { since: s.version, recent: true, changes: [{ id: uuid(), at: new Date().toISOString(), v: s.version, method, resource, itemId, body }] });
    assert.equal(r.results[0].error, undefined);
    s = { ...s, ...r.state };
  };
  db.scans.length = 0;
  const milk = uuid(), trip = uuid(), at = () => s.trips.find((t) => t.id === trip);
  await send('POST', 'items', { id: milk, name: 'Milk' });
  await send('PATCH', 'items/' + milk, { checked: true });
  await send('POST', 'trips', { id: trip, store: 'Aldi', items: [{ name: 'Milk', listId: milk }] });
  await send('PATCH', 'trips/' + trip, { base: at().createdAt, items: [{ name: 'Tea' }] });
  await send('DELETE', 'trips/' + trip, {});
  await send('POST', 'undo', { items: [], trip: { id: trip, stamp: '', before: { id: trip, store: 'Aldi', items: [{ name: 'Tea' }] } } });
  await sam.call('GET', 'state?recent=1');                     // a new device
  await sam.call('GET', `state?recent=1&since=${s.version}`);   // nothing new
  await sam.call('GET', `state?recent=1&since=${s.version - 2}`); // something new
  await sam.call('GET', 'trips?ids=' + trip);                  // show more
  db.exec('UPDATE devices SET last_seen = last_seen - 7200000'); // tidying up, once an hour
  await sam.call('GET', 'session');
  const big = db.scans.filter((t) => ['trips', 'changes', 'removed'].includes(t));
  assert.deepEqual(big, []);
  await sam.call('GET', 'state'); // the check itself works: this is how old versions did it
  assert.ok(db.scans.includes('trips'));
});
