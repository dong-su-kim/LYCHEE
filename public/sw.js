// 서비스 워커: 화면 파일을 저장해 두었다가 빨리 열고, 알림(웹 푸시)을 받아 보여 줍니다.
const CACHE = 'rp-9748630b77';
const SHELL = ['./', 'index.html', 'app.js?v=9748630b77', 'style.css?v=9748630b77', 'config.js?v=9748630b77', 'manifest.webmanifest', 'icons/icon-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.indexOf('rp-') === 0 && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// 같은 사이트의 파일만: 먼저 새로 받아 보고, 안 되면(오프라인) 저장해 둔 것. Apps Script 요청은 건드리지 않습니다
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf('/media/') === 0) return; // 글에 첨부한 이미지는 저장해 두지 않습니다(지운 이미지가 기기에 남지 않게, 캐시는 브라우저에 맡김)
  e.respondWith(fetch(req).then(res => {
    if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req).then(hit => hit || (req.mode === 'navigate' ? caches.match('index.html') : undefined))
    .then(hit => hit || Response.error())));
});

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || '새 알림', {
    body: d.body || '', tag: d.tag || 'rp', renotify: true,
    icon: 'icons/icon-192.png', badge: 'icons/badge-72.png', data: { hash: d.hash || '' },
  }));
});
// 알림을 누르면: 열려 있는 창이 있으면 그 창에서 그 글로, 없으면 새로 엽니다
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const hash = (e.notification.data && e.notification.data.hash) || '';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) {
      if (c.url.indexOf(self.registration.scope) === 0 && 'focus' in c) {
        c.postMessage({ type: 'open', hash });
        return c.focus();
      }
    }
    return self.clients.openWindow(new URL(hash || '', self.registration.scope).href);
  }));
});
