// Who may use the app: at most two people. A device opens an invite link or enters the
// budget code once, and is then remembered with a cookie. Only hashes of the links' and
// cookies' secrets are stored.

import { HttpError } from './http.js';

const COOKIE = 'budget_session';
const IDLE_DAYS = 60;
const DAY = 86400000, HOUR = 3600000;
const TRY_WINDOW = 15 * 60000;
const MAX_TRIES = 10;        // wrong codes from one internet connection
const MAX_TRIES_ALL = 200;   // and from everywhere together, so a code can't be guessed with many connections
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no look-alikes (0/O, 1/I/L)
const INVITE_MINUTES = 30;
const MAX_PEOPLE = 2;

const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
const hash = async (s) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const newToken = () => hex(crypto.getRandomValues(new Uint8Array(24)));
const nameKey = (name) => name.normalize('NFC').toLowerCase();
const plainCode = (s) => String(s).toUpperCase().replace(/[^A-Z0-9]/g, '');
export const prettyCode = (s) => `${s.slice(0, 4)}-${s.slice(4)}`;

export function newCode() {
  let code = '';
  while (code.length < 8) {
    const [n] = crypto.getRandomValues(new Uint8Array(1));
    if (n < 256 - (256 % CODE_CHARS.length)) code += CODE_CHARS[n % CODE_CHARS.length];
  }
  return code;
}

// One IPv6 connection has very many addresses that start the same, so those count as one
function visitor(request) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (!ip.includes(':')) return ip;
  const [left, right = ''] = ip.split('::');
  const a = left.split(':').filter(Boolean), b = right.split(':').filter(Boolean);
  const full = ip.includes('::') ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a;
  return full.slice(0, 4).join(':');
}

export function createAuth(db, request, headers) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  const setCookie = (token, days) => headers.set('Set-Cookie',
    `${COOKIE}=${token}; Path=/; Max-Age=${days * 86400}; HttpOnly; SameSite=Strict${secure}`);
  const token = (request.headers.get('Cookie') || '').split(';').map((c) => c.trim().split('=')).find(([k]) => k === COOKIE)?.[1] || '';

  async function checkCode(code) {
    const ip = visitor(request), now = Date.now();
    const tooMany = () => new HttpError(429, 'Too many wrong codes. Wait 15 minutes and try again.');
    const count = async (who) => (await db.prepare(`INSERT INTO tries (ip, count, until) VALUES (?1, 1, ?2)
      ON CONFLICT (ip) DO UPDATE SET count = CASE WHEN until > ?3 THEN count + 1 ELSE 1 END,
        until = CASE WHEN until > ?3 THEN until ELSE ?2 END
      RETURNING count`).bind(who, now + TRY_WINDOW, now).first()).count;
    // count first, then check: many guesses at the same moment can't slip through
    if (await count(ip) > MAX_TRIES) throw tooMany();
    if (await count('all') > MAX_TRIES_ALL) throw tooMany();
    const household = await db.prepare('SELECT code FROM household').first();
    if (!household?.code) throw new HttpError(503, 'The budget is not set up yet. Run "npm run setup".');
    if (await hash(plainCode(code)) !== await hash(household.code)) throw new HttpError(403, "That code isn't right.");
    await db.batch([db.prepare('DELETE FROM tries WHERE ip = ?').bind(ip), db.prepare("UPDATE tries SET count = count - 1 WHERE ip = 'all'")]);
    return household.code;
  }

  // An invite link or the code. Gives back the current code, to notice if it's changed meanwhile.
  async function checkAccess({ invite, code }) {
    if (!invite) return checkCode(code);
    const row = await db.prepare('SELECT (SELECT code FROM household) AS code FROM invites WHERE token_hash = ? AND expires_at > ?').bind(await hash(String(invite)), Date.now()).first();
    if (!row) throw new HttpError(403, 'This link has expired. Ask for a new one, or enter the budget code.');
    return row.code;
  }

  const peopleChanged = () => ["UPDATE parts SET ver = (SELECT version + 1 FROM household) WHERE name = 'budget'", 'UPDATE household SET version = version + 1'].map((sql) => db.prepare(sql));
  const activePeople = async () => (await db.prepare('SELECT id, name FROM people WHERE active = 1 ORDER BY rowid').all()).results;

  return {
    // which device this is, for its notifications
    device: () => hash(token),

    // The signed-in person (with the data's version), or null. Using the app keeps you signed in.
    async identify() {
      if (!token) return null;
      const now = Date.now(), tokenHash = await hash(token);
      const me = await db.prepare(`SELECT p.id, p.name, s.last_seen, (SELECT version FROM household) AS version
        FROM sessions s JOIN people p ON p.id = s.person_id
        WHERE s.token_hash = ? AND s.last_seen > ? AND p.active = 1`).bind(tokenHash, now - IDLE_DAYS * DAY).first();
      if (me && now - me.last_seen > HOUR) {
        await db.batch([
          db.prepare('UPDATE sessions SET last_seen = ? WHERE token_hash = ?').bind(now, tokenHash),
          db.prepare('DELETE FROM sessions WHERE last_seen <= ?').bind(now - IDLE_DAYS * DAY),
          db.prepare('DELETE FROM push WHERE token_hash NOT IN (SELECT token_hash FROM sessions)'),
          db.prepare('DELETE FROM tries WHERE until <= ?').bind(now),
          db.prepare('DELETE FROM invites WHERE expires_at <= ?').bind(now),
        ]);
        setCookie(token, IDLE_DAYS);
      }
      return me;
    },

    // With the right link or code you see who uses this budget, to choose from
    async enter({ invite, code }) {
      await checkAccess({ invite, code });
      const people = await activePeople();
      return { people, canAdd: people.length < MAX_PEOPLE };
    },

    // `person` is someone who already uses the budget, `name` is someone new
    async join({ invite, code, person, name }) {
      const right = await checkAccess({ invite, code });
      let id = person;
      if (id) {
        if (!(await activePeople()).some((p) => p.id === id)) throw new HttpError(404, 'That person no longer has access.');
      } else {
        const clean = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
        if (!clean || clean.length > 30) throw new HttpError(400, 'Enter your name (up to 30 letters).');
        if (await db.prepare('SELECT 1 FROM people WHERE name_key = ?').bind(nameKey(clean)).first()) throw new HttpError(400, 'That name is already used. Go back and choose it from the list.');
        id = crypto.randomUUID();
        const added = await db.prepare(`INSERT INTO people (id, name, name_key) SELECT ?, ?, ?
          WHERE (SELECT COUNT(*) FROM people WHERE active = 1) < ${MAX_PEOPLE}`).bind(id, clean, nameKey(clean)).run();
        if (!added.meta.changes) throw new HttpError(403, 'Two people already use this budget.');
        await db.batch(peopleChanged());
      }
      const fresh = newToken();
      const [, started] = await db.batch([
        db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await hash(token)),
        // not if the code was changed in the meantime
        db.prepare('INSERT INTO sessions (token_hash, person_id, last_seen) SELECT ?, ?, ? WHERE (SELECT code FROM household) = ?').bind(await hash(fresh), id, Date.now(), right),
      ]);
      if (!started.meta.changes) throw new HttpError(403, 'The code was just changed. Ask for a new link or the new code.');
      setCookie(fresh, IDLE_DAYS);
    },

    async logout() {
      await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await hash(token)).run();
      setCookie('', 0);
    },

    async showCode() {
      return { code: prettyCode((await db.prepare('SELECT code FROM household').first()).code) };
    },

    async createInvite() {
      const invite = newToken();
      await db.prepare('INSERT INTO invites (token_hash, expires_at) VALUES (?, ?)').bind(await hash(invite), Date.now() + INVITE_MINUTES * 60000).run();
      return { invite, minutes: INVITE_MINUTES };
    },

    // For a lost phone: the old code and open links stop working and every other device is signed out
    async changeCode() {
      const code = newCode();
      await db.batch([
        db.prepare('UPDATE household SET code = ?').bind(code),
        db.prepare('DELETE FROM invites'),
        db.prepare('DELETE FROM sessions WHERE token_hash <> ?').bind(await hash(token)),
      ]);
      return { code: prettyCode(code) };
    },

    // Takes away someone's access. What they added stays. They know the code, so that changes too.
    async removePerson(me, { person }) {
      if (person === me.id) throw new HttpError(400, "You can't remove yourself.");
      await db.batch([
        db.prepare('UPDATE people SET active = 0, name_key = id WHERE id = ?').bind(String(person)),
        db.prepare('DELETE FROM sessions WHERE person_id = ?').bind(String(person)),
        ...peopleChanged(),
        db.prepare('UPDATE household SET code = ?').bind(newCode()),
        db.prepare('DELETE FROM invites'),
      ]);
    },
  };
}
