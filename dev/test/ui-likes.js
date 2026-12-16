// 브라우저로: 마음(♥) 버튼·실시간, 알림창 [알림]·[답하지 않은 멘션] 탭(×·모두 비우기), 마스토돈 likes.json 가져오기(GitHub판)
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-likes.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const { execFileSync } = require('child_process');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = '/home/claude/rp-cf/test/shots';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const L = 'https://rp.social/users/lothar', E = 'https://rp.social/users/elena';
const D = s => Date.parse(s);

// 로타르의 마스토돈 아카이브(zip): 글 하나 + 엘레나 글 두 개에 누른 좋아요
function makeArchive(file) {
  const note = (n, when, text) => ({ type: 'Create', actor: L, published: when, to: ['https://www.w3.org/ns/activitystreams#Public'], cc: [], object: { id: `${L}/statuses/${n}`, type: 'Note', published: when, content: `<p>${text}</p>`, to: ['https://www.w3.org/ns/activitystreams#Public'], cc: [], inReplyTo: null, tag: [], attachment: [] } });
  const files = {
    'outbox.json': { '@context': 'https://www.w3.org/ns/activitystreams', type: 'OrderedCollection', orderedItems: [note(1, '2023-01-01T10:00:00Z', '로타르의 옛 글')] },
    'actor.json': { id: L, type: 'Person', preferredUsername: 'lothar', name: '로타르' },
    'likes.json': { '@context': 'https://www.w3.org/ns/activitystreams', id: 'likes.json', type: 'OrderedCollection', orderedItems: [`${E}/statuses/10`, `${E}/statuses/11`] },
  };
  fs.mkdirSync('/tmp/likes-ui', { recursive: true });
  Object.entries(files).forEach(([n, v]) => fs.writeFileSync('/tmp/likes-ui/' + n, JSON.stringify(v)));
  execFileSync('python3', ['-c', 'import zipfile,sys\nz=zipfile.ZipFile(sys.argv[1],"w")\nfor n in sys.argv[2:]: z.write("/tmp/likes-ui/"+n, n)\nz.close()', file, ...Object.keys(files)]);
}

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#c25656' });
  const meA = (await api('apiBootstrap', tA, {})).me;
  const mine = await api('apiCreatePost', tA, '로타르가 쓴 글', 0, 0, '');
  const m1 = await api('apiCreatePost', tB, '@lothar 첫 멘션', 0, 0, '');
  const m2 = await api('apiCreatePost', tB, '@lothar 두 번째 멘션', 0, 0, '');
  const m3 = await api('apiCreatePost', tB, '@lothar 세 번째 멘션', 0, 0, '');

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
  const likeSel = id => `#feed .post[data-id="${id}"] [data-act="like"]`;

  // 1) 마음 버튼
  check('글마다 마음 버튼', (await A.P.$$('#feed .post [data-act="like"]')).length === 4);
  await A.P.click(likeSel(m1.id));
  await A.P.waitForFunction(s => document.querySelector(s).getAttribute('aria-pressed') === 'true', likeSel(m1.id));
  await A.P.waitForTimeout(400);
  const btn = await A.P.$eval(likeSel(m1.id), el => ({ n: el.textContent.trim(), label: el.getAttribute('aria-label'), color: getComputedStyle(el).color, fill: getComputedStyle(el.querySelector('use') ? el.querySelector('svg') : el).fill }));
  check('누르면 눌린 상태와 수 1', btn.n === '1' && /마음 취소/.test(btn.label), btn);
  check('눌린 하트는 색이 바뀜', btn.color === 'rgb(224, 36, 94)', btn.color);
  check('서버에도 마음', ((await api('apiTimeline', tB, 0)).posts.find(p => p.id === m1.id).likes || [])[0] === meA.id);
  // 상대 화면에 실시간으로
  await B.P.waitForFunction(s => { const el = document.querySelector(s); return el && el.textContent.trim() === '1'; }, likeSel(m1.id), { timeout: 15000 }).catch(() => {});
  const bView = await B.P.$eval(likeSel(m1.id), el => ({ n: el.textContent.trim(), pressed: el.getAttribute('aria-pressed'), title: el.title }));
  check('상대 화면에도 실시간으로 수 1(상대 쪽은 눌리지 않은 상태)', bView.n === '1' && bView.pressed === 'false', bView);
  check('마우스를 올리면 누가 찍었는지', /로타르|lothar/.test(bView.title) && /마음을 찍었습니다/.test(bView.title), bView.title);
  // 엘레나도 로타르 글에 마음
  await B.P.click(likeSel(mine.id));
  await A.P.waitForFunction(s => { const el = document.querySelector(s); return el && el.textContent.trim() === '1'; }, likeSel(mine.id), { timeout: 15000 }).catch(() => {});
  check('내 글에 받은 마음도 실시간으로', (await A.P.$eval(likeSel(mine.id), el => el.textContent.trim())) === '1');
  // 취소
  await A.P.click(likeSel(m1.id));
  await A.P.waitForFunction(s => document.querySelector(s).getAttribute('aria-pressed') === 'false', likeSel(m1.id));
  check('다시 누르면 취소(수 없음)', (await A.P.$eval(likeSel(m1.id), el => el.textContent.trim())) === '');
  await A.P.screenshot({ path: SHOTS + '/likes-1-feed.png' });

  // 2) 알림창 탭
  await A.P.click('.rail .nav[data-nav="notifs"]');
  await A.P.waitForSelector('.notif-tabs [data-tab="todo"]');
  await A.P.waitForFunction(() => document.querySelector('#todo-n').textContent === '3', null, { timeout: 10000 }).catch(() => {});
  check('알림창에 [알림]·[답하지 않은 멘션 3] 탭', (await A.P.textContent('#todo-n')) === '3' && (await A.P.getAttribute('.notif-tabs [data-tab="all"]', 'aria-selected')) === 'true');
  await A.P.waitForSelector('#nlist .post');
  check('[알림]: 받은 멘션 셋(최근 것부터)', JSON.stringify(await A.P.$$eval('#nlist > .post', els => els.map(e => Number(e.dataset.id)))) === JSON.stringify([m3.id, m2.id, m1.id]));
  await A.P.click('.notif-tabs [data-tab="todo"]');
  await A.P.waitForSelector('#qlist .post');
  check('[답하지 않은 멘션] 탭으로 바뀜', (await A.P.getAttribute('.notif-tabs [data-tab="todo"]', 'aria-selected')) === 'true');
  check('대기열 글마다 × 버튼', (await A.P.$$('#qlist .post [data-act="todo-done"]')).length === 3);
  await A.P.screenshot({ path: SHOTS + '/likes-2-queue.png' });
  // ×
  await A.P.click(`#qlist .post[data-id="${m2.id}"] [data-act="todo-done"]`);
  await A.P.waitForFunction(id => !document.querySelector(`#qlist .post[data-id="${id}"]`), m2.id);
  check('×: 대기열에서 빠지고 수 2', (await A.P.textContent('#todo-n')) === '2');
  check('×: 서버 대기열에도', (await api('apiUnanswered', tA, 0)).total === 2);
  // 마음을 찍으면 빠짐
  await A.P.click(`#qlist .post[data-id="${m3.id}"] [data-act="like"]`);
  await A.P.waitForFunction(id => !document.querySelector(`#qlist .post[data-id="${id}"]`), m3.id, { timeout: 5000 }).catch(() => {});
  check('대기열에서 마음을 찍으면 바로 빠짐', !(await A.P.$(`#qlist .post[data-id="${m3.id}"]`)) && (await A.P.textContent('#todo-n')) === '1');
  // 탭은 다음에 열 때도 그대로
  await A.P.reload();
  await A.P.waitForSelector('#qlist');
  check('고른 탭은 다시 열어도 그대로', (await A.P.getAttribute('.notif-tabs [data-tab="todo"]', 'aria-selected')) === 'true');
  // 실시간: 새 멘션이 대기열에, 내가 그 타래에 답하면 빠짐
  const m4 = await api('apiCreatePost', tB, '@lothar 새로 온 멘션', 0, 0, '');
  await A.P.waitForSelector(`#qlist .post[data-id="${m4.id}"]`, { timeout: 15000 }).catch(() => {});
  check('새로 온 멘션이 대기열 맨 위에', (await A.P.$$eval('#qlist > .post', els => els.map(e => Number(e.dataset.id))))[0] === m4.id && (await A.P.textContent('#todo-n')) === '2');
  await api('apiCreatePost', tA, '@elena 답장', m4.id, 0, '');
  await A.P.waitForFunction(id => !document.querySelector(`#qlist .post[data-id="${id}"]`), m4.id, { timeout: 15000 }).catch(() => {});
  check('같은 타래에 답글을 쓰면 대기열에서 빠짐', !(await A.P.$(`#qlist .post[data-id="${m4.id}"]`)));
  // 모두 비우기
  await A.P.click('[data-act="todo-clear"]');
  await A.P.waitForSelector('[data-c="1"]');
  await A.P.click('[data-c="1"]');
  await A.P.waitForFunction(() => !document.querySelector('#qlist .post'), null, { timeout: 5000 }).catch(() => {});
  check('모두 비우기: 대기열이 비고 수 표시 없어짐', !(await A.P.$('#qlist .post')) && (await A.P.textContent('#todo-n')) === '' && (await api('apiUnanswered', tA, 0)).total === 0);
  check('빈 대기열 안내', /답하지 않은 멘션이 없습니다/.test(await A.P.textContent('#qlist')));
  await A.P.click('.notif-tabs [data-tab="all"]');
  await A.P.waitForSelector('#nlist .post');
  check('[알림]에는 그대로 남음', (await A.P.$$('#nlist > .post')).length >= 3);

  // 3) 마스토돈 좋아요 가져오기: 엘레나가 먼저 가져온 글에 로타르의 좋아요가 마음으로
  await api('apiImportMastodon', tB, { actorUri: E }, [
    { uri: E + '/statuses/10', createdAt: D('2023-01-02T10:00:00Z'), content: '@lothar 옛 멘션 하나', replyUri: '', mentions: [L], visibility: 'public' },
    { uri: E + '/statuses/11', createdAt: D('2023-01-03T10:00:00Z'), content: '@lothar 옛 멘션 둘', replyUri: '', mentions: [L], visibility: 'public' },
    { uri: E + '/statuses/12', createdAt: D('2023-01-04T10:00:00Z'), content: '@lothar 옛 멘션 셋', replyUri: '', mentions: [L], visibility: 'public' },
  ]);
  await api('apiImportFinish', tB);
  const zip = '/tmp/likes-ui/lothar.zip';
  makeArchive(zip);
  A.P.on('dialog', d => d.dismiss());
  await A.P.click('[data-nav="backup"]');
  await A.P.click('[data-act="open-import"]');
  await A.P.setInputFiles('#imp-file', zip);
  await A.P.waitForSelector('#imp-form', { timeout: 15000 });
  const facts = await A.P.textContent('#imp-options .imp-facts');
  check('가져오기 설정에 좋아요 수 안내', /좋아요 2개/.test(facts), facts);
  await A.P.click('#imp-go');
  await A.P.waitForFunction(() => /보관함에는 이제|날짜 자리로 들어갔습니다|가져오지 못|그 전까지/.test(document.querySelector('#imp-result').textContent), null, { timeout: 60000 }).catch(() => {});
  const nt = await api('apiNotifications', tA, 0);
  const old = w => nt.posts.find(p => p.content === w) || {};
  check('좋아요 누른 옛 멘션 둘 → 마음', (old('@lothar 옛 멘션 하나').likes || [])[0] === meA.id && (old('@lothar 옛 멘션 둘').likes || [])[0] === meA.id, nt.posts.map(p => [p.content, p.likes]));
  check('누르지 않은 옛 멘션 → 마음 없음', !old('@lothar 옛 멘션 셋').likes);
  // 알림창: 가져온 멘션이 날짜 자리에, 대기열엔 좋아요 안 누른 것만
  await A.P.click('.rail .nav[data-nav="notifs"]');
  await A.P.waitForSelector('.notif-tabs [data-tab="all"]');
  if ((await A.P.getAttribute('.notif-tabs [data-tab="all"]', 'aria-selected')) !== 'true') await A.P.click('.notif-tabs [data-tab="all"]');
  await A.P.waitForSelector('#nlist .post');
  await A.P.waitForTimeout(300);
  const ntext = await A.P.$$eval('#nlist > .post', els => els.map(e => e.textContent.replace(/\s+/g, ' ')));
  const at = w => ntext.findIndex(t => t.indexOf(w) >= 0);
  check('[알림]에 가져온 옛 멘션도(날짜 순으로 아래)', at('옛 멘션 셋') > at('첫 멘션') && at('옛 멘션 둘') > at('옛 멘션 셋') && at('옛 멘션 하나') > at('옛 멘션 둘'), ntext);
  check('가져온 옛 멘션 때문에 알림 숫자가 생기지 않음', await A.P.$$eval('.nav[data-nav="notifs"] .badge', els => els.every(x => x.hidden)));
  await A.P.click('.notif-tabs [data-tab="todo"]');
  await A.P.waitForSelector('#qlist .post');
  const qtext = await A.P.$$eval('#qlist > .post', els => els.map(e => e.textContent.replace(/\s+/g, ' ')));
  check('대기열: 좋아요를 누르지 않은 옛 멘션만', qtext.length === 1 && /옛 멘션 셋/.test(qtext[0]), qtext);
  await A.P.screenshot({ path: SHOTS + '/likes-3-imported.png' });

  // 4) 휴대폰 화면: 탭이 한 줄에
  const M = await open(tA, { width: 390, height: 844 });
  await M.P.evaluate(() => { location.hash = '#/notifs'; });
  await M.P.waitForSelector('.notif-tabs');
  const tabs = await M.P.$$eval('.notif-tabs [role="tab"]', els => els.map(e => { const r = e.getBoundingClientRect(); return { top: Math.round(r.top), right: Math.round(r.right) }; }));
  check('휴대폰: 두 탭이 한 줄, 화면 안', tabs.length === 2 && tabs[0].top === tabs[1].top && tabs[1].right <= 390, tabs);
  await M.P.screenshot({ path: SHOTS + '/likes-4-mobile.png' });

  check('스크립트 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
