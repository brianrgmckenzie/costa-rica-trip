const V = 'trip-shell-v2';
const M = 'trip-map-v1';
const home = new URL('index.html', self.registration.scope).href;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => c.add(home)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && k !== M).map(k => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  const ok = u.origin === location.origin || u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com' || u.hostname === 'unpkg.com' || u.hostname === 'tile.openstreetmap.org';
  if (!ok) return;
  e.respondWith(
    caches.open(V).then(async c => {
      const store = u.origin === location.origin || u.hostname.startsWith('fonts.') ? c : await caches.open(M);
      const hit = await store.match(r);
      const net = fetch(r)
        .then(res => {
          if (res.ok || res.type === 'opaque') store.put(r, res.clone());
          return res;
        })
        .catch(() => hit || (r.mode === 'navigate' ? c.match(home) : Response.error()));
      return hit || net;
    }),
  );
});
