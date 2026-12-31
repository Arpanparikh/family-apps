// Basket on Cloudflare. The app itself (the public folder) is served by Cloudflare directly;
// this code only answers /api/ requests.

import '../public/version.js';
import app from '../package.json' with { type: 'json' };
import { HttpError, str } from '../public/rules.js';
import { createAi } from './ai.js';
import { createAuth } from './auth.js';
import { createNotices } from './notices.js';
import { applyChanges, readAll, readRecent, readSince, readTrips } from './store.js';

const MAX_BODY = 1024 * 1024;
const MAX_FILES = 1700 * 1024; // receipts for Gemini
const MAX_CHANGES = 200;

async function readBody(request, max = MAX_BODY) {
  if (Number(request.headers.get('Content-Length')) > max) throw new HttpError(413, 'Request too large');
  const text = await request.text();
  if (text.length > max) throw new HttpError(413, 'Request too large');
  if (!text) return {};
  let body;
  try { body = JSON.parse(text); } catch { throw new HttpError(400, 'Invalid JSON'); }
  return body && typeof body === 'object' ? body : {};
}

const versionOf = (v) => (/^\d{1,15}$/.test(v ?? '') ? Number(v) : undefined);

// What phones send: a list of changes, each with its own id
function readChanges({ changes }) {
  const ok = Array.isArray(changes) && changes.length && changes.length <= MAX_CHANGES
    && changes.every((c) => c && /^[0-9a-f-]{36}$/.test(c.id) && c.body && typeof c.body === 'object')
    && new Set(changes.map((c) => c.id)).size === changes.length;
  if (!ok) throw new HttpError(400, 'Invalid changes');
  return changes.map(({ id, at, method, resource, itemId, body, v }) => ({ id, at, method, resource, itemId, body, v }));
}

async function handleApi(request, env, url, headers, later) {
  const method = request.method;
  const [, resource, itemId, targetId] = url.pathname.split('/').filter(Boolean); // api / resource / id
  const auth = createAuth(env.DB, request, headers);
  const notices = createNotices(env.DB);

  if (resource === 'join' && method === 'POST') {
    const body = await readBody(request);
    const name = str(body.name, 40);
    if (!name) throw new HttpError(400, 'Please enter your name');
    const joined = await auth.join({ name, invite: str(body.invite), code: str(body.code) });
    later(notices.joined(joined));
    return [201, { name }];
  }

  // Everything below is only for devices that have joined
  const device = await auth.identify();
  if (!device) throw new HttpError(401, 'This device has not joined yet');

  const route = [method, resource, itemId].filter(Boolean).join(' ');
  switch (route) {
    case 'GET state': {
      // Phones ask every few seconds; usually nothing changed and this is all they need
      // ("v" is from before version 1.5, when the answer was always everything)
      const since = versionOf(url.searchParams.get('since'));
      if ((since ?? versionOf(url.searchParams.get('v'))) === device.version) return [200, { version: device.version }];
      const recent = url.searchParams.has('recent'); // apps from version 1.6 load older purchases when needed
      if (since !== undefined) return [200, await readSince(env.DB, since, recent)];
      return [200, recent ? await readRecent(env.DB) : await readAll(env.DB)];
    }
    case 'GET trips':
      return [200, { trips: await readTrips(env.DB, (url.searchParams.get('ids') || '').split(',').filter(Boolean)) }];
    case 'POST changes': {
      const body = await readBody(request);
      return [200, await applyChanges(env.DB, readChanges(body), device.name, { since: versionOf(body.since), recent: Boolean(body.recent), deviceId: device.id })];
    }
    case 'POST going':
      return [200, await notices.going(device, str((await readBody(request)).store, 80))];
    case 'GET ai':
      return [200, { ready: createAi(env).ready }];
    case 'POST ai items':
      return [200, await createAi(env).items(await readBody(request))];
    case 'POST ai question':
      return [200, await createAi(env).question(await readBody(request))];
    case 'POST ai month':
      return [200, await createAi(env).month(await readBody(request))];
    case 'POST ai receipt':
      return [200, await createAi(env).receipt(await readBody(request, MAX_FILES))];
    case 'GET push':
      return [200, await notices.status(device)];
    case 'POST push':
      await notices.turnOn(device, await readBody(request), url.origin);
      return [200, {}];
    case 'PATCH push':
      await notices.change(device, await readBody(request));
      return [200, {}];
    case 'DELETE push':
      await notices.turnOff(device);
      return [200, {}];
    case 'POST push test':
      await notices.test(device);
      return [200, {}];
    case 'GET session':
      auth.renew();
      return [200, { name: device.name, appVersion: app.version }];
    case 'PATCH session': {
      const name = str((await readBody(request)).name, 40);
      if (!name) throw new HttpError(400, 'Please enter your name');
      await auth.rename(device, name);
      return [200, { name }];
    }
    case 'DELETE session':
      await auth.leave(device);
      return [200, {}];
    case 'GET family':
      return [200, await auth.family(device)];
    case 'POST family code':
      await auth.newFamilyCode();
      return [200, await auth.family(device)];
    case 'POST family invite':
      return [201, await auth.createInvite()];
    case 'DELETE family devices':
      if (targetId === device.id) throw new HttpError(400, 'Use "Sign out" for this device');
      await auth.removeDevice(targetId || '');
      return [200, await auth.family(device)];
  }

  // One change at a time: apps from before version 1.4 that are still open
  if (method === 'GET' || !['settings', 'stores', 'items', 'trips'].includes(resource)) throw new HttpError(404, 'Not found');
  const body = await readBody(request);
  const { results: [result], state } = await applyChanges(env.DB, [{ id: crypto.randomUUID(), method, resource, itemId, body }], device.name, { deviceId: device.id });
  if (result.error) throw new HttpError(result.status, result.error);
  return [result.status, state];
}

export default {
  async fetch(request, env, ctx) {
    // notifications are sent after the answer, and a problem with them never gets in the way
    const later = (work) => ctx.waitUntil(work.catch((err) => console.error(err)));
    const url = new URL(request.url);
    const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Version': globalThis.VERSION });
    if (!url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404, headers });
    try {
      const [status, data] = await handleApi(request, env, url, headers, later);
      return Response.json(data, { status, headers });
    } catch (err) {
      if (!err.status) console.error(err);
      return Response.json({ error: err.status ? err.message : 'Server error' }, { status: err.status || 500, headers });
    }
  },
  async scheduled(event, env) {
    await createNotices(env.DB).minute(new Date(event.scheduledTime));
  },
};
