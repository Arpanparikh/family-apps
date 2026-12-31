// Notifications on this device. The server decides when to send one (src/notices.js).

import { api } from './store.js';

const ON = 'budget.push';
const ios = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

const toBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const toText = (data) => btoa(String.fromCharCode(...new Uint8Array(data))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const subscription = async () => (supported ? (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() : null);

async function register(publicKey, settings) {
  const worker = await navigator.serviceWorker.ready;
  let sub = await worker.pushManager.getSubscription();
  // made for another budget? Then it can't be used for this one
  if (sub && sub.options.applicationServerKey && toText(sub.options.applicationServerKey) !== publicKey) { await sub.unsubscribe(); sub = null; }
  try {
    sub ||= await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(publicKey) });
  } catch { throw new Error('This browser couldn’t turn on notifications. Check your connection and try again.'); }
  await api('push', { endpoint: sub.endpoint, p256dh: toText(sub.getKey('p256dh')), auth: toText(sub.getKey('auth')), settings, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  localStorage.setItem(ON, 'on');
}

// state: on, off, blocked (in the phone's settings), install (iPhone: only from the home screen) or none
export async function pushStatus() {
  if (!supported) return { state: ios ? 'install' : 'none' };
  if (Notification.permission === 'denied') return { state: 'blocked' };
  const { publicKey, endpoint, settings } = await api('push'), sub = await subscription();
  return { state: endpoint && sub?.endpoint === endpoint ? 'on' : 'off', publicKey, settings };
}

// Has to be called straight from a tap, or the phone won't ask for permission
export async function turnOnPush({ publicKey, settings }) {
  const answer = await Notification.requestPermission();
  if (answer !== 'granted') throw new Error(answer === 'denied' ? 'Notifications are blocked for this app. You can allow them in the settings of your phone or browser.' : 'Choose “Allow” to get notifications.');
  await register(publicKey, settings);
}
export const savePush = (settings) => api('push-settings', { settings });
export const testPush = () => api('push-test', {});
export async function turnOffPush() {
  await api('push-off', {});
  await forgetPush();
}
export async function forgetPush() {
  localStorage.removeItem(ON);
  await (await subscription().catch(() => null))?.unsubscribe().catch(() => {});
}

// Browsers sometimes replace a subscription. Then tell the server, so notifications keep coming.
export async function refreshPush() {
  if (!localStorage.getItem(ON) || !supported || Notification.permission !== 'granted') return;
  const status = await pushStatus();
  if (status.state === 'off') await register(status.publicKey, status.settings);
}
