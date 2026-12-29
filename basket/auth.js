// Who may use Basket: devices join once (invite link or family code) and are then
// remembered with a long-lived cookie. Stored in ./data/auth.json, apart from the
// shopping data. Device and invite tokens are only stored as hashes.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const COOKIE = 'basket_device';
const IDLE_DAYS = 30; // a device not used for this long has to join again
const IDLE_MS = IDLE_DAYS * 86400000;
const INVITE_MINUTES = 30;
const INVITE_MS = INVITE_MINUTES * 60000;
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no look-alikes (0/O, 1/I/L)
const MAX_TRIES = 10;
const TRY_WINDOW = 15 * 60000;

const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
const newToken = () => crypto.randomBytes(24).toString('base64url');
const newCode = () => Array.from({ length: 8 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join('');
const plainCode = (s) => String(s).toUpperCase().replace(/[^A-Z0-9]/g, '');
const prettyCode = (s) => `${s.slice(0, 4)}-${s.slice(4)}`;

function deviceLabel(ua = '') {
  const os = [['iPhone', /iPhone/], ['iPad', /iPad/], ['Android', /Android/], ['Windows', /Windows/],
    ['Mac', /Macintosh/], ['Chromebook', /CrOS/], ['Linux', /Linux/]].find(([, re]) => re.test(ua));
  const browser = [['Edge', /Edg/], ['Samsung Internet', /SamsungBrowser/], ['Firefox', /Firefox|FxiOS/],
    ['Chrome', /Chrome|CriOS/], ['Safari', /Safari/]].find(([, re]) => re.test(ua));
  return [os && os[0], browser && browser[0]].filter(Boolean).join(' · ') || 'Unknown device';
}

function createAuth(dataDir) {
  const file = path.join(dataDir, 'auth.json');
  const tries = new Map(); // ip -> { count, until }
  let auth = { code: '', invites: [], devices: [] };

  function save() {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(auth, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    auth = {
      code: plainCode(saved.code || ''),
      // links made when they were valid for longer get today's limit too
      invites: (Array.isArray(saved.invites) ? saved.invites : [])
        .map((i) => ({ ...i, expiresAt: Math.min(i.expiresAt, Date.now() + INVITE_MS) })),
      devices: Array.isArray(saved.devices) ? saved.devices : [],
    };
  } catch (err) {
    if (err.code !== 'ENOENT') {
      const backup = file + '.corrupt-' + Date.now();
      try { fs.copyFileSync(file, backup); } catch {}
      console.error(`Could not read ${file} (${err.message}). Every device will have to join again.`);
    }
  }
  if (auth.code.length !== 8) { auth.code = newCode(); save(); }

  function setCookie(req, res, token, maxAge) {
    const https = req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';
    res.setHeader('Set-Cookie',
      `${COOKIE}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${https ? '; Secure' : ''}`);
  }

  function readCookie(req) {
    for (const part of (req.headers.cookie || '').split(';')) {
      const [key, value] = part.trim().split('=');
      if (key === COOKIE && value) return value;
    }
    return '';
  }

  const isActive = (d) => Date.now() - Date.parse(d.lastSeen) < IDLE_MS;

  // The joined device making this request, or null. Using the app keeps it signed in.
  function identify(req, res) {
    const token = readCookie(req);
    if (!token) return null;
    const tokenHash = hash(token);
    const device = auth.devices.find((d) => d.tokenHash === tokenHash && isActive(d)) || null;
    // Once an hour is enough; no need to write the file on every request
    if (device && Date.now() - Date.parse(device.lastSeen) > 3600000) {
      device.lastSeen = new Date().toISOString();
      auth.devices = auth.devices.filter(isActive);
      save();
      setCookie(req, res, token, IDLE_DAYS * 86400);
    }
    return device;
  }

  // Returns an error { status, message } or null when the code / invite is good
  function checkEntry(req, { invite, code }) {
    if (invite) {
      const tokenHash = hash(String(invite));
      const ok = auth.invites.some((i) => i.tokenHash === tokenHash && i.expiresAt > Date.now());
      return ok ? null : { status: 403, message: 'This invite link has expired. Ask for a new one, or enter the family code.' };
    }
    for (const [key, t] of tries) if (t.until < Date.now()) tries.delete(key);
    const ip = req.socket.remoteAddress;
    const t = tries.get(ip) || { count: 0, until: Date.now() + TRY_WINDOW };
    if (t.count >= MAX_TRIES) return { status: 429, message: 'Too many wrong codes. Try again in 15 minutes.' };
    if (crypto.timingSafeEqual(Buffer.from(hash(plainCode(code || ''))), Buffer.from(hash(auth.code)))) {
      tries.delete(ip);
      return null;
    }
    t.count++;
    tries.set(ip, t);
    return { status: 403, message: "That family code isn't right" };
  }

  function addDevice(req, res, name) {
    const token = newToken();
    const old = identify(req, res); // joining again on the same device replaces it
    const stamp = new Date().toISOString();
    auth.devices = auth.devices.filter((d) => d !== old);
    auth.devices.push({
      id: crypto.randomUUID(), tokenHash: hash(token), name,
      label: deviceLabel(req.headers['user-agent']), joinedAt: stamp, lastSeen: stamp,
    });
    save();
    setCookie(req, res, token, IDLE_DAYS * 86400);
  }

  // A new code also cancels open invite links; joined devices stay joined
  function resetCode() {
    auth.code = newCode();
    auth.invites = [];
    save();
    console.log(`  New family code: ${prettyCode(auth.code)}`);
  }

  return {
    identify,
    checkEntry,
    addDevice,
    resetCode,
    code: () => prettyCode(auth.code),
    renew: (req, res) => setCookie(req, res, readCookie(req), IDLE_DAYS * 86400),
    rename(device, name) { device.name = name; save(); },
    leave(req, res, device) {
      auth.devices = auth.devices.filter((d) => d !== device);
      save();
      setCookie(req, res, '', 0);
    },
    // Whoever holds a removed device may know the code, so that changes too
    removeDevice(id) {
      const before = auth.devices.length;
      auth.devices = auth.devices.filter((d) => d.id !== id);
      if (auth.devices.length === before) return false;
      resetCode();
      return true;
    },
    createInvite() {
      const token = newToken();
      auth.invites = auth.invites.filter((i) => i.expiresAt > Date.now());
      auth.invites.push({ tokenHash: hash(token), expiresAt: Date.now() + INVITE_MS });
      save();
      return { token, minutes: INVITE_MINUTES };
    },
    devices: (current) => auth.devices.filter(isActive).map(({ id, name, label, lastSeen }) => ({ id, name, label, lastSeen, current: id === current.id })),
  };
}

module.exports = { createAuth };
