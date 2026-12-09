// 화면: 프로필 항목(설정에서 입력 → 프로필 화면 소개 아래 표시)
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-fields.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = process.env.SHOTS || '/tmp/shots-fields';
require('fs').mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
// 주소의 # 뒤만 바꾸면 앱이 '뒤로'로 받으므로, 바꾼 뒤 새로 엽니다
async function open(page, hash) { await page.goto(BASE + hash); await page.reload(); }
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  const meA = (await api('apiBootstrap', tA, {})).me;
  await api('apiUpdateProfile', tA, { displayName: '로타르 폰 데어 라우에', bio: '제국 북부의 기사.\n말수가 적다.', avatarUrl: '', headerUrl: '', color: meA.color });
  await api('apiCreatePost', tB, '@lothar 성문 앞에서 기다릴게.', 0, 0, '');

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 1100, height: 900 } });
  await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const P = await ctx.newPage();
  P.on('pageerror', e => errors.push(String(e)));
  P.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
  await P.goto(BASE + '#/settings/profile');
  await P.waitForSelector('#profile-form');

  // 1) 설정: 3줄, 비어 있음
  const rows = await P.$$eval('.pf-field', els => els.map(el => [...el.querySelectorAll('input')].map(i => [i.name, i.maxLength, i.value])));
  check('설정에 라벨·내용 3줄(20자·100자 제한)', rows.length === 3 && rows.every((r, i) => r[0][0] === 'fieldName' + i && r[0][1] === 20 && r[1][0] === 'fieldValue' + i && r[1][1] === 100 && !r[0][2] && !r[1][2]), rows);

  // 2) 한쪽만 쓰면 오류
  await P.fill('[name=fieldName0]', '나이');
  await P.click('#profile-form [type=submit]');
  await P.waitForFunction(() => document.querySelector('#profile-form .form-err').textContent.length > 0);
  check('라벨만 쓰면 저장하지 않고 안내', /라벨과 내용을 모두 입력해 주세요/.test(await P.textContent('#profile-form .form-err')));

  // 3) 저장
  await P.fill('[name=fieldName0]', '소속');
  await P.fill('[name=fieldValue0]', '제국 북부 기사단');
  await P.fill('[name=fieldName1]', '좋아하는 계절과 날씨');
  await P.fill('[name=fieldValue1]', '눈이 그친 직후의 겨울 아침, 성벽 위에서 보는 해돋이');
  await P.fill('[name=fieldName2]', '테마곡');
  await P.fill('[name=fieldValue2]', 'https://example.com/song');
  await P.click('#profile-form [type=submit]');
  await P.waitForSelector('.toast');
  check('저장하면 안내', /프로필을 저장했습니다/.test(await P.textContent('.toast')));
  check('오류 문구는 지워짐', (await P.textContent('#profile-form .form-err')) === '');
  await P.screenshot({ path: SHOTS + '/settings-desktop.png', clip: { x: 0, y: 0, width: 1100, height: 900 } });
  await P.reload();
  await P.waitForSelector('#profile-form');
  check('다시 열면 저장한 값이 그대로', (await P.inputValue('[name=fieldName0]')) === '소속' && (await P.inputValue('[name=fieldName1]')) === '좋아하는 계절과 날씨' && (await P.inputValue('[name=fieldValue2]')) === 'https://example.com/song');

  // 4) 프로필 화면
  await open(P, '#/user/' + meA.id);
  await P.waitForSelector('.p-fields');
  const fl = await P.$$eval('.p-fields > div', els => els.map(el => [el.querySelector('dt').textContent, el.querySelector('dd').textContent, !!el.querySelector('dd a[href="https://example.com/song"]')]));
  check('프로필 화면 소개 아래에 라벨·내용', fl.length === 3 && fl[0][0] === '소속' && fl[0][1] === '제국 북부 기사단' && fl[2][0] === '테마곡' && fl[2][2], fl);
  check('소개 다음, 가입일 앞에 놓임', await P.$eval('.p-fields', el => el.previousElementSibling.classList.contains('p-bio') && el.nextElementSibling.classList.contains('p-meta')));
  await P.screenshot({ path: SHOTS + '/profile-desktop.png', clip: { x: 0, y: 0, width: 1100, height: 700 } });

  // 5) 상대 화면
  const ctxB = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await ctxB.addInitScript(t => localStorage.setItem('rp.token', t), tB);
  const Q = await ctxB.newPage();
  Q.on('pageerror', e => errors.push(String(e)));
  await Q.goto(BASE + '#/user/' + meA.id);
  await Q.waitForSelector('.p-fields');
  check('상대도 프로필 항목을 봄(모바일)', (await Q.$$('.p-fields > div')).length === 3);
  const overflow = await Q.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check('모바일에서 가로로 넘치지 않음', !overflow);
  await Q.screenshot({ path: SHOTS + '/profile-mobile.png' });
  // 상대가 바꾸면 새로 받기로 반영
  await api('apiUpdateProfile', tA, { displayName: '로타르 폰 데어 라우에', bio: '제국 북부의 기사.\n말수가 적다.', avatarUrl: '', headerUrl: '', color: meA.color, fields: [{ name: '나이', value: '32' }] });
  await open(Q, '#/');
  await Q.waitForSelector('#feed');
  await Q.waitForTimeout(3500);
  await open(Q, '#/user/' + meA.id);
  await Q.waitForFunction(() => { const d = document.querySelectorAll('.p-fields > div'); return d.length === 1 && d[0].querySelector('dt').textContent === '나이'; }, null, { timeout: 10000 });
  check('상대가 바꾼 항목이 반영됨', true);
  await open(Q, '#/settings/profile');
  await Q.waitForSelector('#profile-form');
  await Q.screenshot({ path: SHOTS + '/settings-mobile.png', fullPage: false });
  const fit = await Q.$$eval('.pf-field input', els => els.every(el => el.getBoundingClientRect().right <= window.innerWidth));
  check('모바일 설정의 입력칸이 화면 안에 들어옴', fit);

  // 6) 모두 비우면 프로필 화면에서 사라짐
  await api('apiUpdateProfile', tA, { displayName: '로타르 폰 데어 라우에', bio: '제국 북부의 기사.', avatarUrl: '', headerUrl: '', color: meA.color, fields: [] });
  await P.reload();
  await P.waitForSelector('.p-bio');
  const gone = await P.waitForFunction(() => !document.querySelector('.p-fields'), null, { timeout: 10000 }).then(() => true, () => false);
  check('항목이 없으면 표시하지 않음(새로 받은 뒤)', gone);

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error('CRASH', e); process.exit(1); });
