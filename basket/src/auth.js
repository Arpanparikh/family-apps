// Who may use Basket: devices join once (invite link or family code) and are then
// remembered with a cookie. Only hashes of the secret tokens are stored.

import { HttpError } from '../public/rules.js';

const COOKIE = 'basket_device';
const IDLE_DAYS = 30;      // a device not used for this long has to join again
export const IDLE_MS = IDLE_DAYS * 86400000;
const INVITE_MINUTES = 30;
const MAX_TRIES = 10;      // wrong family codes
const TRY_WINDOW = 15 * 60000;
const HOUR = 3600000;
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no look-alikes (0/O, 1/I/L)

const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
const hash = async (s) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const newToken = () => hex(crypto.getRandomValues(new Uint8Array(24)));
const plainCode = (s) => String(s).toUpperCase().replace(/[^A-Z0-9]/g, '');
const prettyCode = (s) => `${s.slice(0, 4)}-${s.slice(4)}`;

export function newCode() {
  let code = '';
  while (code.length < 8) {
    const [n] = crypto.getRandomValues(new Uint8Array(1));
    if (n < 256 - (256 % CODE_CHARS.length)) code += CODE_CHARS[n % CODE_CHARS.length];
  }
  return code;
}

function deviceLabel(ua) {
  const os = [['iPhone', /iPhone/], ['iPad', /iPad/], ['Android', /Android/], ['Windows', /Windows/],
    ['Mac', /Macintosh/], ['Chromebook', /CrOS/], ['Linux', /Linux/]].find(([, re]) => re.test(ua));
  const browser = [['Edge', /Edg/], ['Samsung Internet', /SamsungBrowser/], ['Firefox', /Firefox|FxiOS/],
    ['Chrome', /Chrome|CriOS/], ['Safari', /Safari/]].find(([, re]) => re.test(ua));
  return [os?.[0], browser?.[0]].filter(Boolean).join(' · ') || 'Unknown device';
}

// Cloudflare tells us the visitor's real address. One IPv6 connection has very many
// addresses that start the same, so those count as one.
function visitor(request) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (!ip.includes(':')) return ip;
  const [left, right = ''] = ip.split('::');
  const a = left.split(':').filter(Boolean), b = right.split(':').filter(Boolean);
  const full = ip.includes('::') ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a;
  return full.slice(0, 4).map((part) => part.replace(/^0+(?=.)/, '')).join(':');
}

// `request` is the incoming request; cookies to send back are put in `headers`
export function createAuth(d1, request, headers) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  const setCookie = (token, days) => headers.set('Set-Cookie',
    `${COOKIE}=${token}; Path=/; Max-Age=${days * 86400}; HttpOnly; SameSite=Strict${secure}`);

  const token = (request.headers.get('Cookie') || '').split(';').map((c) => c.trim().split('='))
    .find(([key]) => key === COOKIE)?.[1] || '';

  // The joined device making this request (with the data's version), or null. Using the app keeps it signed in.
  async function identify() {
    if (!token) return null;
    const now = Date.now();
    const device = await d1.prepare(`SELECT id, name, last_seen, (SELECT version FROM family) AS version
      FROM devices WHERE token_hash = ? AND last_seen > ?`).bind(await hash(token), now - IDLE_MS).first();
    if (device && now - device.last_seen > HOUR) {
      await d1.batch([
        d1.prepare('UPDATE devices SET last_seen = ? WHERE id = ?').bind(now, device.id),
        d1.prepare('DELETE FROM devices WHERE last_seen <= ?').bind(now - IDLE_MS),
        d1.prepare('DELETE FROM tries WHERE until <= ?').bind(now),
        // the oldest ones come first, so this doesn't have to read them all
        d1.prepare('DELETE FROM changes WHERE rowid IN (SELECT rowid FROM changes ORDER BY rowid LIMIT 100) AND at <= ?').bind(now - 2 * IDLE_MS),
        d1.prepare('DELETE FROM push WHERE device_id NOT IN (SELECT id FROM devices)'),
      ]);
      setCookie(token, IDLE_DAYS);
    }
    return device;
  }

  async function checkCode(code) {
    const ip = visitor(request), now = Date.now();
    const seen = await d1.prepare('SELECT count FROM tries WHERE ip = ? AND until > ?').bind(ip, now).first();
    const tooMany = () => new HttpError(429, 'Too many wrong codes. Try again in 15 minutes.');
    if (seen?.count >= MAX_TRIES) throw tooMany();
    // count first, then look: many guesses at the same moment can't slip through
    const { count } = await d1.prepare(`INSERT INTO tries (ip, count, until) VALUES (?1, 1, ?2)
      ON CONFLICT (ip) DO UPDATE SET count = CASE WHEN until > ?3 THEN count + 1 ELSE 1 END,
        until = CASE WHEN until > ?3 THEN until ELSE ?2 END
      RETURNING count`).bind(ip, now + TRY_WINDOW, now).first();
    if (count > MAX_TRIES) throw tooMany();
    const family = await d1.prepare('SELECT code FROM family WHERE id = 1').first();
    if (!family) throw new HttpError(503, 'Basket is not set up yet. Run "npm run setup".');
    if (await hash(plainCode(code)) !== await hash(family.code)) throw new HttpError(403, "That family code isn't right");
    await d1.prepare('DELETE FROM tries WHERE ip = ?').bind(ip).run();
  }

  async function join({ name, invite, code }) {
    if (invite) {
      const ok = await d1.prepare('SELECT 1 FROM invites WHERE token_hash = ? AND expires_at > ?').bind(await hash(invite), Date.now()).first();
      if (!ok) throw new HttpError(403, 'This invite link has expired. Ask for a new one, or enter the family code.');
    } else await checkCode(code);
    const fresh = newToken(), id = crypto.randomUUID(), label = deviceLabel(request.headers.get('User-Agent') || '');
    await d1.batch([
      // joining again on the same device replaces it
      d1.prepare('DELETE FROM devices WHERE token_hash = ?').bind(await hash(token)),
      d1.prepare('INSERT INTO devices (id, token_hash, name, label, last_seen) VALUES (?, ?, ?, ?, ?)')
        .bind(id, await hash(fresh), name, label, Date.now()),
    ]);
    setCookie(fresh, IDLE_DAYS);
    return { id, name, label };
  }

  // A new code also cancels open invite links; joined devices stay joined
  const resetCode = () => [
    d1.prepare('UPDATE family SET code = ? WHERE id = 1').bind(newCode()),
    d1.prepare('DELETE FROM invites'),
  ];

  const forget = (id) => ['DELETE FROM devices WHERE id = ?', 'DELETE FROM push WHERE device_id = ?'].map((sql) => d1.prepare(sql).bind(id));

  return {
    identify,
    join,
    renew: () => setCookie(token, IDLE_DAYS),
    rename: (device, name) => d1.prepare('UPDATE devices SET name = ? WHERE id = ?').bind(name, device.id).run(),
    async leave(device) {
      await d1.batch(forget(device.id));
      setCookie('', 0);
    },
    newFamilyCode: () => d1.batch(resetCode()),
    // Whoever holds a removed device may know the code, so that changes too
    async removeDevice(id) {
      const found = await d1.prepare('SELECT 1 FROM devices WHERE id = ?').bind(id).first();
      if (!found) throw new HttpError(404, 'Device not found');
      await d1.batch([...forget(id), ...resetCode()]);
    },
    async createInvite() {
      const invite = newToken(), now = Date.now();
      await d1.batch([
        d1.prepare('DELETE FROM invites WHERE expires_at <= ?').bind(now),
        d1.prepare('INSERT INTO invites (token_hash, expires_at) VALUES (?, ?)').bind(await hash(invite), now + INVITE_MINUTES * 60000),
      ]);
      return { token: invite, minutes: INVITE_MINUTES };
    },
    async family(current) {
      const [family, devices] = await d1.batch([
        d1.prepare('SELECT code FROM family WHERE id = 1'),
        d1.prepare('SELECT id, name, label, last_seen AS lastSeen FROM devices WHERE last_seen > ?').bind(Date.now() - IDLE_MS),
      ]);
      return { code: prettyCode(family.results[0].code), devices: devices.results.map((d) => ({ ...d, current: d.id === current.id })) };
    },
  };
}
