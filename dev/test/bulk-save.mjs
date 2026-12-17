// 보관함 '한꺼번에 보관'(GitHub판): 조건에 맞는 타래를 한 번에, 되돌리기, 한도
// 보관함 한도를 작게 띄운 빈 서버에 대고 돌립니다: SAVEMAX=7 ./reset.sh && node bulk-save.mjs
import { webcrypto as wc } from 'crypto';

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

const L = 'https://rp.social/users/lothar', E = 'https://rp.social/users/elena', X = 'https://other.social/users/x';
const D = s => Date.parse(s);
const tA = (await signup('lothar', 'pw-lothar-1')).token;
const tB = (await signup('elena', 'pw-elena-1')).token;
const bulk = (t, opts, go) => call('apiSaveThreadsBulk', t, opts, !!go);
const IMP = { scope: 'import', shared: true };

// 가져오기 전: 가져온 글이 없다고 알려 줌
const p0 = await bulk(tA, IMP);
check('가져온 글이 없으면 imports=false, 맞는 타래 0', p0.imports === false && p0.match === 0 && p0.add === 0, p0);

// 가져온 타래: T1(로타르 첫 글 + 엘레나 답글), T2(엘레나 첫 글 + 로타르 답글), T3·T5(로타르 혼자), T4(로타르가 바깥 계정에게 보낸 DM)
await call('apiImportMastodon', tB, { actorUri: E }, [
  { uri: E + '/statuses/1', createdAt: D('2023-01-02T10:00:00Z'), content: 'T1 답글', replyUri: L + '/statuses/1', mentions: [L], visibility: 'public' },
  { uri: E + '/statuses/2', createdAt: D('2023-02-01T10:00:00Z'), content: 'T2 첫 글', replyUri: '', mentions: [], visibility: 'public' },
]);
await call('apiImportFinish', tB);
await call('apiImportMastodon', tA, { actorUri: L }, [
  { uri: L + '/statuses/1', createdAt: D('2023-01-01T10:00:00Z'), content: 'T1 첫 글', replyUri: '', mentions: [], visibility: 'public' },
  { uri: L + '/statuses/2', createdAt: D('2023-02-02T10:00:00Z'), content: 'T2 답글', replyUri: E + '/statuses/2', mentions: [E], visibility: 'public' },
  { uri: L + '/statuses/3', createdAt: D('2023-03-01T10:00:00Z'), content: 'T3 혼잣말', replyUri: '', mentions: [], visibility: 'public' },
  { uri: L + '/statuses/4', createdAt: D('2023-03-02T10:00:00Z'), content: 'T4 바깥 DM', replyUri: '', mentions: [X], visibility: 'direct' },
  { uri: L + '/statuses/5', createdAt: D('2023-03-03T10:00:00Z'), content: 'T5 혼잣말', replyUri: '', mentions: [], visibility: 'unlisted' },
]);
await call('apiImportFinish', tA);
const arch = await call('apiArchive', tA, 0, 'asc', 'all');
const rootOf = w => { const t = arch.threads.find(x => x.post && x.post.content === w); return t && t.rootId; };
const T1 = rootOf('T1 첫 글'), T2 = rootOf('T2 첫 글'), T3 = rootOf('T3 혼잣말'), T4 = rootOf('T4 바깥 DM'), T5 = rootOf('T5 혼잣말');
check('가져온 타래 다섯', [T1, T2, T3, T4, T5].every(Boolean), arch.threads.map(t => t.post && t.post.content));

// 사이트에서 쓴 타래: S1(두 사람), S2(로타르 + 자동봇 답글)
const s1 = await call('apiCreatePost', tA, 'S1 사이트 첫 글', 0, 0, '');
await call('apiCreatePost', tB, 'S1 답글', s1.id, 0, '');
const s2 = await call('apiCreatePost', tA, '@bot [2d6]', 0, 0, '');
check('S2에 자동봇 답글', !!s2.bot, s2);
// 구분: T2를 다른 구분으로
const au = await call('apiSaveAu', tA, { name: '현대 AU', chat: false });
await call('apiSetThreadAu', tA, T2, au.id);

// 1) 세어 보기
let r = await bulk(tA, IMP);
check('가져온 타래·함께 쓴 것만: T1, T2', r.imports === true && r.match === 2 && r.had === 0 && r.add === 2 && r.at === 0 && r.roots.length === 0, r);
r = await bulk(tA, { scope: 'import', shared: false });
check('가져온 타래 모두(혼자 쓴 것, 내 바깥 DM 포함): 5', r.match === 5, r);
r = await bulk(tB, { scope: 'import', shared: false });
check('상대에게는 내 바깥 DM 타래가 안 셈: 4', r.match === 4, r);
r = await bulk(tA, { scope: 'all', shared: true });
check('사이트의 모든 타래·함께 쓴 것만: T1, T2, S1(자동봇 답글만 있는 S2는 빼고)', r.match === 3, r);
r = await bulk(tA, { scope: 'all', shared: false });
check('사이트의 모든 타래: 7', r.match === 7, r);
r = await bulk(tA, { scope: 'import', shared: true, au: au.id });
check('구분으로 거르기: T2만', r.match === 1, r);
r = await bulk(tA, { scope: 'import', shared: true, au: 0 });
check('기본 구분: T1만', r.match === 1, r);
check('세어 보기만으로는 보관하지 않음', (await call('apiSavedThreads', tA, 0, 'saved')).saved === 0);

// 2) 이미 보관하고 제목·메모를 넣은 타래는 그대로
await call('apiSaveThreadNote', tA, T1, '첫 만남', '메모');
r = await bulk(tA, IMP);
check('이미 보관한 것은 빼고 셈', r.match === 2 && r.had === 1 && r.add === 1, r);
r = await bulk(tA, IMP, true);
check('보관: T2 하나를 넣음', r.add === 1 && r.roots.length === 1 && r.roots[0] === T2 && r.at > 0 && r.saved === 2, r);
let sv = await call('apiSavedThreads', tA, 0, 'saved');
check('보관함에 두 타래, 넣어 둔 제목·메모는 그대로', sv.saved === 2 && sv.threads.find(t => t.rootId === T1).title === '첫 만남', sv.threads.map(t => [t.rootId, t.title]));
check('부트스트랩의 보관한 타래에도', JSON.stringify((await call('apiBootstrap', tA, {})).savedThreads.sort()) === JSON.stringify([T1, T2].sort()));
check('보관함은 사람마다(엘레나는 비어 있음)', (await call('apiSavedThreads', tB, 0, 'saved')).saved === 0);
r = await bulk(tA, IMP, true);
check('다시 하면 넣을 것 없음', r.add === 0 && r.had === 2 && r.at === 0, r);

// 3) 되돌리기: 그때 넣은 것만(제목·메모를 넣은 것은 남김)
const first = await bulk(tA, { scope: 'all', shared: false }, true);
check('모든 타래: 나머지 다섯을 넣음', first.add === 5 && first.saved === 7 && first.roots.indexOf(T1) < 0 && first.roots.indexOf(T2) < 0, first);
await call('apiSaveThreadNote', tA, T3, '혼잣말 모음', '');
const undo = await call('apiUndoSaveThreadsBulk', tA, first.at);
check('되돌리기: 제목을 넣은 T3은 남기고 넷을 뺌', undo.removed === 4 && undo.roots.indexOf(T3) < 0, undo);
sv = await call('apiSavedThreads', tA, 0, 'saved');
check('되돌린 뒤 보관함: T1, T2, T3', sv.saved === 3 && [T1, T2, T3].every(id => sv.threads.some(t => t.rootId === id)), sv.threads.map(t => t.rootId));
check('먼저 넣은 것(T2)은 되돌리기와 상관없음', sv.threads.some(t => t.rootId === T2));
check('같은 기록을 다시 되돌려도 아무것도 안 뺌', (await call('apiUndoSaveThreadsBulk', tA, first.at)).removed === 0);
check('되돌릴 시각이 이상하면 거절', /되돌릴/.test(await fails('apiUndoSaveThreadsBulk', tA, 'x')) && /되돌릴/.test(await fails('apiUndoSaveThreadsBulk', tA, -5)));

// 4) 한도(시험 서버는 7): 최근에 글이 달린 타래부터 넣고 나머지는 못 넣음
const s3 = await call('apiCreatePost', tA, 'S3 혼잣말', 0, 0, '');
const s4 = await call('apiCreatePost', tA, 'S4 혼잣말', 0, 0, '');
r = await bulk(tA, { scope: 'all', shared: false });
check('한도를 넘으면 over로 알려 줌', r.max === 7 && r.match === 9 && r.had === 3 && r.room === 4 && r.add === 4 && r.over === 2, r);
r = await bulk(tA, { scope: 'all', shared: false }, true);
// 남은 여섯(T4, T5, S1, S2, S3, S4) 중 가장 오래된 T4, T5가 빠짐
check('최근 것부터 넷을 넣고 오래된 T4·T5는 뺌', r.add === 4 && [s4.id, s3.id, s2.id, s1.id].every(id => r.roots.indexOf(id) >= 0) && r.saved === 7 && r.room === 0, r);
r = await bulk(tA, { scope: 'all', shared: false });
check('가득 차면 add 0, over 2', r.add === 0 && r.room === 0 && r.over === 2, r);
check('가득 차면 하나씩 보관도 막힘', /7개까지/.test(await fails('apiSaveThread', tA, T4, true)));

// 5) 잠긴 사이트에서도 보관함은 씀(관리 계정 없이: LOCK_FREE 목록에 있는지)
const idx = (await import('fs')).readFileSync(new URL('../worker/src/index.js', import.meta.url), 'utf8');
check('잠금 중에도 되는 기능에 들어 있음', /'apiSaveThreadsBulk', 'apiUndoSaveThreadsBulk'/.test(idx.split('const LOCK_FREE')[1] || ''));
check('로그인하지 않으면 거절', !!(await fails('apiSaveThreadsBulk', 'nope', IMP, false)));

const bad = results.filter(x => !x).length;
console.log(bad ? `\n${bad}개 실패` : `\n모두 통과 (${results.length})`);
process.exit(bad ? 1 : 0);
