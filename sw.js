/* Keeps the app on the phone so it opens offline. To ship an update, raise the number here and in app.js. */
const VERSION = 6;
const CACHE = 'tinypages-' + VERSION;
// What the app needs to open. Kept small, so an update arrives in a second or two and is all or nothing.
const CORE = ['./', 'style.css', 'app.js', 'parse.js', 'sample.js', 'manifest.webmanifest', 'icon-180.png',
  'vendor/frank-ruhl-libre-latin-wght-normal.woff2', 'vendor/frank-ruhl-libre-latin-ext-wght-normal.woff2', 'vendor/frank-ruhl-libre-hebrew-wght-normal.woff2', 'vendor/suez-one-latin-400-normal.woff2', 'vendor/suez-one-hebrew-400-normal.woff2'];
// Libraries for opening book files. Fetched after the update is in place, or reused from the version before.
const LIBS = ['vendor/jszip.min.js', 'vendor/mammoth.browser.min.js', 'vendor/pdf.min.mjs', 'vendor/pdf.worker.min.mjs', 'vendor/mobi.js', 'vendor/fflate.js'];

async function libraries() {
  const c = await caches.open(CACHE);
  for (const f of LIBS) if (!await c.match(f)) { const r = await fetch(f); if (r.ok) await c.put(f, r); }
}
self.addEventListener('install', e => { skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE.map(f => new Request(f, { cache: 'reload' }))))); });
self.addEventListener('activate', e => e.waitUntil((async () => {
  const c = await caches.open(CACHE), old = (await caches.keys()).filter(k => /^tinypages-/.test(k) && k !== CACHE);
  for (const k of old) for (const f of LIBS) { const r = await (await caches.open(k)).match(f); if (r && !await c.match(f)) await c.put(f, r); }
  await Promise.all(old.map(k => caches.delete(k)));
  await clients.claim();
  // Versions 1 to 4 may not reload themselves when an update lands, so do it for them. Their place is already saved.
  if (old.some(k => +k.slice(10) < 5)) for (const w of await clients.matchAll({ type: 'window' })) w.navigate(w.url).catch(() => {});
})()));
self.addEventListener('message', e => { if (e.data === 'libraries') e.waitUntil(libraries().catch(() => {})); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
