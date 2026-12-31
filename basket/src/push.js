// Sends a notification to a phone, following the Web Push standards: the message is
// encrypted for that phone (RFC 8291) and signed with our own key (VAPID, RFC 8292).

const bytes = (s) => new TextEncoder().encode(s);
export const encode = (data) => btoa(String.fromCharCode(...new Uint8Array(data))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const decode = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const join = (...parts) => {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  return all;
};

// Only the push services of browsers, so nobody can make us contact other addresses
const SERVICES = [/^fcm\.googleapis\.com$/, /\.push\.apple\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
export function isPushAddress(s) {
  try {
    const url = new URL(s);
    return s.length < 1000 && url.protocol === 'https:' && !url.port && !url.username && SERVICES.some((r) => r.test(url.hostname));
  } catch { return false; }
}

const CURVE = { name: 'ECDSA', namedCurve: 'P-256' };
export async function newKeys() {
  const pair = await crypto.subtle.generateKey(CURVE, true, ['sign', 'verify']);
  return { publicKey: encode(await crypto.subtle.exportKey('raw', pair.publicKey)), privateKey: await crypto.subtle.exportKey('jwk', pair.privateKey) };
}

async function hkdf(salt, secret, info, length) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

export async function encrypt(text, { p256dh, auth }) {
  const theirs = decode(p256dh), salt = crypto.getRandomValues(new Uint8Array(16));
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const ours = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const theirKey = await crypto.subtle.importKey('raw', theirs, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirKey }, pair.privateKey, 256));
  const secret = await hkdf(decode(auth), shared, join(bytes('WebPush: info\0'), theirs, ours), 32);
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, secret, bytes('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await hkdf(salt, secret, bytes('Content-Encoding: nonce\0'), 12);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join(bytes(text), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, sealed);
}

async function signature(endpoint, keys, subject) {
  const part = (o) => encode(bytes(JSON.stringify(o)));
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })}`;
  const key = await crypto.subtle.importKey('jwk', keys.privateKey, CURVE, false, ['sign']);
  return `vapid t=${unsigned}.${encode(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, bytes(unsigned)))}, k=${keys.publicKey}`;
}

// Gives back the status: 201 is fine, 404 and 410 mean the phone no longer wants them
export async function send(device, message, keys, subject) {
  const response = await fetch(device.endpoint, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000), body: await encrypt(JSON.stringify(message), device),
    headers: { Authorization: await signature(device.endpoint, keys, subject), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'normal' },
  });
  return response.status;
}
