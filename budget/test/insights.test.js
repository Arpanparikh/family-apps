// Answers to questions, and the month in short. The sums are the app's own.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tally } from '../public/calc.js';
import { answerQuestion, monthFacts, monthsFor } from '../public/insights.js';
import { day, expense, newServer } from './server.js';

const TODAY = '2026-12-20';
const t = (date, dollars, category_id, note = '', kind = 'expense') => ({ id: date + note, date, amount: Math.round(dollars * 100), category_id, note, kind, created_at: 1 });
const ALL = [
  t('2026-01-10', 300, 'car', 'Winter tires'), t('2026-09-01', 900, 'rent'), t('2026-10-01', 900, 'rent'), t('2026-11-01', 900, 'rent'), t('2026-12-01', 900, 'rent'),
  t('2026-11-07', 40, 'food', 'Costco'), t('2026-11-14', 50, 'food', 'Market'), t('2026-11-28', 60, 'food', 'Costco'), t('2026-11-20', 30, 'fun', 'Gas station'),
  t('2026-12-05', 120, 'food', 'Costco'), t('2026-12-06', 20, 'fun', 'Cinema'), t('2026-12-08', 25, 'fun', 'Las Vegas show'), t('2026-12-12', 45, 'car', 'Gas'), t('2026-12-15', 10, 'food', 'Market'), t('2026-12-16', -10, 'food', 'Refund'),
  t('2026-11-30', 3000, null, 'Salary', 'income'), t('2026-12-15', 3000, null, 'Salary', 'income'),
];
const make = (transactions = ALL) => ({
  transactions, totals: tally(ALL), limits: [{ item: 'food', month: '2026-01', amount: 10000 }, { item: 'fun', month: '2026-01', amount: 10000 }],
  categories: [{ id: 'rent', name: 'Rent', fixed: 1 }, { id: 'food', name: 'Groceries', fixed: 0 }, { id: 'fun', name: 'Going out', fixed: 0 }, { id: 'car', name: 'Car', fixed: 0 }],
});
const Q = (measure, more) => ({ measure, kind: 'expense', terms: [], categories: [], from: '', to: '', ...more });
const ask = (measure, more, state = make()) => answerQuestion(state, Q(measure, more), TODAY);

test('how much, how often and on average', () => {
  assert.equal(ask('total', { categories: ['food'], from: '2026-12-01', to: TODAY }).answer, '$120.00 spent'); // the refund is taken off
  assert.equal(ask('total', { from: '2026-12-01', to: '2026-12-31', kind: 'income' }).answer, '$3,000.00 received');
  assert.equal(ask('count', { terms: ['costco'] }).answer, '3 times');
  const r = ask('average', { categories: ['rent'], from: '2026-09-01', to: '2026-12-31' });
  assert.deepEqual([r.answer, r.detail], ['$900.00 a month', 'Rent · September 2026 to December 2026 · 4 transactions']);
  assert.equal(ask('total', { terms: ['caviar'] }).answer, 'Nothing found.');
});

test('a wide subject: the category or a word in the note, and only at the start of a word', () => {
  const r = ask('total', { categories: ['car'], terms: ['gas', 'parking'], from: '2026-01-01', to: TODAY });
  assert.deepEqual([r.answer, r.transactions.length], ['$375.00 spent', 3]); // not Las Vegas
  assert.match(r.detail, /^Car or notes with “gas”, “parking” · 2026 · 3 transactions$/);
});

test('largest, latest, categories, months and two periods', () => {
  assert.equal(ask('largest', { categories: ['food'] }).answer, '$120.00, Costco, on Dec. 5, 2026'.replace('Dec.', ask('largest', { categories: ['food'] }).answer.includes('Dec.') ? 'Dec.' : 'Dec'));
  assert.match(ask('latest', { terms: ['market'] }).answer, /15, 2026: \$10\.00, Market$/);
  assert.equal(ask('categories', { from: '2026-12-01', to: TODAY }).answer, 'Most on Rent: $900.00');
  assert.equal(ask('months', { categories: ['food'] }).answer, 'Most in November 2026: $150.00');
  const r = ask('total', { categories: ['food'], from: '2026-12-01', to: TODAY, compareFrom: '2026-11-01', compareTo: '2026-11-30' });
  assert.deepEqual([r.answer, r.rows], ['$30.00 less', [['December 2026', '$120.00'], ['November 2026', '$150.00']]]);
});

test('what can still be spent', () => {
  assert.equal(ask('left', { categories: ['fun'] }).answer, '$55.00 left');
  assert.equal(ask('left', { categories: ['food'] }).answer, '$20.00 over the limit');
  assert.deepEqual(ask('left').rows, [['Groceries', '$20.00 over'], ['Going out', '$55.00 left']]);
  assert.match(ask('left', { categories: ['car'] }).answer, /no limit/);
});

test('older transactions are only loaded when the sums are not enough, and the answer is the same', () => {
  const few = make(ALL.filter((x) => x.date >= '2026-12-01')), year = { from: '2026-01-01', to: TODAY };
  // only this month, and that is always on the device
  assert.deepEqual(monthsFor(few, Q('total', { ...year, categories: ['food'] }), TODAY), ['2026-12', '2026-12']);
  assert.equal(ask('total', { ...year, categories: ['food'] }, few).answer, ask('total', { ...year, categories: ['food'] }).answer);
  assert.equal(ask('months', {}, few).answer, ask('months').answer);
  assert.deepEqual(monthsFor(few, Q('total', { ...year, terms: ['gas'] }), TODAY), ['2026-01', '2026-12']);
  assert.deepEqual(monthsFor(few, Q('largest', { from: '2026-11-01', to: '2026-11-30' }), TODAY), ['2026-11', '2026-11']);
  assert.deepEqual(monthsFor(few, Q('total', { from: '2026-10-15', to: '2026-11-30' }), TODAY), ['2026-10', '2026-10']);
  assert.equal(monthsFor(few, Q('total', { from: '2026-10-01', to: '2026-11-30' }), TODAY), null);
  assert.equal(monthsFor(few, Q('left'), TODAY), null);
});

test('a month in short: the same days of the month before, limits, and weekends', () => {
  const facts = monthFacts(make(), '2026-12', TODAY);
  assert.equal(facts[0], '$1,110.00 spent so far, $90.00 more than at this point in November.'); // without what came after the 20th
  assert.ok(facts.includes('Groceries is $20.00 over its limit of $100.00.'), facts.join(' | '));
  assert.ok(facts.some((x) => x === 'Groceries: $120.00, $30.00 more than at this point in November.'));
  assert.ok(facts.includes('84% of everyday spending was on Saturdays and Sundays.'), facts.join(' | '));
  const old = monthFacts(make(), '2026-11', TODAY);
  assert.match(old[0], /^\$1,080\.00 spent, \$180\.00 more than in October\.$/);
  assert.ok(old.includes('$3,000.00 received, so $1,920.00 was left over.'));
  assert.deepEqual(monthFacts(make(), '2026-08', TODAY), []);
});

test('the server: only the question and category names go to Gemini, and a strange search is cleaned up', async (tt) => {
  const server = newServer({ GEMINI_KEY: 'k' }), sam = server.browser(), asked = [];
  await sam.join('Sam');
  await sam.change('saveTransaction', expense(98700, { note: 'Private thing' }));
  let answer = { understood: true, measure: 'total', kind: 'odd', categories: ['Groceries', 'Nope'], terms: ['Car', 'car', ''], from: '2026-12-31', to: '2026-01-01', compareFrom: '', compareTo: '2026-01-01' };
  tt.mock.method(globalThis, 'fetch', async (url, o) => { asked.push(o.body); return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }); });
  const { status, ...q } = await sam.call('ai-question', { text: 'What did we spend on the car?', today: day(0) });
  assert.deepEqual(q, { understood: true, measure: 'total', kind: 'expense', terms: ['car'], from: '2026-01-01', to: '2026-12-31', categories: ['c-groceries'] });
  assert.ok(asked[0].includes('Groceries') && !/Private|987|Sam/.test(asked[0]));
  for (const odd of [{ understood: false }, { understood: true, measure: 'constructor' }, null]) { answer = odd; assert.equal((await sam.call('ai-question', { text: 'x' })).understood, false); }
  answer = { sentences: ['You spent $1,110.00.', 'Rent was $950.'] };
  assert.equal((await sam.call('ai-month', { month: 'December 2026', facts: ['$1,110.00 spent.', 'Rent: $900.00.'] })).text, 'You spent $1,110.00.');
  assert.equal((await server.browser().call('ai-question', { text: 'x' })).status, 401);
});
