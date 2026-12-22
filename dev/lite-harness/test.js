// Two-person end-to-end scenario against the local harness.
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const { openHome, closeHome, writeHome } = require('./home-compose');
// 글 올리기는 서버 답을 기다리지 않고 먼저 보여 주고, 타래는 받아 둔 글부터 보여 줍니다.
// 화면에서 글 번호·순서를 읽기 전에, 보내는 중인 글과 불러오는 중인 타래가 끝나기를 기다립니다.
const settle = pg => pg.waitForFunction(() => !document.querySelector('.is-pending') && !document.querySelector('.list-loading') && !(document.querySelector('#thread-loading') && !document.querySelector('#thread-loading').hidden) && !(document.querySelector('#sync-bar') && !document.querySelector('#sync-bar').hidden), null, { timeout: 15000 });
const fs = require('fs');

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
  results.push({ name, ok: !!cond, extra });
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : ''));
}
const state = () => fetch(BASE + '__state').then(r => r.json());
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const A = await (await browser.newContext({ viewport: { width: 1320, height: 900 }, acceptDownloads: true })).newPage();
  const B = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true })).newPage();
  const errors = [];
  for (const [n, p] of [['A', A], ['B', B]]) {
    p.on('pageerror', e => errors.push(n + ': ' + e.message));
    p.on('response', r => { if (r.status() >= 400) errors.push(n + ' HTTP ' + r.status() + ' ' + r.url()); });
    p.on('console', m => { if (m.type() === 'error') errors.push(n + ' console: ' + m.text()); });
  }

  // ── 1. 가입 ──
  await A.goto(BASE);
  await A.waitForSelector('#auth:not([hidden])');
  await A.screenshot({ path: SHOTS + '/01-auth.png' });
  await A.click('[data-auth-tab="signup"]');
  await A.fill('#signup-form [name=handle]', 'lothar');
  await A.fill('#signup-form [name=password]', 'secret12');
  await A.fill('#signup-form [name=invite]', 'wrong');
  await A.click('#signup-form [type=submit]'); await settle(A);
  await A.waitForFunction(() => document.querySelector('#signup-form .form-err').textContent.length > 0);
  check('wrong invite code rejected', (await A.textContent('#signup-form .form-err')).includes('가입 코드'));
  await A.fill('#signup-form [name=invite]', 'lychee-test-invite-2026');
  await A.click('#signup-form [type=submit]'); await settle(A);
  await A.waitForSelector('#profile-form');
  check('signup lands on profile setup', (await A.textContent('#view-title')) === '프로필 만들기');
  await A.fill('#profile-form [name=displayName]', '로타르 폰 데어 라우에');
  await A.fill('#profile-form [name=bio]', '제국 북부 출신 기사.\n말수가 적다.');
  await A.click('#profile-form .swatch[data-color="#8456c2"]');
  await A.screenshot({ path: SHOTS + '/02-onboarding.png', fullPage: true });
  await A.click('#profile-form [type=submit]'); await settle(A);
  await A.waitForSelector('#feed');
  check('onboarding → home', (await A.textContent('#view-title')) === '홈');

  // ── 2. 글쓰기 (시트가 해석하면 안 되는 내용 포함) ──
  const post = async (page, text) => {
    await writeHome(page, text); await settle(page);
    await page.waitForFunction(t => Array.from(document.querySelectorAll('#feed .post-text')).some(e => e.textContent === t), text);
  };
  await post(A, '성문 앞에 선 로타르는 잠시 하늘을 올려다보았다.\n"늦었군."');
  await post(A, '=SUM(A1:A3)');
  await post(A, '2024-01-01');
  await post(A, '00123');

  // ── 3. 두 번째 사람 ──
  await B.goto(BASE);
  await B.waitForSelector('#auth:not([hidden])');
  await B.click('[data-auth-tab="signup"]');
  await B.fill('#signup-form [name=handle]', 'elena');
  await B.fill('#signup-form [name=password]', 'secret34');
  await B.fill('#signup-form [name=invite]', 'lychee-test-invite-2026');
  await B.click('#signup-form [type=submit]'); await settle(B);
  await B.waitForSelector('#profile-form');
  await B.fill('#profile-form [name=displayName]', '엘레나');
  await B.click('#profile-form [type=submit]'); await settle(B);
  await B.waitForSelector('#feed .post');
  const bTexts = await B.$$eval('#feed .post-text', els => els.map(e => e.textContent));
  check('B sees A posts verbatim (formula/date/zeros kept)', bTexts.includes('=SUM(A1:A3)') && bTexts.includes('2024-01-01') && bTexts.includes('00123'), bTexts);

  // 계정 수 제한
  const third = await fetch(BASE + 'run/apiSignup', { method: 'POST', body: JSON.stringify([{ handle: 'third', password: 'secret56', invite: 'lychee-test-invite-2026' }]) }).then(r => r.json());
  check('3rd account blocked by MAX_ACCOUNTS', !third.ok && /2개/.test(third.message), third.message);

  // ── 4. B가 글을 쓰고 있어도 A에게는 아무것도 보이지 않음('쓰는 중' 없앰) ──
  const bSel = await openHome(B);
  await B.fill(bSel + ' textarea', '음…');
  await B.type(bSel + ' textarea', ' 잠깐만');
  await A.waitForTimeout(5000);
  check('no typing indicator anywhere', !(await A.$('#typing')) && !(await A.content()).includes('쓰는 중'));
  await B.fill(bSel + ' textarea', '');
  await closeHome(B);

  // ── 5. B가 답글 + 멘션 ──
  const firstId = await B.$eval('#feed .post:last-child', el => el.dataset.id);
  await B.click(`#feed .post[data-id="${firstId}"] [data-act="reply"]`);
  await B.waitForSelector('#modal:not([hidden]) .composer');
  await B.type('#modal textarea', '“늦은 게 아니라 제가 일찍 온 거예요.” @lo');
  await B.waitForSelector('#modal .ac:not([hidden])');
  check('mention autocomplete shows', (await B.textContent('#modal .ac')).includes('@lothar'));
  await B.keyboard.press('Enter');
  const val = await B.inputValue('#modal textarea');
  check('autocomplete inserts @lothar', val.endsWith('@lothar '), val);
  await B.screenshot({ path: SHOTS + '/04-mobile-reply.png' });
  await B.click('#modal [type=submit]'); await settle(B);
  await B.waitForSelector('#modal', { state: 'hidden' });

  await A.waitForFunction(() => document.querySelectorAll('#feed .post').length === 5, null, { timeout: 12000 });
  check('A receives reply in realtime', true);
  await A.waitForFunction(() => !document.querySelector('.rail .badge').hidden);
  check('A notification badge = 1', (await A.textContent('.rail .badge')) === '1');
  // 홈에서는 같은 타래 글이 오래된 순서로 묶이므로, 방금 온 답글은 번호가 가장 큰 글로 찾습니다
  const newest = sel => `#feed .post[data-id="${sel}"]`;
  const newestId = P => P.$$eval('#feed .post', els => Math.max(...els.map(el => +el.dataset.id)));
  const replyOnA = await newestId(A);
  const mentionHtml = await A.$eval(newest(replyOnA) + ' .post-text', el => el.innerHTML);
  check('mention rendered as link', mentionHtml.includes('class="mention"'), mentionHtml);
  check('reply line shows parent author', (await A.textContent(newest(replyOnA) + ' .reply-to')).includes('로타르'));

  // ── 6. 타래 보기 + 이어 쓰기 실시간 ──
  await A.click(`#feed .post[data-id="${firstId}"] .post-text`);
  await A.waitForSelector('#thread-list .post'); await settle(A);
  check('thread shows root + reply', (await A.$$('#thread-list .post')).length === 2);
  check('strand line drawn between them', (await A.$$('#thread-list .post.ln-bottom')).length === 1);
  const replyId = await newestId(B);
  await B.click(`#feed .post[data-id="${replyId}"] .post-text`);
  await B.waitForSelector('#thread-list .post'); await settle(B);
  await A.fill('#thread-tail textarea', '로타르는 대답 대신 말고삐를 건넸다.');
  await A.click('#thread-tail [type=submit]'); await settle(A);
  await B.waitForFunction(() => document.querySelectorAll('#thread-list .post').length === 3, null, { timeout: 12000 });
  check('B sees thread continuation live', true);
  await B.fill('#thread-tail textarea', '엘레나는 고삐를 받아 쥐고 웃었다.\n“그럼 출발할까요.”');
  await B.click('#thread-tail [type=submit]'); await settle(B);
  await A.waitForFunction(() => document.querySelectorAll('#thread-list .post').length === 4, null, { timeout: 12000 });
  check('thread strands connect all 4', (await A.$$('#thread-list .post.ln-top')).length === 3);
  await A.screenshot({ path: SHOTS + '/05-thread-desktop.png', fullPage: true });
  await B.screenshot({ path: SHOTS + '/06-thread-mobile.png', fullPage: true });

  // 특정 글 골라 답글(타래 안에서)
  const t1 = await A.$eval('#thread-list .post:first-child', el => el.dataset.id);
  await A.click(`#thread-list .post[data-id="${t1}"] [data-act="reply"]`);
  check('pick a specific post in thread', (await A.textContent('#thread-tail .replying')).includes('선택한 글'));
  await A.click('[data-act="reply-last"]');
  check('back to last post target', (await A.textContent('#thread-tail .replying')).includes('마지막 글'));

  // ── 7. 수정·삭제 ──
  await A.click('[data-nav="home"]');
  await A.waitForSelector('#feed .post');
  const zerosId = await A.$$eval('#feed .post', els => els.find(e => e.querySelector('.post-text').textContent === '00123').dataset.id);
  await A.click(`#feed .post[data-id="${zerosId}"] [data-act="edit"]`);
  await A.fill('#modal textarea', '00123 (수정)');
  await A.click('#modal [type=submit]'); await settle(A);
  await A.waitForSelector('#modal', { state: 'hidden' });
  await tab(B, 'home');
  await B.waitForFunction(id => { const el = document.querySelector(`#feed .post[data-id="${id}"] .post-text`); return el && el.textContent === '00123 (수정)'; }, zerosId, { timeout: 12000 });
  check('B sees edit live', true);
  const formulaId = await A.$$eval('#feed .post', els => els.find(e => e.querySelector('.post-text').textContent === '=SUM(A1:A3)').dataset.id);
  await A.click(`#feed .post[data-id="${formulaId}"] [data-act="delete"]`);
  await A.click('#modal [data-c="1"]');
  await B.waitForFunction(id => !document.querySelector(`#feed .post[data-id="${id}"]`), formulaId, { timeout: 12000 });
  check('B sees delete live', true);

  // ── 8. 알림·프로필 ──
  await A.click('.rail [data-nav="notifs"]');
  await A.waitForSelector('#nlist .post');
  check('notifications list has the mention', (await A.$$('#nlist .post')).length >= 1);
  check('badge cleared after opening', await A.$eval('.rail .badge', b => b.hidden));
  await A.click('#nlist .post .name');
  await A.click('.p-tabs [data-tab="reply"]'); // 엘레나는 답글만 썼음
  await A.waitForSelector('#plist .post');
  check('partner profile shows her posts', (await A.textContent('.p-name')) === '엘레나');
  await A.click('.rail [data-nav="profile"]');
  await A.waitForSelector('#plist .post');
  await A.screenshot({ path: SHOTS + '/07-profile.png' });

  // ── 9. 여러 글(페이지 넘기기) ──
  const tokenA = await A.evaluate(() => localStorage.getItem('rp.token'));
  for (let i = 1; i <= 45; i++) {
    await fetch(BASE + 'run/apiCreatePost', { method: 'POST', body: JSON.stringify([tokenA, '더미 글 ' + i, 0]) });
  }
  await A.goto(BASE); // 정적 사이트에서는 새로고침하면 보던 화면(#/user/1)으로 돌아가므로 첫 화면으로 엽니다
  await A.waitForSelector('#feed .post');
  check('first page = 40 posts', (await A.$$('#feed .post')).length === 40);
  await A.click('[data-act="more-home"]');
  await A.waitForFunction(() => document.querySelectorAll('#feed .post').length > 40);
  const total = (await A.$$('#feed .post')).length;
  const st = await state();
  const postsRows = st.sheets.find(s => s.name === 'Posts').rows.length - 1;
  check('load more brings the rest (52 written, 1 deleted)', total === 51, { total, postsRows });

  // ── 10. 백업 ──
  await A.click('.rail [data-nav="backup"]');
  const dl = async fmt => {
    const [d] = await Promise.all([A.waitForEvent('download'), A.click(`[data-act="export"][data-fmt="${fmt}"][data-to="download"]`)]);
    const p = await d.path();
    return { name: d.suggestedFilename(), body: fs.readFileSync(p, 'utf8') };
  };
  const j = await dl('json');
  const data = JSON.parse(j.body);
  check('JSON backup has users + posts', data.users.length === 2 && data.posts.length === 51 && !('pwHash' in data.users[0]), { name: j.name, posts: data.posts.length });
  const csv = await dl('csv');
  check('CSV has BOM and header', csv.body.charCodeAt(0) === 0xfeff && csv.body.includes('"작성 시각"'), csv.name);
  const log = await dl('log');
  fs.writeFileSync(SHOTS + '/backup-log.txt', log.body);
  check('text log grouped by thread', /타래 #1 /.test(log.body) && log.body.includes('엘레나 (@elena)'), log.name);
  const html = await dl('html');
  fs.writeFileSync(SHOTS + '/backup-log.html', html.body);
  check('HTML log written', html.body.includes('<section>') && html.body.includes('lb'), html.name);
  await A.click('[data-act="export"][data-fmt="json"][data-to="drive"]');
  await A.waitForSelector('#export-result a');
  await A.click('[data-act="sheet-backup"]');
  await A.waitForSelector('#sheet-result a');
  const st2 = await state();
  check('drive files created', st2.files.some(f => /백업 .* 수동$/.test(f.name)) && st2.files.some(f => f.name.endsWith('.json')), st2.files.map(f => f.name));
  await A.screenshot({ path: SHOTS + '/08-backup.png' });

  // ── 11. 시트 내용 확인 ──
  const posts = st2.sheets.find(s => s.name === 'Posts').rows;
  // 지운 글은 행(글 번호)만 남고 내용은 비어 있습니다
  const contents = posts.slice(1).filter(r => r[8] !== true).map(r => r[2]);
  check('deleted posts leave an empty row (number kept, no content)', posts.slice(1).filter(r => r[8] === true).every(r => r[2] === '' && r[0] > 0));
  const sheetJson = JSON.stringify(st2.sheets) + JSON.stringify(st2.props);
  check('sheet stores post text encrypted (no plaintext)', contents.every(c => String(c).startsWith('enc1:')) &&
    !['2024-01-01', '00123', '=SUM(A1:A3)', '성문 앞', '로타르 폰', '말수가 적다'].some(w => sheetJson.includes(w)), contents.slice(0, 2));
  check('JSON backup decrypted the same text back', data.posts.some(p => p.content === '2024-01-01') && data.posts.some(p => p.content === '00123 (수정)'));
  check('no formula ever written', st2.formulaWrites === 0, st2.formulaWrites);
  check('ids = row-1', posts.slice(1).every((r, i) => r[0] === i + 1));
  const users = st2.sheets.find(s => s.name === 'Users').rows;
  check('password stored as PBKDF2 hash', String(users[1][7]).startsWith('pbkdf2-sha256$600000$') && !JSON.stringify(users).includes('secret12'));
  check('default Sheet1 removed', !st2.sheets.some(s => s.name === 'Sheet1'));

  // ── 12. 로그아웃·로그인 ──
  await A.click('.rail [data-nav="settings"]');
  await A.click('.set-list [data-set="account"]');
  await A.click('#view [data-act="logout"]');
  await A.click('#modal [data-c="1"]');
  await A.waitForSelector('#auth:not([hidden])');
  await A.fill('#login-form [name=handle]', 'LOTHAR');
  await A.fill('#login-form [name=password]', 'nope');
  await A.click('#login-form [type=submit]'); await settle(A);
  await A.waitForFunction(() => document.querySelector('#login-form .form-err').textContent);
  check('wrong password rejected', true);
  await A.fill('#login-form [name=password]', 'secret12');
  await A.click('#login-form [type=submit]'); await settle(A);
  await A.waitForSelector('#feed .post');
  check('login (case-insensitive handle) works', true);
  const old = await fetch(BASE + 'run/apiBootstrap', { method: 'POST', body: JSON.stringify([tokenA]) }).then(r => r.json());
  check('old token revoked after logout', !old.ok && old.message.includes('AUTH|'));

  // ── 13. 모바일 홈 / 다크 모드 ──
  await tab(B, 'home');
  await B.evaluate(() => window.scrollTo(0, 0));
  await B.screenshot({ path: SHOTS + '/09-mobile-home.png' });
  await A.emulateMedia({ colorScheme: 'dark' });
  await A.click(`#feed .post[data-id="${firstId}"] .post-text`).catch(() => {});
  await A.goto(BASE);
  await A.waitForSelector('#feed .post');
  await A.evaluate(id => document.querySelector(`#feed .post[data-id="${id}"]`) || null, firstId);
  await A.click('[data-nav="home"]');
  await A.screenshot({ path: SHOTS + '/10-dark.png' });

  // ── 14. 관리 함수 보호 ──
  const run = (fn, args) => fetch(BASE + 'run/' + fn, { method: 'POST', body: JSON.stringify(args || []) }).then(r => r.json());
  for (const fn of ['setup', 'installDailyBackup', 'uninstallDailyBackup', 'menuClearSessions', 'menuBackupNow', 'menuResetPassword']) {
    const r = await run(fn);
    check('web call blocked: ' + fn, !r.ok && r.message.includes('관리 기능'), r.message);
  }
  const priv = await run('auth_', ['x']);
  check('private function not callable', !priv.ok && /not found/.test(priv.message));
  await run('dailyBackup'); await run('dailyBackup'); await run('dailyBackup');
  const st4 = await state();
  check('dailyBackup at most once per 20h', st4.files.filter(f => / 자동$/.test(f.name)).length === 1);
  const stillIn = await A.evaluate(() => localStorage.getItem('rp.token'));
  const alive = await run('apiBootstrap', [stillIn]);
  check('sessions untouched by blocked admin calls', alive.ok);

  check('no page errors', errors.length === 0, errors);
  const st3 = await state();
  console.log('server calls:', JSON.stringify(st3.calls));
  const failed = results.filter(r => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  await browser.close();
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error('TEST CRASH', e); process.exit(2); });
