// 작성창 모습 줄: '이름 @아이디 [구분] ▾'를 눌러 구분을 고름(구분별 이름·이미지), 바꾸면 캐릭터 색으로 잠깐 물듦.
// 휴대폰은 새 글 창 위쪽 넓은 줄 + 아래에서 올라오는 목록. 답글·이어 쓰기·수정은 보여 주기만
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-au-chip.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = process.env.SHOTS || '';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
// 모습 줄·목록 줄의 글자(이름 @아이디 [구분] / 이름 설명)
const lineOf = el => [el.querySelector('strong'), el.querySelector('.handle'), el.querySelector('.au-tag'), el.querySelector('.ao-main > span')].filter(Boolean).map(x => x.textContent.trim()).join(' ');
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#3b6ea5' });
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#a5662a' });
  const modernId = (await api('apiSaveAu', tA, { name: '현대 AU' })).id;
  const schoolId = (await api('apiSaveAu', tA, { name: '학원물' })).id;
  await api('apiSaveAu', tA, { name: '판타지' });
  await api('apiSaveAuProfile', tA, modernId, { name: '로타르 (현대)', avatarUrl: '', color: '#b33a3a' });
  await api('apiSaveAuProfile', tA, schoolId, { name: '로타르 선배', avatarUrl: '', color: '' });
  await api('apiSaveAuProfile', tB, modernId, { name: '엘레나 (현대)', avatarUrl: '', color: '#a5662a' });
  const root = await api('apiCreatePost', tB, '한 잔은 내 거지? 식기 전에 와.', 0, modernId, '');

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 1100, height: 860 } });
  await ctx.addInitScript(t => { localStorage.setItem('rp.token', t); localStorage.setItem('rp.homeAu', 'all'); }, tA);
  const P = await ctx.newPage();
  P.on('pageerror', e => errors.push(String(e)));
  P.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
  await P.goto(BASE);
  const CHIP = '.composer[data-key="home"] [data-au-chip]';
  await P.waitForSelector(CHIP);

  // 1) 넓은 화면: 아래쪽 구분 선택칸 대신 모습 줄
  check('아래쪽 구분 선택칸이 없어짐', !(await P.$('.composer[data-key="home"] select[name=au], .composer .au-pick')));
  const chipText = await P.$eval(CHIP, lineOf);
  check('모습 줄: 이름 @아이디 [구분]', /로타르 @lothar 기본/.test(chipText), chipText);
  check('화면 읽기용 이름', (await P.getAttribute(CHIP, 'aria-label')) === '로타르(으)로 기본에 올립니다. 구분 바꾸기');

  // 2) 눌러서 구분 목록
  await P.click(CHIP);
  await P.waitForSelector('.au-menu .au-opt');
  check('목록이 열리면 aria-expanded', (await P.getAttribute(CHIP, 'aria-expanded')) === 'true');
  const rows = await P.$$eval('.au-menu .au-opt', (els, f) => els.map(new Function('return ' + f)()), lineOf.toString());
  check('목록: 구분마다 그 구분의 이름과 설명', rows.length === 4 && /로타르 기본 구분 · 기본 프로필/.test(rows[0]) && /로타르 \(현대\) 현대 AU · 이름·색만 따로 정함/.test(rows[1]) && /로타르 선배 학원물 · 이름만 따로 정함/.test(rows[2]) && /로타르 판타지 · 기본 프로필 사용/.test(rows[3]), rows);
  check('지금 구분에 표시', (await P.$$eval('.au-menu .au-opt[aria-selected="true"]', els => els.map(e => e.dataset.auOpt))).join() === '0');
  check('제목과 바로가기', /어느 구분에 올릴까요\?/.test(await P.textContent('.au-menu')) && /기본 프로필 편집/.test(await P.textContent('.au-menu-acts')) && /구분 관리/.test(await P.textContent('.au-menu-acts')));
  check('키보드: 지금 구분에 초점', await P.evaluate(() => document.activeElement && document.activeElement.dataset.auOpt === '0'));
  await P.keyboard.press('ArrowDown');
  check('키보드: 아래 화살표로 다음 구분', await P.evaluate(() => document.activeElement.dataset.auOpt) === String(modernId));
  if (SHOTS) await P.screenshot({ path: SHOTS + '/1-menu.png' });
  await P.keyboard.press('Enter');
  await P.waitForFunction(() => !document.querySelector('.au-menu'));
  const flashed = await P.evaluate(() => ({ chip: !!document.querySelector('.composer[data-key="home"] [data-au-chip].is-flash'), av: !!document.querySelector('.composer[data-key="home"] .composer-row > .av.is-flash'), live: document.querySelector('.composer[data-key="home"] [data-au-live]').textContent }));
  check('바꾸면 모습 줄과 이미지 테두리가 잠깐 물듦', flashed.chip && flashed.av, flashed);
  check('화면 읽기 안내', flashed.live === '이제 현대 AU의 로타르 (현대)(으)로 올라갑니다.', flashed.live);
  if (SHOTS) await P.screenshot({ path: SHOTS + '/2-picked.png' });
  check('초점은 모습 줄로 돌아옴', await P.evaluate(() => document.activeElement && document.activeElement.hasAttribute('data-au-chip')));
  check('모습 줄이 고른 구분으로', /로타르 \(현대\) @lothar 현대 AU/.test(await P.$eval(CHIP, lineOf)));
  await P.waitForTimeout(1000);
  check('잠깐 뒤 물듦이 사라짐', !(await P.$('.composer[data-key="home"] .is-flash')));

  // 3) 고른 구분으로 올라감
  await P.fill('.composer[data-key="home"] textarea', '현대 AU에서 쓴 첫 글. 커피를 두 잔 샀다.');
  await P.click('.composer[data-key="home"] button[type=submit]');
  await P.waitForFunction(() => /커피를 두 잔/.test(document.querySelector('#feed').textContent));
  await P.waitForTimeout(800);
  const mine = (await api('apiTimeline', tA, 0)).posts.find(p => /커피를 두 잔/.test(p.content));
  check('고른 구분으로 올라감', mine && mine.au === modernId, mine && mine.au);

  // 4) Esc·바깥 누르기로 닫기
  await P.click(CHIP);
  await P.waitForSelector('.au-menu');
  await P.keyboard.press('Escape');
  check('Esc로 닫힘(초점은 모습 줄)', !(await P.$('.au-menu')) && await P.evaluate(() => document.activeElement.hasAttribute('data-au-chip')));
  await P.click(CHIP);
  await P.waitForSelector('.au-menu');
  await P.mouse.click(1000, 800);
  check('바깥을 누르면 닫힘', !(await P.$('.au-menu')));

  // 5) 구분 탭을 고르면 작성창도 그 구분
  await P.click(`.au-tabs [data-au="${schoolId}"]`);
  await P.waitForSelector(CHIP);
  check('구분 탭 = 작성창 구분', /로타르 선배 @lothar 학원물/.test(await P.$eval(CHIP, lineOf)) && (await P.inputValue('.composer[data-key="home"] input[name=au]')) === String(schoolId));
  await P.click('.au-tabs [data-au="all"]');

  // 6) 프로필 수정 바로가기
  await P.waitForSelector(CHIP);
  await P.click(CHIP);
  await P.waitForSelector('.au-menu');
  await P.click(`.au-menu [data-au-opt="${modernId}"]`);
  await P.click(CHIP);
  await P.waitForSelector('.au-menu');
  check('바로가기 이름: 고른 구분의 프로필 수정', /‘현대 AU’ 프로필 수정/.test(await P.textContent('.au-menu-acts')));
  await P.click('.au-menu [data-au-edit]');
  await P.waitForSelector('#persona-form');
  check('그 구분의 프로필 편집 창이 열림', /‘현대 AU’에서 사용할 프로필/.test(await P.textContent('#modal')));
  await P.keyboard.press('Escape');

  // 7) 타래 이어 쓰기: 보여 주기만(화살표 없음) + 프로필 수정
  await P.evaluate(id => { location.hash = '#/post/' + id; }, root.id);
  await P.waitForSelector('#thread-dock .persona-chip');
  const dock = await P.$eval('#thread-dock .persona-chip', (el, f) => ({ text: new Function('return ' + f)()(el), button: el.tagName === 'BUTTON', edit: !!el.querySelector('[data-au-edit]') }), lineOf.toString());
  check('이어 쓰기: 타래 구분의 모습, 바꾸기 없이 프로필 수정만', !dock.button && /로타르 \(현대\) @lothar 현대 AU/.test(dock.text) && dock.edit, dock);
  check('이어 쓰기 안내: 구분은 위쪽 [변경]에서', /타래의 구분은 위쪽 \[변경\]에서/.test(await P.textContent('#thread-dock .replying')));
  if (SHOTS) await P.screenshot({ path: SHOTS + '/3-thread.png', clip: { x: 0, y: 0, width: 1100, height: 860 } });

  // 8) 휴대폰: 새 글 창 위쪽 넓은 줄 + 아래에서 올라오는 목록
  const M = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await M.addInitScript(t => { localStorage.setItem('rp.token', t); localStorage.setItem('rp.homeAu', 'all'); }, tA);
  const Q = await M.newPage();
  Q.on('pageerror', e => errors.push(String(e)));
  await Q.goto(BASE);
  await Q.waitForSelector('#feed .post');
  await Q.click('.tab-write');
  await Q.waitForSelector('#modal [data-au-chip]');
  const mob = await Q.$eval('#modal [data-au-chip]', el => {
    const r = el.getBoundingClientRect(), av = el.querySelector('.av'), sub = el.querySelector('.pc-sub');
    const rowAv = document.querySelector('#modal .composer-row > .av');
    return { w: r.width, h: r.height, av: getComputedStyle(av).display !== 'none', sub: getComputedStyle(sub).display !== 'none' && sub.textContent, rowAv: getComputedStyle(rowAv).display };
  });
  check('휴대폰: 넓은 모습 줄(이미지·‘눌러서 구분 바꾸기’), 옆 프로필 이미지는 숨김', mob.w > 340 && mob.h >= 52 && mob.av && mob.sub === '눌러서 구분 바꾸기' && mob.rowAv === 'none', mob);
  if (SHOTS) await Q.screenshot({ path: SHOTS + '/4-mobile.png' });
  await Q.click('#modal [data-au-chip]');
  await Q.waitForSelector('.au-menu.is-sheet');
  const sheet = await Q.$eval('.au-menu.is-sheet', el => { const r = el.getBoundingClientRect(); return { left: r.left, right: Math.round(r.right), bottom: Math.round(r.bottom) }; });
  check('휴대폰: 목록은 아래에서 올라옴(가로 꽉 차게)', sheet.left === 0 && sheet.right === 390 && sheet.bottom === 844 && !!(await Q.$('.au-menu-back')), sheet);
  if (SHOTS) await Q.screenshot({ path: SHOTS + '/5-mobile-sheet.png' });
  await Q.click(`.au-menu [data-au-opt="${schoolId}"]`);
  await Q.waitForFunction(() => !document.querySelector('.au-menu'));
  check('휴대폰: 고르면 닫히고 모습 줄이 바뀜(새 글 창은 그대로)', !!(await Q.$('#modal .composer')) && /로타르 선배/.test(await Q.textContent('#modal [data-au-chip]')));
  await Q.click('#modal [data-au-chip]');
  await Q.waitForSelector('.au-menu-back');
  await Q.click('.au-menu-back', { position: { x: 200, y: 40 } });
  check('휴대폰: 바깥을 누르면 목록만 닫힘', !(await Q.$('.au-menu')) && !!(await Q.$('#modal .composer')));

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
