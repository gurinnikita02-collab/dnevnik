const CACHE = 'diary-cache-v1';
const FILES = [
  './', './index.html', './style.css', './app.js',
  './storage.js', './snapshots.js', './fs-access.js',
  './reminders.js', './manifest.json'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  e.respondWith(caches.match(e.request).then(cached => cached || fetch(e.request).catch(() => cached)));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const noteId = e.notification.data?.noteId;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
      for (const client of clients) {
        if ('focus' in client) {
          if (noteId) client.postMessage({ type: 'open-note', noteId });
          return client.focus();
        }
      }
      return self.clients.openWindow('./');
    })
  );
});