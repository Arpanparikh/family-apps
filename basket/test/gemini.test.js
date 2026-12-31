// Talking to Gemini, with a stand-in for Google

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MODELS, amount, askGemini, createGemini, pastDate, shape, TEXT } from '../src/gemini.js';
import { newDb } from './db.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const good = (value, more) => Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'thinking about it', thought: true }, { text: JSON.stringify(value) }] }, ...more }] });
const bad = (status, message = '', kind = '') => Response.json({ error: { message, status: kind } }, { status });
// `answers` are given one by one
function google(t, ...answers) {
  const asked = [];
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async (url, o) => {
    asked.push({ url, key: o.headers['x-goog-api-key'], body: o.body && JSON.parse(o.body) });
    const a = answers.shift();
    if (a instanceof Error) throw a;
    return a;
  });
  return asked;
}
const ask = (more) => askGemini({ key: 'secret', system: 'Rules', text: 'Hello', schema: shape({ a: TEXT }), fail, ...more });

test('asks in the way Google expects, and leaves out what it was thinking', async (t) => {
  const asked = google(t, good({ a: 'x' }));
  assert.deepEqual(await ask({ files: [{ type: 'image/jpeg', data: 'AAAA' }] }), { a: 'x' });
  const [{ url, key, body }] = asked;
  assert.equal(url, `https://generativelanguage.googleapis.com/v1beta/models/${MODELS[0]}:generateContent`);
  assert.ok(key === 'secret' && !url.includes('secret'));
  assert.deepEqual(body.contents, [{ role: 'user', parts: [{ inlineData: { mimeType: 'image/jpeg', data: 'AAAA' } }, { text: 'Hello' }] }]);
  assert.equal(body.systemInstruction.parts[0].text, 'Rules');
  assert.deepEqual(body.generationConfig.responseJsonSchema, { type: 'object', properties: { a: { type: 'string' } }, required: ['a'], additionalProperties: false });
});

test('tries the second model when the first is used up, busy, gone or silent', async (t) => {
  for (const first of [bad(429), bad(503), bad(404), new Error('timeout')]) {
    const asked = google(t, first, good({ a: 'y' }));
    assert.deepEqual(await ask(), { a: 'y' });
    assert.deepEqual(asked.map((x) => x.url.match(/models\/(.*):/)[1]), MODELS);
    t.mock.restoreAll();
  }
});

test('when Google knows neither name, its own list is used: the newest ordinary one first', async (t) => {
  const can = (name, ...how) => ({ name: `models/${name}`, supportedGenerationMethods: how.length ? how : ['generateContent'] });
  const list = () => Response.json({ models: [can('gemini-2.5-flash'), can('gemini-3.8-flash-lite'), can('gemini-3.10-flash', 'embed'), can('gemini-3.8-flash'), can('gemini-9-flash-preview'), can('gemini-3.8-flash-tts'), can('gemini-pro-latest'), can('gemma-4-31b-it')] });
  let asked = google(t, bad(404), bad(404), list(), bad(503), good({ a: 'w' })), used = '';
  assert.deepEqual(await ask({ onModel: (m) => { used = m; } }), { a: 'w' });
  assert.deepEqual([asked[2].url.split('/v1beta/')[1], asked[2].key, asked[3].url.match(/models\/(.*):/)[1], used], ['models?pageSize=1000', 'secret', 'gemini-3.8-flash', 'gemini-3.8-flash-lite']);
  t.mock.restoreAll();
  google(t, bad(404), bad(404), Response.json({}));
  await assert.rejects(ask(), /doesn't offer a Gemini model/);
});

test('a model that can not be told how long to think is asked without', async (t) => {
  const asked = google(t, bad(400, 'Thinking level is not supported'), good({ a: 'z' }));
  assert.deepEqual(await ask(), { a: 'z' });
  assert.deepEqual(asked.map((x) => 'thinkingConfig' in x.body.generationConfig), [true, false]);
});

test('every problem gives a message people understand, without the key', async (t) => {
  const cases = [
    [[bad(429), bad(429)], 429, /free amount/], [[bad(400, 'API key not valid')], 502, /key/], [[bad(403, 'x', 'PERMISSION_DENIED')], 502, /key/], [[bad(400, 'User location is not supported')], 502, /where your app/],
    [[bad(400, 'other')], 502, /couldn't do this/], [[bad(500), new Error('no')], 502, /isn't answering/], [[good({}, { finishReason: 'MAX_TOKENS' })], 422, /too much/],
    [[Response.json({ promptFeedback: { blockReason: 'SAFETY' } })], 422, /couldn't make/], [[Response.json({ candidates: [{ content: { parts: [{ text: 'Sure! {' }] } }] })], 422, /couldn't make/], [[new Response('<html>')], 422, /couldn't make/],
  ];
  for (const [answers, status, message] of cases) {
    google(t, ...answers);
    await assert.rejects(ask(), (e) => e.status === status && message.test(e.message) && !e.message.includes('secret'), String(message));
    t.mock.restoreAll();
  }
});

test('100 requests a day, and again tomorrow', async (t) => {
  const db = newDb(), g = createGemini({ db, key: 'k', fail });
  t.mock.method(globalThis, 'fetch', async () => good({ a: '' }));
  const results = await Promise.allSettled(Array.from({ length: 104 }, () => g.ask({ system: '', text: 'x', schema: {} })));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 100);
  t.mock.method(Date.prototype, 'toISOString', () => '2099-01-01T00:00:00.000Z');
  await g.ask({ system: '', text: 'x', schema: {} });
  const none = createGemini({ db, key: '', fail });
  assert.equal(none.ready, false);
  await assert.rejects(none.ask({}), (e) => e.status === 503);
});

test('only pictures and PDFs, and not too big', () => {
  const g = createGemini({ db: null, key: 'k', fail }), file = (type, data) => [{ type, data, extra: 1 }];
  assert.deepEqual(g.readFiles(file('image/jpeg', 'AAA=')), [{ type: 'image/jpeg', data: 'AAA=' }]);
  for (const wrong of [undefined, [], 'x', file('text/html', 'AAAA'), file('image/jpeg', ''), file('image/jpeg', 'a"b'), file('image/jpeg', 5), [null]]) assert.throws(() => g.readFiles(wrong), (e) => e.status === 400);
  assert.throws(() => g.readFiles(file('image/png', 'A'.repeat(1700000))), (e) => e.status === 413);
});

test('strange numbers and dates are not believed', () => {
  assert.deepEqual([3.999, -2, '5', NaN, Infinity, 1e9, null].map(amount), [4, -2, null, null, null, null, null]);
  assert.deepEqual(['2026-02-03', '2026-02-30', '2999-01-01', '0001-01-01', '03/02/2026', 5].map(pastDate), ['2026-02-03', '', '', '', '', '']);
});
