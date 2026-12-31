// Service worker: lets the app open even without a connection.
// Strategy: network first (so updates show up immediately), cached copy as fallback.
// With a weak signal the page doesn't wait long for the network, and then takes all its files
// from the cache, so old and new ones don't mix.
// API calls are never cached here: sync.js keeps the list.

importScripts('/version.js');
const CACHE = 'basket-' + VERSION; // every published version has its own
const SHELL = [
  '/',
  '/index.html',
  '/ai-files.js',
  '/ai.js',
  '/app.js',
  '/import.js',
  '/insights.js',
  '/lists.js',
  '/lock.js',
  '/push.js',
  '/receipt.js',
  '/rules.js',
  '/scan.js',
  '/styles.css',
  '/sync.js',
  '/version.js',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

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

// ---------- notifications ----------

self.addEventListener('push', (event) => {
  let m = {};
  try { m = event.data.json(); } catch { /* shown without details */ }
  event.waitUntil(self.registration.showNotification(m.title || 'Basket', {
    body: m.body || '', tag: m.tag || 'basket', renotify: Boolean(m.again), icon: '/icons/icon-192.png', badge: '/icons/badge.png', data: { url: m.url || '/' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { url } = event.notification.data;
  event.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (!open) return self.clients.openWindow(url);
    open.postMessage({ go: url.split('#')[1] || 'list' });
    return open.focus();
  })());
});
