// 빠른 시작(이 기기에 저장해 둔 화면) + 받아 둔 글부터 보여 주는 목록(세계관 탭·프로필·알림·보관함)
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const BASE = 'http://localhost:8787/';
const SHOTS = __dirname + '/shots';
const STATIC = process.env.MODE === 'static';
const results = [];
function check(name, cond, extra) {
  results.push(!!cond);
  console.log((cond ? '통과 ' : '실패 ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
}
const run = (fn, args) => fetch(BASE + 'run/' + fn, { method: 'POST', body: JSON.stringify(args) }).then(r => r.json());
const v = r => { if (!r.ok) throw new Error(r.message); return r.value; };
const knob = q => fetch(BASE + q).then(r => r.text());
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const tA = v(await run('apiSignup', [{ handle: 'lothar', password: 'secret12', invite: 'lychee-test-invite-2026' }])).token;
  const tB = v(await run('apiSignup', [{ handle: 'elena', password: 'secret34', invite: 'lychee-test-invite-2026' }])).token;
  v(await run('apiUpdateProfile', [tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' }]));
  v(await run('apiUpdateProfile', [tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' }]));
  const au = v(await run('apiSaveAu', [tA, { name: '현대 AU' }])).id;
  for (let i = 0; i < 6; i++) v(await run('apiCreatePost', [i % 2 ? tB : tA, '기본 세계관 글 ' + i, 0, 0, '']));
  for (let i = 0; i < 4; i++) v(await run('apiCreatePost', [i % 2 ? tB : tA, '현대 AU 글 ' + i, 0, au, '']));
  v(await run('apiCreatePost', [tB, '@lothar 나를 부른 글', 0, 0, '']));

  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
  await ctx.addInitScript(t => { try { if (!localStorage.getItem('rp.token') && !sessionStorage.getItem('loggedOut')) localStorage.setItem('rp.token', t); } catch (e) { /* noop */ } }, tA);
  const A = await ctx.newPage();
  const errs = [];
  A.on('pageerror', e => errs.push(e.message));
  const snap = () => A.evaluate(() => localStorage.getItem('rp.snap'));
  await A.goto(BASE);
  await A.waitForSelector('#feed .post');
  await sleep(1800);
  const s1 = await snap();
  check('처음 연 뒤 이 기기에 화면이 저장됨', !!s1 && s1.includes('기본 세계관 글 5') && s1.includes('"tag"'));

  // ── A. 다음에 열면 저장해 둔 화면이 바로 ──
  await knob('__slow?fn=apiBootstrap&ms=3000');
  const t0 = Date.now();
  await A.reload();
  await A.waitForSelector('#feed .post');
  const shown = Date.now() - t0;
  check('서버가 느려도 저장해 둔 타임라인이 바로 보임', shown < 1500 && (await A.textContent('#feed')).includes('기본 세계관 글 5'), shown);
  check('맨 위에 최신 내용을 받아 오는 가는 줄', await A.isVisible('#sync-bar'));
  await A.screenshot({ path: SHOTS + '/95-fast-start.png' });
  await A.fill('.composer[data-key="home"] textarea', '기다리는 동안 쓰는 글');
  v(await run('apiCreatePost', [tB, '저장 뒤에 올라온 새 글', 0, 0, '']));
  await A.waitForSelector('#sync-bar', { state: 'hidden', timeout: 8000 });
  await A.waitForFunction(() => document.querySelector('#feed').textContent.includes('저장 뒤에 올라온 새 글'), null, { timeout: 8000 });
  check('서버 답이 오면 새 글까지 최신으로', true);
  check('쓰던 글은 그대로', (await A.inputValue('.composer[data-key="home"] textarea')) === '기다리는 동안 쓰는 글');
  check('같은 글이 두 번 보이지 않음', (await A.$$eval('#feed .post', els => els.filter(e => e.textContent.includes('기본 세계관 글 5')).length)) === 1);
  await A.fill('.composer[data-key="home"] textarea', '');
  v(await run('apiCreatePost', [tB, '새로 고침 뒤 실시간 글', 0, 0, '']));
  await A.waitForFunction(() => document.querySelector('#feed').textContent.includes('새로 고침 뒤 실시간 글'), null, { timeout: 8000 });
  check('그 뒤로 실시간 확인도 이어짐', true);
  await knob('__slow?fn=apiBootstrap&ms=0');

  // 서버에 닿지 않아도 저장해 둔 화면은 그대로, 조금 뒤 다시 시도
  await sleep(1600);
  await knob('__fail?fn=apiBootstrap&n=1');
  await A.reload();
  await A.waitForSelector('#feed .post');
  await A.waitForFunction(() => document.querySelector('#toast').textContent.includes('저장된 화면'), null, { timeout: 8000 });
  check('연결 실패: 저장해 둔 화면을 그대로 보여 주고 알려 줌', (await A.textContent('#feed')).includes('새로 고침 뒤 실시간 글'));
  v(await run('apiCreatePost', [tB, '다시 연결된 뒤 글', 0, 0, '']));
  await A.waitForFunction(() => document.querySelector('#feed').textContent.includes('다시 연결된 뒤 글'), null, { timeout: 15000 });
  check('조금 뒤 저절로 다시 연결', await A.isHidden('#sync-bar'));

  // 다른 계정 토큰이면 저장해 둔 화면을 쓰지 않음
  const ctxB = await browser.newContext({ viewport: { width: 1100, height: 900 } });
  const Bp = await ctxB.newPage();
  await Bp.goto(BASE);
  await Bp.evaluate(([s, t]) => { localStorage.setItem('rp.snap', s); localStorage.setItem('rp.token', t); }, [await snap(), tB]);
  await knob('__slow?fn=apiBootstrap&ms=2000');
  await Bp.reload();
  await sleep(700);
  check('다른 계정으로 로그인한 기기에서는 남의 저장 화면을 보이지 않음', !(await Bp.$('#feed .post')));
  await Bp.waitForSelector('#feed .post', { timeout: 8000 });
  await knob('__slow?fn=apiBootstrap&ms=0');
  await ctxB.close();

  // ── B. 받아 둔 글부터 보여 주는 목록 ──
  await A.goto(BASE);
  await A.waitForSelector('#feed .post');
  await knob('__slow?fn=apiTimeline&ms=2500');
  await A.click(`.au-tabs [data-au="${au}"]`);
  await A.waitForSelector('#feed .post');
  check('세계관 탭: 받아 둔 그 세계관 글이 바로', (await A.textContent('#feed')).includes('현대 AU 글 3') && !(await A.textContent('#feed')).includes('기본 세계관 글') && await A.isVisible('#feed-loading'));
  await A.waitForSelector('#feed-loading', { state: 'detached', timeout: 8000 });
  check('서버에서 받으면 안내 줄이 사라짐', (await A.textContent('#feed')).includes('현대 AU 글 0'));
  await A.click('.au-tabs [data-au="all"]');
  await knob('__slow?fn=apiTimeline&ms=0');

  await knob('__slow?fn=apiUserPosts&ms=2500');
  await A.click('.rail [data-nav="profile"]');
  await A.waitForSelector('#plist .post');
  check('프로필: 받아 둔 내 글이 바로', (await A.textContent('#plist')).includes('기본 세계관 글 4') && !(await A.textContent('#plist')).includes('엘레나') && await A.isVisible('#plist-loading'));
  await A.waitForSelector('#plist-loading', { state: 'detached', timeout: 8000 });
  check('프로필: 서버에서 받아 바꿈', true);
  await knob('__slow?fn=apiUserPosts&ms=0');

  await knob('__slow?fn=apiNotifications&ms=2500');
  await A.click('.rail [data-nav="notifs"]');
  await A.waitForSelector('#nlist .post');
  check('알림: 받아 둔 나를 부른 글이 바로', (await A.textContent('#nlist')).includes('나를 부른 글') && await A.isVisible('#nlist-loading'));
  await A.waitForSelector('#nlist-loading', { state: 'detached', timeout: 8000 });
  await knob('__slow?fn=apiNotifications&ms=0');

  v(await run('apiImportMastodon', [tA, { actorUri: 'https://m.example/users/lothar' }, [
    { uri: 'https://m.example/s/1', createdAt: 1700000000000, content: '가져온 옛 장면', replyUri: '', mentions: [], visibility: 'public' },
  ]]));
  await A.click('.rail [data-nav="archive"]');
  await A.waitForSelector('#alist .post');
  await A.click('.rail [data-nav="home"]');
  await A.waitForSelector('#feed .post');
  await knob('__slow?fn=apiArchive&ms=2500');
  const t2 = Date.now();
  await A.click('.rail [data-nav="archive"]');
  await A.waitForSelector('#alist .post');
  check('보관함: 다시 열면 지난번 목록이 바로', Date.now() - t2 < 800 && await A.isVisible('#alist-loading'), Date.now() - t2);
  await A.waitForSelector('#alist-loading', { state: 'detached', timeout: 8000 });
  await knob('__slow?fn=apiArchive&ms=0');

  // ── 설정에서 끄기, 로그아웃 ──
  await A.click('.rail [data-nav="settings"]');
  await A.click('.set-list [data-set="device"]');
  await A.waitForSelector('#fast-start');
  await A.uncheck('#fast-start');
  check('빠른 시작을 끄면 저장해 둔 화면이 지워짐', !(await snap()));
  await knob('__slow?fn=apiBootstrap&ms=2000');
  await A.goto(BASE);
  await sleep(700);
  check('끈 뒤에는 서버 답을 기다렸다가 보여 줌', !(await A.$('#feed .post')));
  await A.waitForSelector('#feed .post', { timeout: 8000 });
  await knob('__slow?fn=apiBootstrap&ms=0');
  await A.click('.rail [data-nav="settings"]');
  await A.click('.set-list [data-set="device"]');
  await A.waitForSelector('#fast-start');
  await A.check('#fast-start');
  await sleep(1600);
  check('다시 켜면 저장', !!(await snap()));
  await A.evaluate(() => sessionStorage.setItem('loggedOut', '1'));
  await A.click('.rail [data-nav="settings"]');
  await A.click('.set-list [data-set="account"]');
  await A.click('#view [data-act="logout"]');
  await A.waitForSelector('#modal .confirm');
  await A.click('#modal .confirm [data-c="1"]');
  await A.waitForSelector('#auth:not([hidden])');
  check('로그아웃하면 저장해 둔 화면도 지움', !(await snap()));

  check('페이지 오류 없음', errs.length === 0, errs);
  await browser.close();
  const ok = results.filter(Boolean).length;
  console.log(`\n${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error('TEST CRASH', e); process.exit(1); });
