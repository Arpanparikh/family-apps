// Cloudflare's database, in memory
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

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
