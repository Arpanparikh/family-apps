// The app's files are loaded one after the other. A file that uses something from a later one too early
// would keep the whole app from opening.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const read = (f) => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');

test('all files load in the order of index.html', () => {
  const files = [...read('index.html').matchAll(/<script src="\/([\w.-]+)"><\/script>/g)].map((m) => m[1]);
  assert.ok(files.includes('app.js') && files.includes('ai.js'));
  const page = { addEventListener() {} };
  const context = vm.createContext({
    localStorage: { getItem: () => null }, document: page, navigator: { userAgent: '' }, addEventListener() {}, console, setTimeout, location: {},
  });
  context.window = context;
  for (const f of files) assert.doesNotThrow(() => vm.runInContext(read(f), context, { filename: f }), f);
});
