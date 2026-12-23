// Keeps a copy of the app (not the notes) on the phone, so it opens with no signal.
// VERSION is filled in by `npm run stamp`. Without a new one, phones never pick up changes.
const VERSION = '8f02a4388a';
const PREFIX = 'deja-chew-';
const CACHE = PREFIX + VERSION;
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'logic.js', 'storage.js', 'location.js',
  'manifest.json', 'icons/plate-180.png', 'icons/plate-192.png', 'icons/plate-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  // Only this app's old copies: other pages on the same web address may keep their own.
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.open(CACHE)
    .then(c => c.match(e.request, { ignoreSearch: true }))
    .then(hit => hit || fetch(e.request)));
});
