// Decides what to notify about, and on which devices. Each device chooses what it wants.

import { HttpError, NOTICES, runningLow } from '../public/rules.js';
import { IDLE_MS } from './auth.js';
import { isPushAddress, newKeys, send } from './push.js';
import { readSummary } from './store.js';

const QUIET = 75000;            // wait until someone has stopped adding for this long
const LONGEST = 10 * 60000;     // but not longer than this
const USUAL_HOUR = 9;

function localTime(timezone, now) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit' })
    .formatToParts(now).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}
const isTimezone = (s) => { try { return typeof s === 'string' && s.length < 60 && !!localTime(s, new Date()); } catch { return false; } };
const cleanSettings = (v) => Object.fromEntries(Object.entries(NOTICES).map(([key, [, , usual]]) => [key, typeof v?.[key] === 'boolean' ? v[key] : usual]));
const cleanHour = (v) => (Number.isInteger(v) && v >= 0 && v <= 23 ? v : USUAL_HOUR);

const things = (n) => `${n} item${n === 1 ? '' : 's'}`;
function names(list, max = 6) {
  const all = list.map((i) => i.name);
  return all.length > max + 1 ? `${all.slice(0, max).join(', ')} and ${all.length - max} more` : all.join(', ');
}
function money(n, currency) {
  try { return currency ? n.toLocaleString('en', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }) : n.toFixed(2); } catch { return n.toFixed(2); }
}

export function createNotices(d1) {
  const rows = async (sql, ...args) => (await d1.prepare(sql).bind(...args).all()).results;
  const byId = async (table, ids) => (ids.length ? await rows(`SELECT data FROM ${table} WHERE id IN (SELECT value FROM json_each(?))`, JSON.stringify(ids)) : [])
    .map((r) => JSON.parse(r.data));

  // devices that are still joined
  const devices = async () => (await rows('SELECT p.*, d.name FROM push p JOIN devices d ON d.id = p.device_id WHERE d.last_seen > ?', Date.now() - IDLE_MS))
    .map((d) => ({ ...d, settings: cleanSettings(JSON.parse(d.settings)) }));

  async function deliver(list, message) {
    if (!list.length) return [];
    const family = await d1.prepare('SELECT push_keys, address FROM family WHERE id = 1').first();
    const keys = JSON.parse(family.push_keys);
    return Promise.all(list.map(async (d) => {
      let status = 0;
      try { status = await send(d, message, keys, family.address); } catch (err) { console.error('Notification not sent', err); }
      if (status === 404 || status === 410) await d1.prepare('DELETE FROM push WHERE endpoint = ?').bind(d.endpoint).run();
      else if (status >= 400) console.error('Notification refused', status);
      return status;
    }));
  }

  // someone's own other devices don't need to hear it
  const others = (list, kind, { id, name }) => list.filter((d) => d.settings[kind] && d.device_id !== id && d.name.toLowerCase() !== name.toLowerCase());

  // Tell what people did, once they have stopped for a moment
  async function tellNews(now) {
    const waiting = await rows('SELECT ref, device_id, at FROM news');
    if (!waiting.length) return;
    const groups = Map.groupBy(waiting, (n) => n.device_id);
    const ready = [...groups.values()].filter((g) => {
      const times = g.map((n) => n.at);
      return now - Math.max(...times) >= QUIET || now - Math.min(...times) >= LONGEST;
    }).flat().map((n) => n.ref);
    if (!ready.length) return;
    // whoever deletes them sends them, so nothing is sent twice
    const mine = await rows('DELETE FROM news WHERE ref IN (SELECT value FROM json_each(?)) RETURNING *', JSON.stringify(ready));
    const list = await devices();
    if (!mine.length || !list.length) return;
    const refs = (kind, g) => g.filter((n) => n.kind === kind).map((n) => n.ref);
    const [items, trips, family] = [await byId('items', refs('added', mine)), await byId('trips', refs('bought', mine)),
      await d1.prepare('SELECT settings FROM family WHERE id = 1').first()];
    for (const g of Map.groupBy(mine, (n) => n.device_id).values()) {
      const who = { id: g[0].device_id, name: g[0].name };
      // only what's still true: things can be undone or bought by now
      const added = items.filter((i) => !i.checked && refs('added', g).includes(i.id)).sort((a, b) => a.addedAt.localeCompare(b.addedAt));
      if (added.length) {
        const stores = [...new Set(added.flatMap((i) => i.stores || []))];
        await deliver(others(list, 'added', who), {
          title: added.length === 1 ? `${who.name} added ${added[0].name}` : `${who.name} added ${things(added.length)}`,
          body: [added.length > 1 ? names(added) : added[0].qty, stores.length ? `For ${stores.slice(0, 3).join(', ')}` : ''].filter(Boolean).join(' · ') || 'It’s on the list.',
          tag: `added-${now}`, url: '/#list',
        });
      }
      for (const t of trips.filter((x) => refs('bought', g).includes(x.id))) {
        if (now - Date.parse(t.date) > 4 * 86400000) continue; // an old receipt isn't news
        await deliver(others(list, 'bought', who), {
          title: `${who.name} bought ${things(t.items.length)} at ${t.store}`,
          body: [t.total != null ? money(t.total, JSON.parse(family.settings).currency) : '', names(t.items)].filter(Boolean).join(' · '),
          tag: `bought-${t.id}`, url: '/#history',
        });
      }
    }
  }

  // Once a day, at the hour each device chose
  async function tellLow(now) {
    const due = (await devices()).filter((d) => d.settings.low).map((d) => ({ ...d, local: localTime(d.timezone, now) }))
      .filter((d) => d.local.hour >= d.hour && d.low_day < d.local.day);
    if (!due.length) return;
    const [items, family] = await d1.batch([
      d1.prepare('SELECT data FROM items'),
      d1.prepare('SELECT settings FROM family WHERE id = 1'),
    ]);
    const history = await readSummary(d1);
    const skip = new Set(items.results.map((r) => JSON.parse(r.data).name.toLowerCase()));
    const { quiet } = JSON.parse(family.results[0].settings);
    for (const d of due) {
      const low = runningLow(history, { day: d.local.day, quiet, skip });
      const told = JSON.parse(d.low_told);
      const fresh = low.filter((i) => told[i.key] !== i.last); // once for every time it runs out
      const first = await d1.prepare('UPDATE push SET low_day = ?1, low_told = ?2 WHERE device_id = ?3 AND low_day < ?1')
        .bind(d.local.day, JSON.stringify({ ...Object.fromEntries(Object.entries(told).filter(([k]) => skip.has(k) || low.some((i) => i.key === k))), ...Object.fromEntries(low.map((i) => [i.key, i.last])) }), d.device_id).run();
      if (!first.meta.changes || !fresh.length) continue;
      await deliver([d], {
        title: fresh.length === 1 ? `Running low on ${fresh[0].name}?` : `Running low on ${fresh.length} things?`,
        body: fresh.length === 1 ? `Last bought ${fresh[0].ago} day${fresh[0].ago === 1 ? '' : 's'} ago. You buy it about every ${fresh[0].every} days.` : names(fresh),
        tag: 'low', url: '/#list',
      });
    }
  }

  const find = (id) => d1.prepare('SELECT * FROM push WHERE device_id = ?').bind(id).first();
  const OFF = 'Notifications are off on this device. Turn them on again.';

  return {
    // Every minute. Usually there's nothing to tell, and then this reads next to nothing.
    async minute(now) {
      await tellNews(now.getTime());
      if (now.getUTCMinutes() % 15 === 0) await tellLow(now);
    },

    // "I'm going to Costco". Gives back how many devices want to know, and how many were told
    async going(device, store) {
      const list = others(await devices(), 'shopping', device);
      const statuses = await deliver(list, {
        title: store ? `${device.name} is going to ${store}` : `${device.name} is going shopping`,
        body: 'Need anything? Add it to the list now.', tag: `going-${device.id}`, again: true, url: '/#list',
      });
      return { asked: list.length, told: statuses.filter((s) => s >= 200 && s < 300).length };
    },

    async joined({ id, name, label }) {
      await deliver((await devices()).filter((d) => d.settings.joined && d.device_id !== id), {
        title: `${name} joined Basket`, body: `On ${label}. Don’t know this device? Remove it in Settings.`, tag: `joined-${id}`, url: '/#settings',
      });
    },

    async status(device) {
      const keys = async () => (await d1.prepare('SELECT push_keys FROM family WHERE id = 1').first()).push_keys;
      if (!await keys()) await d1.prepare("UPDATE family SET push_keys = ? WHERE push_keys = ''").bind(JSON.stringify(await newKeys())).run();
      const row = await find(device.id);
      return { publicKey: JSON.parse(await keys()).publicKey, endpoint: row?.endpoint || null, settings: cleanSettings(row && JSON.parse(row.settings)), hour: row?.hour ?? USUAL_HOUR };
    },

    async turnOn(device, { endpoint, p256dh, auth, settings, hour, timezone }, address) {
      const isKey = (s, length) => typeof s === 'string' && /^[\w-]+$/.test(s) && s.length === length;
      if (typeof endpoint !== 'string' || !isPushAddress(endpoint) || !isKey(p256dh, 87) || !isKey(auth, 22)) throw new HttpError(400, "This browser's notifications aren't supported.");
      const zone = isTimezone(timezone) ? timezone : 'UTC', local = localTime(zone, new Date()), at = cleanHour(hour);
      await d1.batch([
        d1.prepare('DELETE FROM push WHERE device_id = ? OR endpoint = ?').bind(device.id, endpoint),
        d1.prepare('INSERT INTO push (device_id, endpoint, p256dh, auth, settings, timezone, hour, low_day) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          // the first reminder comes at the next chosen hour, not right now
          .bind(device.id, endpoint, p256dh, auth, JSON.stringify(cleanSettings(settings)), zone, at, local.hour >= at ? local.day : ''),
        d1.prepare('UPDATE family SET address = ? WHERE id = 1').bind(address),
      ]);
    },

    async change(device, { settings, hour }) {
      const done = await d1.prepare('UPDATE push SET settings = ?, hour = ? WHERE device_id = ?').bind(JSON.stringify(cleanSettings(settings)), cleanHour(hour), device.id).run();
      if (!done.meta.changes) throw new HttpError(404, OFF);
    },

    turnOff: (device) => d1.prepare('DELETE FROM push WHERE device_id = ?').bind(device.id).run(),

    async test(device) {
      const row = await find(device.id);
      const [status] = row ? await deliver([row], { title: 'Notifications work', body: 'This is how Basket lets you know.', tag: 'test', url: '/#settings' }) : [404];
      if (status === 404 || status === 410) throw new HttpError(404, OFF);
      if (!(status >= 200 && status < 300)) throw new HttpError(502, "The notification couldn't be sent. Try again later.");
    },
  };
}
