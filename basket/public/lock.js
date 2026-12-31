// App lock: asks for a PIN, fingerprint or face before showing anything. For one device, and optional.
// It keeps out someone who picks up your unlocked phone. It isn't encryption: it doesn't protect against
// someone who takes the phone apart or uses developer tools.

const TRIES = 5; // wrong PINs before you have to wait
let options = { key: 'lock', name: 'This app', async forgot() {} };
let locked = false, dialog = null, waiting = [];

const read = () => { try { return JSON.parse(localStorage.getItem(options.key)); } catch { return null; } };
const write = (lock) => localStorage.setItem(options.key, JSON.stringify(lock));
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const bytes = (s) => Uint8Array.from(s.match(/../g), (x) => parseInt(x, 16));

async function hash(pin, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes(salt), iterations: 300000 }, key, 256));
}

// ---------- Settings

export const configure = (o) => { options = { ...options, ...o }; };
export const isPin = (pin) => /^\d{4,8}$/.test(pin);
export const status = () => { const l = read(); return { on: !!l, finger: !!l?.finger, after: l?.after ?? 1 }; };
export async function setPin(pin) {
  if (!isPin(pin)) throw new Error('Choose 4 to 8 numbers.');
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  write({ after: 1, ...read(), salt, hash: await hash(pin, salt), length: pin.length, tries: 0, until: 0, seen: Date.now() });
}
export const setAfter = (minutes) => write({ ...read(), after: minutes });
export function clear() {
  localStorage.removeItem(options.key);
  unlock();
}

// Throws when it's wrong, or when there were too many tries
export async function checkPin(pin) {
  const l = read();
  if (!l) return;
  if (l.until > Date.now()) throw new Error(`Too many tries. Wait ${Math.ceil((l.until - Date.now()) / 1000)} seconds.`);
  // counted first, so closing the app doesn't give free tries
  const tries = l.tries + 1;
  write({ ...l, tries, until: tries >= TRIES ? Date.now() + Math.min(3600, 30 * 2 ** (tries - TRIES)) * 1000 : 0 });
  if (await hash(pin, l.salt) !== l.hash) throw new Error("That PIN isn't right.");
  write({ ...read(), tries: 0, until: 0 });
}

// Fingerprint or face, with what the phone itself offers
export const canFinger = async () => !!(await globalThis.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable?.().catch(() => false));
export async function addFinger() {
  const random = () => crypto.getRandomValues(new Uint8Array(32));
  const made = await navigator.credentials.create({ publicKey: {
    challenge: random(), rp: { name: options.name }, user: { id: random(), name: options.name, displayName: options.name },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], timeout: 60000,
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
  } }).catch(() => null);
  if (!made) throw new Error("That didn't work. You can still use your PIN.");
  write({ ...read(), finger: hex(made.rawId) });
}
export const removeFinger = () => write({ ...read(), finger: undefined });
async function askFinger() {
  const got = await navigator.credentials.get({ publicKey: {
    challenge: crypto.getRandomValues(new Uint8Array(32)), allowCredentials: [{ type: 'public-key', id: bytes(read().finger), transports: ['internal'] }], userVerification: 'required', timeout: 60000,
  } });
  return !!(new Uint8Array(got.response.authenticatorData)[32] & 4); // the phone really checked who it is
}

// ---------- Locking

// Was the app away long enough? A clock that was turned back counts as long.
export function isDue(now = Date.now()) {
  const l = read();
  return !!l && !(now >= l.seen && now - l.seen < l.after * 60000);
}
export const isLocked = () => locked;
export const whenOpen = () => (locked ? new Promise((done) => { waiting.push(done); }) : Promise.resolve());

function unlock() {
  if (read()) write({ ...read(), seen: Date.now() });
  locked = false;
  globalThis.document?.documentElement.classList.remove('app-locked', 'app-covered');
  dialog?.close();
  waiting.splice(0).forEach((done) => done());
}

const make = (tag, props = {}, ...children) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
};

function build() {
  const error = make('p', { className: 'lock-error', role: 'alert' });
  const input = make('input', { type: 'password', inputMode: 'numeric', autocomplete: 'off', maxLength: 8, ariaLabel: 'PIN', placeholder: 'PIN' });
  const finger = make('button', { type: 'button', textContent: 'Use fingerprint or face' });
  const forgot = make('button', { type: 'button', className: 'lock-forgot', textContent: 'Forgot your PIN?' });
  let busy = false;
  const attempt = async () => {
    if (busy || !input.value) return;
    busy = true;
    error.textContent = '';
    try { await checkPin(input.value); input.value = ''; unlock(); } catch (e) { error.textContent = e.message; input.value = ''; input.focus(); }
    busy = false;
  };
  input.addEventListener('input', () => { if (input.value.length === read()?.length) attempt(); });
  finger.addEventListener('click', async () => {
    error.textContent = '';
    try { if (await askFinger()) unlock(); } catch { error.textContent = 'Not recognised. Try again or enter your PIN.'; }
  });
  let sure = false;
  forgot.addEventListener('click', async () => {
    if (!sure) {
      sure = true;
      error.textContent = 'You can sign out on this device and join again with the code. Changes that aren’t sent yet are lost.';
      forgot.textContent = 'Sign out on this device';
      return;
    }
    forgot.disabled = true;
    try { await options.forgot(); clear(); } catch (e) { error.textContent = e.message; }
    forgot.disabled = false;
  });
  const form = make('form', { noValidate: true }, make('img', { src: '/icons/icon.svg', alt: '', width: 64, height: 64 }), make('h1', { textContent: `${options.name} is locked` }), input, error, make('button', { type: 'submit', className: 'lock-main', textContent: 'Unlock' }), finger, forgot);
  form.addEventListener('submit', (e) => { e.preventDefault(); attempt(); });
  dialog = make('dialog', { id: 'app-lock', ariaLabel: `${options.name} is locked` }, form);
  dialog.addEventListener('cancel', (e) => e.preventDefault());
  // whatever closes it, it comes back until it's unlocked
  dialog.addEventListener('close', () => {
    const toast = dialog.querySelector('#toast');
    if (toast) document.body.append(toast);
    if (locked) show();
  });
  dialog.reset = () => {
    sure = false;
    input.value = error.textContent = '';
    forgot.textContent = 'Forgot your PIN?';
    finger.hidden = !read()?.finger;
  };
  document.body.append(dialog);
  // a form that opens while it's locked must not end up on top
  new MutationObserver((changes) => {
    if (locked && changes.some((c) => c.target !== dialog && c.target.tagName === 'DIALOG' && c.target.open)) {
      document.documentElement.classList.add('app-covered');
      dialog.close();
    }
  }).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['open'] });
}

function show() {
  if (!dialog) build();
  if (!dialog.open) dialog.showModal();
  document.documentElement.classList.remove('app-covered');
}

function lockNow() {
  if (locked) return;
  locked = true;
  document.documentElement.classList.add('app-locked');
  show();
  dialog.reset();
  // some phones only allow this after a tap: then the button is there
  if (read().finger && document.visibilityState === 'visible') askFinger().then((ok) => { if (ok && locked) unlock(); }, () => {});
  if (!read().finger) dialog.querySelector('input').focus();
}

// Call this before anything private is on screen
export function start(o) {
  configure(o);
  if (isDue()) lockNow();
  document.addEventListener('visibilitychange', () => {
    if (!read()) return;
    if (document.visibilityState === 'hidden') {
      if (!locked) write({ ...read(), seen: Date.now() });
      document.documentElement.classList.add('app-covered'); // nothing to see in the list of open apps
    } else if (isDue()) lockNow();
    if (document.visibilityState === 'visible') document.documentElement.classList.remove('app-covered');
  });
  // still in use: counts when the app is closed without warning
  setInterval(() => { if (!locked && read() && document.visibilityState === 'visible') write({ ...read(), seen: Date.now() }); }, 20000);
}
