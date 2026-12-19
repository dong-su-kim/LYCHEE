// 꾸미기(테마): 내 꾸미기(나에게만)와 사이트 관리(사이트 이름·로고·글꼴 추가·기본 꾸미기, 두 사람 공용)
// 실시간 미리보기, 저장 → 상대 화면 반영(사이트 관리만), 글꼴 추가, 주입 방어, 로그인 화면 적용
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
// 글 올리기는 서버 답을 기다리지 않고 먼저 보여 주고, 타래는 받아 둔 글부터 보여 줍니다.
// 화면에서 글 번호·순서를 읽기 전에, 보내는 중인 글과 불러오는 중인 타래가 끝나기를 기다립니다.
const settle = pg => pg.waitForFunction(() => !document.querySelector('.is-pending') && !document.querySelector('.list-loading') && !(document.querySelector('#thread-loading') && !document.querySelector('#thread-loading').hidden) && !(document.querySelector('#sync-bar') && !document.querySelector('#sync-bar').hidden), null, { timeout: 15000 });
const fs = require('fs');
const BASE = 'http://localhost:8787/';
const SHOTS = __dirname + '/shots';
const FX = __dirname + '/fixtures/';
const results = [];
const check = (name, cond, extra) => {
  results.push(!!cond);
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 240) : ''));
};
const run = (fn, args) => fetch(BASE + 'run/' + fn, { method: 'POST', body: JSON.stringify(args || []) }).then(r => r.json());
const rootVar = (p, v) => p.evaluate(n => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), v);

// 바깥 주소(이미지·글꼴)를 로컬 파일로 대신 응답
const fontCss = fs.readFileSync(__dirname + '/fonts.css', 'utf8').split('@font-face')
  .filter(b => b.includes("'IBM Plex Sans KR'") && b.includes('font-weight: 400'))
  .map(b => '@font-face' + b.replace("'IBM Plex Sans KR'", "'Test Gaegu'").replace(/url\(\/fonts\//g, 'url(https://fonts.example.com/files/'))
  .join('\n');
async function routes(ctx) {
  await ctx.route('https://example.com/bg.png', r => r.fulfill({ path: FX + 'bg.png', contentType: 'image/png' }));
  await ctx.route('https://example.com/logo.png', r => r.fulfill({ path: FX + 'logo.png', contentType: 'image/png' }));
  await ctx.route('https://fonts.example.com/test.css', r => r.fulfill({ body: fontCss, contentType: 'text/css', headers: { 'access-control-allow-origin': '*' } }));
  await ctx.route('https://fonts.example.com/files/**', r => r.fulfill({ path: __dirname + '/fonts/' + r.request().url().split('/files/')[1], contentType: 'font/woff2', headers: { 'access-control-allow-origin': '*' } }));
  await ctx.route('https://cdn.jsdelivr.net/**', r => r.fulfill({ status: 404, body: '' }));
  await ctx.route('https://lh3.googleusercontent.com/**', r => r.fulfill({ path: FX + 'bg.png', contentType: 'image/png' }));
}

async function signup(page, handle, pw) {
  await page.goto(BASE);
  await page.waitForSelector('#auth:not([hidden])');
  await page.click('[data-auth-tab="signup"]');
  await page.fill('#signup-form [name=handle]', handle);
  await page.fill('#signup-form [name=password]', pw);
  await page.fill('#signup-form [name=invite]', 'lychee-test-invite-2026');
  await page.click('#signup-form [type=submit]'); await settle(page);
  await page.waitForSelector('#profile-form');
  await page.click('#profile-form [type=submit]'); await settle(page);
  await page.waitForSelector('#feed');
}
// 정적 사이트는 새로고침해도 보던 화면(주소의 #/…)이 남으므로 홈 주소로 바꾼 뒤 새로고침
async function reopenHome(page) {
  await page.evaluate(() => { location.hash = '#/'; });
  await page.reload();
  await page.waitForSelector('#feed');
}
async function setRange(page, name, value) {
  await page.$eval(`#theme-form [name="${name}"]`, (el, v) => {
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, String(value));
}

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const cA = await browser.newContext({ viewport: { width: 1320, height: 900 }, acceptDownloads: true });
  const cB = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await routes(cA); await routes(cB);
  const A = await cA.newPage();
  const B = await cB.newPage();
  const errors = [];
  for (const [n, p] of [['A', A], ['B', B]]) {
    p.on('pageerror', e => errors.push(n + ': ' + e.message));
    p.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL|ERR_CONNECTION|ERR_NAME|status of 404|ERR_FAILED/.test(m.text())) errors.push(n + ' console: ' + m.text()); });
  }
  await signup(A, 'lothar', 'secret12');
  await signup(B, 'elena', 'secret34');
  await A.fill('.composer[data-key="home"] textarea', '성문 앞에서 그는 잠시 하늘을 올려다보았다.\n“늦었군. 해가 지기 전에 숲을 지나야 해.”');
  await A.click('.composer[data-key="home"] [type=submit]'); await settle(A);
  await A.waitForSelector('#feed .post');
  const state = p => p.textContent('#theme-state');

  // ── 1. 내 꾸미기: 실시간 미리보기 ──
  await A.click('.rail [data-nav="theme"]');
  await A.waitForSelector('#theme-form');
  check('my theme page: using site default at first', (await state(A)).includes('사이트 기본 꾸미기를 사용'), await state(A));
  check('my theme has no site fields (logo, title, font add)', !(await A.$('#theme-form [name="logo-url"]')) && !(await A.$('#theme-form [name="site-title"]')) && !(await A.$('#theme-form [name="font-src"]')));
  check('my theme links to site admin', !!(await A.$('.theme-head [data-nav="siteadmin"]')));
  await A.click('[data-preset="parchment"]');
  check('preset applies instantly (preview)', await rootVar(A, '--bg') === '#ebe2cf', await rootVar(A, '--bg'));
  check('state shows unsaved change', (await state(A)).includes('저장하지 않은'));
  check('partner unaffected before save', await rootVar(B, '--bg') !== '#ebe2cf');
  await A.fill('#theme-form [name="c-accent"]', '#7a2e3b');
  check('editing a color switches to custom', await rootVar(A, '--accent') === '#7a2e3b' &&
    await A.$eval('[data-preset="parchment"]', b => b.getAttribute('aria-pressed')) === 'false');
  check('derived button text color readable', await rootVar(A, '--accent-ink') === '#ffffff');
  await setRange(A, 'b-size', 19);
  await setRange(A, 'b-line', 2);
  await setRange(A, 'b-track', 0.02);
  await setRange(A, 'u-size', 16);
  await setRange(A, 'u-track', 0.01);
  const sampleCss = await A.$eval('.theme-sample .post-text', el => { const c = getComputedStyle(el); return [c.fontSize, c.lineHeight, c.letterSpacing]; });
  check('body size / line height / letter spacing applied', JSON.stringify(sampleCss) === JSON.stringify(['19px', '38px', '0.38px']), sampleCss);
  check('UI size scales rem-based interface', await A.evaluate(() => getComputedStyle(document.documentElement).fontSize) === '16px' &&
    Math.abs(parseFloat(await A.$eval('.rail .nav span', el => getComputedStyle(el).fontSize)) - 16.533) < 0.01, await A.$eval('.rail .nav span', el => getComputedStyle(el).fontSize));
  check('slider shows value', (await A.textContent('output[data-for="b-track"]')) === '+0.02em', await A.textContent('output[data-for="b-track"]'));
  await A.fill('#theme-form [name="bg-url"]', 'https://example.com/bg.png');
  await setRange(A, 'bg-dim', 35);
  await setRange(A, 'bg-panel', 88);
  const bgImg = await A.evaluate(() => document.body.style.backgroundImage);
  check('background image applied with dim layer', bgImg.includes('url("https://example.com/bg.png")') && bgImg.includes('35%'), bgImg);
  check('panel opacity applied', await rootVar(A, '--panel') === '88%');
  // 저장하지 않고 나가면 되돌림
  await A.click('.rail [data-nav="home"]');
  check('leaving without saving reverts preview', !(await A.evaluate(() => document.body.style.backgroundImage)) && await rootVar(A, '--bg') !== '#ebe2cf');
  await A.click('.rail [data-nav="theme"]');
  check('draft discarded on return', await A.$eval('[data-preset="auto"]', b => b.getAttribute('aria-pressed')) === 'true');

  // ── 2. 사이트 관리(설정 안의 항목): 로고·이름 ──
  check('site admin is not in the side menu', !(await A.$('.rail [data-nav="siteadmin"]')));
  await A.click('.rail [data-nav="settings"]');
  await A.waitForSelector('.set-list [data-set="siteadmin"]');
  check('settings list has site admin (after 사이트)', /사이트 관리/.test(await A.textContent('.set-list [data-set="siteadmin"]')) && await A.evaluate(() => { const b = [...document.querySelectorAll('.set-list [data-set]')].map(x => x.dataset.set); return b.indexOf('siteadmin') === b.indexOf('site') + 1; }));
  await A.click('.set-list [data-set="siteadmin"]');
  await A.waitForSelector('#theme-form [name="logo-url"]');
  check('site admin page: title, site fields, default look heading, 설정 lit', (await A.textContent('#view-title')) === '사이트 관리' && !!(await A.$('#theme-form [name="font-src"]')) && (await A.textContent('.theme-sub')) === '기본 꾸미기' && (await A.getAttribute('.rail [data-nav="settings"]', 'aria-current')) === 'page');
  await A.fill('#theme-form [name="logo-url"]', 'https://example.com/logo.png');
  await A.fill('#theme-form [name="site-title"]', '로타르와 엘레나의 밤');
  await A.uncheck('#theme-form [name="show-title"]');
  check('logo replaces mark in menu', await A.$('.brand img.logo-img') !== null);
  check('site title updated and hidden next to logo', (await A.textContent('.brand-title')) === '로타르와 엘레나의 밤' &&
    await A.$eval('.brand-title', el => getComputedStyle(el).display) === 'none');
  await A.check('#theme-form [name="show-title"]');

  // ── 3. 글꼴 추가(사이트 관리): 눈누 코드, CSS 주소, 잘못된 입력 ──
  await A.fill('#theme-form [name="font-src"]', "@font-face {\n    font-family: 'KyoboHandwriting2019';\n    src: url('https://cdn.jsdelivr.net/gh/projectnoonnu/noonfonts_20-04@1.0/KyoboHand.woff') format('woff');\n    font-weight: normal;\n    font-style: normal;\n}");
  await A.click('[data-act="font-add"]');
  await A.waitForFunction(() => document.querySelectorAll('.font-row').length === 1);
  check('noonnu @font-face code parsed', (await A.textContent('.font-row')).includes('KyoboHandwriting2019'));
  await A.fill('#theme-form [name="font-src"]', '<link href="https://fonts.example.com/test.css" rel="stylesheet">');
  await A.fill('#theme-form [name="font-family"]', 'Test Gaegu');
  await A.click('[data-act="font-add"]');
  await A.waitForFunction(() => document.querySelectorAll('.font-row').length === 2);
  check('CSS link + family name added', (await A.textContent('.font-list')).includes('Test Gaegu'));
  for (const [src, why] of [
    ["@font-face { font-family: 'X'; } body { display:none }", 'no url'],
    ["@font-face { font-family: \"X'; } body{display:none} /*\"; src: url('https://a.com/x.woff2'); }", 'quote in family'],
    ["@font-face { font-family: 'Y'; src: url('https://a.com/x).woff2'); }", 'paren url'],
    ['javascript:alert(1)', 'not https'],
  ]) {
    await A.fill('#theme-form [name="font-src"]', src);
    await A.fill('#theme-form [name="font-family"]', '');
    await A.click('[data-act="font-add"]');
    check('font input rejected: ' + why, (await A.textContent('#font-err')).length > 0 && (await A.$$('.font-row')).length === 2, await A.textContent('#font-err'));
  }
  // KyoboHandwriting은 이 시험에서 받을 수 없어 빼고 시작
  await A.click('[data-font-del]');
  await A.waitForFunction(() => document.querySelectorAll('.font-row').length === 1);

  // 기본 꾸미기: 밤, 배경, 글자, 화면 글꼴 = 추가한 글꼴 → 저장
  await A.click('[data-preset="night"]');
  await A.fill('#theme-form [name="bg-url"]', 'https://example.com/bg.png');
  await setRange(A, 'bg-dim', 30);
  await setRange(A, 'bg-panel', 86);
  await setRange(A, 'b-size', 17.5);
  await setRange(A, 'b-line', 1.9);
  const gaeguKey = await A.$eval('select[name="f-ui"] optgroup[label="추가한 글꼴"] option', o => o.value);
  await A.selectOption('select[name="f-ui"]', gaeguKey);
  await A.waitForFunction(() => document.fonts.check("16px 'Test Gaegu'", '가'), null, { timeout: 8000 }).catch(() => {});
  check('custom font actually loaded', await A.evaluate(() => document.fonts.check("16px 'Test Gaegu'", '가')));
  await A.screenshot({ path: SHOTS + '/30-theme-editor.png', fullPage: true });
  await A.click('[data-act="theme-save"]');
  await A.waitForFunction(() => document.querySelector('#theme-state').textContent.includes('저장된'));
  check('site admin saved', true);

  // ── 4. 상대 화면에 실시간 반영(상대는 내 꾸미기가 없어 기본 꾸미기) ──
  await B.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() === '#15141c' && document.body.style.backgroundImage.includes('bg.png'), null, { timeout: 15000 });
  check('partner gets site default look live via poll', true);
  check('partner gets UI font', (await rootVar(B, '--font-ui')).startsWith("'Test Gaegu'"));
  check('partner gets site title', await B.evaluate(() => document.title) === '로타르와 엘레나의 밤' || (await B.textContent('.brand-title')) === '로타르와 엘레나의 밤');

  // ── 5. 내 꾸미기 저장: 나에게만 ──
  await A.click('.rail [data-nav="theme"]');
  await A.waitForSelector('#theme-form');
  check('my theme starts from what I see (site default)', await A.$eval('[data-preset="night"]', b => b.getAttribute('aria-pressed')) === 'true');
  check('site fonts selectable in my theme', !!(await A.$('select[name="f-body"] optgroup[label="추가한 글꼴"] option')));
  await A.click('[data-preset="parchment"]');
  await A.selectOption('select[name="f-body"]', gaeguKey);
  await A.click('[data-act="theme-save"]');
  await A.waitForFunction(() => document.querySelector('#theme-state').textContent.includes('저장된'));
  check('my theme applied to me', await rootVar(A, '--bg') === '#ebe2cf' && (await rootVar(A, '--font-body')).startsWith("'Test Gaegu'"));
  await B.waitForTimeout(2500);
  check('partner keeps site default (my theme is mine only)', await rootVar(B, '--bg') === '#15141c', await rootVar(B, '--bg'));
  check('site logo and title stay in my theme', await A.$('.brand img.logo-img') !== null && (await A.textContent('.brand-title')) === '로타르와 엘레나의 밤');
  await reopenHome(A);
  check('my theme kept after reload', await rootVar(A, '--bg') === '#ebe2cf');
  // 다른 기기에서 열어도 내 꾸미기
  const cA2 = await browser.newContext({ viewport: { width: 1000, height: 760 } });
  await routes(cA2);
  const A2 = await cA2.newPage();
  const tokA = await A.evaluate(() => localStorage.getItem('rp.token'));
  await A2.addInitScript(t => localStorage.setItem('rp.token', t), tokA);
  await A2.goto(BASE);
  await A2.waitForSelector('#feed');
  await A2.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() === '#ebe2cf', null, { timeout: 8000 }).catch(() => {});
  check('my theme follows me to another device', await rootVar(A2, '--bg') === '#ebe2cf', await rootVar(A2, '--bg'));
  await cA2.close();

  // ── 6. 서버 검증: 직접 API로 이상한 값 ──
  const tok = tokA;
  const base = (await run('apiPoll', [tok, 0, -1, null, -1])).value.theme;
  const attempts = [
    ['logo url with quote/paren', Object.assign({}, base, { logoUrl: "https://a.com/x.png'); background:url(https://evil" })],
    ['bg url javascript:', Object.assign({}, base, { bg: Object.assign({}, base.bg, { url: 'javascript:alert(1)' }) })],
    ['font family breakout', Object.assign({}, base, { fonts: [{ id: 'z', name: 'z', family: "Z'; } body{display:none} @font-face{font-family:'", kind: 'file', files: [{ url: 'https://a.com/z.woff2' }] }] })],
  ];
  for (const [why, t] of attempts) {
    const r = await run('apiSaveTheme', [tok, t]);
    check('server rejects ' + why, !r.ok, r.message);
  }
  const weird = await run('apiSaveTheme', [tok, Object.assign({}, base, { preset: 'custom', colors: { bg: 'red;display:none', surface: '#fff' }, type: { body: { size: 999, line: -5, track: 'x', font: 'u:nope' }, ui: {}, display: {} } })]);
  check('server clamps numbers / drops bad colors', weird.ok && weird.value.theme.preset === 'auto' && weird.value.theme.type.body.size === 26 &&
    weird.value.theme.type.body.line === 1.1 && weird.value.theme.type.body.font === 'gowun-batang', weird.value && weird.value.theme.type);
  const restore = await run('apiSaveTheme', [tok, base]);
  check('restore saved theme', restore.ok);
  const myBad = await run('apiSaveMyTheme', [tok, { siteTitle: '가로채기', logoUrl: 'https://evil.example/x.png', fonts: [{ id: 'z', name: 'z', family: 'Z', kind: 'css', url: 'https://evil.example/z.css' }], preset: 'auto', type: { body: { font: 'u:z', size: 999 }, ui: {}, display: {} } }]);
  check('my theme: site fields ignored, only site fonts allowed, numbers clamped', myBad.ok && !('siteTitle' in myBad.value.myTheme) && !('fonts' in myBad.value.myTheme) &&
    myBad.value.myTheme.type.body.font === 'gowun-batang' && myBad.value.myTheme.type.body.size === 26, myBad.value);
  // 화면 밝기·따로 정한 반대 밝기 색(틀린 값은 버림)
  const pal = { bg: '#ebe2cf', surface: '#f8f2e5', ink: '#3a2e22', muted: '#7a6a58', accent: '#6b4a2b', rule: '#ddd0b6' };
  const dk = { bg: '#15141c', surface: '#1c1b26', ink: '#ebe9f3', muted: '#a7a3be', accent: '#ffcc00', rule: '#2e2c3c' };
  const mySch = await run('apiSaveMyTheme', [tok, { preset: 'custom', colors: pal, colors2: dk, scheme: 'system', type: {} }]);
  check('my theme: light/dark colors and scheme kept', mySch.ok && mySch.value.myTheme.colors2.accent === '#ffcc00' && mySch.value.myTheme.scheme === 'system', mySch.value);
  const mySchBad = await run('apiSaveMyTheme', [tok, { preset: 'custom', colors: pal, colors2: { bg: 'red' }, scheme: 'often', type: {} }]);
  check('my theme: bad scheme / second colors dropped', mySchBad.ok && mySchBad.value.myTheme.colors2 === null && mySchBad.value.myTheme.scheme === '', mySchBad.value);
  await run('apiSaveMyTheme', [tok, { siteTitle: '가로채기', logoUrl: 'https://evil.example/x.png', fonts: [{ id: 'z', name: 'z', family: 'Z', kind: 'css', url: 'https://evil.example/z.css' }], preset: 'auto', type: { body: { font: 'u:z', size: 999 }, ui: {}, display: {} } }]); // 앞의 상태로
  const myBadUrl = await run('apiSaveMyTheme', [tok, { bg: { url: 'javascript:alert(1)' } }]);
  check('my theme: bad background url rejected', !myBadUrl.ok, myBadUrl.message);
  const myDarkBg = await run('apiSaveMyTheme', [tok, { preset: 'auto', bg: { url: 'https://example.com/l.png', urlDark: 'https://example.com/d.png' } }]);
  check('my theme: dark-screen background image saved', myDarkBg.ok && myDarkBg.value.myTheme.bg.urlDark === 'https://example.com/d.png', myDarkBg.value && myDarkBg.value.myTheme.bg);
  const myDarkBad = await run('apiSaveMyTheme', [tok, { bg: { url: '', urlDark: 'javascript:alert(1)' } }]);
  check('my theme: bad dark-screen background url rejected', !myDarkBad.ok && /어두운 화면 배경 이미지 주소/.test(myDarkBad.message), myDarkBad.message);
  await run('apiSaveMyTheme', [tok, null]);
  const siteNow = (await run('apiPoll', [tok, 0, -1, null, -1])).value.theme;
  check('site theme untouched by my theme', siteNow.siteTitle === '로타르와 엘레나의 밤' && siteNow.fonts.length === 1);

  // ── 7. 로그인 화면은 사이트 꾸미기(처음 열 때부터) ──
  const fresh = await browser.newContext({ viewport: { width: 1000, height: 760 } });
  await routes(fresh);
  const D = await fresh.newPage();
  await D.goto(BASE);
  await D.waitForSelector('#auth:not([hidden])');
  check('login screen themed (title, logo, site colors) before login', (await D.textContent('.auth-title')) === '로타르와 엘레나의 밤' &&
    await D.$('.auth img.logo-img') !== null && await rootVar(D, '--bg') === '#15141c');
  await D.waitForTimeout(400);
  await D.screenshot({ path: SHOTS + '/31-theme-login.png' });

  // ── 8. 사이트 기본값으로 → 저장: 나는 다시 기본 꾸미기 ──
  await reopenHome(A);
  await A.click('.rail [data-nav="theme"]');
  await A.waitForSelector('#theme-form');
  await A.click('[data-act="theme-default"]');
  check('back-to-site-default shows site look and says so', await rootVar(A, '--bg') === '#15141c' && (await state(A)).includes('사이트 기본 꾸미기를 사용합니다'), await state(A));
  await A.click('[data-act="theme-save"]');
  await A.waitForFunction(() => document.querySelector('#theme-state').textContent.includes('사이트 기본 꾸미기를 사용하고'));
  check('using site default again', await rootVar(A, '--bg') === '#15141c');
  const myNow = (await run('apiPoll', [tok, 0, -1, null, -1])).value.myTheme;
  check('my theme removed on server', myNow === null, myNow);

  // 홈·휴대폰 화면
  await A.click('.rail [data-nav="home"]');
  await A.waitForSelector('#feed .post');
  await A.waitForTimeout(500);
  await A.screenshot({ path: SHOTS + '/32-theme-home.png' });
  await B.click('.tabbar [data-nav="more"]');
  check('more menu has no site admin (it is in 설정)', !(await B.$('.menu-list [data-nav="siteadmin"]')) && !!(await B.$('.menu-list [data-nav="settings"]')));
  await B.click('.menu-list [data-nav="theme"]');
  await B.waitForSelector('#theme-form');
  await B.screenshot({ path: SHOTS + '/33-theme-mobile.png' });

  // ── 9. 내보내기에 보이는 꾸미기 반영 ──
  await A.click('.rail [data-nav="backup"]');
  const [d] = await Promise.all([A.waitForEvent('download'), A.click('[data-act="export"][data-fmt="html"][data-to="download"]')]);
  const html = fs.readFileSync(await d.path(), 'utf8');
  check('HTML log uses theme colors, fonts and title', html.includes('--bg:#15141c') && html.includes('Test Gaegu') && html.includes('로타르와 엘레나의 밤'));

  // ── 10. 사이트 관리 기본값으로 → 저장: 기본 꾸미기만 처음 상태, 이름·로고·글꼴은 그대로 ──
  await A.click('.rail [data-nav="settings"]');
  await A.click('.set-list [data-set="siteadmin"]');
  await A.waitForSelector('#theme-form');
  await A.click('[data-act="theme-default"]');
  await A.click('[data-act="theme-save"]');
  await A.waitForFunction(() => document.querySelector('#theme-state').textContent.includes('저장된'));
  check('reset to default look (auto colors, no bg)', !(await A.evaluate(() => document.body.style.backgroundImage)) && (await A.evaluate(() => document.documentElement.style.getPropertyValue('--bg'))) === '');
  check('added fonts, title and logo kept after reset', (await A.$$('.font-row')).length === 1 && (await A.inputValue('#theme-form [name="site-title"]')) === '로타르와 엘레나의 밤' && (await A.inputValue('#theme-form [name="logo-url"]')) === 'https://example.com/logo.png');

  check('no page errors', errors.length === 0, errors);
  console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
  await browser.close();
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.error('TEST CRASH', e); process.exit(2); });
