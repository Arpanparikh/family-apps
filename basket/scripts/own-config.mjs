// The ID of your own database isn't kept in git. Setup writes it, with the rest of wrangler.jsonc, in a file
// that git ignores, and everything that works with the online app uses that file.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const OWN = 'wrangler.own.jsonc';
const NO_ID = '00000000-0000-0000-0000-000000000000';
const idIn = (file) => (existsSync(file) && readFileSync(file, 'utf8').match(/"database_id":\s*"([0-9a-f-]{36})"/)?.[1]) || NO_ID;

// The ID that's known in this folder, or ''
export function knownId(root) {
  const id = [OWN, 'wrangler.jsonc'].map((f) => idIn(path.join(root, f))).find((x) => x !== NO_ID);
  return id || '';
}

// Written again every time, so changes in wrangler.jsonc count
export function writeOwn(root, id) {
  const text = readFileSync(path.join(root, 'wrangler.jsonc'), 'utf8').replace(/("database_id":\s*")[0-9a-f-]{36}"/, `$1${id}"`);
  writeFileSync(path.join(root, OWN), `// Made by setup from wrangler.jsonc, with the ID of your database. Change wrangler.jsonc instead.\n${text}`);
}
