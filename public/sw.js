// Two jobs: make the app open without a connection, and add the headers that allow
// multi-core processing, which GitHub Pages cannot send itself.
// Voice models are not handled here; the page saves those in a cache of their own.
const CACHE = 'epub-listener-app';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const list = await (await fetch('precache.json', { cache: 'no-store' })).json();
    const cache = await caches.open(CACHE);
    await Promise.all(list.precache.map(async (path) => {
      const response = await fetch(path, { cache: 'no-cache' });
      if (!response.ok) throw new Error(`${path}: ${response.status}`);
      await cache.put(new URL(path, self.registration.scope), response);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Drop files that belong to older versions of the app.
    const list = await (await fetch('precache.json', { cache: 'no-store' })).json().catch(() => null);
    if (list) {
      const keep = new Set([...list.precache, ...list.onDemand].map((path) => new URL(path, self.registration.scope).href));
      const cache = await caches.open(CACHE);
      for (const request of await cache.keys()) if (!keep.has(request.url)) await cache.delete(request);
    }
    await self.clients.claim();
  })());
});

const isolated = (response) => {
  if (!response || response.type === 'opaque' || response.status === 0) return response;
  const headers = new Headers(response.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
};

const page = async (request) => {
  const cache = await caches.open(CACHE);
  const home = new URL('./', self.registration.scope);
  try {
    // The newest version if the network is quick, the saved one if it is slow or missing.
    const response = await fetch(request, { signal: AbortSignal.timeout(1500) });
    if (response.ok) return isolated(response);
  } catch { /* fall through to the saved page */ }
  return isolated((await cache.match(request, { ignoreSearch: true })) ?? (await cache.match(home)) ?? (await fetch(request)));
};

const file = async (request) => {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request, { ignoreSearch: true });
  if (hit) return isolated(hit);
  const response = await fetch(request);
  if (response.status === 200) await cache.put(request, response.clone()).catch(() => {});
  return isolated(response);
};

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || request.headers.has('range')) return;
  if (url.pathname.endsWith('/precache.json') || url.pathname.endsWith('/sw.js')) return;
  event.respondWith(request.mode === 'navigate' ? page(request) : file(request));
});
