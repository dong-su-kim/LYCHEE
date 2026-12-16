// 브라우저로: NPC 만들기(구분 화면), 작성창 [NPC]로 고르기·이번 글만 다른 이름, 쓴 사람 가리기, 수정·삭제는 쓴 사람만(GitHub판)
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-npc.js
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
  const meA = (await api('apiBootstrap', tA, {})).me;
  await api('apiCreatePost', tB, '엘레나의 첫 글', 0, 0, '');
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const open = async (token, vp) => {
    const ctx = await b.newContext({ viewport: vp || { width: 1100, height: 900 } });
    await ctx.addInitScript(t => localStorage.setItem('rp.token', t), token);
    const P = await ctx.newPage();
    P.on('pageerror', e => errors.push(String(e)));
    P.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
    await P.goto(BASE);
    await P.waitForSelector('#feed .post');
    return { ctx, P };
  };
  const A = await open(tA), B = await open(tB);

  // 1) 구분 화면의 NPC 칸에서 만들기
  await A.P.click('.rail .nav[data-nav="aus"]');
  await A.P.waitForSelector('#npc-sec');
  check('구분 화면에 NPC 칸(처음엔 비어 있음)', /아직 NPC가 없습니다/.test(await A.P.textContent('#npc-sec')));
  await A.P.click('#npc-sec [data-act="npc-new"]');
  await A.P.waitForSelector('#npc-form');
  await A.P.fill('#npc-form [name=name]', '집사 한스');
  await A.P.fill('#npc-form [name=handle]', 'hans');
  await A.P.fill('#npc-form [name=bio]', '라우에 가의 늙은 집사');
  await A.P.click('#npc-form .swatch[data-color]:nth-child(3)');
  check('만들기 창에 미리 보기(NPC 표시)', /집사 한스/.test(await A.P.textContent('#npc-preview')) && !!(await A.P.$('#npc-preview .npc-tag')));
  await A.P.screenshot({ path: SHOTS + '/npc-1-editor.png' });
  await A.P.click('#npc-form [type=submit]');
  await A.P.waitForSelector('#npc-sec .npc-row');
  check('만들면 NPC 목록에', /집사 한스/.test(await A.P.textContent('#npc-sec .npc-list')) && /@hans/.test(await A.P.textContent('#npc-sec .npc-list')));
  // 상대 화면에도 실시간으로(구분 화면을 열면 보임)
  await B.P.click('.rail .nav[data-nav="aus"]');
  await B.P.waitForSelector('#npc-sec .npc-row', { timeout: 15000 }).catch(() => {});
  check('상대의 구분 화면에도 NPC', /집사 한스/.test(await B.P.textContent('#npc-sec')));
  await B.P.click('.rail .nav[data-nav="home"]');

  // 2) 작성창 [NPC]로 고르기
  await A.P.click('.rail .nav[data-nav="home"]');
  await A.P.waitForSelector('.home-composer [data-npc-toggle]');
  await A.P.click('.home-composer [data-npc-toggle]');
  await A.P.waitForSelector('.npc-menu');
  const opts = await A.P.$$eval('.npc-menu [data-npc-opt]', els => els.map(e => e.textContent.replace(/\s+/g, ' ').trim()));
  check('NPC 목록 창: 내 이름 + 한스', opts.length === 2 && /내 이름으로/.test(opts[0]) && /집사 한스/.test(opts[1]), opts);
  await A.P.screenshot({ path: SHOTS + '/npc-2-menu.png' });
  await A.P.click('.npc-menu [data-npc-opt]:not([data-npc-opt="me"])');
  await A.P.waitForSelector('.home-composer .npc-pick:not([hidden])');
  check('고르면 작성창 위에 ‘이 NPC로 올립니다’', /집사 한스/.test(await A.P.textContent('.home-composer .npc-pick')) && (await A.P.getAttribute('.home-composer [data-npc-toggle]', 'aria-pressed')) === 'true');
  check('작성창 프로필 이미지도 NPC', (await A.P.$eval('.home-composer .composer-row > .av', el => el.textContent.trim())) === '집');
  await A.P.fill('.home-composer textarea', '도련님, 손님이 오셨습니다.');
  await A.P.screenshot({ path: SHOTS + '/npc-3-composer.png' });
  await A.P.click('.home-composer [type=submit]');
  await A.P.waitForFunction(() => [...document.querySelectorAll('#feed > .post')].some(e => /손님이 오셨습니다/.test(e.textContent) && !e.querySelector('.sending') && +e.dataset.id < 2e9), null, { timeout: 15000 });
  const mine = await A.P.$$eval('#feed > .post', els => { const e = els.find(x => /손님이 오셨습니다/.test(x.textContent)); return { name: e.querySelector('.post-head .name strong').textContent, tag: !!e.querySelector('.npc-tag'), edit: !!e.querySelector('[data-act="edit"]'), del: !!e.querySelector('[data-act="delete"]'), uid: +e.querySelector('.post-head .name').dataset.uid }; });
  check('내 화면: NPC 이름과 NPC 표시, 수정·삭제 버튼', mine.name === '집사 한스' && mine.tag && mine.edit && mine.del && mine.uid < -1000, mine);
  check('올린 뒤 작성창은 다시 내 이름으로', (await A.P.getAttribute('.home-composer [data-npc-toggle]', 'aria-pressed')) === 'false' && await A.P.$eval('.home-composer .npc-pick', el => el.hidden));
  // 상대 화면
  await B.P.waitForFunction(() => [...document.querySelectorAll('#feed > .post')].some(e => /손님이 오셨습니다/.test(e.textContent)), null, { timeout: 15000 }).catch(() => {});
  const theirs = await B.P.$$eval('#feed > .post', els => { const e = els.find(x => /손님이 오셨습니다/.test(x.textContent)); return e ? { name: e.querySelector('.post-head .name strong').textContent, handle: e.querySelector('.post-head .handle').textContent, edit: !!e.querySelector('[data-act="edit"]'), text: e.textContent } : null; });
  check('상대 화면: NPC 이름만(쓴 사람 안 보임), 수정 버튼 없음', theirs && theirs.name === '집사 한스' && theirs.handle === '@hans' && !theirs.edit && !/lothar/.test(theirs.text), theirs);
  // NPC 이름을 누르면 NPC 정보
  await B.P.click('#feed > .post .post-head .name[data-uid^="-"]');
  await B.P.waitForSelector('.npc-info');
  check('NPC를 누르면 NPC 정보(소개, 설명)', /라우에 가의 늙은 집사/.test(await B.P.textContent('.npc-info')) && /쓴 사람은 보이지 않고/.test(await B.P.textContent('.npc-info')));
  await B.P.screenshot({ path: SHOTS + '/npc-4-info.png' });
  await B.P.keyboard.press('Escape');

  // 3) 이번 글만 다른 이름
  await A.P.click('.home-composer [data-npc-toggle]');
  await A.P.waitForSelector('.npc-menu [data-npc-once]');
  await A.P.click('.npc-menu [data-npc-once]');
  await A.P.waitForSelector('.npc-menu .npc-once');
  await A.P.fill('.npc-once [name=name]', '지나가던 상인');
  await A.P.screenshot({ path: SHOTS + '/npc-5-once.png' });
  await A.P.click('.npc-once [type=submit]');
  await A.P.waitForSelector('.home-composer .npc-pick:not([hidden])');
  check('이번 글만: 작성창 줄', /지나가던 상인/.test(await A.P.textContent('.home-composer .npc-pick')) && /이번 글에만/.test(await A.P.textContent('.home-composer .npc-pick')));
  await A.P.fill('.home-composer textarea', '싸요 싸!');
  await A.P.click('.home-composer [type=submit]');
  await B.P.waitForFunction(() => [...document.querySelectorAll('#feed > .post')].some(e => /싸요 싸/.test(e.textContent)), null, { timeout: 15000 }).catch(() => {});
  const once = await B.P.$$eval('#feed > .post', els => { const e = els.find(x => /싸요 싸/.test(x.textContent)); return e ? e.querySelector('.post-head .name strong').textContent : ''; });
  check('이번 글만 쓴 이름이 상대 화면에도', once === '지나가던 상인', once);

  // 4) 멘션 자동완성에 NPC
  await A.P.fill('.home-composer textarea', '@ha');
  await A.P.press('.home-composer textarea', 'End');
  await A.P.waitForSelector('.home-composer .ac:not([hidden])', { timeout: 3000 }).catch(() => {});
  check('@ 자동완성에 NPC', /집사 한스/.test(await A.P.textContent('.home-composer .ac').catch(() => '')));
  await A.P.fill('.home-composer textarea', '');

  // 5) 프로필에는 NPC 글이 안 나옴
  await A.P.evaluate(id => { location.hash = '#/user/' + id; }, meA.id);
  await A.P.waitForSelector('#plist');
  await A.P.waitForTimeout(600);
  check('내 프로필에 NPC 글 없음', !/손님이 오셨습니다|싸요 싸/.test(await A.P.textContent('#plist')));

  // 6) 휴대폰: NPC 목록은 아래에서 올라오는 창
  const M = await open(tB, { width: 390, height: 844 });
  await M.P.click('.tab-write[data-act="compose"]').catch(() => {});
  await M.P.waitForSelector('#modal .composer [data-npc-toggle]');
  await M.P.click('#modal .composer [data-npc-toggle]');
  await M.P.waitForSelector('.npc-menu.is-sheet');
  check('휴대폰: NPC 목록이 아래에서 올라옴', !!(await M.P.$('.npc-menu.is-sheet')));
  await M.P.screenshot({ path: SHOTS + '/npc-6-mobile.png' });
  await M.P.click('.npc-menu [data-npc-opt]:not([data-npc-opt="me"])');
  await M.P.fill('#modal .composer textarea', '예, 곧 내오겠습니다.');
  await M.P.click('#modal .composer [type=submit]');
  await A.P.click('.rail .nav[data-nav="home"]');
  await A.P.waitForFunction(() => [...document.querySelectorAll('#feed > .post')].some(e => /곧 내오겠습니다/.test(e.textContent)), null, { timeout: 15000 }).catch(() => {});
  const fromB = await A.P.$$eval('#feed > .post', els => { const e = els.find(x => /곧 내오겠습니다/.test(x.textContent)); return e ? { name: e.querySelector('.post-head .name strong').textContent, edit: !!e.querySelector('[data-act="edit"]') } : null; });
  check('상대가 같은 NPC로 쓴 글: 나에게는 수정 버튼 없음', fromB && fromB.name === '집사 한스' && !fromB.edit, fromB);

  check('스크립트 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
