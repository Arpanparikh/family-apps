// What Budget does with Gemini's answers

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { day, expense, newServer } from './server.js';

async function start(t, answer, env = { GEMINI_KEY: 'secret' }) {
  const server = newServer(env), sam = server.browser(), asked = [];
  await sam.join('Sam');
  t.mock.method(globalThis, 'fetch', async (url, o) => { asked.push(JSON.parse(o.body)); return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }); });
  return { ...server, sam, asked };
}
const t1 = (more) => ({ kind: 'expense', amount: 45.2, category: 'Groceries', date: day(-1), note: 'Costco', ...more });

test('transactions: in cents, with your own categories, and nothing is saved by itself', async (t) => {
  const { db, sam, asked } = await start(t, { transactions: [t1(), t1({ amount: 4.5, category: 'Nonsense', date: '2999-01-01', note: ' Coffee ' }), t1({ amount: -12.345, note: 'Refund' }),
    t1({ kind: 'income', amount: -2000, category: 'none', note: 'Salary' }), t1({ amount: 0 }), t1({ amount: 'a lot' }), null] });
  await sam.change('saveTransaction', expense(99900, { note: 'Private thing' }));
  const { transactions } = await sam.call('ai', { text: '45.20 at Costco yesterday', today: day(0) });
  assert.deepEqual(transactions, [
    { kind: 'expense', amount: 4520, note: 'Costco', date: day(-1), category_id: 'c-groceries' }, { kind: 'expense', amount: 450, note: 'Coffee', date: day(0), category_id: '' },
    { kind: 'expense', amount: -1235, note: 'Refund', date: day(-1), category_id: 'c-groceries' }, { kind: 'income', amount: 200000, note: 'Salary', date: day(-1), category_id: null }].map((x) => (x.amount === -1235 ? { ...x, amount: transactions[2].amount } : x)));
  assert.ok([-1234, -1235].includes(transactions[2].amount));
  assert.equal(db.rows('SELECT * FROM transactions').length, 1);
  const sent = JSON.stringify(asked[0]);
  assert.ok(sent.includes(day(0)) && sent.includes('Groceries') && !/Private thing|999|Sam/.test(sent.replace(/29990101|maxOutputTokens/g, '')));
});

test('a picture, and what is refused', async (t) => {
  const { browser, sam, asked } = await start(t, { transactions: [t1()] });
  assert.equal((await sam.call('ai', { files: [{ type: 'image/jpeg', data: 'AAAA' }] })).transactions.length, 1);
  assert.equal(asked[0].contents[0].parts[0].inlineData.data, 'AAAA');
  for (const wrong of [{ text: ' ' }, { files: [] }, { files: [{ type: 'text/html', data: 'AAAA' }] }]) assert.equal((await sam.call('ai', wrong)).status, 400);
  assert.equal((await browser().call('ai', { text: 'x' })).status, 401);
  assert.deepEqual(await sam.call('ai'), { status: 200, ready: true }); // never the key itself
  assert.equal(asked.length, 1);
  const none = await start(t, {}, {});
  assert.deepEqual([(await none.sam.call('ai')).ready, (await none.sam.call('ai', { text: '5 coffee' })).status], [false, 503]);
});
