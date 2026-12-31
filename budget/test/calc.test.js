import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as c from '../public/calc.js';

test('reads amounts and sums', () => {
  const ok = { '25.36+43+29.99': 9835, '12': 1200, '12.5': 1250, '.99': 99, '12,50': 1250, '1,234.50': 123450, '1,23,456': 12345600, '1,234': 123400,
    '$ 20': 2000, '50-20': 3000, '-20': -2000, '10+': 1000, '0.1+0.2': 30, '₹5,000': 500000, '1.10 + 2,20': 330 };
  for (const [text, cents] of Object.entries(ok)) assert.equal(c.parseAmount(text), cents, text);
  for (const text of ['', 'abc', '1.234', '1..2', '+', '1++2', '12,3456', '1e5', '99999999999999']) assert.equal(c.parseAmount(text), null, text);
});

test('dates', () => {
  assert.equal(c.addMonths('2026-12', 1), '2027-01');
  assert.equal(c.addMonths('2026-01', -1), '2025-12');
  assert.equal(c.monthEnd('2028-02'), '2028-02-29');
  assert.equal(c.isDate('2026-02-29'), false);
  assert.equal(c.dateIn('2026-02', 31), '2026-02-28');
});

test('limits carry over, and changing the past leaves later months alone', () => {
  const limits = [{ item: 'a', month: '2026-01', amount: 100 }];
  assert.equal(c.limitFor(limits, 'a', '2026-05'), 100);
  assert.equal(c.limitFor(limits, 'a', '2025-12'), 0);
  assert.deepEqual(c.limitChanges(limits, '2026-03', { a: 200 }, '2026-05'), [{ item: 'a', month: '2026-03', amount: 200 }, { item: 'a', month: '2026-04', amount: 100 }]);
  assert.deepEqual(c.limitChanges(limits, '2026-05', { a: 200 }, '2026-05'), [{ item: 'a', month: '2026-05', amount: 200 }]);
  assert.deepEqual(c.limitChanges(limits, '2026-05', { a: 100 }, '2026-05'), []);
});

test('warnings at 80% and over; fixed bills only when over', () => {
  assert.equal(c.statusOf(7999, 10000, 0), 'ok');
  assert.equal(c.statusOf(8000, 10000, 0), 'near');
  assert.equal(c.statusOf(10000, 10000, 0), 'full');
  assert.equal(c.statusOf(10001, 10000, 0), 'over');
  assert.equal(c.statusOf(10000, 10000, 1), 'ok');
  assert.equal(c.statusOf(10001, 10000, 1), 'over');
  assert.equal(c.statusOf(500, 0, 0), 'none');
});

const tx = (date, amount, category_id = 'a', kind = 'expense') => ({ date, amount, category_id, kind });
const state = (transactions, limits = []) => ({ categories: [{ id: 'a', name: 'A', fixed: 0, archived: 0 }], limits, transactions, totals: c.tally(transactions), first: transactions.filter((t) => t.kind === 'expense').map((t) => t.date).sort()[0] });

test('transfers are not spending', () => {
  const m = c.monthSummary(state([tx('2026-01-02', 3000), tx('2026-01-03', 50000, null, 'transfer'), tx('2026-01-01', 100000, null, 'income')], [{ item: 'a', month: '2026-01', amount: 5000 }]), '2026-01');
  assert.deepEqual([m.spent, m.moved, m.saved, m.left], [3000, 50000, 97000, 2000]);
});

test('suggestions', () => {
  const s = (t) => c.suggestions(state(t, [{ item: 'a', month: '2026-01', amount: 40000 }]), '2026-04', '2026-04');
  assert.equal(s([tx('2026-01-02', 45200), tx('2026-02-02', 47100), tx('2026-03-02', 200000)]).items[0].amount, 47500); // one extreme month is ignored
  assert.deepEqual(s([tx('2026-03-20', 45200), tx('2026-04-01', 100)]).items, []); // started halfway the month
  assert.deepEqual(s([tx('2026-04-01', 99900)]).items, []);                        // this month isn't complete
  assert.deepEqual(s([tx('2026-01-02', 40100), tx('2026-02-02', 40100), tx('2026-03-02', 40100)]).items, []); // fits already
});

test('repeats catch up and use the last day of short months', () => {
  const r = c.dueRepeats([{ id: 'r', day: 31, next_month: '2026-01' }], '2026-03-30');
  assert.deepEqual(r.add.map((x) => x.date), ['2026-01-31', '2026-02-28']);
  assert.deepEqual(r.next, [{ id: 'r', month: '2026-03', date: '' }]);
});

test('net worth uses the balance and rate of that time', () => {
  const s = {
    accounts: [{ id: 'x', type: 'savings', currency: 'INR' }, { id: 'y', type: 'loan', currency: 'CAD' }],
    balances: [{ account_id: 'x', date: '2026-01-10', amount: 6000000 }, { account_id: 'x', date: '2026-03-10', amount: 12000000 }, { account_id: 'y', date: '2026-02-01', amount: 50000 }],
    rates: [{ currency: 'INR', date: '2026-01-10', per_cad: 60 }, { currency: 'INR', date: '2026-03-10', per_cad: 64 }],
  };
  assert.deepEqual(c.netWorthSeries(s, '2026-03', '2026-03-15').map((p) => p.total), [100000, 50000, 137500]);
});

test('notes in the spreadsheet can never run as a formula', () => {
  const csv = c.toCsv({ categories: [], people: [], transactions: [{ ...tx('2026-01-01', -500), note: '=1+1, "x"' }] });
  assert.match(csv, /,-5\.00,"'=1\+1, ""x""",/);
});

test('repeats every week, every 2 weeks and every year', () => {
  const dates = (r, until) => c.dueRepeats([{ id: 'r', ...r }], until).add.map((x) => x.date);
  assert.deepEqual(dates({ every: '2weeks', day: 18, next_month: '2026-12', next_date: '2026-12-18' }, '2027-01-15'), ['2026-12-18', '2027-01-01', '2027-01-15']);
  assert.deepEqual(dates({ every: 'week', day: 24, next_month: '2027-02', next_date: '2027-02-24' }, '2027-03-09'), ['2027-02-24', '2027-03-03']);
  assert.deepEqual(dates({ every: 'year', day: 29, next_month: '2028-02', next_date: '2028-02-29' }, '2032-03-01'), ['2028-02-29', '2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29']);
  const { next } = c.dueRepeats([{ id: 'r', every: 'week', day: 31, next_month: '2026-12', next_date: '2026-12-31' }], '2026-12-31');
  assert.deepEqual(next, [{ id: 'r', month: '2027-01', date: '2027-01-07' }]);
});

test('adding to and taking off the sums gives the same as adding everything up', () => {
  const a = tx('2026-01-02', 3000), b = tx('2026-01-09', -500), d = { ...tx('2026-02-01', 900, null, 'transfer'), goal_id: 'g' };
  const sorted = (rows) => rows.filter((r) => r.n).sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));
  assert.deepEqual(sorted(c.adjustTotals(c.tally([a, b, d]), [a, d], [tx('2026-02-03', 7)])), sorted(c.tally([b, tx('2026-02-03', 7)])));
  assert.deepEqual(c.totals(c.tally([a, b]), '2026-01').by, { a: 2500 });
});

test('suggestions for a note', () => {
  const notes = [['Costco', 3], ['Gift from Costa', 9], ['Coffee', 5], ['Discount', 7], ['Café', 1], ['Cocoa', 0]].map(([note, n]) => ({ note, n, last: '2026-01-01' }));
  const found = (typed, max) => c.suggestNotes(notes, typed, max).map((n) => n.note);
  assert.deepEqual(found('co'), ['Coffee', 'Costco', 'Gift from Costa', 'Discount']); // nothing has "Cocoa" any more
  assert.deepEqual(found('cafe'), ['Café']);
  assert.deepEqual([found(' '), found('co', 1)], [[], ['Coffee']]);
});
