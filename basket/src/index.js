// Basket on Cloudflare. The app itself (the public folder) is served by Cloudflare directly;
// this code only answers /api/ requests.

import { version as appVersion } from '../package.json';
import { HttpError, change, str } from './basket.js';
import { createAuth } from './auth.js';
import { readAll, update } from './store.js';

const MAX_BODY = 200 * 1024;

async function readBody(request) {
  if (Number(request.headers.get('Content-Length')) > MAX_BODY) throw new HttpError(413, 'Request too large');
  const text = await request.text();
  if (text.length > MAX_BODY) throw new HttpError(413, 'Request too large');
  if (!text) return {};
  let body;
  try { body = JSON.parse(text); } catch { throw new HttpError(400, 'Invalid JSON'); }
  return body && typeof body === 'object' ? body : {};
}

async function handleApi(request, env, url, headers) {
  const method = request.method;
  const [, resource, itemId, targetId] = url.pathname.split('/').filter(Boolean); // api / resource / id
  const auth = createAuth(env.DB, request, headers);

  if (resource === 'join' && method === 'POST') {
    const body = await readBody(request);
    const name = str(body.name, 40);
    if (!name) throw new HttpError(400, 'Please enter your name');
    await auth.join({ name, invite: str(body.invite), code: str(body.code) });
    return [201, { name }];
  }

  // Everything below is only for devices that have joined
  const device = await auth.identify();
  if (!device) throw new HttpError(401, 'This device has not joined yet');

  const route = [method, resource, itemId].filter(Boolean).join(' ');
  switch (route) {
    case 'GET state':
      // Phones ask every few seconds; usually nothing changed and this is all they need
      if (url.searchParams.get('v') === String(device.version)) return [200, { version: device.version }];
      return [200, await readAll(env.DB)];
    case 'GET session':
      auth.renew();
      return [200, { name: device.name, appVersion }];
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

  if (method === 'GET' || !['settings', 'stores', 'items', 'trips'].includes(resource)) throw new HttpError(404, 'Not found');
  const body = await readBody(request);
  const { status, db } = await update(env.DB, (data) => change(data, { method, resource, itemId, body, by: device.name }));
  return [status, db];
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    if (!url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404, headers });
    try {
      const [status, data] = await handleApi(request, env, url, headers);
      return Response.json(data, { status, headers });
    } catch (err) {
      if (!err.status) console.error(err);
      return Response.json({ error: err.status ? err.message : 'Server error' }, { status: err.status || 500, headers });
    }
  },
};
