/* AIR BURGUNDY · À bord : service worker.
   - coquille de l'application en cache (ouverture instantanée, fonctionne hors ligne) ;
   - données de vol et météo toujours lues sur le réseau (jamais de données périmées affichées comme « en direct ») ;
   - tuiles de carte gardées en cache avec une limite, pour revoir la zone survolée sans réseau. */
const VERSION = 'abord-v5';
const SHELL = `shell-${VERSION}`, RUNTIME = `runtime-${VERSION}`, TILES = 'tiles-v1';
const MAX_TILES = 400;
const CORE = ['./', 'index.html', 'ife.css?v=5', 'ife.js?v=5', 'data.js?v=1', 'fleet-data.js?v=2', 'config.js?v=1', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png'];
const CDN = ['https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css'];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    await c.addAll(CORE);
    await Promise.all(CDN.map(u => fetch(u, {mode: 'cors'}).then(r => r.ok && c.put(u, r)).catch(() => {})));
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (![SHELL, RUNTIME, TILES].includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', e => { if (e.data === 'skipWaiting') self.skipWaiting(); });

async function trimTiles() {
  const c = await caches.open(TILES), keys = await c.keys();
  for (let i = 0; i < keys.length - MAX_TILES; i++) await c.delete(keys[i]);
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;                       // appels Supabase (POST) : réseau uniquement
  const url = new URL(req.url);

  // météo et API : réseau uniquement
  if (url.hostname.endsWith('supabase.co') || url.hostname.endsWith('open-meteo.com')) return;

  // pages de l'application : réseau d'abord (nouvelle version), cache si hors ligne
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(r => { const copy = r.clone(); if (r.ok) caches.open(SHELL).then(c => c.put('index.html', copy)); return r; })
      .catch(() => caches.match('index.html')));
    return;
  }

  // tuiles OpenStreetMap : cache d'abord, limité
  if (url.hostname === 'tile.openstreetmap.org') {
    e.respondWith(caches.open(TILES).then(async c => {
      const hit = await c.match(req); if (hit) return hit;
      const r = await fetch(req);
      if (r.ok) { c.put(req, r.clone()); trimTiles(); }
      return r;
    }).catch(() => caches.match(req)));
    return;
  }

  // fichiers de l'application, Leaflet, polices, profils d'avion : cache puis mise à jour en arrière-plan
  if (url.origin === location.origin || url.hostname === 'cdnjs.cloudflare.com' || url.hostname.endsWith('gstatic.com')
      || url.hostname === 'fonts.googleapis.com' || url.hostname === 'airburgundyva.online') {
    e.respondWith(caches.match(req).then(hit => {
      const net = fetch(req).then(r => {
        if (r.ok || r.type === 'opaque') { const copy = r.clone(); caches.open(url.origin === location.origin ? SHELL : RUNTIME).then(c => c.put(req, copy)); }
        return r;
      }).catch(() => hit);
      return hit || net;
    }));
  }
});
