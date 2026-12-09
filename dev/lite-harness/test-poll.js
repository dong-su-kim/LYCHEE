// 새 글 확인: 보고 있을 때 2초, 안 볼 때는 멈췄다가 다시 볼 때 한 번
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const BASE = 'http://localhost:8787/';
const STATIC = process.env.MODE === 'static';
const results = [];
function check(name, cond, extra) {
  results.push(!!cond);
  console.log((cond ? '통과 ' : '실패 ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
}
const run = (fn, args) => fetch(BASE + 'run/' + fn, { method: 'POST', body: JSON.stringify(args) }).then(r => r.json());
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const tA = (await run('apiSignup', [{ handle: 'lothar', password: 'secret12', invite: 'lychee-test-invite-2026' }])).value.token;
  const tB = (await run('apiSignup', [{ handle: 'elena', password: 'secret34', invite: 'lychee-test-invite-2026' }])).value.token;
  check('서버 기본값: 2초, 안 볼 때 0(멈춤)', (await run('apiPublic', [])).value.cfg.pollMs === 2000 && (await run('apiPublic', [])).value.cfg.pollHiddenMs === 0);
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 800 } });
  await ctx.addInitScript(t => {
    localStorage.setItem('rp.token', t);
    // 화면 보임/숨김을 테스트에서 바꿀 수 있게
    window.__hidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__hidden });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (window.__hidden ? 'hidden' : 'visible') });
  }, tA);
  const A = await ctx.newPage();
  const polls = [];
  A.on('request', r => {
    const u = r.url();
    let fn = '';
    if (STATIC && /8788\/exec/.test(u)) { try { fn = JSON.parse(r.postData()).fn; } catch (e) { /* noop */ } }
    if (!STATIC && /\/run\//.test(u)) fn = u.split('/run/')[1];
    if (fn === 'apiPoll') polls.push(Date.now());
  });
  await A.goto(BASE);
  await A.waitForSelector('#feed');
  await sleep(1500);
  const n0 = polls.length;
  await sleep(8000);
  const visibleCount = polls.length - n0;
  check('보고 있을 때: 2초 간격(8초에 3~5번)', visibleCount >= 3 && visibleCount <= 5, visibleCount);
  const gaps = polls.slice(-4).map((t, i, a) => i ? t - a[i - 1] : 0).slice(1);
  check('간격이 2초 안팎', gaps.every(g => g > 1700 && g < 3500), gaps);

  // 안 보기
  await A.evaluate(() => { window.__hidden = true; document.dispatchEvent(new Event('visibilitychange')); });
  await sleep(500);
  const h0 = polls.length;
  const p1 = (await run('apiCreatePost', [tB, '안 보는 동안 쓴 글', 0, 0, ''])).value;
  const p2 = (await run('apiCreatePost', [tB, '안 보는 동안 쓴 두 번째 글', 0, 0, ''])).value;
  await run('apiEditPost', [tB, p1.id, '안 보는 동안 쓰고 고친 글', '']);
  await sleep(10000);
  check('안 보는 10초 동안 확인 0번', polls.length === h0, polls.length - h0);
  check('그동안 화면은 그대로', !(await A.textContent('#feed')).includes('안 보는 동안'));
  const pr = (await run('apiPoll', [tB, 0, 0, null, 0, true])).value;
  check('접속 기록은 서버에서 보내지도 않음', !('presence' in pr));

  // 다시 보기 → 한 번
  const v0 = polls.length;
  await A.evaluate(() => { window.__hidden = false; document.dispatchEvent(new Event('visibilitychange')); });
  await A.waitForFunction(() => document.querySelector('#feed').textContent.includes('두 번째 글'), null, { timeout: 5000 });
  const t0 = Date.now();
  const firstAfter = polls[v0];
  check('다시 보면 곧바로 한 번 확인(0.5초 안)', firstAfter && firstAfter - (t0 - 5000) >= 0, firstAfter ? t0 - firstAfter : null);
  const feed = await A.textContent('#feed');
  check('밀린 글·수정이 한꺼번에 반영', feed.includes('두 번째 글') && feed.includes('쓰고 고친 글') && !feed.includes('안 보는 동안 쓴 글'));
  await sleep(1200);
  check('돌아온 직후 확인은 한 번뿐', polls.length - v0 === 1, polls.length - v0);
  await sleep(5000);
  check('그다음은 다시 2초 간격', polls.length - v0 >= 3 && polls.length - v0 <= 5, polls.length - v0);

  // 숨김·보임을 빠르게 반복해도 확인이 겹치지 않음
  const r0 = polls.length;
  await A.evaluate(async () => {
    for (let i = 0; i < 5; i++) {
      window.__hidden = true; document.dispatchEvent(new Event('visibilitychange'));
      window.__hidden = false; document.dispatchEvent(new Event('visibilitychange'));
    }
  });
  await sleep(1000);
  check('빠르게 왔다 갔다 해도 한 번', polls.length - r0 <= 2, polls.length - r0);
  // 접속 중 표시 없음: 상대 이름·아이디만
  const side = await A.textContent('#presence');
  check('오른쪽 칸: 상대 이름과 아이디만, 접속 여부는 없음', side.includes('@elena') && !/접속|있었어요/.test(side) && !(await A.$('#presence .dot, #top-presence .dot')), side);
  const st = await fetch(BASE + '__state').then(r => r.json()).catch(() => ({}));
  check('서버 캐시에 접속(seen) 기록이 안 생김', Array.isArray(st.cacheKeys) && !st.cacheKeys.some(k => k.startsWith('seen_')) && st.cacheKeys.some(k => k.startsWith('look_')), st.cacheKeys);
  await browser.close();
  const ok = results.filter(Boolean).length;
  console.log(`\n${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error('TEST CRASH', e); process.exit(1); });
