// 트위터(X) 데이터 보관 파일 가져오기(라이트판): 두 사람의 zip(하나는 ZIP64)이 한 타래로, ‘트위터에서 가져옴’ 표시,
// 시트에는 원문·주소가 남지 않음. 사용: python3 make_x_fixtures.py && node server.js & node test-import-x.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const fs = require('fs');
const settle = pg => pg.waitForFunction(() => !document.querySelector('.is-pending') && !document.querySelector('.list-loading') && !(document.querySelector('#thread-loading') && !document.querySelector('#thread-loading').hidden) && !(document.querySelector('#sync-bar') && !document.querySelector('#sync-bar').hidden), null, { timeout: 15000 });
const BASE = 'http://localhost:8787/';
const FX = __dirname + '/fixtures/';
const SHOTS = __dirname + '/shots';
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const state = () => fetch(BASE + '__state').then(r => r.json());
const run = (fn, args) => fetch(BASE + 'run/' + fn, { method: 'POST', body: JSON.stringify(args || []) }).then(r => r.json());
const apiv = async (fn, args) => { const r = await run(fn, args); if (!r.ok) throw new Error(r.message); return r.value; };
const ST = 'https://x.com/i/status/';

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
// 라이트판은 주소로 화면을 옮기지 않아서 사람처럼 눌러서: 보관함 → 가져오기
const tab = async (P, nav) => {
  for (let i = 0; i < 6 && !(await P.isVisible('.tabbar')); i++) { await P.click('.topbar .back'); await P.waitForTimeout(150); }
  await P.click(`.tabbar [data-nav="${nav}"]`);
};
async function doImport(P, file, mobile) {
  if (mobile) { await tab(P, 'more'); await P.click('.menu-list [data-nav="archive"]'); } else await P.click('.rail [data-nav="archive"]');
  await P.waitForSelector('#alist .post, #alist .empty');
  await P.click('[data-act="open-import"]');
  await P.waitForSelector('#imp-file');
  await P.setInputFiles('#imp-file', file);
  await P.waitForSelector('#imp-form', { timeout: 20000 });
}
async function go(P) {
  const img = await P.$('#imp-form [name=images]');
  if (img && !(await img.isDisabled())) await img.uncheck(); // 하네스에는 드라이브가 없어서 글만
  await P.click('#imp-go');
  await P.waitForFunction(() => /새로|그 전까지/.test(document.querySelector('#imp-result').textContent), null, { timeout: 30000 });
  return P.textContent('#imp-result');
}

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const A = await (await browser.newContext({ viewport: { width: 1320, height: 900 } })).newPage();
  const B = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage();
  const errors = [];
  for (const [n, p] of [['A', A], ['B', B]]) {
    p.on('pageerror', e => errors.push(n + ': ' + e.message));
    p.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL_CONNECTION_FAILED|Failed to load resource/.test(m.text())) errors.push(n + ' console: ' + m.text()); });
  }
  await signup(A, 'lothar', 'secret12');
  await signup(B, 'elena', 'secret34');
  const tA = await A.evaluate(() => localStorage.getItem('rp.token')), tB = await B.evaluate(() => localStorage.getItem('rp.token'));

  // 1) 엘레나(휴대폰, ZIP64)
  await doImport(B, FX + 'elena-x.zip', true);
  check('ZIP64 zip: 트윗 2개', /트윗 2개/.test(await B.textContent('.imp-facts')), await B.textContent('.imp-facts'));
  const rb = await go(B);
  check('엘레나: 새로 2개', /새로 2개/.test(rb), rb);

  // 2) 로타르(데스크톱): 상대 = 엘레나, 프로필도
  await doImport(A, FX + 'lothar-x.zip');
  check('트윗 8개, 리트윗 1개 제외', /트윗 8개/.test(await A.textContent('.imp-facts')) && /리트윗 1개는 제외/.test(await A.textContent('.imp-facts')), await A.textContent('.imp-facts'));
  const href = await A.$eval('select[name=partner]', s => [...s.options].find(o => /elena_rp/.test(o.textContent)).value);
  await A.selectOption('select[name=partner]', href);
  await A.check('#imp-form [name=profile]');
  await A.screenshot({ path: SHOTS + '/import-x-lite.png', fullPage: true });
  const ra = await go(A);
  check('로타르: 새로 7개', /새로 7개/.test(ra), ra);
  const me = (await run('apiBootstrap', [tA])).value.me;
  check('프로필 이름·소개', me.displayName === '로타르' && me.bio === '성문지기 & 기사', [me.displayName, me.bio]);

  // 3) 보관함: 두 사람의 트윗이 한 타래로
  const arc = await apiv('apiArchive', [tA, 0, 'asc', 'all']);
  const rootPost = arc.threads.map(t => t.post).find(p => p.sourceUri === ST + 1100);
  check('보관함에 1100 타래', !!rootPost, arc.threads.map(t => t.post.sourceUri));
  const th = (await apiv('apiThread', [tA, rootPost.id])).posts;
  check('한 타래: 1100 → 2100(엘레나) → 1101 → 1102', th.map(p => p.sourceUri).join(',') === [1100, 2100, 1101, 1102].map(n => ST + n).join(','), th.map(p => p.sourceUri));
  check('엘레나 글에 로타르의 마음(좋아요)', (th.find(p => p.sourceUri === ST + 2100).likes || []).length === 1, th.map(p => p.likes));
  // 화면: 보관함에서 타래를 열면 ‘트위터에서 가져옴’
  await A.click('.rail [data-nav="archive"]');
  await A.waitForSelector('#alist .post');
  await A.click(`#alist .post[data-id="${rootPost.id}"] .post-text`);
  await A.waitForFunction(() => document.querySelectorAll('#thread-list .post').length >= 4, null, { timeout: 15000 });
  await settle(A);
  const labels = await A.$$eval('#thread-list .post .edited', els => els.map(e => e.textContent));
  check('가져온 글에 ‘트위터에서 가져옴’', labels.length >= 4 && labels.every(t => t === '트위터에서 가져옴'), labels);
  const c0 = th.find(p => p.sourceUri === ST + 1100).content;
  check('본문(링크 풀기·&amp;, 가져오지 않은 사진은 [이미지: 설명])', c0 === '성문 앞에 섰다. 비 & 바람이 <거셌다>. https://example.com/gate\n\n[이미지: 비 내린 성문]', c0);

  // 4) 시트: 원문·주소 없음
  const st = await state();
  const map = JSON.parse(st.props.MASTO_ACTORS || '{}');
  check('계정 주소는 HMAC 색인으로만(2개)', Object.keys(map).length === 2 && Object.keys(map).every(k => k.startsWith('h:')), Object.keys(map));
  const all = JSON.stringify(st.sheets) + JSON.stringify(st.props);
  const leaks = ['x.com', 'lothar_rp', 'elena_rp', '성문 앞', '엘레나의 혼잣말', 'example.com/gate', '성문지기'].filter(w => all.includes(w));
  check('시트에 원문·주소가 남지 않음', leaks.length === 0, leaks);
  check('화면 오류 없음', errors.length === 0, errors);
  await browser.close();
  const pass = results.filter(Boolean).length;
  console.log(`${pass}/${results.length} 통과`);
  process.exit(pass === results.length ? 0 : 1);
})().catch(e => { console.error('TEST CRASH', e); process.exit(2); });
