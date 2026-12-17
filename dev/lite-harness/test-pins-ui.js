// 리치 lite 화면: 프로필에 고정한 글(메인트) — 내 프로필에서 고정하면 맨 위 칸에, 다시 열어도 그대로, 해제
// MODE=static node server.js 를 띄운 뒤: MODE=static node test-pins-ui.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const BASE = 'http://localhost:8787/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'run/' + fn, { method: 'POST', body: JSON.stringify(args) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.message); return j.value; });
(async () => {
  const tA = (await api('apiSignup', { handle: 'lothar', password: 'pw-lothar-1', invite: 'lychee-test-invite-2026' })).token;
  const uid = (await api('apiBootstrap', tA, {})).me.id;
  const ids = [];
  for (let i = 1; i <= 4; i++) ids.push((await api('apiCreatePost', tA, '로타르의 글 ' + i, 0, 0, '')).id);
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 1100, height: 900 } });
  await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const W = await ctx.newPage();
  W.on('pageerror', e => errors.push(String(e)));
  await W.goto(BASE + '#/user/' + uid);
  await W.waitForSelector('#plist .post');
  check('lite: 처음엔 고정 칸이 숨겨짐', await W.$eval('#ppins', e => e.hidden));
  await W.click(`#plist .post[data-id="${ids[1]}"] [data-act="pin"]`);
  await W.waitForSelector(`#ppins .post[data-id="${ids[1]}"]`);
  check('lite: 고정하면 맨 위 칸에', /고정한 글/.test(await W.$eval('#ppins .pin-line', e => e.textContent)));
  await W.reload();
  await W.waitForSelector(`#ppins .post[data-id="${ids[1]}"]`, { timeout: 20000 });
  check('lite: 다시 열어도 그대로, 단추는 [고정 해제]', (await W.$eval(`#ppins [data-act="pin"]`, e => e.textContent)) === '고정 해제');
  await W.click(`#ppins [data-act="pin"]`);
  await W.waitForFunction(() => document.querySelector('#ppins').hidden);
  check('lite: 해제하면 칸이 숨겨짐', true);
  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error('CRASH', e); process.exit(1); });
