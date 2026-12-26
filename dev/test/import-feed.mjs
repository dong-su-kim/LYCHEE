// 가져온 마스토돈 글을 홈·프로필에 원래 쓴 날짜 자리로(GitHub판), 보관함은 사람마다 고른 타래
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node import-feed.mjs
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
const a = await signup('lothar', 'pw-lothar-1');
const b = await signup('elena', 'pw-elena-1');
const tA = a.token, tB = b.token;
a.me = (await call('apiBootstrap', tA, {})).me;
b.me = (await call('apiBootstrap', tB, {})).me;
const site1 = await call('apiCreatePost', tA, '사이트에서 쓴 첫 글', 0, 0, '');

// 엘레나가 먼저: 로타르에게 보낸 DM(멘션한 사람만), 로타르의 첫 글에 단 답글이지만 아직 로타르 기록이 없음
await call('apiImportMastodon', tB, { actorUri: E }, [
  { uri: E + '/statuses/9', createdAt: D('2023-01-03T10:00:00Z'), content: '로타르에게 보낸 DM', replyUri: L + '/statuses/1', mentions: [L], visibility: 'direct' },
]);
await call('apiImportFinish', tB);
const e9 = (await call('apiUserPosts', tB, b.me.id, 0)).posts.find(p => p.content === '로타르에게 보낸 DM');
check('상대 기록이 아직 없으면 DM은 홈·프로필에 안 보임', !e9);
// 엘레나가 자기 DM 타래(아직 첫 글)를 보관
const arch0 = await call('apiArchive', tB, 0, 'asc', 'all');
const e9id = arch0.threads[0].post.id;
check('보관: 글 번호로 타래 보관', (await call('apiSaveThread', tB, e9id, true)).rootId === e9id);

await call('apiImportMastodon', tA, { actorUri: L }, [
  { uri: L + '/statuses/1', createdAt: D('2023-01-01T10:00:00Z'), content: '공개 혼잣말', replyUri: '', mentions: [], visibility: 'public' },
  { uri: L + '/statuses/2', createdAt: D('2023-01-02T10:00:00Z'), content: '조용한 공개 글', replyUri: '', mentions: [], visibility: 'unlisted' },
  { uri: L + '/statuses/3', createdAt: D('2023-01-04T10:00:00Z'), content: '팔로워 전용 글', replyUri: '', mentions: [], visibility: 'private' },
  { uri: L + '/statuses/4', createdAt: D('2023-01-05T10:00:00Z'), content: '다른 사람에게 보낸 DM', replyUri: '', mentions: [X], visibility: 'direct' },
  { uri: L + '/statuses/5', createdAt: D('2023-01-06T10:00:00Z'), content: '엘레나에게 보낸 DM', replyUri: E + '/statuses/9', mentions: [E], visibility: 'direct' },
]);
await call('apiImportFinish', tA);

// 1) 홈: 쓴 시각 순, DM은 상대와 주고받은 것만
const tl = await call('apiTimeline', tA, 0);
const words = tl.posts.map(p => p.content);
check('홈: 사이트 글 다음에 가져온 글이 쓴 날짜 순서로', JSON.stringify(words) === JSON.stringify(['사이트에서 쓴 첫 글', '엘레나에게 보낸 DM', '팔로워 전용 글', '로타르에게 보낸 DM', '조용한 공개 글', '공개 혼잣말']), words);
check('다른 사람과 나눈 DM은 빠짐', words.indexOf('다른 사람에게 보낸 DM') < 0);
const by = w => tl.posts.find(p => p.content === w);
check('가져온 글에 홈 표시(inFeed)', ['엘레나에게 보낸 DM', '공개 혼잣말'].every(w => by(w).imported && by(w).inFeed === true));
check('엘레나 DM은 로타르 첫 글의 타래로 이어짐', by('로타르에게 보낸 DM').rootId === by('공개 혼잣말').id && by('엘레나에게 보낸 DM').rootId === by('공개 혼잣말').id);

// 2) 이어 받기: 마지막 글 번호 다음부터(쓴 시각 기준)
const next = await call('apiTimeline', tA, by('로타르에게 보낸 DM').id);
check('이어 받기: 그 글보다 먼저 쓴 글만', JSON.stringify(next.posts.map(p => p.content)) === JSON.stringify(['조용한 공개 글', '공개 혼잣말']) && !next.hasMore, next.posts.map(p => p.content));
const next2 = await call('apiTimeline', tA, site1.id);
check('사이트 글 다음부터 이어 받으면 가져온 글', next2.posts[0] && next2.posts[0].content === '엘레나에게 보낸 DM', next2.posts.map(p => p.content));
const auTl = await call('apiTimeline', tA, 0, 0);
check('구분별(기본) 목록도 같은 기준', auTl.posts.length === 6 && auTl.posts[1].content === '엘레나에게 보낸 DM', auTl.posts.map(p => p.content));

// 3) 프로필
const profA = (await call('apiUserPosts', tA, a.me.id, 0)).posts.map(p => p.content);
check('로타르 프로필: 사이트 글 + 가져온 글(다른 사람 DM 빼고)', JSON.stringify(profA) === JSON.stringify(['사이트에서 쓴 첫 글', '엘레나에게 보낸 DM', '팔로워 전용 글', '조용한 공개 글', '공개 혼잣말']), profA);
const profB = (await call('apiUserPosts', tB, b.me.id, 0)).posts.map(p => p.content);
check('상대 기록이 들어오면 엘레나 DM도 프로필에', JSON.stringify(profB) === JSON.stringify(['로타르에게 보낸 DM']), profB);
const profA2 = (await call('apiUserPosts', tA, a.me.id, by('팔로워 전용 글').id)).posts.map(p => p.content);
check('프로필 이어 받기', JSON.stringify(profA2) === JSON.stringify(['조용한 공개 글', '공개 혼잣말']), profA2);

// 4) 알림창: 가져온 옛 멘션도 원래 쓴 날짜 자리에 들어감(새 알림으로 세지는 않음: 화면에서)
const nB = (await call('apiNotifications', tB, 0)).posts;
check('가져온 멘션도 알림창에(쓴 시각 순)', nB.some(p => p.imported) && nB.every((p, i) => i === 0 || nB[i - 1].createdAt >= p.createdAt), nB.map(p => p.content));

// 5) 보관함: 사람마다, 첫 글이 바뀌면 지금 첫 글로
let svB = await call('apiSavedThreads', tB, 0, 'saved');
check('엘레나 보관함: 이어진 뒤에는 로타르 첫 글 타래로', svB.saved === 1 && svB.threads[0].rootId === by('공개 혼잣말').id && svB.threads[0].post.content === '공개 혼잣말', svB.threads.map(t => [t.rootId, t.post && t.post.content]));
check('타래 정보: 글 3개, 두 사람', svB.threads[0].count === 3 && JSON.stringify(svB.threads[0].userIds) === JSON.stringify([a.me.id, b.me.id]).replace(/\s/g, '') , svB.threads[0]);
const bootB = await call('apiBootstrap', tB, {});
check('부트스트랩: 보관한 타래(지금 첫 글 번호)', JSON.stringify(bootB.savedThreads) === JSON.stringify([by('공개 혼잣말').id]), bootB.savedThreads);
const svA0 = await call('apiSavedThreads', tA, 0, 'saved');
check('보관함은 사람마다(로타르는 비어 있음)', svA0.saved === 0 && svA0.threads.length === 0);
await call('apiSaveThread', tA, site1.id, true);
await new Promise(r => setTimeout(r, 15));
await call('apiSaveThread', tA, by('조용한 공개 글').id, true);
let svA = await call('apiSavedThreads', tA, 0, 'saved');
check('보관한 순: 나중에 보관한 타래가 위', svA.threads.map(t => t.post.content).join('|') === '조용한 공개 글|사이트에서 쓴 첫 글', svA.threads.map(t => t.post.content));
svA = await call('apiSavedThreads', tA, 0, 'asc');
check('오래된 타래 순', svA.threads.map(t => t.post.content).join('|') === '조용한 공개 글|사이트에서 쓴 첫 글', svA.threads.map(t => t.post.content));
svA = await call('apiSavedThreads', tA, 0, 'desc');
check('최근 글 순', svA.threads.map(t => t.post.content).join('|') === '사이트에서 쓴 첫 글|조용한 공개 글', svA.threads.map(t => t.post.content));
svA = await call('apiSavedThreads', tA, 0, 'saved', 1);
check('구분으로 거르기', svA.total === 0 && svA.saved === 2);
// 답글로 보관해도 그 타래
const reply = await call('apiCreatePost', tA, '보관한 타래에 이어 쓴 답글', site1.id, 0, '');
check('답글 번호로 보관해도 같은 타래(겹치지 않음)', (await call('apiSaveThread', tA, reply.id, true)).rootId === site1.id && (await call('apiSavedThreads', tA, 0)).saved === 2);
// 첫 글을 지워도 남은 글로 보여 줌
await call('apiDeletePost', tA, site1.id);
svA = await call('apiSavedThreads', tA, 0, 'desc');
check('첫 글을 지우면 남은 글 중 먼저 쓴 글로', svA.threads[0].rootId === site1.id && svA.threads[0].post.content === '보관한 타래에 이어 쓴 답글' && svA.threads[0].count === 1, svA.threads[0]);
check('보관 해제', (await call('apiSaveThread', tB, e9id, false)).on === false && (await call('apiSavedThreads', tB, 0)).saved === 0);

// 6) 가져온 글 수
const cnt = await call('apiImportCount', tA);
check('가져온 글 수(전체·내 것)', cnt.posts === 6 && cnt.mine === 5, cnt);

// 7) 내가 가져온 글 지우기 → 홈에서도 빠짐
await call('apiClearMyImport', tA);
const after = (await call('apiTimeline', tB, 0)).posts.map(p => p.content);
check('지우면 홈에서도 빠짐(상대가 가져온 글은 남음)', JSON.stringify(after) === JSON.stringify(['보관한 타래에 이어 쓴 답글', '로타르에게 보낸 DM']), after);

// 8) 원글을 가져오지 않은 답글(미확인 게시물의 답글): 홈·구분 목록에서만 빠지고, 원글이 들어오면 나타남
// (7에서 지우면 로타르의 마스토돈 계정 연결도 풀리므로 먼저 다시 이어 둡니다)
await call('apiImportMastodon', tA, { actorUri: L }, [
  { uri: L + '/statuses/18', createdAt: D('2023-01-30T10:00:00Z'), content: '다시 가져온 글', replyUri: '', mentions: [], visibility: 'public' },
]);
await call('apiImportFinish', tA);
await call('apiImportMastodon', tB, { actorUri: E }, [
  { uri: E + '/statuses/20', createdAt: D('2023-02-01T10:00:00Z'), content: '원글 없는 멘션', replyUri: L + '/statuses/19', mentions: [L], visibility: 'public' },
  { uri: E + '/statuses/21', createdAt: D('2023-02-02T10:00:00Z'), content: '그 멘션에 이어 쓴 글', replyUri: E + '/statuses/20', mentions: [], visibility: 'public' },
]);
await call('apiImportFinish', tB);
const names = r => r.posts.map(p => p.content);
const home8 = names(await call('apiTimeline', tA, 0));
check('원글이 없는 답글은 홈에 없음', home8.indexOf('원글 없는 멘션') < 0, home8);
check('그 답글에 본인이 이어 쓴 글도 홈에 없음', home8.indexOf('그 멘션에 이어 쓴 글') < 0, home8);
check('첫 화면·구분 목록도 같은 기준', names(await call('apiBootstrap', tA, {})).indexOf('원글 없는 멘션') < 0 && names(await call('apiTimeline', tA, 0, 0)).indexOf('원글 없는 멘션') < 0);
const rep8 = (await call('apiUserPosts', tA, b.me.id, 0, null, 'reply')).posts.find(p => p.content === '원글 없는 멘션');
check('프로필 답글 탭에는 그대로', rep8 && rep8.orphan === true);
check('알림창에도 그대로', names(await call('apiNotifications', tA, 0)).indexOf('원글 없는 멘션') >= 0);
await call('apiImportMastodon', tA, { actorUri: L }, [
  { uri: L + '/statuses/19', createdAt: D('2023-01-31T10:00:00Z'), content: '나중에 가져온 원글', replyUri: '', mentions: [], visibility: 'public' },
]);
await call('apiImportFinish', tA);
const late8 = names(await call('apiTimeline', tA, 0));
check('원글을 가져오면 이어 쓴 글까지 홈에 나타남', late8.indexOf('원글 없는 멘션') >= 0 && late8.indexOf('그 멘션에 이어 쓴 글') >= 0 && late8.indexOf('나중에 가져온 원글') >= 0, late8);

// 9) 원글 없는 타래라도 다른 멤버가 답한 뒤의 글과 사이트에서 이어 쓴 글은 홈에 보임
await call('apiImportMastodon', tB, { actorUri: E }, [
  { uri: E + '/statuses/30', createdAt: D('2023-03-01T10:00:00Z'), content: '엘 하나', replyUri: X + '/statuses/1', mentions: [], visibility: 'public' },
  { uri: E + '/statuses/31', createdAt: D('2023-03-02T10:00:00Z'), content: '엘 둘', replyUri: E + '/statuses/30', mentions: [], visibility: 'public' },
  { uri: E + '/statuses/33', createdAt: D('2023-03-04T10:00:00Z'), content: '엘 넷', replyUri: L + '/statuses/32', mentions: [], visibility: 'public' },
  { uri: E + '/statuses/40', createdAt: D('2023-04-01T10:00:00Z'), content: '혼자 하나', replyUri: X + '/statuses/2', mentions: [], visibility: 'public' },
]);
await call('apiImportFinish', tB);
await call('apiImportMastodon', tA, { actorUri: L }, [
  { uri: L + '/statuses/32', createdAt: D('2023-03-03T10:00:00Z'), content: '로 셋', replyUri: E + '/statuses/31', mentions: [], visibility: 'public' },
]);
await call('apiImportFinish', tA);
const solo = (await call('apiUserPosts', tB, b.me.id, 0, null, 'reply')).posts.find(p => p.content === '혼자 하나');
await call('apiCreatePost', tB, '사이트에서 이어 쓴 글', solo.id, 0, '');
const home9 = names(await call('apiTimeline', tA, 0));
check('다른 멤버가 답하기 전까지만 숨김', ['엘 하나', '엘 둘', '혼자 하나'].every(w => home9.indexOf(w) < 0) && ['로 셋', '엘 넷'].every(w => home9.indexOf(w) >= 0), home9);
check('사이트에서 이어 쓴 글은 보임', home9.indexOf('사이트에서 이어 쓴 글') >= 0, home9);

const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
