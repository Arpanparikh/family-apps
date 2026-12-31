// The whole server with a database in memory, and browsers that remember their cookie
import worker from '../src/index.js';
import { newDb } from './db.js';

export function newServer(env = {}) {
  const db = newDb(), later = [];
  function browser(ip = '1.2.3.4') {
    let cookie = '';
    // like fetch('/api/...')
    const raw = async (path, { method = 'GET', body } = {}) => {
      const res = await worker.fetch(new Request('https://basket.example' + path, {
        method, body, headers: { 'CF-Connecting-IP': ip, 'User-Agent': 'iPhone Safari', ...(cookie ? { Cookie: cookie } : {}) },
      }), { DB: db, ...env }, { waitUntil: (p) => later.push(p) });
      const set = res.headers.get('Set-Cookie');
      if (set) cookie = set.split(';')[0];
      return res;
    };
    const call = async (method, path, body) => {
      const res = await raw('/api/' + path, { method, body: body && JSON.stringify(body) });
      return { status: res.status, ...await res.json() };
    };
    return { raw, call, join: (name, code = 'test-code') => call('POST', 'join', { name, code }), get cookie() { return cookie; } };
  }
  return { db, browser, settle: () => Promise.all(later.splice(0)) };
}
