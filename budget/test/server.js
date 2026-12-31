// The whole server with a database in memory, and browsers that remember their cookie
import worker from '../src/index.js';
import { newDb } from './db.js';

export function newServer(env = {}) {
  const db = newDb(), later = [];
  function browser(ip = '1.2.3.4') {
    let cookie = '';
    const raw = async (path, { method = 'GET', body } = {}) => {
      const headers = { 'CF-Connecting-IP': ip, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) };
      const res = await worker.fetch(new Request(`https://budget.example${path}`, { method, body, headers }), { DB: db, ...env }, { waitUntil: (p) => later.push(p) });
      const set = res.headers.get('Set-Cookie');
      if (set) cookie = set.split(';')[0];
      return res;
    };
    const call = async (path, body) => {
      const res = await raw(`/api/${path}`, body ? { method: 'POST', body: JSON.stringify(body) } : {});
      return { status: res.status, ...await res.json() };
    };
    return {
      raw, call, join: (name, code = 'TEST-CODE') => call('join', { name, code }),
      async change(op, values = {}, today = day(0)) {
        const r = await call('change', { op, today, ...values });
        if (r.status !== 200) throw new Error(r.error);
        return r;
      },
    };
  }
  return { db, browser, settle: async () => { while (later.length) await Promise.all(later.splice(0)); } };
}
export const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
export const uuid = () => crypto.randomUUID();
export const expense = (amount, more) => ({ id: uuid(), kind: 'expense', amount, category_id: 'c-groceries', date: day(0), note: '', calc: '', ...more });
