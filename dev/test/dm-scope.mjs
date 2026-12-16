// 가져온 DM은 당사자에게만(세 사람): A가 B와 나눈 DM은 A·B만, 바깥 계정하고만 나눈 DM은 A만. C는 어떤 길로도 못 봄
// ACCOUNTS=3 ./reset.sh 로 띄운 뒤: node dm-scope.mjs
import { webcrypto as wc } from 'crypto';

const BASE = 'http://127.0.0.1:8787';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const b64 = u => Buffer.from(u).toString('base64');
async function raw(fn, ...args) { const r = await fetch(BASE + '/api', { method: 'POST', body: JSON.stringify({ fn, args }) }); return r.json(); }
async function call(fn, ...args) { const j = await raw(fn, ...args); if (!j.ok) throw new Error(j.error); return j.value; }
async function pbkdf2(pw, s, it) { const k = await wc.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']); return b64(new Uint8Array(await wc.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(s, 'base64'), iterations: it }, k, 256))); }
async function signup(h, pw) { const salt = b64(wc.getRandomValues(new Uint8Array(16))); return call('apiSignup', { handle: h, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: await pbkdf2(pw, salt, 600000) }); }
const D = s => Date.parse(s);
const seen = (txt, obj) => JSON.stringify(obj).includes(txt);

const tA = (await signup('lothar', 'pw-lothar-1')).token;
const tB = (await signup('elena', 'pw-elena-1')).token;
const tC = (await signup('mira', 'pw-mira-1')).token;
const L = 'https://rp.social/users/lothar', E = 'https://rp.social/users/elena', X = 'https://other.social/users/x';
// B도 마스토돈 계정을 가져와 두어야 A의 글의 @E가 B로 이어짐
await call('apiImportMastodon', tB, { actorUri: E }, [
  { uri: E + '/statuses/1', createdAt: D('2023-01-01T09:00:00Z'), content: '엘레나의 공개 글', replyUri: '', mentions: [], visibility: 'public' },
]);
await call('apiImportFinish', tB);
await call('apiImportMastodon', tA, { actorUri: L }, [
  { uri: L + '/statuses/1', createdAt: D('2023-01-02T10:00:00Z'), content: '공개 혼잣말', replyUri: '', mentions: [], visibility: 'public' },
  { uri: L + '/statuses/2', createdAt: D('2023-01-03T10:00:00Z'), content: 'AB 사이 DM', replyUri: '', mentions: [E], visibility: 'direct' },
  { uri: L + '/statuses/3', createdAt: D('2023-01-04T10:00:00Z'), content: '바깥 사람과만 DM', replyUri: '', mentions: [X], visibility: 'direct' },
]);
await call('apiImportFinish', tA);
const AB = 'AB 사이 DM', AX = '바깥 사람과만 DM';
const meA = (await call('apiBootstrap', tA, {})).me.id;
const abId = (await call('apiArchive', tA, 0, 'asc', 'all')).threads.map(t => t.post).find(p => p && p.content === AB).id;
const axId = (await call('apiArchive', tA, 0, 'asc', 'all')).threads.map(t => t.post).find(p => p && p.content === AX).id;

for (const [who, t] of [['A', tA], ['B', tB], ['C', tC]]) {
  const views = {
    boot: await call('apiBootstrap', t, {}), tl: await call('apiTimeline', t, 0), prof: await call('apiUserPosts', t, meA, 0),
    poll: await call('apiPoll', t, 0, 0), exp: await call('apiExportPage', t, null), arch: await call('apiArchive', t, 0, 'asc', 'all'),
    notif: await call('apiNotifications', t, 0),
  };
  const thAB = await raw('apiThread', t, abId), thAX = await raw('apiThread', t, axId);
  const sawAB = seen(AB, views) || (thAB.ok && seen(AB, thAB.value));
  const sawAX = seen(AX, views) || (thAX.ok && seen(AX, thAX.value));
  if (who === 'A') check('A(가져온 사람): AB DM과 바깥 DM 모두 봄', sawAB && thAX.ok && seen(AX, thAX.value));
  if (who === 'B') check('B(멘션된 당사자): AB DM은 보고(홈·알림), 바깥 DM은 못 봄', seen(AB, views.tl) && seen(AB, views.notif) && !sawAX, { tl: seen(AB, views.tl), notif: seen(AB, views.notif), ax: sawAX });
  if (who === 'C') check('C(제3자): 홈·프로필·동기화·내보내기·보관함·타래 어디서도 둘 다 못 봄', !sawAB && !sawAX, Object.fromEntries(Object.entries(views).map(([k, v]) => [k, seen(AB, v) || seen(AX, v)])));
}
// C가 번호로 건드려 보기
check('C: AB DM에 마음·답글·북마크·보관·장소 넣기 막힘', !(await raw('apiLike', tC, abId, true)).ok && !(await raw('apiCreatePost', tC, '끼어들기', abId, 0, '')).ok
  && !(await raw('apiBookmark', tC, abId, true)).ok && !(await raw('apiSaveThread', tC, abId, true)).ok && !(await raw('apiSetPostEvent', tC, abId, { place: 'x' })).ok);
check('B: AB DM에 답글은 됨', (await raw('apiCreatePost', tB, 'B의 답장', abId, 0, '')).ok);
await call('apiSaveThread', tB, abId, true);
const svB = await call('apiSavedThreads', tB, 0, 'saved');
check('B 보관함: AB DM 타래가 글 2개(DM+답장), 쓴 사람 A·B로', svB.threads.length === 1 && svB.threads[0].count === 2 && svB.threads[0].post.content === AB, svB.threads[0]);
check('B 보관함(가져온 글 목록)에도 AB DM', seen(AB, await call('apiArchive', tB, 0, 'asc', 'all')));
const thC = await raw('apiThread', tC, abId);
check('B가 단 답글(사이트 글)은 타래 첫 글이 안 보여도 C에게 원글 내용이 새지 않음', !thC.ok || !seen(AB, thC.value));

const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} passed`);
process.exit(ok === results.length ? 0 : 1);
