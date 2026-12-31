// The part of the app that keeps a copy and sends changes (public/sync.js), without a screen
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as Rules from '../public/rules.js';

const CODE = readFileSync(new URL('../public/sync.js', import.meta.url), 'utf8');

// `net.mode`: 'ok', 'off' (no connection), 'wifi' (a sign-in page answers) or 'lost' (it arrives, the answer doesn't)
export function newPhone(browser, name, storage = new Map()) {
  const net = { mode: 'ok', requests: [], open: 0 }, toasts = [], clock = { ahead: 0 };
  const el = { textContent: '', innerHTML: '', classList: { toggle() {} }, addEventListener() {} };
  class Clock extends Date {
    constructor(...a) { super(...(a.length ? a : [Clock.now()])); }
    static now() { return Date.now() + clock.ahead; }
  }
  const context = vm.createContext({
    Rules, console, URL, Blob, AbortSignal, structuredClone, crypto, setTimeout, clearTimeout, Date: Clock,
    $: () => el, esc: String, render() {}, addEventListener() {}, window: { addEventListener() {} },
    toast: (text) => toasts.push(text),
    localStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k) },
    async fetch(path, options) {
      net.requests.push(path);
      if (net.mode === 'off') throw new TypeError('Failed to fetch');
      if (net.mode === 'wifi') return new Response('<html>Sign in to Wi-Fi</html>');
      net.open++;
      const res = await Promise.resolve(browser.raw(path, options)).finally(() => { net.open--; });
      if (net.mode === 'lost') throw new TypeError('Failed to fetch');
      return res;
    },
  });
  vm.runInContext(`let state = { version: -1, items: [], trips: [], summary: Rules.emptySummary() };
    let me = ${JSON.stringify(name)}, online = true, joining = false;
    function applyState(s) { state = s; }
    function showJoin() { joining = true; Sync.forget(); }
    ${CODE}; globalThis.app = { Sync, api, get state() { return state; } };`, context);
  context.app.Sync.start();
  const plain = (v) => JSON.parse(JSON.stringify(v));
  return {
    ...context.app, Sync: context.app.Sync, api: context.app.api, net, toasts, storage, clock,
    get state() { return plain(context.app.state); },
    get list() { return plain(context.app.state.items).map((i) => i.name + (i.checked ? ' x' : '')).sort(); },
    get problems() { return JSON.parse(storage.get('basket.problems') || '[]'); },
    reopen: () => newPhone(browser, name, storage),
  };
}
