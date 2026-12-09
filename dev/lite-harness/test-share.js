// 로그인한 사람만 보기 + 글 링크 공유 + 사이트 주소 저장
// 정적 모드: MODE=static SITE_URL= node server.js  (config.js에 siteUrl을 비운 상태)
// 구글 주소 모드: node server.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
// 글 올리기는 서버 답을 기다리지 않고 먼저 보여 주고, 타래는 받아 둔 글부터 보여 줍니다.
// 화면에서 글 번호·순서를 읽기 전에, 보내는 중인 글과 불러오는 중인 타래가 끝나기를 기다립니다.
const settle = pg => pg.waitForFunction(() => !document.querySelector('.is-pending') && !document.querySelector('.list-loading') && !(document.querySelector('#thread-loading') && !document.querySelector('#thread-loading').hidden) && !(document.querySelector('#sync-bar') && !document.querySelector('#sync-bar').hidden), null, { timeout: 15000 });
const fs = require('fs');
const BASE = 'http://localhost:8787/';
const STATIC = process.env.MODE === 'static';
const SHOTS = __dirname + '/shots';

const results = [];
function check(name, cond, extra) {
  results.push(!!cond);
  console.log((cond ? '통과 ' : '실패 ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
}
const state = () => fetch(BASE + '__state').then(r => r.json());
const run = (fn, args) => fetch(BASE + 'run/' + fn, { method: 'POST', body: JSON.stringify(args) }).then(r => r.json());

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  // 계정·글은 서버 함수로 바로 만듭니다
  const tA = (await run('apiSignup', [{ handle: 'lothar', password: 'secret12', invite: 'lychee-test-invite-2026' }])).value.token;
  const tB = (await run('apiSignup', [{ handle: 'elena', password: 'secret34', invite: 'lychee-test-invite-2026' }])).value.token;
  await run('apiUpdateProfile', [tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' }]);
  await run('apiUpdateProfile', [tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' }]);
  const root = (await run('apiCreatePost', [tA, '비밀 장면: 성문 앞에서', 0, 0])).value;
  const rep = (await run('apiCreatePost', [tB, '비밀 답글: 늦었네요', root.id, 0])).value;
  const postLink = STATIC ? BASE + '#/post/' + rep.id : BASE + '?post=' + rep.id;

  // ── 1. 로그인하지 않은 사람이 글 링크를 열면 ──
  const ctxX = await browser.newContext({ viewport: { width: 1200, height: 860 } });
  await ctxX.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE.replace(/\/$/, '') });
  const X = await ctxX.newPage();
  const fns = [];
  X.on('request', r => { if (/8788\/exec|\/run\//.test(r.url())) fns.push(STATIC ? JSON.parse(r.postData()).fn : r.url().split('/run/')[1]); });
  await X.goto(postLink);
  await X.waitForSelector('#auth:not([hidden])');
  check('로그인 전: 로그인 화면만 뜸', await X.isHidden('#shell'));
  check('로그인 전: "공유받은 글이에요" 안내', await X.isVisible('#auth-note'));
  const html = await X.content();
  check('로그인 전: 글 내용이 페이지 어디에도 없음', !html.includes('비밀 장면') && !html.includes('비밀 답글'));
  check('로그인 전: 서버에 글을 묻는 요청이 없음', fns.every(f => f === 'apiPublic'), fns);
  const direct = await run('apiThread', ['', rep.id]);
  check('로그인 없이 서버 함수를 직접 불러도 거절', !direct.ok && /AUTH\|/.test(direct.message));
  if (STATIC) {
    check('검색 엔진에 안 나오게(noindex)', (await X.getAttribute('meta[name=robots]', 'content')) === 'noindex, nofollow');
    const hdr = await fetch(BASE).then(r => r.headers.get('content-security-policy'));
    check('사이트는 Apps Script 말고 다른 곳과 통신 못 함(CSP)', /connect-src 'self'[^;]*script\.google\.com/.test(hdr || ''));
  }
  await X.screenshot({ path: SHOTS + '/60-shared-link-login.png' });
  // 로그인하면 그 글로
  await X.fill('#login-form [name=handle]', 'lothar');
  await X.fill('#login-form [name=password]', 'secret12');
  await X.click('#login-form [type=submit]'); await settle(X);
  await X.waitForSelector('#thread-list .post.is-focus'); await settle(X);
  check('로그인하면 공유받은 글이 있는 타래가 열림', +(await X.getAttribute('#thread-list .post.is-focus', 'data-id')) === rep.id);
  check('뒤로 가면 홈', await (async () => { await X.click('.topbar .back'); await X.waitForSelector('#feed .post'); return (await X.textContent('#view-title')) === '홈'; })());

  // ── 2. 공유 버튼 → 공유 창 ──
  await X.click(`#feed .post[data-id="${root.id}"] [data-act="share"]`);
  await X.waitForSelector('#modal .share');
  check('공유 창: 로그인용 링크와 공개 링크 두 갈래', (await X.textContent('#modal .share')).includes('로그인한 사람만') && await X.isVisible('#pub-toggle') && await X.isHidden('#pub-row'));
  await X.screenshot({ path: SHOTS + '/63-share-sheet.png' });
  await X.click('#modal [data-share="share-login"]');
  await X.waitForFunction(() => !document.querySelector('#toast').hidden && document.querySelector('#toast').textContent.includes('복사'));
  const copied = await X.evaluate(() => navigator.clipboard.readText());
  const expectBase = STATIC ? BASE : 'https://script.google.com/macros/s/TESTID/exec';
  check('컴퓨터: 공유를 누르면 글 링크 복사', copied === (STATIC ? expectBase + '#/post/' + root.id : expectBase + '?post=' + root.id), copied);
  check('복사 안내에 "로그인한 사람만"', (await X.textContent('#toast')).includes('로그인한 사람만'));
  await X.click('#modal [data-act="close"]');

  const ctxM = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36' });
  await ctxM.addInitScript(t => {
    localStorage.setItem('rp.token', t);
    navigator.share = d => { window.__shared = d; return Promise.resolve(); };
  }, tB);
  const M = await ctxM.newPage();
  await M.goto(BASE);
  await M.waitForSelector(`#feed .post[data-id="${rep.id}"]`);
  await M.click(`#feed .post[data-id="${rep.id}"] [data-act="share"]`);
  await M.waitForSelector('#modal .share');
  check('휴대폰: 버튼 이름이 "보내기"', (await M.textContent('#modal [data-share="share-login"]')) === '보내기');
  await M.click('#modal [data-share="share-login"]');
  await M.waitForFunction(() => !!window.__shared);
  const sh = await M.evaluate(() => window.__shared);
  check('휴대폰: 공유 창(카톡 등으로 보내기)에 글 링크', sh.url.endsWith(STATIC ? '#/post/' + rep.id : '?post=' + rep.id) && sh.text === '엘레나 님의 글', sh);
  await M.screenshot({ path: SHOTS + '/61-share-button.png' });
  await M.click('#modal [data-act="close"]');
  // 남의 글: 공개 링크는 글쓴이만
  await M.click(`#feed .post[data-id="${root.id}"] [data-act="share"]`);
  await M.waitForSelector('#modal .share');
  check('남의 글: 공개 링크를 켤 수 없고 안내만', !(await M.$('#pub-toggle')) && (await M.textContent('#modal .share')).includes('글쓴이만'));
  await M.click('#modal [data-act="close"]');

  // ── 3. 사이트 주소 저장(정적 모드) ──
  if (STATIC) {
    await X.click('.rail [data-nav="settings"]');
    await X.click('.set-list [data-set="site"]');
    await X.waitForSelector('#site-form');
    check('저장된 주소가 없으면 빈 칸 + 안내', (await X.inputValue('#site-form [name=url]')) === '' && (await X.textContent('#site-form + .form-err + .hint-line')).includes('현재 열린 주소'));
    await X.fill('#site-form [name=url]', 'http://rp.example.com');
    await X.click('#site-form [type=submit]'); await settle(X);
    await X.waitForFunction(() => document.querySelector('#site-err').textContent.length > 0);
    check('http 주소는 거절', (await X.textContent('#site-err')).includes('https'));
    await X.fill('#site-form [name=url]', 'rp.notready.test');
    await X.click('#site-form [type=submit]'); await settle(X);
    await X.waitForFunction(() => document.querySelector('#site-err').textContent.includes('찾지 못했'));
    check('아직 연결 안 된 도메인은 저장 안 함(실제로 열어 확인)', !(await state()).props.SITE_URL);
    // 그 도메인에 사이트가 올라간 것으로 흉내
    const page = await fetch(BASE).then(r => r.text());
    await fetch(BASE + '__fetchbody?' + new URLSearchParams({ url: 'https://rp.mydomain.test/' }), { method: 'POST', body: page });
    await X.fill('#site-form [name=url]', 'rp.mydomain.test/#/post/3');
    await X.click('#site-form [type=submit]'); await settle(X);
    await X.waitForFunction(() => !document.querySelector('#toast').hidden && document.querySelector('#toast').textContent.includes('저장했습니다'));
    check('https를 붙이고 경로를 떼서 저장', (await state()).props.SITE_URL === 'https://rp.mydomain.test/' && (await X.inputValue('#site-form [name=url]')) === 'https://rp.mydomain.test/');
    await X.screenshot({ path: SHOTS + '/62-site-url.png' });
    await X.click('.rail [data-nav="home"]');
    await X.waitForSelector(`#feed .post[data-id="${root.id}"]`);
    await X.click(`#feed .post[data-id="${root.id}"] [data-act="share"]`);
    await X.waitForSelector('#modal .share');
    await X.click('#modal [data-share="share-login"]');
    await X.waitForTimeout(300);
    check('저장한 내 도메인으로 공유 링크', (await X.evaluate(() => navigator.clipboard.readText())) === 'https://rp.mydomain.test/#/post/' + root.id);
    await X.click('#modal [data-act="close"]');
    const n0 = (await state()).fetches.length;
    await X.reload();
    await X.waitForSelector('#feed .post');
    check('다른 주소로 열어도 직접 저장한 주소를 덮어쓰지 않음', (await state()).props.SITE_URL === 'https://rp.mydomain.test/');
    check('알림 링크도 이 주소', (await run('apiPublic', [])).value.cfg.appUrl === 'https://rp.mydomain.test/' && (await state()).fetches.length === n0);
    const other = await run('apiSaveSiteUrl', [tB, 'https://javascript.test/"><script>']);
    check('이상한 주소는 서버에서도 거절', !other.ok);
  } else {
    check('구글 주소: 사이트 주소가 없으면 공유 링크는 …/exec?post=번호', copied.endsWith('/exec?post=' + root.id));
  }

  // ── 4. 글마다 켜고 끄는 공개 링크 ──
  const cwPost = (await run('apiCreatePost', [tA, '성문이 무너지는 장면. 피가 흐른다.', 0, 0, '유혈 묘사'])).value;
  await X.goto(BASE);
  await X.waitForSelector(`#feed .post[data-id="${cwPost.id}"]`);
  await X.click(`#feed .post[data-id="${cwPost.id}"] [data-act="share"]`);
  await X.waitForSelector('#pub-toggle');
  await X.check('#pub-toggle');
  await X.waitForFunction(() => !document.querySelector('#pub-row').hidden && document.querySelector('#share-pub').value.length > 10);
  const pubUrl = await X.inputValue('#share-pub');
  const wantPrefix = STATIC ? (await run('apiPublic', [])).value.cfg.siteUrl || BASE : 'https://script.google.com/macros/s/TESTID/exec';
  check('공개 링크 켜기 → 링크 생김', STATIC ? /#\/p\/\d+-[\w-]{22}$/.test(pubUrl) : /\/exec\?p=\d+-[\w-]{22}$/.test(pubUrl), pubUrl);
  check('켠 글에 "공개" 표시', await X.isVisible(`#feed .post[data-id="${cwPost.id}"] .pub-badge`));
  await X.screenshot({ path: SHOTS + '/64-public-on.png' });
  await X.click('#modal [data-share="share-pub"]');
  await X.waitForFunction(() => document.querySelector('#toast').textContent.includes('공개 링크를 복사'));
  check('복사 안내: 누구나 볼 수 있다고', (await X.evaluate(() => navigator.clipboard.readText())) === pubUrl);
  await X.click('#modal [data-act="close"]');
  // 상대 화면에도 공개 표시(새로 고침 없이)
  await M.waitForSelector(`#feed .post[data-id="${cwPost.id}"] .pub-badge`, { timeout: 15000 });
  check('상대 화면에도 공개 표시가 바로', true);

  // 로그인 안 한 사람이 공개 링크를 열면
  const ref = pubUrl.match(/(\d+-[\w-]{22})$/)[1];
  const openUrl = STATIC ? BASE + '#/p/' + ref : BASE + '?p=' + ref;
  const ctxP = await browser.newContext({ viewport: { width: 1000, height: 800 } });
  const P = await ctxP.newPage();
  const pfns = [];
  P.on('request', r => { if (/8788\/exec|\/run\//.test(r.url())) pfns.push(STATIC ? JSON.parse(r.postData()).fn : r.url().split('/run/')[1]); });
  await P.goto(openUrl);
  await P.waitForSelector('#public:not([hidden]) .public-post');
  check('로그인 없이 공개 글이 열림', await P.isHidden('#auth') && await P.isHidden('#shell'));
  check('CW가 지켜짐: 경고만 보이고 본문은 접힘', (await P.textContent('#public .cw-text')).includes('유혈 묘사') && await P.isHidden('#public .post-text'));
  await P.click('#public [data-act="cw-toggle"]');
  check('펼치면 본문', (await P.textContent('#public .post-text')).includes('피가 흐른다'));
  const phtml = await P.content();
  check('그 글 하나만: 다른 글은 페이지 어디에도 없음', !phtml.includes('비밀 장면') && !phtml.includes('비밀 답글'));
  check('서버에는 공개 글 요청만', pfns.every(f => f === 'apiPublicPost' || f === 'apiPublic'), pfns);
  check('글쓴이 이름과 제목', (await P.textContent('#public .post-head')).includes('로타르') && (await P.textContent('#public .public-head')).length > 0);
  await P.screenshot({ path: SHOTS + '/65-public-view.png' });
  // 로그인하고 타래 보기
  check('아래 버튼: 로그인하고 타래 보기', (await P.textContent('#public-foot')).includes('로그인하고'));
  await P.click('#public-foot [data-act="public-open"]');
  await P.waitForSelector('#auth:not([hidden])');
  await P.fill('#login-form [name=handle]', 'elena');
  await P.fill('#login-form [name=password]', 'secret34');
  await P.click('#login-form [type=submit]'); await settle(P);
  await P.waitForSelector(`#thread-list .post[data-id="${cwPost.id}"]`); await settle(P);
  check('로그인하면 그 글의 타래로', (await P.textContent('#view-title')) === '타래' && await P.isHidden('#public'));

  // 틀린 열쇠
  const P2 = await (await browser.newContext()).newPage();
  await P2.goto(STATIC ? BASE + '#/p/' + cwPost.id + '-' + 'A'.repeat(22) : BASE + '?p=' + cwPost.id + '-' + 'A'.repeat(22));
  await P2.waitForSelector('#public:not([hidden]) .empty');
  check('틀린 링크: 안내만, 글 없음', (await P2.textContent('#public-body')).includes('공개가 꺼진') && !(await P2.content()).includes('피가 흐른다'));
  // 끄면 바로 막힘
  await X.click(`#feed .post[data-id="${cwPost.id}"] [data-act="share"]`);
  await X.waitForSelector('#pub-toggle:checked');
  await X.uncheck('#pub-toggle');
  await X.waitForFunction(() => document.querySelector('#pub-row').hidden);
  check('끄면 표시도 사라짐', !(await X.$(`#feed .post[data-id="${cwPost.id}"] .pub-badge`)));
  await X.click('#modal [data-act="close"]');
  const P3 = await (await browser.newContext()).newPage();
  await P3.goto(openUrl);
  await P3.waitForSelector('#public:not([hidden]) .empty');
  check('끈 뒤에는 예전 링크가 안 열림', !(await P3.content()).includes('피가 흐른다'));
  await P3.screenshot({ path: SHOTS + '/66-public-off.png' });

  const errs = [];
  await browser.close();
  const ok = results.filter(Boolean).length;
  console.log(`\n${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error('TEST CRASH', e); process.exit(1); });
