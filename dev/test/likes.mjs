// 마음(♥)·알림창(가져온 글 포함, 쓴 시각 순)·답하지 않은 멘션 대기열·마스토돈 좋아요 가져오기(GitHub판)
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node likes.mjs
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
async function fails(fn, ...args) { try { await call(fn, ...args); return ''; } catch (e) { return e.message || 'err'; } }
async function pbkdf2(pw, saltB64, it) {
  const key = await wc.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return b64(new Uint8Array(await wc.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(saltB64, 'base64'), iterations: it }, key, 256)));
}
async function signup(handle, pw) {
  const salt = b64(wc.getRandomValues(new Uint8Array(16)));
  return call('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: await pbkdf2(pw, salt, 600000) });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

const a = await signup('lothar', 'pw-lothar-1');
const b = await signup('elena', 'pw-elena-1');
const tA = a.token, tB = b.token;
const bootA = await call('apiBootstrap', tA, {});
const meA = bootA.me, meB = (await call('apiBootstrap', tB, {})).me;
check('설정: 마음·대기열이 켜진 판', bootA.cfg.likes === true && bootA.cfg.unanswered === true, bootA.cfg);

// ── 1) 마음 ──
const p1 = await call('apiCreatePost', tA, '로타르의 글', 0, 0, '');
let r = await call('apiLike', tB, p1.id, true);
check('마음 찍기: 찍은 사람 목록', JSON.stringify(r.likes) === JSON.stringify([meB.id]), r);
r = await call('apiLike', tB, p1.id, true);
check('두 번 찍어도 한 번', JSON.stringify(r.likes) === JSON.stringify([meB.id]), r);
r = await call('apiLike', tA, p1.id, true);
check('여러 사람', r.likes.length === 2 && r.likes.indexOf(meA.id) >= 0 && r.likes.indexOf(meB.id) >= 0, r);
const seen = (await call('apiTimeline', tB, 0)).posts.find(p => p.id === p1.id);
check('상대에게도 보임(타임라인 글에 likes)', seen && seen.likes && seen.likes.length === 2, seen);
r = await call('apiLike', tB, p1.id, false);
check('마음 취소', JSON.stringify(r.likes) === JSON.stringify([meA.id]), r);
r = await call('apiLike', tA, p1.id, false);
check('모두 취소하면 빈 목록', r.likes.length === 0, r);
const seen2 = (await call('apiTimeline', tB, 0)).posts.find(p => p.id === p1.id);
check('마음이 없으면 likes 없음', seen2 && !seen2.likes, seen2);
check('없는 글에는 못 찍음', /찾을 수 없/.test(await fails('apiLike', tB, 999999, true)));
check('로그인하지 않으면 못 찍음', !!(await fails('apiLike', 'bad-token', p1.id, true)));
// 실시간: 마음은 고친 글로 상대에게 감
const boot = await call('apiBootstrap', tB, {});
await call('apiLike', tA, p1.id, true);
const poll = await call('apiPoll', tB, boot.lastId, boot.rev);
const upd = (poll.updated || []).find(p => p.id === p1.id);
check('실시간: 마음이 바뀐 글이 상대 화면에 감', upd && upd.likes && upd.likes[0] === meA.id, poll);

// ── 2) 대기열: 답글을 달면 빠짐 ──
const m1 = await call('apiCreatePost', tB, '@lothar 첫 번째 멘션', 0, 0, '');
await sleep(5);
const m2 = await call('apiCreatePost', tB, '@lothar 두 번째 멘션', 0, 0, '');
await sleep(5);
const m3 = await call('apiCreatePost', tB, '@lothar 세 번째 멘션', 0, 0, '');
let q = await call('apiUnanswered', tA, 0);
check('대기열: 받은 멘션 셋, 최근 것부터', JSON.stringify(q.posts.map(p => p.id)) === JSON.stringify([m3.id, m2.id, m1.id]) && q.total === 3, q);
check('엘레나 쪽 대기열은 비어 있음(자기 글은 빠짐)', (await call('apiUnanswered', tB, 0)).total === 0);
await sleep(5);
await call('apiCreatePost', tA, '@elena 답글', m1.id, 0, '');
q = await call('apiUnanswered', tA, 0);
check('같은 타래에 답글을 쓰면 그 멘션은 빠짐', q.posts.map(p => p.id).indexOf(m1.id) < 0 && q.total === 2, q);
// 엘레나가 그 타래에 또 멘션하면 다시 들어옴(내 답글보다 나중)
await sleep(5);
const m1b = await call('apiCreatePost', tB, '@lothar 이어서 묻기', m1.id, 0, '');
q = await call('apiUnanswered', tA, 0);
check('내 답글 뒤에 온 멘션은 다시 대기열에', q.posts[0].id === m1b.id && q.total === 3, q);

// ── 3) 마음을 찍으면 빠짐 ──
await call('apiLike', tA, m2.id, true);
q = await call('apiUnanswered', tA, 0);
check('마음을 찍은 멘션은 빠짐', q.posts.map(p => p.id).indexOf(m2.id) < 0 && q.total === 2, q);
await call('apiLike', tA, m2.id, false);
q = await call('apiUnanswered', tA, 0);
check('마음을 취소하면 다시 들어옴', q.posts.map(p => p.id).indexOf(m2.id) >= 0 && q.total === 3, q);
await call('apiLike', tB, m2.id, true);
check('상대가 찍은 마음은 상관없음', (await call('apiUnanswered', tA, 0)).total === 3);

// ── 4) ×로 빼기, 모두 비우기 ──
await call('apiMentionDone', tA, m3.id);
q = await call('apiUnanswered', tA, 0);
check('×: 대기열에서만 빠짐', q.posts.map(p => p.id).indexOf(m3.id) < 0 && q.total === 2, q);
const n1 = await call('apiNotifications', tA, 0);
check('×로 뺀 멘션도 알림창에는 남음', n1.posts.map(p => p.id).indexOf(m3.id) >= 0, n1.posts.map(p => p.id));
// 쪽 나누기(한 쪽 크기보다 많을 때)
const all = await call('apiMentionDoneAll', tA);
check('모두 비우기', all.ok && (await call('apiUnanswered', tA, 0)).total === 0, all);
check('비운 뒤에도 알림창은 그대로', (await call('apiNotifications', tA, 0)).posts.length === n1.posts.length);
await sleep(5);
const m4 = await call('apiCreatePost', tB, '@lothar 비운 뒤 새 멘션', 0, 0, '');
q = await call('apiUnanswered', tA, 0);
check('비운 뒤 새로 온 멘션은 들어옴', q.total === 1 && q.posts[0].id === m4.id, q);
// 글을 지우면 빠짐
await call('apiDeletePost', tB, m4.id);
check('지운 글은 빠짐', (await call('apiUnanswered', tA, 0)).total === 0);

// ── 5) 가져온 글: 알림창(쓴 시각 순)·대기열·좋아요 ──
const L = 'https://rp.social/users/lothar', E = 'https://rp.social/users/elena';
const D = s => Date.parse(s);
// 로타르가 먼저 가져오면서 엘레나 글(아직 없음)에 누른 좋아요도 보냄
await call('apiImportMastodon', tA, { actorUri: L }, [
  { uri: L + '/statuses/1', createdAt: D('2023-01-01T10:00:00Z'), content: '옛 혼잣말', replyUri: '', mentions: [], visibility: 'public' },
  { uri: L + '/statuses/2', createdAt: D('2023-01-03T10:00:00Z'), content: '@elena 옛 답장', replyUri: E + '/statuses/10', mentions: [E], visibility: 'public' },
]);
const likeA = await call('apiImportLikes', tA, [E + '/statuses/10', E + '/statuses/12', E + '/statuses/99', 'not-a-url', 3]);
check('좋아요 목록: 주소만 받음', likeA.saved === 3, likeA);
check('좋아요 목록: 너무 많으면 거절', !!(await fails('apiImportLikes', tA, new Array(1001).fill(E + '/statuses/x'))));
await call('apiImportFinish', tA);
await call('apiImportMastodon', tB, { actorUri: E }, [
  { uri: E + '/statuses/10', createdAt: D('2023-01-02T10:00:00Z'), content: '@lothar 옛 멘션 1', replyUri: L + '/statuses/1', mentions: [L], visibility: 'public' },
  { uri: E + '/statuses/11', createdAt: D('2023-01-05T10:00:00Z'), content: '@lothar 옛 멘션 2', replyUri: '', mentions: [L], visibility: 'public' },
  { uri: E + '/statuses/12', createdAt: D('2023-01-06T10:00:00Z'), content: '@lothar 옛 멘션 3', replyUri: '', mentions: [L], visibility: 'public' },
  { uri: E + '/statuses/13', createdAt: D('2023-01-07T10:00:00Z'), content: '@lothar 옛 멘션 4', replyUri: '', mentions: [L], visibility: 'public' },
]);
// 엘레나도 로타르의 옛 답장에 좋아요를 눌렀음
await call('apiImportLikes', tB, [L + '/statuses/2']);
await call('apiImportFinish', tB);

const n2 = await call('apiNotifications', tA, 0);
const words = n2.posts.map(p => p.content);
const firstArch = words.indexOf('@lothar 옛 멘션 4');
check('알림창: 가져온 멘션도 들어옴', ['@lothar 옛 멘션 1', '@lothar 옛 멘션 2', '@lothar 옛 멘션 3', '@lothar 옛 멘션 4'].every(w => words.indexOf(w) >= 0), words);
check('알림창: 쓴 시각 순(사이트 글이 위, 옛 멘션은 날짜 순서로 아래)', firstArch > 0 && JSON.stringify(words.slice(firstArch)) === JSON.stringify(['@lothar 옛 멘션 4', '@lothar 옛 멘션 3', '@lothar 옛 멘션 2', '@lothar 옛 멘션 1']), words);
const imp = t => n2.posts.find(p => p.content === t);
check('옛 멘션 1(내가 좋아요 누름) → 마음', imp('@lothar 옛 멘션 1').likes && imp('@lothar 옛 멘션 1').likes[0] === meA.id, imp('@lothar 옛 멘션 1'));
check('옛 멘션 3(좋아요 누름) → 마음, 상대가 나중에 가져와도 이어짐', (imp('@lothar 옛 멘션 3').likes || []).indexOf(meA.id) >= 0);
check('옛 멘션 4(누르지 않음) → 마음 없음', !imp('@lothar 옛 멘션 4').likes);
const tlA = await call('apiUserPosts', tB, meA.id, 0);
const oldReply = tlA.posts.find(p => p.content === '@elena 옛 답장');
check('상대 좋아요도 내 옛 글에 마음으로', oldReply && (oldReply.likes || []).indexOf(meB.id) >= 0, oldReply);

q = await call('apiUnanswered', tA, 0);
const qw = q.posts.map(p => p.content);
check('대기열: 좋아요 누르지 않은 옛 멘션이 들어옴', qw.indexOf('@lothar 옛 멘션 4') >= 0, qw);
check('대기열: 좋아요 누른 옛 멘션은 빠짐', qw.indexOf('@lothar 옛 멘션 3') < 0 && qw.indexOf('@lothar 옛 멘션 1') < 0, qw);
check('대기열: 같은 타래에 그 뒤 옛 답장을 쓴 멘션도 빠짐', qw.indexOf('@lothar 옛 멘션 1') < 0);
check('대기열: 옛 멘션 2는 남음', qw.indexOf('@lothar 옛 멘션 2') >= 0 && q.total === 2, q);
// 같은 좋아요 목록을 다시 보내도(다시 가져오기) 취소한 마음이 되살아나지 않음
await call('apiLike', tA, imp('@lothar 옛 멘션 1').id, false);
await call('apiImportFinish', tA);
const again = (await call('apiNotifications', tA, 0)).posts.find(p => p.content === '@lothar 옛 멘션 1');
check('들어간 좋아요는 한 번만(취소한 마음이 다시 생기지 않음)', !again.likes, again);
// 다음 쪽: 커서가 쓴 시각 기준
const pg1 = await call('apiNotifications', tA, 0);
check('알림 쪽 표시: 마지막 글 번호', pg1.cursor === pg1.posts[pg1.posts.length - 1].id || !pg1.hasMore, pg1);
const after = await call('apiNotifications', tA, n2.posts[firstArch].id);
check('커서 다음 쪽: 그보다 오래된 것만', JSON.stringify(after.posts.map(p => p.content)) === JSON.stringify(['@lothar 옛 멘션 3', '@lothar 옛 멘션 2', '@lothar 옛 멘션 1']), after.posts.map(p => p.content));
// 알림 삭제 기능과도 함께
await call('apiHideNotification', tA, imp('@lothar 옛 멘션 2').id);
check('가져온 알림도 삭제할 수 있음', (await call('apiNotifications', tA, 0)).posts.every(p => p.content !== '@lothar 옛 멘션 2'));
// 가져온 글에 사이트에서 답하면 대기열에서 빠짐
await call('apiCreatePost', tA, '@elena 이제야 답장', imp('@lothar 옛 멘션 4').id, 0, '');
q = await call('apiUnanswered', tA, 0);
check('가져온 멘션에 사이트에서 답하면 빠짐', q.posts.every(p => p.content !== '@lothar 옛 멘션 4'), q.posts.map(p => p.content));

const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} passed`);
process.exit(ok === results.length ? 0 : 1);
