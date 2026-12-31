import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as c from '../public/calc.js';
import { decode, encode, encrypt, isPushAddress } from '../src/push.js';

test('what is still to come', () => {
  const repeats = [{ id: 'r', kind: 'expense', amount: 100, day: 31, next_month: '2027-01' }];
  const transactions = [{ id: 't', kind: 'expense', amount: 5, date: '2027-02-01' }, { id: 'old', kind: 'expense', amount: 5, date: '2027-01-01' }];
  assert.deepEqual(c.upcoming({ repeats, transactions }, '2027-01-10', '2027-02-28').map((x) => [x.id, x.date]), [['r', '2027-01-31'], ['t', '2027-02-01'], ['r', '2027-02-28']]);
  assert.equal(c.addDays('2026-12-31', 1), '2027-01-01');
});

test('what to set aside for a goal', () => {
  const goal = { id: 'g', target: 240000, start: 40000, due: '2027-04' };
  const t = (date, amount) => ({ kind: 'transfer', goal_id: 'g', date, amount });
  assert.equal(c.goalProgress(goal, c.tally([]), '2027-01').need, 50000);
  const halfway = c.goalProgress(goal, c.tally([t('2027-01-05', 20000)]), '2027-01');
  assert.deepEqual([halfway.need, halfway.now, halfway.status], [50000, 20000, 'open']); // the plan stays the same during the month
  assert.equal(c.goalProgress(goal, c.tally([t('2027-01-05', 50000)]), '2027-01').status, 'done');
  assert.equal(c.goalProgress(goal, c.tally([t('2027-01-05', 50000), t('2027-01-06', -50000)]), '2027-02').need, 66700);
  assert.equal(c.goalProgress(goal, c.tally([t('2027-01-05', 200000)]), '2027-01').status, 'reached');
  assert.equal(c.goalProgress(goal, c.tally([]), '2027-05').status, 'late');
  assert.equal(c.goalProgress({ ...goal, due: null }, c.tally([]), '2027-05').status, 'open');
});

test('a year, with averages over complete months', () => {
  const t = (date, amount, kind = 'expense') => ({ date, amount, kind, category_id: 'a' });
  const s = { categories: [{ id: 'a', name: 'A' }], totals: c.tally([t('2027-02-01', 100), t('2027-03-01', 300), t('2027-04-01', 50), t('2027-02-01', 1000, 'income'), t('2026-12-01', 7)]) };
  const y = c.yearSummary(s, 2027, '2027-04');
  assert.deepEqual([y.months.length, y.spent, y.income, y.saved, y.average, y.rows[0].average, y.count], [4, 450, 1000, 550, 133, 133, 3]);
  assert.equal(c.yearSummary(s, 2026, '2027-04').spent, 7);
});

test('only a phone can read its notification', async () => {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)), auth = crypto.getRandomValues(new Uint8Array(16));
  const body = await encrypt('Hello €', { p256dh: encode(pub), auth: encode(auth) });
  // the phone's side of RFC 8291, with node's own crypto
  const { createDecipheriv, hkdfSync } = await import('node:crypto');
  const salt = body.slice(0, 16), theirs = body.slice(21, 86), sealed = body.slice(86);
  const key = await crypto.subtle.importKey('raw', theirs, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = Buffer.from(await crypto.subtle.deriveBits({ name: 'ECDH', public: key }, pair.privateKey, 256));
  const secret = Buffer.from(hkdfSync('sha256', shared, auth, Buffer.concat([Buffer.from('WebPush: info\0'), pub, theirs]), 32));
  const d = createDecipheriv('aes-128-gcm', Buffer.from(hkdfSync('sha256', secret, salt, 'Content-Encoding: aes128gcm\0', 16)), Buffer.from(hkdfSync('sha256', secret, salt, 'Content-Encoding: nonce\0', 12)));
  d.setAuthTag(sealed.slice(-16));
  assert.equal(Buffer.concat([d.update(sealed.slice(0, -16)), d.final()]).toString(), 'Hello €\x02');
  assert.deepEqual(decode(encode(pub)), pub);
});

test('notifications only go to real push services', () => {
  assert.ok(isPushAddress('https://fcm.googleapis.com/fcm/send/abc'));
  assert.ok(isPushAddress('https://web.push.apple.com/abc'));
  for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/', 'https://fcm.googleapis.com:8080/', 'x', null]) assert.ok(!isPushAddress(bad));
});
