// 홈 화면에 추가 안내 · 알림(이메일) · 테마 내보내기/불러오기
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const { openHome, closeHome, writeHome } = require('./home-compose');
// 글 올리기는 서버 답을 기다리지 않고 먼저 보여 주고, 타래는 받아 둔 글부터 보여 줍니다.
// 화면에서 글 번호·순서를 읽기 전에, 보내는 중인 글과 불러오는 중인 타래가 끝나기를 기다립니다.
const settle = pg => pg.waitForFunction(() => !document.querySelector('.is-pending') && !document.querySelector('.list-loading') && !(document.querySelector('#thread-loading') && !document.querySelector('#thread-loading').hidden) && !(document.querySelector('#sync-bar') && !document.querySelector('#sync-bar').hidden), null, { timeout: 15000 });
const fs = require('fs');
const BASE = 'http://localhost:8787/';
const SHOTS = __dirname + '/shots';
const results = [];
const check = (name, cond, extra) => {
  results.push(!!cond);
  console.log((cond ? '통과 ' : '실패 ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 260) : ''));
};
const state = () => fetch(BASE + '__state').then(r => r.json());
const run = (fn, args) => fetch(BASE + 'run/' + fn, { method: 'POST', body: JSON.stringify(args || []) }).then(r => r.json());
const forget = key => fetch(BASE + '__cache?del=' + encodeURIComponent(key));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const UA_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const UA_KAKAO = UA_IOS + ' KAKAOTALK 10.6.0';
const UA_ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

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

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const cA = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const cB = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: UA_IOS });
  const A = await cA.newPage();
  let B = await cB.newPage();
  const errors = [];
  const watch = (n, p) => {
    p.on('pageerror', e => errors.push(n + ': ' + e.message));
    p.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL|ERR_CONNECTION|ERR_NAME|ERR_FAILED/.test(m.text())) errors.push(n + ' console: ' + m.text()); });
  };
  watch('A', A); watch('B', B);
  await signup(A, 'lothar', 'secret12');
  await signup(B, 'elena', 'secret34');

  // ── 1. 홈 화면에 추가 ──
  check('모바일 홈에 설치 안내 띠가 보임', await B.$('.install-tip') !== null);
  check('컴퓨터 홈에는 안내 띠 없음', await A.$('.install-tip') === null);
  await B.click('.install-tip [data-act="install-help"]');
  await B.waitForSelector('#modal:not([hidden]) .install');
  const iosText = await B.textContent('.install');
  check('아이폰이면 Safari 공유 → 홈 화면에 추가 순서가 먼저 보임', /아이폰/.test(await B.textContent('.install h4')) && iosText.includes('홈 화면에 추가'));
  const STATIC_MODE = process.env.MODE === 'static';
  check('사이트 주소와 복사 버튼', (await B.inputValue('#install-url')).endsWith(STATIC_MODE ? ':8787/' : '/exec') && await B.$('[data-act="copy-url"]') !== null);
  check('인앱 브라우저 경고는 사파리에서는 안 보임', await B.$('.install-warn') === null);
  await B.screenshot({ path: SHOTS + '/40-install-ios.png' });
  await B.click('#modal [data-act="close"]');
  await B.click('.install-tip [data-act="install-tip-close"]');
  await B.reload();
  await B.waitForSelector('#feed');
  check('안내 띠를 닫으면 다시 안 나옴', await B.$('.install-tip') === null);

  const cK = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: UA_KAKAO });
  const K = await cK.newPage();
  await K.goto(BASE);
  await K.evaluate(t => localStorage.setItem('rp.token', t), await B.evaluate(() => localStorage.getItem('rp.token')));
  await K.reload();
  await K.waitForSelector('#feed');
  await K.click('.install-tip [data-act="install-help"]');
  await K.waitForSelector('.install');
  check('카카오톡 안에서 열면 다른 브라우저로 열라는 안내', (await K.textContent('.install-warn')).includes('다른 브라우저로 열기'));
  await cK.close();
  const cD = await browser.newContext({ viewport: { width: 412, height: 900 }, isMobile: true, hasTouch: true, userAgent: UA_ANDROID });
  const D = await cD.newPage();
  await D.goto(BASE);
  await D.evaluate(t => localStorage.setItem('rp.token', t), await B.evaluate(() => localStorage.getItem('rp.token')));
  await D.reload();
  await D.waitForSelector('#feed');
  await D.click('.tabbar [data-nav="more"]');
  await D.click('.menu-list [data-act="install-help"]');
  await D.waitForSelector('.install');
  check('안드로이드면 Chrome ⋮ 메뉴 순서가 먼저 보임, 더보기 메뉴에서도 열림', /Chrome/.test(await D.textContent('.install h4')));
  await cD.close();

  // ── 2. 알림 설정 ──
  await B.click('.tabbar [data-nav="more"]');
  await B.click('.menu-list [data-nav="settings"]');
  await B.click('.set-list [data-set="notify"]');
  await B.waitForSelector('#notify-form');
  await B.waitForFunction(() => document.querySelector('#mail-quota').textContent.includes('남은'));
  await B.fill('#notify-form [name=email]', 'not-an-email');
  await B.click('#notify-form [type=submit]'); await settle(B);
  await B.waitForFunction(() => document.querySelector('#notify-form .form-err').textContent.length > 0);
  check('잘못된 이메일 주소는 저장 거절', true, await B.textContent('#notify-form .form-err'));
  check('ntfy·디스코드 칸은 없음', !(await B.$('#notify-form [name=ntfy]')) && !(await B.$('#notify-form [name=discord]')));
  await B.fill('#notify-form [name=email]', 'elena@example.com');
  await B.click('#notify-form [type=submit]'); await settle(B);
  await B.waitForFunction(() => /저장했습니다/.test(document.querySelector('#toast').textContent));
  let st = await state();
  check('알림 설정은 암호화해서 저장(이메일이 그대로 안 보임)', String(st.props.NOTIFY_2 || '').startsWith('enc1:') &&
    !JSON.stringify(st.props).includes('elena@example.com'));
  await B.click('[data-act="notify-test"]');
  await B.waitForFunction(() => /이메일: 발송 완료/.test(document.querySelector('#notify-result').textContent));
  st = await state();
  check('시험 알림: 이메일 발송(사이트 주소 포함)', st.mails.length === 1 && st.mails[0].to === 'elena@example.com' &&
    st.mails[0].body.includes(STATIC_MODE ? 'rp.example.test/' : '/exec'), st.mails[0]);
  check('결과가 받는 곳별로 표시', (await B.textContent('#notify-result')).includes('이메일: 발송 완료'));
  await B.screenshot({ path: SHOTS + '/41-notify-settings.png', fullPage: true });

  // ── 3. 언제 보내나 ──
  const mails = async () => (await state()).mails;
  await B.click('.tabbar [data-nav="home"]');
  await writeHome(B, '엘레나는 창밖을 보았다.'); await settle(B);
  await A.waitForFunction(() => Array.from(document.querySelectorAll('#feed .post-text')).some(e => e.textContent.includes('창밖')), null, { timeout: 12000 });
  const before = (await mails()).length;
  const ePostId = await A.$$eval('#feed .post', els => els.find(e => e.querySelector('.post-text').textContent.includes('창밖')).dataset.id);
  await A.click(`#feed .post[data-id="${ePostId}"] [data-act="reply"]`);
  await A.fill('#modal textarea', '로타르가 문을 두드렸다.');
  await A.click('#modal [type=submit]'); await settle(A);
  await A.waitForSelector('#modal', { state: 'hidden' });
  await sleep(300);
  check('상대가 사이트를 보고 있으면 보내지 않음', (await mails()).length === before);

  await B.close(); // 엘레나가 앱을 닫음
  await forget('look_2');
  await A.click(`#feed .post[data-id="${ePostId}"] [data-act="reply"]`);
  await A.fill('#modal textarea', '두 번째 노크.');
  await A.click('#modal [type=submit]'); await settle(A);
  await A.waitForSelector('#modal', { state: 'hidden' });
  await sleep(300);
  let m = await mails();
  let body = m[m.length - 1].body;
  check('자리를 비우면 답글 알림 발송', m.length === before + 1 && body.startsWith('lothar 님이 답글을 달았습니다.'), body);
  check('기본으로 글 내용은 알림에 넣지 않음', !body.includes('노크'));

  await A.click(`#feed .post[data-id="${ePostId}"] [data-act="reply"]`);
  await A.fill('#modal textarea', '세 번째.');
  await A.click('#modal [type=submit]'); await settle(A);
  await A.waitForSelector('#modal', { state: 'hidden' });
  await sleep(300);
  check('5분 안에 또 오면 보내지 않고 세어 둠', (await mails()).length === before + 1);
  await forget('ntf_2'); // 5분 지남
  await A.click(`#feed .post[data-id="${ePostId}"] [data-act="reply"]`);
  await A.fill('#modal textarea', '네 번째.');
  await A.click('#modal [type=submit]'); await settle(A);
  await A.waitForSelector('#modal', { state: 'hidden' });
  await sleep(300);
  m = await mails();
  body = m[m.length - 1].body;
  check('다음 알림에 놓친 글 수 포함', body.includes('놓친 글 1개'), body);

  await forget('ntf_2');
  const tA = await A.evaluate(() => localStorage.getItem('rp.token'));
  // 사이트를 뒤 탭에 열어만 둔 경우: 화면을 안 보고 있으니 알림은 가야 함
  const tB0 = (await run('apiLogin', [{ handle: 'elena', password: 'secret34' }])).value.token;
  await forget('look_2');
  await run('apiPoll', [tB0, 0, 0, null, 0, false]);
  const nHidden = (await mails()).length;
  await run('apiCreatePost', [tA, '@elena 뒤 탭 시험', 0]);
  check('뒤 탭에 열어만 뒀으면 알림을 보냄', (await mails()).length === nHidden + 1);
  await forget('ntf_2');
  const n0 = (await mails()).length;
  await run('apiCreatePost', [tA, '혼잣말 같은 새 타래', 0]);
  check('‘나를 부를 때만’이면 상관없는 새 글은 알리지 않음', (await mails()).length === n0);

  const tB = await (async () => { const r = await run('apiLogin', [{ handle: 'elena', password: 'secret34' }]); return r.value.token; })();
  const saved = await run('apiSaveNotify', [tB, { email: 'elena@example.com', ntfy: 'rp-old-field', discord: 'https://discord.com/api/webhooks/1/x', events: 'all', onlyAway: true, preview: true }]);
  check('예전 ntfy·디스코드 값을 보내도 무시하고 저장', saved.ok && !('ntfy' in saved.value) && !('discord' in saved.value), saved.value || saved.message);
  await forget('look_2'); await forget('ntf_2');
  await run('apiCreatePost', [tA, '모든 글 알림 시험 @elena 이 문장은 미리보기에 들어가요', 0]);
  m = await mails();
  check('‘모든 글’이면 새 글도 알림', m[m.length - 1].body.includes('나를 멘션했습니다'), m[m.length - 1].body);
  check('미리보기 켜면 글 앞부분 포함', m[m.length - 1].body.includes('미리보기에 들어가요'));
  check('ntfy·디스코드로는 아무것도 안 나감', !(await state()).fetches.some(f => /ntfy|discord/.test(f.url)));

  // 받는 곳 결과
  await forget('ntf_2'); await forget('look_2');
  const res = await run('apiTestNotify', [tB]);
  check('시험 알림 결과는 받는 곳별로 돌려줌', res.ok && res.value.length === 1 && res.value[0].via === 'email' && res.value[0].ok, res.value);

  // ── 4. 테마 내보내기/불러오기(사이트 이름·글꼴 추가까지 담기는 사이트 관리에서) ──
  await A.click('.rail [data-nav="settings"]');
  await A.click('.set-list [data-set="siteadmin"]');
  await A.waitForSelector('#theme-form');
  await A.click('[data-preset="forest"]');
  await A.fill('#theme-form [name="site-title"]', '숲속 타래');
  await A.fill('#theme-form [name="font-src"]', "@font-face { font-family: 'MaruBuri'; src: url('https://hangeul.example/MaruBuri-Regular.woff2') format('woff2'); font-weight: 400; } @font-face { font-family: 'MaruBuri'; src: url('https://hangeul.example/MaruBuri-Bold.woff2') format('woff2'); font-weight: 700; }");
  await A.click('[data-act="font-add"]');
  await A.waitForSelector('.font-row');
  await A.selectOption('select[name="f-body"]', await A.$eval('select[name="f-body"] optgroup[label="추가한 글꼴"] option', o => o.value));
  const [dl] = await Promise.all([A.waitForEvent('download'), A.click('[data-act="theme-export"]')]);
  const file = await dl.path();
  const exported = JSON.parse(fs.readFileSync(file, 'utf8'));
  check('테마 파일 형식', exported.format === 'rp-sns-theme' && exported.theme.preset === 'forest' && exported.theme.fonts[0].files.length === 2 &&
    exported.theme.type.body.font === 'u:' + exported.theme.fonts[0].id, { name: dl.suggestedFilename() });
  await A.click('[data-act="theme-default"]');
  check('기본값으로 돌린 상태', await A.$eval('[data-preset="auto"]', b => b.getAttribute('aria-pressed')) === 'true');
  await A.setInputFiles('#theme-import', file);
  await A.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() === '#e6eee8');
  check('파일 불러오기 → 미리보기 적용', (await A.textContent('.brand-title')) === '숲속 타래' &&
    (await A.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--font-body'))).includes('MaruBuri'));
  check('불러와도 저장 전까지는 상대에게 안 감', (await A.textContent('#theme-state')).includes('저장하지 않은'));

  await A.click('[data-act="theme-code"]');
  const codeText = await A.inputValue('#theme-code');
  check('코드 상자에 지금 테마가 들어 있음', JSON.parse(codeText).theme.siteTitle === '숲속 타래');
  const evil = { format: 'rp-sns-theme', version: 1, theme: {
    preset: 'custom', colors: { bg: 'red;}body{display:none', surface: '#ffffff', ink: '#000000', muted: '#555555', accent: '#ff0000', rule: '#eeeeee' },
    logoUrl: "https://a.example/x.png');}*{display:none", siteTitle: '<img src=x onerror=alert(1)>',
    bg: { url: 'javascript:alert(1)', dim: 999, panel: -5 },
    fonts: [{ id: 'bad', family: "X'}*{display:none}", kind: 'file', files: [{ url: 'https://a.example/x.woff2' }] },
      { id: 'ok', family: 'Good Font', kind: 'css', url: 'https://fonts.example/good.css' }],
    type: { body: { font: 'u:ok', size: 500, line: 'abc', track: 9 }, ui: { font: 'u:bad' }, display: {} } } };
  await A.fill('#theme-code', JSON.stringify(evil));
  await A.click('[data-act="theme-code-load"]');
  await A.waitForFunction(() => /불러왔습니다/.test(document.querySelector('#toast').textContent));
  const after = await A.evaluate(() => ({
    bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(),
    bodyImg: document.body.style.backgroundImage,
    logo: !!document.querySelector('.brand img'),
    title: document.querySelector('.brand-title').textContent,
    titleHtml: document.querySelector('.brand-title').innerHTML,
    bodyFont: getComputedStyle(document.documentElement).getPropertyValue('--font-body'),
    uiFont: getComputedStyle(document.documentElement).getPropertyValue('--font-ui'),
    size: getComputedStyle(document.documentElement).getPropertyValue('--body-size').trim(),
    shellVisible: getComputedStyle(document.querySelector('#shell')).display !== 'none',
  }));
  check('수상한 코드: 색 무시, 배경·로고 주소 무시, 화면 안 깨짐', after.bg !== 'red' && !after.bodyImg && !after.logo && after.shellVisible, after);
  check('수상한 코드: 이름은 글자로만 표시(태그 실행 안 됨)', after.title === '<img src=x onerror=alert(1)>' && !after.titleHtml.includes('<img'), after.titleHtml);
  check('수상한 코드: 위험한 글꼴 이름은 빠지고 정상 글꼴만 남음', after.bodyFont.includes("'Good Font'") && !after.uiFont.includes('display'), [after.bodyFont, after.uiFont]);
  check('수상한 코드: 숫자는 범위 안으로', after.size === '26px', after.size);
  await A.fill('#theme-code', '{ 이건 테마가 아니에요');
  await A.click('[data-act="theme-code-load"]');
  await A.waitForFunction(() => /읽지 못했습니다/.test(document.querySelector('#toast').textContent));
  check('깨진 코드는 안내만 하고 무시', true);
  await A.click('[data-act="theme-revert"]');
  await A.screenshot({ path: SHOTS + '/42-theme-io.png' });

  // ── 5. doGet: 홈 화면용 메타 태그·아이콘 ──
  const vm = require('vm');
  const ctx = vm.createContext({ console, TextEncoder, crypto: globalThis.crypto, Buffer, setTimeout });
  vm.runInContext(fs.readFileSync(__dirname + '/mock-gas.js', 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(__dirname + '/../src/Code.gs', 'utf8').replace("INVITE_CODE: 'change-me'", "INVITE_CODE: 'lychee-test-invite-2026'"), ctx);
  ctx.__MOCK.activeEmail = ctx.__MOCK.owner; ctx.setup(); ctx.__MOCK.activeEmail = '';
  ctx.doGet();
  const meta = ctx.__MOCK.lastHtml.meta.map(m => m.join('='));
  check('doGet: 앱처럼 열리는 메타 태그', meta.includes('apple-mobile-web-app-capable=yes') && meta.includes('mobile-web-app-capable=yes') && meta.some(m => m.startsWith('viewport=')), meta);
  const tok = ctx.apiSignup({ handle: 'zz', password: 'secret12', invite: 'lychee-test-invite-2026' }).token;
  const th = ctx.readTheme_(); th.logoUrl = 'https://lh3.googleusercontent.com/d/LOGOID';
  ctx.apiSaveTheme(tok, th);
  ctx.doGet();
  check('doGet: 로고가 있으면 아이콘으로', ctx.__MOCK.lastHtml.favicon === 'https://lh3.googleusercontent.com/d/LOGOID');

  check('페이지 오류 없음', errors.length === 0, errors);
  console.log(`\n${results.filter(Boolean).length}/${results.length} 통과`);
  await browser.close();
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.error('테스트 중단', e); process.exit(2); });
