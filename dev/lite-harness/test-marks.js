// 리치 lite: 봇 답글 알림, 알림 삭제, 북마크
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const SRC = path.join(__dirname, '..', 'src');
const results = [];
const check = (name, cond, extra) => {
  results.push(!!cond);
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 400) : ''));
};
const INV = 'lychee-test-invite-2026';
const code = fs.readFileSync(path.join(SRC, 'Code.gs'), 'utf8').replace("INVITE_CODE: 'change-me'", 'INVITE_CODE: ' + JSON.stringify(INV));
const ctx = vm.createContext({ console, TextEncoder, crypto: globalThis.crypto, Buffer, setTimeout, BigInt });
vm.runInContext(fs.readFileSync(path.join(__dirname, 'mock-gas.js'), 'utf8'), ctx);
vm.runInContext(code, ctx);
require('./exec-reset')(ctx);
const M = ctx.__MOCK;
M.activeEmail = M.owner; ctx.setup(); M.activeEmail = '';
const err = f => { try { f(); return ''; } catch (e) { return String(e.message || e); } };
const ids = r => r.posts.map(p => p.id);
const tick = () => { const t = Date.now(); while (Date.now() === t) { /* 다음 밀리초까지 */ } };

const A = ctx.apiSignup({ handle: 'lothar', password: 'pass-lothar', invite: INV }).token;
const B = ctx.apiSignup({ handle: 'elena', password: 'pass-elena', invite: INV }).token;
const meA = ctx.apiBootstrap(A, {}).me.id, meB = ctx.apiBootstrap(B, {}).me.id;
check('첫 화면·알림만 열어서는 Marks 탭이 생기지 않음', ctx.apiNotifications(A, 0) && !ctx.ss_().getSheetByName('Marks'));

// ── 1. 봇 답글도 알림 ──
const root = ctx.apiCreatePost(A, '성문 앞에서', 0, 0, '');
const call1 = ctx.apiCreatePost(B, '@bot [1d20] 판정합니다', root.id, 0, '');
const bot1 = call1.bot;
check('봇 답글의 알림 대상: 부른 사람과 그 글에서 멘션된 사람', bot1 && bot1.mentions.includes(meB) && bot1.mentions.includes(meA) && !bot1.mentions.includes(-1), bot1 && bot1.mentions);
let nA = ctx.apiNotifications(A, 0), nB = ctx.apiNotifications(B, 0);
check('원글 쓴 사람 알림창: 상대 글과 봇 답글', ids(nA).includes(call1.id) && ids(nA).includes(bot1.id), ids(nA));
check('봇을 부른 사람 알림창: 봇 답글', ids(nB).includes(bot1.id) && !ids(nB).includes(call1.id), ids(nB));
const solo = ctx.apiCreatePost(A, '@bot [선택](왼쪽, 오른쪽)', 0, 0, '');
nA = ctx.apiNotifications(A, 0); nB = ctx.apiNotifications(B, 0);
check('혼자 부른 봇 답글은 부른 사람에게만', ids(nA).includes(solo.bot.id) && !ids(nB).includes(solo.bot.id), { a: ids(nA), b: ids(nB) });
const inThread = ctx.apiThread(B, root.id).posts.find(p => p.id === bot1.id);
check('저장된 봇 답글에도 알림 대상이 남음', inThread && inThread.mentions.includes(meB) && inThread.mentions.includes(meA), inThread && inThread.mentions);

// ── 2. 알림 삭제 ──
ctx.apiHideNotification(A, bot1.id);
nA = ctx.apiNotifications(A, 0);
check('알림 하나 삭제: 그 알림만 빠짐', !ids(nA).includes(bot1.id) && ids(nA).includes(call1.id), ids(nA));
check('알림을 삭제해도 글은 타래에 그대로', ctx.apiThread(A, root.id).posts.some(p => p.id === bot1.id));
ctx.apiHideNotification(A, bot1.id);
check('같은 알림을 두 번 삭제해도 표시는 하나', ctx.ss_().getSheetByName('Marks').getLastRow() === 2);
ctx.apiEditPost(B, call1.id, '@bot [1d20] 판정합니다(고침)', '');
nA = ctx.apiNotifications(A, 0);
check('상대가 글을 고쳐도 삭제한 알림은 돌아오지 않음', !ids(nA).includes(bot1.id) && ids(nA).includes(call1.id), ids(nA));
ctx.apiClearNotifications(A);
nA = ctx.apiNotifications(A, 0);
check('알림 모두 삭제', nA.posts.length === 0, ids(nA));
check('모두 삭제하면 하나씩 삭제한 표시는 정리됨', ctx.ss_().getSheetByName('Marks').getLastRow() === 1);
const after = ctx.apiCreatePost(B, '@lothar 새 멘션', 0, 0, '');
nA = ctx.apiNotifications(A, 0);
check('모두 삭제한 뒤 새로 온 알림은 보임', ids(nA).length === 1 && ids(nA)[0] === after.id, ids(nA));
check('다른 사람 알림창은 그대로', ids(ctx.apiNotifications(B, 0)).includes(bot1.id));

// ── 3. 북마크 ──
let boot = ctx.apiBootstrap(A, {});
check('처음에는 북마크 없음', Array.isArray(boot.bookmarks) && boot.bookmarks.length === 0, boot.bookmarks);
ctx.apiBookmark(A, root.id, true); tick();
ctx.apiBookmark(A, after.id, true); tick();
ctx.apiBookmark(A, bot1.id, true);
ctx.apiBookmark(A, bot1.id, true);
let bm = ctx.apiBookmarks(A, 0);
check('북마크 목록: 최근에 북마크한 것부터(두 번 눌러도 하나)', JSON.stringify(ids(bm)) === JSON.stringify([bot1.id, after.id, root.id]), ids(bm));
boot = ctx.apiBootstrap(A, {});
check('첫 화면에 내 북마크 번호가 옴', boot.bookmarks.length === 3 && boot.bookmarks.includes(after.id), boot.bookmarks);
check('북마크는 사람마다 따로', ctx.apiBootstrap(B, {}).bookmarks.length === 0 && ctx.apiBookmarks(B, 0).posts.length === 0);
ctx.apiBookmark(A, after.id, false);
check('북마크 해제', JSON.stringify(ids(ctx.apiBookmarks(A, 0))) === JSON.stringify([bot1.id, root.id]));
check('없는 글은 북마크할 수 없음', /글을 찾을 수 없습니다/.test(err(() => ctx.apiBookmark(A, 999999, true))));
ctx.apiDeletePost(A, root.id);
check('삭제된 글은 북마크 목록에서 빠짐', JSON.stringify(ids(ctx.apiBookmarks(A, 0))) === JSON.stringify([bot1.id]));
check('글을 삭제하면 그 글의 북마크 표시도 지움', !ctx.ss_().getSheetByName('Marks').getRange(2, 2, Math.max(1, ctx.ss_().getSheetByName('Marks').getLastRow() - 1), 1).getValues().some(r => Number(r[0]) === root.id));
check('삭제된 글은 북마크할 수 없음', /글을 찾을 수 없습니다/.test(err(() => ctx.apiBookmark(A, root.id, true))));
check('로그인하지 않으면 북마크를 볼 수 없음', !!err(() => ctx.apiBookmarks('x'.repeat(40), 0)));
// 쪽 나누기: 같은 밀리초에 북마크한 글이 쪽 경계에 걸려도 빠지지 않음
const many = [];
for (let i = 0; i < 45; i++) many.push(ctx.apiCreatePost(B, '북마크용 ' + i, 0, 0, '').id);
tick();
vm.runInContext('(function(){ var t = Date.now(); Date.now = function () { return t; }; })()', ctx);
many.forEach(id => ctx.apiBookmark(A, id, true));
const pg1 = ctx.apiBookmarks(A, 0);
const pg2 = ctx.apiBookmarks(A, pg1.cursor);
const all = ids(pg1).concat(ids(pg2));
check('같은 때 북마크한 글도 쪽 나누기에서 빠짐·겹침 없음', pg1.hasMore && !pg2.hasMore && all.length === 46 && new Set(all).size === 46 && all[45] === bot1.id, { n1: pg1.posts.length, n2: pg2.posts.length, c: pg1.cursor });

const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
