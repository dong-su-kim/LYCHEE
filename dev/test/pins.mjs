// 프로필에 고정한 글(메인트, GitHub판): 고정·해제, 한도, 누구 글을 고정할 수 있는지, 프로필 첫 쪽, 구분, 지운 글
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node pins.mjs
import { webcrypto as wc } from 'crypto';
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

const sA = await signup('lothar', 'pw-lothar-1'), sB = await signup('elena', 'pw-elena-1');
const tA = sA.token, tB = sB.token, A = (await call("apiBootstrap", sA.token, {})).me.id, B = (await call("apiBootstrap", sB.token, {})).me.id;
const post = (t, text, reply) => call('apiCreatePost', t, text, reply || 0, 0, '');
const pin = (t, id, on) => call('apiPinPost', t, id, on !== false);
const prof = (t, uid, before, au, kind) => call('apiUserPosts', t, uid, before || 0, au === undefined ? null : au, kind || '');

const a = [];
for (let i = 1; i <= 6; i++) a.push((await post(tA, `로타르의 글 ${i}`)).id);
const b1 = (await post(tB, '엘레나의 글')).id;
const hans = (await call('apiSaveNpc', tA, { name: '집사 한스', handle: 'hans', color: '#335577', bio: '', avatarUrl: '' })).npc;
const np = await call('apiCreatePost', tA, '도련님, 손님이 오셨습니다.', b1, 0, '', null, { id: hans.id });
// 마스토돈에서 가져온 DM(엘레나에게)
const L = 'https://rp.social/users/lothar', E = 'https://rp.social/users/elena';
await call('apiImportMastodon', tA, { actorUri: L }, [
  { uri: L + '/statuses/9', createdAt: Date.parse('2023-01-01T10:00:00Z'), content: '비밀 편지', replyUri: '', mentions: [E], visibility: 'direct' },
  { uri: L + '/statuses/8', createdAt: Date.parse('2023-01-02T10:00:00Z'), content: '가져온 공개 글', replyUri: '', mentions: [], visibility: 'public' },
]);
await call('apiImportFinish', tA);
const mine = (await prof(tA, A, 0)).posts;
const dmId = (await call('apiArchive', tA, 0, 'asc', 'all')).threads.find(t => t.post && t.post.content === '비밀 편지').rootId;
const impId = mine.find(p => p.content === '가져온 공개 글').id;

// 처음: 고정한 글 없음
let r = await prof(tB, A);
check('처음엔 고정한 글 없음(첫 쪽에 pinned: [])', Array.isArray(r.pinned) && r.pinned.length === 0, r.pinned);
check('부트스트랩 pins: []', (await call('apiBootstrap', tA, {})).pins.length === 0);

// 누구 글을 고정할 수 있는지
check('남의 글은 안 됨', /내가 쓴 글만/.test(await fails('apiPinPost', tA, b1, true)));
check('NPC로 쓴 글은 안 됨', /NPC/.test(await fails('apiPinPost', tA, np.id, true)));
check('DM은 안 됨', /다이렉트/.test(await fails('apiPinPost', tA, dmId, true)));
check('없는 글은 안 됨', /찾을 수 없습니다/.test(await fails('apiPinPost', tA, 999999, true)));
check('가져온 공개 글은 됨', (await pin(tA, impId)).on === true);
await pin(tA, impId, false);

// 고정 다섯, 여섯 번째는 거절
for (let i = 0; i < 5; i++) await pin(tA, a[i]);
check('여섯 번째는 거절', /5개까지/.test(await fails('apiPinPost', tA, a[5], true)));
check('이미 고정한 글을 다시 고정하면 그대로(가득 차도)', (await pin(tA, a[2])).on === true);
r = await prof(tB, A);
check('상대가 보는 프로필 첫 쪽: 최근에 고정한 것부터 다섯', JSON.stringify(r.pinned.map(p => p.id)) === JSON.stringify([a[4], a[3], a[2], a[1], a[0]]), r.pinned.map(p => p.id));
check('고정한 글도 글 목록에는 그대로 있음', r.posts.some(p => p.id === a[0]));
check('고정한 글은 풀어서 보냄(본문)', r.pinned[0].content === '로타르의 글 5');
check('다음 쪽에는 고정한 글을 안 보냄', (await prof(tB, A, r.posts[1].id)).pinned === undefined);
check('이미지·링크 탭에는 안 보냄', (await prof(tB, A, 0, null, 'media')).pinned === undefined && (await prof(tB, A, 0, null, 'links')).pinned === undefined);
check('부트스트랩 pins: 내 고정 글(최근 것부터)', JSON.stringify((await call('apiBootstrap', tA, {})).pins) === JSON.stringify([a[4], a[3], a[2], a[1], a[0]]));
check('상대의 pins는 비어 있음', (await call('apiBootstrap', tB, {})).pins.length === 0);
check('엘레나 프로필에는 로타르의 고정 글이 없음', (await prof(tA, B)).pinned.length === 0);

// 구분
const au = await call('apiSaveAu', tA, { name: '현대 AU', chat: false });
await call('apiSetThreadAu', tA, a[1], au.id);
check('구분을 고르면 그 구분의 고정 글만', JSON.stringify((await prof(tB, A, 0, au.id)).pinned.map(p => p.id)) === JSON.stringify([a[1]]));
check('기본 구분', (await prof(tB, A, 0, 0)).pinned.length === 4);

// 해제·지우기
check('해제', (await pin(tA, a[3], false)).on === false);
await call('apiDeletePost', tA, a[0]);
r = await prof(tB, A);
check('해제·지운 글은 빠짐', JSON.stringify(r.pinned.map(p => p.id)) === JSON.stringify([a[4], a[2], a[1]]), r.pinned.map(p => p.id));
check('자리가 나면 다시 고정할 수 있음', (await pin(tA, a[5])).on === true && (await pin(tA, a[3])).on === true);
check('지운 글은 한도에 안 셈(다섯)', (await call('apiBootstrap', tA, {})).pins.length === 5);

// 그 밖
const idx = fs.readFileSync(new URL('../worker/src/index.js', import.meta.url), 'utf8');
check('사이트 잠금 중에는 막힘(프로필이 바뀌므로 잠금 예외 목록에 없음)', !/'apiPinPost'/.test(idx.split('const LOCK_FREE')[1].split(']);')[0]));
check('로그인하지 않으면 거절', !!(await fails('apiPinPost', 'nope', a[2], true)));
const jobs = fs.readFileSync(new URL('../worker/src/jobs.js', import.meta.url), 'utf8');
check('백업에 pins 표', /'pins'/.test(jobs.split('const BACKUP_TABLES')[1].split(';')[0]));

const bad = results.filter(x => !x).length;
console.log(bad ? `\n${bad}개 실패` : `\n모두 통과 (${results.length})`);
process.exit(bad ? 1 : 0);
