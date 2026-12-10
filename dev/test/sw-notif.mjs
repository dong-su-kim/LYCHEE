// 서비스 워커: 알림을 눌렀을 때 어느 창을 여는지(가짜 창 목록·저장소로 상황별 확인)
// 서버 없이 돌립니다: node sw-notif.mjs [sw.js 경로]
import fs from 'fs';
import vm from 'vm';

const FILE = process.argv[2] || '/home/claude/rp-cf/worker/public/sw.js';
const SCOPE = 'https://lychee.example.com/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : '')); };

function load(windows) {
  const store = new Map();
  const handlers = {};
  const log = { focused: [], opened: [], messages: [], shown: [] };
  const cache = {
    match: async k => (store.has(k) ? new Response(store.get(k)) : undefined),
    put: async (k, r) => { store.set(k, await r.text()); },
    delete: async k => store.delete(k),
    addAll: async () => {},
  };
  const win = (id, url) => ({
    id, url,
    focus() { log.focused.push(id); return Promise.resolve(this); },
    postMessage(m) { log.messages.push([id, m]); },
  });
  const list = windows.map(w => win(w.id, w.url));
  const self = {
    location: new URL(SCOPE + 'sw.js'),
    registration: { scope: SCOPE, showNotification: async (title, opt) => { log.shown.push({ title, opt }); } },
    clients: {
      matchAll: async () => list,
      openWindow: async u => { log.opened.push(u); return null; },
      claim: async () => {},
    },
    addEventListener: (t, f) => { handlers[t] = f; },
    skipWaiting: () => {},
  };
  const ctx = { self, caches: { open: async () => cache, keys: async () => [], delete: async () => true }, Response, URL, fetch: async () => { throw new Error('x'); }, console, Promise, JSON, Date };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(FILE, 'utf8'), ctx);
  const fire = async (type, ev) => {
    let p = Promise.resolve();
    handlers[type]({ ...ev, waitUntil: x => { p = x; } });
    await p;
  };
  return {
    log, store, list,
    standalone: id => fire('message', { data: { type: 'standalone' }, source: { id } }),
    click: hash => fire('notificationclick', { notification: { close() {}, data: { hash } } }),
    push: d => fire('push', { data: { json: () => d, text: () => JSON.stringify(d) } }),
  };
}

// 1) 앱을 연 적 없는 기기(브라우저로만 씀) + 브라우저 탭 하나 → 그 탭을 앞으로, 그 글로
{
  const t = load([{ id: 'tab', url: SCOPE + '#/' }]);
  await t.click('#/post/5');
  check('앱 없는 기기: 열려 있는 탭을 앞으로', t.log.focused.join() === 'tab' && t.log.opened.length === 0, t.log);
  check('앱 없는 기기: 그 탭에 글 열기 전달', t.log.messages.length === 1 && t.log.messages[0][1].hash === '#/post/5', t.log.messages);
}
// 2) 앱 창과 크롬 탭이 둘 다 열림 → 앱 창을 앞으로(크롬 탭은 건드리지 않음)
{
  const t = load([{ id: 'tab', url: SCOPE + '#/' }, { id: 'app', url: SCOPE }]);
  await t.standalone('app');
  await t.click('#/post/7');
  check('앱 창이 열려 있으면: 앱 창을 앞으로', t.log.focused.join() === 'app', t.log);
  check('앱 창이 열려 있으면: 크롬 탭은 그대로', t.log.messages.every(m => m[0] === 'app'), t.log.messages);
}
// 3) 앱을 쓴 적 있는 기기인데 앱 창은 닫힘 + 크롬 탭이 열림 → 크롬 탭이 아니라 새로 열기(안드로이드는 앱으로 열림)
{
  const t = load([{ id: 'tab', url: SCOPE + '#/' }]);
  await t.standalone('app-old');
  await t.click('#/post/9');
  check('앱 닫힘 + 크롬 탭 열림: 크롬 탭을 앞으로 가져오지 않음', t.log.focused.length === 0, t.log);
  check('앱 닫힘 + 크롬 탭 열림: 앱 범위 주소로 새로 열기', t.log.opened.join() === SCOPE + '#/post/9', t.log.opened);
}
// 4) 열린 창이 하나도 없음 → 그 글 주소로 새로 열기
{
  const t = load([]);
  await t.click('#/post/11');
  check('창 없음: 그 글 주소로 새로 열기', t.log.opened.join() === SCOPE + '#/post/11', t.log.opened);
}
// 5) 다른 사이트의 창은 고르지 않음
{
  const t = load([{ id: 'other', url: 'https://other.example.com/' }]);
  await t.click('#/post/12');
  check('다른 사이트 창은 건너뜀', t.log.focused.length === 0 && t.log.opened.length === 1, t.log);
}
// 6) 열 글을 잠깐 적어 둠(아이폰 홈 화면 앱이 첫 화면으로만 열릴 때 화면이 이어서 엶)
{
  const t = load([]);
  const before = Date.now();
  await t.click('#/post/13');
  const p = JSON.parse(t.store.get('pending') || 'null');
  check('열 글을 적어 둠', p && p.hash === '#/post/13' && p.at >= before, p);
}
// 7) 앱 창 기억은 같은 창이 여러 번 알려도 하나, 최근 20개까지
{
  const t = load([]);
  await t.standalone('a'); await t.standalone('a');
  for (let i = 0; i < 25; i++) await t.standalone('w' + i);
  const ids = JSON.parse(t.store.get('apps')).ids;
  check('앱 창 기억: 중복 없이 최근 20개', ids.length === 20 && ids[19] === 'w24' && new Set(ids).size === 20, ids);
}
// 8) 앱 창이 아닌 곳에서 온 메시지는 무시
{
  const t = load([]);
  await t.click('#/');
  check('다른 메시지는 앱 창으로 기억하지 않음', !t.store.has('apps'));
}

// 9) 앱 알림 아이콘: 로고를 적어 뒀으면 로고, 아니면 기본 아이콘
{
  const t = load([]);
  await t.push({ title: '새 글', body: '', hash: '#/post/1' });
  check('로고가 없으면 기본 아이콘', t.log.shown[0] && t.log.shown[0].opt.icon === 'icons/icon-192.png', t.log.shown);
  t.store.set('brand', JSON.stringify({ logo: 'https://logo.test/a.png', title: '성문' }));
  await t.push({ title: '새 글', body: '', hash: '#/post/2' });
  check('로고가 있으면 알림 아이콘이 로고', t.log.shown[1].opt.icon === 'https://logo.test/a.png' && t.log.shown[1].opt.badge === 'icons/badge-72.png', t.log.shown[1]);
  t.store.set('brand', JSON.stringify({ logo: 'javascript:alert(1)', title: '' }));
  await t.push({ title: '새 글', body: '' });
  check('https 주소가 아니면 기본 아이콘', t.log.shown[2].opt.icon === 'icons/icon-192.png', t.log.shown[2]);
}

const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
