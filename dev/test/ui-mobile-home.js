// 휴대폰 홈: 위쪽 작성창 대신 하단 메뉴로 쓰기, 글 왼쪽 여백·프로필 사진 간격
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-mobile-home.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  const r1 = await api('apiCreatePost', tA, '성문 앞에서', 0, 0, '');
  await api('apiCreatePost', tB, '@lothar 기다릴게', r1.id, 0, '');
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];

  // 컴퓨터: 홈 위 작성창 그대로
  const d = await b.newContext({ viewport: { width: 1100, height: 900 } });
  await d.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const D = await d.newPage();
  D.on('pageerror', e => errors.push(String(e)));
  await D.goto(BASE); await D.waitForSelector('#feed .post');
  check('컴퓨터: 홈 위 작성창은 그대로', await D.isVisible('.home-composer .composer textarea'));
  const dg = await D.evaluate(() => { const p = document.querySelector('#feed .post'); return { pad: getComputedStyle(p).paddingLeft, av: p.querySelector('.av').getBoundingClientRect().width }; });
  check('컴퓨터: 글 간격은 그대로(여백 20px, 사진 44px)', dg.pad === '20px' && dg.av === 44, dg);

  // 휴대폰
  const m = await b.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2.625 });
  await m.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const M = await m.newPage();
  M.on('pageerror', e => errors.push(String(e)));
  M.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
  await M.goto(BASE); await M.waitForSelector('#feed .post');
  check('휴대폰: 홈 위 작성창은 없음', !(await M.isVisible('.home-composer .composer')));
  const g = await M.evaluate(() => {
    const p = document.querySelector('#feed .post.ln-bottom') || document.querySelector('#feed .post');
    const av = p.querySelector('.av').getBoundingClientRect(), main = p.querySelector('.post-main').getBoundingClientRect(), pr = p.getBoundingClientRect();
    const line = getComputedStyle(p, '::after');
    return { avLeft: av.left - pr.left, av: av.width, textLeft: main.left - pr.left, lineCenter: parseFloat(line.left) + 1.5, avCenter: av.left - pr.left + av.width / 2, lineTop: parseFloat(line.top), avBottom: av.bottom - pr.top };
  });
  check('휴대폰: 왼쪽 여백 12px, 사진 40px, 본문은 62px부터', g.avLeft === 12 && g.av === 40 && g.textLeft === 62, g);
  check('휴대폰: 타래 선이 사진 가운데로 이어짐', Math.abs(g.lineCenter - g.avCenter) < 0.6 && g.lineTop > g.avBottom && g.lineTop - g.avBottom <= 8, g);
  check('휴대폰: 가로로 넘치지 않음', !(await M.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)));

  // 하단 메뉴로 쓰기: 쓰던 글은 닫았다 열어도 남음
  await M.click('.tabbar [data-act="compose"]');
  await M.waitForSelector('.modal .composer textarea');
  await M.fill('.modal .composer textarea', '하단 메뉴에서 쓴 글');
  await M.click('.modal [data-act="close"], .modal .modal-close');
  await M.waitForTimeout(300);
  await M.click('.tabbar [data-act="compose"]');
  await M.waitForSelector('.modal .composer textarea');
  check('휴대폰: 쓰던 글은 다시 열어도 남음', (await M.inputValue('.modal .composer textarea')) === '하단 메뉴에서 쓴 글');
  await M.click('.modal .composer [type=submit]');
  await M.waitForSelector('.toast');
  check('휴대폰: 게시하면 창이 닫히고 안내', !(await M.$('.modal .composer')) && /게시했습니다/.test(await M.textContent('.toast')));
  await M.waitForFunction(() => [...document.querySelectorAll('#feed .post-text')].some(el => el.textContent.includes('하단 메뉴에서 쓴 글')), null, { timeout: 10000 });
  check('휴대폰: 쓴 글이 홈에 보임', true);
  await M.click('.tabbar [data-act="compose"]');
  await M.waitForSelector('.modal .composer textarea');
  check('휴대폰: 게시한 뒤에는 빈 작성창', (await M.inputValue('.modal .composer textarea')) === '');

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error('CRASH', e); process.exit(1); });
