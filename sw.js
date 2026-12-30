const CACHE = 'drnerd-v23';
const SHELL = [
  './', './index.html', './css/app.css?v=23', './js/app.js?v=23', './manifest.webmanifest',
  './img/logo-128.png', './img/logo-256.png',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon-180.png',
  './icons/favicon-32.png'
];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  // app shell: cache first, refresh in background
  if (SHELL.indexOf(url.pathname.replace(/^.*\/(?=index|css|js|img|icons|manifest)/, './')) > -1 || /\.(css|js|png|webmanifest)$/.test(url.pathname)) {
    e.respondWith(caches.match(req).then((hit) => {
      const net = fetch(req).then((res) => {
        if (res && res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
        return res;
      }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  // data: cache first (large, rarely changes)
  if (url.pathname.indexOf('/data/') > -1) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res && res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
      return res;
    })));
  }
});
