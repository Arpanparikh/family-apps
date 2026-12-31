// Reads and changes the budget. Every change is checked here, and can safely be sent twice.

import { ACCOUNT_TYPES, CURRENCIES, EVERY, INCOME, MAX_AMOUNT, addMonths, dateIn, dueRepeats, isDate, isMonth, limitChanges, monthOf, stepRepeat } from '../public/calc.js';
import { HttpError } from './http.js';

const bad = (message) => { throw new HttpError(400, message); };
const isId = (v) => typeof v === 'string' && /^[\w:-]{1,80}$/.test(v);
const id = (v) => (isId(v) ? v : bad('Something is missing. Reload the app and try again.'));
const text = (v, max, what) => {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if (s.length > max) bad(`${what} is too long (up to ${max} letters).`);
  return s;
};
const name = (v) => text(v, 40, 'That name') || bad('Enter a name.');
const amount = (v, { min = -MAX_AMOUNT } = {}) => (Number.isSafeInteger(v) && v >= min && v <= MAX_AMOUNT ? v : bad("That amount isn't right."));
const date = (v) => (isDate(v) ? v : bad("That date isn't right."));
const list = (v, max) => (Array.isArray(v) && v.length <= max ? v : bad('Too much at once.'));

// The phone says what day it is there. Anything more than a day off isn't believed.
export function localDay(value) {
  const now = Date.now(), day = (offset) => new Date(now + offset * 86400000).toISOString().slice(0, 10);
  return [day(-1), day(0), day(1)].includes(value) ? value : day(0);
}

export function createBudget(db, me) {
  const bump = db.prepare('UPDATE household SET version = version + 1'), NEXT = '(SELECT version + 1 FROM household)';
  const touch = (part) => db.prepare(`UPDATE parts SET ver = ${NEXT} WHERE name = ?`).bind(part);
  // Change something other than transactions. `part` is what phones have to get again.
  const change = (part, ...statements) => db.batch([...statements, touch(part), bump]);

  // Adds the transactions that match to the sums, or takes them off
  const count = (sign, where, args) => db.prepare(`INSERT INTO totals (month, kind, item, amount, n, ver)
    SELECT substr(date, 1, 7), kind, COALESCE(category_id, goal_id, ''), ${sign} SUM(amount), ${sign} COUNT(*), ${NEXT} FROM transactions WHERE ${where} GROUP BY 1, 2, 3
    ON CONFLICT (month, kind, item) DO UPDATE SET amount = amount + excluded.amount, n = n + excluded.n, ver = excluded.ver`).bind(...args);
  // The same for the notes. The parts of a split receipt share a note but not its amount, so those don't count.
  // With MAX(date), the other columns are those of the last one.
  const NOTES = `SELECT lower(note), kind, COALESCE(category_id, goal_id, ''), note, amount, MAX(date)`;
  const countNotes = (sign, where, args) => db.prepare(`INSERT INTO notes (key, kind, item, note, amount, last, n, ver)
    ${NOTES}, ${sign} COUNT(*), ${NEXT} FROM transactions WHERE ${where} AND note <> '' AND split_id = '' GROUP BY 1, 2, 3
    ON CONFLICT (key, kind, item) DO UPDATE SET n = n + excluded.n, ver = excluded.ver${sign === '+' ? `,
      note = CASE WHEN excluded.last >= last THEN excluded.note ELSE note END, amount = CASE WHEN excluded.last >= last THEN excluded.amount ELSE amount END, last = max(last, excluded.last)` : ''}`).bind(...args);
  const remove = (where, ...args) => [
    db.prepare(`INSERT INTO removed (id, ver) SELECT id, ${NEXT} FROM transactions WHERE ${where} ON CONFLICT (id) DO UPDATE SET ver = excluded.ver`).bind(...args),
    db.prepare(`DELETE FROM transactions WHERE ${where}`).bind(...args),
  ];
  // Every change to transactions goes through here. `where` has to match all that are touched, before and after.
  // It's one batch, so the sums always fit the transactions.
  async function changeTransactions([where, ...args], statements, part) {
    await ready();
    await db.batch([count('-', where, args), countNotes('-', where, args), ...statements, db.prepare(`UPDATE transactions SET ver = ${NEXT} WHERE ${where}`).bind(...args), count('+', where, args), countNotes('+', where, args), ...(part ? [touch(part)] : []), bump]);
  }
  const IDS = 'id IN (SELECT value FROM json_each(?1))';

  // Fills the sums and the notes once, from all transactions
  let filled = false;
  async function ready() {
    if (filled) return;
    const done = (await db.prepare("SELECT name FROM parts WHERE name IN ('totals', 'notes')").all()).results.map((p) => p.name);
    if (!done.includes('notes')) {
      await db.batch([
        db.prepare('DELETE FROM notes'),
        db.prepare(`INSERT INTO notes (key, kind, item, note, amount, last, n, ver) ${NOTES}, COUNT(*), 0 FROM transactions WHERE note <> '' AND split_id = '' GROUP BY 1, 2, 3`),
        db.prepare("INSERT OR IGNORE INTO parts (name, ver) VALUES ('notes', 0)"),
      ]);
    }
    if (!done.includes('totals')) await db.batch([
      db.prepare('DELETE FROM totals'),
      db.prepare(`INSERT INTO totals (month, kind, item, amount, n, ver) SELECT substr(date, 1, 7), kind, COALESCE(category_id, goal_id, ''), SUM(amount), COUNT(*), 0 FROM transactions GROUP BY 1, 2, 3`),
      db.prepare("INSERT OR IGNORE INTO parts (name, ver) VALUES ('totals', 0)"),
    ]);
    filled = true;
  }

  const COLUMNS = 'id, kind, amount, calc, category_id, goal_id, split_id, date, note, person_id, created_at';
  const PARTS = {
    budget: {
      people: 'SELECT id, name, active FROM people ORDER BY rowid',
      categories: 'SELECT id, name, fixed, archived, icon FROM categories ORDER BY sort, name',
      limits: 'SELECT item, month, amount FROM limits',
      repeats: 'SELECT id, kind, amount, category_id, goal_id, note, day, next_month, every, next_date FROM repeats ORDER BY day',
      goals: 'SELECT id, name, icon, target, start, due FROM goals ORDER BY due IS NULL, due, sort',
    },
    worth: {
      accounts: 'SELECT id, name, type, currency FROM accounts ORDER BY sort, name',
      balances: 'SELECT account_id, date, amount FROM balances',
      rates: 'SELECT currency, date, per_cad FROM rates',
    },
  };
  async function readParts(names) {
    const wanted = names.flatMap((n) => Object.entries(PARTS[n]));
    if (!wanted.length) return {};
    const all = await db.batch(wanted.map(([, sql]) => db.prepare(sql)));
    return Object.fromEntries(wanted.map(([key], i) => [key, all[i].results]));
  }
  const repeatOf = (v) => (v === true ? 'month' : Object.hasOwn(EVERY, v) ? v : bad('Choose how often it repeats.'));

  async function money(v, { repeat = false } = {}) {
    const kind = ['expense', 'income', 'transfer'].includes(v.kind) ? v.kind : bad('Choose what kind of transaction this is.');
    const goal = kind === 'transfer' && v.goal_id ? id(v.goal_id) : null;
    // less than zero: a refund, or money taken out of a goal
    const cents = amount(v.amount, (kind === 'expense' || goal) && !repeat ? {} : { min: 1 });
    if (!cents) bad('Enter an amount.');
    let category = null;
    if (kind === 'expense') {
      category = id(v.category_id);
      if (!await db.prepare('SELECT 1 FROM categories WHERE id = ?').bind(category).first()) bad('That category no longer exists. Choose another one.');
    }
    if (goal && !await db.prepare('SELECT 1 FROM goals WHERE id = ?').bind(goal).first()) bad('That savings goal no longer exists.');
    return { kind, cents, category, goal, note: text(v.note, 200, 'The note') };
  }

  return {
    ready,

    // Adds the repeats that are due. Returns true if there were any.
    async runRepeats(day) {
      const { results } = await db.prepare('SELECT * FROM repeats WHERE next_month <= ?').bind(monthOf(day)).all();
      const { add, next } = dueRepeats(results, day);
      if (!next.length) return false;
      // one command each, however many there are. The fixed ids stop two phones from adding the same one twice.
      await changeTransactions([IDS, JSON.stringify(add.map((a) => a.id))], [
        db.prepare(`INSERT OR IGNORE INTO transactions (id, kind, amount, category_id, goal_id, date, note, person_id, created_at)
          SELECT j.value ->> 'id', r.kind, r.amount, r.category_id, r.goal_id, j.value ->> 'date', r.note, r.person_id, ?2
          FROM json_each(?1) j JOIN repeats r ON r.id = j.value ->> 'repeat'
          WHERE CASE WHEN r.every = 'month' THEN substr(j.value ->> 'date', 1, 7) >= r.next_month ELSE j.value ->> 'date' >= r.next_date END`).bind(JSON.stringify(add), Date.now()),
        db.prepare(`UPDATE repeats SET next_month = max(next_month, (SELECT j.value ->> 'month' FROM json_each(?1) j WHERE j.value ->> 'id' = repeats.id)),
            next_date = max(next_date, (SELECT j.value ->> 'date' FROM json_each(?1) j WHERE j.value ->> 'id' = repeats.id))
          WHERE id IN (SELECT j.value ->> 'id' FROM json_each(?1) j)`).bind(JSON.stringify(next)),
      ], 'budget');
      return true;
    },

    // What a phone that has version `since` doesn't have yet. Without a version it gets a start:
    // everything except transactions from before last month.
    async news(since, day) {
      await ready();
      const [household, parts] = (await db.batch([db.prepare('SELECT version FROM household'), db.prepare('SELECT name, ver FROM parts')])).map((r) => r.results);
      const { version } = household[0], fresh = !Number.isInteger(since) || since > version, from = addMonths(monthOf(day), -1);
      const [transactions, removed, totals, notes, first] = (await db.batch([
        fresh ? db.prepare(`SELECT ${COLUMNS} FROM transactions WHERE date >= ?`).bind(`${from}-01`) : db.prepare(`SELECT ${COLUMNS} FROM transactions WHERE ver > ?`).bind(since),
        db.prepare('SELECT id FROM removed WHERE ver > ?').bind(fresh ? Number.MAX_SAFE_INTEGER : since),
        db.prepare('SELECT month, kind, item, amount, n FROM totals WHERE ver > ?').bind(fresh ? -1 : since),
        fresh ? db.prepare('SELECT key, kind, item, note, amount, last, n FROM notes INDEXED BY notes_last WHERE n > 0 ORDER BY last DESC LIMIT 1000')
          : db.prepare('SELECT key, kind, item, note, amount, last, n FROM notes WHERE ver > ?').bind(since),
        // without naming the index, the database reads and sorts everything for this
        db.prepare("SELECT date FROM transactions INDEXED BY transactions_date WHERE kind = 'expense' ORDER BY date LIMIT 1"),
      ])).map((r) => r.results);
      return {
        version, me: me.id, ...(fresh ? { from } : { since, removed: removed.map((r) => r.id) }), transactions, totals, notes, first: first[0]?.date || '',
        ...await readParts(Object.keys(PARTS).filter((n) => fresh || parts.find((p) => p.name === n).ver > since)),
      };
    },

    // Older transactions, when someone looks at them: some months, or everything for one goal
    async older({ from, to, goal }) {
      const { results } = goal ? await db.prepare(`SELECT ${COLUMNS} FROM transactions WHERE goal_id = ?`).bind(id(goal)).all()
        : isMonth(from) && isMonth(to) ? await db.prepare(`SELECT ${COLUMNS} FROM transactions WHERE date >= ? AND date <= ?`).bind(`${from}-01`, `${to}-31`).all() : bad("That month isn't right.");
      return { transactions: results };
    },

    // Everything at once, for apps from before version 1.1 that are still open
    async state() {
      const [household, transactions] = (await db.batch([db.prepare('SELECT version FROM household'), db.prepare(`SELECT ${COLUMNS} FROM transactions ORDER BY date DESC, created_at DESC`)])).map((r) => r.results);
      return { version: household[0].version, me: me.id, transactions, ...await readParts(Object.keys(PARTS)) };
    },

    ops: {
      async saveTransaction(v) {
        const m = await money(v), calc = text(v.calc, 200, 'The sum'), day = date(v.date);
        const known = await db.prepare('SELECT 1 FROM transactions WHERE id = ?').bind(id(v.id)).first();
        const statements = [db.prepare(`INSERT INTO transactions (id, kind, amount, calc, category_id, date, note, person_id, created_at, goal_id)
          VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
          ON CONFLICT (id) DO UPDATE SET kind = ?2, amount = ?3, calc = ?4, category_id = ?5, date = ?6, note = ?7, goal_id = ?10`)
          .bind(v.id, m.kind, m.cents, calc, m.category, day, m.note, me.id, Date.now(), m.goal)];
        if (v.repeat) {
          if (m.cents < 0) bad("An amount below zero can't repeat.");
          const every = repeatOf(v.repeat), next = stepRepeat({ every, day: Number(day.slice(8)), next_month: monthOf(day), next_date: every === 'month' ? '' : day });
          statements.push(db.prepare(`INSERT OR IGNORE INTO repeats (id, kind, amount, category_id, goal_id, note, day, next_month, every, next_date, person_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(v.id, m.kind, m.cents, m.category, m.goal, m.note, next.day, next.next_month, every, next.next_date, me.id));
        }
        await changeTransactions(['id = ?1', v.id], statements, v.repeat ? 'budget' : '');
        return { added: known ? null : { kind: m.kind, amount: m.cents, category: m.category, goal: m.goal } };
      },
      // One receipt, divided over categories. With a single part left it's an ordinary expense again.
      async saveSplit(v) {
        const split = id(v.id), day = date(v.date), note = text(v.note, 200, 'The note');
        const { results } = await db.prepare('SELECT id FROM categories').all();
        const known = new Set(results.map((c) => c.id));
        const parts = list(v.parts, 20).map((p) => ({
          id: id(p.id), amount: amount(p.amount) || bad('Enter an amount for every part.'), calc: text(p.calc, 200, 'The sum'),
          category: known.has(p.category_id) ? p.category_id : bad('Choose a category for every part.'),
        }));
        if (!parts.length || new Set(parts.map((p) => p.id)).size < parts.length) bad('Divide the amount over categories.');
        const ids = JSON.stringify(parts.map((p) => p.id));
        const before = await db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE split_id = ?1 OR id IN (SELECT value FROM json_each(?2))').bind(split, ids).first();
        await changeTransactions([`(split_id = ?1 OR id IN (SELECT value FROM json_each(?2)))`, split, ids], [
          ...remove('split_id = ?1 AND id NOT IN (SELECT value FROM json_each(?2))', split, ids),
          // newest first, so counting down keeps the parts in order
          db.prepare(`INSERT INTO transactions (id, kind, amount, calc, category_id, date, note, person_id, created_at, split_id)
            SELECT value ->> 'id', 'expense', value ->> 'amount', value ->> 'calc', value ->> 'category', ?2, ?3, ?4, ?5 - key, ?6 FROM json_each(?1) WHERE true
            ON CONFLICT (id) DO UPDATE SET kind = 'expense', amount = excluded.amount, calc = excluded.calc, category_id = excluded.category_id,
              date = excluded.date, note = excluded.note, split_id = excluded.split_id, goal_id = NULL, created_at = excluded.created_at`)
            .bind(JSON.stringify(parts), day, note, me.id, Date.now(), parts.length > 1 ? split : ''),
        ]);
        return { added: before.n ? null : { kind: 'expense', amount: parts.reduce((n, p) => n + p.amount, 0), category: parts.length > 1 ? null : parts[0].category } };
      },
      deleteSplit: (v) => changeTransactions(['split_id = ?1', id(v.id)], remove('split_id = ?1', v.id)),

      async saveGoal(v) {
        const due = v.due ? (isMonth(v.due) ? v.due : bad("That month isn't right.")) : null;
        const icon = typeof v.icon === 'string' && /^[a-z]{1,20}$/.test(v.icon) ? v.icon : 'savings';
        await change('budget', db.prepare(`INSERT INTO goals (id, name, icon, target, start, due, sort) VALUES (?1, ?2, ?3, ?4, ?5, ?6, (SELECT COALESCE(MAX(sort), 0) + 1 FROM goals))
          ON CONFLICT (id) DO UPDATE SET name = ?2, icon = ?3, target = ?4, start = ?5, due = ?6`).bind(id(v.id), name(v.name), icon, amount(v.target, { min: 1 }), amount(v.start, { min: 0 }), due));
      },
      // The transfers stay, they just no longer belong to a goal
      async deleteGoal(v) {
        const goal = id(v.id);
        await ready();
        await change('budget',
          db.prepare('DELETE FROM repeats WHERE goal_id = ?').bind(goal),
          db.prepare(`UPDATE transactions SET goal_id = NULL, ver = ${NEXT} WHERE goal_id = ?`).bind(goal),
          // their sums become those of ordinary transfers
          db.prepare(`INSERT INTO totals (month, kind, item, amount, n, ver) SELECT month, kind, '', amount, n, ${NEXT} FROM totals WHERE item = ? AND kind = 'transfer'
            ON CONFLICT (month, kind, item) DO UPDATE SET amount = amount + excluded.amount, n = n + excluded.n, ver = excluded.ver`).bind(goal),
          db.prepare(`UPDATE totals SET amount = 0, n = 0, ver = ${NEXT} WHERE item = ? AND kind = 'transfer'`).bind(goal),
          db.prepare(`INSERT INTO notes (key, kind, item, note, amount, last, n, ver) SELECT key, kind, '', note, amount, last, n, ${NEXT} FROM notes WHERE item = ? AND kind = 'transfer'
            ON CONFLICT (key, kind, item) DO UPDATE SET n = n + excluded.n, ver = excluded.ver`).bind(goal),
          db.prepare(`UPDATE notes SET n = 0, ver = ${NEXT} WHERE item = ? AND kind = 'transfer'`).bind(goal),
          db.prepare('DELETE FROM goals WHERE id = ?').bind(goal),
        );
      },
      deleteTransaction: (v) => changeTransactions(['id = ?1', id(v.id)], remove('id = ?1', v.id)),

      // Undo of deleting: puts them back with who added them and when
      async restore(v) {
        const [people, categories, goals] = (await db.batch(['people', 'categories', 'goals'].map((t) => db.prepare(`SELECT id FROM ${t}`)))).map((r) => new Set(r.results.map((x) => x.id)));
        const rows = list(v.transactions, 20).map((t) => {
          const kind = ['expense', 'income', 'transfer'].includes(t.kind) ? t.kind : bad('Choose what kind of transaction this is.');
          if (kind === 'expense' && !categories.has(t.category_id)) bad('That category no longer exists. Choose another one.');
          return {
            id: id(t.id), kind, amount: amount(t.amount) || bad('Enter an amount.'), calc: text(t.calc, 200, 'The sum'), date: date(t.date), note: text(t.note, 200, 'The note'),
            category: kind === 'expense' ? t.category_id : null, goal: kind === 'transfer' && goals.has(t.goal_id) ? t.goal_id : null,
            split: t.split_id ? id(t.split_id) : '', person: people.has(t.person_id) ? t.person_id : me.id, at: Number.isSafeInteger(t.created_at) ? t.created_at : Date.now(),
          };
        });
        await changeTransactions([IDS, JSON.stringify(rows.map((r) => r.id))], [db.prepare(`INSERT OR IGNORE INTO transactions (id, kind, amount, calc, category_id, goal_id, split_id, date, note, person_id, created_at)
          SELECT value ->> 'id', value ->> 'kind', value ->> 'amount', value ->> 'calc', value ->> 'category', value ->> 'goal', value ->> 'split', value ->> 'date', value ->> 'note', value ->> 'person', value ->> 'at'
          FROM json_each(?)`).bind(JSON.stringify(rows))]);
      },

      async saveRepeat(v, today) {
        const m = await money(v, { repeat: true }), every = v.every ? repeatOf(v.every) : '';
        const old = await db.prepare('SELECT every, day, next_month, next_date FROM repeats WHERE id = ?').bind(id(v.id)).first();
        if (!old) bad('This repeat was stopped on another device.');
        let { day, next_month: month, next_date: next } = old;
        if ((every || old.every) === 'month') {
          day = Number.isInteger(v.day) && v.day >= 1 && v.day <= 31 ? v.day : bad('Choose a day from 1 to 31.');
          // changed from another rhythm: don't add something for a day that has passed
          if (old.every !== 'month' && dateIn(month, day) <= today) month = addMonths(monthOf(today), dateIn(monthOf(today), day) > today ? 0 : 1);
          next = '';
        } else if (v.next_date && v.next_date !== old.next_date) {
          next = date(v.next_date) > today ? v.next_date : bad('Choose a next date after today.');
          month = monthOf(next);
          day = Number(next.slice(8));
        }
        if (every && every !== 'month' && !next) bad('Choose the next date.');
        await change('budget', db.prepare('UPDATE repeats SET kind = ?, amount = ?, category_id = ?, goal_id = ?, note = ?, day = ?, every = ?, next_month = ?, next_date = ? WHERE id = ?')
          .bind(m.kind, m.cents, m.category, m.goal, m.note, day, every || old.every, month, next, v.id));
      },
      deleteRepeat: (v) => change('budget', db.prepare('DELETE FROM repeats WHERE id = ?').bind(id(v.id))),

      async saveLimits(v, day) {
        const month = isMonth(v.month) ? v.month : bad("That month isn't right.");
        const entries = list(Object.entries(v.limits || {}), 200).map(([item, cents]) => [id(item), amount(cents, { min: 0 })]);
        const [limits, categories] = (await db.batch([db.prepare('SELECT item, month, amount FROM limits'), db.prepare('SELECT id FROM categories')])).map((r) => r.results);
        const known = new Set([INCOME, ...categories.map((c) => c.id)]);
        const rows = limitChanges(limits, month, Object.fromEntries(entries.filter(([item]) => known.has(item))), monthOf(day));
        if (rows.length) {
          await change('budget', db.prepare(`INSERT OR REPLACE INTO limits (item, month, amount)
            SELECT value ->> 'item', value ->> 'month', value ->> 'amount' FROM json_each(?)`).bind(JSON.stringify(rows)));
        }
      },

      async saveCategory(v) {
        const clean = name(v.name), fixed = v.fixed ? 1 : 0, key = id(v.id);
        const icon = typeof v.icon === 'string' && /^[a-z]{1,20}$/.test(v.icon) ? v.icon : 'other';
        const { results } = await db.prepare('SELECT id, name, archived FROM categories').all();
        const same = results.find((c) => c.id !== key && c.name.toLowerCase() === clean.toLowerCase());
        if (same && !same.archived) bad(`There already is a category called ${same.name}.`);
        const exists = results.some((c) => c.id === key);
        if (same && !exists) { // adding a removed category again brings it back
          await change('budget', db.prepare('UPDATE categories SET archived = 0, name = ?, fixed = ?, icon = ? WHERE id = ?').bind(clean, fixed, icon, same.id));
          return { id: same.id };
        }
        if (!exists && results.length >= 200) bad('There are too many categories.');
        await change('budget', db.prepare(`INSERT INTO categories (id, name, fixed, icon, sort) VALUES (?1, ?2, ?3, ?4, (SELECT COALESCE(MAX(sort), 0) + 1 FROM categories))
          ON CONFLICT (id) DO UPDATE SET name = ?2, fixed = ?3, icon = ?4`).bind(key, clean, fixed, icon));
        return { id: key };
      },
      // A category that was used keeps its history; it just isn't offered any more
      async deleteCategory(v, day) {
        const key = id(v.id);
        if (await db.prepare('SELECT 1 FROM repeats WHERE category_id = ?').bind(key).first()) bad('A monthly repeat uses this category. Stop that first, in Settings.');
        if (await db.prepare('SELECT 1 FROM transactions WHERE category_id = ? LIMIT 1').bind(key).first()) {
          await change('budget', 
            db.prepare('UPDATE categories SET archived = 1 WHERE id = ?').bind(key),
            db.prepare('DELETE FROM limits WHERE item = ? AND month >= ?').bind(key, monthOf(day)),
            db.prepare('INSERT INTO limits (item, month, amount) VALUES (?, ?, 0)').bind(key, monthOf(day)),
          );
        } else {
          await change('budget', db.prepare('DELETE FROM limits WHERE item = ?').bind(key), db.prepare('DELETE FROM categories WHERE id = ?').bind(key));
        }
      },

      async saveAccount(v) {
        const type = Object.hasOwn(ACCOUNT_TYPES, v.type) ? v.type : bad('Choose a type.');
        const currency = CURRENCIES.includes(v.currency) ? v.currency : bad('Choose a currency.');
        await change('worth', db.prepare(`INSERT INTO accounts (id, name, type, currency, sort) VALUES (?1, ?2, ?3, ?4, (SELECT COALESCE(MAX(sort), 0) + 1 FROM accounts))
          ON CONFLICT (id) DO UPDATE SET name = ?2, type = ?3, currency = ?4`).bind(id(v.id), name(v.name), type, currency), ...this.balanceRows(v));
      },
      saveBalances(v) { return change('worth', ...this.balanceRows(v)); },
      balanceRows(v) {
        const statements = [];
        const balances = list(v.balances || [], 200).map((b) => ({ account: id(b.account_id), amount: amount(b.amount), date: date(v.date) }));
        const rates = list(v.rates || [], 10).map((r) => ({
          currency: CURRENCIES.includes(r.currency) && r.currency !== 'CAD' ? r.currency : bad('Choose a currency.'),
          rate: Number.isFinite(r.per_cad) && r.per_cad > 0.0001 && r.per_cad < 1e6 ? r.per_cad : bad("That exchange rate isn't right."), date: date(v.date),
        }));
        if (balances.length) {
          statements.push(db.prepare(`INSERT OR REPLACE INTO balances (account_id, date, amount)
            SELECT a.id, j.value ->> 'date', j.value ->> 'amount' FROM json_each(?) j JOIN accounts a ON a.id = j.value ->> 'account'`).bind(JSON.stringify(balances)));
        }
        if (rates.length) {
          statements.push(db.prepare(`INSERT OR REPLACE INTO rates (currency, date, per_cad)
            SELECT value ->> 'currency', value ->> 'date', value ->> 'rate' FROM json_each(?)`).bind(JSON.stringify(rates)));
        }
        return statements;
      },
      deleteBalance: (v) => change('worth', db.prepare('DELETE FROM balances WHERE account_id = ? AND date = ?').bind(id(v.account_id), date(v.date))),
      deleteAccount: (v) => change('worth', db.prepare('DELETE FROM balances WHERE account_id = ?').bind(id(v.id)), db.prepare('DELETE FROM accounts WHERE id = ?').bind(v.id)),
    },
  };
}

export const OPS = ['saveTransaction', 'deleteTransaction', 'saveSplit', 'deleteSplit', 'restore', 'saveGoal', 'deleteGoal', 'saveRepeat', 'deleteRepeat', 'saveLimits', 'saveCategory', 'deleteCategory',
  'saveAccount', 'saveBalances', 'deleteBalance', 'deleteAccount'];
