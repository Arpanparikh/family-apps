// Publishing: every version gets its own stamp, and the app can open without a connection

import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { makeStamp } from '../scripts/version.mjs';
import { newServer } from './server.js';

const ROOT = path.join(import.meta.dirname, '..'), read = (f) => readFileSync(path.join(ROOT, f), 'utf8');

test('the stamp changes with the app, and only then', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'stamp-'));
  try {
    for (const d of ['public', 'src']) cpSync(path.join(ROOT, d), path.join(dir, d), { recursive: true, filter: (f) => !f.includes('vendor') });
    const before = makeStamp(dir);
    assert.match(before, /^[0-9a-f]{12}$/);
    writeFileSync(path.join(dir, 'public', 'version.js'), 'something else');
    assert.equal(makeStamp(dir), before);
    writeFileSync(path.join(dir, 'public', 'app.js'), `${read('public/app.js')}\n`);
    assert.notEqual(makeStamp(dir), before);
  } finally { rmSync(dir, { recursive: true }); }
});

test('every answer tells which version is online', async () => {
  const res = await newServer().browser().raw('/api/state');
  assert.deepEqual([res.status, res.headers.get('X-Version')], [401, globalThis.VERSION]);
  assert.match(read('public/version.js'), /VERSION = 'dev'/); // never keep a stamp in this folder
});

test('everything the app needs is saved for opening without a connection', () => {
  const shell = [...read('public/sw.js').match(/SHELL = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  for (const f of shell) assert.ok(f === '/' || existsSync(path.join(ROOT, 'public', f)), f);
  const scripts = readdirSync(path.join(ROOT, 'public')).filter((f) => /\.(js|css)$/.test(f) && f !== 'sw.js');
  assert.deepEqual(scripts.filter((f) => !shell.includes(`/${f}`)), []);
});
