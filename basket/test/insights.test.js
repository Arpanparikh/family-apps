// Answers to questions, and the month in short. The sums are the app's own.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerQuestion, monthFacts } from '../public/insights.js';
import { summarize } from '../public/rules.js';
import { onlyTrue } from '../src/gemini.js';
import { newServer } from './server.js';

const f = { money: (n) => '$' + n.toFixed(2), day: (d) => d, month: (m) => m }, TODAY = '2026-12-20';
const trip = (date, store, total, ...items) => ({ id: date + store, date, store, total, createdAt: date, items: items.map(([name, category, price = null, qty = '']) => ({ name, category, price, qty })) });
const HISTORY = summarize([
  trip('2026-09-01', 'Aldi', 10, ['AA batteries', 'Electronics', 8, '8 pack'], ['Milk', 'Dairy & Eggs', 3.5, '2 L']),
  trip('2026-11-05', 'Costco', 60, ['Milk', 'Dairy & Eggs', 3, '2 L'], ['Shampoo', 'Personal Care', 9]),
  trip('2026-11-25', 'Aldi', 30, ['Milk', 'Dairy & Eggs', 3.5, '2 L'], ['Large eggs', 'Dairy & Eggs', 4]),
  trip('2026-12-02', 'Aldi', 20, ['Milk', 'Dairy & Eggs', 4, '2 L'], ['Ham', 'Meat & Fish', 12]),
  trip('2026-12-12', 'Costco', 90, ['Milk', 'Dairy & Eggs'], ['Rechargeable battery', 'Electronics', 20]),
]);
const ask = (measure, more) => answerQuestion(HISTORY, { measure, terms: [], stores: [], categories: [], from: '', to: '', ...more }, TODAY, f);

test('when, how many times and how often', () => {
  const r = ask('last', { terms: ['battery', 'batteries'] });
  assert.equal(r.answer, '2026-12-12, at Costco');
  assert.deepEqual(r.rows[1], ['2026-09-01, Aldi', 'AA batteries · 8 pack · $8.00']);
  assert.match(r.detail, /Rechargeable battery, AA batteries · all of History/);
  assert.equal(ask('last').answer, '2026-12-12, at Costco');
  assert.equal(ask('count', { terms: ['milk'] }).answer, '5 times');
  assert.equal(ask('count', { stores: ['aldi'] }).answer, '3 purchases');
  assert.equal(ask('often', { terms: ['milk'], from: '2026-11-01' }).answer, 'About every 12 days');
  assert.equal(ask('often', { terms: ['shampoo'] }).answer, 'Only once so far');
});

test('a word is only found at the start of a word', () => {
  assert.equal(ask('count', { terms: ['ham'] }).answer, '1 time'); // not Shampoo
  assert.equal(ask('count', { terms: ['egg'] }).answer, '1 time');
  assert.equal(ask('last', { terms: ['caviar'] }).answer, 'Nothing found in History.');
});

test('money: whole purchases, or only the products asked about', () => {
  assert.equal(ask('spent', { from: '2026-12-01', to: TODAY }).answer, '$110.00 spent');
  assert.equal(ask('spent', { stores: ['costco'] }).answer, '$150.00 spent');
  const milk = ask('spent', { terms: ['milk'] });
  assert.deepEqual([milk.answer, milk.rows], ['$14.00 spent', [['Bought', '5 times'], ['Without a price', '1 time']]]);
  assert.equal(ask('spent', { categories: ['Electronics'] }).answer, '$28.00 spent');
  assert.deepEqual(ask('spent', { from: '2026-12-01', to: TODAY, compareFrom: '2026-11-01', compareTo: '2026-11-30' }).answer, '$20.00 more');
  assert.equal(ask('stores').answer, 'Most at Costco: $150.00');
  assert.equal(ask('months').answer, 'Most in 2026-12: $110.00');
});

test('cheapest and most bought', () => {
  const r = ask('cheapest', { terms: ['milk'] });
  assert.deepEqual([r.answer, r.rows.length], ['$3.00 at Costco', 2]);
  assert.equal(ask('top').answer, 'Milk, 5 times');
  assert.match(ask('cheapest').answer, /Ask about a product/);
});

test('a month in short: compared with the same days before, and price changes', () => {
  const facts = monthFacts(HISTORY, '2026-12', TODAY, f);
  assert.equal(facts[0], "2 purchases so far, together $110.00. That's $50.00 more than at this point in 2026-11."); // not the one of the 25th
  assert.ok(facts.includes('Most was spent at Costco ($90.00), Aldi ($20.00).'));
  assert.ok(facts.includes('Bought most often: Milk (2 times).'));
  assert.ok(facts.includes('Milk (2 L) at Aldi went up from $3.50 to $4.00.'));
  assert.match(monthFacts(HISTORY, '2026-11', TODAY, f)[0], /^2 purchases, together \$90\.00/);
  assert.deepEqual(monthFacts(HISTORY, '2026-10', TODAY, f), []);
});

test('a sentence with a number that is not in the facts is not shown', () => {
  const facts = ['$1,110.00 spent, $50.00 more than in November.'];
  assert.deepEqual(onlyTrue(['You spent $1,110 in total.', 'That is $60 more.', 'A busy month.', 'It was 4.7% more.'], facts), ['You spent $1,110 in total.', 'A busy month.']);
});

test('the server: only the question goes to Gemini, and a strange search is cleaned up', async (t) => {
  const server = newServer({ GEMINI_KEY: 'k' }), sam = server.browser(), asked = [];
  await sam.join('Sam');
  await sam.call('POST', 'changes', { changes: [{ id: crypto.randomUUID(), method: 'POST', resource: 'trips', body: { store: 'Secret shop', items: [{ name: 'Private thing' }] } }] });
  let answer = { understood: true, measure: 'last', terms: ['Battery', 'battery', 'x', 5], stores: [], categories: ['Electronics', 'Nope'], from: '2026-12-31', to: '2026-01-01', compareFrom: '2026-02-30', compareTo: '' };
  t.mock.method(globalThis, 'fetch', async (url, o) => { asked.push(o.body); return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }); });
  const { status, ...q } = await sam.call('POST', 'ai/question', { text: 'When did we last buy batteries?', today: '2026-12-20' });
  assert.deepEqual(q, { understood: true, measure: 'last', terms: ['battery'], stores: [], categories: ['Electronics'], from: '2026-01-01', to: '2026-12-31' });
  assert.ok(!/Secret|Private|Sam/.test(asked[0]));
  for (const odd of [{ understood: false }, { understood: true, measure: 'delete' }, null, 'x']) { answer = odd; assert.equal((await sam.call('POST', 'ai/question', { text: 'x' })).understood, false); }
  assert.equal((await sam.call('POST', 'ai/question', { text: '' })).status, 400);

  answer = { sentences: ['You spent $110.00.', 'That is $999 more.'] };
  assert.equal((await sam.call('POST', 'ai/month', { month: 'December 2026', facts: ['$110.00 spent', 'Busy'] })).text, 'You spent $110.00.');
  answer = { sentences: ['You spent $5.'] };
  assert.equal((await sam.call('POST', 'ai/month', { month: 'December 2026', facts: ['$110.00 spent', 'Busy'] })).status, 422);
  assert.equal((await sam.call('POST', 'ai/month', { facts: 'x' })).status, 400);
  assert.equal((await server.browser().call('POST', 'ai/question', { text: 'x' })).status, 401);
});
