// 글 검색(GitHub판, search.js): 색인·검색어 규칙·고친 글·지운 글·차례·쪽 나누기·거르기(구분·쓴 사람·NPC·기간·보관함)·
// 볼 수 없는 글(DM)·색인이 사라졌을 때 다시 만들기·관리 화면 상태
// 빈 DB로 띄운 서버에 대고 돌립니다(세 사람, 관리 키): ACCOUNTS=3 ./reset.sh && node search.mjs
import { webcrypto as wc } from 'crypto';
import { execSync } from 'child_process';
import fs from 'fs';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); };
const b64 = u => Buffer.from(u).toString('base64');
async function call(fn, ...args) {
  const r = await fetch(BASE + '/api', { method: 'POST', body: JSON.stringify({ fn, args }) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error);
  return j.value;
}
async function fails(fn, ...args) { try { await call(fn, ...args); return ''; } catch (e) { return e.message; } }
async function pbkdf2(pw, saltB64, it) {
  const key = await wc.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return b64(new Uint8Array(await wc.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(saltB64, 'base64'), iterations: it }, key, 256)));
}
async function signup(handle, pw) {
  const salt = b64(wc.getRandomValues(new Uint8Array(16)));
  return call('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: await pbkdf2(pw, salt, 600000) });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

const tA = (await signup('lothar', 'pw-lothar-1')).token, tB = (await signup('elena', 'pw-elena-1')).token, tC = (await signup('mira', 'pw-mira-1')).token;
const A = (await call('apiBootstrap', tA, {})).me.id, B = (await call('apiBootstrap', tB, {})).me.id;
const post = (t, text, reply, au, cw, npc) => call('apiCreatePost', t, text, reply || 0, au || 0, cw || '', null, npc || null);
const find = (t, query, opts, cursor) => call('apiSearch', t, query, opts || {}, cursor || 0);
const ids = r => r.posts.map(p => p.id);

// 빈 사이트
let r = await find(tA, '아무거나');
check('빈 사이트: 결과 없음, 더 없음', r.posts.length === 0 && r.hasMore === false && r.cursor === 0, r);
check('검색어가 없으면 거절', /찾을 낱말/.test(await fails('apiSearch', tA, '   ', {}, 0)));
check('한 글자 낱말만 있으면 거절', /두 글자 이상/.test(await fails('apiSearch', tA, '잔 a', {}, 0)));
check('로그인하지 않으면 거절', /로그인/.test(await fails('apiSearch', 'x'.repeat(40), '로타르', {}, 0)));

// 기본
const p1 = await post(tA, '로타르는 창밖을 내다보며 **천천히** 잔을 내려놓았다.');
const p2 = await post(tB, '엘레나가 웃었다. Hello World!');
const p3 = await post(tA, '가나 나다', 0, 0, '스포일러 경고');
r = await find(tB, '잔을');
check('낱말 하나', JSON.stringify(ids(r)) === JSON.stringify([p1.id]) && r.words[0] === '잔을', r);
check('결과는 화면용 글(내용 그대로)', r.posts[0].content.includes('**천천히**') && r.posts[0].userId === A, r.posts[0]);
check('낱말 안의 일부(내려놓)도 찾음', ids(await find(tB, '내려놓')).includes(p1.id));
check('조사가 붙은 낱말(로타르는 → 로타르)', ids(await find(tB, '로타르')).includes(p1.id));
check('강조 기호 안의 낱말', ids(await find(tB, '천천히')).includes(p1.id));
check('낱말 여럿은 모두 들어간 글만', JSON.stringify(ids(await find(tB, '창밖을 잔을'))) === JSON.stringify([p1.id]) && (await find(tB, '창밖을 엘레나')).posts.length === 0);
check('영문은 대소문자 상관없이', ids(await find(tA, 'hello')).includes(p2.id) && ids(await find(tA, 'WORLD')).includes(p2.id));
check('한 글자 낱말은 확인에만(잔을 + a 없음 → 없음)', (await find(tB, '잔을 a')).posts.length === 0);
check('CW 문구로도 찾음', JSON.stringify(ids(await find(tB, '스포일러'))) === JSON.stringify([p3.id]));
check('조각은 다 있지만 이어지지 않은 낱말(가나다)은 걸러짐', (await find(tB, '가나다')).posts.length === 0 && ids(await find(tB, '나다')).includes(p3.id));

// 고친 글·지운 글
await call('apiEditPost', tA, p1.id, '로타르는 문을 닫았다.', '');
check('고치면 예전 낱말로는 안 찾힘', (await find(tB, '잔을')).posts.length === 0);
check('고친 낱말로 찾힘', JSON.stringify(ids(await find(tB, '문을'))) === JSON.stringify([p1.id]));
check('남의 글 고치기는 실패하고 색인도 그대로', /찾을 수 없습니다|권한|내 글/.test(await fails('apiEditPost', tB, p1.id, '바꿔 보기', '')) && ids(await find(tB, '문을')).includes(p1.id));
await call('apiDeletePost', tB, p2.id);
check('지운 글은 안 찾힘', (await find(tA, 'hello')).posts.length === 0);

// 차례·쪽 나누기: 같은 낱말 45개(가장 최근 글부터 20 · 20 · 5)
const many = [];
for (let i = 0; i < 45; i++) many.push((await post(i % 2 ? tA : tB, '반복되는 말머리 ' + i)).id);
const pages = [];
let cur = 0;
for (let i = 0; i < 4; i++) { const pg = await find(tA, '말머리', {}, cur); pages.push(pg); cur = pg.cursor; if (!pg.hasMore) break; }
check('쪽 나누기: 20 · 20 · 5, 마지막 쪽에서 끝', pages.length === 3 && pages.map(x => x.posts.length).join() === '20,20,5' && !pages[2].hasMore && pages[0].hasMore, pages.map(x => [x.posts.length, x.hasMore, x.cursor]));
const order = pages.flatMap(ids);
check('최근 글부터, 빠지거나 겹치지 않음', JSON.stringify(order) === JSON.stringify(many.slice().reverse()), order.slice(0, 5));

// 거르기: 구분
const auId = (await call('apiSaveAu', tA, { name: '황궁 구분' })).id;
const inAu = await post(tA, '구분에서 쓴 비밀 단어', 0, auId);
const outAu = await post(tA, '기본 구분의 비밀 단어');
r = await find(tB, '비밀 단어', { au: auId });
check('구분으로 거르기', JSON.stringify(ids(r)) === JSON.stringify([inAu.id]), ids(r));
check('구분 0(기본)으로 거르기', JSON.stringify(ids(await find(tB, '비밀 단어', { au: 0 }))) === JSON.stringify([outAu.id]));
check('거르지 않으면 둘 다(최근 것부터)', JSON.stringify(ids(await find(tB, '비밀 단어'))) === JSON.stringify([outAu.id, inAu.id]));

// 거르기: 쓴 사람·NPC(멤버로 거를 때 그 멤버가 쓴 NPC 글은 나오지 않음: 누가 NPC를 쓰는지 드러나지 않게)
const hans = (await call('apiSaveNpc', tA, { name: '집사 한스', handle: 'hans', color: '#335577', bio: '', avatarUrl: '' })).npc;
const np = await post(tA, '도련님, 손님이 오셨습니다. 비밀 단어입니다.', 0, 0, '', { id: hans.id });
const bp = await post(tB, '엘레나의 비밀 단어');
r = await find(tC, '비밀 단어', { who: 'u:' + A });
check('멤버로 거르기: 그 멤버가 쓴 글만, NPC 글은 빼고', ids(r).length === 2 && !ids(r).includes(np.id) && !ids(r).includes(bp.id), ids(r));
r = await find(tC, '비밀 단어', { who: 'n:' + hans.id });
check('NPC로 거르기', JSON.stringify(ids(r)) === JSON.stringify([np.id]) && r.posts[0].npc && r.posts[0].npc.id === hans.id && r.posts[0].userId < 0, r.posts[0]);
check('NPC 글은 쓴 멤버를 드러내지 않음(npc.mine은 쓴 사람에게만)', !(r.posts[0].npc || {}).mine && (await find(tA, '손님이', { who: 'n:' + hans.id })).posts[0].npc.mine === true);
check('이상한 쓴 사람 값은 무시', (await find(tC, '비밀 단어', { who: 'x:1' })).posts.length === 4);

// 거르기: 보관함 타래만
const root = await post(tB, '보관할 타래의 첫 비밀 단어');
const reply = await post(tA, '보관할 타래의 답글 비밀 단어', root.id);
await call('apiSaveThread', tC, root.id, true);
r = await find(tC, '비밀 단어', { saved: true });
check('보관함 타래만', JSON.stringify(ids(r)) === JSON.stringify([reply.id, root.id]), ids(r));
check('다른 사람의 보관함과는 상관없음', (await find(tA, '비밀 단어', { saved: true })).posts.length === 0);

// 가져온 글(예전 시각)·기간·DM
const L = 'https://rp.social/users/lothar', E = 'https://rp.social/users/elena';
await call('apiImportMastodon', tA, { actorUri: L }, [
  { uri: L + '/statuses/9', createdAt: Date.parse('2023-01-01T10:00:00Z'), content: '비밀 편지의 열쇠', replyUri: '', mentions: [E], visibility: 'direct' },
  { uri: L + '/statuses/8', createdAt: Date.parse('2023-01-02T10:00:00Z'), content: '가져온 공개 글의 열쇠', replyUri: '', mentions: [], visibility: 'public' },
  { uri: L + '/statuses/7', createdAt: Date.parse('2022-06-01T10:00:00Z'), content: '바깥 사람과만 나눈 열쇠', replyUri: '', mentions: ['https://other.social/users/x'], visibility: 'direct' },
]);
await call('apiImportFinish', tA);
const kNew = await post(tB, '오늘 쓴 열쇠');
r = await find(tA, '열쇠');
check('가져온 글도 찾음, 쓴 시각 순(오늘 → 2023-01-02 → 01-01 → 2022)', JSON.stringify(r.posts.map(p => p.content)) === JSON.stringify(['오늘 쓴 열쇠', '가져온 공개 글의 열쇠', '비밀 편지의 열쇠', '바깥 사람과만 나눈 열쇠']), r.posts.map(p => [p.content, p.createdAt]));
check('DM은 당사자만: 가져온 사람은 둘 다', r.posts.some(p => p.content === '비밀 편지의 열쇠') && r.posts.some(p => p.content === '바깥 사람과만 나눈 열쇠'));
const rc = await find(tC, '열쇠');
check('DM은 당사자만: 다른 멤버에게는 안 보임', rc.posts.length === 2 && !rc.posts.some(p => /비밀 편지|바깥 사람/.test(p.content)), rc.posts.map(p => p.content));
r = await find(tA, '열쇠', { from: Date.parse('2023-01-01T00:00:00Z'), to: Date.parse('2023-01-01T23:59:59Z') });
check('기간으로 거르기(하루)', JSON.stringify(r.posts.map(p => p.content)) === JSON.stringify(['비밀 편지의 열쇠']), r.posts.map(p => p.content));
r = await find(tA, '열쇠', { from: Date.parse('2023-01-01T00:00:00Z') });
check('시작만 정하기', r.posts.length === 3 && !r.posts.some(p => /바깥/.test(p.content)));
r = await find(tA, '열쇠', { to: Date.parse('2022-12-31T23:59:59Z') });
check('끝만 정하기', JSON.stringify(r.posts.map(p => p.content)) === JSON.stringify(['바깥 사람과만 나눈 열쇠']));

// 가져온 글 지우기 → 색인에서도 빠짐
await call('apiClearMyImport', tA);
check('가져온 글을 지우면 안 찾힘', JSON.stringify((await find(tA, '열쇠')).posts.map(p => p.id)) === JSON.stringify([kNew.id]));

// 색인 상태
r = await find(tA, '말머리');
check('색인 상태: 남은 새 글 없음, 예전 글 없음(처음부터 있던 색인)', r.index && r.index.pending === false && r.index.before === 0, r.index);

// 색인이 사라지면(데이터베이스를 되돌리거나 옮김) 처음부터 다시: 최근 글부터 곧바로 찾힘
execSync("cd /home/claude/rp-cf/worker && npx wrangler d1 execute DB --local -c .wrangler-test.toml --command \"INSERT INTO post_search(post_search) VALUES('delete-all')\"", { stdio: 'ignore' });
r = await find(tA, '말머리');
check('색인이 비면 다시 만들어 최근 글부터 찾음', r.posts.length === 20 && r.posts[0].id === many[44], [r.posts.length, r.index]);
let ok = false;
for (let i = 0; i < 20 && !ok; i++) { await sleep(500); const x = await find(tA, '창밖을 엘레나'); ok = x.index.before === 0; }
check('남은 예전 글은 뒤에서 이어서(곧 before 0)', ok);
check('다시 만든 뒤에도 고친 글·지운 글 그대로', JSON.stringify(ids(await find(tB, '문을'))) === JSON.stringify([p1.id]) && (await find(tB, '잔을')).posts.length === 0 && (await find(tA, 'hello')).posts.length === 0);

// 관리 화면: 상태와 다시 만들기
const KEY = (fs.readFileSync('/home/claude/rp-cf/worker/.dev.vars', 'utf8').match(/^ADMIN_KEY=(.+)$/m) || [])[1];
if (KEY) {
  const adm = await call('apiAdminLogin', KEY.trim());
  const st = await call('apiAdminState', adm.token);
  check('관리 상태: 검색 색인', st.search && st.search.ready === true && st.search.before === 0 && st.search.perDay === 20000, st.search);
  const rb = await call('apiAdminSearchRebuild', adm.token);
  check('관리: 색인 다시 만들기(예전 글 차례가 처음부터)', rb.ready === true && rb.before > 0 && rb.done === 0, rb);
  ok = false;
  for (let i = 0; i < 20 && !ok; i++) { await sleep(500); ok = (await call('apiAdminState', adm.token)).search.before === 0; }
  check('다시 만든 색인이 끝까지 채워짐', ok);
  check('다시 만든 뒤 검색', JSON.stringify(ids(await find(tB, '문을'))) === JSON.stringify([p1.id]) && (await find(tA, '말머리')).posts.length === 20);
} else check('관리 키(.dev.vars ADMIN_KEY)', false);

const okN = results.filter(Boolean).length;
console.log(`${okN}/${results.length} 통과`);
process.exit(okN === results.length ? 0 : 1);
