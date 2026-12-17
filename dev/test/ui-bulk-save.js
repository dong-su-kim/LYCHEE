// 보관함 '한꺼번에 보관' 화면(GitHub판): 세어 보기 → 보관 → 목록 → 되돌리기, 가져오기를 마친 뒤의 단추, 휴대폰 폭
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-bulk-save.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = '/home/claude/rp-cf/test/shots';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const L = 'https://rp.social/users/lothar', E = 'https://rp.social/users/elena';
const D = s => Date.parse(s);

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' });
  // 가져온 타래: 함께 쓴 것 셋, 로타르 혼자 쓴 것 둘
  await api('apiImportMastodon', tB, { actorUri: E }, [1, 2, 3].map(i => ({ uri: E + '/statuses/' + i, createdAt: D(`2023-0${i}-02T10:00:00Z`), content: `엘레나의 답글 ${i}`, replyUri: L + '/statuses/' + i, mentions: [L], visibility: 'public' })));
  await api('apiImportFinish', tB);
  await api('apiImportMastodon', tA, { actorUri: L }, [1, 2, 3, 4, 5].map(i => ({ uri: L + '/statuses/' + i, createdAt: D(`2023-0${i}-01T10:00:00Z`), content: i <= 3 ? `함께 쓴 타래 ${i}` : `혼잣말 ${i}`, replyUri: '', mentions: [], visibility: 'public' })));
  await api('apiImportFinish', tA);

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const open = async (vp, mobile) => {
    const ctx = await b.newContext({ viewport: vp, isMobile: !!mobile, hasTouch: !!mobile });
    await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
    const P = await ctx.newPage();
    P.on('pageerror', e => errors.push(String(e)));
    P.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await P.goto(BASE);
    await P.waitForSelector('#feed .post');
    return P;
  };
  const P = await open({ width: 1200, height: 860 });
  await P.evaluate(() => { location.hash = '#/archive'; });
  await P.waitForSelector('.arch-tools [data-act="bulk-save"]');
  await P.waitForSelector('#alist .empty');
  check('빈 보관함 안내에 한꺼번에 보관', /한꺼번에 보관/.test(await P.$eval('#alist .empty', e => e.textContent)));
  await P.click('.arch-tools [data-act="bulk-save"]');
  await P.waitForFunction(() => /보관합니다/.test((document.querySelector('#bulk-sum') || {}).textContent || ''));
  const sum1 = await P.$eval('#bulk-sum', e => e.textContent);
  check('처음: 가져온 타래·함께 쓴 것만 세기(3개)', /타래 3개를 보관합니다/.test(sum1) && await P.$eval('#bulk-form input[value=import]', e => e.checked), sum1);
  check('보관 단추에 개수', (await P.$eval('#bulk-form [type=submit]', e => e.textContent)) === '타래 3개 보관');
  await P.screenshot({ path: SHOTS + '/bulk-0-modal.png' });
  await P.click('#bulk-form input[name=shared]');
  await P.waitForFunction(() => /타래 5개를 보관합니다/.test((document.querySelector('#bulk-sum') || {}).textContent || ''));
  check('함께 쓴 것만 끄면 5개', true);
  await P.click('#bulk-form input[name=shared]');
  await P.waitForFunction(() => /타래 3개를 보관합니다/.test((document.querySelector('#bulk-sum') || {}).textContent || ''));
  await P.click('#bulk-form [type=submit]');
  await P.waitForSelector('#bulk-done');
  check('보관 뒤 결과와 되돌리기', /타래 3개를 보관함에 넣었습니다/.test(await P.$eval('#bulk-done', e => e.textContent)) && !!(await P.$('#bulk-done [data-bulk="undo"]')));
  await P.waitForFunction(() => document.querySelectorAll('#alist .sv-item').length === 3);
  check('보관함 목록이 바로 바뀜(3개)', /보관한 타래 3개/.test(await P.$eval('#arch-sum', e => e.textContent)));
  await P.screenshot({ path: SHOTS + '/bulk-1-done.png' });
  await P.click('#bulk-done [data-bulk="undo"]');
  await P.waitForFunction(() => /되돌렸습니다/.test((document.querySelector('#bulk-done') || {}).textContent || ''));
  check('되돌리기 안내', /타래 3개를 보관함에서 뺐습니다/.test(await P.$eval('#bulk-done', e => e.textContent)));
  await P.waitForSelector('#alist .empty');
  check('목록도 비워짐', (await P.$$('#alist .sv-item')).length === 0);
  await P.click('#bulk-done [data-act="close"]');
  check('닫기', await P.$eval('#modal', e => e.hidden));

  // 다시 보관한 뒤 타래 화면의 단추가 '보관 해제'로
  await P.click('.arch-tools [data-act="bulk-save"]');
  await P.waitForFunction(() => /타래 3개 보관/.test((document.querySelector('#bulk-form [type=submit]') || {}).textContent || ''));
  await P.click('#bulk-form [type=submit]');
  await P.waitForSelector('#bulk-done');
  await P.click('#bulk-done [data-act="close"]');
  await P.waitForFunction(() => document.querySelectorAll('#alist .sv-item').length === 3);
  const rid = await P.$eval('#alist .sv-item [data-act="unsave-thread"]', e => e.dataset.id);
  await P.evaluate(id => { location.hash = '#/post/' + id; }, rid);
  await P.waitForSelector('[data-act="thread-save"]');
  check('보관한 타래를 열면 보관 해제 단추', (await P.$eval('[data-act="thread-save"]', e => e.getAttribute('aria-pressed'))) === 'true');
  await P.evaluate(() => { location.hash = '#/archive'; });
  await P.waitForSelector('.arch-tools [data-act="bulk-save"]');
  await P.click('.arch-tools [data-act="bulk-save"]');
  await P.waitForFunction(() => /모두 이미 보관했습니다/.test((document.querySelector('#bulk-sum') || {}).textContent || ''));
  check('다시 열면 모두 이미 보관했다고, 단추는 꺼짐', await P.$eval('#bulk-form [type=submit]', e => e.disabled));
  await P.click('#bulk-form [data-act="close"]');

  // 휴대폰 폭: 도구 줄이 넘치지 않고 창이 화면 안에
  const M = await open({ width: 390, height: 780 }, true);
  await M.evaluate(() => { location.hash = '#/archive'; });
  await M.waitForSelector('.arch-tools [data-act="bulk-save"]');
  const over = await M.evaluate(() => Array.from(document.querySelectorAll('.arch-tools > *')).filter(e => e.getBoundingClientRect().right > innerWidth + 0.5).map(e => e.className || e.tagName));
  check('휴대폰: 도구 줄이 화면을 넘지 않음', over.length === 0, over);
  await M.click('.arch-tools [data-act="bulk-save"]');
  await M.waitForFunction(() => /이미 보관했습니다|보관합니다/.test((document.querySelector('#bulk-sum') || {}).textContent || ''));
  const box = await M.$eval('.modal-card', e => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right }; });
  check('휴대폰: 창이 화면 안', box.l >= 0 && box.r <= 390, box);
  await M.screenshot({ path: SHOTS + '/bulk-2-mobile.png' });

  // 가져온 글이 없는 사람: '가져온 타래'는 꺼지고 '사이트의 모든 타래'로
  await api('apiCreatePost', tB, '엘레나 사이트 글', 0, 0, '');
  await api('apiClearMyImport', tA);
  await api('apiClearMyImport', tB);
  const N = await open({ width: 1200, height: 860 });
  await N.evaluate(() => { location.hash = '#/archive'; });
  await N.waitForSelector('.arch-tools [data-act="bulk-save"]');
  await N.click('.arch-tools [data-act="bulk-save"]');
  await N.waitForFunction(() => !/세는 중/.test((document.querySelector('#bulk-sum') || {}).textContent || '세는 중'));
  check('가져온 글이 없으면 모든 타래로', await N.$eval('#bulk-form input[value=all]', e => e.checked) && await N.$eval('#bulk-form input[value=import]', e => e.disabled));

  check('스크립트 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
