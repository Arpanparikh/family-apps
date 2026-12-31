// Running low, and which notification goes to whom. The messages are decrypted like a phone does it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';
import { addDays, change, runningLow, summarize } from '../public/rules.js';
import { createNotices } from '../src/notices.js';
import { applyChanges } from '../src/store.js';
import { newDb } from './db.js';

const TODAY = '2026-12-30';
const bought = (name, ...ago) => ago.map((n) => ({ id: name + n, date: addDays(TODAY, -n), store: 'Aldi', createdAt: '', items: [{ name }] }));
const low = (trips, more) => runningLow(summarize(trips), { day: TODAY, ...more }).map((i) => i.name);

test('running low: bought regularly, and about time again', () => {
  assert.deepEqual(low(bought('Milk', 31, 20, 10)), ['Milk']);
  assert.deepEqual(low(bought('Milk', 25, 15, 5)), []); // not yet
  assert.deepEqual(low(bought('Milk', 20, 10)), []); // too little to go by
  assert.deepEqual(low(bought('Milk', 80, 70, 60)), []); // not bought any more
  assert.deepEqual(low(bought('Cake', 200, 190, 60, 58, 20)), []); // no pattern
  assert.deepEqual(low([...bought('Milk', 30, 20, 10), ...bought('Tea', 75, 45, 29)]), ['Tea', 'Milk']); // tea is later than usual
});

test('running low: not what is on the list, or what you said no to', () => {
  const trips = [...bought('Milk', 30, 20, 10)];
  assert.deepEqual(low(trips, { skip: new Set(['milk']) }), []);
  assert.deepEqual(low(trips, { quiet: { milk: 'never' } }), []);
  assert.deepEqual(low(trips, { quiet: { milk: TODAY } }), []);
  assert.deepEqual(low(trips, { quiet: { milk: addDays(TODAY, -1) } }), ['Milk']);
  const db = { settings: { currency: '' } };
  const set = (name, until) => change(db, { method: 'PATCH', resource: 'settings', body: { quiet: { name, until } }, at: TODAY + 'T10:00:00.000Z' });
  set('Milk', 'never'); set('Tea', addDays(TODAY, 3));
  assert.deepEqual(db.settings.quiet, { milk: 'never', tea: '2027-01-02' });
  set('milk', ''); set('Tea', '');
  assert.deepEqual(db.settings, { currency: '' });
});

// ---------- notifications ----------

let clock = Date.now();
const b64 = (b) => Buffer.from(b).toString('base64url');

async function setup(t) {
  const db = newDb(), notices = createNotices(db), phones = new Map(), sent = [];
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    const p = phones.get(url);
    if (p.gone) return new Response(null, { status: 410 });
    const data = Buffer.from(body), salt = data.subarray(0, 16), theirs = data.subarray(21, 21 + data[20]);
    const key = Buffer.from(hkdfSync('sha256', p.ecdh.computeSecret(theirs), p.auth, Buffer.concat([Buffer.from('WebPush: info\0'), p.ecdh.getPublicKey(), theirs]), 32));
    const part = (info, n) => Buffer.from(hkdfSync('sha256', key, salt, Buffer.from(info), n));
    const d = createDecipheriv('aes-128-gcm', part('Content-Encoding: aes128gcm\0', 16), part('Content-Encoding: nonce\0', 12));
    const sealed = data.subarray(21 + data[20]);
    d.setAuthTag(sealed.subarray(-16));
    const text = Buffer.concat([d.update(sealed.subarray(0, -16)), d.final()]);
    sent.push({ to: p.id, ...JSON.parse(text.subarray(0, -1)) });
    return new Response(null, { status: 201 });
  });
  async function join(id, name, settings, more) {
    await db.prepare('INSERT INTO devices VALUES (?, ?, ?, ?, ?)').bind(id, id, name, 'Phone', Date.now()).run();
    if (!settings) return;
    const p = { id, ecdh: createECDH('prime256v1'), auth: randomBytes(16) };
    p.ecdh.generateKeys();
    phones.set('https://fcm.googleapis.com/' + id, p);
    await notices.status({ id });
    await notices.turnOn({ id }, { endpoint: 'https://fcm.googleapis.com/' + id, p256dh: b64(p.ecdh.getPublicKey()), auth: b64(p.auth), settings, timezone: 'UTC', ...more }, 'https://basket.example');
  }
  const take = () => sent.splice(0).map(({ to, title, body }) => [to, title, body]);
  const act = (deviceId, name, ...changes) => applyChanges(db, changes.map(([method, path, body]) => {
    const [resource, itemId] = path.split('/');
    return { id: crypto.randomUUID(), at: new Date(clock++).toISOString(), method, resource, itemId, body };
  }), name, { deviceId });
  return { db, notices, phones, join, take, act };
}
const later = (min) => new Date(Date.now() + min * 60000);
const add = (name, more) => ['POST', 'items', { id: crypto.randomUUID(), name, ...more }];

test('added items arrive as one message, on the devices of others that want it', async (t) => {
  const { notices, join, take, act } = await setup(t);
  await join('sam', 'Sam', { added: true });
  await join('sam-laptop', 'sam', { added: true });
  await join('kim', 'Kim', { added: true });
  await join('lee', 'Lee', { added: false });
  const eggs = add('Eggs');
  await act('sam', 'Sam', add('Milk', { stores: ['Aldi'] }), eggs);
  await act('sam', 'Sam', add('Tea'), ['DELETE', 'items/' + eggs[2].id, {}]);
  await notices.minute(later(0));
  assert.deepEqual(take(), []); // maybe there's more coming
  await notices.minute(later(2));
  assert.deepEqual(take(), [['kim', 'Sam added 2 items', 'Milk, Tea · For Aldi']]);
  await notices.minute(later(3));
  assert.deepEqual(take(), []);
});

test('purchases, going shopping and new devices', async (t) => {
  const { db, notices, phones, join, take, act } = await setup(t);
  await join('sam', 'Sam', {});
  await join('kim', 'Kim', { bought: true });
  const day = new Date().toISOString().slice(0, 10);
  await act('sam', 'Sam', ['PATCH', 'settings', { currency: 'EUR' }],
    ['POST', 'trips', { id: crypto.randomUUID(), store: 'Aldi', date: day, items: [{ name: 'Milk', price: 3 }] }],
    ['POST', 'trips', { id: crypto.randomUUID(), store: 'Old', date: '2020-01-01', items: [{ name: 'Milk' }] }]);
  await notices.minute(later(2));
  assert.deepEqual(take(), [['kim', 'Sam bought 1 item at Aldi', '€3.00 · Milk']]);
  assert.deepEqual(await notices.going({ id: 'sam', name: 'Sam' }, 'Costco'), { asked: 1, told: 1 });
  assert.equal(take()[0][1], 'Sam is going to Costco');
  await join('new', 'Lee');
  await notices.joined({ id: 'new', name: 'Lee', label: 'iPhone' });
  assert.deepEqual(take().map(([to, title]) => [to, title]).sort(), [['kim', 'Lee joined Basket'], ['sam', 'Lee joined Basket']]);
  // switched off, and a phone that no longer wants them
  await notices.change({ id: 'sam' }, { settings: { joined: false } });
  phones.get('https://fcm.googleapis.com/kim').gone = true;
  await notices.joined({ id: 'new', name: 'Lee', label: 'iPhone' });
  assert.deepEqual(take(), []);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM push').first()).n, 1);
});

test('running low: once a day at the chosen hour, and once for each time it runs out', async (t) => {
  const { db, notices, join, take, act } = await setup(t);
  await join('kim', 'Kim', { low: true }, { hour: 18 });
  await db.prepare("UPDATE push SET low_day = ''").run();
  await act('sam', 'Sam', ...[30, 20, 10].map((n) => ['POST', 'trips', { id: crypto.randomUUID(), store: 'Aldi', date: addDays(TODAY, -n), items: [{ name: 'Milk' }] }]));
  await db.prepare('DELETE FROM news').run();
  const at = (day, time) => notices.minute(new Date(`${day}T${time}:00.000Z`));
  await at(TODAY, '17:45');
  assert.deepEqual(take(), []);
  await at(TODAY, '18:00');
  assert.deepEqual(take(), [['kim', 'Running low on Milk?', 'Last bought 10 days ago. You buy it about every 10 days.']]);
  await at(TODAY, '18:15');
  await at(addDays(TODAY, 1), '18:00');
  assert.deepEqual(take(), []);
});
