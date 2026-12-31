// Puts the budget online (npm run setup). Safe to run again: it continues where it
// stopped, never touches your data, and publishes the latest version of the app.
//
//   npm run setup    sign in, create the database, publish
//   npm run code     show the budget code
//   npm run backup   save a copy of the online data in the backups folder
//   npm run dev      try it on this computer with a practice budget

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { newCode, prettyCode } from '../src/auth.js';
import { AI_EXAMPLE } from '../src/ai.js';
import { setKey } from './ai-key.mjs';
import { OWN, knownId, writeOwn } from './own-config.mjs';
import { stamp } from './version.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const WRANGLER = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const DB = 'budget-app';
let config = []; // which settings file to use; the practice version uses the normal one
const args = process.argv.slice(2);
const local = args.includes('--local');
const where = local ? '--local' : '--remote';
const port = process.env.PORT || '8788';

const say = (text = '') => console.log(text);
const step = (text) => say(`\n> ${text}`);
function stop(text) { say(`\nStopped: ${text}\n`); process.exit(1); }

// Run Cloudflare's tool. `show` lets it talk to you directly (questions, progress).
function wrangler(params, { show = false, env = {}, allowFail = false, input = undefined } = {}) {
  const r = spawnSync(process.execPath, [WRANGLER, ...params, ...config], {
    cwd: ROOT, encoding: 'utf8', input, stdio: show ? 'inherit' : [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_HIDE_BANNER: 'true', ...env },
  });
  if (r.status !== 0 && !allowFail) stop(`"wrangler ${params.slice(0, 3).join(' ')}" didn't work.\n${show ? '' : (r.stderr || '') + (r.stdout || '')}`);
  return `${r.stdout || ''}`;
}

// Cloudflare's tool may print notes around the JSON
function json(text) {
  try { return JSON.parse(text.slice(text.search(/^[[{]/m))); } catch { return stop(`Unexpected answer from Cloudflare:\n${text}`); }
}
const query = (sql) => json(wrangler(['d1', 'execute', DB, where, '--json', '--command', sql]))[0].results;

async function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(question)).trim();
  rl.close();
  return answer;
}

function signIn() {
  step('Signing in to Cloudflare');
  const signedIn = () => !/not authenticated|not logged in/i.test(wrangler(['whoami'], { allowFail: true }));
  if (!signedIn()) {
    say('Your browser opens now. Sign in there and choose "Allow".');
    wrangler(['login'], { show: true });
    if (!signedIn()) stop('You are not signed in yet. Run this again when you are.');
  }
  say('Signed in.');
}

// Find your database in Cloudflare by its name. `create` makes it if it isn't there yet.
function connect({ create = false } = {}) {
  let id = knownId(ROOT);
  if (!id) {
    if (!create) signIn();
    step('Looking for your database');
    const find = () => json(wrangler(['d1', 'list', '--json'])).find((d) => d.name === DB)?.uuid;
    id = find();
    if (!id && !create) stop('It isn\'t online yet. Run "npm run setup" first.');
    if (!id) {
      wrangler(['d1', 'create', DB]);
      id = find();
    }
    if (!id) stop('The database could not be created.');
    say('Database ready.');
  }
  writeOwn(ROOT, id);
  config = ['--config', OWN];
}

function prepareDatabase() {
  step('Preparing the database');
  wrangler(['d1', 'migrations', 'apply', DB, where], { env: { CI: '1' } });
  query('INSERT OR IGNORE INTO household (id, version) VALUES (1, 1)');
  query(`UPDATE household SET code = '${newCode()}' WHERE code = ''`);
  say('Done.');
}

function publish() {
  step('Putting the budget online');
  say('If it asks for a "workers.dev subdomain", choose a short name: it becomes part of your address.\n');
  const dir = mkdtempSync(path.join(tmpdir(), 'budget-')), out = path.join(dir, 'out.json');
  stamp(ROOT);
  try {
    wrangler(['deploy'], { show: true, env: { WRANGLER_OUTPUT_FILE_PATH: out } });
    return (existsSync(out) && readFileSync(out, 'utf8').match(/https:\/\/[\w.-]+\.workers\.dev/)?.[0]) || '';
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function budgetCode() {
  const row = query('SELECT code FROM household')[0];
  if (!row?.code) stop('The budget is not set up yet. Run "npm run setup" first.');
  return prettyCode(row.code);
}

if (!existsSync(WRANGLER)) stop('Run "npm install" first.');

if (args.includes('--code')) {
  if (!local) connect();
  say(`\nBudget code: ${budgetCode()}\n`);
} else if (args.includes('--ai')) {
  if (!local) connect();
  if (args.includes('--off')) {
    wrangler(['secret', 'delete', 'GEMINI_KEY'], { input: 'y\n' });
    say('\nThe key is gone. AI is off for everyone.\n');
  } else {
    await setKey({ root: ROOT, local, ask, say, wrangler, example: { ...AI_EXAMPLE, show: (r) => r.transactions.map((t) => `  - ${t.note}: ${t.amount} (${t.category}, ${t.date})`).join('\n') } });
  }
} else if (args.includes('--backup')) {
  if (!local) connect();
  mkdirSync(path.join(ROOT, 'backups'), { recursive: true });
  const file = path.join('backups', `budget-${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.sql`);
  wrangler(['d1', 'export', DB, where, '--output', file]);
  say(`\nSaved ${file}. Keep it private: it contains all your data.\n`);
} else if (local) {
  prepareDatabase();
  say(`\nPractice budget: http://localhost:${port}\nPractice code:   ${budgetCode()}\n`);
  if (!args.includes('--no-start')) wrangler(['dev', '--port', port], { show: true });
} else {
  signIn();
  connect({ create: true });
  prepareDatabase();
  const address = publish();
  say('\n----------------------------------------');
  say('  Your budget is online!');
  say(`\n  Address:  ${address || 'the https://...workers.dev line above'}`);
  say(`  Code:     ${budgetCode()}`);
  say('\n  Open the address on each phone and enter the code once.');
  say('\n  (A brand new address can take a few minutes to start working.)');
  say('----------------------------------------\n');
}
