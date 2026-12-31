// The rules and sums of the app. No screen or network code, so it can be tested (npm test)
// and used by both the phone and the server.

export const INCOME = '_income';
export const WARN_AT = 0.8;
export const MAX_AMOUNT = 1e12; // cents
export const CURRENCIES = ['CAD', 'INR', 'USD', 'GBP', 'EUR'];
export const ACCOUNT_TYPES = {
  cash: 'Bank account', savings: 'Savings', investment: 'Investments', property: 'Property', gold: 'Gold',
  vehicle: 'Vehicle', other: 'Other', card: 'Credit card', loan: 'Loan', mortgage: 'Mortgage',
};
export const DEBT_TYPES = ['card', 'loan', 'mortgage'];
export const isDebt = (account) => DEBT_TYPES.includes(account.type);

// ---------- Amounts

function parseNumber(text) {
  let s = text;
  if (/^\d{1,3}(,\d{2,3})*,\d{3}(\.\d*)?$/.test(s)) s = s.replace(/,/g, ''); // 1,234.50 and 1,23,456
  else if (/^\d*,\d{1,2}$/.test(s)) s = s.replace(',', '.');                 // 12,50 (French keyboards)
  if (!/^(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const [whole, part = ''] = s.split('.');
  if (part.length > 2) return null;
  return Number(whole || 0) * 100 + Number(part.padEnd(2, '0'));
}

// "25.36+43+29.99" -> 9835 cents. null if it isn't an amount.
export function parseAmount(text) {
  const s = String(text).replace(/[\s$₹£€ ]/g, '').replace(/[−–]/g, '-').replace(/\+$/, '');
  if (!/^[+-]?[^+-]+([+-][^+-]+)*$/.test(s)) return null;
  let total = 0;
  for (const [, sign, number] of s.matchAll(/([+-]?)([^+-]+)/g)) {
    const cents = parseNumber(number);
    if (cents === null) return null;
    total += sign === '-' ? -cents : cents;
  }
  return Math.abs(total) <= MAX_AMOUNT ? total : null;
}

export const isSum = (text) => /\d\s*[+\-−–]\s*[\d.]/.test(text);

const formats = {};
export function money(cents, currency = 'CAD', { whole = false } = {}) {
  const key = currency + whole;
  formats[key] ||= new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-CA', {
    style: 'currency', currency, currencyDisplay: 'narrowSymbol',
    ...(whole ? { maximumFractionDigits: 0, minimumFractionDigits: 0 } : {}),
  });
  const value = whole ? Math.round(cents / 100) : cents / 100;
  return formats[key].format(value || 0).replace('-', '−'); // "|| 0" avoids "-0"
}

// For an input box: 1234.5 -> "1234.50", 1200 -> "1200"
export const plain = (cents) => (cents % 100 ? (cents / 100).toFixed(2) : String(cents / 100));

// ---------- Dates

const pad = (n) => String(n).padStart(2, '0');
export const monthOf = (date) => date.slice(0, 7);
export function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${pad((total % 12) + 1)}`;
}
export function daysIn(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
export const monthEnd = (month) => `${month}-${pad(daysIn(month))}`;
export const dateIn = (month, day) => `${month}-${pad(Math.min(day, daysIn(month)))}`; // the 31st becomes the 30th
export const isMonth = (s) => typeof s === 'string' && /^(19|20)\d\d-(0[1-9]|1[0-2])$/.test(s);
export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && isMonth(s.slice(0, 7))
  && Number(s.slice(8)) >= 1 && Number(s.slice(8)) <= daysIn(s.slice(0, 7));
export const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// ---------- Values that count "from then on" (limits, balances, exchange rates)

function latest(rows, key, until) {
  let best = null;
  for (const row of rows) if (row[key] <= until && (!best || row[key] > best[key])) best = row;
  return best;
}

export const limitFor = (limits, item, month) => latest(limits.filter((l) => l.item === item), 'month', month)?.amount || 0;

// Which rows to save when limits are changed in `month`. Changing a past month must not
// change the months after it, so those keep the limit they had.
export function limitChanges(limits, month, changes, currentMonth) {
  const rows = [];
  for (const [item, amount] of Object.entries(changes)) {
    const before = limitFor(limits, item, month);
    if (before === amount) continue;
    rows.push({ item, month, amount });
    const next = addMonths(month, 1);
    if (month < currentMonth && !limits.some((l) => l.item === item && l.month === next)) rows.push({ item, month: next, amount: before });
  }
  return rows;
}

// ---------- Repeats

export const EVERY = { month: 'Every month', '2weeks': 'Every 2 weeks', week: 'Every week', year: 'Every year' };
const isMonthly = (r) => !r.every || r.every === 'month';
export const nextDate = (r) => (isMonthly(r) ? dateIn(r.next_month, r.day) : r.next_date);

// The repeat as it is after its next date. The day is kept, so the 31st comes back after a short month.
export function stepRepeat(r) {
  if (isMonthly(r)) return { ...r, next_month: addMonths(r.next_month, 1) };
  const date = r.every === 'year' ? dateIn(addMonths(monthOf(r.next_date), 12), r.day) : addDays(r.next_date, r.every === 'week' ? 7 : 14);
  return { ...r, next_date: date, next_month: monthOf(date) };
}

// Everything that is due up to `date`: the transactions to add, and when each repeat is next
export function dueRepeats(repeats, date) {
  const add = [], next = [];
  for (const r of repeats) {
    let now = r;
    for (let i = 0; i < 60 && nextDate(now) <= date; i++) {
      add.push({ id: `${r.id}:${isMonthly(r) ? now.next_month : now.next_date}`, repeat: r.id, date: nextDate(now) });
      now = stepRepeat(now);
    }
    if (now !== r) next.push({ id: r.id, month: now.next_month, date: now.next_date || '' });
  }
  return { add, next };
}

// What is still to come: repeats that aren't added yet, and transactions with a later date
export function upcoming({ repeats, transactions }, from, to) {
  const items = transactions.filter((t) => t.date >= from && t.date <= to).map((t) => ({ ...t, added: true }));
  for (const r of repeats) {
    for (let now = r; nextDate(now) <= to; now = stepRepeat(now)) {
      if (nextDate(now) >= from) items.push({ ...r, date: nextDate(now) });
    }
  }
  return items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : b.amount - a.amount));
}
export function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ---------- Budget

// over: above the limit. near: 80% or more. full: exactly used up. none: no limit set.
export function statusOf(spent, limit, fixed) {
  if (!limit) return 'none';
  if (spent > limit) return 'over';
  if (fixed) return 'ok';
  if (spent === limit) return 'full';
  return spent >= limit * WARN_AT ? 'near' : 'ok';
}

// Sums per month, kind and item (a category, a goal, or ''): { month, kind, item, amount, n }.
// The server keeps these, because adding up all transactions every time would mean reading them all.
const itemOf = (t) => t.category_id || t.goal_id || '';
export function adjustTotals(rows, minus, plus) {
  const key = (r) => `${r.month} ${r.kind} ${r.item}`, all = new Map(rows.map((r) => [key(r), r]));
  for (const [list, sign] of [[minus, -1], [plus, 1]]) {
    for (const t of list) {
      const r = { month: monthOf(t.date), kind: t.kind, item: itemOf(t) }, old = all.get(key(r));
      all.set(key(r), { ...r, amount: (old?.amount || 0) + sign * t.amount, n: (old?.n || 0) + sign });
    }
  }
  return [...all.values()];
}
export const tally = (transactions) => adjustTotals([], [], transactions);

export function totals(rows, month) {
  const t = { income: 0, expense: 0, transfer: 0, by: {}, n: 0 };
  for (const r of rows) {
    if (r.month !== month) continue;
    t[r.kind] += r.amount;
    t.n += r.n;
    if (r.kind === 'expense') t.by[r.item] = (t.by[r.item] || 0) + r.amount;
  }
  return t;
}
export const usedMonths = (rows) => [...new Set(rows.filter((r) => r.n > 0).map((r) => r.month))].sort();

export function monthSummary(state, month) {
  const t = totals(state.totals, month);
  const rows = state.categories.map((c) => {
    const spent = t.by[c.id] || 0, limit = limitFor(state.limits, c.id, month);
    return { ...c, spent, limit, left: limit - spent, status: statusOf(spent, limit, c.fixed) };
  }).filter((r) => !r.archived || r.spent || r.limit);
  const budget = rows.reduce((sum, r) => sum + r.limit, 0);
  return {
    month, rows, budget, spent: t.expense, income: t.income, moved: t.transfer,
    expected: limitFor(state.limits, INCOME, month),
    left: budget - t.expense, saved: t.income - t.expense,
    bills: rows.reduce((sum, r) => sum + (r.fixed ? r.spent : 0), 0),
    billLimits: rows.reduce((sum, r) => sum + (r.fixed ? r.limit : 0), 0),
    // what is left in the everyday categories. Money kept aside for bills isn't free to spend.
    everydayLeft: rows.reduce((sum, r) => sum + (!r.fixed && r.limit ? Math.max(0, r.left) : 0), 0),
  };
}

// Spending so far, for each day of the month. Ends at `until`.
export function runningTotal(transactions, month, until = '9999') {
  const days = Array(daysIn(month)).fill(0);
  for (const t of transactions) if (t.kind === 'expense' && t.date.startsWith(month)) days[Number(t.date.slice(8)) - 1] += t.amount;
  let sum = 0;
  return days.map((d) => (sum += d)).filter((_, i) => dateIn(month, i + 1) <= until);
}

// Limits that fit what you really spend, from up to 3 complete months before this one.
// `state.first` is the date of the first expense.
export function suggestions(state, month, currentMonth) {
  const spending = state.totals.filter((r) => r.kind === 'expense' && r.n > 0), { first } = state;
  if (!spending.length || !first) return { months: [], items: [] };
  // if you started halfway a month, that month would make everything look too cheap
  const from = Number(first.slice(8)) > 7 ? addMonths(monthOf(first), 1) : monthOf(first);
  const months = [1, 2, 3].map((n) => addMonths(currentMonth, -n))
    .filter((m) => m >= from && spending.some((r) => r.month === m));
  if (!months.length) return { months, items: [] };
  const all = months.map((m) => totals(spending, m).by);
  const items = [];
  for (const c of state.categories) {
    if (c.archived) continue;
    const amounts = all.map((by) => by[c.id] || 0).sort((a, b) => a - b);
    if (amounts.filter((a) => a > 0).length * 2 <= months.length) continue; // now and then isn't a pattern
    // with 3 months, the middle one: a single expensive month doesn't count
    const usual = amounts.length === 3 ? amounts[1] : amounts.reduce((a, b) => a + b, 0) / amounts.length;
    const step = c.fixed ? 100 : 500; // round up to $1 for bills, $5 for the rest
    const amount = Math.ceil(usual / step) * step;
    const limit = limitFor(state.limits, c.id, month);
    if (Math.abs(amount - limit) > Math.max(500, limit * 0.1)) items.push({ id: c.id, name: c.name, limit, amount, usual: Math.round(usual) });
  }
  return { months, items };
}

// ---------- Savings goals

// How far a goal is, and what to set aside this month to make it in time
export function goalProgress(goal, rows, month) {
  let saved = goal.start, now = 0;
  for (const r of rows) {
    if (r.kind !== 'transfer' || r.item !== goal.id) continue;
    saved += r.amount;
    if (r.month === month) now += r.amount;
  }
  const left = Math.max(0, goal.target - saved);
  const result = { ...goal, saved, left, now, need: 0, status: 'open' };
  if (!left) return { ...result, status: 'reached' };
  if (!goal.due) return result;
  if (goal.due < month) return { ...result, status: 'late' };
  const months = (y, m) => y * 12 + m;
  const count = months(...goal.due.split('-').map(Number)) - months(...month.split('-').map(Number)) + 1;
  // spread what was left at the start of the month, so adding money doesn't change the plan halfway
  const need = Math.ceil((left + now) / count / 100) * 100;
  return { ...result, need, months: count, status: now >= need ? 'done' : 'open' };
}

// ---------- A whole year

export function yearSummary(state, year, currentMonth) {
  const first = usedMonths(state.totals)[0] || '9999';
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${pad(i + 1)}`).filter((m) => m >= first && m <= currentMonth);
  const all = months.map((m) => totals(state.totals, m));
  // an unfinished month would make the averages too low, unless there's nothing else
  const complete = months.filter((m) => m < currentMonth).length, count = complete || months.length;
  const average = (amounts) => (count ? Math.round(amounts.slice(0, count).reduce((a, b) => a + b, 0) / count) : 0);
  const rows = state.categories.map((c) => {
    const by = all.map((t) => t.by[c.id] || 0);
    return { ...c, by, spent: by.reduce((a, b) => a + b, 0), average: average(by) };
  }).filter((r) => r.by.some(Boolean)).sort((a, b) => b.spent - a.spent);
  const sum = (key) => all.reduce((n, t) => n + t[key], 0);
  return {
    months: months.map((month, i) => ({ month, income: all[i].income, spent: all[i].expense })), rows, count, complete: complete > 0,
    income: sum('income'), spent: sum('expense'), saved: sum('income') - sum('expense'), average: average(all.map((t) => t.expense)),
  };
}

// ---------- Notifications

export const NOTICES = {
  over: ['Over a limit', 'A category goes over its limit', true],
  near: ['Almost at a limit', 'A category reaches 80% of its limit', true],
  bills: ['Bills', 'The day before a bill is due, around 9:00', true],
  goals: ['Goal reached', 'You saved enough for a savings goal', true],
  monthly: ['Monthly summary', 'On the 1st, with a reminder to update balances', true],
  other: ['What the other person adds', 'Each time they add a transaction', false],
  daily: ['Reminder to add expenses', 'Around 20:00, if you added nothing that day', false],
};

// ---------- Net worth

export const rateFor = (rates, currency, date) => {
  if (currency === 'CAD') return 1;
  const rows = rates.filter((r) => r.currency === currency);
  // before the first known rate, that first rate is the best guess
  return (latest(rows, 'date', date) || rows.reduce((a, r) => (!a || r.date < a.date ? r : a), null))?.per_cad || null;
};

export function netWorth(state, date) {
  let assets = 0, debts = 0;
  const accounts = state.accounts.map((a) => {
    const row = latest(state.balances.filter((b) => b.account_id === a.id), 'date', date);
    const rate = rateFor(state.rates, a.currency, date);
    const cad = row && rate ? Math.round(row.amount / rate) : 0;
    if (isDebt(a)) debts += cad; else assets += cad;
    return { ...a, balance: row?.amount ?? null, updated: row?.date ?? null, cad, missingRate: !rate };
  });
  return { assets, debts, total: assets - debts, accounts };
}

// One point per month: the end of the month, or today for this month
export function netWorthSeries(state, lastMonth, todayDate, count = 12) {
  const first = state.balances.reduce((a, b) => (b.date < a ? b.date : a), '9999');
  const points = [];
  for (let n = count - 1; n >= 0; n--) {
    const month = addMonths(lastMonth, -n);
    if (month < monthOf(first)) continue;
    const end = monthEnd(month);
    const { total, assets, debts } = netWorth(state, end > todayDate && monthOf(todayDate) === month ? todayDate : end);
    points.push({ month, total, assets, debts });
  }
  return points;
}

// ---------- Suggestions while typing a note

const simple = (s) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

// Earlier notes that fit what you typed, best first: those that start with it, then a word in them, then
// anywhere. Equally good ones: what you use most. `notes` are { note, kind, item, amount, last, n }.
export function suggestNotes(notes, typed, max = 5) {
  const q = simple(typed.trim());
  if (!q) return [];
  return notes.map((note) => {
    const text = simple(note.note), at = text.indexOf(q);
    const rank = note.n < 1 || at < 0 ? 9 : at === 0 ? 0 : /[^\p{L}\p{N}]/u.test(text[at - 1]) ? 1 : q.length > 1 ? 2 : 9;
    return { note, rank };
  }).filter((x) => x.rank < 9).sort((a, b) => a.rank - b.rank || b.note.n - a.note.n || (a.note.last < b.note.last ? 1 : -1)).slice(0, max).map((x) => x.note);
}

// ---------- Spreadsheet export

const cell = (v) => {
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`; // never let a note run as a formula
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function toCsv(state) {
  const cat = new Map([...state.categories, ...(state.goals || [])].map((c) => [c.id, c.name])), who = new Map(state.people.map((p) => [p.id, p.name]));
  const rows = [...state.transactions].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map((t) => [t.date, t.kind, cat.get(t.category_id || t.goal_id) || '', (t.amount / 100).toFixed(2), t.note, who.get(t.person_id) || '']);
  return '﻿' + [['Date', 'Type', 'Category or goal', 'Amount (CAD)', 'Note', 'Added by'], ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
