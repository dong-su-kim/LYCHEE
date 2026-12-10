// 화면: 알림을 눌러 연 글 이어 열기(아이폰 홈 화면 앱 대비), 같은 알림 두 번 열지 않기, 설치한 앱 창을 서비스 워커에 알리기
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-notif-open.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };

const putPending = (P, hash, ago) => P.evaluate(([h, a]) => caches.open('lychee-meta').then(c => c.put('pending', new Response(JSON.stringify({ hash: h, at: Date.now() - a })))), [hash, ago || 0]);
const hasPending = P => P.evaluate(() => caches.open('lychee-meta').then(c => c.match('pending')).then(r => !!r));
const view = P => P.evaluate(() => ({ name: document.documentElement.dataset.view, id: (location.hash.match(/^#\/post\/(\d+)/) || [])[1], hist: history.length }));

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1');
  const post = await api('apiCreatePost', tA, '성문 앞에서 기다린다.', 0, 0, '');
  const hash = '#/post/' + post.id;

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 1100, height: 900 } });
  await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const P = await ctx.newPage();
  P.on('pageerror', e => errors.push(String(e)));
  P.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
  await P.goto(BASE);
  await P.waitForSelector('#feed .post');
  await P.evaluate(() => navigator.serviceWorker.ready);

  // 1) 앱이 첫 화면으로만 열렸을 때: 적어 둔 글을 이어서 엶, 적어 둔 것은 지움
  await putPending(P, hash);
  await P.goto(BASE);
  await P.waitForFunction(() => document.documentElement.dataset.view === 'thread', null, { timeout: 8000 }).catch(() => {});
  const v1 = await view(P);
  check('첫 화면으로 열려도 알림의 글로 이어서 엶', v1.name === 'thread' && String(v1.id) === String(post.id), v1);
  check('이어서 연 뒤 적어 둔 글은 지움', !(await hasPending(P)));

  // 2) 2분이 지난 기록은 무시
  await P.goto(BASE);
  await P.waitForSelector('#feed .post');
  await putPending(P, hash, 200000);
  await P.goto(BASE);
  await P.waitForSelector('#feed .post');
  await P.waitForTimeout(800);
  check('2분 넘은 기록은 열지 않음', (await view(P)).name === 'home', await view(P));
  check('오래된 기록도 지움', !(await hasPending(P)));

  // 3) 열려 있던 앱이 다시 보일 때(visibilitychange) 적어 둔 글을 엶
  await putPending(P, hash);
  await P.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await P.waitForFunction(() => document.documentElement.dataset.view === 'thread', null, { timeout: 5000 }).catch(() => {});
  const v3 = await view(P);
  check('다시 보일 때 적어 둔 글을 엶', v3.name === 'thread' && String(v3.id) === String(post.id), v3);

  // 4) 서비스 워커 메시지와 적어 둔 기록이 같이 와도 한 번만 엶(뒤로 가기 한 번이면 홈)
  await P.goto(BASE);
  await P.waitForSelector('#feed .post');
  await P.waitForTimeout(300);
  const h0 = (await view(P)).hist;
  await putPending(P, hash);
  await P.evaluate(h => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'open', hash: h } })), hash);
  await P.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await P.waitForTimeout(800);
  const v4 = await view(P);
  check('같은 알림은 한 번만 엶', v4.name === 'thread' && v4.hist - h0 <= 1, { v4, h0 });
  await P.goBack();
  await P.waitForTimeout(500);
  check('뒤로 가기 한 번이면 홈', (await view(P)).name === 'home', await view(P));
  check('메시지로 열면 적어 둔 기록을 지움', !(await hasPending(P)));

  // 5) 설치한 앱(홈 화면 앱)으로 연 창이면 서비스 워커에 알림 → 서비스 워커가 이 창을 기억
  const ctx2 = await b.newContext({ viewport: { width: 400, height: 800 } });
  await ctx2.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  await ctx2.addInitScript(() => {
    const mm = window.matchMedia.bind(window);
    window.matchMedia = q => (/display-mode:\s*standalone/.test(q) ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : mm(q));
  });
  const A = await ctx2.newPage();
  A.on('pageerror', e => errors.push(String(e)));
  await A.goto(BASE);
  await A.waitForSelector('#feed .post');
  await A.evaluate(() => navigator.serviceWorker.ready);
  let apps = null;
  for (let i = 0; i < 20 && !apps; i++) {
    await A.waitForTimeout(200);
    apps = await A.evaluate(() => caches.open('lychee-meta').then(c => c.match('apps')).then(r => (r ? r.json() : null)));
  }
  check('앱 창이면 서비스 워커가 이 창을 기억', apps && Array.isArray(apps.ids) && apps.ids.length >= 1, apps);
  const appsTab = await P.evaluate(() => caches.open('lychee-meta').then(c => c.match('apps')).then(r => (r ? r.json() : null)));
  check('브라우저 탭은 앱 창으로 기억하지 않음', appsTab === null, appsTab);

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
