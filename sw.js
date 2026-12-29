// Lets the app open with no signal. Serves the saved copy at once and refreshes it
// in the background, so a new release appears the next time the app is opened.
const CACHE = 'groundtrack-v1';
const FILES = ['./', 'app.css', 'app.js', 'db.js', 'track.js', 'manifest.webmanifest',
  'vendor/leaflet.js', 'vendor/leaflet.css', 'fonts/barlow-latin-500-normal.woff2',
  'fonts/barlow-latin-700-normal.woff2', 'icons/192.png', 'icons/180.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // map tiles go direct
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(e.request, { ignoreSearch: true });
    const fresh = fetch(e.request.url, { cache: 'no-cache' }).then(async (r) => {
      if (r.ok && !r.redirected) await cache.put(e.request, r.clone());
      return r;
    });
    if (!hit) return fresh;
    e.waitUntil(fresh.catch(() => {}));
    return hit;
  })());
});
