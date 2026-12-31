// Which notification goes to whom. The messages are decrypted like a phone does it.

import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { addMonths, monthOf } from '../public/calc.js';
import { createNotices } from '../src/notices.js';
import { day, expense, newServer, uuid } from './server.js';

async function setup(t, settings) {
  const server = newServer(), phones = new Map(), sent = [];
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    const p = phones.get(url), data = Buffer.from(body), theirs = data.subarray(21, 86), sealed = data.subarray(86);
    if (p.gone) return new Response(null, { status: 410 });
    const secret = Buffer.from(hkdfSync('sha256', p.ecdh.computeSecret(theirs), p.auth, Buffer.concat([Buffer.from('WebPush: info\0'), p.ecdh.getPublicKey(), theirs]), 32));
    const part = (info, n) => Buffer.from(hkdfSync('sha256', secret, data.subarray(0, 16), `Content-Encoding: ${info}\0`, n));
    const d = createDecipheriv('aes-128-gcm', part('aes128gcm', 16), part('nonce', 12));
    d.setAuthTag(sealed.subarray(-16));
    sent.push([p.name, JSON.parse(Buffer.concat([d.update(sealed.subarray(0, -16)), d.final()]).subarray(0, -1)).title]);
    return new Response(null, { status: 201 });
  });
  const people = {};
  for (const name of ['Sam', 'Kim']) {
    const b = people[name] = server.browser(), p = { name, ecdh: createECDH('prime256v1'), auth: randomBytes(16) }, endpoint = `https://fcm.googleapis.com/${name}`;
    p.ecdh.generateKeys();
    phones.set(endpoint, p);
    await b.join(name);
    await b.call('push');
    const r = await b.call('push', { endpoint, p256dh: p.ecdh.getPublicKey('base64url'), auth: p.auth.toString('base64url'), settings, timezone: 'UTC' });
    assert.equal(r.status, 200, r.error);
  }
  return { ...server, ...people, phones, hourly: (when) => createNotices(server.db).hourly(when), take: async () => { await server.settle(); return sent.splice(0).sort(); } };
}

test('warns once at 80% and once when over, not on the phone that added it', async (t) => {
  const { Sam, Kim, take } = await setup(t, { near: true, over: true, other: false });
  await Sam.change('saveLimits', { month: monthOf(day(0)), limits: { 'c-groceries': 10000 } });
  await Sam.change('saveTransaction', expense(5000));
  assert.deepEqual(await take(), []);
  await Sam.change('saveTransaction', expense(3500));
  assert.deepEqual(await take(), [['Kim', 'Groceries: $15.00 left']]);
  const big = expense(3000);
  await Kim.change('saveTransaction', big);
  assert.deepEqual(await take(), [['Sam', 'Groceries is $15.00 over its limit']]);
  await Kim.change('saveTransaction', expense(100));
  assert.deepEqual(await take(), []);
  // back under the limit, and over it again
  await Kim.change('deleteTransaction', { id: big.id });
  await Kim.change('saveTransaction', expense(2000));
  assert.deepEqual(await take(), [['Sam', 'Groceries is $6.00 over its limit']]);
});

test('goal reached, what the other adds, and a phone that no longer wants them', async (t) => {
  const { db, Sam, phones, take } = await setup(t, { goals: true, other: true }), goal = uuid();
  await Sam.change('saveGoal', { id: goal, name: 'Trip', target: 10000, start: 2000 });
  const put = (amount) => Sam.change('saveTransaction', { id: uuid(), kind: 'transfer', amount, goal_id: goal, date: day(0) });
  await put(5000);
  assert.deepEqual(await take(), [['Kim', 'Sam added $50.00']]);
  await put(3000);
  assert.deepEqual(await take(), [['Kim', 'Goal reached: Trip'], ['Kim', 'Sam added $30.00']]);
  phones.get('https://fcm.googleapis.com/Kim').gone = true;
  await put(100);
  await take();
  assert.equal(db.rows('SELECT * FROM push').length, 1);
});

test('bills a day before, and last month on the 1st; each once', async (t) => {
  const { db, Sam, take, hourly } = await setup(t, { bills: true, monthly: true, daily: false, near: false, over: false });
  const first = `${addMonths(monthOf(day(0)), 1)}-01`, at = (hour) => new Date(`${first}T${hour}:05:00Z`);
  await Sam.change('saveTransaction', expense(12300, { date: `${monthOf(day(0))}-01` }));
  db.exec(`INSERT INTO repeats (id, kind, amount, category_id, note, day, next_month, every, next_date, person_id)
    SELECT 'r', 'expense', 4500, 'c-internet', '', 2, '${monthOf(first)}', '2weeks', '${first.slice(0, 8)}02', id FROM people LIMIT 1`);
  await take();
  await hourly(at('08'));
  assert.deepEqual(await take(), []);
  await hourly(at('09'));
  const got = await take();
  assert.deepEqual(got.filter(([who]) => who === 'Kim').length, 2);
  assert.ok(got.some(([, title]) => title === 'Tomorrow: Internet, $45.00') && got.some(([, title]) => /: \$123\.00 spent$/.test(title)), JSON.stringify(got));
  await hourly(at('10'));
  assert.deepEqual(await take(), []);
});
