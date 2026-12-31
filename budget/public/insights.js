// Works out answers to questions, and what stood out in a month. No AI here: only sums.

import { addMonths, dateIn, limitFor, money, monthEnd, monthOf, monthSummary, totals, usedMonths } from './calc.js';

const plain = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
// a word in the note starts with the term: "gas" finds "Gas station", not "Vegas"
const hasTerm = (note, terms) => { const s = ` ${plain(note).replace(/[^\p{L}\p{N}]+/gu, ' ')}`; return terms.some((t) => s.includes(` ${plain(t)}`)); };
const monthFormat = new Intl.DateTimeFormat('en-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' }), dayFormat = new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const monthName = (m) => monthFormat.format(new Date(`${m}-01T00:00:00Z`)), onlyMonth = (m) => monthName(m).split(' ')[0], dayName = (d) => dayFormat.format(new Date(`${d}T00:00:00Z`));
const sum = (list) => list.reduce((n, x) => n + x.amount, 0);

// ---------- Questions

export const MEASURES = ['total', 'average', 'count', 'largest', 'latest', 'categories', 'months', 'left'];
const DONE = { expense: 'spent', income: 'received', transfer: 'moved to savings' };

// The sums per month are enough, unless it's about notes, single transactions or part of a month
const needsAll = (q) => q.terms.length > 0 || ['largest', 'latest'].includes(q.measure);
function bounds(state, q, today, from, to) {
  const months = usedMonths(state.totals);
  const start = from || (months[0] ? `${months[0]}-01` : today);
  return [start, to && to < today ? to : today];
}

// Which months have to be on this device: [from, to], or null if the sums will do
export function monthsFor(state, q, today) {
  if (q.measure === 'left') return null;
  const periods = [bounds(state, q, today, q.from, q.to), ...(q.compareFrom ? [bounds(state, q, today, q.compareFrom, q.compareTo)] : [])];
  const need = periods.flatMap(([from, to]) => (needsAll(q) ? [monthOf(from), monthOf(to)]
    : [...(from.endsWith('-01') ? [] : [monthOf(from)]), ...(to === monthEnd(monthOf(to)) && monthOf(to) !== monthOf(today) ? [] : [monthOf(to)])])).sort();
  return need.length ? [need[0], need.at(-1)] : null;
}

// Everything that fits, as { date or month, amount, n, category }
function gather(state, q, today, [from, to]) {
  const fits = (kind, category, note) => kind === q.kind && ((!q.categories.length && !q.terms.length) || q.categories.includes(category) || (q.terms.length > 0 && hasTerm(note, q.terms)));
  const whole = (m) => !needsAll(q) && m !== monthOf(today) && `${m}-01` >= from && monthEnd(m) <= to;
  return [
    ...state.totals.filter((r) => r.n > 0 && whole(r.month) && fits(r.kind, r.item, '')).map((r) => ({ month: r.month, category: r.item, amount: r.amount, n: r.n })),
    ...state.transactions.filter((t) => t.date >= from && t.date <= to && !whole(monthOf(t.date)) && fits(t.kind, t.category_id, t.note)).map((t) => ({ month: monthOf(t.date), category: t.category_id, amount: t.amount, n: 1, tx: t })),
  ];
}

const periodName = (from, to, today, open) => {
  if (open) return 'All months';
  const [a, b] = [monthOf(from), monthOf(to)];
  if (from.endsWith('-01') && (to === monthEnd(b) || to === today)) {
    if (a === b) return monthName(a);
    if (a.endsWith('-01') && (b.endsWith('-12') || to === today) && a.slice(0, 4) === b.slice(0, 4)) return a.slice(0, 4);
    return `${monthName(a)} to ${monthName(b)}`;
  }
  return from === to ? dayName(from) : `${dayName(from)} to ${dayName(to)}`;
};

// { answer, detail, rows: [[name, value]], transactions }
export function answerQuestion(state, q, today) {
  const name = (id) => state.categories.find((c) => c.id === id)?.name || 'Other', times = (n) => `${n} ${n === 1 ? 'transaction' : 'transactions'}`;
  const what = [...q.categories.map(name), ...(q.terms.length ? [`notes with ${q.terms.map((t) => `“${t}”`).join(', ')}`] : [])].join(' or ') || { expense: 'All spending', income: 'All income', transfer: 'All transfers' }[q.kind];

  if (q.measure === 'left') {
    const month = monthOf(today), t = totals(state.totals, month), some = q.categories.length ? q.categories : state.categories.map((c) => c.id);
    const rows = some.map((id) => ({ name: name(id), limit: limitFor(state.limits, id, month), spent: t.by[id] || 0 })).filter((r) => r.limit);
    if (!rows.length) return { answer: 'There’s no limit for that.', detail: `${q.categories.length ? what : 'All categories'} · ${monthName(month)}`, rows: [], transactions: [] };
    const left = rows.reduce((n, r) => n + r.limit - r.spent, 0);
    return { answer: left < 0 ? `${money(-left)} over the limit` : `${money(left)} left`, detail: `${q.categories.length ? what : 'All categories with a limit'} · ${monthName(month)}`, transactions: [],
      rows: rows.length > 1 ? rows.sort((a, b) => (a.limit - a.spent) - (b.limit - b.spent)).slice(0, 12).map((r) => [r.name, r.limit < r.spent ? `${money(r.spent - r.limit)} over` : `${money(r.limit - r.spent)} left`]) : [] };
  }

  const range = bounds(state, q, today, q.from, q.to), found = gather(state, q, today, range), total = sum(found), n = found.reduce((a, x) => a + x.n, 0);
  const label = periodName(...range, today, !q.from && !q.to), detail = `${what} · ${label}`;
  const newest = found.filter((x) => x.tx).map((x) => x.tx).sort((a, b) => (a.date === b.date ? b.created_at - a.created_at : a.date < b.date ? 1 : -1));
  const result = { detail: `${detail} · ${times(n)}`, rows: [], transactions: needsAll(q) ? newest.slice(0, 10) : [] };
  const group = (key, label2) => [...Map.groupBy(found, (x) => x[key])].map(([k, list]) => ({ k, label: label2(k), amount: sum(list) }));
  const compared = q.compareFrom && bounds(state, q, today, q.compareFrom, q.compareTo);
  if (!n && !compared) return { ...result, answer: 'Nothing found.', detail };

  if (compared) {
    const other = gather(state, q, today, compared), before = sum(other), diff = total - before, otherName = periodName(...compared, today, false);
    return { ...result, answer: diff === 0 ? `The same: ${money(total)}` : `${money(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'}`, detail: `${what} · ${label} compared with ${otherName}`, rows: [[label, money(total)], [otherName, money(before)]] };
  }
  if (q.measure === 'count') return { ...result, answer: `${n} ${n === 1 ? 'time' : 'times'}`, rows: [['Together', money(total)]] };
  if (q.measure === 'average') {
    let months = 0;
    for (let m = monthOf(range[0]); m <= monthOf(range[1]); m = addMonths(m, 1)) months++;
    return { ...result, answer: `${money(Math.round(total / months))} a month`, rows: [['Together', money(total)], ['Months', String(months)]] };
  }
  if (q.measure === 'largest') {
    const top = [...newest].sort((a, b) => b.amount - a.amount);
    return { ...result, answer: `${money(top[0].amount)}${top[0].note ? `, ${top[0].note}` : ''}, on ${dayName(top[0].date)}`, transactions: top.slice(0, 5) };
  }
  if (q.measure === 'latest') return { ...result, answer: `${dayName(newest[0].date)}: ${money(newest[0].amount)}${newest[0].note ? `, ${newest[0].note}` : ''}`, transactions: newest.slice(0, 5) };
  if (q.measure === 'categories' && q.kind === 'expense') {
    const rows = group('category', name).sort((a, b) => b.amount - a.amount);
    return { ...result, answer: `Most on ${rows[0].label}: ${money(rows[0].amount)}`, rows: [...rows.slice(0, 12).map((r) => [r.label, money(r.amount)]), ['Together', money(total)]] };
  }
  if (q.measure === 'months') {
    const rows = group('month', monthName).sort((a, b) => (a.k < b.k ? 1 : -1)), most = [...rows].sort((a, b) => b.amount - a.amount)[0];
    return { ...result, answer: rows.length > 1 ? `Most in ${most.label}: ${money(most.amount)}` : `${money(total)} ${DONE[q.kind]}`, rows: rows.slice(0, 24).map((r) => [r.label, money(r.amount)]) };
  }
  return { ...result, answer: total < 0 && q.kind === 'expense' ? `${money(-total)} back` : `${money(total)} ${DONE[q.kind]}` };
}

// ---------- A month in short

// What stood out, in plain sentences. Needs the transactions of this month and the one before.
// A month that isn't finished is compared with the same days of the month before.
export function monthFacts(state, month, today) {
  const now = month === monthOf(today), before = addMonths(month, -1), end = now ? today : monthEnd(month), same = now ? dateIn(before, Number(today.slice(8))) : monthEnd(before);
  const of = (m, until) => state.transactions.filter((t) => t.date.startsWith(m) && t.date <= until);
  const these = of(month, end), those = of(before, same), spent = these.filter((t) => t.kind === 'expense'), earlier = those.filter((t) => t.kind === 'expense');
  if (!spent.length) return [];
  const than = now ? `at this point in ${onlyMonth(before)}` : `in ${onlyMonth(before)}`, facts = [];
  const total = sum(spent), old = sum(earlier), diff = total - old;
  facts.push(`${money(total)} spent${now ? ' so far' : ''}${earlier.length ? diff === 0 ? `, the same as ${than}` : `, ${money(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than ${than}` : ''}.`);

  const income = sum(these.filter((t) => t.kind === 'income'));
  if (income && !now) facts.push(income >= total ? `${money(income)} received, so ${money(income - total)} was left over.` : `${money(income)} received, so ${money(total - income)} more was spent than came in.`);

  // the categories that changed most
  const by = (list) => Object.fromEntries([...Map.groupBy(list, (t) => t.category_id)].map(([k, l]) => [k, sum(l)])), a = by(spent), b = by(earlier);
  if (earlier.length) {
    const changes = state.categories.map((c) => ({ name: c.name, now: a[c.id] || 0, diff: (a[c.id] || 0) - (b[c.id] || 0), old: b[c.id] || 0 }))
      .filter((c) => Math.abs(c.diff) >= 1000 && Math.abs(c.diff) >= 0.15 * Math.max(c.now, c.old)).sort((x, y) => Math.abs(y.diff) - Math.abs(x.diff)).slice(0, 3);
    for (const c of changes) facts.push(`${c.name}: ${money(c.now)}, ${money(Math.abs(c.diff))} ${c.diff > 0 ? 'more' : 'less'} than ${than}.`);
  }
  for (const r of monthSummary(state, month).rows.filter((x) => x.status === 'over').sort((x, y) => x.left - y.left).slice(0, 3)) facts.push(`${r.name} is ${money(-r.left)} over its limit of ${money(r.limit)}.`);

  // everyday spending: without rent and other fixed bills
  const fixed = new Set(state.categories.filter((c) => c.fixed).map((c) => c.id)), everyday = spent.filter((t) => !fixed.has(t.category_id) && t.amount > 0), all = sum(everyday);
  if (everyday.length >= 5) {
    const weekend = sum(everyday.filter((t) => [0, 6].includes(new Date(`${t.date}T00:00:00Z`).getUTCDay())));
    facts.push(`${Math.round((weekend / all) * 100)}% of everyday spending was on Saturdays and Sundays.`);
    const top = everyday.reduce((x, y) => (y.amount > x.amount ? y : x));
    facts.push(`The largest everyday expense was ${money(top.amount)} for ${state.categories.find((c) => c.id === top.category_id)?.name || 'something else'}, on ${dayName(top.date).replace(/, \d{4}$/, '')}.`);
  }
  if (!now) {
    const months = [1, 2, 3].map((n) => addMonths(month, -n)).filter((m) => totals(state.totals, m).n > 0);
    if (months.length === 3) facts.push(`The 3 months before, it was ${money(Math.round(months.reduce((n, m) => n + totals(state.totals, m).expense, 0) / 3))} a month on average.`);
  }
  return facts;
}
