const CACHE = 'mulakhasi-v5';
const SHELL = ['./', './index.html', './app.js', './manifest.json', './icon.svg'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});

function saveCopy(req, res) {
  const copy = res.clone();
  caches.open(CACHE).then(c => c.put(req, copy));
}

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);

  // ملفات الموقع: من الشبكة أولاً حتى لا تبقى نسخة قديمة
  if (url.origin === self.location.origin) {
    e.respondWith(
      fetch(e.request).then(res => { if (res.ok) saveCopy(e.request, res); return res; })
        .catch(() => caches.match(e.request).then(hit => hit || caches.match('./index.html')))
    );
    return;
  }

  // مكتبات CDN وبيانات اللغات: من الذاكرة أولاً (لا تتغير)
  if (url.hostname === 'cdn.jsdelivr.net') {
    e.respondWith(
      caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
        if (res.ok || res.type === 'opaque') saveCopy(e.request, res);
        return res;
      }))
    );
  }
});
