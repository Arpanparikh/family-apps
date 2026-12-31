// The screens

import {
  ACCOUNT_TYPES, CURRENCIES, EVERY, INCOME, NOTICES, addDays, addMonths, dateIn, daysIn, isDate, isDebt, isSum, limitFor, money, monthOf, monthSummary, nextDate,
  netWorth, netWorthSeries, parseAmount, goalProgress, plain, rateFor, runningTotal, suggestNotes, suggestions, toCsv, today, totals, upcoming, usedMonths, yearSummary,
} from './calc.js';
import { prepareFiles } from './ai-files.js';
import { card, incomeChart, limitBars, monthName, monthShort, paceChart, rankedBars, splitBar, worthChart } from './charts.js';
import { TOPICS } from './help.js';
import { CATEGORY_ICONS } from './icons.js';
import { answerQuestion, monthFacts, monthsFor } from './insights.js';
import * as lock from './lock.js';
import { pushStatus, refreshPush, savePush, testPush, turnOffPush, turnOnPush } from './push.js';
import {
  api, change, deleteTransaction, isTime, loadAll, loadGoal, loadMonths, monthsState, nextOlder, oldestUsed, saveSplit, saveTransaction, signOut, signedIn, store, sync, touched,
} from './store.js';
import { confirmSheet, disclosure, field, h, icon, sheet, tile, toast } from './ui.js';

const app = document.getElementById('app');
const TABS = [['home', 'Home'], ['budget', 'Budget'], ['add', 'Add'], ['charts', 'Charts'], ['worth', 'Net worth']];
const KINDS = { expense: 'Expense', income: 'Income', transfer: 'Transfer' };
const view = { tab: 'home', month: monthOf(today()), day: today(), search: '' };

const dayFormat = new Intl.DateTimeFormat('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const dayYear = new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const dayName = (date, f = dayFormat) => (date === today() ? 'Today' : f.format(new Date(`${date}T00:00:00Z`)));
const monthOnly = (month) => monthName(month).split(' ')[0];
const thisMonth = () => monthOf(today());
const whole = (cents) => money(cents, 'CAD', { whole: true });
const newId = () => crypto.randomUUID();
const categoryName = (id) => store.state.categories.find((c) => c.id === id)?.name || 'Removed category';
const personName = (id) => store.state.people.find((p) => p.id === id)?.name || '';
const ACCOUNT_ICONS = { cash: ['cash', 'blue'], savings: ['savings', 'pink'], investment: ['investment', 'green'], property: ['property', 'teal'], gold: ['gold', 'amber'],
  vehicle: ['vehicle', 'violet'], other: ['thing', 'slate'], card: ['card', 'orange'], loan: ['loan', 'red'], mortgage: ['rent', 'brown'] };
const categoryTile = (c) => tile(c?.icon || 'other', CATEGORY_ICONS[c?.icon] || 'slate');
const GOAL_ICONS = { savings: 'pink', ...CATEGORY_ICONS, gold: 'amber' };
const goalTile = (g) => tile(g.icon, GOAL_ICONS[g.icon] || 'pink');
const goalOf = (t) => t.goal_id && store.state.goals.find((g) => g.id === t.goal_id);
const titleOf = (t) => (t.kind === 'expense' ? categoryName(t.category_id) : goalOf(t)?.name || KINDS[t.kind]);
const transactionTile = (t) => (t.kind === 'income' ? tile('income', 'green') : goalOf(t) ? goalTile(goalOf(t)) : t.kind === 'transfer' ? tile('transfer', 'blue') : categoryTile(store.state.categories.find((c) => c.id === t.category_id)));
const helpLink = (label, topic) => h('button.help-link', { type: 'button', onclick: () => go('help', topic) }, icon('help'), label);
const button = (cls, label, onclick) => h(`button.${cls}`, { type: 'button', onclick }, label);

// ---------- Input helpers

// + and − are missing on phone number keyboards, so they get their own buttons
function amountInput(value = '', { currency = 'CAD', big = false, label, plus = true } = {}) {
  const input = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: '0.00', value, 'aria-label': label });
  const total = h('output.sum');
  const update = () => {
    const cents = isSum(input.value) ? parseAmount(input.value) : null;
    total.textContent = cents === null ? '' : `= ${money(cents, currency)}`;
  };
  input.addEventListener('input', update);
  update();
  const el = h(`div.amount${big ? '.big' : ''}`, h('div.amount-row', h('span.symbol', money(0, currency).replace(/[\d.,\s]/g, '')), input,
    plus && [['+', 'Plus another amount'], ['-', 'Minus an amount']].map(([sign, name]) => h('button.plus', { type: 'button', 'aria-label': name, onclick: () => {
      const typed = input.value.replace(/[+-]\s*$/, '');
      input.value = typed.trim() || sign === '-' ? typed + sign : typed;
      input.focus();
      update();
    } }, sign === '-' ? '−' : '+'))), plus && total);
  return { el, input, set: (v) => { input.value = v; update(); }, get: (what, { empty = null } = {}) => {
    if (!input.value.trim() && empty !== null) return empty;
    const cents = parseAmount(input.value);
    if (cents === null) { input.focus(); throw new Error(`${what}: enter a number, like 25.50 or 12+8.40.`); }
    return cents;
  } };
}

function choices(name, options, value, onchange = () => {}) {
  const el = h('div', { role: 'radiogroup', 'aria-label': name }, options.map(([key, label]) => h('label', h('input', {
    type: 'radio', name, value: key, checked: key === value, onchange: () => { value = key; onchange(key); },
  }), h('span', label))));
  return { el, get value() { return value; } };
}

const select = (options, value, props = {}) => {
  const el = h('select', props, options.map(([key, label]) => h('option', { value: key }, label)));
  if (value !== undefined) el.value = value;
  return el;
};
const check = (label, checked, hint) => {
  const input = h('input', { type: 'checkbox', checked });
  return { el: h('label.check', input, h('span', label, hint && h('small', hint))), input };
};
const dateOf = (input) => (isDate(input.value) ? input.value : (() => { throw new Error('Choose a date.'); })());

// ---------- Add or change a transaction

// The part that transactions and monthly repeats share
function moneyForm(item, { parts = null, onSplit = null } = {}) {
  const categories = store.state.categories.filter((c) => !c.archived || c.id === item.category_id);
  const amount = amountInput(item.calc || (item.amount ? plain(item.amount) : ''), { big: true, label: 'Amount' });
  const category = choices('Category', categories.map((c) => [c.id, [categoryTile(c), h('b', c.name)]]), item.category_id);
  category.el.className = 'picker';
  const categoryBox = h('div.field', h('span.label', 'Category'), category.el);
  const transferHint = h('p.hint', 'Money you move to your own savings, investments or an account abroad. It doesn’t count as spending. Update the balance under Net worth.');
  const note = h('input', { type: 'text', maxlength: 200, value: item.note || '', autocomplete: 'off', placeholder: 'Coffee, rent, gift…' });
  const goals = store.state.goals, goal = select([['', 'No goal'], ...goals.map((g) => [g.id, g.name])], item.goal_id || '');
  const goalBox = field('Savings goal', goal);
  const split = onSplit && splitBox(amount, categories, parts);
  const splitButton = onSplit && h('button.link.split-button', { type: 'button', onclick: () => {
    split.on = !split.on;
    if (split.on) split.start(category.value);
    show(kind.value);
  } });
  // Earlier notes while you type. Choosing one fills in the rest the way it was the last time.
  const hints = h('ul.suggest'), known = (n) => (n.kind === 'expense' ? categories.find((c) => c.id === n.item && !c.archived) : n.kind === 'income' || !n.item || goals.some((g) => g.id === n.item));
  const pick = (n) => {
    note.value = n.note;
    hints.replaceChildren();
    if (split?.on) return;
    if (n.kind !== kind.value) kind.el.querySelector(`input[value="${n.kind}"]`).click();
    if (n.kind === 'expense') [...category.el.querySelectorAll('input')].find((i) => i.value === n.item).click();
    if (n.kind === 'transfer') goal.value = n.item;
    if (!amount.input.value.trim() && n.amount > 0) amount.set(plain(n.amount));
  };
  note.addEventListener('input', () => {
    const found = suggestNotes(store.state.notes.filter(known), note.value).filter((n) => !(n.note === note.value.trim() && n.kind === kind.value && n.item === category.value));
    hints.replaceChildren(...found.map((n) => h('li', h('button.row', { type: 'button', onpointerdown: (e) => e.preventDefault(), onclick: () => pick(n) }, transactionTile({ kind: n.kind, category_id: n.item, goal_id: n.kind === 'transfer' && n.item }),
      h('span.row-main', h('b', n.note), h('small', `${titleOf({ kind: n.kind, category_id: n.item, goal_id: n.kind === 'transfer' && n.item })} · ${dayName(n.last, dayYear).toLowerCase() === 'today' ? 'today' : dayName(n.last, dayYear)}`)), h('b.num', money(n.amount))))));
  });
  const noteBox = h('div', field('Note (optional)', note), hints);
  const show = (k) => {
    const divided = !!split?.on && k === 'expense';
    categoryBox.hidden = k !== 'expense' || divided;
    transferHint.hidden = k !== 'transfer';
    goalBox.hidden = k !== 'transfer' || !goals.length;
    if (!onSplit) return;
    split.el.hidden = !divided;
    splitButton.hidden = k !== 'expense';
    splitButton.textContent = split.on ? 'Use one category' : 'Split over categories';
    onSplit(divided);
  };
  const kind = choices('Kind', Object.entries(KINDS), item.kind, show);
  kind.el.className = 'segments';
  show(item.kind);
  return {
    amount, top: [kind.el, amount.el, noteBox, transferHint, goalBox, categoryBox, split?.el, splitButton],
    get() {
      if (split?.on && kind.value === 'expense') return { note: note.value.trim(), parts: split.get() };
      const cents = amount.get('Amount'), forGoal = kind.value === 'transfer' && goal.value;
      if (!cents) { amount.input.focus(); throw new Error('Enter an amount.'); }
      if (cents < 0 && kind.value !== 'expense' && !forGoal) throw new Error('The amount must be more than zero.');
      if (kind.value === 'expense' && !category.value) throw new Error('Choose a category.');
      return {
        kind: kind.value, amount: cents, category_id: kind.value === 'expense' ? category.value : null, goal_id: forGoal || null, note: note.value.trim(),
        calc: isSum(amount.input.value) ? amount.input.value.trim().slice(0, 200) : '',
      };
    },
  };
}

// One receipt, several categories. An empty amount takes what's left.
function splitBox(amount, categories, parts) {
  const list = h('div.split-rows'), left = h('p.split-left', { 'aria-live': 'polite' });
  let rows = [];
  const sum = (except) => rows.reduce((n, r) => n + (r !== except && r.amount.input.value.trim() ? parseAmount(r.amount.input.value) || 0 : 0), 0);
  const total = () => (amount.input.value.trim() ? parseAmount(amount.input.value) : null);
  const update = () => {
    const all = total(), empty = rows.filter((r) => !r.amount.input.value.trim());
    for (const r of rows) r.amount.input.placeholder = all !== null && empty.length === 1 && r === empty[0] ? plain(all - sum()) : '0.00';
    const rest = all === null ? 0 : all - sum();
    left.className = `split-left${all !== null && rest && empty.length !== 1 ? ' bad' : ''}`;
    left.textContent = all === null ? `Total of the parts: ${money(sum())}` : empty.length === 1 ? `${categoryName(empty[0].category.value) || 'The empty part'} gets the rest: ${money(rest)}` : rest ? `${money(Math.abs(rest))} ${rest > 0 ? 'still to divide' : 'too much'}` : 'All divided';
  };
  const add = (p = {}) => {
    const row = { id: p.id || newId(), category: select([['', 'Category'], ...categories.map((c) => [c.id, c.name])], p.category_id || '', { 'aria-label': 'Category of this part' }),
      amount: amountInput(p.calc || (p.amount ? plain(p.amount) : ''), { label: 'Amount of this part', plus: false }) };
    row.el = h('div.split-row', row.category, row.amount.el, h('button.round', { type: 'button', 'aria-label': 'Remove this part', onclick: () => { rows = rows.filter((r) => r !== row); row.el.remove(); update(); } }, icon('close')));
    rows.push(row);
    list.append(row.el);
    update();
  };
  const el = h('div.field', { oninput: update }, h('span.label', 'Divide over categories'), list, button('small', [icon('plus'), 'Add a part'], () => { add(); rows.at(-1).category.focus(); }), left);
  amount.el.addEventListener('input', update);
  amount.el.addEventListener('click', update);
  if (parts) parts.forEach(add);
  return {
    el, on: !!parts,
    start(category) { if (!rows.length) { add({ category_id: category }); add(); } },
    get() {
      const all = total();
      if (amount.input.value.trim() && all === null) throw new Error('Amount: enter a number, like 25.50 or 12+8.40.');
      if (!rows.length) throw new Error('Add at least one part.');
      const empty = rows.filter((r) => !r.amount.input.value.trim());
      const result = rows.map((r) => {
        const typed = r.amount.input.value.trim();
        const cents = typed ? r.amount.get('Part') : all !== null && empty.length === 1 ? all - sum() : 0;
        if (!r.category.value) { r.category.focus(); throw new Error('Choose a category for every part.'); }
        if (!cents) { r.amount.input.focus(); throw new Error(typed || all === null || empty.length > 1 ? 'Enter an amount for every part.' : 'There’s nothing left for the empty part. Remove it or change the amounts.'); }
        return { id: r.id, category_id: r.category.value, amount: cents, calc: isSum(typed) ? typed.slice(0, 200) : '' };
      });
      const divided = result.reduce((n, p) => n + p.amount, 0);
      if (all !== null && divided !== all) throw new Error(`The parts add up to ${money(divided)}, but the receipt is ${money(all)}.`);
      return result;
    },
  };
}

// ---------- AI help: transactions from your own words, or from a picture of a receipt

const AI = 'budget.ai';
const aiOn = (kind) => { try { return Boolean(JSON.parse(localStorage.getItem(AI))?.[kind]); } catch { return false; } };
const forgetAi = () => { localStorage.removeItem(AI); localStorage.removeItem('budget.months'); };
const setAi = (kind, value) => { let now = {}; try { now = JSON.parse(localStorage.getItem(AI)) || {}; } catch { /* starts empty */ } localStorage.setItem(AI, JSON.stringify({ ...now, [kind]: value })); };
const readWithAi = (question) => api('ai', { ...question, today: today() }, 60000).then((r) => r.transactions);

function wordsSheet() {
  const input = h('textarea', { rows: 4, maxlength: 2000, placeholder: '45.20 at Costco yesterday, 4.50 coffee' });
  const box = h('div.field', h('label', { for: 'ai-words' }, 'What did you spend or receive?'), input, h('p.hint', 'Several at once is fine. With the microphone on your keyboard you can also say it. You can check everything before it’s saved.'));
  input.id = 'ai-words';
  sheet({
    title: 'In your own words', body: box, saveLabel: 'Continue',
    save: async () => {
      if (!input.value.trim()) throw new Error('Write what you paid first.');
      const found = await readWithAi({ text: input.value });
      if (!found.length) throw new Error('No amounts found. Try writing it like “45.20 at Costco”.');
      setTimeout(() => foundSheet(found));
    },
  });
  input.focus();
}

function photoSheet() {
  const input = h('input', { type: 'file', accept: 'image/*,application/pdf', multiple: true, hidden: true });
  const { dialog } = sheet({
    title: 'Read a receipt', saveLabel: 'Take or choose a photo',
    body: [h('p', 'The total, the shop and the date are read from it. Choose several photos for one long receipt.'), h('p.hint', 'The picture is sent to Google’s Gemini and isn’t kept in Budget.'), input],
    save: () => { input.click(); return false; },
  });
  input.addEventListener('change', async () => {
    const files = [...input.files];
    input.value = '';
    if (!files.length) return;
    const button = dialog.querySelector('footer button'), error = dialog.querySelector('.error');
    error.textContent = '';
    button.disabled = true;
    button.textContent = 'Reading…';
    try {
      const found = await readWithAi({ files: await prepareFiles(files) });
      if (!dialog.open) return;
      if (!found.length) throw new Error('No total found. Lay the receipt flat, in good light, and try again.');
      dialog.close();
      foundSheet(found);
    } catch (e) { error.textContent = e.message; }
    button.disabled = false;
    button.textContent = 'Take or choose a photo';
  });
}

// Check what was found, then save it like anything you add yourself
function foundSheet(found) {
  const categories = store.state.categories.filter((c) => !c.archived), list = h('div.found');
  let rows = [];
  const title = () => { const b = dialog.querySelector('footer button'); b.textContent = `Save ${rows.length} ${rows.length === 1 ? 'transaction' : 'transactions'}`; b.disabled = !rows.length; };
  const { dialog } = sheet({
    title: 'Is this right?', body: list,
    save: () => {
      const txs = rows.map((r) => {
        const cents = r.amount.get('Amount'), income = r.what.value === 'income';
        if (!cents) { r.amount.input.focus(); throw new Error('Enter an amount.'); }
        if (income && cents < 0) throw new Error('Income must be more than zero.');
        if (!r.what.value) { r.what.focus(); throw new Error('Choose a category.'); }
        return { id: newId(), kind: income ? 'income' : 'expense', amount: cents, category_id: income ? null : r.what.value, goal_id: null, note: r.note.value.trim(), calc: '', date: dateOf(r.date) };
      });
      txs.forEach((tx) => saveTransaction(tx));
      setTimeout(() => (txs.length === 1 ? afterSaving(txs[0]) : toast(`${txs.length} transactions saved`)));
    },
  });
  rows = found.map((t) => {
    const r = {
      note: h('input', { type: 'text', maxlength: 200, value: t.note, autocomplete: 'off', 'aria-label': 'Note', placeholder: 'Note' }),
      amount: amountInput(plain(t.amount), { label: 'Amount', plus: false }),
      what: select([['', 'Category'], ...categories.map((c) => [c.id, c.name]), ['income', 'Income']], t.kind === 'income' ? 'income' : t.category_id || '', { 'aria-label': 'Category' }),
      date: h('input', { type: 'date', value: t.date, 'aria-label': 'Date' }),
    };
    r.el = h('div.found-row', r.note, r.amount.el, r.what, r.date, h('button.round', { type: 'button', 'aria-label': `Remove ${t.note || 'this one'}`, onclick: () => { rows = rows.filter((x) => x !== r); r.el.remove(); title(); } }, icon('close')));
    list.append(r.el);
    return r;
  });
  title();
}

// ---------- A question about your money. Gemini only makes a search of it; this device looks it up.

const IDEAS = ['How much can we still spend on groceries?', 'What did we spend on the car this year?', 'How often did we eat out last month?', 'What were our largest expenses this year?'];
function questionSheet(first = '') {
  const input = h('input', { type: 'text', maxlength: 300, autocomplete: 'off', 'aria-label': 'Your question', placeholder: 'What did we spend on the car this year?', value: first, enterkeyhint: 'go' });
  const result = h('div.answer-box', { 'aria-live': 'polite' });
  const idea = (text) => h('button.idea', { type: 'button', onclick: () => { input.value = text; dialog.querySelector('form').requestSubmit(); } }, text);
  result.append(h('p.hint', 'For example:'), h('div.ideas', IDEAS.map(idea)));
  const { dialog } = sheet({
    title: 'Ask about your money', body: [input, result], saveLabel: 'Ask', cancelLabel: 'Done',
    save: async () => {
      const text = input.value.trim();
      if (!text) throw new Error('Write a question first.');
      result.replaceChildren(h('p.hint', 'Looking it up…'));
      try {
        const q = await api('ai-question', { text, today: today() }, 60000);
        if (!q.understood) throw new Error('I can answer what you spent, received, saved, or can still spend. Try asking it another way.');
        const months = monthsFor(store.state, q, today());
        if (months && !await loadMonths(...months)) throw new Error('The older transactions for this need a connection. Try again.');
        const r = answerQuestion(store.state, q, today());
        result.replaceChildren(h('p.amount-text.large', r.answer), h('p.sub', r.detail),
          r.rows.length ? h('ul.plain.mini', r.rows.map(([a, b]) => h('li', h('span', a), h('b.num', b)))) : '',
          r.transactions.length ? h('ul.rows', r.transactions.map(transactionRow)) : '');
      } catch (e) { result.replaceChildren(); throw e; }
      return false;
    },
  });
  if (first) dialog.querySelector('form').requestSubmit(); else input.focus();
}

// ---------- What stood out in a month. The facts are sums; Gemini can make sentences of them.

const WORDS = 'budget.months';
const written = () => { try { return JSON.parse(localStorage.getItem(WORDS)) || {}; } catch { return {}; } };
function monthCard(state) {
  const month = view.month;
  if (month > thisMonth()) return null;
  const why = monthsState(month, addMonths(month, -1));
  if (why !== 'ready') return h('section.card.chart.in-short', h('h2', `${monthOnly(month)} in short`), notHere(why));
  const facts = monthFacts(state, month, today());
  if (!facts.length) return null;
  const old = written()[month], same = old?.facts === facts.join('\n'), error = h('p.error', { role: 'alert' });
  const write = button('small', [icon('spark'), 'Write it out'], async () => {
    write.disabled = true;
    write.lastChild.textContent = 'Writing…';
    error.textContent = '';
    try {
      const { text } = await api('ai-month', { month: monthName(month), facts }, 60000);
      localStorage.setItem(WORDS, JSON.stringify(Object.fromEntries(Object.entries({ ...written(), [month]: { facts: facts.join('\n'), text } }).sort().slice(-12))));
      render();
    } catch (e) {
      error.textContent = e.message;
      write.disabled = false;
      write.lastChild.textContent = 'Write it out';
    }
  });
  return h('section.card.chart.in-short', h('h2', `${monthOnly(month)} in short`), same && h('p.ai-words', old.text), h('ul.facts', facts.map((f) => h('li', f))),
    aiOn('months') && !same && facts.length > 1 && write, error);
}

async function aiSheet() {
  const { ready } = await api('ai');
  const option = (kind, label, hint) => h('label.switch', h('span', h('b', label), h('small', hint)), h('input', { type: 'checkbox', role: 'switch', checked: aiOn(kind), onchange: (e) => { setAi(kind, e.target.checked); render(); } }));
  sheet({
    title: 'AI help', cancelLabel: 'Done',
    body: ready ? [h('p', 'Uses Gemini, from Google. You always see the result before it’s saved.'),
      h('div.switches', option('text', 'Understand what I write', '“45 at Costco yesterday, 4.50 coffee”'), option('photos', 'Read receipts', 'The total, shop and date from a photo or PDF'),
        option('questions', 'Answer questions', '“What did we spend on the car this year?” On Charts'), option('months', 'Write the month in short', 'A few sentences about what stood out. On Charts')),
      h('p.hint', 'What you write, ask or photograph is sent to Google, with the names of your categories. On their free plan they may use it to improve their products, and people may read it. For a question, this device looks up the answer, so your transactions aren’t sent. For the month in short, the facts you see there are sent, with their amounts. Your other transactions, balances and names aren’t. For this device only.')]
      : h('p', 'AI isn’t set up yet. On the computer you publish from, run “npm run ai” in Budget’s folder. It’s free.'),
  });
}

// `usual`: what's already filled in for a new one
function transactionSheet(old, usual = {}) {
  const parts = old?.split_id ? store.state.transactions.filter((t) => t.split_id === old.split_id) : null;
  const whole = parts && { ...old, calc: '', amount: parts.reduce((n, p) => n + p.amount, 0) };
  const repeat = check('Repeat', !!usual.repeat, 'For rent, salary and other fixed amounts');
  const every = select(Object.entries(EVERY), 'month', { 'aria-label': 'How often' });
  repeat.el = h('div.repeat-box', repeat.el, every);
  const showEvery = () => { every.hidden = !repeat.input.checked; };
  repeat.input.addEventListener('change', showEvery);
  showEvery();
  const form = moneyForm(whole || old || { kind: 'expense', ...usual }, { parts, onSplit: (on) => { repeat.el.hidden = on; } });
  const date = h('input', { type: 'date', value: old?.date || (view.month === thisMonth() ? today() : `${view.month}-01`), required: true });
  const { dialog } = sheet({
    title: usual.title || (old ? (parts ? 'Change split receipt' : 'Change transaction') : 'Add transaction'),
    body: [!old && !usual.title && (aiOn('text') || aiOn('photos')) && h('div.buttons.ai-buttons', aiOn('text') && button('small', [icon('spark'), 'In your own words'], () => { dialog.close(); wordsSheet(); }), aiOn('photos') && button('small', [icon('camera'), 'Read a receipt'], () => { dialog.close(); photoSheet(); })),
      form.top, field('Date', date), !old && repeat.el],
    save() {
      const got = form.get(), day = dateOf(date);
      if (got.parts || parts) {
        // from split to a single category: the first part keeps its place
        const list = (got.parts || [{ ...got, id: old.id }]).map((p) => ({ ...p, date: day, note: got.note }));
        if (!got.parts && got.kind !== 'expense') throw new Error('A split receipt can only become an expense. Delete it and add a new transaction instead.');
        saveSplit(old?.split_id || newId(), old && !parts ? list.map((p, i) => (i ? p : { ...p, id: old.id })) : list);
        setTimeout(() => afterSaving(...list));
        return;
      }
      const tx = { id: old?.id || newId(), ...got, date: day };
      if (tx.amount < 0 && !old && repeat.input.checked) throw new Error("An amount below zero can't repeat.");
      saveTransaction(tx, !old && repeat.input.checked && every.value);
      setTimeout(() => afterSaving(tx));
    },
    extra: old && ((run) => button('remove', parts ? 'Delete whole receipt' : 'Delete transaction', () => run(async () => {
      const undo = await deleteTransaction(old);
      toast('Deleted', '', () => undo().then(() => toast('It’s back'), (e) => toast(e.message, 'over')));
    }))),
  });
  if (!old) form.amount.input.focus();
  return dialog;
}

// Right after adding something you see what it did to the budget
function afterSaving(...list) {
  const [tx] = list;
  if (tx.goal_id) {
    const goal = goalProgress(goalOf(tx), store.state.totals, thisMonth());
    return toast(goal.status === 'reached' ? `You reached your goal: ${goal.name}!` : `${goal.name}: ${money(goal.saved)} saved, ${money(goal.left)} to go`);
  }
  if (tx.kind && tx.kind !== 'expense') return toast(`${KINDS[tx.kind]} saved`);
  const rows = monthSummary(store.state, monthOf(tx.date)).rows.filter((r) => r.limit && list.some((t) => t.category_id === r.id));
  const worst = rows.find((r) => r.status === 'over') || rows.find((r) => r.status === 'near') || rows[0];
  if (!worst) return toast('Saved');
  if (worst.status === 'over') return toast(`${worst.name} is ${money(-worst.left)} over its limit`, 'over');
  if (worst.status === 'near') return toast(`${worst.name}: only ${money(worst.left)} left`, 'near');
  return toast(list.length > 1 ? 'Saved' : `Saved. ${worst.name}: ${money(worst.left)} left`);
}

function transactionRow(t) {
  const who = store.state.people.length > 1 ? personName(t.person_id) : '';
  return h('li', h('button.row', { type: 'button', onclick: () => transactionSheet(t) }, transactionTile(t),
    h('span.row-main', h('b', titleOf(t)), h('small', [t.split_id && 'Split receipt', t.note, who].filter(Boolean).join(' · '))),
    h('span.row-end', h(`b.num${t.kind === 'income' ? '.plus-money' : ''}`, (t.kind === 'income' ? '+' : '') + money(t.amount)),
      t.error ? h('small.bad', 'Not saved') : t.waiting && h('small.waiting', icon('wait'), 'Waiting'))));
}

function byDay(transactions) {
  const days = new Map();
  for (const t of transactions) days.set(t.date, [...(days.get(t.date) || []), t]);
  return [...days].map(([date, items]) => h('section.day', h('h3', dayName(date, date.slice(0, 4) === today().slice(0, 4) ? dayFormat : dayYear)), h('ul.rows.card', items.map(transactionRow))));
}

// Instead of transactions that aren't on this device yet
const notHere = (why) => h('p.empty', why === 'loading' ? 'Loading…' : 'These transactions aren’t on this device yet. They’re loaded when you have a connection.');

// ---------- Home

const STATUS = {
  over: (r) => [icon('over'), `${money(-r.left)} over`],
  near: (r) => [icon('warn'), `${money(r.left)} left`],
  full: () => ['Used up'],
  ok: (r) => [`${money(r.left)} left`],
  none: () => ['No limit'],
};
const meter = (spent, limit, status) => h(`div.meter.${status}`, h('i', { style: { width: `${limit ? Math.max(0, Math.min(100, (spent / limit) * 100)) : 0}%` } }));

// The first things to do. Each one ticks itself off, and the list goes away when all are done.
const STEPS = 'budget.steps';
function firstSteps(state) {
  const has = (kind) => state.totals.some((r) => r.kind === kind && r.n > 0);
  const steps = [
    [state.limits.some((l) => l.amount), 'Set your income and limits', 'What do you want to spend at most?', () => limitsSheet()],
    [has('income'), 'Add your income', 'Let your salary repeat every month', () => transactionSheet(null, { kind: 'income', repeat: true })],
    [has('expense'), 'Add your first expense', 'Start with something you paid today', () => transactionSheet()],
    [state.accounts.length > 0, 'Add an account', 'To see your net worth', () => { go('worth'); accountSheet(); }],
    [state.people.filter((p) => p.active).length > 1, 'Invite the second person', 'Send them a link', () => inviteSheet().catch((e) => toast(e.message, 'over'))],
  ];
  const done = steps.filter((s) => s[0]).length;
  if (done === steps.length || localStorage.getItem(STEPS)) return null;
  return h('section.card.steps', h('div.heading', h('h2', 'First steps'), h('span.sub', `${done} of ${steps.length} done`)),
    h('div.meter.ok', h('i', { style: { width: `${(done / steps.length) * 100}%` } })),
    h('ol', steps.filter((s) => !s[0]).map(([, title, hint, action]) => h('li', h('button.step', { type: 'button', onclick: action }, h('span.tick'), h('span.row-main', h('b', title), h('small', hint)), icon('right'))))),
    h('div.heading', button('link', 'Read the guide', () => go('help')), button('link.muted', 'Hide', () => { localStorage.setItem(STEPS, 'hidden'); render(); })));
}

// Bills and income of the coming weeks
function comingUp(state) {
  const end = dateIn(thisMonth(), 31), until = [end, addDays(today(), 14)].sort()[1];
  const items = upcoming(state, addDays(today(), 1), until);
  if (!items.length) return state.repeats.length ? null : h('section.order-3', h('h2', 'Coming up'), h('div.card.empty-card', tile('calendar', 'blue'), h('p', 'Add your rent, phone and other bills once. You’ll see here when they’re due.'), button('small', 'Add a bill', () => transactionSheet(null, { repeat: true, title: 'Add a bill' }))));
  const bills = items.filter((t) => t.kind === 'expense'), sum = bills.reduce((n, t) => n + t.amount, 0);
  return h('section.order-3', h('div.heading', h('h2', 'Coming up'), bills.length > 0 && h('span.sub.num', `${money(sum)} in bills`)),
    h('ul.rows.card', items.slice(0, 6).map((t) => h('li', h('button.row', { type: 'button', onclick: () => (t.added ? transactionSheet(t) : repeatSheet(t)) }, transactionTile(t),
      h('span.row-main', h('b', titleOf(t)), h('small', [t.date === addDays(today(), 1) ? 'Tomorrow' : dayName(t.date), t.note].filter(Boolean).join(' · '))),
      h('b.num', { class: `num${t.kind === 'income' ? ' plus-money' : ''}` }, (t.kind === 'income' ? '+' : '') + money(t.amount)))))),
    items.length > 6 && h('p.sub', `And ${items.length - 6} more until ${dayName(until)}.`));
}

function homeView(state) {
  const m = monthSummary(state, view.month), current = view.month === thisMonth();
  const inMonth = state.transactions.filter((t) => t.date.startsWith(view.month));
  const warnings = m.rows.filter((r) => r.status === 'over' || r.status === 'near').sort((a, b) => (a.status === b.status ? a.left - b.left : a.status === 'over' ? -1 : 1));
  const daysLeft = daysIn(view.month) - Number(today().slice(8)) + 1;
  const failed = store.waiting.filter((w) => w.error);
  const before = addMonths(view.month, -1);
  const ready = monthsState(view.month, before), inAll = totals(state.totals, view.month).n;
  const now = runningTotal(state.transactions, view.month, today()), then = runningTotal(state.transactions, before);
  const difference = now.length && then.at(-1) > 0 ? now.at(-1) - then[Math.min(now.length, then.length) - 1] : null;
  const compared = current ? `${monthOnly(before)} at this point` : `in ${monthOnly(before)}`;
  const hero = m.budget > 0
    ? h('section.hero', h('p.label', m.left < 0 ? `Over budget in ${monthOnly(view.month)}` : `Left to spend in ${monthOnly(view.month)}`),
      h('p.figure', money(Math.abs(m.left))),
      splitBar([['bills', 'Bills', m.bills], ['everyday', 'Everyday', m.spent - m.bills], ['total', 'Total budget', m.budget]], Math.max(m.budget, m.spent)),
      current && m.everydayLeft > 0 && h('p.daily', h('b', money(Math.floor(m.everydayLeft / daysLeft / 100) * 100, 'CAD', { whole: true })), daysLeft === 1 ? ' left for everyday spending today' : ` a day for everyday spending, ${daysLeft} days to go`))
    : h('section.hero', h('p.figure.words', `Welcome, ${personName(state.me)}`), h('p.label', 'Decide what you want to spend this month. Then add what you pay, and always know what’s left.'),
      h('div.buttons', button('primary', 'Set limits', limitsSheet), button('ghost', 'How it works', () => go('help'))));
  return h('div.columns',
    h('div.column.main-column',
      failed.length > 0 && h('section.card.notice', h('b', 'Some transactions could not be saved'), h('ul.plain', failed.map((w) => h('li', h('button.link', { type: 'button', onclick: () => transactionSheet(state.transactions.find((t) => t.id === w.txs[0].id)) }, `${money(w.txs.reduce((n, t) => n + t.amount, 0))}: ${w.error}`))))),
      hero,
      h('div.tiles.order-2',
        h('section.card', tile('income', 'green'), h('div', h('p.label', 'Income'), h('p.amount-text', money(m.income)), h('p.sub', m.expected ? `of ${whole(m.expected)} expected` : 'received'))),
        h('section.card', tile('savings', 'pink'), h('div', h('p.label', current ? 'Saved so far' : 'Saved'), h('p.amount-text', money(m.saved)), h('p.sub', m.income > 0 ? (m.saved > 0 ? `${Math.round((m.saved / m.income) * 100)}% of your income` : 'spent more than you received') : 'add your income first')))),
      ready === 'ready' && (now.at(-1) > 0 || then.at(-1) > 0) && now.length > 0 && h('section.card.chart.order-4', h('h2', 'Spending day by day'),
        h('p.sub', difference === null ? `${money(now.at(-1))} so far` : difference === 0 ? `The same as ${compared}` : `${money(Math.abs(difference))} ${difference < 0 ? 'less' : 'more'} than ${compared}`),
        paceChart(view.month, before, now, then)),
      current && state.goals.length > 0 && h('section.order-5', h('div.heading', h('h2', 'Savings goals'), button('link', 'See all', () => go('budget', 'goals'))), h('ul.rows.card', goalList(state).slice(0, 3).map(goalRow)))),
    h('div.column.side-column',
      firstSteps(state),
      warnings.length > 0 && h('section.order-3', h('h2', 'Needs attention'), h('ul.rows.card', warnings.map(budgetRow))),
      current && comingUp(state),
      h('section.order-5', h('div.heading', h('h2', 'Latest transactions'), inAll > 0 && button('link', `See all ${inAll}`, () => go('list'))),
        ready !== 'ready' ? notHere(ready) : inMonth.length ? byDay(inMonth.slice(0, 6)) : h('div.card.empty-card', tile('wallet', 'slate'), h('p', `Nothing added in ${monthName(view.month)} yet.`), button('small', 'Add a transaction', () => transactionSheet())))));
}

function listView(state) {
  const results = h('div');
  const update = () => {
    const words = view.search.trim().toLowerCase();
    const found = state.transactions.filter((t) => (words
      ? [titleOf(t), KINDS[t.kind], t.note, personName(t.person_id), (t.amount / 100).toFixed(2)].join(' ').toLowerCase().includes(words)
      : t.date.startsWith(view.month)));
    const sum = found.reduce((n, t) => n + (t.kind === 'expense' ? t.amount : 0), 0);
    // the search looks at what's on this device; older months only when you ask for it
    const older = words && nextOlder(), why = words ? 'ready' : monthsState(view.month);
    const more = older && button('secondary', `Also search ${monthName(addMonths(older, -11) < oldestUsed() ? oldestUsed() : addMonths(older, -11))} to ${monthName(older)}`, async (e) => {
      e.currentTarget.disabled = true;
      if (!await loadMonths(addMonths(older, -11), older)) toast('No connection. Try again when you are online.', 'over');
      if (results.isConnected) update();
    });
    const asking = words && aiOn('questions') && (words.includes('?') || words.split(/\s+/).length > 2);
    results.replaceChildren(asking ? h('div.buttons.ask-row', button('secondary', [icon('spark'), 'Ask this as a question'], () => questionSheet(view.search.trim()))) : '', ...(why !== 'ready' ? [notHere(why)] : [
      h('p.sub', found.length ? `${found.length} ${found.length === 1 ? 'transaction' : 'transactions'} · ${money(sum)} spent${words ? (older ? `, since ${monthName(addMonths(older, 1))}` : ', all months') : ''}` : older ? `Nothing found since ${monthName(addMonths(older, 1))}.` : 'Nothing found.'),
      ...byDay(found.slice(0, 300)), found.length > 300 ? h('p.empty', 'Only the newest 300 are shown. Search for something more specific.') : '', more ? h('div.buttons.page-end', more) : '']));
  };
  update();
  return [button('link.back', [icon('left'), 'Home'], () => go('home')),
    h('div.search-box', icon('search'), h('input.search', { id: 'search', type: 'search', placeholder: 'Search all months', 'aria-label': 'Search all months', value: view.search, oninput: (e) => { view.search = e.target.value; update(); } })), results];
}

// ---------- Budget

const pageSwitch = (tab, options) => {
  const part = choices('Show', options, view.topic || options[0][0], (key) => go(tab, key === options[0][0] ? '' : key));
  part.el.className = 'segments page-switch';
  return part.el;
};

function budgetView(state) {
  const parts = pageSwitch('budget', [['limits', 'Monthly limits'], ['goals', 'Savings goals']]);
  return [parts, view.topic === 'goals' ? goalsView(state) : limitsView(state)];
}

// ---------- Savings goals

const goalList = (state) => state.goals.map((g) => goalProgress(g, state.totals, thisMonth())).sort((a, b) => (a.status === 'reached') - (b.status === 'reached'));
const GOAL_STATUS = {
  reached: () => [icon('check'), 'Reached'], late: (g) => [icon('warn'), `${money(g.left)} short`],
  done: () => [icon('check'), 'Done this month'], open: (g) => [g.need ? `Add ${money(g.need - g.now)} this month` : `${money(g.left)} to go`],
};
const goalRow = (g) => h('li', h('button.row', { type: 'button', onclick: () => goalSheet(g.id) }, goalTile(g),
  h('span.row-main', h('span.row-line', h('b', g.name), h(`span.status.${{ reached: 'good', done: 'good', late: 'near' }[g.status] || 'ok'}`, GOAL_STATUS[g.status](g))),
    meter(Math.max(0, g.saved), g.target, 'ok'), h('small.num', `${money(g.saved)} of ${money(g.target)}`, g.due && ` · by ${monthName(g.due)}`))));

function goalsView(state) {
  const goals = goalList(state);
  if (!goals.length) {
    return [h('section.hero', h('p.figure.words', 'Save for something bigger'), h('p.label', 'A trip, a yearly bill or an emergency fund. Enter how much you need and by when, and see what to set aside each month.'),
      h('div.buttons', button('primary', 'Add a savings goal', () => goalEditSheet()), button('ghost', 'How it works', () => go('help', 'goals'))))];
  }
  const saved = goals.reduce((n, g) => n + g.saved, 0), need = goals.reduce((n, g) => n + g.need, 0), now = goals.reduce((n, g) => n + (g.need ? Math.max(0, Math.min(g.now, g.need)) : 0), 0);
  const m = monthSummary(state, thisMonth()), room = m.expected - m.budget;
  return [h('section.hero', h('p.label', 'Saved for your goals'), h('p.figure', money(saved)),
    need > 0 && [h('div.meter.on-hero', h('i', { style: { width: `${(now / need) * 100}%` } })), h('p.label', `${money(now)} of ${money(need)} set aside in ${monthOnly(thisMonth())}`)],
    need > 0 && m.expected > 0 && need > room && h('p.daily', `Your goals need ${money(need)} this month, but your limits leave ${money(Math.max(0, room))} to save.`)),
  h('ul.rows.card', goals.map(goalRow)),
  h('div.buttons.page-end', button('secondary', [icon('plus'), 'Add savings goal'], () => goalEditSheet()), helpLink('How savings goals work', 'goals'))];
}

function goalSheet(id) {
  const g = goalProgress(store.state.goals.find((x) => x.id === id), store.state.totals, thisMonth());
  const past = h('div');
  const fill = (there) => {
    const items = store.state.transactions.filter((t) => t.goal_id === id);
    past.replaceChildren((items.length > 0 || g.start > 0) ? h('div.field', h('span.label', 'History'), h('ul.plain.mini', items.slice(0, 50).map((t) => h('li', h('span', dayName(t.date, dayYear), t.note && ` · ${t.note}`), h('b.num', money(t.amount)))),
      there && g.start > 0 && h('li', h('span', 'Saved before'), h('b.num', money(g.start)))), there === false && h('p.hint', 'Older amounts need a connection.')) : '');
  };
  fill();
  loadGoal(id).then(fill);
  const repeats = store.state.repeats.filter((x) => x.goal_id === id);
  const then = (open) => () => { dialog.close(); open(); };
  const { dialog } = sheet({
    title: g.name, cancelLabel: 'Done',
    body: [h('div.goal-top', goalTile(g), h('div', h('p.amount-text.large', money(g.saved)), h('p.sub', `of ${money(g.target)}${g.due ? ` by ${monthName(g.due)}` : ''}`))), meter(Math.max(0, g.saved), g.target, 'ok'),
      h('p.goal-plan', { reached: 'You have enough. Spend it when you’re ready, and take the money out here.', late: `The date has passed and ${money(g.left)} is missing. Choose a later month or a smaller amount.`,
        done: `You set aside ${money(g.now)} this month. That’s enough to make it in time.`, open: g.need ? `Set aside ${money(g.need)} a month to make it in time. ${g.now > 0 ? `This month you still need ${money(g.need - g.now)}.` : ''}` : `${money(g.left)} to go.` }[g.status]),
      repeats.map((x) => h('p.hint', `${money(x.amount)} is added ${EVERY[x.every || 'month'].toLowerCase()} by itself. Change it in Settings.`)),
      h('div.buttons', button('primary', [icon('plus'), 'Add money'], then(() => transactionSheet(null, { kind: 'transfer', goal_id: id, amount: Math.max(0, g.need - g.now) || undefined, title: `Add to ${g.name}` }))),
        g.saved > 0 && button('small', 'Take money out', then(() => transactionSheet(null, { kind: 'transfer', goal_id: id, calc: '-', title: `Take out of ${g.name}` }))), button('small', 'Change goal', then(() => goalEditSheet(g)))),
      past],
  });
}

function goalEditSheet(g) {
  const name = h('input', { type: 'text', maxlength: 40, value: g?.name || '', autocomplete: 'off', placeholder: 'Summer trip' });
  const target = amountInput(g ? plain(g.target) : ''), start = amountInput(g?.start ? plain(g.start) : '');
  const months = Array.from({ length: 121 }, (_, i) => addMonths(thisMonth(), i));
  if (g?.due && !months.includes(g.due)) months.unshift(g.due);
  const due = select([['', 'No date'], ...months.map((m) => [m, monthName(m)])], g?.due || '');
  const look = iconPicker(GOAL_ICONS, g?.icon || 'savings');
  sheet({
    title: g ? 'Change goal' : 'Add savings goal',
    body: [field('What are you saving for?', name), field('How much do you need?', target.el), field('By when?', due, 'With a date, you see what to set aside each month.'),
      field(g ? 'Saved before you made this goal' : 'Already saved (optional)', start.el), h('details', { open: !g }, h('summary', 'Icon'), look.el)],
    save: async () => {
      const cents = target.get('How much you need'), before = start.get('Already saved', { empty: 0 });
      if (cents <= 0) throw new Error('The amount must be more than zero.');
      if (before < 0) throw new Error('What you already saved can’t be less than zero.');
      await change('saveGoal', { id: g?.id || newId(), name: name.value, target: cents, start: before, due: due.value || null, icon: look.value });
      toast('Goal saved');
    },
    extra: g && (() => button('remove', 'Delete goal', () => confirmSheet(`Delete ${g.name}?`, 'Money you set aside stays in your transactions as transfers. Monthly amounts for this goal stop.', 'Delete goal', async () => {
      await change('deleteGoal', { id: g.id });
      document.querySelectorAll('dialog').forEach((d) => d.close());
    }))),
  });
}

function iconPicker(icons, value) {
  const look = choices('Icon', Object.entries(icons).map(([key, hue]) => [key, tile(key, hue)]), value);
  look.el.className = 'icon-picker';
  look.el.querySelectorAll('input').forEach((i) => i.setAttribute('aria-label', i.value));
  return look;
}

// ---------- Monthly limits

function limitsView(state) {
  const m = monthSummary(state, view.month);
  const tips = view.month >= thisMonth() ? suggestions(state, view.month, thisMonth()) : { items: [] };
  const apply = (items) => change('saveLimits', { month: view.month, limits: Object.fromEntries(items.map((i) => [i.id, i.amount])) })
    .then(() => toast(items.length === 1 ? `${items[0].name}: limit is now ${money(items[0].amount)}` : 'Limits changed'), (e) => toast(e.message, 'over'));
  const everyday = m.rows.filter((r) => !r.fixed && r.limit), bills = m.rows.filter((r) => r.fixed && r.limit), without = m.rows.filter((r) => !r.limit).sort((a, b) => b.spent - a.spent);
  const group = (title, rows) => {
    const sum = (key) => rows.reduce((n, r) => n + r[key], 0);
    return rows.length > 0 && h('section', h('div.heading', h('h2', title), h('span.sub.num', `${whole(sum('spent'))} of ${whole(sum('limit'))}`)), h('ul.rows.card', rows.map(budgetRow)));
  };
  const save = m.expected - m.budget, goalsNeed = goalList(state).reduce((n, g) => n + g.need, 0);
  return [
    h('section.card.plan', h('div.heading', h('h2', `Plan for ${monthOnly(view.month)}`), button('small', 'Set limits', limitsSheet)),
      m.budget || m.expected ? [h('p.amount-text.large', m.expected ? money(m.expected) : money(m.budget), h('small', m.expected ? ' expected income' : ' in limits')),
        splitBar([['bills', 'Bills', m.billLimits], ['everyday', 'Everyday', m.budget - m.billLimits], ...(m.expected && save >= 0 ? [['rest', 'Left to save', save]] : [])], Math.max(m.expected, m.budget)),
        goalsNeed > 0 && view.month === thisMonth() && m.expected > 0 && save >= 0 && h('p.sub.goal-note', `Your savings goals need ${money(goalsNeed)} of that this month.`),
        m.expected > 0 && save < 0 && h('p.error', `Your limits are ${money(-save)} more than your expected income.`)]
        : h('p.sub', 'Enter the income you expect and a limit for each category. Every new month starts with the same limits.')),
    tips.items.length > 0 && h('section.card.tips', h('div.tips-title', tile('idea', 'amber'), h('div', h('h2', 'Suggested limits'), h('p.sub', `Based on ${tips.months.length === 1 ? monthName(tips.months[0]) : `your last ${tips.months.length} months`}. They count from ${monthName(view.month)}.`))),
      h('ul.plain', tips.items.map((i) => h('li', h('span.row-main', h('b', i.name), h('small', `You usually spend ${money(i.usual)}. Limit now: ${i.limit ? money(i.limit) : 'none'}`)),
        button('small', `Use ${whole(i.amount)}`, () => apply([i]))))),
      tips.items.length > 1 && button('link', 'Use all suggestions', () => apply(tips.items))),
    h('div.columns.even', h('div.column', group('Everyday', everyday)), h('div.column', group('Bills', bills),
      without.length > 0 && h('section.without', disclosure('without', `Without a limit (${without.length})`, h('ul.rows.card', without.map(budgetRow)), !m.budget || without.some((r) => r.spent))))),
    h('div.buttons.page-end', button('secondary', [icon('plus'), 'Add category'], () => categorySheet(null)), helpLink('How limits work', 'limits')),
  ];
}

const budgetRow = (r) => h('li', h('button.row', { type: 'button', onclick: () => categorySheet(r) }, categoryTile(r),
  h('span.row-main', h('span.row-line', h('b', r.name), h(`span.status.${r.status}`, STATUS[r.status](r))),
    r.limit > 0 && meter(r.spent, r.limit, r.status), h('small.num', r.limit ? `${money(r.spent)} of ${money(r.limit)}` : `${money(r.spent)} spent`))));

function limitsSheet() {
  const state = store.state, m = view.month;
  const rows = [{ id: INCOME, name: 'Expected income' }, ...state.categories.filter((c) => !c.archived)].map((c) => {
    const now = limitFor(state.limits, c.id, m);
    return { ...c, now, input: amountInput(now ? plain(now) : '', { label: c.name, plus: false }) };
  });
  const total = h('p.running', { 'aria-live': 'polite' });
  const update = () => {
    const [income, ...limits] = rows.map((r) => parseAmount(r.input.input.value) || 0), sum = limits.reduce((a, b) => a + b, 0);
    total.className = `running${income && sum > income ? ' bad' : ''}`;
    total.textContent = `Limits: ${money(sum)}. ${!income ? '' : sum > income ? `${money(sum - income)} more than your income.` : `${money(income - sum)} left to save.`}`;
  };
  const line = (r) => h('label.limit-row', r.id === INCOME ? tile('income', 'green') : categoryTile(r), h('span', r.name), r.input.el);
  const { dialog } = sheet({
    title: 'Set limits',
    body: [h('p.hint', `These count for ${monthName(m)}${m < thisMonth() ? ' only.' : ' and every month after it, until you change them.'} Leave a category empty for no limit.`),
      line(rows[0]), h('div.limit-rows', rows.slice(1).map(line)), total],
    save: async () => {
      const limits = {};
      for (const r of rows) {
        const cents = r.input.get(r.name, { empty: 0 });
        if (cents < 0) throw new Error(`${r.name}: a limit can't be less than zero.`);
        if (cents !== r.now) limits[r.id] = cents;
      }
      if (Object.keys(limits).length) await change('saveLimits', { month: m, limits });
      toast('Limits saved');
    },
  });
  dialog.addEventListener('input', update);
  update();
}

function categorySheet(row) {
  const month = view.month, now = row ? limitFor(store.state.limits, row.id, month) : 0;
  const name = h('input', { type: 'text', maxlength: 40, value: row?.name || '', autocomplete: 'off' });
  const limit = amountInput(now ? plain(now) : '');
  const fixed = check('Fixed bill', !!row?.fixed, 'About the same every month. You only get a warning when it goes over, not at 80%.');
  const look = iconPicker(CATEGORY_ICONS, row?.icon || 'other');
  const past = h('div');
  const fill = (there) => {
    const items = store.state.transactions.filter((t) => t.category_id === row.id && t.date.startsWith(month));
    past.replaceChildren(there === false ? h('p.hint', 'The transactions of this month need a connection.') : items.length
      ? h('div.field', h('span.label', `In ${monthName(month)}`), h('ul.plain.mini', items.map((t) => h('li', h('span', dayName(t.date), t.note && ` · ${t.note}`), h('b.num', money(t.amount)))))) : '');
  };
  if (row?.spent) loadMonths(month, month).then(fill);
  sheet({
    title: row?.name || 'Add category',
    body: [field('Name', name), field(`Limit ${month < thisMonth() ? `for ${monthName(month)} only` : `from ${monthName(month)}`}`, limit.el, 'Leave empty for no limit.'), fixed.el,
      h('details', { open: !row }, h('summary', 'Icon'), look.el),
      past],
    save: async () => {
      const cents = limit.get('Limit', { empty: 0 });
      if (cents < 0) throw new Error("A limit can't be less than zero.");
      let id = row?.id || newId();
      if (!row || name.value.trim() !== row.name || fixed.input.checked !== !!row.fixed || look.value !== row.icon) id = (await change('saveCategory', { id, name: name.value, fixed: fixed.input.checked, icon: look.value })).id;
      if (cents !== now || !row) await change('saveLimits', { month, limits: { [id]: cents } });
      toast('Saved');
    },
    extra: row && !row.archived && (() => button('remove', 'Remove category', () => confirmSheet(`Remove ${row.name}?`,
      'It disappears from your list from this month. Transactions you already added stay.', 'Remove category', async () => {
        await change('deleteCategory', { id: row.id });
        document.querySelectorAll('dialog').forEach((d) => d.close());
      }))),
  });
}

// ---------- Charts

const chartSwitch = () => pageSwitch('charts', [['month', 'Month'], ['year', 'Year']]);

function yearView(state) {
  const year = Number(view.month.slice(0, 4)), y = yearSummary(state, year, thisMonth());
  if (!y.months.length) return [chartSwitch(), h('div.card.empty-card', tile('charts', 'slate'), h('p', `Nothing added in ${year}.`))];
  const stat = (label, value, note) => h('section.card', h('div', h('p.label', label), h('p.amount-text', whole(value)), h('p.sub', note)));
  const per = y.complete ? `${y.count} complete ${y.count === 1 ? 'month' : 'months'}` : 'this month so far';
  const spending = y.rows.filter((r) => r.spent > 0), total = spending.reduce((n, r) => n + r.spent, 0);
  const shortName = (m) => monthShort(m.month);
  return [chartSwitch(),
    h('div.tiles.four', stat('Income', y.income, `in ${year}`), stat('Spending', y.spent, `in ${year}`), stat('Saved', y.saved, y.income > 0 && y.saved > 0 ? `${Math.round((y.saved / y.income) * 100)}% of your income` : 'income minus spending'), stat('Spending a month', y.average, `average of ${per}`)),
    h('div.columns.even.chart-grid',
      card('Income and spending', `Each month of ${year}.`, incomeChart(y.months), { head: ['Month', 'Income', 'Spending', 'Saved'], rows: y.months.map((p) => [monthName(p.month), money(p.income), money(p.spent), money(p.income - p.spent)]) }),
      spending.length ? card('Where the money went', `${year}. Total, and the average a month.`, rankedBars(spending, total, (r) => (r.average > 0 ? ` · ${whole(r.average)} a month` : '')),
        { head: ['Category', 'Total', 'Average a month', 'Share'], rows: spending.map((r) => [r.name, money(r.spent), money(r.average), `${((r.spent / total) * 100).toFixed(1)}%`]) }) : card('Where the money went', `${year}`, h('p.empty', 'No spending in this year.'))),
    y.rows.length > 0 && h('section.card.chart', h('h2', 'Month by month'), h('p.sub', `Spending per category, averages over ${per}.`), h('div.table-scroll', { tabindex: 0, role: 'region', 'aria-label': 'Spending per category and month' }, h('table.wide',
      h('thead', h('tr', h('th', { scope: 'col' }, 'Category'), y.months.map((m) => h('th', { scope: 'col' }, shortName(m))), h('th', { scope: 'col' }, 'Average'), h('th', { scope: 'col' }, 'Total'))),
      h('tbody', y.rows.map((r) => h('tr', h('th', { scope: 'row' }, r.name), r.by.map((v) => h('td', v ? whole(v) : '–')), h('td', whole(r.average)), h('td', h('b', whole(r.spent)))))),
      h('tfoot', h('tr', h('th', { scope: 'row' }, 'Total'), y.months.map((m) => h('td', whole(m.spent))), h('td', whole(y.average)), h('td', whole(y.spent))))))),
    helpLink('About the year overview', 'charts')];
}

function chartsView(state) {
  if (view.topic === 'year') return yearView(state);
  const m = monthSummary(state, view.month), name = monthName(view.month);
  const limited = m.rows.filter((r) => r.limit > 0).sort((a, b) => b.spent / b.limit - a.spent / a.limit);
  const spending = m.rows.filter((r) => r.spent > 0).sort((a, b) => b.spent - a.spent);
  const spentTotal = spending.reduce((n, r) => n + r.spent, 0);
  const first = usedMonths(state.totals)[0];
  const months = Array.from({ length: 12 }, (_, i) => addMonths(view.month, i - 11)).filter((x) => first && x >= first)
    .map((month) => { const t = totals(state.totals, month); return { month, income: t.income, spent: t.expense }; });
  const worth = netWorthSeries(state, view.month < thisMonth() ? view.month : thisMonth(), today());
  const none = (text) => h('p.empty', text);
  return [chartSwitch(), aiOn('questions') && h('div.buttons.ask-row', button('secondary', [icon('spark'), 'Ask a question'], () => questionSheet())), monthCard(state), h('div.columns.even.chart-grid',
    limited.length ? card('Budget and actual spending', `${name}. How much of each limit is used.`, limitBars(limited),
      { head: ['Category', 'Limit', 'Spent', 'Left'], rows: limited.map((r) => [r.name, money(r.limit), money(r.spent), money(r.left)]) })
      : card('Budget and actual spending', name, none('Set limits to see which categories are close to them.')),
    spending.length ? card('Where the money goes', `${name}. Spending per category, largest first.`, rankedBars(spending, spentTotal),
      { head: ['Category', 'Spent', 'Share'], rows: spending.map((r) => [r.name, money(r.spent), `${((r.spent / spentTotal) * 100).toFixed(1)}%`]) })
      : card('Where the money goes', name, none('No spending in this month.')),
    months.length ? card('Income and spending', `Per month, up to ${name}.`, incomeChart(months),
      { head: ['Month', 'Income', 'Spending', 'Saved'], rows: [...months].reverse().map((p) => [monthName(p.month), money(p.income), money(p.spent), money(p.income - p.spent)]) })
      : card('Income and spending', '', none('Add transactions to compare months.')),
    worthCard(worth)), helpLink('How to read these charts', 'charts')];
}

function worthCard(points) {
  if (points.length < 2) return card('Net worth over time', '', h('p.empty', points.length ? 'The line starts once you have a second month.' : 'Add your accounts under Net worth first.'));
  return card('Net worth over time', 'At the end of each month, in Canadian dollars.', worthChart(points),
    { head: ['Month', 'Owned', 'Owed', 'Net worth'], rows: [...points].reverse().map((p) => [monthName(p.month), money(p.assets), money(p.debts), money(p.total)]) });
}

// ---------- Net worth

function worthView(state) {
  if (!state.accounts.length) {
    return [h('section.hero', h('p.figure.words', 'What you own, minus what you owe'),
      h('p.label', 'Add your bank accounts, savings, investments, gold, loans and cards. Update the balances once a month to see how you’re doing. Rupees and other currencies are converted to Canadian dollars.'),
      h('div.buttons', button('primary', 'Add first account', () => accountSheet()), button('ghost', 'How it works', () => go('help', 'worth'))))];
  }
  const now = netWorth(state, today()), points = netWorthSeries(state, thisMonth(), today());
  const before = points.at(-2), diff = before && now.total - before.total;
  const group = (title, accounts) => accounts.length > 0 && h('section', h('h2', title), h('ul.rows.card', accounts.map((a) => h('li', h('button.row', { type: 'button', onclick: () => accountSheet(a) }, tile(...ACCOUNT_ICONS[a.type]),
    h('span.row-main', h('b', a.name), h('small', `${ACCOUNT_TYPES[a.type]} · ${a.updated ? `updated ${dayName(a.updated, dayYear).toLowerCase() === 'today' ? 'today' : dayName(a.updated, dayYear)}` : 'no balance yet'}`)),
    h('span.row-end', h('b.num', a.missingRate ? 'No rate' : money(a.cad)), a.currency !== 'CAD' && a.balance !== null && h('small.num', money(a.balance, a.currency))))))));
  return [
    h('div.columns', h('div.column.main-column',
      h('section.hero', h('p.label', 'Net worth'), h('p.figure', money(now.total)),
        h('p.label', before ? `${diff < 0 ? 'Down' : 'Up'} ${money(Math.abs(diff))} since the end of ${monthOnly(before.month)}` : 'In Canadian dollars'),
        h('div.hero-pair', h('p', h('span', 'You own'), h('b', money(now.assets))), h('p', h('span', 'You owe'), h('b', money(now.debts)))),
        h('div.buttons', button('primary', 'Update balances', balancesSheet))),
      worthCard(points)),
    h('div.column.side-column', group('What you own', now.accounts.filter((a) => !isDebt(a))), group('What you owe', now.accounts.filter(isDebt)),
      h('div.buttons.page-end', button('secondary', [icon('plus'), 'Add account'], () => accountSheet()), helpLink('How net worth works', 'worth')))),
  ];
}

// ---------- Guide

const rich = (text) => text.split('**').map((part, i) => (i % 2 ? h('b', part) : part));
function helpView() {
  return [button('link.back', [icon('left'), 'Back'], () => (history.length > 1 ? history.back() : go('home'))),
    h('p.guide-intro', 'Budget shows what you can still spend this month, and whether you’re getting ahead over time. You add what you spend, and the app does the sums.'),
    h('div.guide', TOPICS.map((t) => h('details.card', { id: `help-${t.id}`, open: t.id === (view.topic || 'start') }, h('summary', tile(t.icon, t.hue), h('h2', t.title), icon('right')),
      h('div.guide-text', t.body.map((part) => (typeof part === 'string' ? h('p', rich(part)) : h(part[0] === 'steps' ? 'ol' : 'ul', part.slice(1).map((item) => h('li', h('span', rich(item)))))))))))];
}

function rateField(currency, date) {
  const now = rateFor(store.state.rates, currency, date);
  const input = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', value: now || '' });
  return {
    el: field(`1 Canadian dollar = how many ${currency}?`, input, 'Look up the exchange rate for that day and enter it here.'),
    get() {
      const value = Number(input.value.trim().replace(',', '.'));
      if (!(value > 0)) { input.focus(); throw new Error(`Enter the exchange rate for ${currency}.`); }
      return value === now ? [] : [{ currency, per_cad: value }];
    },
  };
}

function accountSheet(a) {
  const name = h('input', { type: 'text', maxlength: 40, value: a?.name || '', autocomplete: 'off' });
  const type = select(Object.entries(ACCOUNT_TYPES), a?.type || 'cash');
  const currency = select(CURRENCIES.map((c) => [c, c]), a?.currency || 'CAD', { disabled: !!a });
  const moneyBox = h('div');
  let amount, rate;
  const update = () => {
    amount = amountInput(a?.balance ? plain(a.balance) : a?.balance === 0 ? '0' : '', { currency: currency.value });
    rate = currency.value === 'CAD' ? null : rateField(currency.value, today());
    moneyBox.replaceChildren(field(DEBT_LABEL(type.value), amount.el), ...(rate ? [rate.el] : []));
  };
  currency.addEventListener('change', update);
  type.addEventListener('change', () => { moneyBox.querySelector('label').textContent = DEBT_LABEL(type.value); });
  update();
  const history = a ? store.state.balances.filter((b) => b.account_id === a.id).sort((x, y) => (x.date < y.date ? 1 : -1)) : [];
  sheet({
    title: a?.name || 'Add account',
    body: [field('Name', name), field('Type', type), field('Currency', currency), moneyBox,
      history.length > 0 && h('details', h('summary', `Earlier balances (${history.length})`), h('ul.plain.mini', history.map((b) => h('li', h('span', dayName(b.date, dayYear)), h('b.num', money(b.amount, a.currency)),
        h('button.link', { type: 'button', 'aria-label': `Delete balance of ${dayName(b.date, dayYear)}`, onclick: async (e) => {
          const item = e.target.closest('li');
          try { await change('deleteBalance', { account_id: a.id, date: b.date }); item.remove(); } catch (error) { toast(error.message, 'over'); }
        } }, 'Delete')))))],
    save: async () => {
      const id = a?.id || newId(), cents = amount.get('Balance', { empty: a && a.balance === null ? undefined : null });
      await change('saveAccount', {
        id, name: name.value, type: type.value, currency: currency.value, date: today(), rates: rate ? rate.get() : [],
        balances: a && cents === a.balance ? [] : [{ account_id: id, amount: cents }],
      });
      toast('Saved');
    },
    extra: a && (() => button('remove', 'Delete account', () => confirmSheet(`Delete ${a.name}?`,
      'Its balances are also removed from earlier months. If you closed or sold it, set the balance to 0 instead, so your history stays right.', 'Delete account', async () => {
        await change('deleteAccount', { id: a.id });
        document.querySelectorAll('dialog').forEach((d) => d.close());
      }))),
  });
}
const DEBT_LABEL = (type) => (isDebt({ type }) ? 'How much you owe now' : 'Balance or value now');

function balancesSheet() {
  const date = h('input', { type: 'date', value: today(), max: today() });
  const box = h('div');
  let rows, rates;
  const update = () => {
    const day = isDate(date.value) ? date.value : today();
    rows = netWorth(store.state, day).accounts.map((a) => ({ ...a, input: amountInput(a.balance === null ? '' : plain(a.balance), { currency: a.currency, label: a.name, plus: false }) }));
    rates = [...new Set(rows.map((r) => r.currency))].filter((c) => c !== 'CAD').map((c) => rateField(c, day));
    box.replaceChildren(h('div.limit-rows', rows.map((r) => h('label.limit-row', h('span', r.name, isDebt(r) && h('small', 'You owe')), r.input.el))), ...rates.map((r) => r.el));
  };
  date.addEventListener('change', update);
  update();
  sheet({
    title: 'Update balances',
    body: [field('Balances on', date), box],
    save: async () => {
      const day = dateOf(date);
      if (day > today()) throw new Error("That date hasn't happened yet.");
      const balances = rows.filter((r) => r.input.input.value.trim()).map((r) => ({ account_id: r.id, amount: r.input.get(r.name), old: r.balance })).filter((b) => b.amount !== b.old);
      await change('saveBalances', { date: day, balances, rates: rates.flatMap((r) => r.get()) });
      toast('Balances saved');
    },
  });
}

// ---------- Settings

function settingsSheet() {
  const body = h('div');
  const act = (fn) => async () => { try { await fn(); } catch (e) { toast(e.message, 'over'); } };
  const fill = () => {
    const state = store.state;
    if (!state) return;
    const people = state.people.filter((p) => p.active), other = people.find((p) => p.id !== state.me);
    body.replaceChildren(
      h('section', button('guide-button', [tile('book', 'teal'), h('span.row-main', h('b', 'Guide'), h('small', 'What everything does, step by step')), icon('right')], () => { document.querySelectorAll('dialog').forEach((d) => d.close()); go('help'); })),
      h('section', h('h3', 'People'), h('ul.plain', people.map((p, i) => h('li', h(`span.avatar.hue-${i ? 'orange' : 'teal'}`, { 'aria-hidden': 'true' }, [...p.name][0].toUpperCase()), h('span.row-main', h('b', p.name), h('small', p.id === state.me ? 'This is you' : 'Sees and changes the same budget'))))),
        other && h('div.buttons', button('small', `Remove ${other.name}`, () => confirmSheet(`Remove ${other.name}?`, `${other.name} can no longer open this budget, and the code changes. Everything they added stays.`, 'Remove access', async () => { await api('remove-person', { person: other.id }); await sync(); fill(); }))),
        h('p.hint', other ? 'Using another phone or computer? Send yourself a link.' : 'Send a link to the second person, or to another device of your own.'),
        h('div.buttons', button(other ? 'small' : 'primary', [icon('share'), 'Share invite link'], act(inviteSheet)), button('small', [icon('key'), 'Show budget code'], act(codeSheet)))),
      h('section', h('h3', 'Notifications'), h('p.hint', 'Warnings, bills and reminders on this device.'), button('small', [icon('bell'), 'Notification settings'], act(noticeSheet))),
      h('section', h('h3', 'AI help'), h('p.hint', 'Add transactions in your own words or from a photo, with Google’s Gemini.'), button('small', [icon('spark'), 'AI settings'], act(aiSheet))),
      h('section', h('h3', 'App lock'), h('p.hint', lock.status().on ? 'On. This device asks for your PIN when Budget is opened.' : 'Ask for a PIN, fingerprint or face when Budget is opened on this device.'), button('small', [icon('key'), lock.status().on ? 'Change app lock' : 'Set a PIN'], act(async () => (lock.status().on ? lockSheet(fill) : pinSheet(fill))))),
      h('section', h('h3', 'Repeats'), state.repeats.length ? h('ul.rows', state.repeats.map((r) => h('li', h('button.row', { type: 'button', onclick: () => repeatSheet(r, fill) },
        transactionTile(r), h('span.row-main', h('b', titleOf(r)), h('small', [r.every && r.every !== 'month' ? `${EVERY[r.every]}, next ${dayName(nextDate(r), dayYear)}` : `Every month on day ${r.day}`, r.note].filter(Boolean).join(' · '))), h('b.num', money(r.amount))))))
        : h('p.hint', 'None yet. Tick “Repeat” when you add rent or your salary, and it’s added for you from then on.')),
      h('section', h('h3', 'Your data'), h('p.hint', 'All transactions as a file for Excel or Google Sheets.'), button('small', [icon('download'), 'Download transactions'], download)),
      h('section', h('h3', 'This device'), h('div.buttons', button('small', [icon('logout'), 'Sign out'], () => confirmSheet('Sign out?',
        store.waiting.length ? `${store.waiting.length} transactions are not saved online yet. They are lost if you sign out now.` : 'You need an invite link or the budget code to get back in.', 'Sign out', async () => { invite = ''; await signOut(); lock.clear(); forgetAi(); document.querySelectorAll('dialog').forEach((d) => d.close()); })))),
    );
  };
  fill();
  sheet({ title: 'Settings', body, cancelLabel: 'Done' });
}

// ---------- App lock

const pinInput = () => h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: 8 });
function pinSheet(done) {
  const had = lock.status().on, old = pinInput(), pin = pinInput(), again = pinInput();
  sheet({
    title: had ? 'Change PIN' : 'Set a PIN',
    body: [had && field('Your PIN now', old), field('New PIN', pin, '4 to 8 numbers. Only for this device.'), field('New PIN once more', again),
      h('p.hint', 'Forgot it? Then you can sign out on this device and join again with a link or the code.')],
    save: async () => {
      if (!lock.isPin(pin.value)) throw new Error('Choose 4 to 8 numbers.');
      if (pin.value !== again.value) throw new Error('The two new PINs aren’t the same.');
      if (had) await lock.checkPin(old.value);
      await lock.setPin(pin.value);
      done();
      toast(had ? 'PIN changed' : 'App lock is on');
      if (!had && await lock.canFinger()) setTimeout(() => lockSheet(done));
    },
  });
}

async function lockSheet(done) {
  const { finger, after } = lock.status(), can = await lock.canFinger();
  const minutes = select([['0', 'Every time'], ['1', 'After 1 minute'], ['5', 'After 5 minutes'], ['15', 'After 15 minutes']], String(after), { onchange: (e) => lock.setAfter(Number(e.target.value)) });
  const bio = h('label.switch', h('span', h('b', 'Fingerprint or face'), h('small', 'The PIN keeps working too')), h('input', {
    type: 'checkbox', role: 'switch', checked: finger, onchange: async (e) => {
      const box = e.target;
      try { if (box.checked) await lock.addFinger(); else lock.removeFinger(); } catch (x) { box.checked = false; toast(x.message, 'over'); }
    },
  }));
  const { dialog } = sheet({
    title: 'App lock', cancelLabel: 'Done',
    body: [field('Ask again', minutes), can && h('div.switches', bio), h('div.buttons', button('small', 'Change PIN', () => { dialog.close(); pinSheet(done); }))],
    extra: () => button('remove', 'Turn off app lock', () => {
      const pin = pinInput();
      sheet({ title: 'Turn off app lock?', body: field('Your PIN now', pin), saveLabel: 'Turn off', save: async () => {
        await lock.checkPin(pin.value);
        lock.clear();
        dialog.close();
        done();
        toast('App lock is off');
      } }).dialog.classList.add('danger');
    }),
  });
}

async function noticeSheet() {
  const body = h('div');
  let status = await pushStatus();
  const error = h('p.error', { role: 'alert' });
  const attempt = (fn) => async (e) => {
    const from = e.currentTarget;
    error.textContent = '';
    from.disabled = true;
    try { await fn(e); } catch (x) { error.textContent = x.message; }
    from.disabled = false;
  };
  const again = async () => { status = await pushStatus(); fill(); };
  const switches = (live) => h('div.switches', Object.entries(NOTICES).map(([key, [label, hint]]) => h('label.switch', h('span', h('b', label), h('small', hint)), h('input', {
    type: 'checkbox', role: 'switch', checked: status.settings[key],
    onchange: async (e) => {
      const box = e.target;
      status.settings = { ...status.settings, [key]: box.checked };
      if (!live) return;
      try { await savePush(status.settings); error.textContent = ''; } catch (x) { box.checked = !box.checked; status.settings[key] = box.checked; error.textContent = x.message; }
    },
  }))));
  const fill = () => body.replaceChildren(...{
    on: () => [h('div.notice-state', tile('bell', 'green'), h('span.row-main', h('b', 'On for this device'), h('small', 'Choose what you want to hear about.'))), switches(true), error,
      h('div.buttons', button('small', 'Send a test', attempt(async () => { await testPush(); toast('Sent. It can take a moment.'); })), button('small', 'Turn off', attempt(async () => { await turnOffPush(); await again(); })))],
    off: () => [h('div.notice-state', tile('bell', 'slate'), h('span.row-main', h('b', 'Off on this device'), h('small', 'Choose what you want, then turn them on.'))), switches(false), error,
      h('div.buttons', button('primary', [icon('bell'), 'Turn on notifications'], attempt(async () => { await turnOnPush(status); toast('Notifications are on'); await again(); })))],
    blocked: () => [h('p', 'Notifications are blocked for this app. Allow them in the settings of your phone or browser, then open this screen again.')],
    install: () => [h('p', 'On iPhone and iPad, notifications only work from the home screen.'), h('ol.simple', h('li', 'In Safari, tap the Share button and choose ', h('b', 'Add to Home Screen'), '.'), h('li', 'Open Budget from your home screen and enter the code.'), h('li', 'Come back to this screen there.'))],
    none: () => [h('p', 'This browser doesn’t support notifications. On Android, use Chrome.')],
  }[status.state]().filter(Boolean), h('p.hint', 'Each device has its own choices. Amounts can be visible on your lock screen.'));
  fill();
  sheet({ title: 'Notifications', body, cancelLabel: 'Done' });
}

function repeatSheet(r, done = () => {}) {
  const form = moneyForm(r);
  const every = select(Object.entries(EVERY), r.every || 'month');
  const day = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: 31, value: r.day });
  const next = h('input', { type: 'date', value: nextDate(r), min: addDays(today(), 1) });
  const dayBox = field('Day of the month', day, `Next: ${monthName(r.next_month)}. In shorter months, 31 means the last day.`), nextBox = field('Next date', next);
  const show = () => { dayBox.hidden = every.value !== 'month'; nextBox.hidden = every.value === 'month'; };
  every.addEventListener('change', show);
  show();
  sheet({
    title: 'Repeat',
    body: [form.top, field('How often', every), dayBox, nextBox, h('p.hint', 'Changes count from the next time. Transactions already added stay the same.')],
    save: async () => { await change('saveRepeat', { ...form.get(), id: r.id, every: every.value, day: Number(day.value), ...(every.value === 'month' ? {} : { next_date: dateOf(next) }) }); done(); },
    extra: (run) => button('remove', 'Stop repeating', () => run(async () => { await change('deleteRepeat', { id: r.id }); done(); })),
  });
}

async function inviteSheet() {
  const { invite: token, minutes } = await api('invite', {});
  const link = `${location.origin}/#invite=${token}`;
  const input = h('input', { type: 'text', readonly: true, value: link, onfocus: (e) => e.target.select() });
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); toast('Link copied'); } catch { input.focus(); input.select(); toast('Press and hold the link to copy it'); }
  };
  sheet({
    title: 'Share invite link', cancelLabel: 'Done',
    body: [h('p', 'Whoever opens this link can use your budget. They don’t need the code.'), field('Link', input, `Works for ${minutes} minutes. Only send it to someone you trust.`),
      h('div.buttons', navigator.share && button('primary', [icon('share'), 'Share'], () => navigator.share({ title: 'Budget', text: 'Join our budget:', url: link }).catch(() => {})),
        button(navigator.share ? 'small' : 'primary', [icon('copy'), 'Copy link'], copy))],
  });
}

async function codeSheet() {
  const shown = h('p.code'), link = location.origin;
  let { code } = await api('code');
  shown.textContent = code;
  const message = () => `Budget: open ${link} and enter the code ${code}`;
  sheet({
    title: 'Budget code', cancelLabel: 'Done',
    body: [h('p', 'Enter this code once on each phone, at ', h('b.address', link)), shown,
      h('div.buttons', navigator.share && button('primary', 'Share', () => navigator.share({ text: message() }).catch(() => {})),
        button(navigator.share ? 'small' : 'primary', 'Copy', async () => { try { await navigator.clipboard.writeText(message()); toast('Copied'); } catch { toast('Copying isn’t possible here'); } })),
      h('p.hint', 'Anyone with this code can open your budget. Only share it with each other.')],
    extra: () => button('remove', 'Lost a phone? Make a new code', () => confirmSheet('Make a new code?',
      'The old code and open invite links stop working, and all other devices are signed out.', 'Make new code', async () => {
        code = (await api('new-code', {})).code;
        shown.textContent = code;
      })),
  });
}

async function download() {
  toast('Getting all transactions…');
  try { await loadAll(); } catch (e) { return toast(e.message, 'over'); }
  const name = `budget-${today()}.csv`, file = new File([toCsv(store.state)], name, { type: 'text/csv' });
  // installed iPhone apps can't download, but they can share a file
  if (/iPhone|iPad/.test(navigator.userAgent) && navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).catch(() => {});
  const url = URL.createObjectURL(file);
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// ---------- Signing in

const showGate = (...content) => app.replaceChildren(h('div.gate-page', h('div.gate-brand', h('img', { src: '/icons/icon.svg', alt: '', width: 56, height: 56 }), h('p', 'Budget'), h('span', 'Know what’s left to spend, together.')), h('main.gate', content)));

function gate(title, text, fields, label, action) {
  const error = h('p.error', { role: 'alert' }), submit = h('button.primary', { type: 'submit' }, label);
  showGate(h('h1', title), text && h('p.sub', text),
    h('form', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      error.textContent = '';
      try { await action(); } catch (x) { error.textContent = x.message; }
      submit.disabled = false;
    } }, fields, error, submit));
}

const codeOf = (s) => s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);

function codeView() {
  const input = h('input.code-input', { type: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'ABCD-2345' });
  // adds the dash, but leaves things alone while you correct something in the middle
  input.addEventListener('input', () => {
    if (input.selectionStart < input.value.length) return;
    const code = codeOf(input.value);
    input.value = code.length > 4 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
  });
  gate('Open your budget', store.state ? 'You were signed out. Enter the code to continue.' : 'Enter your budget code. You only do this once on each device.',
    [field('Budget code', input), h('p.hint', 'Or ask the other person for an invite link. You find both under Settings on a device that’s already signed in.')], 'Continue', async () => {
      const code = codeOf(input.value);
      if (code.length < 8) throw new Error('The code has 8 letters and numbers.');
      whoView({ code }, await api('enter', { code }));
    });
  input.focus();
}

// Opened from an invite link: no code needed
async function inviteView() {
  showGate(h('p.loading-line', 'Opening your invite…'));
  try {
    whoView({ invite }, await api('enter', { invite }));
  } catch (e) {
    if (e.status !== 403) return gate('That didn’t work', e.message, [], 'Try again', inviteView);
    invite = '';
    gate('This link has expired', 'Ask for a new link, or use the budget code.', [], 'Enter the code', codeView);
  }
}

// `access` is the invite link or the code
function whoView(access, { people, canAdd }) {
  const join = async (who) => {
    await api('join', { ...access, ...who });
    invite = '';
    await signedIn();
  };
  const name = h('input', { type: 'text', autocomplete: 'given-name', maxlength: 30, autocapitalize: 'words' });
  const add = () => {
    gate(people.length ? 'What is your name?' : 'Welcome', 'So you can see who added what.', [field('Your name', name)], 'Start', async () => {
      if (!name.value.trim()) throw new Error('Enter your name.');
      await join({ name: name.value });
    });
    name.focus();
  };
  if (!people.length) return add();
  const error = h('p.error', { role: 'alert' });
  const pick = (p) => async () => { try { await join({ person: p.id }); } catch (e) { error.textContent = e.message; } };
  showGate(h('h1', 'Who are you?'),
    people.map((p) => button('secondary', p.name, pick(p))), canAdd && button('secondary', 'Someone new', add), error);
}

// ---------- Jump to a month or year

const firstYear = () => Number(oldestUsed().slice(0, 4));
function jump(dialog, month) {
  view.month = month;
  dialog.close();
  render();
  scrollTo(0, 0);
}

function monthSheet() {
  const last = addMonths(thisMonth(), 1), lastYear = Number(last.slice(0, 4));
  const used = new Set(usedMonths(store.state.totals));
  let year = Number(view.month.slice(0, 4));
  // a few years further back than your data, to be able to add older transactions
  const from = Math.min(firstYear(), year, lastYear - 5);
  const years = select(Array.from({ length: lastYear - from + 1 }, (_, i) => [lastYear - i, String(lastYear - i)]), year, { 'aria-label': 'Year', onchange: (e) => show(Number(e.target.value)) });
  const grid = h('div.month-grid');
  const arrow = (name, label, n) => h('button.round', { type: 'button', 'aria-label': label, onclick: () => show(year + n) }, icon(name));
  const [back, next] = [arrow('left', 'Year before', -1), arrow('right', 'Year after', 1)];
  function show(to) {
    year = to;
    years.value = year;
    back.disabled = year <= from;
    next.disabled = year >= lastYear;
    grid.replaceChildren(...Array.from({ length: 12 }, (_, i) => addMonths(`${year}-01`, i)).map((m) => h('button', {
      type: 'button', disabled: m > last, 'aria-current': m === view.month ? 'true' : undefined, class: m === thisMonth() ? 'now' : undefined,
      'aria-label': `${monthName(m)}${used.has(m) ? ', has transactions' : ''}`, onclick: () => jump(dialog, m),
    }, monthShort(m), used.has(m) && h('i'))));
  }
  const { dialog } = sheet({
    title: 'Go to month',
    body: [h('div.year-row', back, years, next), grid, h('div.month-foot', h('span.sub', h('i'), 'Has transactions'), view.month !== thisMonth() && button('small', 'This month', () => jump(dialog, thisMonth())))],
  });
  show(year);
}

function yearSheet() {
  const now = Number(thisMonth().slice(0, 4)), shown = Number(view.month.slice(0, 4)), from = Math.min(firstYear(), shown, now);
  const { dialog } = sheet({
    title: 'Go to year',
    body: h('div.month-grid', Array.from({ length: now - from + 1 }, (_, i) => now - i).map((y) => h('button', { type: 'button', 'aria-current': y === shown ? 'true' : undefined, class: y === now ? 'now' : undefined, onclick: () => jump(dialog, y === now ? thisMonth() : `${y}-12`) }, String(y)))),
  });
}

// ---------- The frame around it

function go(tab, topic = '') {
  if (tab !== 'list') view.search = '';
  history.pushState(null, '', `#${tab}${topic && `/${topic}`}`);
  route();
}
function route() {
  // keep the secret of an invite link out of the address bar and the history
  const found = location.hash.match(/^#invite=([0-9a-f]+)$/);
  if (found) {
    invite = found[1];
    history.replaceState(null, '', '/');
    if (store.signedOut) screen = '';
    // still signed in here? Then there is nothing to join
    else if (store.state) sync().then(() => { if (invite && !store.signedOut) { invite = ''; toast('This device already uses the budget'); } });
  }
  const [tab, topic] = location.hash.slice(1).split('/');
  if (tab === 'add') { // from a notification
    history.replaceState(null, '', '#home');
    if (store.state && !store.signedOut) lock.whenOpen().then(() => setTimeout(() => transactionSheet()));
  }
  view.tab = Object.hasOwn(VIEWS, tab) ? tab : 'home';
  view.topic = topic;
  render();
  scrollTo(0, 0);
  if (view.tab === 'help' && topic) document.getElementById(`help-${topic}`)?.scrollIntoView({ block: 'center' });
}

const VIEWS = { home: homeView, list: listView, budget: budgetView, charts: chartsView, worth: worthView, help: helpView };
let screen = '';
let invite = ''; // from an invite link that was opened
function render() {
  const next = store.signedOut ? 'login' : !store.state ? 'loading' : 'app';
  // don't redraw a form someone is typing in
  if (next !== 'app') {
    if (next === 'loading') {
      if (store.offline) showGate(h('h1', 'No connection'), h('p.sub', 'Connect to the internet to open your budget for the first time.'), button('primary', 'Try again', () => sync()));
      screen = next;
      return;
    }
    if (screen === next) return;
    screen = next;
    if (next === 'login') { document.querySelectorAll('dialog').forEach((d) => d.close()); if (invite) inviteView(); else codeView(); }
    return;
  }
  // nothing in the guide changes, so leave it as it is while someone reads
  const page = `app ${location.hash}`;
  if (view.tab === 'help' && screen === page) return;
  screen = page;
  const active = document.activeElement?.id === 'search' && document.activeElement.selectionStart, scroll = scrollY;
  const monthly = !['worth', 'help'].includes(view.tab), max = addMonths(thisMonth(), 1);
  // the year overview goes a year at a time, goals are always about now
  const yearly = view.tab === 'charts' && view.topic === 'year', fixed = view.tab === 'budget' && view.topic === 'goals';
  const year = Number(view.month.slice(0, 4)), thisYear = Number(thisMonth().slice(0, 4));
  const step = (n) => () => {
    view.month = yearly ? (year + n === thisYear ? thisMonth() : `${year + n}-12`) : addMonths(view.month, n);
    render();
  };
  const arrow = (name, label, n, disabled) => h('button.round', { type: 'button', 'aria-label': label, onclick: step(n), disabled }, icon(name));
  const tab = ([key, label]) => h(`button.tab-${key}`, {
    type: 'button', 'aria-current': (view.tab === 'list' ? 'home' : view.tab) === key ? 'page' : undefined, onclick: () => (key === 'add' ? transactionSheet() : key === 'gear' ? settingsSheet() : go(key)),
  }, icon(key === 'add' ? 'plus' : key), h('span', label));
  app.replaceChildren(h('div.shell',
    h('header.top', fixed ? h('h1', 'Savings goals') : yearly ? h('div.months', arrow('left', 'Previous year', -1), h('h1', { 'aria-live': 'polite', 'aria-label': String(year) }, h('button.pick', { type: 'button', 'aria-haspopup': 'dialog', 'aria-label': `${year}, choose another year`, onclick: yearSheet }, String(year), icon('down'))), arrow('right', 'Next year', 1, year >= thisYear)) : monthly ? h('div.months', arrow('left', 'Previous month', -1), h('h1', { 'aria-live': 'polite', 'aria-label': monthName(view.month) }, h('button.pick', { type: 'button', 'aria-haspopup': 'dialog', 'aria-label': `${monthName(view.month)}, choose another month`, onclick: monthSheet }, h('span.long', monthName(view.month)), h('span.short', `${monthShort(view.month)} ${view.month.slice(0, 4)}`), icon('down'))), arrow('right', 'Next month', 1, view.month >= max)) : h('h1', view.tab === 'help' ? 'Guide' : 'Net worth'),
      h('div.top-buttons', view.tab !== 'help' && h('button.round', { type: 'button', 'aria-label': 'Guide', onclick: () => go('help') }, icon('help')), h('button.round', { type: 'button', 'aria-label': 'Settings', onclick: settingsSheet }, icon('gear')))),
    (store.offline || store.waiting.some((w) => !w.error)) && store.offline ? h('p.offline', icon('wait'), store.waiting.length ? `No connection. ${store.waiting.length} waiting to be saved.` : 'No connection. You can still add transactions.') : '',
    store.update && h('p.update', h('span', 'There’s a new version of Budget.'), button('small', 'Update', update)),
    h(`main.${view.tab}`, VIEWS[view.tab](store.state)),
    h('nav.tabs', { 'aria-label': 'Main' }, h('p.brand', h('img', { src: '/icons/icon.svg', alt: '', width: 36, height: 36 }), 'Budget'), TABS.map(tab), h('div.tabs-end', tab(['help', 'Guide']), tab(['gear', 'Settings'])))));
  if (active !== false) { const s = document.getElementById('search'); s?.focus(); s?.setSelectionRange(active, active); }
  scrollTo(0, scroll);
}

// A new day may mean a new month: move along if you were looking at the current one
// `timed`: not because of something you did, so it may be skipped
function refresh(timed) {
  if (document.visibilityState !== 'visible') return;
  if (view.day !== today()) {
    if (view.month === monthOf(view.day)) view.month = thisMonth();
    view.day = today();
    if (store.state) render();
  }
  if (!store.signedOut && (timed !== true || isTime())) sync();
}

async function update(e) {
  e.currentTarget.disabled = true;
  const worker = await navigator.serviceWorker?.getRegistration();
  await Promise.race([worker?.update().catch(() => {}), new Promise((done) => { setTimeout(done, 3000); })]);
  location.reload();
}

lock.start({ key: 'budget.lock', name: 'Budget', forgot: async () => { await signOut(); forgetAi(); } });
store.onChange(render);
addEventListener('popstate', route);
addEventListener('hashchange', route);
addEventListener('online', refresh);
document.addEventListener('visibilitychange', refresh);
setInterval(() => refresh(true), 20000);
for (const e of ['pointerdown', 'keydown']) addEventListener(e, touched, { passive: true });
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').then(() => refreshPush()).catch(() => {});
  // a tapped notification opens the right screen, unless you're in the middle of something
  navigator.serviceWorker.addEventListener('message', (e) => { if (typeof e.data?.go === 'string' && !document.querySelector('dialog[open]')) { location.hash = e.data.go; refresh(); } });
}
route();
refresh();
