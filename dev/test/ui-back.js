// 휴대폰의 뒤로 가기(브라우저 뒤로): 앱이 바로 닫히지 않고 창 → 앞 화면(탭 포함) → 첫 화면에서 닫힘. 앞으로 가기도
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-back.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  const root = await api('apiCreatePost', tB, '성문 앞에서 기다린다.', 0, 0, '');
  await api('apiCreatePost', tA, '곧 간다.', root.id, 0, '');
  await api('apiSaveThread', tA, root.id, true);
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(t => { try { localStorage.setItem('rp.token', t); } catch (e) { /* about:blank */ } }, tA);
  const P = await ctx.newPage();
  P.on('pageerror', e => errors.push(String(e)));
  const view = () => P.evaluate(() => document.documentElement.dataset.view || '');
  const backKey = async () => { await P.goBack({ timeout: 5000 }).catch(() => {}); await P.waitForTimeout(350); };
  await P.goto('about:blank');
  await P.goto(BASE);
  await P.waitForSelector('#feed .post');
  await P.waitForTimeout(400);

  // 1) 탭: 눌러서 옮긴 탭마다 기록
  await P.click('.tabbar [data-nav="notifs"]');
  await P.waitForFunction(() => document.documentElement.dataset.view === 'notifs');
  await backKey();
  check('알림 탭에서 뒤로: 홈으로(앱이 닫히지 않음)', P.url().startsWith(BASE) && (await view()) === 'home', [P.url(), await view()]);
  await P.click('.tabbar [data-nav="profile"]');
  await P.waitForFunction(() => document.documentElement.dataset.view === 'profile');
  await P.click('.tabbar [data-nav="more"]');
  await P.waitForFunction(() => document.documentElement.dataset.view === 'more');
  await backKey();
  check('다른 탭에서 뒤로: 앞 탭(프로필)으로', (await view()) === 'profile', await view());
  await backKey();
  check('한 번 더: 홈', (await view()) === 'home');

  // 2) 화면 → 화면, 여러 번 연달아 뒤로, 앞으로
  await P.click(`#feed .post[data-id="${root.id}"] .post-text`);
  await P.waitForFunction(() => document.documentElement.dataset.view === 'thread');
  check('글을 누르면 타래(주소에 #/post/)', /#\/post\/\d+$/.test(P.url()));
  await P.click('#thread-list .post .name');
  await P.waitForFunction(() => document.documentElement.dataset.view === 'profile');
  await backKey();
  check('프로필에서 뒤로: 타래', (await view()) === 'thread' && /#\/post\//.test(P.url()), P.url());
  await backKey();
  check('연달아 뒤로: 홈', (await view()) === 'home' && /#\/$/.test(P.url()), P.url());
  await P.goForward(); await P.waitForTimeout(350);
  check('앞으로 가기: 다시 타래', (await view()) === 'thread');
  await backKey();

  // 3) 창: 뒤로 가기로 창만 닫힘, 단추로 닫은 창은 남지 않음
  await P.click('.tabbar [data-act="compose"]');
  await P.waitForSelector('#modal:not([hidden]) textarea');
  await backKey();
  check('새 글 창에서 뒤로: 창만 닫힘', (await P.$eval('#modal', m => m.hidden)) && (await view()) === 'home');
  await P.click(`#feed .post[data-id="${root.id}"] [data-act="reply"]`);
  await P.waitForSelector('#modal:not([hidden]) textarea');
  await P.click('#modal [data-npc-toggle]').catch(() => {});
  const npcMenu = await P.waitForSelector('.au-menu', { timeout: 3000 }).then(() => true).catch(() => false);
  if (npcMenu) {
    await backKey();
    check('목록 창(NPC 고르기)에서 뒤로: 목록만 닫힘', !(await P.$('.au-menu')) && !(await P.$eval('#modal', m => m.hidden)));
  }
  await backKey();
  check('답글 창에서 뒤로: 창 닫힘', (await P.$eval('#modal', m => m.hidden)) && (await view()) === 'home');
  await P.click(`#feed .post[data-id="${root.id}"] .post-text`);
  await P.waitForFunction(() => document.documentElement.dataset.view === 'thread');
  await P.click('.thread-note [data-act="read-book"]');
  await P.waitForSelector('.reader');
  await backKey();
  check('책에서 뒤로: 책만 닫힘(타래 그대로)', !(await P.$('.reader')) && (await view()) === 'thread');
  await P.click('.thread-note [data-act="thread-note"]');
  await P.waitForSelector('#note-form');
  await P.click('#modal [data-act="close"]');
  await P.waitForTimeout(200);
  await backKey();
  check('✕로 닫은 창 뒤에는 뒤로 가기 한 번에 앞 화면', (await view()) === 'home', await view());
  await P.click(`#feed .post[data-id="${root.id}"] .post-text`);
  await P.waitForFunction(() => document.documentElement.dataset.view === 'thread');
  await P.click('.topbar .back');
  await P.waitForTimeout(350);
  check('화면 위 ← 단추: 앞 화면(주소도)', (await view()) === 'home' && /#\/$/.test(P.url()), P.url());

  // 4) 첫 화면에서 뒤로: 앱을 떠남
  await backKey();
  check('첫 화면(홈)에서 뒤로: 앱을 떠남', !P.url().startsWith(BASE), P.url());

  // 5) 알림·링크로 바로 연 글: 뒤로 → 홈, 새로 고침해도 그대로
  const Q = await ctx.newPage();
  Q.on('pageerror', e => errors.push(String(e)));
  await Q.goto('about:blank');
  await Q.goto(BASE + '#/post/' + root.id);
  await Q.waitForSelector('#thread-list .post');
  await Q.reload();
  await Q.waitForSelector('#thread-list .post');
  const len = await Q.evaluate(() => history.length);
  await Q.reload();
  await Q.waitForSelector('#thread-list .post');
  check('새로 고침해도 기록 칸이 늘지 않음', (await Q.evaluate(() => history.length)) === len);
  await Q.goBack().catch(() => {});
  await Q.waitForTimeout(400);
  check('글 주소로 바로 연 뒤 뒤로: 홈으로(닫히지 않음)', Q.url().startsWith(BASE) && (await Q.evaluate(() => document.documentElement.dataset.view)) === 'home', Q.url());
  // 주소만 바꿔 연 글(링크)
  await Q.evaluate(id => { location.hash = '#/post/' + id; }, root.id);
  await Q.waitForSelector('#thread-list .post');
  await Q.goBack().catch(() => {});
  await Q.waitForTimeout(400);
  check('링크로 연 글에서 뒤로: 앞 화면', (await Q.evaluate(() => document.documentElement.dataset.view)) === 'home');
  check('스크립트 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
