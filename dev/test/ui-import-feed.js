// 가져온 마스토돈 글이 홈·프로필에 원래 쓴 날짜 자리로(GitHub판), '마스토돈에서 가져옴' 표시 없음, 타래 보관함
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-import-feed.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const L = 'https://rp.social/users/lothar', E = 'https://rp.social/users/elena', X = 'https://other.social/users/x';
const D = s => Date.parse(s);

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  const meA = (await api('apiBootstrap', tA, {})).me;
  await api('apiCreatePost', tA, '사이트에서 쓴 첫 글', 0, 0, '');
  await api('apiImportMastodon', tA, { actorUri: L }, [
    { uri: L + '/statuses/1', createdAt: D('2023-01-01T10:00:00Z'), content: '공개 혼잣말', replyUri: '', mentions: [], visibility: 'public' },
    { uri: L + '/statuses/2', createdAt: D('2023-01-02T10:00:00Z'), content: '조용한 공개 글', replyUri: '', mentions: [], visibility: 'unlisted' },
    { uri: L + '/statuses/3', createdAt: D('2023-01-04T10:00:00Z'), content: '팔로워 전용 글', replyUri: '', mentions: [], visibility: 'private' },
    { uri: L + '/statuses/4', createdAt: D('2023-01-05T10:00:00Z'), content: '다른 사람에게 보낸 DM', replyUri: '', mentions: [X], visibility: 'direct' },
    { uri: L + '/statuses/5', createdAt: D('2023-01-06T10:00:00Z'), content: '엘레나에게 보낸 DM', replyUri: E + '/statuses/9', mentions: [E], visibility: 'direct' },
  ]);
  await api('apiImportMastodon', tB, { actorUri: E }, [
    { uri: E + '/statuses/9', createdAt: D('2023-01-03T10:00:00Z'), content: '로타르에게 보낸 DM', replyUri: L + '/statuses/1', mentions: [L], visibility: 'direct' },
  ]);
  await api('apiImportFinish', tB);

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 1100, height: 900 } });
  await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const P = await ctx.newPage();
  P.on('pageerror', e => errors.push(String(e)));
  P.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
  await P.goto(BASE);
  await P.waitForSelector('#feed .post');
  await P.waitForTimeout(500);
  const texts = sel => P.$$eval(sel + ' > .post', els => els.map(el => (el.querySelector('.post-body, .body, .content') || el).textContent.replace(/\s+/g, ' ').trim()));
  const has = (arr, w) => arr.findIndex(t => t.indexOf(w) >= 0);

  // 1) 홈: 사이트 글 → 가져온 타래(가장 최근 글 순서, 타래 안은 오래된 글부터) → 날짜 순
  let t = await texts('#feed');
  const want = ['사이트에서 쓴 첫 글', '공개 혼잣말', '로타르에게 보낸 DM', '엘레나에게 보낸 DM', '팔로워 전용 글', '조용한 공개 글'];
  check('홈에 가져온 글이 원래 쓴 날짜 자리로(이어진 타래는 모아서)', t.length === 6 && want.every((w, i) => has(t, w) === i), t);
  check('다른 사람과 나눈 DM은 홈에 없음', has(t, '다른 사람에게 보낸 DM') < 0);
  const feedText = await P.textContent('#feed');
  check('‘마스토돈에서 가져옴’ 표시 없음', !/마스토돈에서 가져옴/.test(feedText));
  check('가져온 글에도 북마크 버튼', (await P.$$('#feed .post [data-act="bookmark"]')).length === 6);
  check('가져온 옛 멘션은 알림 숫자로 세지 않음', await P.$$eval('.nav[data-nav="notifs"] .badge', els => els.every(b => b.hidden)));

  // 2) 상대가 가져온 글이 동기화로 들어오면 날짜 자리에
  await api('apiImportMastodon', tB, { actorUri: E }, [
    { uri: E + '/statuses/10', createdAt: D('2023-01-03T12:00:00Z'), content: '엘레나의 공개 글', replyUri: '', mentions: [], visibility: 'public' },
  ]);
  await api('apiImportFinish', tB);
  await P.waitForFunction(() => /엘레나의 공개 글/.test(document.querySelector('#feed').textContent), null, { timeout: 15000 }).catch(() => {});
  t = await texts('#feed');
  check('상대가 새로 가져온 글도 홈의 날짜 자리에(새 글 알림 없이)', has(t, '엘레나의 공개 글') === 5 && has(t, '조용한 공개 글') === 6, t);
  check('새 글 알림 띠는 뜨지 않음', await P.$eval('.new-pill', el => el.hidden).catch(() => true));

  // 3) 프로필
  await P.evaluate(id => { location.hash = '#/user/' + id; }, meA.id);
  await P.waitForSelector('#plist .post');
  await P.waitForTimeout(400);
  t = await texts('#plist');
  check('프로필 글 탭에도 가져온 글(타래를 시작한 글, 날짜 순)', t.length === 4 && ['사이트에서 쓴 첫 글', '팔로워 전용 글', '조용한 공개 글', '공개 혼잣말'].every((w, i) => has(t, w) === i), t);
  await P.click('.p-tabs [data-tab="reply"]');
  await P.waitForSelector('#plist .post');
  await P.waitForTimeout(400);
  t = await texts('#plist');
  check('답글 탭에는 가져온 답글(다른 사람 DM 빼고)', t.length === 1 && has(t, '엘레나에게 보낸 DM') === 0, t);

  // 4) 타래 보관 → 보관함 → 보관 해제
  const tl = await api('apiTimeline', tA, 0);
  const rootId = tl.posts.find(p => p.content === '공개 혼잣말').id;
  await P.evaluate(id => { location.hash = '#/post/' + id; }, rootId);
  await P.waitForSelector('#thread-list .post');
  await P.waitForSelector('[data-act="thread-save"]');
  check('타래 위에 ‘타래 보관’', (await P.textContent('[data-act="thread-save"]')).trim() === '타래 보관');
  check('타래 화면에도 가져옴 표시 없음', !/마스토돈에서 가져옴/.test(await P.textContent('#thread-list')));
  await P.click('[data-act="thread-save"]');
  await P.waitForFunction(() => document.querySelector('[data-act="thread-save"]').getAttribute('aria-pressed') === 'true');
  check('누르면 ‘보관 해제’로 바뀜', (await P.textContent('[data-act="thread-save"]')).trim() === '보관 해제');
  check('서버에 보관됨', (await api('apiSavedThreads', tA, 0)).saved === 1);
  await P.evaluate(() => { location.hash = '#/archive'; });
  await P.waitForSelector('#alist .post');
  const arch = await P.textContent('#alist');
  check('보관함: 보관한 타래(글 수·기간)', /공개 혼잣말/.test(arch) && /글 3개, 2023\. 1\. 1\. – 1\. 6\./.test(arch), arch.replace(/\s+/g, ' ').slice(0, 200));
  check('보관함 요약', /보관한 타래 1개/.test(await P.textContent('#arch-sum')));
  check('보관함 목록에는 [타래 보기]가 없음(글을 누르면 열림)', !(await P.$('#alist [data-act="thread"].link-btn')));
  await P.click('#alist .post .post-text');
  await P.waitForSelector('#thread-list .post');
  check('보관함 글을 누르면 타래가 열림', (await P.$$('#thread-list .post')).length === 3);
  await P.evaluate(() => { location.hash = '#/archive'; });
  await P.waitForSelector('#alist [data-act="unsave-thread"]');
  await P.click('#alist [data-act="unsave-thread"]');
  await P.waitForFunction(() => /보관한 타래가 없습니다/.test(document.querySelector('#alist').textContent));
  check('목록에서 보관 해제', (await api('apiSavedThreads', tA, 0)).saved === 0);
  // 상대 화면(보관함은 사람마다)
  check('상대 보관함은 따로', (await api('apiSavedThreads', tB, 0)).saved === 0);

  // 5) 가져오기 화면: 가져온 글 수와 삭제
  await P.evaluate(() => { location.hash = '#/import'; });
  await P.waitForFunction(() => /지금까지 가져온 글/.test((document.querySelector('#imp-count') || {}).textContent || ''));
  const cnt = await P.textContent('#imp-count');
  check('가져오기 화면: 가져온 글 수(내 글)와 삭제 버튼', /가져온 글 7개\(내 글 5개\)/.test(cnt) && /내가 가져온 글 5개 삭제/.test(cnt), cnt);
  check('가져오기 안내: 홈과 프로필', /홈과 프로필에 원래 쓴 날짜 순서대로/.test(await P.textContent('.page .lead')));

  // 6) 원글을 가져오지 않은 답글: 열어 둔 홈에 넣지 않고, 원글이 들어오면 넣음
  await P.evaluate(() => { location.hash = '#/'; });
  await P.waitForSelector('#feed .post');
  await api('apiImportMastodon', tB, { actorUri: E }, [
    { uri: E + '/statuses/20', createdAt: D('2023-02-01T10:00:00Z'), content: '원글 없는 멘션', replyUri: L + '/statuses/19', mentions: [L], visibility: 'public' },
    { uri: E + '/statuses/21', createdAt: D('2023-02-02T10:00:00Z'), content: '그 멘션에 이어 쓴 글', replyUri: E + '/statuses/20', mentions: [], visibility: 'public' },
    { uri: E + '/statuses/22', createdAt: D('2023-02-03T10:00:00Z'), content: '엘레나의 나중 글', replyUri: '', mentions: [], visibility: 'public' },
  ]);
  await api('apiImportFinish', tB);
  await P.waitForFunction(() => /엘레나의 나중 글/.test(document.querySelector('#feed').textContent), null, { timeout: 15000 }).catch(() => {});
  t = await texts('#feed');
  check('동기화로 들어온 원글 없는 답글과 이어 쓴 글은 홈에 넣지 않음', has(t, '엘레나의 나중 글') >= 0 && has(t, '그 멘션에 이어 쓴 글') < 0 && has(t, '원글 없는 멘션') < 0, t);
  await P.reload();
  await P.waitForSelector('#feed .post');
  await P.waitForTimeout(800);
  t = await texts('#feed');
  check('새로 열어도 홈에 없음', has(t, '엘레나의 나중 글') >= 0 && has(t, '그 멘션에 이어 쓴 글') < 0 && has(t, '원글 없는 멘션') < 0 && !/미확인 게시물/.test(await P.textContent('#feed')), t);
  await api('apiImportMastodon', tA, { actorUri: L }, [
    { uri: L + '/statuses/19', createdAt: D('2023-01-31T10:00:00Z'), content: '나중에 가져온 원글', replyUri: '', mentions: [], visibility: 'public' },
  ]);
  await api('apiImportFinish', tA);
  await P.waitForFunction(() => /원글 없는 멘션/.test(document.querySelector('#feed').textContent), null, { timeout: 15000 }).catch(() => {});
  t = await texts('#feed');
  check('원글을 가져오면 이어 쓴 글까지 홈에 나타남', has(t, '그 멘션에 이어 쓴 글') === has(t, '원글 없는 멘션') + 1 && has(t, '원글 없는 멘션') >= 0 && has(t, '원글 없는 멘션') === has(t, '나중에 가져온 원글') + 1, t);

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
