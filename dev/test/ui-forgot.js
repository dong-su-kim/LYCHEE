// 비밀번호 찾기 화면: 도우미를 연결한 때만 단추, 설정에서 이메일 등록, 로그인 화면에서 요청, 메일의 임시 비밀번호로 로그인(사이트·앱 연결 화면)
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const http = require('http');
const BASE = 'http://127.0.0.1:8787/';
const SHOTS = '/home/claude/rp-cf/test/shots';
require('fs').mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 300) : '')); };
const mails = [];
const helper = http.createServer((req, res) => {
  let s = '';
  req.on('data', d => { s += d; });
  req.on('end', () => { const j = JSON.parse(s); if (j.kind === 'mail') mails.push(JSON.parse(j.data)); res.end(JSON.stringify({ ok: true, value: true })); });
}).listen(9911, '127.0.0.1');
const api = async (fn, ...args) => (await fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) })).json();
async function mailPw(n) { for (let i = 0; i < 50 && mails.length < n; i++) await new Promise(r => setTimeout(r, 100)); return mails[n - 1].body.match(/임시 비밀번호: (\S+)/)[1]; }

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const A = await ctx.newPage();
  const errs = [];
  A.on('pageerror', e => errs.push(e.message));
  await A.goto(BASE);
  await A.waitForSelector('#auth:not([hidden])');
  await A.waitForTimeout(500);
  check('도우미가 없으면 단추 없음', !(await A.isVisible('[data-forgot="open"]')));
  await A.click('[data-auth-tab="signup"]');
  await A.fill('#signup-form [name=handle]', 'lothar');
  await A.fill('#signup-form [name=password]', 'old-pass-1');
  await A.fill('#signup-form [name=invite]', 'lychee-test-invite-2026');
  await A.click('#signup-form [type=submit]');
  await A.waitForSelector('#profile-form', { timeout: 15000 });
  await A.click('#profile-form [type=submit]');
  await A.waitForSelector('#feed');
  const tok = await A.evaluate(() => localStorage.getItem('rp.token'));

  const openAccount = async () => { await A.goto(BASE + '#/settings'); await A.reload(); await A.waitForSelector('#shell:not([hidden])'); await A.evaluate(() => { const b = document.createElement('button'); b.dataset.set = 'account'; document.body.append(b); b.click(); b.remove(); }); await A.waitForSelector('#recover-form'); };
  await openAccount();
  await A.waitForFunction(() => /구글 도우미가 연결되지 않아/.test(document.querySelector('#recover-state').textContent));
  check('도우미가 없으면 입력 막힘', await A.isDisabled('#recover-form [name=email]'));
  await api('apiSetHelper', tok, 'http://127.0.0.1:9911/exec', 'x'.repeat(30));
  await openAccount();
  await A.waitForFunction(() => /등록된 이메일이 없습니다/.test(document.querySelector('#recover-state').textContent));
  await A.fill('#recover-form [name=email]', 'you@example.com');
  await A.fill('#recover-form [name=pw]', 'wrong-pass');
  await A.click('#recover-form [type=submit]');
  await A.waitForFunction(() => /현재 비밀번호가 맞지/.test(document.querySelector('#recover-form .form-err').textContent));
  await A.fill('#recover-form [name=pw]', 'old-pass-1');
  await A.click('#recover-form [type=submit]');
  await A.waitForFunction(() => /등록됨: you@example.com/.test(document.querySelector('#recover-state').textContent));
  check('이메일 등록', true);
  await A.locator('#recover-form').scrollIntoViewIfNeeded();
  await A.waitForTimeout(3500);
  await A.screenshot({ path: SHOTS + '/forgot-settings.png' });

  // 다른 기기의 로그인 화면
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const B = await ctx2.newPage();
  B.on('pageerror', e => errs.push(e.message));
  await B.goto(BASE);
  await B.waitForSelector('[data-forgot="open"]', { state: 'visible' });
  await B.fill('#login-form [name=handle]', 'lothar');
  await B.screenshot({ path: SHOTS + '/forgot-login.png' });
  await B.click('[data-forgot="open"]');
  check('아이디를 이어받음', await B.inputValue('#forgot-form [name=handle]') === 'lothar' && !(await B.isVisible('#login-form')));
  await B.click('#forgot-form [type=submit]');
  await B.waitForSelector('#forgot-done', { state: 'visible' });
  await B.screenshot({ path: SHOTS + '/forgot-done.png' });
  const pw = await mailPw(1);
  await B.click('[data-forgot="close"]');
  await B.fill('#login-form [name=password]', ' ' + pw + ' ');
  await B.click('#login-form [type=submit]');
  await B.waitForSelector('#site-notice', { state: 'visible', timeout: 15000 });
  check('임시 비밀번호로 로그인하고 안내', /임시 비밀번호로 로그인했습니다/.test(await B.textContent('#site-notice')));
  check('다른 기기는 로그아웃', !(await api('apiBootstrap', tok, {})).ok);

  // 앱 연결 화면에서도 임시 비밀번호로
  await api('apiForgotPassword', { handle: 'lothar' });
  const pw2 = await mailPw(2);
  const C = await (await browser.newContext()).newPage();
  await C.goto(BASE + 'app/connected');
  await C.fill('#h', 'lothar');
  await C.fill('#p', pw2);
  await C.click('#lb');
  await C.waitForFunction(() => /연결된 앱이 없습니다/.test(document.body.textContent), null, { timeout: 15000 });
  check('앱 연결 화면에서도 됨', true);
  check('화면 오류 없음', errs.length === 0, errs);
  await browser.close();
  helper.close();
  const ok = results.filter(Boolean).length;
  console.log(`\n${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error('TEST CRASH', e); process.exit(1); });
