// 리치 lite: 프로필 탭(글·답글 나누기, 링크 글 찾기, 이미지 탭은 빈 목록)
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
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const ids = r => r.posts.map(p => p.id);

const A = ctx.apiSignup({ handle: 'lothar', password: 'pass-lothar', invite: INV }).token;
const B = ctx.apiSignup({ handle: 'elena', password: 'pass-elena', invite: INV }).token;
const uid = ctx.apiBootstrap(A, {}).me.id;
const L1 = ctx.apiCreatePost(A, '예전 자료 http://old.example/1', 0, 0, '').id;
for (let i = 0; i < 80; i++) ctx.apiCreatePost(A, '평범한 글 ' + i, 0, 0, '');
ctx.apiCreatePost(B, '상대 글 https://b.example', 0, 0, '');
const L2 = ctx.apiCreatePost(A, '@elena 이거 봐 https://example.com/a', 0, 0, '').id;
const N1 = ctx.apiCreatePost(A, 'www.example.com 은 링크 아님', 0, 0, '').id;
const D = ctx.apiCreatePost(A, '지울 링크 https://gone.example', 0, 0, '').id;
ctx.apiDeletePost(A, D);

const all = ctx.apiUserPosts(A, uid, 0);
check('kind 없이 부르면 예전과 같음', all.posts.length > 0 && all.posts[0].id === N1);
const first = ctx.apiUserPosts(A, uid, 0, undefined, 'links');
check('링크 탭 한 번에는 최근 글 일부만 보고 이어서 부를 곳을 알려 줌', same(ids(first), [L2]) && first.hasMore && first.cursor > L1, { ids: ids(first), more: first.hasMore, cursor: first.cursor });
let cursor = first.cursor, got = ids(first), calls = 1, r;
do { r = ctx.apiUserPosts(A, uid, cursor, undefined, 'links'); got = got.concat(ids(r)); cursor = r.cursor; calls++; } while (r.hasMore && calls < 10);
check('이어서 부르면 오래된 링크 글까지(지운 글·상대 글·http 없는 주소는 빼고)', same(got, [L2, L1]) && !r.hasMore, { got, calls });
const T = ctx.apiCreatePost(B, '상대가 연 타래', 0, 0, '').id;
const R1 = ctx.apiCreatePost(A, '상대 타래에 답글', T, 0, '').id;
const R2 = ctx.apiCreatePost(A, '이어 쓰기', R1, 0, '').id;
const pages = kind => { let c = 0, out = [], x; do { x = ctx.apiUserPosts(A, uid, c, undefined, kind); out = out.concat(ids(x)); c = x.cursor; } while (x.hasMore); return out; };
const fst = ctx.apiUserPosts(A, uid, 0, undefined, 'first');
check('글 탭은 타래를 시작한 글만, 고정한 글 목록도 함께', fst.posts.every(p => !p.replyToId) && fst.posts[0].id === N1 && Array.isArray(fst.pinned), ids(fst));
check('답글 탭은 답글만', same(pages('reply'), [R2, R1]), pages('reply'));
check('글과 답글을 합치면 전체', same([R2, R1].concat(pages('first')), pages('')));
check('이미지 탭(lite에는 첨부가 없음)은 빈 목록', same(ctx.apiUserPosts(A, uid, 0, undefined, 'media'), { posts: [], hasMore: false, cursor: 0 }));

const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
