// The app on several phones with the real server behind it: bad connections, undo, and loading History

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPhone } from './phone.js';
import { newServer } from './server.js';

async function family(...names) {
  const server = newServer(), phones = [];
  for (const name of names) {
    const browser = server.browser();
    await browser.join(name);
    const phone = newPhone(browser, name);
    await phone.Sync.sync();
    phones.push(phone);
  }
  return { ...server, phones };
}
const idOf = (phone, name) => phone.state.items.find((i) => i.name === name).id;

test('changes without a connection survive closing the app, and are sent later', async () => {
  const { phones: [sam, kim] } = await family('Sam', 'Kim');
  await sam.api('POST', 'items', { name: 'Milk' });
  await sam.Sync.sync();
  sam.net.mode = 'off';
  await sam.api('PATCH', 'items/' + idOf(sam, 'Milk'), { checked: true });
  await sam.api('POST', 'items', { name: 'Tea' });
  await sam.Sync.sync();
  const again = sam.reopen();
  assert.deepEqual([again.list, again.Sync.waiting()], [['Milk x', 'Tea'], 2]);
  await again.Sync.sync();
  await kim.Sync.sync();
  assert.deepEqual([again.Sync.waiting(), kim.list], [0, ['Milk x', 'Tea']]);
});

test("a lost answer doesn't add anything twice; a Wi-Fi sign-in page loses nothing", async () => {
  const { phones: [sam, kim] } = await family('Sam', 'Kim');
  sam.net.mode = 'lost';
  await sam.api('POST', 'trips', { store: 'Aldi', items: [{ name: 'Milk', price: 2 }] });
  await sam.Sync.sync();
  sam.net.mode = 'wifi';
  await sam.Sync.sync();
  assert.equal(sam.Sync.waiting(), 1);
  sam.net.mode = 'ok';
  await sam.Sync.sync();
  await kim.Sync.sync();
  assert.deepEqual([sam.Sync.waiting(), sam.state.trips.length, kim.state.trips.length], [0, 1, 1]);
});

test('a receipt is saved once, also when it is sent again after a lost answer', async () => {
  const { phones: [sam] } = await family('Sam');
  const receipt = { store: 'Aldi', receipt: true, listIds: [], items: [{ name: 'Milk', price: 2 }] };
  const normal = sam.Sync.sync;
  await normal();
  sam.net.mode = 'lost';
  assert.equal(await sam.Sync.direct('POST', 'trips', receipt), null);
  assert.match(sam.toasts.at(-1), /Can't reach/);
  sam.net.mode = 'ok';
  assert.ok(await sam.Sync.direct('POST', 'trips', receipt));
  assert.equal(sam.state.trips.length, 1);
});

test('you hear about a change that could not be saved, but not about harmless ones', async () => {
  const { phones: [sam, kim] } = await family('Sam', 'Kim');
  for (const name of ['Milk', 'Tea']) await sam.api('POST', 'items', { name });
  await sam.Sync.sync(); await kim.Sync.sync();
  sam.net.mode = 'off';
  await sam.api('PATCH', 'items/' + idOf(sam, 'Milk'), { note: 'blue' });
  await sam.api('PATCH', 'items/' + idOf(sam, 'Tea'), { checked: true });
  for (const name of ['Milk', 'Tea']) await kim.api('DELETE', 'items/' + idOf(kim, name));
  await kim.Sync.sync();
  sam.net.mode = 'ok';
  await sam.Sync.sync();
  assert.deepEqual([sam.list, sam.problems.length, sam.Sync.waiting()], [[], 1, 0]);
  assert.match(sam.problems[0], /^Milk: /);
});

test('undo works before and after the change was sent', async () => {
  const { phones: [sam, kim] } = await family('Sam', 'Kim');
  await sam.api('POST', 'items', { name: 'Milk' });
  for (const mode of ['off', 'ok']) {
    sam.net.mode = mode;
    const undo = sam.Sync.remember({ itemIds: [idOf(sam, 'Milk')] });
    await sam.api('DELETE', 'items/' + idOf(sam, 'Milk'));
    await sam.Sync.sync();
    assert.deepEqual(sam.list, []);
    await undo()();
    sam.net.mode = 'ok';
    await sam.Sync.sync(); await kim.Sync.sync();
    assert.deepEqual([sam.list, kim.list], [['Milk'], ['Milk']]);
  }
});

test('History is loaded 10 at a time, and stays on the phone', async () => {
  const { browser, phones: [sam] } = await family('Sam');
  for (let i = 1; i <= 25; i++) await sam.api('POST', 'trips', { store: 'S' + i, date: `2026-11-${String(i).padStart(2, '0')}`, items: [{ name: 'Milk' }] });
  await sam.Sync.sync();
  const b = browser();
  await b.join('Kim');
  const kim = newPhone(b, 'Kim');
  await kim.Sync.sync();
  const all = Object.keys(kim.state.summary.trips);
  assert.deepEqual([kim.state.trips.length, all.length], [10, 25]);
  const older = all.filter((id) => !kim.state.trips.some((t) => t.id === id)).slice(0, 10);
  kim.net.mode = 'off';
  assert.equal(await kim.Sync.need(older), false);
  kim.net.mode = 'ok';
  assert.equal(await kim.Sync.need(older), true);
  assert.equal(await kim.Sync.need(older), false); // there already
  assert.equal(kim.reopen().state.trips.length, 20);
  // a purchase that was never loaded is deleted by someone else
  const gone = all.find((id) => !kim.state.trips.some((t) => t.id === id));
  await sam.api('DELETE', 'trips/' + gone);
  await sam.Sync.sync(); await kim.Sync.sync();
  assert.equal(Object.keys(kim.state.summary.trips).length, 24);
});

test('a copy from an older version of the app is continued, or fetched again when it has to be', async () => {
  const { phones: [sam] } = await family('Sam');
  await sam.api('POST', 'trips', { store: 'Aldi', items: [{ name: 'Milk' }] });
  await sam.Sync.sync();
  const { data: { summary, ...data } } = JSON.parse(sam.storage.get('basket.copy'));
  for (const [copy, asks] of [[{ format: 2, data }, `/api/state?recent=1&since=${data.version}`], [data, '/api/state?recent=1']]) {
    sam.storage.set('basket.copy', JSON.stringify(copy));
    const phone = sam.reopen();
    assert.deepEqual(Object.keys(phone.state.summary.items), ['milk']); // at once, before asking
    await phone.Sync.sync();
    assert.deepEqual([phone.net.requests, phone.state.trips.length], [[asks], 1]);
  }
});

test('nothing stays on a phone that was removed', async () => {
  const { phones: [sam], db } = await family('Sam');
  await sam.api('POST', 'items', { name: 'Milk' });
  await sam.Sync.sync();
  db.exec('DELETE FROM devices');
  await sam.Sync.sync();
  assert.deepEqual([...sam.storage.keys()], []);
});

test('Basket asks for news less often when nobody uses it, or when it fails', async () => {
  const { phones: [sam, kim] } = await family('Sam', 'Kim');
  // how many requests in a number of minutes, with the app calling poll() every 4 seconds
  async function during(phone, minutes) {
    phone.net.requests.length = 0;
    for (let s = 0; s < minutes * 60; s += 4) {
      phone.clock.ahead += 4000;
      phone.Sync.poll();
      do { await new Promise(setImmediate); await new Promise(setImmediate); } while (phone.net.open);
      await new Promise(setImmediate);
    }
    return phone.net.requests.length;
  }
  const between = (n, low, high) => assert.ok(n >= low && n <= high, `${n} requests, expected ${low} to ${high}`);
  await kim.Sync.sync();
  between(await during(kim, 1), 13, 16);
  between(await during(kim, 9), 24, 30);
  between(await during(kim, 60), 58, 62);
  // something happens: back to a quick pace
  await sam.api('POST', 'items', { name: 'Milk' });
  await sam.Sync.sync();
  await during(kim, 1);
  assert.deepEqual(kim.list, ['Milk']);
  const busy = newPhone({ raw: () => Promise.resolve(Response.json({ error: 'Server error' }, { status: 500 })) }, 'X');
  between(await during(busy, 1), 3, 6);
});
