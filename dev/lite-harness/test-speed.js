// 체감 속도: 바로 보이는 글 올리기, 바로 열리는 타래, 어느 글에 단 답글인지 표시
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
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
const knob = q => fetch(BASE + q).then(r => r.text());
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const tA = v(await run('apiSignup', [{ handle: 'hoja', password: 'secret12', invite: 'lychee-test-invite-2026' }])).token;
  const tB = v(await run('apiSignup', [{ handle: 'elena', password: 'secret34', invite: 'lychee-test-invite-2026' }])).token;
  v(await run('apiUpdateProfile', [tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' }]));
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
  await ctx.addInitScript(t => { try { localStorage.setItem('rp.token', t); localStorage.setItem('rp.fastStart', '0'); } catch (e) { /* about:blank */ } }, tA);
  const A = await ctx.newPage();
  const errs = [];
  A.on('pageerror', e => errs.push(e.message));
  await A.goto(BASE);
  const H = '.composer[data-key="home"]';
  await A.waitForSelector(`${H} textarea`);
  const threadUrl = id => (STATIC ? BASE + '#/post/' + id : BASE + '?post=' + id);

  // ── 1. 어느 글에 단 답글인지 ──
  const root = v(await run('apiCreatePost', [tA, '테스트용', 0, 0, '']));
  const r1 = v(await run('apiCreatePost', [tA, '답글 테스트', root.id, 0, '']));
  const r2 = v(await run('apiCreatePost', [tA, '첫 글에 다시 단 답글', root.id, 0, '테스트']));
  const r3 = v(await run('apiCreatePost', [tB, '상대가 첫 글에 단 답글입니다', root.id, 0, '']));
  await A.goto(threadUrl(root.id));
  await A.waitForSelector(`#thread-list .post[data-id="${r3.id}"]`);
  const lab2 = await A.textContent(`#thread-list .post[data-id="${r2.id}"] .reply-to`);
  const lab3 = await A.textContent(`#thread-list .post[data-id="${r3.id}"] .reply-to`);
  check('내 글에 단 갈래 답글: ‘원래 글 앞부분’에 단 답글', lab2 === '‘테스트용’에 단 답글', lab2);
  check('상대가 내 글에 단 갈래 답글: 이름도 함께', lab3 === 'hoja의 ‘테스트용’에 단 답글', lab3);
  check('바로 위 글에 이은 답글에는 표시 없음', !(await A.$(`#thread-list .post[data-id="${r1.id}"] .reply-to`)));
  await A.click(`#thread-list .post[data-id="${r2.id}"] .reply-to`);
  await A.waitForSelector(`#thread-list .post[data-id="${root.id}"].flash`);
  check('누르면 원래 글로 가서 잠깐 강조(타래는 그대로)', (await A.textContent('#view-title')) === '타래' && (await A.$$('#thread-list .post')).length === 4);
  await A.screenshot({ path: SHOTS + '/90-reply-label.png' });
  const longP = v(await run('apiCreatePost', [tA, '아주 긴 첫 문장이 이어지는 글입니다. 끝까지 다 보여 줄 필요는 없어요.', 0, 0, '']));
  v(await run('apiCreatePost', [tA, '사이 글', longP.id, 0, '']));
  const longR = v(await run('apiCreatePost', [tA, '긴 글에 단 답글', longP.id, 0, '']));
  await A.goto(threadUrl(longP.id));
  await A.waitForSelector(`#thread-list .post[data-id="${longR.id}"] .reply-to`);
  const labL = await A.textContent(`#thread-list .post[data-id="${longR.id}"] .reply-to`);
  check('긴 글은 앞부분만(24자 + …)', labL === '‘' + '아주 긴 첫 문장이 이어지는 글입니다. 끝까지 다 보여 줄 필요는 없어요.'.slice(0, 24) + '…’에 단 답글', labL);
  const cwParent = v(await run('apiCreatePost', [tA, '숨긴 본문', 0, 0, '스포일러']));
  v(await run('apiCreatePost', [tA, '사이', cwParent.id, 0, '']));
  const cwR = v(await run('apiCreatePost', [tA, '답', cwParent.id, 0, '']));
  await A.goto(threadUrl(cwParent.id));
  await A.waitForSelector(`#thread-list .post[data-id="${cwR.id}"] .reply-to`);
  const labC = await A.textContent(`#thread-list .post[data-id="${cwR.id}"] .reply-to`);
  check('CW 글에 단 답글은 본문 대신 경고 문구', labC === '‘CW: 스포일러’에 단 답글' && !labC.includes('숨긴'), labC);
  await A.goto(BASE);
  await A.waitForSelector(`#feed .post[data-id="${r3.id}"] .reply-to`);
  await A.click(`#feed .post[data-id="${r3.id}"] .reply-to`);
  await A.waitForSelector(`#thread-list .post[data-id="${r3.id}"]`);
  check('홈에서 누르면 그 타래가 열림', (await A.textContent('#view-title')) === '타래');

  // ── 2. 글 올리기: 서버가 느려도 바로 보임 ──
  await A.goto(BASE);
  await A.waitForSelector(`${H} textarea`);
  await knob('__slow?fn=apiCreatePost&ms=2500');
  await A.fill(`${H} textarea`, '서버가 느려도 바로 보이는 글');
  const t0 = Date.now();
  await A.click(`${H} [type=submit]`);
  await A.waitForSelector('#feed .post.is-pending');
  const shownMs = Date.now() - t0;
  check('누르자마자 타임라인 맨 위에 보임(보내는 중)', shownMs < 600 && (await A.textContent('#feed .post:first-child')).includes('바로 보이는 글') && (await A.textContent('#feed .post.is-pending .sending')) === '보내는 중…', shownMs);
  check('입력칸은 바로 비워짐', (await A.inputValue(`${H} textarea`)) === '');
  check('보내는 중인 글에는 답글·수정 버튼 없음', !(await A.$('#feed .post.is-pending [data-act]')));
  await A.screenshot({ path: SHOTS + '/91-pending.png' });
  await A.waitForSelector('#feed .post.is-pending', { state: 'detached', timeout: 8000 });
  const firstId = +(await A.getAttribute('#feed .post:first-child', 'data-id'));
  check('서버가 받으면 진짜 글로 바뀜(버튼 생김)', firstId < 2e9 && (await A.textContent('#feed .post:first-child')).includes('바로 보이는 글') && !!(await A.$('#feed .post:first-child [data-act="edit"]')), firstId);
  check('같은 글이 두 번 보이지 않음', (await A.$$eval('#feed .post', els => els.filter(e => e.textContent.includes('바로 보이는 글')).length)) === 1);

  // ── 3. 타래에서 빠르게 연달아 보내도 순서대로, 서로 이어짐 ──
  await A.goto(threadUrl(root.id));
  await A.waitForSelector('#thread-tail textarea');
  await A.fill('#thread-tail textarea', '연달아 하나');
  await A.click('#thread-tail [type=submit]');
  await A.fill('#thread-tail textarea', '연달아 둘');
  await A.click('#thread-tail [type=submit]');
  const pend = await A.$$eval('#thread-list .post.is-pending', els => els.map(e => e.textContent.includes('하나') ? 1 : 2));
  check('둘 다 바로 보이고 순서대로', JSON.stringify(pend) === '[1,2]', pend);
  await A.waitForFunction(() => !document.querySelector('#thread-list .is-pending'), null, { timeout: 12000 });
  const posts = v(await run('apiThread', [tA, root.id])).posts;
  const one = posts.find(p => p.content === '연달아 하나'), two = posts.find(p => p.content === '연달아 둘');
  check('두 번째는 첫 번째에 이어 달림(진짜 번호로)', one && two && two.replyToId === one.id && one.replyToId === r3.id, [one && one.replyToId, two && two.replyToId, r3.id]);
  check('선도 이어짐', await A.$eval(`#thread-list .post[data-id="${two.id}"]`, e => e.classList.contains('ln-top')));

  // ── 4. 실패하면 빼고 쓴 글을 되돌림 ──
  await knob('__slow?fn=apiCreatePost&ms=600');
  await knob('__fail?fn=apiCreatePost&n=1');
  await A.fill('#thread-tail textarea', '실패할 글');
  await A.click('#thread-tail [type=submit]');
  await A.waitForSelector('#thread-list .post.is-pending');
  await A.waitForSelector('#thread-list .post.is-pending', { state: 'detached', timeout: 8000 });
  await A.waitForFunction(() => document.querySelector('#toast').textContent.includes('글이 올라가지 않았습니다'));
  const back = await A.inputValue('#thread-tail textarea');
  const stillPending = await A.$$eval('.is-pending', e => e.length);
  check('실패: 글이 빠지고 입력칸에 되돌아옴', back === '실패할 글' && stillPending === 0, [back, stillPending, await A.textContent('#toast')]);
  await A.fill('#thread-tail textarea', '');
  // 답글 창에서 실패하면 임시 저장 → 다시 열면 채워짐
  await A.goto(BASE);
  // 홈은 4개 이상 이어진 타래의 가운데를 접으므로(첫 글 · 접힌 줄 · 마지막 두 글) 펼친 뒤에 r1을 누릅니다
  await A.waitForSelector('#feed > .feed-fold');
  check('홈: 4개 넘게 이어진 타래는 가운데가 접힘(r1이 숨음)', !(await A.isVisible(`#feed .post[data-id="${r1.id}"]`)) && await A.isVisible(`#feed .post[data-id="${root.id}"]`));
  while (await A.$('#feed > .feed-fold')) await A.click('#feed > .feed-fold');
  await A.waitForSelector(`#feed .post[data-id="${r1.id}"]`);
  await knob('__fail?fn=apiCreatePost&n=1');
  await A.click(`#feed .post[data-id="${r1.id}"] [data-act="reply"]`);
  await A.waitForSelector('#modal textarea');
  await A.fill('#modal textarea', '답글 창에서 실패');
  await A.click('#modal [type=submit]');
  await A.waitForSelector('#modal', { state: 'hidden' });
  await A.waitForFunction(() => document.querySelector('#toast').textContent.includes('글이 올라가지 않았습니다'), null, { timeout: 8000 });
  await A.click(`#feed .post[data-id="${r1.id}"] [data-act="reply"]`);
  await A.waitForSelector('#modal textarea');
  check('답글 창을 다시 열면 쓴 글이 그대로', (await A.inputValue('#modal textarea')) === '답글 창에서 실패');
  await A.click('#modal [data-act="close"]');
  await knob('__slow?fn=apiCreatePost&ms=0');

  // ── 5. 타래가 바로 열림(받아 둔 글부터), 나머지는 뒤에 채움 ──
  const old = v(await run('apiCreatePost', [tB, '아주 오래된 첫 글', 0, 0, '']));
  for (let i = 0; i < 45; i++) await run('apiCreatePost', [tB, '다른 글 ' + i, 0, 0, '']);
  const late = v(await run('apiCreatePost', [tB, '오래된 글에 단 새 답글', old.id, 0, '']));
  await A.goto(BASE);
  await A.waitForSelector(`#feed .post[data-id="${late.id}"]`);
  check('(준비) 오래된 첫 글은 타임라인 첫 쪽에 없음', !(await A.$(`#feed .post[data-id="${old.id}"]`)));
  await knob('__slow?fn=apiThread&ms=2500');
  const t1 = Date.now();
  await A.click(`#feed .post[data-id="${late.id}"] .post-text`);
  await A.waitForSelector(`#thread-list .post[data-id="${late.id}"]`);
  const openMs = Date.now() - t1;
  check('누르자마자 타래가 열림(받아 둔 글)', openMs < 600 && await A.isVisible('#thread-loading'), openMs);
  check('입력칸도 바로 쓸 수 있음', await A.isVisible('#thread-tail textarea'));
  await A.fill('#thread-tail textarea', '불러오는 동안 쓰는 중');
  await A.waitForSelector(`#thread-list .post[data-id="${old.id}"]`, { timeout: 8000 });
  const filled = await A.$$eval('#thread-list .post', els => els.map(e => +e.dataset.id));
  const loadingState = await A.$$eval('#thread-loading', els => els.map(e => e.hidden));
  check('서버에서 받은 첫 글이 위에 채워짐', await A.isHidden('#thread-loading') && filled.join() === [old.id, late.id].join(), [filled, old.id, late.id, loadingState, await A.evaluate(() => location.hash)]);
  check('쓰던 글은 그대로', (await A.inputValue('#thread-tail textarea')) === '불러오는 동안 쓰는 중');
  await knob('__slow?fn=apiThread&ms=0');
  await A.fill('#thread-tail textarea', '');
  // 받아 둔 글이 없는 링크는 원래처럼 불러온 뒤 열림
  await A.goto('about:blank');
  await A.goto(threadUrl(old.id));
  await A.waitForSelector(`#thread-list .post[data-id="${old.id}"]`);
  await settle(A);
  check('바로 링크로 열어도 정상', (await A.$$('#thread-list .post')).length === 2, await A.$$eval('#thread-list .post', els => els.map(e => e.dataset.id + (e.className.includes('pending') ? 'p' : ''))));

  check('페이지 오류 없음', errs.length === 0, errs);
  await browser.close();
  const ok = results.filter(Boolean).length;
  console.log(`\n${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error('TEST CRASH', e); process.exit(1); });
