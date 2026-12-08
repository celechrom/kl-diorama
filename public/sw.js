/* Dioramai service worker: keeps the large static files (code, city data, compiled packs, textures, sounds,
   poster) in the browser, so a repeat visit does not download them again.
   The cache name includes the build id (?v=...). A new deploy makes a new cache and deletes the old one.
   HTML and live data (flights, buses) always come from the network. */
const V = new URL(self.location.href).searchParams.get('v') || 'dev';
const CACHE = 'kl-' + V;
const STATIC = /\/(assets|compiled|data|logos|audio)\/|\/poster\.jpg$|\/favicon\.(svg|png|ico)$/;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('kl-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const u = new URL(req.url);
  if (u.origin !== self.location.origin || !STATIC.test(u.pathname) || u.pathname.includes('/jogsim/')) return;   // JogSim streams its own tiles
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req, { ignoreSearch: false });
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && res.status === 200 && res.type === 'basic') c.put(req, res.clone()).catch(() => {});
    return res;
  })());
});
