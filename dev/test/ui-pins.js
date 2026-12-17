// 프로필에 고정한 글(메인트) 화면(GitHub판): 내 프로필에서 고정·해제, 고정한 글 칸, 타래 화면 단추, 상대가 보는 프로필, 한도, 휴대폰 폭
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-pins.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = '/home/claude/rp-cf/test/shots';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' });
  const A = (await api('apiBootstrap', tA, {})).me.id;
  const ids = [];
  for (let i = 1; i <= 7; i++) ids.push((await api('apiCreatePost', tA, `로타르의 글 ${i}`, 0, 0, '')).id);
  const eb = (await api('apiCreatePost', tB, '엘레나의 답글', ids[0], 0, '')).id;

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const open = async (token, vp, mobile) => {
    const ctx = await b.newContext({ viewport: vp || { width: 1200, height: 900 }, isMobile: !!mobile, hasTouch: !!mobile });
    await ctx.addInitScript(t => localStorage.setItem('rp.token', t), token);
    const P = await ctx.newPage();
    P.on('pageerror', e => errors.push(String(e)));
    P.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await P.goto(BASE);
    await P.waitForSelector('#feed .post');
    return P;
  };
  const toProfile = async (P, uid) => { await P.evaluate(u => { location.hash = '#/user/' + u; }, uid); await P.waitForSelector('#plist .post'); };
  const pinBtn = id => `#plist .post[data-id="${id}"] [data-act="pin"]`;

  const P = await open(tA);
  check('홈 목록에는 고정 단추를 두지 않음', (await P.$$('#feed [data-act="pin"]')).length === 0);
  await toProfile(P, A);
  check('처음엔 고정한 글 칸이 숨겨짐', await P.$eval('#ppins', e => e.hidden));
  check('내 프로필의 내 글에 [고정]', (await P.$eval(pinBtn(ids[1]), e => e.textContent)) === '고정');
  check('상대 글(내 프로필에 없음)에는 단추 없음', !(await P.$(`[data-act="pin"][data-id="${eb}"]`)));
  await P.click(pinBtn(ids[1]));
  await P.waitForSelector(`#ppins .post[data-id="${ids[1]}"]`);
  check('고정하면 맨 위 칸에 들어감, 표시 문구', !(await P.$eval('#ppins', e => e.hidden)) && /고정한 글/.test(await P.$eval('#ppins .pin-line', e => e.textContent)));
  check('단추 글자가 [고정 해제]로(두 곳 모두)', (await P.$$eval(`[data-act="pin"][data-id="${ids[1]}"]`, bs => bs.map(x => x.textContent))).every(t => t === '고정 해제'));
  await P.waitForFunction(() => /고정했습니다/.test(document.querySelector('#toast').textContent));
  check('알림 문구', true);
  check('글 목록에도 그대로 있음', !!(await P.$(`#plist .post[data-id="${ids[1]}"]`)));
  await P.click(pinBtn(ids[4]));
  await P.waitForSelector(`#ppins .post[data-id="${ids[4]}"]`);
  check('최근에 고정한 것이 위', JSON.stringify(await P.$$eval('#ppins .post', ps => ps.map(p => +p.dataset.id))) === JSON.stringify([ids[4], ids[1]]));
  await P.screenshot({ path: SHOTS + '/pins-0-profile.png' });
  // 새로 들어와도 서버가 같은 순서로
  await P.reload();
  await P.waitForSelector('#ppins .post');
  check('다시 열어도 그대로', JSON.stringify(await P.$$eval('#ppins .post', ps => ps.map(p => +p.dataset.id))) === JSON.stringify([ids[4], ids[1]]));
  await P.waitForFunction(() => !document.querySelector('#sync-bar') || document.querySelector('#sync-bar').hidden);
  check('다시 열어도 단추는 [고정 해제]', (await P.$$eval('#ppins [data-act="pin"]', bs => bs.map(x => x.textContent))).every(t => t === '고정 해제'));
  // 고정 칸에서 해제
  await P.click(`#ppins .post[data-id="${ids[4]}"] [data-act="pin"]`);
  await P.waitForFunction(id => !document.querySelector(`#ppins .post[data-id="${id}"]`), ids[4]);
  check('고정 칸에서 해제하면 빠짐', JSON.stringify(await P.$$eval('#ppins .post', ps => ps.map(p => +p.dataset.id))) === JSON.stringify([ids[1]]));
  check('목록의 단추도 [고정]으로', (await P.$eval(pinBtn(ids[4]), e => e.textContent)) === '고정');

  // 타래 화면: 내 글에만
  await P.evaluate(id => { location.hash = '#/post/' + id; }, ids[0]);
  await P.waitForSelector(`#thread-list .post[data-id="${eb}"]`);
  check('타래 화면: 내 글에 [고정]', !!(await P.$(`#thread-list [data-act="pin"][data-id="${ids[0]}"]`)));
  check('타래 화면: 상대 글에는 없음', !(await P.$(`#thread-list [data-act="pin"][data-id="${eb}"]`)));

  // 상대가 보는 내 프로필
  const Q = await open(tB);
  await toProfile(Q, A);
  await Q.waitForSelector('#ppins .post');
  check('상대가 보는 프로필에도 고정한 글', JSON.stringify(await Q.$$eval('#ppins .post', ps => ps.map(p => +p.dataset.id))) === JSON.stringify([ids[1]]));
  check('상대에게는 고정 단추 없음', (await Q.$$('[data-act="pin"]')).length === 0);
  await Q.screenshot({ path: SHOTS + '/pins-1-other.png' });

  // 한도: 다섯이 차면 여섯 번째는 알림만
  for (const id of [ids[2], ids[3], ids[5], ids[6]]) await api('apiPinPost', tA, id, true);
  await P.reload();
  await toProfile(P, A);
  await P.waitForFunction(() => document.querySelectorAll('#ppins .post').length === 5);
  await P.click(pinBtn(ids[4]));
  await P.waitForFunction(() => /5개까지/.test(document.querySelector('#toast').textContent));
  check('여섯 번째: 알림만, 칸은 그대로 다섯', (await P.$$('#ppins .post')).length === 5 && (await P.$eval(pinBtn(ids[4]), e => e.textContent)) === '고정');

  // 휴대폰 폭: 글 아래 단추 줄이 넘치지 않음
  const M = await open(tA, { width: 360, height: 760 }, true);
  await toProfile(M, A);
  await M.waitForSelector('#ppins .post');
  const over = await M.evaluate(() => Array.from(document.querySelectorAll('#ppins .post-actions button, #plist .post-actions button')).filter(e => e.getBoundingClientRect().right > innerWidth + 0.5).length);
  check('휴대폰: 단추가 화면을 넘지 않음', over === 0, over);
  await M.screenshot({ path: SHOTS + '/pins-2-mobile.png' });

  check('스크립트 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
