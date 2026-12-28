/* Keeps the whole app on the phone so it opens offline. Raise the number to ship an update. */
const CACHE = 'tinypages-4';
const FILES = ['./', 'style.css', 'app.js', 'parse.js', 'sample.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'vendor/jszip.min.js', 'vendor/mammoth.browser.min.js', 'vendor/pdf.min.mjs', 'vendor/pdf.worker.min.mjs', 'vendor/mobi.js', 'vendor/fflate.js',
  'vendor/frank-ruhl-libre-latin-wght-normal.woff2', 'vendor/frank-ruhl-libre-latin-ext-wght-normal.woff2', 'vendor/frank-ruhl-libre-hebrew-wght-normal.woff2', 'vendor/suez-one-latin-400-normal.woff2', 'vendor/suez-one-hebrew-400-normal.woff2'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x)))).then(() => clients.claim())));
self.addEventListener('fetch', e => { if (e.request.method === 'GET') e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request))); });
