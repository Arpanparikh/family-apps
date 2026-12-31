// The whole server with a database in memory, and browsers that remember their cookie
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/index.js';

export function newDb() {
  const sql = new DatabaseSync(':memory:'), dir = new URL('../migrations/', import.meta.url), scans = [];
  for (const f of readdirSync(dir).sort()) sql.exec(readFileSync(new URL(f, dir), 'utf8'));
  sql.exec("INSERT OR IGNORE INTO household (id, version) VALUES (1, 1); UPDATE household SET code = 'TESTCODE'");
  const now = (text, args) => {
    // Tables that were read from start to end. The free plan counts every row, so that matters for big ones.
    // LIMIT only helps when it doesn't have to sort first.
    const plan = sql.prepare(`EXPLAIN QUERY PLAN ${text}`).all(...args).map((r) => r.detail), all = !/LIMIT/.test(text) || plan.some((d) => d.includes('TEMP B-TREE'));
    for (const detail of plan) {
      const table = /^SCAN (\w+)/.exec(detail)?.[1];
      if (table && all) scans.push(table);
    }
    const before = sql.prepare('SELECT total_changes() AS n').get().n, results = sql.prepare(text).all(...args);
    return { results, meta: { changes: sql.prepare('SELECT total_changes() AS n').get().n - before } };
  };
  const prepare = (text) => ({
    args: [],
    bind(...args) { return { ...this, args }; },
    now() { return now(text, this.args); },
    async run() { return this.now(); },
    async all() { return this.now(); },
    async first() { return this.now().results[0] ?? null; },
  });
  return {
    prepare, scans, exec: (text) => sql.exec(text), rows: (text) => sql.prepare(text).all().map((r) => ({ ...r })),
    async batch(list) {
      sql.exec('BEGIN');
      try { const out = list.map((s) => s.now()); sql.exec('COMMIT'); return out; } catch (e) { sql.exec('ROLLBACK'); throw e; }
    },
  };
}

export function newServer() {
  const db = newDb(), later = [];
  function browser(ip = '1.2.3.4') {
    let cookie = '';
    const raw = async (path, { method = 'GET', body } = {}) => {
      const headers = { 'CF-Connecting-IP': ip, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) };
      const res = await worker.fetch(new Request(`https://budget.example${path}`, { method, body, headers }), { DB: db }, { waitUntil: (p) => later.push(p) });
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
