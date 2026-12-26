// 화면: 구분 화면의 '홈에서 처음 보일 구분'(열 때·새로 고침·로그인·지운 구분·새로 만든 구분)
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-home-start.js
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = process.env.SHOTS || '/tmp/shots-home-start';
require('fs').mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1');
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 1100, height: 860 }, deviceScaleFactor: 2 });
  const P = await ctx.newPage();
  P.on('pageerror', e => errors.push(String(e)));
  await P.goto(BASE);
  await P.evaluate(t => localStorage.setItem('rp.token', t), tA);
  const openHome = async () => { await P.goto('about:blank'); await P.goto(BASE); await P.waitForSelector('#feed .post'); await P.waitForFunction(() => document.querySelector('#sync-bar').hidden); };
  const openAus = async () => { await P.click('.rail [data-nav="aus"]'); await P.waitForSelector('#au-list'); };
  const tab = () => P.getAttribute('.au-tabs [aria-selected="true"]', 'data-au');
  const texts = () => P.$$eval('#feed .post', els => els.map(e => e.textContent).join('|'));

  await api('apiCreatePost', tA, '기본 글', 0, 0, '');
  await openHome();
  await openAus();
  check('구분이 없으면 고르는 칸도 없음', !(await P.$('#au-start')));

  const mk = async name => (await api('apiSaveAu', tA, { name })).aus.find(a => a.name === name).id;
  const x = await mk('구분 A'), y = await mk('구분 B');
  await api('apiCreatePost', tA, 'A의 글', 0, x, '');
  await api('apiCreatePost', tA, 'B의 글', 0, y, '');
  await openHome();
  await openAus();
  check('기본값은 마지막으로 본 구분', (await P.inputValue('#au-start')) === 'last');
  check('고를 수 있는 것', JSON.stringify(await P.$$eval('#au-start option', o => o.map(e => e.textContent))) === JSON.stringify(['마지막으로 본 구분', '전체', '기본', '구분 A', '구분 B']));

  await P.selectOption('#au-start', String(x));
  await P.screenshot({ path: SHOTS + '/desktop.png' });
  await openHome();
  check('열면 고른 구분부터', (await tab()) === String(x), await tab());
  await P.waitForFunction(() => /A의 글/.test(document.querySelector('#feed').textContent));
  check('고른 구분의 글만', !/B의 글|기본 글/.test(await texts()), await texts());
  await P.click(`.au-tabs [data-au="${y}"]`);
  await P.waitForFunction(() => /B의 글/.test(document.querySelector('#feed').textContent));
  await openHome();
  check('다른 구분을 보다 닫아도 고른 구분부터', (await tab()) === String(x), await tab());

  await openAus();
  await P.selectOption('#au-start', 'all');
  await P.click('.rail [data-nav="home"]');
  await P.click(`.au-tabs [data-au="${y}"]`);
  await openHome();
  check('전체로 고정', (await tab()) === 'all', await tab());

  await openAus();
  await P.selectOption('#au-start', '0');
  await openHome();
  check('기본으로 고정', (await tab()) === '0', await tab());

  await openAus();
  await P.selectOption('#au-start', 'last');
  await P.click('.rail [data-nav="home"]');
  await P.click(`.au-tabs [data-au="${y}"]`);
  await openHome();
  check('마지막으로 본 구분이면 예전처럼 유지', (await tab()) === String(y), await tab());

  // 방금 만든 구분을 고르고 바로 닫음: 저장해 둔 화면(빠른 시작)에도 그 구분이 있어야 함
  await openAus();
  await P.fill('#au-new [name=name]', '구분 C');
  await P.click('#au-new [type=submit]');
  await P.waitForSelector('#au-start option:has-text("구분 C")', { state: 'attached' });
  await P.selectOption('#au-start', { label: '구분 C' });
  const z = await P.inputValue('#au-start');
  await P.goto('about:blank'); await P.goto(BASE);
  await P.waitForSelector('.au-tabs');
  await P.waitForFunction(() => document.querySelector('#sync-bar').hidden);
  check('방금 만든 구분도 열 때 바로', (await tab()) === z, await tab());

  // 다른 기기에서 지운 구분
  await api('apiDeleteAu', tA, +z);
  await openHome();
  check('지운 구분이면 전체로', (await tab()) === 'all', await tab());
  await openAus();
  check('고르는 칸도 전체로', (await P.inputValue('#au-start')) === 'all');

  // 로그아웃했다 로그인해도
  await P.selectOption('#au-start', String(x));
  await P.click('.rail [data-nav="home"]');
  await P.click(`.au-tabs [data-au="${y}"]`);
  await P.evaluate(() => { localStorage.removeItem('rp.token'); });
  await P.goto('about:blank'); await P.goto(BASE);
  await P.waitForSelector('#login-form');
  await P.fill('#login-form [name=handle]', 'lothar'); await P.fill('#login-form [name=password]', 'pw-lothar-1');
  await P.click('#login-form [type=submit]');
  await P.waitForSelector('.au-tabs', { timeout: 20000 });
  check('로그인한 뒤에도 고른 구분부터', (await tab()) === String(x), await tab());

  await P.setViewportSize({ width: 390, height: 844 });
  await P.goto(BASE + '#/aus');
  await P.waitForSelector('#au-start');
  check('휴대폰 너비에서 넘치지 않음', await P.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await P.screenshot({ path: SHOTS + '/mobile.png' });
  check('화면 오류 없음', !errors.length, errors);
  await b.close();
  console.log(`${results.filter(Boolean).length}/${results.length}`);
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
