// src/의 화면 파일(Index·Stylesheet·JavaScript)로 Cloudflare Pages에 올릴 site/ 폴더를 만듭니다.
// 같은 화면 코드가 구글 주소(Apps Script)와 따로 올린 사이트 양쪽에서 돌아갑니다.
// 사용: node tools/build-site.js [출력 폴더]
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');
// --cf: Cloudflare Worker 하나로 설치할 때(화면과 서버가 같은 주소). config.js를 고칠 필요가 없습니다
const CF_MODE = process.argv.includes('--cf');
const OUT = path.resolve(process.argv.slice(2).find(a => !a.startsWith('--')) || path.join(ROOT, 'site'));
const read = n => fs.readFileSync(path.join(SRC, n), 'utf8');
const { minify } = require('./minify');

const css = read('Stylesheet.html').replace(/^\s*<style>\s*/, '').replace(/\s*<\/style>\s*$/, '\n');
const js = read('JavaScript.html').replace(/^\s*<script>\s*/, '').replace(/\s*<\/script>\s*$/, '\n');
// 아이콘(이 파일이 고르는 것)이 바뀌어도 버전이 바뀌게(설치한 앱이 새 아이콘을 받도록)
const LYCHEE_DIR = path.join(__dirname, 'lychee');
const brandExtra = fs.readFileSync(__filename, 'utf8') +
  fs.readdirSync(path.join(LYCHEE_DIR, 'icons')).sort().map(f => fs.readFileSync(path.join(LYCHEE_DIR, 'icons', f)).toString('base64')).join('');
const version = crypto.createHash('sha256').update(css + js + read('Index.html') + brandExtra).digest('hex').slice(0, 10);
// 프로그램 이름: Cloudflare(GitHub)판은 리치, 구글 시트(Apps Script)판은 리치 lite. 로고·색·아이콘은 같습니다
const TITLE = CF_MODE ? '리치' : '리치 lite';
// app.js·style.css는 주소에 그 파일 내용의 해시(?h=)를 붙입니다. 서비스 워커가 받은 파일이 그 해시와 맞을 때만 저장해서,
// 배포가 퍼지는 사이 바로 앞 판의 파일을 받아도 그대로 굳지 않게 합니다(맞지 않으면 다시 받음)
const hashOf = text => crypto.createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 10);
const cssOut = minify(css, 'css');
const jsOut = minify(CF_MODE ? js.replace("title: '리치 lite'", "title: '리치'") : js, 'js');
const hCss = hashOf(cssOut), hJs = hashOf(jsOut);

let html = read('Index.html')
  .replace(/\s*<base target="_top">/, '')
  .replace(/<\?!= include\('Stylesheet'\); \?>/, `<link rel="stylesheet" href="style.css?h=${hCss}">`)
  .replace(/<\?= siteTitle \?>/g, TITLE)
  .replace(/\s*<script>window\.APP_CONFIG = <\?!= cfgJson \?>; window\.APP_THEME = <\?!= themeJson \?>;<\/script>/, '')
  .replace(/<\?!= include\('JavaScript'\); \?>/, `<script src="config.js?v=${version}"></script>\n  <script src="app.js?h=${hJs}"></script>`)
  .replace('<meta charset="utf-8">', [
    '<meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    // 밝은·어두운 화면을 사이트가 직접 지원한다고 알림. 삼성 인터넷(24 이상)이 다크 모드에서 색을 강제로 바꾸지 않고 사이트의 어두운 화면을 씁니다
    '  <meta name="color-scheme" content="light dark">',
    `  <title>${TITLE}</title>`,
    // 로그인한 사람만 보는 사이트: 검색에 안 나오게, 메신저 미리보기에는 내용 없이 이름만
    '  <meta name="robots" content="noindex, nofollow">',
    '  <meta name="description" content="로그인한 사람만 볼 수 있는 역극 타래입니다.">',
    `  <meta property="og:title" content="${TITLE}">`,
    '  <meta property="og:description" content="로그인한 사람만 열람할 수 있습니다.">',
    '  <meta property="og:type" content="website">',
    '  <meta name="theme-color" content="#f7f1f0" media="(prefers-color-scheme: light)">',
    '  <meta name="theme-color" content="#1b1516" media="(prefers-color-scheme: dark)">',
    '  <meta name="mobile-web-app-capable" content="yes">',
    '  <meta name="apple-mobile-web-app-capable" content="yes">',
    `  <meta name="apple-mobile-web-app-title" content="${TITLE}">`,
    // GitHub판은 서버가 꾸미기의 사이트 이름·로고로 만든 앱 정보 파일(app.webmanifest)을 씁니다
    `  <link rel="manifest" href="${CF_MODE ? 'app.webmanifest' : 'manifest.webmanifest'}">`,
    '  <link rel="icon" href="icons/icon-192.png" data-default-href="icons/icon-192.png">',
    '  <link rel="apple-touch-icon" href="icons/apple-touch-icon.png" data-default-href="icons/apple-touch-icon.png">',
  ].join('\n'));
// 리치(GitHub판): 코드 플러그인 묶음(public/plugins.js·plugins.css)을 app.js보다 먼저 불러 둡니다.
// 배포할 때 tools/build-plugins.mjs가 내용을 채우고 ?h= 를 각 파일의 내용 해시로 바꿉니다
if (CF_MODE) {
  html = html.replace(`<link rel="stylesheet" href="style.css?h=${hCss}">`, `<link rel="stylesheet" href="style.css?h=${hCss}">\n  <link rel="stylesheet" href="plugins.css?h=0">`)
    .replace(`<script src="app.js?h=${hJs}"></script>`, `<script src="plugins.js?h=0"></script>\n  <script src="app.js?h=${hJs}"></script>`);
  if (!html.includes('plugins.js?h=') || !html.includes('plugins.css?h=')) throw new Error('index.html에 플러그인 묶음 자리를 넣지 못했습니다');
}
if (/<\?/.test(html)) throw new Error('Apps Script 템플릿 표시가 남았습니다');
for (const must of ['style.css?h=', 'config.js?v=', 'app.js?h=', CF_MODE ? 'app.webmanifest' : 'manifest.webmanifest']) {
  if (!html.includes(must)) throw new Error('index.html에 ' + must + ' 가 없습니다');
}

const config = `// 이 파일만 고치면 됩니다. 고친 뒤 사이트 폴더를 다시 올리세요.
window.RP_SITE = {
  // 서버 주소: 구글 Apps Script 편집기의 [배포 → 배포 관리]에 있는 '웹 앱 URL'(…/exec 로 끝남)을 그대로 붙여넣으세요.
  api: 'https://script.google.com/macros/s/여기에-웹-앱-URL을-붙여넣기/exec',
  backend: 'gas', // 구글 시트판이라는 표시(바꾸지 마세요)

  // 이 사이트의 주소. 내 도메인을 연결했다면 그 주소를 넣으세요(예: 'https://rp.example.com/').
  // 넣어 두면 xxx.pages.dev 같은 다른 주소로 들어와도 이 주소로 옮겨 가고, 알림을 누르면 이 주소로 열립니다.
  siteUrl: '',
};
`;


const configCf = `// Cloudflare Worker 하나로 설치한 사이트: 화면과 서버가 같은 주소라 고칠 것이 없습니다.
window.RP_SITE = {
  api: '/',
  backend: 'cf',
  // 내 도메인을 연결했다면 그 주소를 넣으면 다른 주소(xxx.workers.dev)로 들어와도 이 주소로 옮겨 갑니다(예: 'https://rp.example.com/').
  siteUrl: '',
};
`;

const manifest = {
  name: TITLE,
  short_name: TITLE,
  id: './',
  start_url: './',
  scope: './',
  display: 'standalone',
  background_color: '#f7f1f0',
  theme_color: '#f7f1f0',
  lang: 'ko',
  icons: [
    { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
};

const sw = `// 서비스 워커: 화면 파일을 저장해 두었다가 빨리 열고, 알림(웹 푸시)을 받아 보여 줍니다.
const CACHE = 'rp-${version}';
const EXTRA = ['${CF_MODE ? 'app.webmanifest' : 'manifest.webmanifest'}', 'icons/icon-192.png'];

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
  const urls = Array.from(html.matchAll(/(?:src|href)="((?:app|plugins)\\.js\\?h=[0-9a-f]+|(?:style|plugins)\\.css\\?h=[0-9a-f]+|config\\.js\\?v=[0-9a-f]+)"/g), m => m[1]);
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
${CF_MODE ? `  if (req.method === 'POST' && req.mode === 'navigate' && new URL(req.url).pathname === new URL('./share', self.location.href).pathname) { e.respondWith(takeShare(req)); return; }
` : ''}  if (req.method !== 'GET') return;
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
  if (/^[0-9a-f]{10}$/.test(h) && /\\/(app\\.js|style\\.css|plugins\\.js|plugins\\.css)$/.test(url.pathname)) {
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

${CF_MODE ? `// 다른 앱의 '공유'에서 리치를 고르면 글·사진이 이리로 옵니다. 잠깐 적어 두고 화면을 열면 새 글 창이 이어받습니다
async function takeShare(req) {
  try {
    const f = await req.formData();
    await caches.delete('lychee-share');
    const c = await caches.open('lychee-share');
    const files = f.getAll('files').filter(x => x && x.size && /^image\\//.test(x.type)).slice(0, 8);
    for (let i = 0; i < files.length; i++) await c.put('file-' + i, new Response(files[i], { headers: { 'Content-Type': files[i].type } }));
    const s = k => String(f.get(k) || '');
    await c.put('data', new Response(JSON.stringify({ title: s('title'), text: s('text'), url: s('url'), n: files.length, at: Date.now() })));
  } catch (x) { /* 그냥 첫 화면으로 */ }
  return Response.redirect(new URL('./?share=1', self.location.href).href, 303);
}

` : ''}const sha10 = res => res.clone().arrayBuffer().then(b => crypto.subtle.digest('SHA-256', b))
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
const postOf = h => Number((/^#\\/post\\/(\\d+)$/.exec(String(h || '')) || [])[1]) || 0;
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
`;

// Cloudflare Pages 헤더. 화면을 고쳐 올리면 바로 반영되도록 진입 파일은 캐시하지 않고,
// 이 사이트는 서버(Cloudflare Worker *.workers.dev 또는 구글 Apps Script)로만 통신하게 막습니다(CSP).
// Worker를 내 도메인에 연결했다면 RP_API_ORIGIN=https://api.example.com 으로 빌드하세요
function apiOrigin() {
  const o = String(process.env.RP_API_ORIGIN || '').trim().replace(/\/+$/, '');
  if (!o) return '';
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(o)) throw new Error('RP_API_ORIGIN은 https://도메인 형식이어야 합니다');
  return ' ' + o + ' ' + o.replace(/^https/, 'wss');
}
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https:",
  "font-src 'self' https: data:",
  "img-src 'self' https: data: blob:",
  (CF_MODE
    // 같은 주소의 서버(실시간 연결 wss 포함) + 구글 도우미. 'self'가 같은 주소의 wss까지 허용하는 건 CSP3 규칙이고
    // Safari도 2022년(WebKit 235873)에 맞췄습니다. 그보다 오래된 브라우저는 실시간 연결만 막히고 주기적 확인으로 동작합니다.
    // 예전 값 'wss:'는 어느 서버로든 실시간 연결을 열 수 있어서 좁혔습니다.
    ? "connect-src 'self' https://script.google.com https://script.googleusercontent.com"
    : "connect-src 'self' https://*.workers.dev wss://*.workers.dev https://script.google.com https://script.googleusercontent.com" + apiOrigin()),
  "worker-src 'self'",
  // 플러그인이 넣는 유튜브 플레이어(쿠키를 덜 쓰는 주소만). 예: 프로필 확장판의 테마곡
  "frame-src https://www.youtube-nocookie.com",
  "manifest-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');
// 판 번호(?v=)를 붙여 부르는 파일은 오래 저장해 두게 합니다(내용이 바뀌면 판 번호가 바뀜)
const LONG = 'Cache-Control: public, max-age=31536000, immutable';
const headers = `/*
  Content-Security-Policy: ${CSP}
  X-Content-Type-Options: nosniff
  X-Robots-Tag: noindex, nofollow
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Strict-Transport-Security: max-age=31536000

/app.js
  ${LONG}
/style.css
  ${LONG}
${CF_MODE ? `/plugins.js
  ${LONG}
/plugins.css
  ${LONG}
` : ''}
/
  Cache-Control: no-cache
/index.html
  Cache-Control: no-cache
/sw.js
  Cache-Control: no-cache
/config.js
  Cache-Control: no-cache
/manifest.webmanifest
  Cache-Control: no-cache
`;

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'icons'), { recursive: true });
fs.writeFileSync(path.join(OUT, 'index.html'), html);
fs.writeFileSync(path.join(OUT, 'style.css'), cssOut);
fs.writeFileSync(path.join(OUT, 'app.js'), jsOut);
fs.writeFileSync(path.join(OUT, 'config.js'), CF_MODE ? configCf : config);
// 템플릿 문자열 안의 역슬래시가 빠져 문법이 깨지는 일이 있어 올리기 전에 읽어 봅니다(실행하지 않고 문법만)
try { new Function(sw); } catch (e) { throw new Error('sw.js 문법 오류: ' + e.message); }
fs.writeFileSync(path.join(OUT, 'sw.js'), sw);
if (CF_MODE) {
  // 빈 묶음(코드 플러그인이 없을 때). 배포할 때 tools/build-plugins.mjs가 다시 씁니다
  fs.writeFileSync(path.join(OUT, 'plugins.js'), "/* 코드 플러그인 화면 묶음: tools/build-plugins.mjs가 만듭니다. 직접 고치지 마세요. */\nwindow.lychee = window.lychee || { plugin: function (id, setup) { (window.__lycheeQueue = window.__lycheeQueue || []).push({ id: String(id), setup: setup }); } };\nwindow.__lycheeCode = [];\n");
  fs.writeFileSync(path.join(OUT, 'plugins.css'), '/* 코드 플러그인 꾸밈 묶음: tools/build-plugins.mjs가 만듭니다 */\n');
}
fs.writeFileSync(path.join(OUT, 'manifest.webmanifest'), JSON.stringify(manifest, null, 2) + '\n');
fs.writeFileSync(path.join(OUT, '_headers'), headers);
const ICONS = path.join(LYCHEE_DIR, 'icons');
for (const f of fs.readdirSync(ICONS)) if (!/^preview-/.test(f)) fs.copyFileSync(path.join(ICONS, f), path.join(OUT, 'icons', f));
console.log('site built:', OUT, 'version', version);
