// Puts Basket online (npm run setup). Safe to run again: it continues where it stopped,
// and publishes your latest changes.
//
//   npm run setup    sign in, create the database, copy your laptop's data, publish
//   npm run code     show the family code
//   npm run backup   save a copy of the online data in the backups folder
//   npm run dev      try Basket on this computer with a practice database

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { newCode } from '../src/auth.js';
import { importSql } from './import-data.mjs';
import { AI_EXAMPLE } from '../src/ai.js';
import { setKey } from './ai-key.mjs';
import { OWN, knownId, writeOwn } from './own-config.mjs';
import { stamp } from './version.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const WRANGLER = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
let config = []; // which settings file to use; the practice version uses the normal one
const args = process.argv.slice(2);
const local = args.includes('--local');
const where = local ? '--local' : '--remote';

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
  const start = text.search(/^[[{]/m);
  try { return JSON.parse(text.slice(start)); } catch { return stop(`Unexpected answer from Cloudflare:\n${text}`); }
}

const query = (sql) => json(wrangler(['d1', 'execute', 'basket', where, '--json', '--command', sql]))[0].results;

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
    const find = () => json(wrangler(['d1', 'list', '--json'])).find((d) => d.name === 'basket')?.uuid;
    id = find();
    if (!id && !create) stop('It isn\'t online yet. Run "npm run setup" first.');
    if (!id) {
      wrangler(['d1', 'create', 'basket']);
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
  wrangler(['d1', 'migrations', 'apply', 'basket', where], { env: { CI: '1' } });
  query(`INSERT OR IGNORE INTO family (id, version, code) VALUES (1, 1, '${newCode()}')`);
  say('Done.');
}

async function copyData() {
  const [{ n }] = query('SELECT (SELECT COUNT(*) FROM items) + (SELECT COUNT(*) FROM trips) AS n');
  if (n) return; // already in use: never overwrite it
  // the laptop version was a folder called "basket", next to this repository
  let file = path.join(ROOT, '..', '..', 'basket', 'data', 'db.json');
  step("Copying your laptop's list and history");
  if (existsSync(file)) {
    if (/^n/i.test(await ask(`Found ${path.normalize(file)}\nCopy it to the online Basket? (Y/n) `))) return;
  } else {
    file = (await ask('Where is the db.json of your laptop version (in its "data" folder)?\nPaste the full path, or press Enter to start empty: ')).replace(/^"|"$/g, '');
    if (!file) return;
    if (!existsSync(file)) stop(`There is no file at ${file}`);
  }
  let data;
  try { data = JSON.parse(readFileSync(file, 'utf8')); } catch { stop(`${file} can't be read.`); }
  const { sql, items, trips } = importSql(data);
  const dir = mkdtempSync(path.join(tmpdir(), 'basket-'));
  try {
    writeFileSync(path.join(dir, 'import.sql'), sql, { mode: 0o600 });
    wrangler(['d1', 'execute', 'basket', where, '--yes', '--file', path.join(dir, 'import.sql')]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const [now] = query('SELECT (SELECT COUNT(*) FROM items) AS items, (SELECT COUNT(*) FROM trips) AS trips');
  if (now.items !== items || now.trips !== trips) stop(`Only ${now.items} of ${items} items and ${now.trips} of ${trips} purchases were copied.`);
  say(`Copied ${items} items on the list and ${trips} purchases. Your laptop's own copy is unchanged.`);
}

function publish() {
  step('Putting Basket online');
  say('If it asks for a "workers.dev subdomain", choose a short name: it becomes part of your address.\n');
  const dir = mkdtempSync(path.join(tmpdir(), 'basket-'));
  const out = path.join(dir, 'out.json');
  let address = '';
  stamp(ROOT);
  try {
    wrangler(['deploy'], { show: true, env: { WRANGLER_OUTPUT_FILE_PATH: out } });
    if (existsSync(out)) address = readFileSync(out, 'utf8').match(/https:\/\/[\w.-]+\.workers\.dev/)?.[0] || '';
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return address;
}

function familyCode() {
  const row = query('SELECT code FROM family WHERE id = 1')[0];
  if (!row) stop('Basket is not set up yet. Run "npm run setup" first.');
  return `${row.code.slice(0, 4)}-${row.code.slice(4)}`;
}

if (!existsSync(WRANGLER)) stop('Run "npm install" first.');

if (args.includes('--code')) {
  if (!local) connect();
  say(`\nFamily code: ${familyCode()}\n`);
} else if (args.includes('--ai')) {
  if (!local) connect();
  if (args.includes('--off')) {
    wrangler(['secret', 'delete', 'GEMINI_KEY'], { input: 'y\n' });
    say('\nThe key is gone. AI is off for everyone.\n');
  } else {
    await setKey({ root: ROOT, local, ask, say, wrangler, example: { ...AI_EXAMPLE, show: (r) => r.items.map((i) => `  - ${i.name} ${i.qty} (${i.category})`).join('\n') } });
  }
} else if (args.includes('--backup')) {
  if (!local) connect();
  mkdirSync(path.join(ROOT, 'backups'), { recursive: true });
  const file = path.join('backups', `basket-${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.sql`);
  wrangler(['d1', 'export', 'basket', where, '--output', file]);
  say(`\nSaved ${file}. Keep it private: it contains your history and the family code.\n`);
} else if (local) {
  prepareDatabase();
  if (args.includes('--copy')) await copyData();
  say(`\nPractice family code: ${familyCode()}\n`);
  if (!args.includes('--no-start')) wrangler(['dev', '--port', process.env.PORT || '8787'], { show: true });
} else {
  signIn();
  connect({ create: true });
  prepareDatabase();
  await copyData();
  const address = publish();
  say('\n----------------------------------------');
  say('  Basket is online!');
  say(`\n  Address:      ${address || 'the https://...workers.dev line above'}`);
  say(`  Family code:  ${familyCode()}`);
  say('\n  Open the address on each phone and enter the code once,');
  say('  or send an invite link from Settings.');
  say('  (A brand new address can take a few minutes to start working.)');
  say('----------------------------------------\n');
}
