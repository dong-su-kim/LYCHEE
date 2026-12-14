// 따로 올린 사이트(정적) 모드: 세계관(AU)·주소 이동·설치·앱 알림을 두 사람이 써 보는 시나리오
// MODE=static node server.js 로 하네스를 띄운 뒤 실행합니다
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
// 글 올리기는 서버 답을 기다리지 않고 먼저 보여 주고, 타래는 받아 둔 글부터 보여 줍니다.
// 화면에서 글 번호·순서를 읽기 전에, 보내는 중인 글과 불러오는 중인 타래가 끝나기를 기다립니다.
const settle = pg => pg.waitForFunction(() => !document.querySelector('.is-pending') && !document.querySelector('.list-loading') && !(document.querySelector('#thread-loading') && !document.querySelector('#thread-loading').hidden) && !(document.querySelector('#sync-bar') && !document.querySelector('#sync-bar').hidden), null, { timeout: 15000 });
const fs = require('fs');
const nodeCrypto = require('crypto');

// 모바일 타래 화면에서는 아래 탭이 숨겨져 있어서(입력창 받침), 사람처럼 뒤로 가기로 나온 뒤 탭을 누릅니다
const tab = async (P, nav) => {
  for (let i = 0; i < 6 && !(await P.isVisible('.tabbar')); i++) { await P.click('.topbar .back'); await P.waitForTimeout(150); }
  await P.click(`.tabbar [data-nav="${nav}"]`);
};
const BASE = 'http://localhost:8787/';
const SHOTS = __dirname + '/shots';
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond });
  console.log((cond ? '통과 ' : '실패 ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : ''));
}
const state = () => fetch(BASE + '__state').then(r => r.json());
const run = (fn, args) => fetch(BASE + 'run/' + fn, { method: 'POST', body: JSON.stringify(args) }).then(r => r.json());
const forget = key => fetch(BASE + '__cache?del=' + encodeURIComponent(key));
const sleep = ms => new Promise(r => setTimeout(r, ms));

// 가짜 푸시 구독(키는 이 테스트가 갖고 있어서 서버가 보낸 내용을 풀어 볼 수 있음)
const ua = nodeCrypto.createECDH('prime256v1'); ua.generateKeys();
const uaAuth = nodeCrypto.randomBytes(16);
const FAKE = { endpoint: 'https://fcm.googleapis.com/fcm/send/fake-lothar-device', p256dh: ua.getPublicKey().toString('base64url'), auth: uaAuth.toString('base64url') };
function pushStub(f) {
  let current = null;
  const make = key => ({
    endpoint: f.endpoint, options: { applicationServerKey: key },
    toJSON() { return { endpoint: f.endpoint, expirationTime: null, keys: { p256dh: f.p256dh, auth: f.auth } }; },
    unsubscribe() { current = null; window.__unsubs = (window.__unsubs || 0) + 1; return Promise.resolve(true); },
  });
  if (window.PushManager) {
    PushManager.prototype.subscribe = function (o) { window.__subKey = Array.from(new Uint8Array(o.applicationServerKey)); current = make(o.applicationServerKey); return Promise.resolve(current); };
    PushManager.prototype.getSubscription = function () { return Promise.resolve(current); };
  }
}
function decryptPush(bytes) {
  const body = Buffer.from(bytes.map(b => (b < 0 ? b + 256 : b)));
  const salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
  const ikm = Buffer.from(nodeCrypto.hkdfSync('sha256', ua.computeSecret(asPub), uaAuth, Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPub]), 32));
  const cek = Buffer.from(nodeCrypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(nodeCrypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = nodeCrypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString('utf8'));
}

/** 작성창 모습 줄을 눌러 구분 고르기 */
async function pickAu(P, id) {
  await P.click('.composer[data-key="home"] [data-au-chip]');
  await P.waitForSelector(`.au-menu [data-au-opt="${id}"]`);
  await P.click(`.au-menu [data-au-opt="${id}"]`);
  await P.waitForFunction(v => !document.querySelector('.au-menu') && document.querySelector('.composer[data-key="home"] input[name=au]').value === String(v), id);
}
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctxA = await browser.newContext({ viewport: { width: 1320, height: 900 }, acceptDownloads: true });
  await ctxA.grantPermissions(['notifications'], { origin: BASE.replace(/\/$/, '') });
  await ctxA.addInitScript(pushStub, FAKE);
  const ctxB = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36' });
  const A = await ctxA.newPage();
  const B = await ctxB.newPage();
  const errors = [];
  for (const [n, p] of [['A', A], ['B', B]]) {
    p.on('pageerror', e => errors.push(n + ': ' + e.message));
    p.on('console', m => { if (m.type() === 'error' || /Content Security Policy/i.test(m.text())) errors.push(n + ' console: ' + m.text()); });
    p.on('response', r => { if (r.status() >= 400 && !/favicon/.test(r.url())) errors.push(n + ' HTTP ' + r.status() + ' ' + r.url()); });
  }

  // ── 0. 정적 사이트로 열기: 로그인 전 화면 ──
  await A.goto(BASE);
  await A.waitForSelector('#auth:not([hidden])');
  check('정적 사이트: 로그인 화면이 뜸(config.js의 창구로 apiPublic)', (await state()).calls.apiPublic >= 1);
  check('매니페스트·아이콘 연결', await A.evaluate(() => !!document.querySelector('link[rel=manifest]') && !!document.querySelector('link[rel=apple-touch-icon]')));
  const man = await fetch(BASE + 'manifest.webmanifest').then(r => r.json());
  check('매니페스트: 단독 실행·아이콘 3종', man.display === 'standalone' && man.icons.length === 3 && man.icons.some(i => i.purpose === 'maskable'));
  const reg = await A.evaluate(() => navigator.serviceWorker.ready.then(r => r.scope));
  check('서비스 워커 등록', reg === BASE, reg);

  // 가입
  for (const [p, h, pw] of [[A, 'lothar', 'secret12'], [B, 'elena', 'secret34']]) {
    if (p === B) { await B.goto(BASE); await B.waitForSelector('#auth:not([hidden])'); }
    await p.click('[data-auth-tab="signup"]');
    await p.fill('#signup-form [name=handle]', h);
    await p.fill('#signup-form [name=password]', pw);
    await p.fill('#signup-form [name=invite]', 'lychee-test-invite-2026');
    await p.click('#signup-form [type=submit]'); await settle(p);
    await p.waitForSelector('#profile-form');
    await p.fill('#profile-form [name=displayName]', h === 'lothar' ? '로타르' : '엘레나');
    await p.click('#profile-form [type=submit]'); await settle(p);
    await p.waitForSelector('#feed');
  }
  const tA = await A.evaluate(() => localStorage.getItem('rp.token'));
  const tB = await B.evaluate(() => localStorage.getItem('rp.token'));
  check('로그인 후 꾸미기·설정을 저장해 둠(다음에 바로 입힘)', await A.evaluate(() => !!JSON.parse(localStorage.getItem('rp.pub')).cfg));
  const st0 = await state();
  check('사이트 주소를 서버가 기억(알림 링크용)', st0.props.SITE_URL === 'https://rp.example.test/');
  check('세계관이 없으면 홈에 탭이 없음', !(await A.$('.au-tabs')));

  // ── 1. 세계관 만들기·내 모습 ──
  await A.click('.rail [data-nav="aus"]');
  await A.waitForSelector('#au-new');
  check('주소에 #/aus', A.url().endsWith('#/aus'));
  await A.fill('#au-new [name=name]', '현대 AU');
  await A.click('#au-new [type=submit]'); await settle(A);
  await A.waitForSelector('.au-card[data-au="1"]');
  await A.fill('#au-new [name=name]', '판타지');
  await A.click('#au-new [type=submit]'); await settle(A);
  await A.waitForSelector('.au-card[data-au="2"]');
  await A.fill('#au-new [name=name]', '현대 au');
  await A.click('#au-new [type=submit]'); await settle(A);
  await A.waitForFunction(() => document.querySelector('#au-err').textContent.includes('같은 이름'));
  check('같은 이름 세계관은 거절', true);
  await A.click('.au-card[data-au="1"] [data-act="au-persona"]');
  await A.waitForSelector('#persona-form');
  await A.fill('#persona-form [name=name]', '로타르 형사');
  await A.click('#persona-form .swatch[data-color="#2b9468"]');
  check('모습 미리보기에 바뀐 이름', (await A.textContent('#ps-preview .name strong')) === '로타르 형사');
  await A.screenshot({ path: SHOTS + '/50-persona.png' });
  await A.click('#persona-form [type=submit]'); await settle(A);
  await A.waitForSelector('#modal', { state: 'hidden' });
  check('세계관 카드에 내 모습', (await A.textContent('.au-card[data-au="1"] .au-person b')) === '로타르 형사');

  // B: 폴링으로 세계관이 나타나고 자기 모습을 정함
  await B.waitForFunction(() => document.querySelectorAll('.au-tabs [data-act="home-au"]').length === 4, null, { timeout: 15000 });
  check('상대 화면 홈에 세계관 탭이 생김', (await B.$$eval('.au-tabs [data-act="home-au"]', els => els.map(e => e.textContent))).join('|') === '전체|기본|현대 AU|판타지');
  await tab(B, 'more');
  await B.click('.menu-list [data-nav="aus"]');
  await B.waitForSelector('.au-card[data-au="1"]');
  await B.click('.au-card[data-au="1"] [data-act="au-persona"]');
  await B.fill('#persona-form [name=name]', '엘레나 기자');
  await B.click('#persona-form [type=submit]'); await settle(B);
  await B.waitForSelector('#modal', { state: 'hidden' });
  await A.waitForFunction(() => Array.from(document.querySelectorAll('.au-card[data-au="1"] .au-person b')).some(b => b.textContent === '엘레나 기자'), null, { timeout: 15000 });
  check('상대가 정한 모습이 세계관 카드에 실시간 반영', true);
  await A.screenshot({ path: SHOTS + '/51-aus.png' });

  // ── 2. 세계관을 골라 새 타래 ──
  await A.click('.rail [data-nav="home"]');
  await A.waitForSelector('.composer[data-key="home"] [data-au-chip]');
  await pickAu(A, 1);
  check('세계관을 고르면 글쓰기 사진·색이 그 세계관 모습으로', await A.$eval('.composer[data-key="home"] .composer-row > .av', e => e.getAttribute('style').includes('#2b9468')));
  await A.fill('.composer[data-key="home"] textarea', '사건 현장에 도착했다. @');
  await A.waitForSelector('.composer[data-key="home"] .ac:not([hidden])');
  check('멘션 자동완성에 세계관 속 이름', (await A.textContent('.composer[data-key="home"] .ac')).includes('엘레나 기자'));
  await A.fill('.composer[data-key="home"] textarea', '사건 현장에 도착했다. @elena 늦었군.');
  await A.click('.composer[data-key="home"] [type=submit]'); await settle(A);
  await A.waitForFunction(() => Array.from(document.querySelectorAll('#feed .post-text')).some(e => e.textContent.includes('사건 현장')));
  const rootId = await A.$$eval('#feed .post', els => +els.find(e => e.textContent.includes('사건 현장')).dataset.id);
  const head = await A.$eval(`#feed .post[data-id="${rootId}"]`, e => ({ name: e.querySelector('.name strong').textContent, tag: (e.querySelector('.au-tag') || {}).textContent }));
  check('전체 보기: 세계관 속 이름 + 세계관 표시', head.name === '로타르 형사' && head.tag === '현대 AU', head);
  await A.fill('.composer[data-key="home"] textarea', '');
  await pickAu(A, 0);
  await A.fill('.composer[data-key="home"] textarea', '기본 세계관의 평범한 아침.');
  await A.click('.composer[data-key="home"] [type=submit]'); await settle(A);
  await A.waitForFunction(() => Array.from(document.querySelectorAll('#feed .post-text')).some(e => e.textContent.includes('평범한 아침')));
  const baseHead = await A.$$eval('#feed .post', els => { const e = els.find(x => x.textContent.includes('평범한 아침')); return { name: e.querySelector('.name strong').textContent, tag: !!e.querySelector('.au-tag') }; });
  check('기본 세계관 글은 기본 이름, 표시 없음', baseHead.name === '로타르' && !baseHead.tag, baseHead);

  // B가 실시간으로 받고, 답글은 같은 세계관으로
  await tab(B, 'home');
  await B.waitForFunction(id => !!document.querySelector(`#feed .post[data-id="${id}"]`), rootId, { timeout: 15000 });
  await B.click(`#feed .post[data-id="${rootId}"] [data-act="reply"]`);
  await B.waitForSelector('#modal .composer');
  check('답글 창: 구분 고르기 없음(모습만 보여 줌), 상대 이름은 구분 속 이름', !(await B.$('#modal [data-au-chip]')) && !!(await B.$('#modal .persona-chip.is-static')) && (await B.getAttribute('#modal textarea', 'placeholder')).includes('로타르 형사'));
  await B.fill('#modal textarea', '기자 수첩을 꺼냈다.');
  await B.click('#modal [type=submit]'); await settle(B);
  await B.waitForSelector('#modal', { state: 'hidden' });
  const st1 = await state();
  const replyRow = st1.sheets.find(s => s.name === 'Posts').rows.find(r => typeof r[2] === 'string' && r[4] === rootId);
  check('답글은 시트에도 같은 세계관 번호', replyRow && replyRow[9] === 1, replyRow && replyRow.slice(0, 10));

  // ── 3. 세계관별 타임라인 ──
  await A.click('.au-tabs [data-au="1"]');
  await A.waitForFunction(() => document.querySelector('.au-tabs [data-au="1"]').getAttribute('aria-selected') === 'true' && document.querySelectorAll('#feed .post').length >= 2, null, { timeout: 15000 });
  const only1 = await A.$$eval('#feed .post', els => els.map(e => ({ t: e.querySelector('.post-text').textContent, tag: !!e.querySelector('.au-tag'), n: e.querySelector('.name strong').textContent })));
  check('현대 AU 탭: 그 세계관 글만, 표시는 숨김', only1.length === 2 && only1.every(x => !x.tag) && only1.some(x => x.n === '엘레나 기자') && !only1.some(x => x.t.includes('평범한')), only1);
  check('세계관 탭에서 글쓰기 기본값 = 그 세계관', (await A.$eval('.composer[data-key="home"] input[name=au]', e => e.value)) === '1');
  await A.screenshot({ path: SHOTS + '/52-au-home.png' });
  await A.click('.au-tabs [data-au="0"]');
  await A.waitForFunction(() => document.querySelector('.au-tabs [data-au="0"]').getAttribute('aria-selected') === 'true' && !!document.querySelector('#feed .post'));
  check('기본 탭: 기본 세계관 글만', (await A.$$eval('#feed .post-text', els => els.map(e => e.textContent))).join() === '기본 세계관의 평범한 아침.');
  // 다른 세계관에 새 글이 오면 그 탭에 점
  await run('apiCreatePost', [tB, '판타지에서 온 편지', 0, 2]);
  await A.waitForSelector('.au-tabs [data-au="2"] .dot', { timeout: 15000 });
  check('보고 있지 않은 세계관에 새 글이 오면 탭에 표시', true);
  await A.click('.au-tabs [data-au="2"]');
  await A.waitForFunction(() => !document.querySelector('.au-tabs [data-au="2"] .dot') && Array.from(document.querySelectorAll('#feed .post-text')).some(e => e.textContent.includes('편지')));
  check('그 탭을 열면 표시가 사라지고 글이 보임', true);
  await A.reload();
  await A.waitForSelector('#feed .post');
  check('고른 세계관 탭은 새로고침해도 유지', (await A.getAttribute('.au-tabs [aria-selected="true"]', 'data-au')) === '2');
  await A.click('.au-tabs [data-au="all"]');
  await A.waitForFunction(() => document.querySelectorAll('#feed .post').length >= 4);

  // ── 4. 타래: 주소·뒤로 가기·세계관 바꾸기 ──
  await A.click(`#feed .post[data-id="${rootId}"] .post-text`);
  await A.waitForSelector('#thread-list .post'); await settle(A);
  check('타래를 열면 주소가 #/post/번호', A.url().endsWith('#/post/' + rootId), A.url());
  check('타래 위에 세계관 표시', (await A.textContent('.thread-au b')) === '현대 AU');
  check('타래 이어 쓰기 칸 사진도 세계관 모습', await A.$eval('#thread-tail .composer-row > .av', e => e.getAttribute('style').includes('#2b9468')));
  await A.goBack();
  await A.waitForSelector('#feed .post');
  check('브라우저 뒤로 가기 → 홈', (await A.textContent('#view-title')) === '홈' && !A.url().includes('#/post'));
  await A.goForward();
  await A.waitForSelector('#thread-list .post'); await settle(A);
  check('앞으로 가기 → 다시 타래', (await A.textContent('#view-title')) === '타래');
  await A.reload();
  await A.waitForSelector('#thread-list .post'); await settle(A);
  check('타래 주소로 새로고침해도 그 타래', A.url().endsWith('#/post/' + rootId));
  await A.click('.topbar .back');
  await A.waitForSelector('#feed .post');
  check('화면의 뒤로 버튼도 홈으로', (await A.textContent('#view-title')) === '홈');
  // 다른 브라우저에서 글 주소를 바로 열기
  const ctxC = await browser.newContext({ viewport: { width: 900, height: 800 } });
  await ctxC.addInitScript(t => localStorage.setItem('rp.token', t), tB);
  const C = await ctxC.newPage();
  await C.goto(BASE + '#/post/' + rootId);
  await C.waitForSelector('#thread-list .post'); await settle(C);
  check('글 주소로 바로 들어오면 그 타래가 열림', (await C.$$('#thread-list .post')).length === 2);
  await ctxC.close();

  // 타래 세계관 바꾸기 → 상대 화면도
  // 본문 가운데에 @멘션이 걸릴 수 있어 글 앞쪽을 누릅니다(멘션을 누르면 프로필로 감)
  await B.click(`#feed .post[data-id="${rootId}"] .post-text`, { position: { x: 6, y: 8 } });
  await B.waitForSelector('#thread-list .post'); await settle(B);
  await A.click(`#feed .post[data-id="${rootId}"] .post-text`);
  await A.waitForSelector('.thread-au');
  await A.click('[data-act="thread-au"]');
  await A.waitForSelector('#au-choose');
  await A.screenshot({ path: SHOTS + '/53-thread-au.png' });
  await A.check('#au-choose input[value="0"]');
  await A.click('#au-choose [type=submit]'); await settle(A);
  await A.waitForFunction(() => document.querySelector('.thread-au b').textContent === '기본');
  check('세계관을 바꾸면 이름이 기본 프로필로', (await A.$$eval('#thread-list .name strong', els => els.map(e => e.textContent))).join() === '로타르,엘레나');
  await B.waitForFunction(() => document.querySelector('.thread-au b') && document.querySelector('.thread-au b').textContent === '기본', null, { timeout: 15000 });
  check('상대 타래 화면도 실시간으로 바뀜', (await B.$$eval('#thread-list .name strong', els => els.map(e => e.textContent))).join() === '로타르,엘레나');
  const st2 = await state();
  check('시트: 타래 글 모두 세계관 번호 비움', st2.sheets.find(s => s.name === 'Posts').rows.filter(r => r[5] === rootId).every(r => r[9] === ''));
  await A.click('[data-act="thread-au"]');
  await A.check('#au-choose input[value="1"]');
  await A.click('#au-choose [type=submit]'); await settle(A);
  await A.waitForFunction(() => document.querySelector('.thread-au b').textContent === '현대 AU');

  // ── 5. 프로필: 세계관별 모습 ──
  await A.click(`#thread-list .post[data-id="${rootId}"] .name`);
  await A.waitForSelector('.p-worlds');
  check('세계관 글의 이름을 누르면 그 세계관 모습의 프로필', (await A.textContent('.p-name')) === '로타르 형사' && (await A.textContent('.p-handle .au-tag')) === '현대 AU');
  await A.waitForSelector('#plist .post');
  check('그 세계관의 글만', (await A.$$eval('#plist .post-text', els => els.map(e => e.textContent))).every(t => t.includes('사건 현장')));
  await A.screenshot({ path: SHOTS + '/54-profile-au.png' });
  await A.click('.p-worlds [data-au=""]');
  await A.waitForFunction(() => document.querySelector('.p-name').textContent === '로타르');
  await A.waitForSelector('#plist .post');
  check('모든 글 보기: 기본 프로필 + 두 세계관 글', (await A.$$('#plist .post')).length === 2);

  // ── 6. 세계관 지우기 ──
  await A.click('.rail [data-nav="aus"]');
  await A.waitForSelector('.au-card[data-au="1"]');
  await A.click('.au-card[data-au="1"] [data-act="au-delete"]');
  await A.click('#modal [data-c="1"]');
  await A.waitForFunction(() => !document.querySelector('#toast').hidden && document.querySelector('#toast').textContent.includes('삭제할 수 없'));
  check('글이 있는 세계관은 지울 수 없음(안내)', true);
  await A.fill('#au-new [name=name]', '버릴 세계관');
  await A.click('#au-new [type=submit]'); await settle(A);
  await A.waitForSelector('.au-card[data-au="3"]');
  await A.click('.au-card[data-au="3"] [data-act="au-delete"]');
  await A.click('#modal [data-c="1"]');
  await A.waitForSelector('.au-card[data-au="3"]', { state: 'detached' });
  check('빈 세계관은 지워짐', true);

  // ── 7. 타래 내보내기에 세계관 ──
  await A.goto(BASE + '#/post/' + rootId);
  await A.waitForSelector('#thread-list .post'); await settle(A);
  const [dl] = await Promise.all([A.waitForEvent('download'), A.click('[data-act="thread-export"][data-fmt="log"]')]);
  const log = fs.readFileSync(await dl.path(), 'utf8');
  check('타래 로그: 세계관 이름과 세계관 속 이름', log.includes('[현대 AU]') && log.includes('로타르 형사 (@lothar)') && log.includes('엘레나 기자 (@elena)'));

  // ── 8. 이 기기로 바로 받는 알림 ──
  await A.click('.rail [data-nav="settings"]');
  await A.click('.set-list [data-set="notify"]');
  await A.waitForSelector('#push-box');
  await A.waitForFunction(() => !document.querySelector('[data-act="push-on"]').hidden);
  check('알림 설정 맨 위에 "이 기기로 바로 받기"', (await A.textContent('#push-state')).includes('꺼져'));
  await A.click('[data-act="push-on"]');
  await A.waitForFunction(() => document.querySelector('#push-state').textContent.includes('켜져'));
  const serverKey = (await run('apiGetNotify', [tA])).value.push.key;
  check('서버의 서명 공개키로 구독', JSON.stringify(await A.evaluate(() => window.__subKey)) === JSON.stringify(Array.from(Buffer.from(serverKey, 'base64url'))));
  check('켠 기기 이름 표시', (await A.textContent('#push-devices')).includes('Linux'));
  await A.screenshot({ path: SHOTS + '/55-push-on.png' });
  await forget('look_1'); await forget('ntf_1');
  const n0 = (await state()).fetches.length;
  await run('apiCreatePost', [tB, '형사님, 새 단서예요.', rootId, 0]);
  const pushes = (await state()).fetches.slice(n0).filter(f => f.url === FAKE.endpoint);
  let msg = null;
  try { msg = decryptPush(pushes[0].payload); } catch (e) { msg = { err: e.message }; }
  check('상대가 답글 → 이 기기로 암호화된 알림, 세계관 속 이름', pushes.length === 1 && msg.body === '[현대 AU] 엘레나 기자 님이 답글을 달았습니다.' && /^#\/post\/\d+$/.test(msg.hash), msg);
  // 서비스 워커가 알림을 보여 주는지(크롬 개발자 도구로 푸시를 직접 넣음)
  const cdp = await ctxA.newCDPSession(A);
  const regs = [];
  cdp.on('ServiceWorker.workerRegistrationUpdated', e => regs.push(...e.registrations));
  await cdp.send('ServiceWorker.enable');
  await sleep(300);
  const regId = (regs.find(r => r.scopeURL === BASE && !r.isDeleted) || {}).registrationId;
  if (regId) {
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: BASE.replace(/\/$/, ''), registrationId: regId, data: JSON.stringify(msg) });
    await sleep(800);
    const shown = await A.evaluate(() => navigator.serviceWorker.ready.then(r => r.getNotifications()).then(ns => ns.map(n => ({ t: n.title, b: n.body, h: n.data && n.data.hash }))));
    check('서비스 워커가 알림을 띄움(제목·내용·눌렀을 때 갈 곳)', shown.some(n => n.b === msg.body && n.h === msg.hash), shown);
  } else {
    check('서비스 워커 등록 번호를 찾음', false, regs);
  }
  // 알림을 눌렀을 때 서비스 워커가 보내는 메시지 → 그 글로 이동
  await A.click('.rail [data-nav="home"]');
  await A.evaluate(h => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'open', hash: h } })), msg.hash);
  await A.waitForSelector('#thread-list .post.is-focus'); await settle(A);
  check('알림을 누르면 그 글이 있는 타래로', A.url().endsWith(msg.hash));
  // 끄기
  await A.click('.rail [data-nav="settings"]');
  await A.click('.set-list [data-set="notify"]');
  await A.waitForFunction(() => !document.querySelector('[data-act="push-off"]').hidden);
  await A.click('[data-act="push-off"]');
  await A.waitForFunction(() => document.querySelector('#push-state').textContent.includes('꺼져'));
  check('이 기기 끄기 → 서버 목록에서도 빠짐', (await run('apiGetNotify', [tA])).value.push.devices.length === 0);
  // 다시 켜고 로그아웃하면 꺼짐
  await A.click('[data-act="push-on"]');
  await A.waitForFunction(() => document.querySelector('#push-state').textContent.includes('켜져'));
  await A.click('.rail [data-nav="settings"]');
  await A.click('.set-list [data-set="account"]');
  await A.click('#view [data-act="logout"]');
  await A.click('#modal [data-c="1"]');
  await A.waitForSelector('#auth:not([hidden])');
  const tA2 = (await run('apiLogin', [{ handle: 'lothar', password: 'secret12' }])).value.token;
  check('로그아웃하면 이 기기 알림도 꺼짐', (await run('apiGetNotify', [tA2])).value.push.devices.length === 0);
  check('로그아웃 뒤 주소의 # 표시 지움', !A.url().includes('#/'));

  // B(안드로이드 크롬): 설치 버튼
  await tab(B, 'home');
  await B.evaluate(() => {
    const e = new Event('beforeinstallprompt');
    e.prompt = () => { window.__prompted = true; };
    e.userChoice = Promise.resolve({ outcome: 'accepted' });
    window.dispatchEvent(e);
  });
  await B.waitForSelector('.install-tip [data-act="install-now"]');
  check('설치할 수 있는 브라우저면 홈 위에 "설치" 버튼', (await B.textContent('.install-tip')).includes('앱으로 설치'));
  await B.screenshot({ path: SHOTS + '/56-install-android.png' });
  await B.click('.install-tip [data-act="install-now"]');
  check('설치 버튼 → 브라우저 설치 창', await B.evaluate(() => window.__prompted === true));

  // 아이폰(홈 화면 추가 전): 켜기 대신 안내
  const ctxI = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1' });
  await ctxI.addInitScript(t => localStorage.setItem('rp.token', t), tB);
  const I = await ctxI.newPage();
  await I.goto(BASE + '#/settings/notify');
  await I.waitForSelector('#push-box');
  await I.waitForFunction(() => document.querySelector('#push-state').textContent.includes('홈 화면'));
  check('아이폰 사파리: 홈 화면에 추가해야 켤 수 있다고 안내', !(await I.isVisible('[data-act="push-on"]')) && await I.isVisible('[data-push-install]'));
  await I.$eval('#push-box', e => e.scrollIntoView({ block: 'center' }));
  await I.screenshot({ path: SHOTS + '/57-push-ios.png', fullPage: false });
  await ctxI.close();

  // ── 9. 통신 방식 확인 ──
  const st9 = await state();
  check('사전 확인(OPTIONS) 요청이 한 번도 없음', st9.preflight === 0, st9.preflight);
  check('모든 창구 요청이 text/plain', Object.keys(st9.execTypes).every(k => /^text\/plain/.test(k)), st9.execTypes);
  const unexpected = errors.filter(e => !/삭제할 수 없습니다/.test(e)); // 일부러 낸 '지울 수 없음' 오류는 빼고
  check('콘솔 오류·CSP 위반·페이지 오류 없음', unexpected.length === 0, unexpected.slice(0, 6));

  await browser.close();
  const ok = results.filter(r => r.ok).length;
  console.log(`\n${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error('TEST CRASH', e); process.exit(1); });
