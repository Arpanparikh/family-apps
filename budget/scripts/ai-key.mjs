// Puts your Gemini key in your online app (npm run ai), after checking that it works.
//   npm run ai              for the online app
//   npm run ai -- --local   for trying it on this computer (npm run dev)
//   npm run ai -- --off     take the key away again

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { MODELS, askGemini } from '../src/gemini.js';

export async function checkKey(key, example) {
  const fail = (status, message) => new Error(message);
  return askGemini({ key, fail, ...example });
}

export async function setKey({ root, local, ask, say, wrangler, example }) {
  say('\nGet a free key at https://aistudio.google.com (sign in, then "Get API key").');
  say('On the free plan, Google may use what you send to improve its products, and people may read it.');
  say("Don't turn on billing for that Google project if you want it to stay free.\n");
  const key = (await ask('Paste your Gemini key: ')).replace(/["'\s]/g, '');
  if (!key) return say('Nothing changed.');
  say(`\nTrying it with: "${example.text.split('\n').at(-1)}"`);
  let answer;
  try { answer = await checkKey(key, example); } catch (err) { return say(`\nThat didn't work: ${err.message}\nNothing was changed.\n`); }
  say(`It works. ${MODELS[0]} answered:\n${example.show(answer)}\n`);
  if (local) writeFileSync(path.join(root, '.dev.vars'), `GEMINI_KEY=${key}\n`, { mode: 0o600 });
  else wrangler(['secret', 'put', 'GEMINI_KEY'], { input: `${key}\n` });
  say(local ? 'Saved for this computer. Start the app with "npm run dev".\n' : 'Saved. Now turn it on in the app, on each device that wants it: Settings, AI help.\n');
}
