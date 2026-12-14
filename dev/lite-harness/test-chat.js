// 세계관 옵션: 채팅 형식으로 보는 타래
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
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
const v = r => { if (!r.ok) throw new Error(r.message); return r.value; };

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const tA = v(await run('apiSignup', [{ handle: 'lothar', password: 'secret12', invite: 'lychee-test-invite-2026' }])).token;
  const tB = v(await run('apiSignup', [{ handle: 'elena', password: 'secret34', invite: 'lychee-test-invite-2026' }])).token;
  v(await run('apiUpdateProfile', [tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' }]));
  v(await run('apiUpdateProfile', [tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' }]));
  const open = async (token, vp) => {
    const ctx = await browser.newContext(vp || { viewport: { width: 1200, height: 900 } });
    await ctx.addInitScript(t => localStorage.setItem('rp.token', t), token);
    const pg = await ctx.newPage();
    pg.errs = [];
    pg.on('pageerror', e => pg.errs.push(e.message));
    await pg.goto(BASE);
    await pg.waitForSelector('#feed');
    return pg;
  };
  const A = await open(tA);
  const B = await open(tB);
  const threadUrl = id => (STATIC ? BASE + '#/post/' + id : BASE + '?post=' + id);

  // ── 1. 세계관을 만들 때 채팅 형식 고르기 ──
  await A.click('.rail [data-nav="aus"]');
  await A.waitForSelector('#au-new');
  await A.fill('#au-new [name=name]', '메신저 AU');
  await A.check('#au-new [name=chat]');
  await A.click('#au-new [type=submit]'); await settle(A);
  await A.waitForSelector('.au-card [data-au-chat]');
  const au = v(await run('apiBootstrap', [tA])).aus.find(a => a.name === '메신저 AU');
  check('만들 때 채팅 형식 체크 → 저장됨', au && au.chat === true && await A.isChecked(`[data-au-chat="${au.id}"]`));
  await A.screenshot({ path: SHOTS + '/80-au-chat-option.png' });
  v(await run('apiSaveAuProfile', [tA, au.id, { name: '로타르', avatarUrl: '', color: '#7a4fc0' }]));
  v(await run('apiSaveAuProfile', [tB, au.id, { name: '엘레나', avatarUrl: '', color: '#2b7fc0' }]));
  // 글쓰기 세계관 목록에 (채팅) 표시
  await A.click('.rail [data-nav="home"]');
  await A.waitForSelector('.composer[data-key="home"] [data-au-chip]');
  await A.click('.composer[data-key="home"] [data-au-chip]');
  await A.waitForSelector(`.au-menu [data-au-opt="${au.id}"]`);
  const optText = await A.$eval(`.au-menu [data-au-opt="${au.id}"] .ao-main > span`, o => o.textContent);
  await A.keyboard.press('Escape');
  check('글쓰기 구분 목록에 "채팅 형식"', /^메신저 AU · .*채팅 형식$/.test(optText), optText);

  // ── 2. 대화 만들기(시각을 조절할 수 없으니 서버로 바로) ──
  const root = v(await run('apiCreatePost', [tA, '도착했어. 어디야?', 0, au.id, '']));
  const m2 = v(await run('apiCreatePost', [tA, '정문 앞에 있을게', root.id, 0, '']));
  const m3 = v(await run('apiCreatePost', [tB, '5분만! 지하철에서 내렸어', m2.id, 0, '']));
  const m4 = v(await run('apiCreatePost', [tB, '커피 사 갈까?', m3.id, 0, '']));
  const m5 = v(await run('apiCreatePost', [tA, '아까 정문이라고 했는데 후문이 더 가까워', m2.id, 0, ''])); // 바로 앞이 아닌 글에 답장
  const m6 = v(await run('apiCreatePost', [tB, '지난번 일은 미안했어. 자세한 건 만나서 얘기할게.', m5.id, 0, '무거운 이야기']));
  check('답글은 같은 세계관으로', m6.au === au.id);

  await B.goto(threadUrl(root.id));
  await B.waitForSelector('#thread-list.is-chat .msg'); await settle(B);
  check('타래가 채팅 형식으로 열림', await B.isVisible('#thread-list.is-chat') && !(await B.$('#thread-list .post')));
  check('타래 위에 "채팅 형식" 표시', (await B.textContent('#thread-au')).includes('채팅 형식'));
  const groups = await B.$$eval('#thread-list .msg-group', gs => gs.map(g => ({ mine: g.classList.contains('mine'), n: g.querySelectorAll('.msg').length, name: (g.querySelector('.msg-name') || {}).textContent || '' })));
  check('5분 안에 이어 보낸 메시지는 묶임: 로타르2 · 엘레나2 · 로타르1 · 엘레나1', JSON.stringify(groups.map(g => g.n)) === '[2,2,1,1]', groups);
  check('내 메시지(엘레나)는 오른쪽, 이름 없이', groups[1].mine && groups[3].mine && !groups[1].name && groups[0].name === '로타르' && !groups[0].mine);
  const sides = await B.evaluate(() => {
    const r = s => document.querySelector(s).getBoundingClientRect();
    const list = r('#thread-list');
    const theirs = r('.msg-group.theirs .bubble'), mine = r('.msg-group.mine .bubble');
    return { theirsLeft: theirs.left - list.left, mineRight: list.right - mine.right, listW: list.width };
  });
  check('말풍선 위치: 상대는 왼쪽 끝, 나는 오른쪽 끝', sides.theirsLeft < 80 && sides.mineRight < 40, sides);
  check('날짜 구분선', /\d{4}년 \d+월 \d+일 .요일/.test(await B.textContent('.chat-day')));
  const times = await B.$$eval('#thread-list .msg', ms => ms.map(m => !!m.querySelector('time')));
  check('시각은 덩어리의 마지막 메시지에만', JSON.stringify(times) === '[false,true,false,true,true,true]', times);
  const quote = await B.$(`#thread-list .msg[data-id="${m5.id}"] .msg-reply`);
  check('바로 앞이 아닌 글에 단 답장은 원래 메시지를 인용', quote && (await quote.textContent()).includes('정문 앞에 있을게'));
  check('바로 앞 메시지에 이은 답장은 인용 없음', !(await B.$(`#thread-list .msg[data-id="${m4.id}"] .msg-reply`)) && !(await B.$(`#thread-list .msg[data-id="${m3.id}"] .msg-reply`)));
  check('CW는 말풍선 안에서도 접힘', (await B.textContent(`#thread-list .msg[data-id="${m6.id}"] .cw-text`)).includes('무거운 이야기') && await B.isHidden(`#thread-list .msg[data-id="${m6.id}"] .post-text`));
  await B.click(`#thread-list .msg[data-id="${m6.id}"] [data-act="cw-toggle"]`);
  check('펼치기', await B.isVisible(`#thread-list .msg[data-id="${m6.id}"] .post-text`));
  const atBottom = await B.evaluate(() => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 40);
  check('열면 최근 메시지 쪽(맨 아래)', atBottom);
  check('입력칸: 메시지 입력 / 보내기, 이어 쓰기 줄은 숨김', (await B.getAttribute('#thread-tail textarea', 'placeholder')) === '메시지 입력' &&
    (await B.textContent('#thread-tail [type=submit]')).trim() === '보내기' && await B.isHidden('#thread-tail .replying'));
  await B.screenshot({ path: SHOTS + '/81-chat-thread.png', fullPage: true });

  // 인용 누르면 원래 메시지로
  await B.click(`#thread-list .msg[data-id="${m5.id}"] .msg-reply`);
  await B.waitForSelector(`#thread-list .msg[data-id="${m2.id}"].flash`); await settle(B);
  check('인용을 누르면 원래 메시지가 반짝', true);

  // ── 3. 마우스: 올리면 답글·수정·삭제 ──
  const acts = `#thread-list .msg[data-id="${m4.id}"] .msg-acts`;
  check('평소엔 동작 버튼이 안 보임', (await B.$eval(acts, e => getComputedStyle(e).opacity)) === '0');
  const rs = await B.$eval(`#thread-list .msg[data-id="${m5.id}"] .msg-reply`, q => { const c = getComputedStyle(q); return { bl: c.borderLeftWidth, bg: c.backgroundColor, inBubble: !!q.closest('.bubble'), txt: q.textContent }; });
  check('답장 표시: 선·상자 없이 말풍선 위 한 줄 글자', rs.bl === '0px' && rs.bg === 'rgba(0, 0, 0, 0)' && !rs.inBubble && rs.txt.includes('로타르에게 답장') && rs.txt.includes('정문 앞에 있을게'), rs);
  await B.hover(`#thread-list .msg[data-id="${m4.id}"] .bubble`);
  await B.waitForTimeout(200);
  check('올리면 보임(내 메시지라 수정·삭제까지)', (await B.$eval(acts, e => getComputedStyle(e).opacity)) === '1' && (await B.textContent(acts)).includes('수정'));
  // 특정 메시지에 답장
  await B.hover(`#thread-list .msg[data-id="${m2.id}"] .bubble`);
  await B.click(`#thread-list .msg[data-id="${m2.id}"] [data-act="reply"]`);
  check('답장 줄이 나타남', await B.isVisible('#thread-tail .replying') && (await B.textContent('#thread-tail .replying')).includes('정문 앞에 있을게'));
  await B.fill('#thread-tail textarea', '정문 말고 후문 맞지?');
  await B.click('#thread-tail [type=submit]'); await settle(B);
  await B.waitForFunction(() => [...document.querySelectorAll('#thread-list .msg')].some(m => m.textContent.includes('후문 맞지')));
  const last = await B.$$eval('#thread-list .msg', ms => { const m = ms[ms.length - 1]; return { txt: m.textContent, quote: !!m.querySelector('.msg-reply'), mine: !!m.closest('.mine') }; });
  check('보낸 메시지: 오른쪽, 인용 붙음', last.mine && last.quote && last.txt.includes('정문 앞에'), last);
  check('보낸 뒤 답장 줄은 다시 숨김', await B.isHidden('#thread-tail .replying'));
  // 수정
  await B.hover(`#thread-list .msg[data-id="${m4.id}"] .bubble`);
  await B.click(`#thread-list .msg[data-id="${m4.id}"] [data-act="edit"]`);
  await B.waitForSelector('#modal textarea');
  await B.fill('#modal textarea', '커피 두 잔 사 갈게');
  await B.click('#modal [type=submit]'); await settle(B);
  await B.waitForSelector('#modal', { state: 'hidden' });
  await B.waitForFunction(id => (document.querySelector(`#thread-list .msg[data-id="${id}"]`) || {}).textContent.includes('두 잔'), m4.id);
  check('수정 → "수정됨" 표시', (await B.textContent(`#thread-list .msg[data-id="${m4.id}"] .msg-meta`)).includes('수정됨'));

  // ── 4. 상대 화면: 실시간, 왼쪽·오른쪽 반대로 ──
  await A.goto(threadUrl(m3.id));
  await A.waitForSelector('#thread-list.is-chat .msg'); await settle(A);
  check('A에게는 로타르 메시지가 오른쪽', await A.$eval(`#thread-list .msg[data-id="${m2.id}"]`, m => !!m.closest('.mine')) && await A.$eval(`#thread-list .msg[data-id="${m3.id}"]`, m => !!m.closest('.theirs')));
  check('링크로 연 메시지는 강조', await A.$eval(`#thread-list .msg[data-id="${m3.id}"]`, m => m.classList.contains('is-focus')));
  v(await run('apiCreatePost', [tB, '도착!', m6.id, 0, '']));
  await A.waitForFunction(() => [...document.querySelectorAll('#thread-list .msg')].some(m => m.textContent.includes('도착!')), null, { timeout: 15000 });
  check('새 메시지가 새로고침 없이 들어옴', true);

  // ── 5. 채팅 형식 끄기 → 둘 다 원래 형식으로 ──
  await B.click('.rail [data-nav="aus"]');
  await B.waitForSelector(`[data-au-chat="${au.id}"]`);
  await B.uncheck(`[data-au-chat="${au.id}"]`);
  await B.waitForFunction(() => document.querySelector('#toast').textContent.includes('원래 형식'));
  await A.waitForSelector('#thread-list:not(.is-chat) .post', { timeout: 15000 }); await settle(A);
  check('끄면 상대가 보던 타래도 원래 형식으로(새로고침 없이)', !(await A.$('#thread-list .msg')) && (await A.getAttribute('#thread-tail textarea', 'placeholder')) === '이 타래에 이어 쓰기');
  check('"채팅 형식" 표시도 사라짐', !(await A.textContent('#thread-au')).includes('채팅 형식'));
  await B.check(`[data-au-chat="${au.id}"]`);
  await A.waitForSelector('#thread-list.is-chat .msg', { timeout: 15000 }); await settle(A);
  check('다시 켜면 다시 채팅', true);

  // 다른 세계관·기본 타래는 그대로
  const plain = v(await run('apiCreatePost', [tA, '기본 세계관 글', 0, 0, '']));
  await A.goto(threadUrl(plain.id));
  await A.waitForSelector('#thread-list .post'); await settle(A);
  check('채팅 형식이 아닌 세계관은 원래대로', !(await A.$('#thread-list.is-chat')));
  // 홈 타임라인은 그대로
  await A.goto(BASE);
  await A.waitForSelector('#feed .post');
  check('홈 타임라인은 원래 형식', !(await A.$('#feed .msg')));

  // ── 6. 휴대폰: 말풍선을 누르면 버튼 ──
  const M = await open(tA, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await M.goto(threadUrl(root.id));
  await M.waitForSelector('#thread-list.is-chat .msg'); await settle(M);
  const ma = `#thread-list .msg[data-id="${m2.id}"]`;
  check('휴대폰: 처음엔 버튼 숨김', await M.isHidden(`${ma} .msg-acts`));
  await M.tap(`${ma} .bubble`);
  check('말풍선을 누르면 답글·공유·수정·삭제', await M.isVisible(`${ma} .msg-acts`) && (await M.textContent(`${ma} .msg-acts`)).includes('삭제'));
  await M.tap(`${ma} .bubble`);
  check('다시 누르면 닫힘', await M.isHidden(`${ma} .msg-acts`));
  const over = await M.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check('휴대폰: 옆으로 넘치지 않음', over <= 0, over);
  await M.screenshot({ path: SHOTS + '/82-chat-mobile.png' });
  // 삭제 → "삭제된 메시지"
  await M.tap(`${ma} .bubble`);
  await M.tap(`${ma} [data-act="delete"]`);
  await M.waitForSelector('#modal .confirm');
  await M.tap('#modal .confirm [data-c="1"]');
  await M.waitForSelector(`${ma}.is-deleted`, { timeout: 8000 });
  check('답장이 달린 메시지를 지우면 "삭제된 메시지" 자리만 남음', (await M.textContent(ma)).includes('삭제된 메시지'));

  check('페이지 오류 없음', [A, B, M].every(p => p.errs.length === 0), [A.errs, B.errs, M.errs]);
  await browser.close();
  const ok = results.filter(Boolean).length;
  console.log(`\n${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error('TEST CRASH', e); process.exit(1); });
