// Saved lists, and suggestions while typing

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggest } from '../public/rules.js';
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
  return phones;
}

test('a saved list: made, changed and deleted, and the other phone follows', async () => {
  const [sam, kim] = await family('Sam', 'Kim');
  sam.net.mode = 'off'; // also without a connection
  const made = await sam.api('POST', 'lists', { name: ' Taco night ', items: [{ name: 'Tortillas', qty: '2', category: 'Bakery', stores: ['Aldi', 'Aldi'] }, { name: 'tortillas' }, { name: ' ' }, { name: 'Beans', price: 3 }] });
  sam.net.mode = 'ok';
  await sam.Sync.sync(); await kim.Sync.sync();
  const [list] = kim.state.lists;
  assert.deepEqual([list.name, list.items], ['Taco night', [{ name: 'Tortillas', qty: '2', category: 'Bakery', stores: ['Aldi'] }, { name: 'Beans', qty: '', category: 'Other', stores: [] }]]);
  assert.deepEqual(kim.state.stores, []); // saving a list doesn't add store tabs
  const id = made.body.id;
  await kim.api('PATCH', 'lists/' + id, { base: list.updatedAt, name: 'Tacos', items: [{ name: 'Salsa' }] });
  await kim.Sync.sync();
  // Sam changed the old one meanwhile: told, and nothing is overwritten
  await sam.api('PATCH', 'lists/' + id, { base: list.updatedAt, name: 'Mine', items: [{ name: 'Rice' }] });
  await sam.Sync.sync();
  assert.deepEqual([sam.state.lists[0].name, sam.problems.length], ['Tacos', 1]);
  await sam.api('DELETE', 'lists/' + id);
  await sam.Sync.sync(); await kim.Sync.sync();
  assert.deepEqual(kim.state.lists, []);
});

test('a list needs a name of its own and something on it', async () => {
  const [sam] = await family('Sam');
  const items = [{ name: 'Milk' }];
  assert.ok(await sam.api('POST', 'lists', { name: 'Basics', items }));
  for (const wrong of [{ name: '', items }, { name: 'basics', items }, { name: 'Empty', items: [] }]) assert.equal(await sam.api('POST', 'lists', wrong), null);
  assert.equal(sam.state.lists.length, 1);
});

test('a phone with a copy from before saved lists can use them', async () => {
  const [sam] = await family('Sam');
  const copy = JSON.parse(sam.storage.get('basket.copy'));
  delete copy.data.lists;
  sam.storage.set('basket.copy', JSON.stringify(copy));
  const again = sam.reopen();
  assert.ok(await again.api('POST', 'lists', { name: 'Basics', items: [{ name: 'Milk' }] }));
  await again.Sync.sync();
  assert.equal(again.state.lists.length, 1);
});

test('suggestions: the start of the name first, then a word in it, then what you buy most', () => {
  const items = [['Milk', 3], ['Oat milk', 9], ['Mild salsa', 5], ['Buttermilk', 20], ['Crème fraîche', 1], ['Eggs', 50]].map(([name, count]) => ({ name, count, lastDate: '2026-01-01' }));
  const names = (typed, max) => suggest(items, typed, max).map((i) => i.name);
  assert.deepEqual(names('mil'), ['Mild salsa', 'Milk', 'Oat milk', 'Buttermilk']);
  assert.deepEqual(names(' MIL ', 2), ['Mild salsa', 'Milk']);
  assert.deepEqual(names('creme'), ['Crème fraîche']);
  assert.deepEqual(names('g'), []); // a single letter only finds the start of a word
  assert.deepEqual([names(''), names('(')], [[], []]);
});
