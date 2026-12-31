// The server: answers /api/... requests. The app's own files are in public/

import '../public/version.js';
import { createAi } from './ai.js';
import { createAuth } from './auth.js';
import { OPS, createBudget, localDay } from './budget.js';
import { HttpError } from './http.js';
import { createNotices } from './notices.js';

async function readBody(request, max = 100000) {
  // other websites can't send JSON to us on your behalf
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) throw new HttpError(415, 'Not understood.');
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) throw new HttpError(403, 'Not allowed.');
  const text = await request.text();
  if (text.length > max) throw new HttpError(413, 'Too much at once.');
  try {
    const body = JSON.parse(text);
    if (body && typeof body === 'object') return body;
  } catch { /* below */ }
  throw new HttpError(400, 'Not understood.');
}

async function handle(request, env, headers, later) {
  const db = env.DB;
  const url = new URL(request.url), route = `${request.method} ${url.pathname}`;
  const auth = createAuth(db, request, headers);

  if (route === 'POST /api/enter') return auth.enter(await readBody(request));
  if (route === 'POST /api/join') return auth.join(await readBody(request));

  const me = await auth.identify();
  if (!me) throw new HttpError(401, 'Sign in first.');
  const budget = createBudget(db, me), notices = createNotices(db);

  if (route === 'GET /api/state') {
    const day = localDay(url.searchParams.get('today')), added = await budget.runRepeats(day);
    if (added) later(notices.checkLimits(day));
    const since = url.searchParams.get('since'), has = since ?? url.searchParams.get('version');
    if (!added && has === String(me.version)) return { same: true };
    // without "since" it's an app from before version 1.1
    return since === null ? budget.state() : budget.news(/^\d{1,15}$/.test(since) ? Number(since) : null, day);
  }
  if (route === 'GET /api/transactions') return budget.older(Object.fromEntries(url.searchParams));
  if (route === 'GET /api/ai') return { ready: createAi(env).ready };
  if (route === 'POST /api/ai-question') return createAi(env).question(await readBody(request));
  if (route === 'POST /api/ai-month') return createAi(env).month(await readBody(request));
  if (route === 'POST /api/ai') return createAi(env).transactions(await readBody(request, 1700 * 1024));
  if (route === 'POST /api/logout') return auth.logout();
  if (route === 'GET /api/push') return notices.status(await auth.device());
  if (route === 'POST /api/push') return notices.turnOn(await auth.device(), await readBody(request), url.origin);
  if (route === 'POST /api/push-settings') return notices.change(await auth.device(), await readBody(request));
  if (route === 'POST /api/push-off') {
    await readBody(request);
    return notices.turnOff(await auth.device());
  }
  if (route === 'POST /api/push-test') {
    await readBody(request);
    return notices.test(await auth.device());
  }
  if (route === 'GET /api/code') return auth.showCode();
  if (route === 'POST /api/invite') {
    await readBody(request);
    return auth.createInvite();
  }
  if (route === 'POST /api/new-code') {
    await readBody(request);
    return auth.changeCode();
  }
  if (route === 'POST /api/remove-person') return auth.removePerson(me, await readBody(request));
  if (route === 'POST /api/change') {
    const body = await readBody(request);
    if (!OPS.includes(body.op)) throw new HttpError(400, 'Not understood. Reload the app.');
    const day = localDay(body.today), result = await budget.ops[body.op](body, day);
    if (body.op.startsWith('save') || body.op.startsWith('delete')) later(auth.device().then((device) => notices.afterChange({ op: body.op, day, me, device, added: result?.added })));
    return result;
  }
  throw new HttpError(404, 'Not found.');
}

export default {
  async fetch(request, env, ctx) {
    const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Version': globalThis.VERSION });
    // notifications are sent after the answer, and a problem with them never gets in the way
    const later = (work) => ctx.waitUntil(work.catch((error) => console.error(error)));
    try {
      const result = await handle(request, env, headers, later);
      const plainResult = result && !Array.isArray(result) ? result : { ok: true };
      return new Response(JSON.stringify(plainResult), { headers });
    } catch (error) {
      if (!(error instanceof HttpError)) console.error(error);
      const known = error instanceof HttpError;
      return new Response(JSON.stringify({ error: known ? error.message : 'Something went wrong. Try again.' }), { status: known ? error.status : 500, headers });
    }
  },
  async scheduled(event, env) {
    await createNotices(env.DB).hourly(new Date(event.scheduledTime));
  },
};
