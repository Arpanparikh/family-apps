'use strict';
// Notifications on this device: turning them on, and choosing which ones.
// The server decides when to send one (src/notices.js).

const Push = (() => {
  const ON = 'basket.push';
  const ios = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

  const toBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const toText = (data) => btoa(String.fromCharCode(...new Uint8Array(data))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  let now = null; // { state, publicKey, settings, hour }

  const subscription = async () => (supported ? (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() : null);

  async function register() {
    const worker = await navigator.serviceWorker.ready;
    let sub = await worker.pushManager.getSubscription();
    // made with another key? Then it can't be used
    if (sub?.options.applicationServerKey && toText(sub.options.applicationServerKey) !== now.publicKey) { await sub.unsubscribe(); sub = null; }
    try {
      sub ||= await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(now.publicKey) });
    } catch { throw new Error("This browser couldn't turn on notifications. Check your connection and try again."); }
    await request('POST', 'push', {
      endpoint: sub.endpoint, p256dh: toText(sub.getKey('p256dh')), auth: toText(sub.getKey('auth')),
      settings: now.settings, hour: now.hour, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    localStorage.setItem(ON, 'on');
  }

  // state: on, off, blocked (in the phone's settings), install (iPhone: only from the home screen) or none
  async function load() {
    if (!supported) now = { state: ios ? 'install' : 'none' };
    else if (Notification.permission === 'denied') now = { state: 'blocked' };
    else {
      const { endpoint, ...rest } = await request('GET', 'push');
      now = { ...rest, state: endpoint && (await subscription())?.endpoint === endpoint ? 'on' : 'off' };
    }
  }

  async function turnOn() {
    // has to come straight after the tap, or the phone doesn't ask
    const answer = await Notification.requestPermission();
    if (answer === 'denied') { now = { state: 'blocked' }; draw(); return; }
    if (answer !== 'granted') throw new Error('Choose "Allow" to get notifications');
    await register();
    now.state = 'on';
    draw();
    toast('Notifications are on');
  }

  async function forget() {
    localStorage.removeItem(ON);
    await (await subscription().catch(() => null))?.unsubscribe().catch(() => {});
  }

  async function turnOff() {
    await request('DELETE', 'push');
    await forget();
    now.state = 'off';
    draw();
    toast('Notifications are off on this device');
  }

  // ---------- the screen ----------

  const TEXTS = {
    off: 'Get a message on this device, also when Basket is closed. You choose which ones.',
    blocked: "Notifications are blocked for Basket. Allow them in the settings of your phone or browser, then come back here.",
    install: 'On iPhone and iPad, notifications only work from the home screen. In Safari, tap Share, then Add to Home Screen. Open Basket from there and come back to this screen.',
    none: "This browser doesn't support notifications.",
  };

  function draw() {
    const { state: s, settings, hour } = now;
    $('#push-text').textContent = TEXTS[s] || 'For this device only. Other devices choose for themselves.';
    $('#push-on').classList.toggle('hidden', s !== 'off');
    for (const id of ['#push-kinds', '#push-tools']) $(id).classList.toggle('hidden', s !== 'on');
    if (s !== 'on') { $('#push-kinds').innerHTML = ''; return; }
    const at = (h) => new Date(2026, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    $('#push-kinds').innerHTML = Object.entries(Rules.NOTICES).map(([key, [title, text]]) => `<label class="set-row">
        <span>${esc(title)}<span class="meta">${esc(text)}</span></span>
        <input type="checkbox" class="switch" role="switch" data-kind="${key}" ${settings[key] ? 'checked' : ''}></label>`
      + (key === 'low' && settings.low ? `<label class="set-row sub"><span>Remind me at</span>
        <select id="push-hour">${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === hour ? 'selected' : ''}>${esc(at(h))}</option>`).join('')}</select></label>` : '')).join('');
  }

  async function change(e) {
    const before = { settings: now.settings, hour: now.hour };
    const kind = e.target.dataset.kind;
    if (kind) now.settings = { ...now.settings, [kind]: e.target.checked };
    else now.hour = Number(e.target.value);
    if (kind === 'low') { draw(); $('[data-kind=low]').focus(); }
    try {
      await request('PATCH', 'push', { settings: now.settings, hour: now.hour });
    } catch (err) {
      Object.assign(now, before);
      draw();
      throw err;
    }
  }

  // ---------- "I'm going shopping" ----------

  async function going() {
    const store = await ask({
      title: 'Going shopping?', text: 'The others get a notification, so they can still add what they need.', ok: 'Tell them',
      input: { value: storeFilter, placeholder: 'Store (optional)', max: 80, list: 'known-stores', optional: true },
    });
    if (store === null) return;
    const { asked, told } = await request('POST', 'going', { store });
    toast(told ? `Told ${told} other device${told === 1 ? '' : 's'}` : asked ? "The notification couldn't be sent. Try again later" : 'Nobody else gets this notification yet. They can turn it on in Settings.', !told);
  }

  function wire() {
    $('#push-btn').addEventListener('click', () => attempt(async () => { await load(); draw(); openDialog('#push-dialog'); }));
    $('#push-on').addEventListener('click', () => attempt(turnOn));
    $('#push-off').addEventListener('click', () => attempt(turnOff));
    $('#push-test').addEventListener('click', () => attempt(async () => { await request('POST', 'push/test'); toast('Sent. It should arrive in a moment'); }));
    $('#push-kinds').addEventListener('change', (e) => attempt(() => change(e)));
    $('#going-btn').addEventListener('click', () => attempt(going));

    // a tapped notification opens the right tab
    const go = (tab) => { if (TITLES[tab] && !joining) switchTab(tab); };
    if (TITLES[location.hash.slice(1)]) {
      go(location.hash.slice(1));
      history.replaceState(null, '', location.pathname);
    }
    navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.go) { go(e.data.go); Sync.poll(true); } });
  }

  // Browsers sometimes replace a subscription. Then tell the server, so notifications keep coming.
  async function refresh() {
    if (!localStorage.getItem(ON) || !supported || Notification.permission !== 'granted') return;
    await load();
    if (now.state === 'off') await register();
  }

  return { wire, refresh, forget };
})();
