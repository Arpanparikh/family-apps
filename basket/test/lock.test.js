// The app lock: PINs, waiting after wrong ones, and when it asks again

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as lock from '../public/lock.js';

function phone(t) {
  const storage = new Map();
  let ahead = 0;
  const real = Date.now;
  t.mock.method(Date, 'now', () => real() + ahead);
  globalThis.localStorage = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k) };
  lock.configure({ key: 'x.lock', name: 'Test' });
  return { storage, wait: (seconds) => { ahead += seconds * 1000; } };
}

test('a PIN is never kept as it is, and only the right one works', async (t) => {
  const { storage } = phone(t);
  assert.equal(lock.status().on, false);
  for (const bad of ['', '123', '12a4', '123456789']) await assert.rejects(lock.setPin(bad));
  await lock.setPin('4826');
  assert.ok(!storage.get('x.lock').includes('4826'));
  await assert.rejects(lock.checkPin('4827'), /isn't right/);
  await lock.checkPin('4826');
  lock.clear();
  assert.deepEqual([lock.status().on, storage.size], [false, 0]);
});

test('after 5 wrong PINs you have to wait, longer every time, also after closing the app', async (t) => {
  const { wait } = phone(t);
  await lock.setPin('4826');
  for (let i = 0; i < 5; i++) await assert.rejects(lock.checkPin('0000'), /isn't right/);
  await assert.rejects(lock.checkPin('4826'), /Wait 30 seconds/);
  wait(31);
  await assert.rejects(lock.checkPin('0000'), /isn't right/);
  wait(31);
  await assert.rejects(lock.checkPin('4826'), /Too many tries/);
  wait(31);
  await lock.checkPin('4826');
  await assert.rejects(lock.checkPin('0000'), /isn't right/); // counting starts again
  await lock.checkPin('4826');
});

test('many tries at the same moment count too', async (t) => {
  phone(t);
  await lock.setPin('4826');
  const tries = await Promise.allSettled(['0000', '1111', '2222', '3333', '4444', '5555', '4826'].map((p) => lock.checkPin(p)));
  assert.equal(tries.filter((r) => r.status === 'fulfilled').length, 0);
});

test('asks again after the time you chose, and when the clock was turned back', async (t) => {
  const { wait } = phone(t);
  assert.equal(lock.isDue(), false); // no lock
  await lock.setPin('4826');
  assert.equal(lock.isDue(), false);
  wait(61);
  assert.equal(lock.isDue(), true);
  lock.setAfter(5);
  assert.equal(lock.isDue(), false);
  assert.equal(lock.isDue(Date.now() - 3600000), true);
  lock.setAfter(0);
  assert.equal(lock.isDue(), true);
  await lock.setPin('1234'); // a new PIN keeps the other choices
  assert.equal(lock.status().after, 0);
});
