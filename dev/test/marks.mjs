// 봇 답글 알림, 알림 삭제, 북마크
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node marks.mjs [주소]
import nodeCrypto from 'crypto';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const INVITE = 'lychee-test-invite-2026';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); };
async function raw(fn, ...args) { const r = await fetch(BASE + '/api', { method: 'POST', body: JSON.stringify({ fn, args }) }); return r.json(); }
async function call(fn, ...args) { const j = await raw(fn, ...args); if (!j.ok) throw new Error(fn + ': ' + j.error); return j.value; }
async function fails(fn, ...args) { const j = await raw(fn, ...args); return j.ok ? '' : j.error; }
const proofOf = (pw, salt, it) => nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), it, 32, 'sha256').toString('base64');
const form = (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return { handle, invite: INVITE, salt, it: 600000, proof: proofOf(pw, salt, 600000) }; };
const ids = r => r.posts.map(p => p.id);

const A = (await call('apiSignup', form('lothar', 'pw-a'))).token;
const B = (await call('apiSignup', form('elena', 'pw-b'))).token;
const meA = (await call('apiBootstrap', A, {})).me.id, meB = (await call('apiBootstrap', B, {})).me.id;

// ── 1. 봇 답글도 알림 ──
const root = await call('apiCreatePost', A, '성문 앞에서', 0, 0, '');
const call1 = await call('apiCreatePost', B, '@bot [1d20] 판정합니다', root.id, 0, '');
const bot1 = call1.bot;
check('봇 답글의 알림 대상: 부른 사람과 그 글에서 멘션된 사람', bot1 && bot1.mentions.includes(meB) && bot1.mentions.includes(meA) && !bot1.mentions.includes(-1), bot1 && bot1.mentions);
let nA = await call('apiNotifications', A, 0);
let nB = await call('apiNotifications', B, 0);
check('원글 쓴 사람 알림창: 상대 글과 봇 답글', ids(nA).includes(call1.id) && ids(nA).includes(bot1.id), ids(nA));
check('봇을 부른 사람 알림창: 봇 답글', ids(nB).includes(bot1.id), ids(nB));
check('내 글은 내 알림창에 없음', !ids(nB).includes(call1.id), ids(nB));
const solo = await call('apiCreatePost', A, '@bot [선택](왼쪽, 오른쪽)', 0, 0, '');
nA = await call('apiNotifications', A, 0);
nB = await call('apiNotifications', B, 0);
check('혼자 부른 봇 답글은 부른 사람에게만', ids(nA).includes(solo.bot.id) && !ids(nB).includes(solo.bot.id), { a: ids(nA), b: ids(nB) });
const pollB = await call('apiPoll', B, 0, 0, false, 0, true);
const botInPoll = pollB.posts.find(p => p.id === bot1.id);
check('새로 받은 글에도 봇 답글의 알림 대상이 담김', botInPoll && botInPoll.mentions.includes(meB), botInPoll);

// ── 2. 알림 삭제 ──
await call('apiHideNotification', A, bot1.id);
nA = await call('apiNotifications', A, 0);
check('알림 하나 삭제: 그 알림만 빠짐', !ids(nA).includes(bot1.id) && ids(nA).includes(call1.id), ids(nA));
const th = await call('apiThread', A, root.id);
check('알림을 삭제해도 글은 타래에 그대로', th.posts.some(p => p.id === bot1.id));
await call('apiEditPost', B, call1.id, '@bot [1d20] 판정합니다(고침)', '');
nA = await call('apiNotifications', A, 0);
check('상대가 글을 고쳐도 삭제한 알림은 돌아오지 않음(다른 알림은 그대로)', !ids(nA).includes(bot1.id) && ids(nA).includes(call1.id), ids(nA));
await call('apiClearNotifications', A);
nA = await call('apiNotifications', A, 0);
check('알림 모두 삭제', nA.posts.length === 0, ids(nA));
const after = await call('apiCreatePost', B, '@lothar 새 멘션', 0, 0, '');
nA = await call('apiNotifications', A, 0);
check('모두 삭제한 뒤 새로 온 알림은 보임', ids(nA).length === 1 && ids(nA)[0] === after.id, ids(nA));
nB = await call('apiNotifications', B, 0);
check('다른 사람 알림창은 그대로', ids(nB).includes(bot1.id), ids(nB));

// ── 3. 북마크 ──
let boot = await call('apiBootstrap', A, {});
check('처음에는 북마크 없음', Array.isArray(boot.bookmarks) && boot.bookmarks.length === 0, boot.bookmarks);
await call('apiBookmark', A, root.id, true);
await new Promise(r => setTimeout(r, 5));
await call('apiBookmark', A, after.id, true);
await new Promise(r => setTimeout(r, 5));
await call('apiBookmark', A, bot1.id, true);
await call('apiBookmark', A, bot1.id, true); // 두 번 눌러도 하나
let bm = await call('apiBookmarks', A, 0);
check('북마크 목록: 최근에 북마크한 것부터', JSON.stringify(ids(bm)) === JSON.stringify([bot1.id, after.id, root.id]), ids(bm));
boot = await call('apiBootstrap', A, {});
check('첫 화면에 내 북마크 번호가 옴', boot.bookmarks.length === 3 && boot.bookmarks.includes(after.id), boot.bookmarks);
check('북마크는 사람마다 따로', (await call('apiBootstrap', B, {})).bookmarks.length === 0 && (await call('apiBookmarks', B, 0)).posts.length === 0);
await call('apiBookmark', A, after.id, false);
bm = await call('apiBookmarks', A, 0);
check('북마크 해제', JSON.stringify(ids(bm)) === JSON.stringify([bot1.id, root.id]), ids(bm));
check('없는 글은 북마크할 수 없음', /글을 찾을 수 없습니다/.test(await fails('apiBookmark', A, 999999, true)));
await call('apiDeletePost', A, root.id);
bm = await call('apiBookmarks', A, 0);
check('삭제된 글은 북마크 목록에서 빠짐', JSON.stringify(ids(bm)) === JSON.stringify([bot1.id]), ids(bm));
check('삭제된 글은 북마크할 수 없음', /글을 찾을 수 없습니다/.test(await fails('apiBookmark', A, root.id, true)));
check('로그인하지 않으면 북마크를 볼 수 없음', !!(await fails('apiBookmarks', 'x'.repeat(40), 0)));
// 쪽 나누기
const many = [];
for (let i = 0; i < 45; i++) { const p = await call('apiCreatePost', B, '북마크용 ' + i, 0, 0, ''); many.push(p.id); await call('apiBookmark', A, p.id, true); }
const pg1 = await call('apiBookmarks', A, 0);
const pg2 = await call('apiBookmarks', A, pg1.cursor);
const all = ids(pg1).concat(ids(pg2));
check('북마크 목록 쪽 나누기(빠짐·겹침 없음)', pg1.hasMore && !pg2.hasMore && all.length === 46 && new Set(all).size === 46 && all[0] === many[44] && all[45] === bot1.id, { n1: pg1.posts.length, n2: pg2.posts.length, first: all[0], last: all[all.length - 1] });

const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
