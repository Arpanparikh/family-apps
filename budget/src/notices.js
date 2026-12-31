// Decides what to notify about, and on which devices. Each device chooses what it wants.

import { NOTICES, addDays, addMonths, goalProgress, limitFor, money, monthOf, statusOf, tally, totals, upcoming } from '../public/calc.js';
import { createBudget } from './budget.js';
import { HttpError } from './http.js';
import { isPushAddress, newKeys, send } from './push.js';

const MORNING = 9, EVENING = 20;
const monthName = (month) => new Intl.DateTimeFormat('en-CA', { month: 'long', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));

function localTime(timezone, now) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit' })
    .formatToParts(now).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}
const isTimezone = (s) => { try { return typeof s === 'string' && s.length < 60 && !!localTime(s, new Date()); } catch { return false; } };
const cleanSettings = (v) => Object.fromEntries(Object.entries(NOTICES).map(([key, [, , usual]]) => [key, typeof v?.[key] === 'boolean' ? v[key] : usual]));

export function createNotices(db) {
  // devices that are still signed in
  const devices = async () => (await db.prepare(`SELECT p.*, s.person_id FROM push p JOIN sessions s ON s.token_hash = p.token_hash
    JOIN people x ON x.id = s.person_id WHERE x.active = 1`).all()).results.map((d) => ({ ...d, settings: cleanSettings(JSON.parse(d.settings)) }));

  async function deliver(list, message) {
    if (!list.length) return [];
    const house = await db.prepare('SELECT push_keys, address FROM household').first();
    const keys = JSON.parse(house.push_keys);
    return Promise.all(list.map(async (d) => {
      let status = 0;
      try { status = await send(d, message, keys, house.address); } catch (error) { console.error('Notification not sent', error); }
      if (status === 404 || status === 410) await db.prepare('DELETE FROM push WHERE endpoint = ?').bind(d.endpoint).run();
      else if (status >= 400) console.error('Notification refused', status);
      return status;
    }));
  }
  const tell = (list, kind, message) => deliver(list.filter((d) => d.settings[kind]), { tag: kind, url: '/#home', ...message });

  // Warns once when a category reaches 80%, and once when it goes over. `except` is the device
  // that made the change: it already sees the warning in the app.
  async function checkLimits(day, { list = null, except = '', silent = false } = {}) {
    const to = list || await devices();
    if (!to.length) return;
    const month = monthOf(day);
    await createBudget(db, null).ready();
    const [categories, limits, sums, alerts] = (await db.batch([
      db.prepare('SELECT id, name, fixed FROM categories WHERE archived = 0'),
      db.prepare('SELECT item, month, amount FROM limits'),
      db.prepare('SELECT * FROM totals WHERE month = ?').bind(month),
      db.prepare('SELECT item, level FROM alerts WHERE month = ?').bind(month),
    ])).map((r) => r.results);
    const spent = totals(sums, month).by, before = new Map(alerts.map((a) => [a.item, a.level]));
    for (const c of categories) {
      const limit = limitFor(limits, c.id, month), used = spent[c.id] || 0;
      const level = { near: 1, full: 1, over: 2 }[statusOf(used, limit, c.fixed)] || 0, old = before.get(c.id) || 0;
      if (level < old) await db.prepare('UPDATE alerts SET level = ? WHERE item = ? AND month = ?').bind(level, c.id, month).run();
      if (level <= old) continue;
      const mine = await db.prepare(`INSERT INTO alerts (item, month, level) VALUES (?1, ?2, ?3)
        ON CONFLICT (item, month) DO UPDATE SET level = ?3 WHERE level < ?3`).bind(c.id, month, level).run();
      if (!mine.meta.changes || silent) continue; // someone else was first
      await tell(to.filter((d) => d.token_hash !== except), level === 2 ? 'over' : 'near', {
        title: level === 2 ? `${c.name} is ${money(used - limit)} over its limit` : used === limit ? `${c.name} is used up` : `${c.name}: ${money(limit - used)} left`,
        body: `${money(used)} of ${money(limit)} spent in ${monthName(month)}`, tag: `limit-${c.id}`, url: '/#budget',
      });
    }
  }

  async function afterChange({ op, day, me, device, added }) {
    const list = await devices();
    if (!list.length) return;
    if (added) {
      const goal = added.goal && await db.prepare('SELECT * FROM goals WHERE id = ?').bind(added.goal).first();
      const category = added.category && await db.prepare('SELECT name FROM categories WHERE id = ?').bind(added.category).first();
      const what = { income: 'Income', transfer: goal ? goal.name : 'Transfer', expense: category ? category.name : 'Split receipt' }[added.kind];
      await tell(list.filter((d) => d.person_id !== me.id), 'other', { title: `${me.name} added ${money(added.amount)}`, body: what, tag: `added-${Date.now()}` });
      if (goal && added.amount > 0) {
        const { results } = await db.prepare("SELECT 'transfer' AS kind, goal_id, amount, date FROM transactions WHERE goal_id = ?").bind(goal.id).all();
        const { saved } = goalProgress(goal, tally(results), monthOf(day));
        if (saved >= goal.target && saved - added.amount < goal.target) {
          await tell(list.filter((d) => d.token_hash !== device), 'goals', { title: `Goal reached: ${goal.name}`, body: `You saved ${money(saved)}.`, tag: `goal-${goal.id}`, url: '/#budget/goals' });
        }
      }
    }
    // changing a limit isn't news, but it does change what to warn about next
    const spending = ['saveTransaction', 'saveSplit'].includes(op);
    await checkLimits(day, { list, except: device, silent: !spending });
  }

  async function morning(list, day) {
    const tomorrow = addDays(day, 1);
    const [repeats, transactions, categories] = (await db.batch([
      db.prepare("SELECT * FROM repeats WHERE kind = 'expense'"),
      db.prepare("SELECT * FROM transactions WHERE kind = 'expense' AND date = ?").bind(tomorrow),
      db.prepare('SELECT id, name FROM categories'),
    ])).map((r) => r.results);
    const bills = upcoming({ repeats, transactions }, tomorrow, tomorrow), names = new Map(categories.map((c) => [c.id, c.name]));
    if (bills.length) {
      const label = (b) => b.note || names.get(b.category_id);
      const sum = money(bills.reduce((n, b) => n + b.amount, 0));
      await tell(list, 'bills', bills.length === 1 ? { title: `Tomorrow: ${label(bills[0])}, ${sum}`, body: 'This bill is due tomorrow.' } : { title: `${bills.length} bills tomorrow, ${sum}`, body: bills.map(label).join(', ') });
    }
    if (day.endsWith('-01')) {
      const month = addMonths(monthOf(day), -1);
      const { results } = await db.prepare('SELECT * FROM totals WHERE month = ?').bind(month).all();
      const t = totals(results, month), saved = t.income - t.expense;
      await tell(list, 'monthly', {
        title: t.n ? `${monthName(month)}: ${money(t.expense)} spent${saved > 0 ? `, ${money(saved)} saved` : ''}` : 'A new month has started',
        body: 'Update your balances to see your net worth.', url: '/#worth',
      });
    }
  }

  async function evening(list, day) {
    const { results } = await db.prepare('SELECT DISTINCT person_id FROM transactions WHERE date = ?').bind(day).all();
    const busy = new Set(results.map((r) => r.person_id));
    await tell(list.filter((d) => !busy.has(d.person_id)), 'daily', { title: 'Did you spend anything today?', body: 'Add it now, while you still remember.', url: '/#add' });
  }

  const find = (device) => db.prepare('SELECT * FROM push WHERE token_hash = ?').bind(device).first();

  return {
    checkLimits,
    afterChange,

    async hourly(now) {
      const list = (await devices()).map((d) => ({ ...d, local: localTime(d.timezone, now) }));
      if (!list.length) return;
      // also when nobody opens the app, repeats are added and can cause a warning
      const day = list.map((d) => d.local.day).sort()[0];
      if (await createBudget(db, null).runRepeats(day)) await checkLimits(day, { list });
      for (const [part, hour, action] of [['morning', MORNING, morning], ['evening', EVENING, evening]]) {
        const groups = new Map();
        for (const d of list) {
          if (d.local.hour < hour || d[part] >= d.local.day) continue;
          const first = await db.prepare(`UPDATE push SET ${part} = ?1 WHERE token_hash = ?2 AND ${part} < ?1`).bind(d.local.day, d.token_hash).run();
          if (first.meta.changes) groups.set(d.local.day, [...(groups.get(d.local.day) || []), d]);
        }
        for (const [date, group] of groups) await action(group, date);
      }
    },

    async status(device) {
      let { push_keys: keys } = await db.prepare('SELECT push_keys FROM household').first();
      if (!keys) {
        await db.prepare("UPDATE household SET push_keys = ? WHERE push_keys = ''").bind(JSON.stringify(await newKeys())).run();
        ({ push_keys: keys } = await db.prepare('SELECT push_keys FROM household').first());
      }
      const row = await find(device);
      return { publicKey: JSON.parse(keys).publicKey, endpoint: row?.endpoint || null, settings: cleanSettings(row && JSON.parse(row.settings)) };
    },

    async turnOn(device, { endpoint, p256dh, auth, settings, timezone }, address) {
      const isKey = (s, length) => typeof s === 'string' && /^[\w-]+$/.test(s) && s.length === length;
      if (!isPushAddress(endpoint) || !isKey(p256dh, 87) || !isKey(auth, 22)) throw new HttpError(400, "This browser's notifications aren't supported.");
      const zone = isTimezone(timezone) ? timezone : 'America/Toronto', local = localTime(zone, new Date());
      const yesterday = addDays(local.day, -1);
      await db.batch([
        db.prepare('DELETE FROM push WHERE token_hash = ? OR endpoint = ?').bind(device, endpoint),
        db.prepare('INSERT INTO push (token_hash, endpoint, p256dh, auth, settings, timezone, morning, evening) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(device, endpoint, p256dh, auth, JSON.stringify(cleanSettings(settings)), zone, local.hour >= MORNING ? local.day : yesterday, local.hour >= EVENING ? local.day : yesterday),
        db.prepare('UPDATE household SET address = ?').bind(address),
      ]);
      await checkLimits(local.day, { silent: true }); // what's already over isn't news
    },

    async change(device, { settings }) {
      const done = await db.prepare('UPDATE push SET settings = ? WHERE token_hash = ?').bind(JSON.stringify(cleanSettings(settings)), device).run();
      if (!done.meta.changes) throw new HttpError(404, 'Notifications are off on this device. Turn them on again.');
    },

    turnOff: (device) => db.prepare('DELETE FROM push WHERE token_hash = ?').bind(device).run(),

    async test(device) {
      const row = await find(device);
      const [status] = row ? await deliver([row], { title: 'Notifications work', body: 'This is how Budget lets you know.', tag: 'test', url: '/#home' }) : [404];
      if (status === 404 || status === 410) throw new HttpError(404, 'Notifications are off on this device. Turn them on again.');
      if (!(status >= 200 && status < 300)) throw new HttpError(502, "The notification couldn't be sent. Try again later.");
    },
  };
}
