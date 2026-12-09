// 브라우저 두 개로 새 서버(Cloudflare 로컬)를 씁니다: 가입·로그인(브라우저 PBKDF2), 글·답글·고치기·지우기, 실시간 전달,
// 안 볼 때 쉬기, 연결이 끊겼을 때 주기적 확인으로 이어 가기, 비밀번호 바꾸기, 빠른 시작
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const BASE = 'http://127.0.0.1:8787/'; // Worker 하나가 화면과 서버를 함께
const SHOTS = '/home/claude/rp-cf/test/shots';
require('fs').mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 300) : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function settle(p) {
  await p.waitForFunction(() => !document.querySelector('.is-pending') && !document.querySelector('.list-loading') &&
    (!document.querySelector('#thread-loading') || document.querySelector('#thread-loading').hidden) &&
    (!document.querySelector('#sync-bar') || document.querySelector('#sync-bar').hidden), null, { timeout: 15000 }).catch(() => {});
}

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const mk = async () => {
    const ctx = await browser.newContext({ viewport: { width: 1100, height: 820 } });
    await ctx.addInitScript(() => {
      window.__hidden = false;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__hidden });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (window.__hidden ? 'hidden' : 'visible') });
      // 시험용: 열린 실시간 연결을 붙잡아 둡니다(끊김 시험)
      const WS = window.WebSocket;
      window.__ws = [];
      window.WebSocket = function (u, p) { const w = p ? new WS(u, p) : new WS(u); window.__ws.push(w); return w; };
      window.WebSocket.prototype = WS.prototype;
      Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
    });
    const page = await ctx.newPage();
    const log = { polls: [], calls: {}, bodies: [] };
    page.on('request', r => {
      if (!/127\.0\.0\.1:8787\/api/.test(r.url())) return;
      let fn = '';
      try { const b = JSON.parse(r.postData()); fn = b.fn; log.bodies.push(r.postData()); } catch (e) { /* noop */ }
      log.calls[fn] = (log.calls[fn] || 0) + 1;
      if (fn === 'apiPoll') log.polls.push(Date.now());
    });
    const errs = [];
    page.on('pageerror', e => errs.push(e.message));
    return { ctx, page, log, errs };
  };
  const a = await mk(), b = await mk();
  const A = a.page, B = b.page;

  // ── 가입(비밀번호는 브라우저에서 계산) ──
  for (const [P, h, pw, name] of [[A, 'lothar', 'secret12', '로타르'], [B, 'elena', 'secret34', '엘레나']]) {
    await P.goto(BASE);
    await P.waitForSelector('#auth:not([hidden])');
    await P.click('[data-auth-tab="signup"]');
    await P.fill('#signup-form [name=handle]', h);
    await P.fill('#signup-form [name=password]', pw);
    await P.fill('#signup-form [name=invite]', 'lychee-test-invite-2026');
    await P.click('#signup-form [type=submit]');
    await P.waitForSelector('#profile-form', { timeout: 15000 });
    await P.fill('#profile-form [name=displayName]', name);
    await P.click('#profile-form [type=submit]'); await settle(P);
    await P.waitForSelector('#feed');
  }
  const leaked = a.log.bodies.concat(b.log.bodies).filter(x => /secret12|secret34/.test(x));
  check('가입: 비밀번호가 서버로 가지 않음(증명값만)', leaked.length === 0 && a.log.calls.apiSignup === 1, leaked.slice(0, 1));
  await A.waitForFunction(() => window.__ws.some(w => w.readyState === 1), null, { timeout: 10000 });
  await B.waitForFunction(() => window.__ws.some(w => w.readyState === 1), null, { timeout: 10000 });
  check('두 브라우저 모두 실시간 연결', true);
  await sleep(1500);

  // ── 실시간: 주기적 확인 없이 신호가 올 때만 ──
  const n0 = b.log.polls.length;
  await sleep(6000);
  check('연결돼 있으면 2초 확인을 하지 않음(6초에 0번)', b.log.polls.length - n0 === 0, b.log.polls.length - n0);
  const H = '.composer[data-key="home"]';
  await A.fill(`${H} textarea`, '성문 앞에 섰다. 실시간 시험');
  const t0 = Date.now();
  await A.click(`${H} [type=submit]`);
  await B.waitForFunction(() => document.querySelector('#feed').textContent.includes('실시간 시험'), null, { timeout: 5000 });
  const ms = Date.now() - t0;
  check('상대 화면에 바로 나타남(신호 → 받아 오기)', ms < 2500, ms);
  console.log('   ↳ 올린 뒤 상대 화면에 뜨기까지 ' + ms + 'ms');
  check('그때 확인은 1~2번', b.log.polls.length - n0 >= 1 && b.log.polls.length - n0 <= 2, b.log.polls.length - n0);
  await settle(A);

  // ── 받는 중에 또 바뀌면 곧바로 한 번 더(30초 기다리지 않음) ──
  {
    const tA0 = await A.evaluate(() => localStorage.getItem('rp.token'));
    const apiA = (fn, ...args) => fetch('http://127.0.0.1:8787/api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json());
    await B.route('**/api', async route => {
      if (!/"apiPoll"/.test(route.request().postData() || '')) return route.continue();
      const resp = await route.fetch();
      await sleep(1500); // 서버는 이미 읽었고, 답만 늦게 도착
      route.fulfill({ response: resp });
    });
    await apiA('apiCreatePost', tA0, '경합 시험 첫 글', 0, 0, '');
    await sleep(500); // 첫 글을 받는 중
    await apiA('apiCreatePost', tA0, '경합 시험 둘째 글', 0, 0, '');
    const t1 = Date.now();
    await B.waitForFunction(() => document.querySelector('#feed').textContent.includes('경합 시험 둘째 글'), null, { timeout: 8000 }).catch(() => {});
    const ms2 = Date.now() - t1;
    check('받는 중에 온 신호도 놓치지 않음(곧바로 한 번 더)', ms2 < 6000 && (await B.textContent('#feed')).includes('경합 시험 둘째 글'), ms2);
    await B.unroute('**/api');
    await settle(B);
  }

  // ── 답글(타래에서) → 상대 타래 화면에 바로 ──
  const pid = await A.evaluate(() => +document.querySelector('#feed .post[data-id]').dataset.id);
  await A.goto(BASE + '#/post/' + pid); await A.waitForSelector(`#thread-list .post[data-id="${pid}"]`);
  await B.goto(BASE + '#/post/' + pid); await B.waitForSelector(`#thread-list .post[data-id="${pid}"]`);
  await B.waitForFunction(() => window.__ws.some(w => w.readyState === 1), null, { timeout: 10000 });
  await settle(B);
  const tcSel = '.composer[data-key^="thread."]';
  await B.fill(`${tcSel} textarea`, '엘레나가 답했다.');
  await B.click(`${tcSel} [type=submit]`);
  await A.waitForFunction(() => document.querySelector('#thread-list').textContent.includes('엘레나가 답했다'), null, { timeout: 5000 });
  check('타래를 보고 있으면 상대 답글이 바로 붙음', true);
  await settle(B);

  // ── 고치기·지우기 ──
  const rid = await B.evaluate(() => { const els = document.querySelectorAll('#thread-list .post[data-id]'); return +els[els.length - 1].dataset.id; });
  const tB = await B.evaluate(() => localStorage.getItem('rp.token'));
  const api = (fn, ...args) => fetch('http://127.0.0.1:8787/api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json());
  await api('apiEditPost', tB, rid, '엘레나가 조용히 답했다.', '');
  await A.waitForFunction(() => document.querySelector('#thread-list').textContent.includes('조용히 답했다'), null, { timeout: 5000 });
  check('고친 글이 바로 바뀜', true);
  await api('apiDeletePost', tB, rid);
  await A.waitForFunction(id => !document.querySelector(`#thread-list .post[data-id="${id}"]`) || document.querySelector(`#thread-list .post[data-id="${id}"]`).classList.contains('is-deleted') || !document.querySelector('#thread-list').textContent.includes('조용히 답했다'), rid, { timeout: 5000 });
  check('지운 글이 바로 사라짐', true);
  await A.screenshot({ path: SHOTS + '/01-thread.png' });

  // ── 안 볼 때: 신호가 와도 받지 않다가, 다시 보면 한 번 ──
  await A.goto(BASE); await A.waitForSelector('#feed'); await settle(A);
  await A.waitForFunction(() => window.__ws.some(w => w.readyState === 1), null, { timeout: 10000 });
  await sleep(800);
  await A.evaluate(() => { window.__hidden = true; document.dispatchEvent(new Event('visibilitychange')); });
  await sleep(300);
  const h0 = a.log.polls.length;
  await api('apiCreatePost', tB, '안 보는 동안 쓴 글', 0, 0, '');
  await api('apiCreatePost', tB, '안 보는 동안 쓴 두 번째 글', 0, 0, '');
  await sleep(3000);
  check('안 보는 동안은 받지 않음', a.log.polls.length === h0 && !(await A.textContent('#feed')).includes('안 보는 동안'), a.log.polls.length - h0);
  await A.evaluate(() => { window.__hidden = false; document.dispatchEvent(new Event('visibilitychange')); });
  await A.waitForFunction(() => document.querySelector('#feed').textContent.includes('두 번째 글'), null, { timeout: 5000 });
  await sleep(1000);
  check('다시 보면 한 번에 받음(확인 1번)', a.log.polls.length - h0 === 1, a.log.polls.length - h0);

  // ── 연결이 끊기면 2초 확인으로 이어 가고, 다시 연결됨 ──
  const before = await A.evaluate(() => window.__ws.length);
  const c0 = a.log.polls.length;
  await A.evaluate(() => window.__ws.forEach(w => { try { w.close(); } catch (e) { /* noop */ } }));
  await api('apiCreatePost', tB, '끊긴 동안 쓴 글', 0, 0, '');
  await A.waitForFunction(() => document.querySelector('#feed').textContent.includes('끊긴 동안 쓴 글'), null, { timeout: 5000 });
  check('끊긴 동안에도 새 글이 들어옴(주기적 확인)', a.log.polls.length - c0 >= 1);
  await A.waitForFunction(n => window.__ws.length > n && window.__ws[window.__ws.length - 1].readyState === 1, before, { timeout: 8000 });
  check('곧 다시 연결됨', true);
  await sleep(2500);
  const c1 = a.log.polls.length;
  await sleep(5000);
  check('다시 연결되면 2초 확인 멈춤', a.log.polls.length - c1 === 0, a.log.polls.length - c1);

  // ── 로그아웃 → 로그인(브라우저 PBKDF2) ──
  await A.evaluate(() => { localStorage.removeItem('rp.token'); localStorage.removeItem('rp.snap'); });
  await A.goto(BASE); await A.waitForSelector('#auth:not([hidden])');
  await A.fill('#login-form [name=handle]', 'lothar');
  await A.fill('#login-form [name=password]', 'wrong-pass');
  await A.click('#login-form [type=submit]');
  await A.waitForFunction(() => /맞지 않습니다/.test(document.querySelector('#login-form .form-err').textContent), null, { timeout: 10000 });
  check('틀린 비밀번호 안내', true);
  await A.fill('#login-form [name=password]', 'secret12');
  const tl0 = Date.now();
  await A.click('#login-form [type=submit]');
  await A.waitForSelector('#feed', { timeout: 15000 });
  console.log('   ↳ 로그인(브라우저 계산 포함) ' + (Date.now() - tl0) + 'ms');
  check('로그인 성공, 비밀번호는 보내지 않음', !a.log.bodies.some(x => /secret12|wrong-pass/.test(x)));

  // ── 비밀번호 바꾸기 ──
  await A.goto(BASE + '#/settings/account'); await A.waitForSelector('#pw-form, form[data-pw], form .pw1, [name=pw1]', { timeout: 8000 });
  const pf = await A.$('[name=pw1]');
  const form = await pf.evaluateHandle(el => el.form);
  await (await form.$('[name=old]')).fill('secret12');
  await (await form.$('[name=pw1]')).fill('newpass99');
  await (await form.$('[name=pw2]')).fill('newpass99');
  await (await form.$('[type=submit]')).click();
  await A.waitForFunction(() => /비밀번호를 변경했습니다/.test(document.body.textContent), null, { timeout: 10000 });
  check('비밀번호 바꾸기(설정 화면)', !a.log.bodies.some(x => /newpass99/.test(x)));
  const salt = await api('apiLoginSalt', { handle: 'lothar' });
  check('바꾼 뒤 서버 기록이 새 솔트로', salt.ok && salt.value.salt && salt.value.it === 600000);

  // ── 빠른 시작: 다시 열면 저장해 둔 화면부터 ──
  await A.goto(BASE); await A.waitForSelector('#feed'); await settle(A);
  await A.reload();
  await A.waitForFunction(() => document.querySelector('#feed') && document.querySelector('#feed').textContent.includes('끊긴 동안 쓴 글'), null, { timeout: 5000 });
  check('새로고침해도 바로 화면이 뜸(빠른 시작)', true);
  await settle(A);
  await A.screenshot({ path: SHOTS + '/02-home.png' });

  check('화면 오류 없음', a.errs.length === 0 && b.errs.length === 0, a.errs.concat(b.errs));
  await browser.close();
  const ok = results.filter(Boolean).length;
  console.log(`\n${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error('TEST CRASH', e); process.exit(1); });
