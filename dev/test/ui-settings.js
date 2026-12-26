// 화면: 설정 분류 목록 → 분류별 화면
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-settings.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = process.env.SHOTS || '/tmp/shots-settings';
require('fs').mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1');
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 1100, height: 860 } });
  await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const P = await ctx.newPage();
  P.on('pageerror', e => errors.push(String(e)));
  P.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
  await P.goto(BASE);
  await P.waitForSelector('#feed');
  const title = () => P.textContent('#view-title').then(t => t.trim());
  const backShown = () => P.isVisible('.topbar .back');

  // 1) 목록
  await P.click('.rail [data-nav="settings"]');
  await P.waitForSelector('.set-list');
  const items = await P.$$eval('.set-list [data-set]', els => els.map(el => [el.dataset.set, el.querySelector('b').textContent, el.querySelector('small').textContent]));
  check('설정은 분류 목록부터', JSON.stringify(items.map(i => i[0])) === JSON.stringify(['profile', 'notify', 'device', 'site', 'siteadmin', 'bot', 'gone', 'aus', 'plugins', 'account']), items);
  check('분류마다 들어 있는 설정을 한 줄로 안내', items.every(i => i[1] && i[2].length > 4), items);
  check('목록에는 폼이 없음', !(await P.$('#profile-form, #notify-form, #pw-form')));
  check('목록 제목은 설정, 뒤로 단추 없음', (await title()) === '설정' && !(await backShown()));
  await P.screenshot({ path: SHOTS + '/list-desktop.png' });

  // 2) 분류마다 그 설정만
  const cases = [
    ['profile', '프로필', '#profile-form', ['#notify-form', '#pw-form']],
    ['notify', '알림', '#notify-form', ['#profile-form']],
    ['device', '이 기기', '#fast-start', ['#profile-form', '#notify-form']],
    ['site', '사이트', '#site-form', ['#profile-form']],
    ['bot', '자동봇', '#bot-form', ['#profile-form']],
    ['account', '계정', '#pw-form', ['#profile-form', '#notify-form']],
  ];
  for (const [id, name, sel, not] of cases) {
    await P.click(`.set-list [data-set="${id}"]`);
    await P.waitForSelector(sel);
    const others = await Promise.all(not.map(s => P.$(s)));
    check(`[${name}]: 제목·주소·내용`, (await title()) === name && P.url().endsWith('#/settings/' + id) && others.every(x => !x), { t: await title(), url: P.url() });
    check(`[${name}]: 뒤로 가면 목록`, await backShown());
    if (id === 'profile') await P.screenshot({ path: SHOTS + '/profile-desktop.png' });
    if (id === 'site') check('[사이트]: 구글 도우미도 함께', !!(await P.$('#helper-form')));
    if (id === 'device') check('[이 기기]: CW 펼치기와 홈 화면 추가', !!(await P.$('#cw-open-all')) && !!(await P.$('[data-act="install-help"], [data-act="install-now"]')));
    if (id === 'account') check('[계정]: 로그아웃', !!(await P.$('#view [data-act="logout"]')));
    await P.click('.topbar .back');
    await P.waitForSelector('.set-list');
  }
  check('뒤로 가기로 목록에 돌아옴', (await title()) === '설정' && P.url().endsWith('#/settings'), P.url());

  // 3) 구분·플러그인은 그 화면으로, 뒤로 가면 설정 목록
  await P.click('.set-list [data-set="aus"]');
  await P.waitForSelector('#au-new');
  check('[구분]은 구분 화면으로', (await title()) === '구분' && await backShown());
  await P.click('.topbar .back');
  await P.waitForSelector('.set-list');
  check('구분에서 뒤로 가면 설정 목록', (await title()) === '설정');
  // 사이트 관리도 설정 안에(왼쪽 메뉴에는 없음). 열려 있는 동안 메뉴는 설정에 불
  check('왼쪽 메뉴에 사이트 관리 없음', !(await P.$('.rail [data-nav="siteadmin"]')));
  await P.click('.set-list [data-set="siteadmin"]');
  await P.waitForSelector('#theme-form [name="logo-url"]');
  check('[사이트 관리]는 사이트 관리 화면으로, 메뉴는 설정에 불', (await title()) === '사이트 관리' && await backShown() && (await P.getAttribute('.rail [data-nav="settings"]', 'aria-current')) === 'page');
  await P.click('.topbar .back');
  await P.waitForSelector('.set-list');
  check('사이트 관리에서 뒤로 가면 설정 목록', (await title()) === '설정');

  // 4) 프로필 저장은 그대로
  await P.click('.set-list [data-set="profile"]');
  await P.waitForSelector('#profile-form');
  await P.fill('#profile-form [name=displayName]', '로타르');
  await P.click('#profile-form [type=submit]');
  await P.waitForSelector('.toast');
  check('프로필 저장', /프로필을 저장했습니다/.test(await P.textContent('.toast')) && (await api('apiBootstrap', tA, {})).me.displayName === '로타르');

  // 5) 주소로 바로 열기 → 뒤로 가면 목록
  await P.goto(BASE + '#/settings/account');
  await P.reload();
  await P.waitForSelector('#pw-form');
  check('주소로 분류 바로 열기', (await title()) === '계정' && await backShown());
  await P.click('.topbar .back');
  await P.waitForSelector('.set-list');
  check('바로 연 분류에서 뒤로 가면 목록', (await title()) === '설정');
  await P.click('.set-list [data-set="notify"]');
  await P.waitForSelector('#notify-form');
  await P.click('.rail [data-nav="settings"]');
  await P.waitForSelector('.set-list');
  check('분류 안에서 왼쪽 메뉴 [설정]을 누르면 목록', (await title()) === '설정' && !(await backShown()));
  await P.goto(BASE + '#/settings/nope');
  await P.reload();
  await P.waitForSelector('.set-list');
  check('없는 분류 주소는 목록으로', (await title()) === '설정');

  // 6) 휴대폰
  const m = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await m.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const M = await m.newPage();
  M.on('pageerror', e => errors.push(String(e)));
  await M.goto(BASE + '#/more');
  await M.waitForSelector('.menu-list');
  check('휴대폰: 더보기에 사이트 관리 없음(설정 안으로)', !(await M.$('.menu-list [data-nav="siteadmin"]')));
  await M.click('.menu-list [data-nav="settings"]');
  await M.waitForSelector('.set-list');
  check('휴대폰: 더보기 → 설정 → 분류 목록', (await M.$$('.set-list [data-set]')).length === 10);
  check('휴대폰: 가로로 넘치지 않음', !(await M.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)));
  await M.screenshot({ path: SHOTS + '/list-mobile.png' });
  // 구글 도우미가 연결되어 긴 주소가 보여도 칸이 화면 밖으로 늘어나지 않음
  await M.click('.set-list [data-set="site"]');
  await M.waitForSelector('#helper-form');
  await M.evaluate(() => { document.querySelector('#helper-state').textContent = '연결됨: https://script.google.com/macros/s/AKfycbz' + 'Q7xR2pL9mN4vK8tW3yH6jF1sD5gA0bC'.repeat(2) + '/exec'; });
  const wide = await M.evaluate(() => [...document.querySelectorAll('#view *')].filter(el => el.getBoundingClientRect().right > document.documentElement.clientWidth + 1).map(el => el.tagName + (el.id ? '#' + el.id : '')));
  check('휴대폰: 긴 도우미 주소가 있어도 칸이 화면 안에', wide.length === 0, wide);
  await M.click('.topbar .back');
  await M.waitForSelector('.set-list');
  await M.click('.set-list [data-set="notify"]');
  await M.waitForSelector('#notify-form');
  check('휴대폰: 알림 분류', (await M.textContent('#view-title')).trim() === '알림');
  await M.screenshot({ path: SHOTS + '/notify-mobile.png' });

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error('CRASH', e); process.exit(1); });
