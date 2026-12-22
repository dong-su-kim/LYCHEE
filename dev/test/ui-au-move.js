// 목록의 글에서 바로 구분 변경: 답글 없는 글·타래의 첫 글, 휴대폰 ⋯ 메뉴, 남의 글, 구분 탭·프로필·검색·상대 화면 반영
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-au-move.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  const solo = await api('apiCreatePost', tA, '홀로 쓴 글', 0, 0, '');
  const root = await api('apiCreatePost', tA, '타래 첫 글', 0, 0, '');
  const rep = await api('apiCreatePost', tB, '타래 답글', root.id, 0, '');

  const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const open = async (token, opt) => {
    const ctx = await b.newContext(opt);
    await ctx.addInitScript(t => localStorage.setItem('rp.token', t), token);
    const P = await ctx.newPage();
    P.on('pageerror', e => errors.push(String(e)));
    await P.goto(BASE);
    await P.waitForSelector('#feed .post');
    return P;
  };
  const A = await open(tA, { viewport: { width: 1100, height: 900 } });
  const M = await open(tB, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const btn = (id, scope) => `${scope || '#feed'} > .post[data-id="${id}"] [data-act="post-au"]`;
  const tag = (P, id, want, scope) => P.waitForFunction(([s, w]) => { const e = document.querySelector(s); return e && ((e.querySelector('.au-tag') || {}).textContent || '') === w; }, [`${scope || '#feed'} > .post[data-id="${id}"]`, want], { timeout: 8000 }).then(() => true, () => false);
  const aus = async id => (await api('apiThread', tA, id)).posts.map(p => p.au).join();
  const pick = async (P, name) => { await P.waitForSelector('#au-choose'); await P.click(`#au-choose label:has-text("${name}")`); await P.click('#au-choose [type=submit]'); await P.waitForSelector('#au-choose', { state: 'detached' }); };

  check('구분이 없으면 단추도 없음', await A.locator('[data-act="post-au"]').count() === 0);
  const au1 = (await api('apiSaveAu', tA, { name: '현대' })).aus[0].id;
  await api('apiSaveAu', tA, { name: '제국' });
  await A.waitForSelector(btn(solo.id), { timeout: 10000 });
  check('답글 없는 글은 [구분 변경], 타래 첫 글은 [타래 구분 변경], 답글에는 없음',
    (await A.textContent(btn(solo.id))) === '구분 변경' && (await A.textContent(btn(root.id))) === '타래 구분 변경' && await A.locator(btn(rep.id)).count() === 0);

  // 컴퓨터: 답글 없는 글
  await A.click(btn(solo.id));
  check('글 하나면 창 제목도 글', /이 글의 구분/.test(await A.textContent('#modal')));
  await pick(A, '현대');
  check('홈에 바로 이름표', await tag(A, solo.id, '현대'));
  check('서버에도 옮겨짐', await aus(solo.id) === String(au1));
  check('상대 화면에도 새로고침 없이', await tag(M, solo.id, '현대'));

  // 휴대폰: 남이 시작한 타래를 ⋯에서
  await M.click(`#feed > .post[data-id="${root.id}"] [data-act="post-menu"]`);
  await M.waitForSelector('.post-menu [data-act="post-au"]');
  await M.waitForTimeout(300);
  if (process.env.SHOTS) await M.screenshot({ path: process.env.SHOTS + '/menu.png' });
  await M.click('.post-menu [data-act="post-au"]');
  await pick(M, '제국');
  check('첫 글과 답글이 함께', await tag(M, root.id, '제국') && await tag(M, rep.id, '제국') && await aus(root.id) === [au1 + 1, au1 + 1].join());
  check('다른 글은 그대로', await aus(solo.id) === String(au1));
  check('⋯ 메뉴가 화면을 넘치게 하지 않음', await M.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

  // 구분 탭: 옮기면 그 탭에서 빠지고, 간 탭에 있음
  await A.click(`[data-act="home-au"][data-au="${au1}"]`);
  await A.waitForSelector(btn(solo.id));
  await A.click(btn(solo.id));
  await pick(A, '제국');
  check('보던 구분 탭에서 빠짐', await A.locator(`#feed > .post[data-id="${solo.id}"]`).count() === 0);
  await A.click(`[data-act="home-au"][data-au="${au1 + 1}"]`);
  check('옮겨 간 탭에 보임', await A.waitForSelector(btn(solo.id), { timeout: 8000 }).then(() => true, () => false));
  await A.click('[data-act="home-au"][data-au="all"]');

  // 프로필·검색
  await A.click(`#feed > .post[data-id="${solo.id}"] .post-av`);
  await A.waitForSelector('#plist .post');
  await A.waitForSelector(btn(solo.id, '#plist'));
  await A.click(btn(solo.id, '#plist'));
  await pick(A, '기본');
  await A.waitForTimeout(1500);
  check('구분 프로필에서 옮기면 목록에서 빠짐', await A.locator(`#plist > .post[data-id="${solo.id}"]`).count() === 0);
  await A.goto(BASE + '#/search?q=' + encodeURIComponent('홀로'));
  await A.waitForTimeout(800);
  if (!await A.locator('#view .post').count()) { await A.fill('#view input[type=search], #view input[name=q]', '홀로'); await A.keyboard.press('Enter'); }
  const S = await A.waitForSelector(`#view .post[data-id="${solo.id}"] [data-act="post-au"]`, { timeout: 8000 });
  await S.click();
  await pick(A, '현대');
  check('검색 결과에도 바로 반영', await A.waitForFunction(id => /현대/.test((document.querySelector(`#view .post[data-id="${id}"] .au-tag`) || {}).textContent || ''), solo.id, { timeout: 5000 }).then(() => true, () => false));

  // 타래 화면의 [변경]은 그대로
  await A.goto(BASE + '#/post/' + root.id);
  await A.waitForSelector('[data-act="thread-au"]');
  await A.click('[data-act="thread-au"]');
  check('타래 화면의 창 제목은 타래', /이 타래의 구분/.test(await A.textContent('#modal')));
  await pick(A, '현대');
  check('타래 화면의 [변경]', /현대/.test(await A.textContent('#thread-au')) && await aus(root.id) === [au1, au1].join());
  if (process.env.SHOTS) { await A.goto(BASE + '#/'); await A.waitForSelector('#feed .post'); await A.waitForTimeout(500); await A.screenshot({ path: process.env.SHOTS + '/desk.png' }); }

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
