// 서비스 워커: 화면 파일을 저장해 두었다가 빨리 열고, 알림(웹 푸시)을 받아 보여 줍니다.
const CACHE = 'rp-77cc6a5d76';
const EXTRA = ['app.webmanifest', 'icons/icon-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(Promise.all([refreshShell(), caches.open(CACHE).then(c => Promise.all(EXTRA.map(u => c.add(u).catch(() => {}))))])
    .catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.indexOf('rp-') === 0 && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// 첫 화면(index.html)과 거기서 부르는 파일(app.js·style.css·plugins.js 등)을 한 벌로 저장합니다. 부르는 파일을 모두 받은 뒤에만
// 첫 화면을 바꾸므로, 배포가 퍼지는 사이에도 짝이 맞지 않는 화면이 열리지 않습니다. 저장해 둔 것이 새것으로 바뀌면 true
async function refreshShell() {
  const c = await caches.open(CACHE);
  const res = await fetch(new Request('./', { cache: 'no-cache', credentials: 'same-origin' }));
  if (!usable(res)) return false;
  const html = await res.clone().text();
  const urls = Array.from(html.matchAll(/(?:src|href)="((?:app|plugins)\.js\?h=[0-9a-f]+|(?:style|plugins)\.css\?h=[0-9a-f]+|config\.js\?v=[0-9a-f]+)"/g), m => m[1]);
  if (!urls.some(u => u.indexOf('app.js?h=') === 0)) return false; // 우리 화면이 아님(와이파이 로그인 화면 등)
  const old = await c.match('./');
  if (old && await old.text() === html) return false;
  for (const u of urls) {
    if (await c.match(u)) continue;
    const m = /[?]h=([0-9a-f]{10})$/.exec(u);
    if (m) await fetchChecked(new Request(u), m[1]);
    else { const r = await fetch(new Request(u, { cache: 'no-cache' })); if (usable(r)) await c.put(u, r); }
    if (!await c.match(u)) return false;
  }
  await c.put('./', res);
  return !!old;
}
// config.js는 사이트 주인이 직접 고치는 파일이라(판 번호는 그대로) 저장해 둔 것으로 열되 뒤에서 늘 확인합니다
async function refreshConfig(req) {
  const c = await caches.open(CACHE);
  const res = await fetch(new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' }));
  if (!usable(res)) return false;
  const old = await c.match(req);
  if (old && await old.text() === await res.clone().text()) return false;
  await c.put(req, res);
  return !!old;
}
// 새것으로 바뀌었다고 열린 창에 알립니다. 지금 열리는 중인 창(id)은 아직 듣지 못할 수 있어, 다 열린 뒤 물어 오면(hello) 답합니다
const behind = new Set();
const tellUpdate = (changed, id) => {
  if (!changed) return null;
  if (id) behind.add(id);
  return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(l => l.forEach(x => x.postMessage({ type: 'update' })));
};
// 같은 사이트의 파일만: 먼저 새로 받아 보고, 안 되면(오프라인) 저장해 둔 것. Apps Script 요청은 건드리지 않습니다
// 판 번호(?v=)가 붙은 화면 파일(app.js·style.css·plugins.js 등)은 내용이 바뀌면 주소도 바뀌므로 저장해 둔 것을 먼저 씁니다(다시 열 때 빠름)
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method === 'POST' && req.mode === 'navigate' && new URL(req.url).pathname === new URL('./share', self.location.href).pathname) { e.respondWith(takeShare(req)); return; }
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf('/media/') === 0) return; // 글에 첨부한 이미지는 저장해 두지 않습니다(지운 이미지가 기기에 남지 않게, 캐시는 브라우저에 맡김)
  if (url.pathname.indexOf('/p/') === 0 || url.pathname.indexOf('/x/') === 0) return; // 공개 링크 주소와 플러그인 공개 파일도(끈 링크가 기기에 남지 않게)
  const save = res => {
    // 다른 주소로 넘겨받은 답(아직 없는 아이콘 대신 기본 아이콘 등)은 저장하지 않습니다
    if (res.ok && res.type === 'basic' && !res.redirected) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  };
  // 내용 해시(?h=)가 붙은 화면 파일(app.js·style.css·plugins.js·plugins.css): 저장해 둔 것을 먼저 쓰고, 처음 받을 때는 내용이
  // 해시와 맞는지 확인해서 맞을 때만 저장합니다. 배포가 퍼지는 사이 바로 앞 판의 파일이 오면(브라우저 캐시에 남은 것 포함)
  // 브라우저 캐시를 건너뛰고 잠시 뒤 다시 받습니다. 끝내 맞지 않으면 저장하지 않아 다음에 열 때 다시 받습니다
  // 첫 화면: 저장해 둔 것을 바로 열고 뒤에서 새것을 받습니다. 사람이 새로 고침을 했으면 새것을 잠깐(4초까지) 기다립니다
  const base = new URL('./', self.location.href).pathname;
  if (req.mode === 'navigate' && (url.pathname === base || url.pathname === base + 'index.html')) {
    const reload = req.cache === 'reload' || req.cache === 'no-cache';
    const fresh = refreshShell().catch(() => false);
    if (!reload) e.waitUntil(fresh.then(ch => tellUpdate(ch, e.resultingClientId))); else e.waitUntil(fresh);
    e.respondWith(caches.open(CACHE).then(async c => {
      if (reload) await Promise.race([fresh, new Promise(r => setTimeout(r, 4000))]);
      return (await c.match('./')) || fetch(req);
    }));
    return;
  }
  if (url.pathname.slice(-10) === '/config.js') {
    const fresh = refreshConfig(req);
    e.waitUntil(fresh.then(ch => tellUpdate(ch, e.clientId)).catch(() => {}));
    e.respondWith(caches.open(CACHE).then(c => c.match(req)).then(hit => hit || fetch(req)));
    return;
  }
  const h = url.searchParams.get('h') || '';
  if (/^[0-9a-f]{10}$/.test(h) && /\/(app\.js|style\.css|plugins\.js|plugins\.css)$/.test(url.pathname)) {
    e.respondWith(caches.match(req).then(hit => hit || fetchChecked(req, h)));
    return;
  }
  if (/^[0-9a-f]{6,64}$/.test(url.searchParams.get('v') || '')) {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(save)));
    return;
  }
  e.respondWith(fetch(req).then(save).catch(() => caches.match(req).then(hit => hit || (req.mode === 'navigate' ? caches.match('./') : undefined))
    .then(hit => hit || Response.error())));
});

// 다른 앱의 '공유'에서 리치를 고르면 글·사진이 이리로 옵니다. 잠깐 적어 두고 화면을 열면 새 글 창이 이어받습니다
async function takeShare(req) {
  try {
    const f = await req.formData();
    await caches.delete('lychee-share');
    const c = await caches.open('lychee-share');
    const files = f.getAll('files').filter(x => x && x.size && /^image\//.test(x.type)).slice(0, 8);
    for (let i = 0; i < files.length; i++) await c.put('file-' + i, new Response(files[i], { headers: { 'Content-Type': files[i].type } }));
    const s = k => String(f.get(k) || '');
    await c.put('data', new Response(JSON.stringify({ title: s('title'), text: s('text'), url: s('url'), n: files.length, at: Date.now() })));
  } catch (x) { /* 그냥 첫 화면으로 */ }
  return Response.redirect(new URL('./?share=1', self.location.href).href, 303);
}

const sha10 = res => res.clone().arrayBuffer().then(b => crypto.subtle.digest('SHA-256', b))
  .then(d => Array.from(new Uint8Array(d), x => x.toString(16).padStart(2, '0')).join('').slice(0, 10));
const usable = res => res && res.ok && res.type === 'basic' && !res.redirected;
async function fetchChecked(req, h) {
  let res = await fetch(req);
  for (let i = 0; i < 3 && usable(res); i++) {
    if (await sha10(res) === h) { const copy = res.clone(); await caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {}); return res; }
    if (i) await new Promise(r => setTimeout(r, 1500 * i));
    const again = await fetch(new Request(req.url, { cache: 'reload', credentials: 'same-origin' })).catch(() => null);
    if (!again) break;
    res = again;
  }
  return res;
}

// 알림 아이콘: 알림을 준 사람의 프로필 사진(서버가 from.i로 보냄)이 있으면 그것,
// 없으면 사이트 관리에 넣은 로고로 만든 아이콘(아직 없으면 로고. 화면이 열릴 때 적어 둠), 아니면 기본 아이콘
// 알림 배지(안드로이드 상태 표시줄의 작은 단색 아이콘): 로고 윤곽으로 만든 배지가 있으면 그것, 아니면 기본 배지
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(Promise.all([getMeta('brand'), getMeta('auth'), d.me ? addBadge() : null]).then(([b, a]) => self.registration.showNotification(d.title || '새 알림', {
    body: d.body || '', tag: d.tag || 'rp', renotify: true,
    icon: (d.from && typeof d.from.i === 'string' && d.from.i.indexOf('https://') === 0 && d.from.i) ||
      (b && typeof b.logo === 'string' && b.logo.indexOf('https://') === 0 && b.logo) || 'icons/icon-192.png',
    badge: (b && typeof b.badge === 'string' && b.badge.indexOf('https://') === 0 && b.badge) || 'icons/badge-72.png', data: { hash: d.hash || '' },
    actions: postOf(d.hash) ? (a && a.token ? [{ action: 'like', title: '마음' }] : []).concat({ action: 'reply', title: '답글' }) : [],
  })));
});
// 글 알림이면 그 글 번호
const postOf = h => Number((/^#\/post\/(\d+)$/.exec(String(h || '')) || [])[1]) || 0;
// 앱 아이콘의 안 읽음 숫자: 앱을 보고 있지 않을 때 나를 부른 글이 오면 하나 더함(앱을 열면 화면이 정확한 수로 맞춤)
async function addBadge() {
  if (!self.navigator.setAppBadge) return;
  const l = await self.clients.matchAll({ type: 'window' });
  if (l.some(c => c.visibilityState === 'visible')) return;
  const n = (Number(((await getMeta('badge')) || {}).n) || 0) + 1;
  await putMeta('badge', { n });
  await self.navigator.setAppBadge(n).catch(() => {});
}
// 알림의 [마음]: 앱을 열지 않고 바로. 못 하면 false(그 글을 엶)
async function likeFrom(id) {
  const a = await getMeta('auth');
  if (!a || !a.token) return false;
  try {
    const r = await fetch(a.api, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ fn: 'apiLike', args: [a.token, id, true] }), credentials: 'omit', cache: 'no-store' });
    return !!(await r.json()).ok;
  } catch (x) { return false; }
}
// 서비스 워커가 쉬었다 깨어나도 남도록 작은 기록은 저장소에 둡니다(이름이 rp-로 시작하지 않아 새 판에서도 남음)
const META = 'lychee-meta';
const getMeta = k => caches.open(META).then(c => c.match(k)).then(r => (r ? r.json() : null)).catch(() => null);
const putMeta = (k, v) => caches.open(META).then(c => c.put(k, new Response(JSON.stringify(v)))).catch(() => {});
// 설치한 앱(홈 화면 앱)으로 연 창이 알려 오면 그 창을 기억합니다. 한 번이라도 알려 왔으면 '이 기기에 앱이 있음'
self.addEventListener('message', e => {
  const d = e.data || {};
  if (d.type === 'hello' && e.source && behind.delete(e.source.id)) e.source.postMessage({ type: 'update' });
  if (d.type !== 'standalone' || !e.source) return;
  const id = e.source.id;
  e.waitUntil(getMeta('apps').then(a => {
    const ids = ((a && a.ids) || []).filter(x => x !== id);
    ids.push(id);
    return putMeta('apps', { ids: ids.slice(-20) });
  }));
});
// 알림을 누르면
// 1) 열려 있는 앱 창이 있으면 그 창에서 그 글로
// 2) 이 기기에 앱이 있으면 새로 열기: 안드로이드 크롬은 앱 범위 안의 주소를 설치한 앱으로 엽니다
//    (열려 있는 크롬 탭을 앞으로 가져오면 브라우저로 열려 버려서 탭은 건너뜀)
// 3) 앱이 없으면 열려 있는 브라우저 창, 그것도 없으면 새 창
// 아이폰 홈 화면 앱은 새로 열 때 첫 화면으로만 열리는 일이 있어(WebKit 버그) 열 글을 잠깐 적어 두고, 화면이 시작할 때 이어서 엽니다
self.addEventListener('notificationclick', e => {
  e.notification.close();
  let hash = (e.notification.data && e.notification.data.hash) || '';
  const id = postOf(hash);
  const scope = self.registration.scope;
  e.waitUntil((async () => {
    if (id && e.action === 'like' && await likeFrom(id)) return null;
    if (id && e.action === 'reply') hash += '/reply';
    await putMeta('pending', { hash, at: Date.now() });
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const mine = list.filter(c => c.url.indexOf(scope) === 0 && 'focus' in c);
    const ids = ((await getMeta('apps')) || {}).ids || [];
    const target = mine.find(c => ids.indexOf(c.id) >= 0) || (ids.length ? null : mine[0]);
    if (target) { target.postMessage({ type: 'open', hash }); return target.focus(); }
    return self.clients.openWindow(new URL(hash || '', scope).href);
  })());
});
