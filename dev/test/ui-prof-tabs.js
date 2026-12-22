// 프로필 탭: 글 / 답글 / 이미지 / 링크 (서버 + 화면)
// R2 사진 저장을 켜서 띄운 서버(R2=1 ./reset.sh)에 대고 돌립니다: node ui-prof-tabs.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = process.env.SHOTS || '/tmp/shots-prof-tabs';
require('fs').mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const raw = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json());
const api = (fn, ...args) => raw(fn, ...args).then(j => { if (!j.ok) throw new Error(fn + ': ' + j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const PNG = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), nodeCrypto.randomBytes(200)]);
const upload = (token) => fetch(BASE + 'media/upload', { method: 'POST', headers: { 'X-Token': token, 'Content-Type': 'image/png' }, body: PNG() }).then(r => r.json()).then(j => { if (!j.ok) throw new Error('upload: ' + j.error); return j.value.u; });
const ids = r => r.posts.map(p => p.id);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function allPages(token, uid, au, kind) {
  let cursor = 0, out = [], calls = 0, r;
  do { r = await api('apiUserPosts', token, uid, cursor, au, kind); out = out.concat(ids(r)); cursor = r.cursor; calls++; } while (r.hasMore && calls < 20);
  return { ids: out, calls };
}

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  const uid = (await api('apiBootstrap', tA, {})).me.id;
  const uidB = (await api('apiBootstrap', tB, {})).me.id;

  // ── 글 만들기: 오래된 링크 글 하나, 평범한 글 150개, 최근 글 몇 개 ──
  const L1 = (await api('apiCreatePost', tA, '예전 자료 http://old.example/1', 0, 0, '')).id;
  for (let i = 0; i < 150; i++) await api('apiCreatePost', tA, '평범한 글 ' + i, 0, 0, '');
  const L2 = (await api('apiCreatePost', tA, '@elena 이거 봐 https://example.com/a', 0, 0, '')).id;
  const N1 = (await api('apiCreatePost', tA, 'www.example.com 처럼 주소 앞에 http가 없으면 링크가 아님', 0, 0, '')).id;
  const M1 = (await api('apiCreatePost', tA, '사진 한 장', 0, 0, '', [{ u: await upload(tA), w: 10, h: 10 }])).id;
  const M2 = (await api('apiCreatePost', tA, '사진과 링크 https://pic.example/x', 0, 0, '', [{ u: await upload(tA), w: 10, h: 10 }])).id;
  const P = (await api('apiCreatePost', tA, '나중에 고칠 글', 0, 0, '')).id;

  // ── 서버 ──
  const all = await api('apiUserPosts', tA, uid, 0, undefined, '');
  check('서버: 글 탭은 예전과 같음(한 쪽, 더 있음)', all.posts.length === 40 && all.hasMore && all.posts[0].id === P, { n: all.posts.length });
  const old = await api('apiUserPosts', tA, uid, 0);
  check('서버: kind 없이 부르면(예전 화면) 글 탭과 같음', same(ids(old), ids(all)));
  const media = await api('apiUserPosts', tA, uid, 0, undefined, 'media');
  check('서버: 이미지 탭은 첨부가 있는 글만', same(ids(media), [M2, M1]) && !media.hasMore, ids(media));
  const first = await api('apiUserPosts', tA, uid, 0, undefined, 'links');
  check('서버: 링크 탭 한 번에는 최근 글 일부만 보고 이어서 부를 곳을 알려 줌', same(ids(first), [M2, L2]) && first.hasMore && first.cursor > L1 && first.cursor < L2, { ids: ids(first), more: first.hasMore, cursor: first.cursor });
  const links = await allPages(tA, uid, undefined, 'links');
  check('서버: 이어서 부르면 오래된 링크 글까지(빠짐·겹침 없음)', same(links.ids, [M2, L2, L1]) && links.calls === 2, links);
  check('서버: http 없는 주소는 링크로 치지 않음', links.ids.indexOf(N1) < 0);
  check('서버: 상대 프로필의 링크 탭은 비어 있음', (await api('apiUserPosts', tA, uidB, 0, undefined, 'links')).posts.length === 0);
  // 구분과 함께
  await api('apiSaveAu', tA, { name: '현대 AU' });
  const auId = (await api('apiBootstrap', tA, {})).aus.find(a => a.name === '현대 AU').id;
  await api('apiSaveAuProfile', tA, auId, { name: '현대의 로타르', avatarUrl: '', color: '' });
  const LA = (await api('apiCreatePost', tA, '현대 쪽 링크 https://modern.example', 0, auId, '')).id;
  const la = await allPages(tA, uid, auId, 'links');
  check('서버: 구분을 고르면 그 구분의 링크 글만', same(la.ids, [LA]), la);
  const lb = await allPages(tA, uid, 0, 'links');
  check('서버: 기본 구분의 링크 글', same(lb.ids, [M2, L2, L1]), lb);

  // 글(타래를 시작한 글)과 답글: 상대 타래에 단 글, 내 글에 이어 쓴 글
  const T = (await api('apiCreatePost', tB, '엘레나가 연 타래', 0, 0, '')).id;
  const R1 = (await api('apiCreatePost', tA, '상대 타래에 답글', T, 0, '')).id;
  const R2 = (await api('apiCreatePost', tA, '내 답글에 이어 쓰기', R1, 0, '')).id;
  const RA = (await api('apiCreatePost', tA, '현대 쪽 답글', LA, 0, '')).id;
  const fst = await api('apiUserPosts', tA, uid, 0, undefined, 'first');
  check('서버: first는 타래를 시작한 글만(멘션이 있어도 첫 글이면 들어감)', fst.posts.length === 40 && fst.posts.every(p => !p.replyToId) && ids(fst).indexOf(L2) >= 0, ids(fst));
  check('서버: 글 탭(first) 첫 쪽에 고정한 글 목록도', Array.isArray(fst.pinned));
  const rep = await api('apiUserPosts', tA, uid, 0, undefined, 'reply');
  check('서버: reply는 답글만', same(ids(rep), [RA, R2, R1]) && !rep.hasMore && rep.pinned === undefined, ids(rep));
  check('서버: 구분을 고르면 그 구분의 답글만', same(ids(await api('apiUserPosts', tA, uid, 0, auId, 'reply')), [RA]));
  const whole = await allPages(tA, uid, undefined, ''), firsts = await allPages(tA, uid, undefined, 'first');
  check('서버: 글과 답글을 합치면 전체(빠짐·겹침 없음)', same(firsts.ids.concat([RA, R2, R1]).sort((x, y) => x - y), whole.ids.slice().sort((x, y) => x - y)));

  // ── 화면 ──
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 1100, height: 900 } });
  await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const W = await ctx.newPage();
  W.on('pageerror', e => errors.push(String(e)));
  W.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
  await W.goto(BASE + '#/user/' + uid);
  await W.waitForSelector('#plist .post');
  const tabs = await W.$$eval('.p-tabs [data-act="profile-tab"]', els => els.map(el => [el.textContent, el.getAttribute('aria-selected')]));
  check('화면: 글·답글·이미지·링크 탭, 처음엔 글', same(tabs, [['글', 'true'], ['답글', 'false'], ['이미지', 'false'], ['링크', 'false']]), tabs);
  const listIds = () => W.$$eval('#plist > .post', els => els.map(el => +el.dataset.id));

  check('화면: 글 탭에는 답글이 없음', !(await listIds()).some(i => [R1, R2, RA].indexOf(i) >= 0));
  await W.click('.p-tabs [data-tab="reply"]');
  await W.waitForFunction(() => document.querySelectorAll('#plist > .post').length === 3 && !document.querySelector('#plist .loading'), null, { timeout: 10000 });
  check('화면: 답글 탭은 답글만', same(await listIds(), [RA, R2, R1]), await listIds());
  await W.screenshot({ path: SHOTS + '/reply-desktop.png' });
  // 실시간: 새 답글만 들어옴
  const F9 = (await api('apiCreatePost', tA, '새 타래', 0, 0, '')).id;
  const R9 = (await api('apiCreatePost', tA, '새 답글', T, 0, '')).id;
  await W.waitForFunction(id => !!document.querySelector(`#plist > .post[data-id="${id}"]`), R9, { timeout: 10000 });
  await W.waitForTimeout(800);
  check('화면: 답글 탭에는 새 답글만 바로 들어옴', same(await listIds(), [R9, RA, R2, R1]), await listIds());
  await W.click('.p-tabs [data-tab=""]');
  await W.waitForFunction(id => !!document.querySelector(`#plist > .post[data-id="${id}"]`), F9, { timeout: 10000 });
  check('화면: 새 타래는 글 탭에', (await listIds()).indexOf(R9) < 0);

  await W.click('.p-tabs [data-tab="links"]');
  await W.waitForFunction(n => document.querySelectorAll('#plist > .post').length === n && !document.querySelector('#plist .loading'), 4, { timeout: 15000 });
  check('화면: 링크 탭은 오래된 것까지 알아서 이어 받음', same(await listIds(), [LA, M2, L2, L1]), await listIds());
  check('화면: 다 받았으면 더 보기 단추 없음', !(await W.$('#pmore button')));
  check('화면: 링크 탭이 선택됨', (await W.getAttribute('.p-tabs [data-tab="links"]', 'aria-selected')) === 'true');
  await W.screenshot({ path: SHOTS + '/links-desktop.png' });

  // 실시간: 새 링크 글은 들어오고, 평범한 글은 안 들어옴, 고쳐서 링크가 생기면 들어옴
  const L9 = (await api('apiCreatePost', tA, '새 링크 https://new.example', 0, 0, '')).id;
  await api('apiCreatePost', tA, '링크 없는 새 글', 0, 0, '');
  await W.waitForFunction(id => !!document.querySelector(`#plist > .post[data-id="${id}"]`), L9, { timeout: 10000 });
  await W.waitForTimeout(800);
  check('화면: 새 링크 글만 바로 들어옴', same(await listIds(), [L9, LA, M2, L2, L1]), await listIds());
  await api('apiEditPost', tA, P, '고쳐서 링크 추가 https://edit.example', '');
  await W.waitForFunction(id => !!document.querySelector(`#plist > .post[data-id="${id}"]`), P, { timeout: 10000 });
  check('화면: 고쳐서 링크가 생긴 글도 들어옴', (await listIds()).indexOf(P) >= 0);
  await api('apiEditPost', tA, P, '다시 링크 없앰', '');
  await W.waitForFunction(id => !document.querySelector(`#plist > .post[data-id="${id}"]`), P, { timeout: 10000 });
  check('화면: 링크를 지우면 빠짐', true);

  await W.click('.p-tabs [data-tab="media"]');
  await W.waitForFunction(() => document.querySelectorAll('#plist > .post').length === 2 && !document.querySelector('#plist .loading'), null, { timeout: 10000 });
  check('화면: 이미지 탭은 첨부가 있는 글만', same(await listIds(), [M2, M1]), await listIds());
  check('화면: 이미지가 글 안에 보임', (await W.$$('#plist > .post .post-media img, #plist > .post .media img, #plist > .post img[src*="/media/"]')).length >= 2);

  await W.click('.p-tabs [data-tab=""]');
  await W.waitForFunction(() => document.querySelectorAll('#plist > .post').length >= 40, null, { timeout: 10000 });
  check('화면: 글 탭으로 돌아오면 타래를 시작한 글', (await listIds()).length >= 40);

  // 구분 칩과 함께
  await W.click('.p-tabs [data-tab="links"]');
  await W.waitForFunction(() => document.querySelectorAll('#plist > .post').length >= 4, null, { timeout: 15000 });
  await W.click(`.p-worlds [data-au="${auId}"]`);
  await W.waitForFunction(id => { const l = document.querySelectorAll('#plist > .post'); return l.length === 1 && +l[0].dataset.id === id; }, LA, { timeout: 10000 });
  check('화면: 구분을 바꿔도 링크 탭 그대로', (await W.getAttribute('.p-tabs [data-tab="links"]', 'aria-selected')) === 'true');

  // 상대 프로필: 빈 안내
  await W.goto(BASE + '#/user/' + uidB);
  await W.reload();
  await W.waitForSelector('.p-tabs');
  await W.click('.p-tabs [data-tab="links"]');
  await W.waitForFunction(() => /링크가 있는 글이 없습니다/.test(document.querySelector('#plist').textContent), null, { timeout: 10000 });
  check('화면: 링크 글이 없으면 안내', true);

  // 휴대폰: 탭과 톱니바퀴
  const m = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await m.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const M = await m.newPage();
  M.on('pageerror', e => errors.push(String(e)));
  await M.goto(BASE + '#/user/' + uid);
  await M.waitForSelector('#plist .post');
  await M.click('.p-tabs [data-tab="reply"]');
  await M.waitForFunction(() => document.querySelectorAll('#plist > .post').length === 4, null, { timeout: 10000 });
  await M.screenshot({ path: SHOTS + '/reply-mobile.png' });
  await M.click('.p-tabs [data-tab="media"]');
  await M.waitForFunction(() => document.querySelectorAll('#plist > .post').length === 2, null, { timeout: 10000 });
  check('휴대폰: 탭이 화면 안에', !(await M.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)));
  await M.$eval('.p-tabs', el => el.scrollIntoView({ block: 'start' }));
  await M.screenshot({ path: SHOTS + '/media-mobile.png' });
  const gear = await M.$eval('.tabbar [data-nav="more"] use', el => el.getAttribute('href'));
  check('더보기 아이콘은 톱니바퀴', gear === '#i-gear' && await M.evaluate(() => /A9\.4 9\.4/.test(document.querySelector('#i-gear path').getAttribute('d'))), gear);
  await M.$eval('.tabbar', el => el.scrollIntoView());
  await M.screenshot({ path: SHOTS + '/tabbar-mobile.png', clip: { x: 0, y: 844 - 90, width: 390, height: 90 } });

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error('CRASH', e); process.exit(1); });
