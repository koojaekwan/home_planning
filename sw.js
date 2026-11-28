/* Service Worker — 푸시 알림 수신 + 오프라인 캐시 */
const CACHE = 'homecare-v1';
const CORE = ['./', './index.html', './styles.css', './js/app.js', './js/store.js', './manifest.json'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(CORE)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

/* 네트워크 우선, 실패하면 캐시 */
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res && res.ok) {
        const cache = await caches.open(CACHE);
        cache.put(req, res.clone());
      }
      return res;
    } catch (e) {
      const cached = await caches.match(req, { ignoreSearch: true });
      if (cached) return cached;
      if (req.mode === 'navigate') {
        const shell = await caches.match('./index.html');
        if (shell) return shell;
      }
      return new Response('오프라인 상태예요.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    }
  })());
});

/* 서버 푸시 수신 */
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { title: '집 관리', body: event.data ? event.data.text() : '' };
  }

  const title = data.title || '🏠 집 관리 알림';
  const options = {
    body: data.body || '주기가 돌아온 항목이 있어요.',
    icon: './icons/icon-192.png',
    badge: './icons/badge-72.png',
    tag: data.tag || 'homecare',
    renotify: true,
    vibrate: [90, 50, 90],
    data: { url: data.url || './' }
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

/* 알림 클릭 → 사이트 열기/포커스 */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  let target;
  try {
    target = new URL(event.notification.data && event.notification.data.url || './', self.registration.scope).href;
  } catch (e) {
    target = self.registration.scope;
  }

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (client.url.indexOf(self.registration.scope) === 0) {
        await client.focus();
        if ('navigate' in client) {
          try { await client.navigate(target); } catch (e) { /* noop */ }
        }
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});
