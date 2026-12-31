// Lets the app open without a connection. Your data never goes through here.
// The newest version if the connection is good enough, otherwise the saved one. With a weak signal
// the page takes all its files from the cache, so old and new ones don't mix.
importScripts('/version.js');
const CACHE = `budget-${VERSION}`; // every published version has its own
const SHELL = ['/', '/styles.css', '/app.js', '/ai-files.js', '/insights.js', '/calc.js', '/charts.js', '/help.js', '/push.js', '/icons.js', '/fonts/hanken-grotesk.woff2', '/store.js', '/ui.js', '/manifest.webmanifest', '/icons/icon.svg', '/icons/icon-192.png', '/lock.js', '/version.js'];

const PATIENCE = 3000;
const fromCache = new Set(); // pages that were opened from the cache

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;

  event.respondWith(event.request.mode === 'navigate' ? openPage(event) : getFile(event));
});

// Saving a copy never delays or breaks the answer
function keep(event, key, res) {
  if (res.ok) {
    const copy = res.clone();
    event.waitUntil(caches.open(CACHE).then((c) => c.put(key, copy)).catch(() => {}));
  }
  return res;
}

async function openPage(event) {
  const saved = await caches.match('/');
  const slow = new Promise((_, reject) => { if (saved) setTimeout(reject, PATIENCE, new Error('Too slow')); });
  try {
    return keep(event, '/', await Promise.race([fetch(event.request), slow]));
  } catch (err) {
    if (!saved) throw err;
    fromCache.add(event.resultingClientId);
    return saved;
  }
}

async function getFile(event) {
  const saved = () => caches.match(event.request);
  if (fromCache.has(event.clientId)) {
    const hit = await saved();
    if (hit) return hit;
  }
  try {
    return keep(event, event.request, await fetch(event.request));
  } catch (err) {
    const hit = await saved();
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener('push', (e) => {
  let message = {};
  try { message = e.data.json(); } catch { /* shown without details */ }
  e.waitUntil(self.registration.showNotification(message.title || 'Budget', {
    body: message.body || '', tag: message.tag, icon: '/icons/icon-192.png', badge: '/icons/badge.png', data: { url: message.url || '/' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const { url } = e.notification.data;
  e.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (!open) return self.clients.openWindow(url);
    open.postMessage({ go: url.split('#')[1] || 'home' });
    return open.focus();
  })());
});
