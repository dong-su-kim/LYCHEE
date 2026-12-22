// 리치 lite 화면: 프로필 탭(글·답글·링크, 이미지 탭은 없음)
// MODE=static node server.js 를 띄운 뒤: MODE=static node test-prof-tabs-ui.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const BASE = 'http://localhost:8787/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'run/' + fn, { method: 'POST', body: JSON.stringify(args) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.message); return j.value; });
(async () => {
  const tA = (await api('apiSignup', { handle: 'lothar', password: 'pw-lothar-1', invite: 'lychee-test-invite-2026' })).token;
  const uid = (await api('apiBootstrap', tA, {})).me.id;
  const L1 = (await api('apiCreatePost', tA, '예전 자료 https://old.example', 0, 0, '')).id;
  for (let i = 0; i < 70; i++) await api('apiCreatePost', tA, '평범한 글 ' + i, 0, 0, '');
  const L2 = (await api('apiCreatePost', tA, '새 자료 https://new.example', 0, 0, '')).id;
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 1100, height: 900 } });
  await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const W = await ctx.newPage();
  W.on('pageerror', e => errors.push(String(e)));
  await W.goto(BASE + '#/user/' + uid);
  await W.waitForSelector('#plist .post');
  const tabs = await W.$$eval('.p-tabs [data-act="profile-tab"]', els => els.map(el => el.textContent));
  check('lite: 글·답글·링크 탭(이미지 첨부가 없어 이미지 탭은 없음)', JSON.stringify(tabs) === JSON.stringify(['글', '답글', '링크']), tabs);
  await W.click('.p-tabs [data-tab="links"]');
  await W.waitForFunction(() => document.querySelectorAll('#plist > .post').length === 2 && !document.querySelector('#plist .loading'), null, { timeout: 20000 });
  const got = await W.$$eval('#plist > .post', els => els.map(el => +el.dataset.id));
  check('lite: 링크 탭은 오래된 것까지 이어 받음', JSON.stringify(got) === JSON.stringify([L2, L1]), got);
  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error('CRASH', e); process.exit(1); });
