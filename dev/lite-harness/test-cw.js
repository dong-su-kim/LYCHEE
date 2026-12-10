// 내용 경고(CW) + 긴 글 접기 + 글자 수 5,000자
// 정적 모드: MODE=static node server.js  /  구글 주소 모드: node server.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const { openHome } = require('./home-compose');
// 글 올리기는 서버 답을 기다리지 않고 먼저 보여 주고, 타래는 받아 둔 글부터 보여 줍니다.
// 화면에서 글 번호·순서를 읽기 전에, 보내는 중인 글과 불러오는 중인 타래가 끝나기를 기다립니다.
const settle = pg => pg.waitForFunction(() => !document.querySelector('.is-pending') && !document.querySelector('.list-loading') && !(document.querySelector('#thread-loading') && !document.querySelector('#thread-loading').hidden) && !(document.querySelector('#sync-bar') && !document.querySelector('#sync-bar').hidden), null, { timeout: 15000 });
const BASE = 'http://localhost:8787/';
const SHOTS = __dirname + '/shots';
const STATIC = process.env.MODE === 'static';

const results = [];
function check(name, cond, extra) {
  results.push(!!cond);
  console.log((cond ? '통과 ' : '실패 ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
}
const run = (fn, args) => fetch(BASE + 'run/' + fn, { method: 'POST', body: JSON.stringify(args) }).then(r => r.json());

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const tA = (await run('apiSignup', [{ handle: 'lothar', password: 'secret12', invite: 'lychee-test-invite-2026' }])).value.token;
  const tB = (await run('apiSignup', [{ handle: 'elena', password: 'secret34', invite: 'lychee-test-invite-2026' }])).value.token;
  await run('apiUpdateProfile', [tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' }]);
  await run('apiUpdateProfile', [tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' }]);
  const open = async (token, vp) => {
    const ctx = await browser.newContext(vp || { viewport: { width: 1200, height: 900 } });
    await ctx.addInitScript(t => localStorage.setItem('rp.token', t), token);
    const pg = await ctx.newPage();
    const errs = [];
    pg.on('pageerror', e => errs.push(e.message));
    pg.errs = errs;
    await pg.goto(BASE);
    await pg.waitForSelector('#feed');
    return pg;
  };
  const A = await open(tA);
  const B = await open(tB);
  const H = '.composer[data-key="home"]';

  // ── 1. 글쓰기 창의 CW 버튼 ──
  check('CW 칸은 처음엔 숨김', await A.isHidden(`${H} .cw-field`) && (await A.getAttribute(`${H} [data-cw-toggle]`, 'aria-pressed')) === 'false');
  await A.click(`${H} [data-cw-toggle]`);
  check('CW를 누르면 경고 문구 칸이 열리고 커서가 감', await A.isVisible(`${H} .cw-field`) && await A.evaluate(() => document.activeElement.name === 'cw'));
  await A.fill(`${H} [name=cw]`, '유혈 묘사');
  await A.press(`${H} [name=cw]`, 'Enter');
  check('경고 칸에서 Enter → 본문으로(글이 올라가지 않음)', await A.evaluate(() => document.activeElement.tagName === 'TEXTAREA'));
  await A.fill(`${H} textarea`, '칼날이 어깨를 스쳤다. 피가 흘렀다.');
  await A.screenshot({ path: SHOTS + '/70-cw-composer.png' });
  await A.click(`${H} [type=submit]`); await settle(A);
  await A.waitForSelector('#feed .post .cw-box');
  const pid = +(await A.getAttribute('#feed .post:has(.cw-box)', 'data-id'));
  const sel = `#feed .post[data-id="${pid}"]`;
  check('올린 뒤 CW 칸은 닫힘', await A.isHidden(`${H} .cw-field`) && (await A.inputValue(`${H} [name=cw]`)) === '');
  check('타임라인: 경고만 보이고 본문은 접힘', (await A.textContent(`${sel} .cw-text`)).includes('유혈 묘사') && await A.isHidden(`${sel} .post-text`));

  // ── 2. 상대 화면(새로 고침 없이) ──
  await B.waitForSelector(`${sel} .cw-box`, { timeout: 15000 });
  check('상대 화면에도 접힌 채로', await B.isHidden(`${sel} .post-text`));
  await B.click(`${sel} [data-act="cw-toggle"]`);
  check('펼치기 → 본문', await B.isVisible(`${sel} .post-text`) && (await B.textContent(`${sel} [data-act="cw-toggle"]`)) === '접기');
  await B.screenshot({ path: SHOTS + '/71-cw-open.png' });
  await B.click(`${sel} [data-act="cw-toggle"]`);
  check('접기 → 다시 숨김', await B.isHidden(`${sel} .post-text`));

  // ── 3. 답글은 원글 CW를 미리 채움 ──
  await B.click(`${sel} [data-act="reply"]`);
  await B.waitForSelector('#modal textarea');
  check('답글 창: 원글의 CW가 켜진 채로', await B.isVisible('#modal .cw-field') && (await B.inputValue('#modal [name=cw]')) === '유혈 묘사');
  await B.fill('#modal textarea', '엘레나는 상처를 눌렀다.');
  await B.click('#modal [type=submit]'); await settle(B);
  await B.waitForSelector('#modal', { state: 'hidden' });
  // 타래 화면: CW는 지켜지고, 입력창은 타래 CW를 이어 씀
  await B.click(`${sel} .post-text, ${sel} .cw-text`);
  await B.waitForSelector('#thread-list .post'); await settle(B);
  check('타래 화면에서도 CW 글은 접힘', (await B.$$eval('#thread-list .post .post-text', els => els.every(e => e.hidden))));
  check('타래 입력창: CW가 켜진 채로 이어 씀', await B.isVisible('#thread-tail .cw-field') && (await B.inputValue('#thread-tail [name=cw]')) === '유혈 묘사');
  await B.fill('#thread-tail [name=cw]', '');
  await B.click('#thread-tail [data-cw-toggle]');
  await B.fill('#thread-tail textarea', '경고 없이 쓰는 답글');
  await B.click('#thread-tail [type=submit]'); await settle(B);
  await B.waitForFunction(() => [...document.querySelectorAll('#thread-list .post .post-text')].some(e => !e.hidden && e.textContent.includes('경고 없이')));
  check('CW를 끄면 그 답글은 바로 보임', true);
  await B.click('.topbar .back');

  // ── 4. 고치기: CW 추가·삭제 ──
  await A.click(`${sel} [data-act="edit"]`);
  await A.waitForSelector('#modal textarea');
  check('고치기 창: CW와 본문이 나뉘어 채워짐', (await A.inputValue('#modal [name=cw]')) === '유혈 묘사' && (await A.inputValue('#modal textarea')).startsWith('칼날이'));
  await A.click('#modal [data-cw-toggle]');
  await A.click('#modal [type=submit]'); await settle(A);
  await A.waitForSelector('#modal', { state: 'hidden' });
  await A.waitForFunction(s => !document.querySelector(s + ' .cw-box'), sel);
  check('CW를 빼면 본문이 바로 보임', await A.isVisible(`${sel} .post-text`));
  await B.waitForFunction(s => !document.querySelector(s + ' .cw-box'), sel, { timeout: 15000 });
  check('상대 화면도 따라 바뀜', true);

  // ── 5. 설정: CW 항상 펼쳐 보기(이 기기만) ──
  await run('apiCreatePost', [tA, '스포일러 본문', 0, 0, '3장 스포일러']);
  await B.waitForSelector('#feed .post .cw-box', { timeout: 15000 });
  await B.click('.rail [data-nav="settings"]');
  await B.click('.set-list [data-set="device"]');
  await B.waitForSelector('#cw-open-all');
  await B.check('#cw-open-all');
  await B.click('.rail [data-nav="home"]');
  await B.waitForSelector('#feed .post .cw-box');
  check('항상 펼쳐 보기: CW 글도 본문이 보임', await B.isVisible('#feed .post:has(.cw-box) .post-text'));
  check('다른 사람(기기)에는 영향 없음', await A.isHidden('#feed .post:has(.cw-box) .post-text'));
  await B.reload();
  await B.waitForSelector('#feed .post .cw-box');
  check('새로 고쳐도 기억', await B.isVisible('#feed .post:has(.cw-box) .post-text'));

  // ── 6. 긴 글: 타임라인에서 접고, 타래에서는 전부 ──
  const longText = Array.from({ length: 60 }, (_, i) => `${i + 1}번째 줄. 성벽 위의 바람은 차고, 로타르는 말없이 지도를 접었다.`).join('\n');
  check('글 길이 확인', longText.length > 1500 && longText.length <= 5000, longText.length);
  await A.fill(`${H} textarea`, longText);
  check('글자 수 표시가 5,000 기준', (await A.textContent(`${H} .composer-foot`)).match(/5,?000/) !== null, await A.textContent(`${H} .composer-foot`));
  await A.click(`${H} [type=submit]`); await settle(A);
  await A.waitForSelector('#feed .post .more-text');
  const lsel = '#feed .post:has(.more-text)';
  const h1 = await A.$eval(`${lsel} .post-text`, e => e.getBoundingClientRect().height);
  check('타임라인: 긴 글은 접히고 "글 전체 보기 (N자)"', h1 < 400 && (await A.textContent(`${lsel} .more-text`)).includes(longText.length.toLocaleString('ko-KR') + '자'), h1);
  await A.screenshot({ path: SHOTS + '/72-long-folded.png' });
  await A.click(`${lsel} .more-text`);
  const h2 = await A.$eval('#feed .post-text:not(.is-long)', e => e.getBoundingClientRect().height).catch(() => 0);
  check('글 전체 보기 → 그 자리에서 펼쳐짐', h2 > h1 * 2 && !(await A.$(`${lsel}`)), [h1, h2]);
  const lid = (await run('apiTimeline', [tA, 0])).value.posts.find(p => p.content === longText).id;
  await B.goto(STATIC ? BASE + '#/post/' + lid : BASE + '?post=' + lid);
  await B.waitForSelector(`#thread-list .post[data-id="${lid}"]`); await settle(B);
  check('타래 화면: 접지 않고 전부', !(await B.$('#thread-list .more-text')) && !(await B.$('#thread-list .is-long')));
  const over = await run('apiCreatePost', [tA, '가'.repeat(5001), 0, 0, '']);
  check('5,001자는 서버에서 거절', !over.ok && over.message.includes('5000자'));
  const full = await run('apiCreatePost', [tA, '가'.repeat(5000), 0, 0, '']);
  check('5,000자는 저장됨', full.ok && full.value.content.length === 5000);

  // ── 7. 예전에 가져온 글의 "[CW] …" 표기도 CW로 ──
  // 예전 버전은 CW를 본문 앞에 "[CW] 문구"로 붙여 저장했습니다
  await run('apiImportMastodon', [tA, { actorUri: 'https://m.example/users/lothar' }, [{ uri: 'https://m.example/s/1', createdAt: 1700000000000, content: '[CW] 옛 경고\n\n옛 본문', replyUri: '', mentions: [], visibility: 'public' }]]);
  await run('apiCreatePost', [tA, '[CW] 이건 그냥 글', 0, 0, '']);
  await A.click('.rail [data-nav="archive"]');
  await A.waitForSelector('#view .post .cw-box, #view .post');
  const arch = await A.$eval('#view', el => ({ cw: (el.querySelector('.cw-text') || {}).textContent || '', body: el.textContent }));
  check('예전 가져오기 표기 "[CW] 문구" → CW로 나눠 접음', arch.cw.includes('옛 경고') && await A.isHidden('#view .post:has(.cw-box) .post-text'), arch.cw);
  await A.click('.rail [data-nav="home"]');
  await A.waitForSelector('#feed .post');
  await A.waitForFunction(() => document.querySelector('#feed').textContent.includes('이건 그냥 글'), null, { timeout: 15000 });
  check('사이트에 쓴 "[CW]"로 시작하는 글은 그대로', (await A.textContent('#feed')).includes('[CW] 이건 그냥 글'));

  // ── 8. 휴대폰 화면 ──
  const Mo = await open(tA, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  // 휴대폰은 하단 메뉴의 작성 단추로 여는 창에서 씁니다
  const HM = await openHome(Mo);
  await Mo.click(`${HM} [data-cw-toggle]`);
  await Mo.fill(`${HM} [name=cw]`, '공포 묘사');
  await Mo.fill(`${HM} textarea`, '문 뒤에서 무언가 긁는 소리가 났다.');
  const foot = await Mo.$eval(`${HM} .composer-foot`, el => ({ w: el.scrollWidth, cw: el.clientWidth }));
  check('휴대폰: 글쓰기 아랫줄이 넘치지 않음', foot.w <= foot.cw + 1, foot);
  await Mo.screenshot({ path: SHOTS + '/73-cw-mobile.png' });

  check('페이지 오류 없음', [A, B, Mo].every(p => p.errs.length === 0), [A.errs, B.errs, Mo.errs]);
  await browser.close();
  const ok = results.filter(Boolean).length;
  console.log(`\n${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error('TEST CRASH', e); process.exit(1); });
