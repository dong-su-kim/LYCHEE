// 리치 lite 화면: 봇 답글 알림, 알림 삭제·모두 삭제, 북마크(google.script.run 흉내, MODE=gas)
// node server.js 를 띄운 뒤: node test-marks-ui.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const BASE = 'http://localhost:8787/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'run/' + fn, { method: 'POST', body: JSON.stringify(args) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.message); return j.value; });
const STATIC = process.env.MODE === 'static';
// Apps Script 창에서는 주소에 화면이 남지 않아 새로 열면 홈부터 → 다시 그 화면으로
async function reopen(P, nav) {
  await P.reload();
  if (STATIC) return;
  await P.waitForSelector('#feed');
  await P.click(`.rail .nav[data-nav="${nav}"]`);
}
const signup = async (handle, pw) => (await api('apiSignup', { handle, password: pw, invite: 'lychee-test-invite-2026' })).token;

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  const root = await api('apiCreatePost', tA, '성문 앞에서 기다린다.', 0, 0, '');

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 1100, height: 900 } });
  await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  // 알림창에 한 번이라도 그려진 글 번호를 모두 적어 둡니다(서버 답이 오기 전 잠깐 보였다 사라지는 것까지)
  await ctx.addInitScript(() => {
    window.__seen = new Set();
    new MutationObserver(() => document.querySelectorAll('#nlist .post').forEach(el => window.__seen.add(+el.dataset.id)))
      .observe(document, { childList: true, subtree: true });
  });
  const P = await ctx.newPage();
  P.on('pageerror', e => errors.push(String(e)));
  P.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
  await P.goto(BASE);
  await P.waitForSelector('#feed .post');
  await P.waitForTimeout(500);

  // 1) 상대가 내 글에 봇을 부르는 답글 → 알림 두 개(답글, 봇 답글)
  const reply = await api('apiCreatePost', tB, '@bot [1d20] 판정합니다', root.id, 0, '');
  await P.waitForFunction(id => !!document.querySelector(`#feed .post[data-id="${id}"]`), reply.bot.id, { timeout: 10000 });
  await P.waitForTimeout(300);
  const badge = await P.$eval('.rail .nav[data-nav="notifs"] .badge', el => el.hidden ? '' : el.textContent);
  check('알림 뱃지: 상대 답글과 봇 답글 두 개', badge === '2', badge);
  await P.click('.rail .nav[data-nav="notifs"]');
  await P.waitForSelector('#nlist .post');
  await P.waitForTimeout(400);
  let nl = await P.$$eval('#nlist > .post', els => els.map(el => +el.dataset.id));
  check('알림창에 봇 답글이 보임', nl.includes(reply.bot.id) && nl.includes(reply.id), nl);

  // 2) 알림 하나 삭제
  await P.click(`#nlist .post[data-id="${reply.bot.id}"] [data-act="notif-hide"]`);
  await P.waitForFunction(id => !document.querySelector(`#nlist .post[data-id="${id}"]`), reply.bot.id);
  await P.waitForSelector('.toast');
  check('삭제하면 알림창에서 바로 빠지고 안내가 뜸', /알림을 삭제했습니다/.test(await P.textContent('.toast')));
  await reopen(P, 'notifs');
  await P.waitForSelector('#nlist .post');
  await P.waitForTimeout(600);
  nl = await P.$$eval('#nlist > .post', els => els.map(el => +el.dataset.id));
  check('다시 열어도 삭제한 알림은 없음', !nl.includes(reply.bot.id) && nl.includes(reply.id), nl);
  let seen = await P.evaluate(() => [...window.__seen]);
  check('새로 열 때 삭제한 알림이 잠깐도 보이지 않음', !seen.includes(reply.bot.id) && seen.includes(reply.id), seen);
  check('타래에는 봇 답글이 그대로', (await api('apiThread', tA, root.id)).posts.some(p => p.id === reply.bot.id));

  // 3) 알림 모두 삭제(확인 창)
  check('[알림 모두 삭제] 단추가 보임', await P.isVisible('[data-act="notif-clear"]'));
  await P.click('[data-act="notif-clear"]');
  await P.waitForSelector('.confirm');
  check('확인 창: 글은 삭제되지 않는다고 알림', /글은 삭제되지 않습니다/.test(await P.textContent('.confirm')));
  await P.click('.confirm [data-c="1"]');
  await P.waitForFunction(() => !document.querySelector('#nlist .post'));
  await P.waitForTimeout(300);
  check('모두 삭제하면 빈 알림창', /아직 받은 멘션이 없습니다/.test(await P.textContent('#nlist')));
  check('비었으면 [알림 모두 삭제] 단추를 숨김', !(await P.isVisible('[data-act="notif-clear"]')));
  await reopen(P, 'notifs');
  await P.waitForSelector('#nlist');
  await P.waitForTimeout(1500);
  seen = await P.evaluate(() => [...window.__seen]);
  check('모두 삭제한 뒤 새로 열 때 예전 알림이 잠깐도 보이지 않음', seen.length === 0 && /아직 받은 멘션이 없습니다/.test(await P.textContent('#nlist')), seen);

  // 4) 북마크
  await P.click('.rail .nav[data-nav="home"]');
  await P.waitForSelector(`#feed .post[data-id="${root.id}"]`);
  const bmSel = `#feed .post[data-id="${root.id}"] [data-act="bookmark"]`;
  check('글마다 [북마크] 단추', (await P.textContent(bmSel)).trim() === '북마크' && (await P.getAttribute(bmSel, 'aria-pressed')) === 'false');
  await P.click(bmSel);
  await P.waitForFunction(sel => document.querySelector(sel).getAttribute('aria-pressed') === 'true', bmSel);
  check('누르면 [북마크 해제]로 바뀜', (await P.textContent(bmSel)).trim() === '북마크 해제');
  await P.waitForTimeout(400);
  await P.click(`#feed .post[data-id="${reply.id}"] [data-act="bookmark"]`);
  await P.waitForTimeout(400);
  await P.click('.rail .nav[data-nav="bookmarks"]');
  await P.waitForSelector('#blist .post');
  let bl = await P.$$eval('#blist > .post', els => els.map(el => +el.dataset.id));
  check('북마크 화면: 최근에 북마크한 것부터', JSON.stringify(bl) === JSON.stringify([reply.id, root.id]), bl);
  check('화면 제목이 북마크', (await P.textContent('#view-title')).trim() === '북마크');
  await P.click(`#blist .post[data-id="${reply.id}"] [data-act="bookmark"]`);
  await P.waitForFunction(id => !document.querySelector(`#blist .post[data-id="${id}"]`), reply.id);
  bl = await P.$$eval('#blist > .post', els => els.map(el => +el.dataset.id));
  check('북마크 화면에서 해제하면 목록에서 빠짐', JSON.stringify(bl) === JSON.stringify([root.id]), bl);
  await reopen(P, 'bookmarks');
  await P.waitForSelector('#blist .post');
  bl = await P.$$eval('#blist > .post', els => els.map(el => +el.dataset.id));
  check('다시 열어도 그대로', JSON.stringify(bl) === JSON.stringify([root.id]), bl);
  if (STATIC) check('주소로 북마크 화면을 열 수 있음', /#\/bookmarks$/.test(P.url()), P.url());
  await P.click(`#blist .post[data-id="${root.id}"] [data-act="bookmark"]`);
  await P.waitForFunction(() => !document.querySelector('#blist .post'));
  check('비면 안내 문구', /북마크한 글이 없습니다/.test(await P.textContent('#blist')));

  // 5) 모바일: 더보기에 북마크
  const m = await b.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true });
  await m.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const M = await m.newPage();
  M.on('pageerror', e => errors.push(String(e)));
  await M.goto(BASE + (STATIC ? '#/more' : ''));
  if (!STATIC) { await M.waitForSelector('.tabbar [data-nav="more"]'); await M.click('.tabbar [data-nav="more"]'); }
  await M.waitForSelector('.menu-list');
  check('모바일 더보기 맨 위에 북마크', (await M.textContent('.menu-list button:first-child')).trim() === '북마크');
  await M.click('.menu-list [data-nav="bookmarks"]');
  await M.waitForSelector('#blist');
  check('모바일에서 북마크 화면일 때 더보기 탭이 켜짐', await M.$eval('.tabbar [data-nav="more"]', el => el.classList.contains('active') || el.getAttribute('aria-current') === 'page'));

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error('CRASH', e); process.exit(1); });
