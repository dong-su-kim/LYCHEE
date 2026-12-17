// 리치 lite: 프로필에 고정한 글(메인트) — 고정·해제, 한도, 누구 글을 고정할 수 있는지, 프로필 첫 쪽, 구분, 지운 글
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
const J = v => JSON.parse(JSON.stringify(v));
const err = f => { try { f(); return ''; } catch (e) { return String(e.message || e); } };
const tick = () => { const t = Date.now(); while (Date.now() === t) { /* 다음 밀리초까지 */ } };

const A = ctx.apiSignup({ handle: 'lothar', password: 'pass-lothar', invite: INV }).token;
const B = ctx.apiSignup({ handle: 'elena', password: 'pass-elena', invite: INV }).token;
const meA = ctx.apiBootstrap(A, {}).me.id, meB = ctx.apiBootstrap(B, {}).me.id;
const prof = (t, uid, before, au, kind) => J(ctx.apiUserPosts(t, uid, before || 0, au === undefined ? null : au, kind || ''));
const pinned = r => (r.pinned || []).map(p => p.id);

const a = [];
for (let i = 1; i <= 6; i++) a.push(ctx.apiCreatePost(A, `로타르의 글 ${i}`, 0, 0, '').id);
const b1 = ctx.apiCreatePost(B, '엘레나의 글', 0, 0, '').id;
const cap = J(ctx.apiSaveNpc(A, { name: '집사 한스', handle: 'hans', color: '#335577', bio: '' })).npc.id;
const np = J(ctx.apiCreatePost(A, '도련님, 손님이 오셨습니다.', b1, 0, '', null, { id: cap })).id;

let r = prof(B, meA);
check('처음엔 고정한 글 없음(첫 쪽에 pinned: [])', Array.isArray(r.pinned) && r.pinned.length === 0, r.pinned);
check('부트스트랩 pins: []', J(ctx.apiBootstrap(A, {})).pins.length === 0);
check('고정 함수는 바깥 창구 목록에 있음', typeof ctx.apiTable_().apiPinPost === 'function');

check('남의 글은 안 됨', /내가 쓴 글만/.test(err(() => ctx.apiPinPost(A, b1, true))));
check('NPC로 쓴 글은 안 됨', /NPC/.test(err(() => ctx.apiPinPost(A, np, true))));
check('없는 글은 안 됨', /찾을 수 없습니다/.test(err(() => ctx.apiPinPost(A, 99999, true))));
check('가져온 글(보관함) 번호는 안 됨', /찾을 수 없습니다/.test(err(() => ctx.apiPinPost(A, 1000001, true))));

for (let i = 0; i < 5; i++) { ctx.apiPinPost(A, a[i], true); tick(); }
check('여섯 번째는 거절', /5개까지/.test(err(() => ctx.apiPinPost(A, a[5], true))));
check('이미 고정한 글을 다시 고정하면 그대로', J(ctx.apiPinPost(A, a[2], true)).on === true);
r = prof(B, meA);
check('상대가 보는 프로필 첫 쪽: 최근에 고정한 것부터 다섯', JSON.stringify(pinned(r)) === JSON.stringify([a[4], a[3], a[2], a[1], a[0]]), pinned(r));
check('고정한 글은 풀어서 보냄(본문)', r.pinned[0].content === '로타르의 글 5');
check('글 목록에도 그대로', r.posts.some(p => p.id === a[0]));
check('다음 쪽·링크 탭에는 안 보냄', prof(B, meA, r.posts[1].id).pinned === undefined && prof(B, meA, 0, null, 'links').pinned === undefined);
check('부트스트랩 pins: 내 고정 글', JSON.stringify(J(ctx.apiBootstrap(A, {})).pins) === JSON.stringify([a[4], a[3], a[2], a[1], a[0]]));
check('엘레나 쪽은 비어 있음', J(ctx.apiBootstrap(B, {})).pins.length === 0 && prof(A, meB).pinned.length === 0);

const AU = J(ctx.apiSaveAu(A, { name: '현대 AU' })).id;
ctx.apiSetThreadAu(A, a[1], AU);
check('구분을 고르면 그 구분의 것만', JSON.stringify(pinned(prof(B, meA, 0, AU))) === JSON.stringify([a[1]]));
check('기본 구분', pinned(prof(B, meA, 0, 0)).length === 4);

check('해제', J(ctx.apiPinPost(A, a[3], false)).on === false);
ctx.apiDeletePost(A, a[0]);
r = prof(B, meA);
check('해제·지운 글은 빠짐', JSON.stringify(pinned(r)) === JSON.stringify([a[4], a[2], a[1]]), pinned(r));
check('자리가 나면 다시 고정', J(ctx.apiPinPost(A, a[5], true)).on && J(ctx.apiPinPost(A, a[3], true)).on);
check('지운 글은 한도에 안 셈(다섯)', J(ctx.apiBootstrap(A, {})).pins.length === 5);

const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
