// Each app is published separately, so each has its own copy of these files. They have to stay the same:
// after changing one, copy it to the other app.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (app, file) => readFileSync(new URL(`../${app}/${file}`, import.meta.url), 'utf8');

for (const file of ['public/lock.js', 'public/ai-files.js', 'src/push.js', 'src/gemini.js', 'scripts/ai-key.mjs', 'test/gemini.test.js', 'scripts/version.mjs', 'scripts/own-config.mjs', 'test/lock.test.js', 'test/version.test.js']) {
  test(`${file} is the same in both apps`, () => {
    assert.ok(read('basket', file) === read('budget', file), `basket/${file} and budget/${file} are different. Copy the right one to the other app.`);
  });
}

test('the apps keep their own name and database in Cloudflare', () => {
  // another name would make a new, empty app instead of updating the one you use
  for (const [app, name, db] of [['basket', 'basket', 'basket'], ['budget', 'budget-app', 'budget-app']]) {
    const config = read(app, 'wrangler.jsonc');
    assert.match(config, new RegExp(`^  "name": "${name}"`, 'm'));
    assert.match(config, new RegExp(`"database_name": "${db}"`));
    assert.match(config, /"crons"/);
    // this repository is public: the ID of your database stays in wrangler.own.jsonc
    assert.match(config, /"database_id": "00000000-0000-0000-0000-000000000000"/);
  }
});
