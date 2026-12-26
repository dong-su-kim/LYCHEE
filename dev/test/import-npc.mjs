// 가져온 기록을 함께 쓰는 NPC의 글로 올리기(GitHub판): 쓴 사람 가리기, 구분 전용 NPC, 이미 가져온 글 바꾸기, DM
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node import-npc.mjs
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

const L = 'https://rp.social/users/lothar', E = 'https://rp.social/users/elena', N = 'https://rp.social/users/npc';
const D = s => Date.parse(s);
const fails = async f => { try { await f(); return ''; } catch (e) { return e.message; } };
const tA = (await signup('lothar', 'pw-lothar-1')).token, tB = (await signup('elena', 'pw-elena-1')).token;
const A = (await call('apiBootstrap', tA, {})).me.id, B = (await call('apiBootstrap', tB, {})).me.id;
const au = (await call('apiSaveAu', tA, { name: '구분1' }));
const auId = Number((au.au && au.au.id) || au.id || (au.aus && au.aus[0].id));
const n1 = (await call('apiSaveNpc', tA, { name: '상인', handle: 'merchant' })).npc;
const n2 = (await call('apiSaveNpc', tA, { name: '전용', au: auId })).npc;
const post = (u, n, at, content, o) => Object.assign({ uri: u + '/statuses/' + n, createdAt: D(at), content, replyUri: '', mentions: [], visibility: 'public' }, o);

// 1) NPC로 가져오기
const g1 = [post(N, 1, '2023-01-01T10:00:00Z', 'NPC 첫 글'), post(N, 3, '2023-01-03T10:00:00Z', 'NPC 이어 쓴 글', { replyUri: E + '/statuses/2', mentions: [E] })];
let r = await call('apiImportMastodon', tA, { actorUri: N, npc: { id: n1.id } }, g1);
check('NPC로 2개 들어감', r.added === 2 && r.skipped === 0, r);
await call('apiImportFinish', tA);
await call('apiImportMastodon', tB, { actorUri: E }, [post(E, 2, '2023-01-02T10:00:00Z', '엘레나의 답글', { replyUri: N + '/statuses/1', mentions: [N] })]);
await call('apiImportFinish', tB);
const rawB = await call('apiTimeline', tB, 0), rawA = await call('apiTimeline', tA, 0);
const get = (t, w) => t.posts.find(p => p.content === w);
check('글쓴이가 NPC', get(rawB, 'NPC 첫 글').userId === -1000 - n1.id && get(rawB, 'NPC 첫 글').npc.id === n1.id, get(rawB, 'NPC 첫 글'));
check('한 타래로 이어짐', new Set(rawB.posts.map(p => p.rootId)).size === 1 && rawB.posts.length === 3, rawB.posts.map(p => [p.content, p.rootId]));
check('다른 멤버에게 가져온 사람·원래 주소가 가지 않음', !get(rawB, 'NPC 첫 글').npc.mine && !get(rawB, 'NPC 첫 글').sourceUri && !get(rawB, '엘레나의 답글').mentions.includes(A), rawB.posts);
check('가져온 사람은 자기 글로 앎', get(rawA, 'NPC 첫 글').npc.mine === true && /statuses\/1$/.test(get(rawA, 'NPC 첫 글').sourceUri || ''));
check('NPC 글에 단 답글은 가져온 사람의 알림창에', (await call('apiNotifications', tA, 0)).posts.some(p => p.content === '엘레나의 답글' && p.mentions.includes(A)));
check('NPC 글의 멘션은 상대에게', get(rawB, 'NPC 이어 쓴 글').mentions.includes(B));
check('내 프로필에는 없음', (await call('apiUserPosts', tB, A, 0)).posts.length === 0);
const ar = await call('apiArchive', tB, 0, 'asc', 'all');
check('타래 목록의 쓴 사람도 NPC', ar.threads[0].userIds.includes(-1000 - n1.id) && !ar.threads[0].userIds.includes(A), ar.threads[0].userIds);
const ex = await call('apiExportPage', tB, null);
check('내보내기에도 드러나지 않음', !ex.posts.some(p => p.npc && (p.npc.mine || p.sourceUri || p.userId === A)));
r = await call('apiImportMastodon', tA, { actorUri: L, npc: { id: n1.id } }, g1);
check('다시 가져오면 건너뜀', r.added === 0 && r.skipped === 2 && r.moved === 0, r);
check('수정은 가져온 사람만', !(await fails(() => call('apiEditPost', tA, get(rawA, 'NPC 첫 글').id, 'NPC 첫 글 수정', ''))) && !!(await fails(() => call('apiEditPost', tB, get(rawA, 'NPC 첫 글').id, 'x', ''))));

// 2) 구분 전용·없는 NPC
check('구분 전용 NPC는 다른 구분에 못 씀', /구분에서 쓸 수 없습니다/.test(await fails(() => call('apiImportMastodon', tA, { actorUri: N, npc: { id: n2.id } }, [post(N, 20, '2023-03-01T10:00:00Z', 'x')]))));
r = await call('apiImportMastodon', tA, { actorUri: N, au: auId, npc: { id: n2.id } }, [post(N, 21, '2023-03-01T10:00:00Z', '전용 글')]);
check('맞는 구분이면 들어감', r.added === 1, r);
check('없는 NPC는 오류', !!(await fails(() => call('apiImportMastodon', tA, { actorUri: N, npc: { id: 999 } }, []))) && !!(await fails(() => call('apiImportMastodon', tA, { actorUri: N, npc: {} }, []))));

// 3) 이미 내 이름으로 가져온 글을 NPC로
const mine = [post(L, 1, '2023-04-01T10:00:00Z', '내 이름 글')];
await call('apiImportMastodon', tA, { actorUri: L }, mine);
r = await call('apiImportMastodon', tA, { actorUri: L, npc: { id: n1.id } }, mine);
check('켜지 않으면 그대로', r.skipped === 1 && r.moved === 0, r);
r = await call('apiImportMastodon', tB, { actorUri: E, npc: { id: n1.id }, npcMove: true }, mine);
check('남이 가져온 글은 바꾸지 않음', r.skipped === 1 && r.moved === 0, r);
r = await call('apiImportMastodon', tA, { actorUri: L, au: auId, npc: { id: n2.id }, npcMove: true }, mine);
check('구분 전용 NPC는 다른 구분의 글을 바꾸지 않음', r.skipped === 1 && r.moved === 0, r);
r = await call('apiImportMastodon', tA, { actorUri: L, npc: { id: n1.id }, npcMove: true }, mine);
await call('apiImportFinish', tA);
check('켜면 NPC로 바뀜', r.moved === 1 && get(await call('apiTimeline', tB, 0), '내 이름 글').npc.id === n1.id, r);

// 4) DM: 가져온 사람과 멘션된 멤버만, 답한 상대의 DM도 보임
await call('apiImportMastodon', tA, { actorUri: N, npc: { id: n1.id } }, [
  post(N, 30, '2023-05-01T10:00:00Z', 'NPC가 보낸 DM', { mentions: [E], visibility: 'direct' }), post(N, 31, '2023-05-03T10:00:00Z', '바깥 계정과의 DM', { mentions: ['https://o.social/users/x'], visibility: 'direct' })]);
await call('apiImportMastodon', tB, { actorUri: E }, [post(E, 31, '2023-05-02T10:00:00Z', '엘레나의 DM 답', { replyUri: N + '/statuses/30', mentions: [N], visibility: 'direct' })]);
await call('apiImportFinish', tB);
const dA = await call('apiTimeline', tA, 0), dB = await call('apiTimeline', tB, 0);
check('DM은 당사자끼리 보임', ['NPC가 보낸 DM', '엘레나의 DM 답'].every(w => get(dA, w) && get(dB, w)), [dA, dB].map(t => t.posts.map(p => p.content)));
check('바깥 계정과의 DM은 가져온 사람만', !!get(dA, '바깥 계정과의 DM') && !get(dB, '바깥 계정과의 DM'));

// 5) 지우고 내 이름으로 다시
await call('apiClearMyImport', tA);
check('원래 계정을 내 계정에 묶지 않음(그 사람이 자기 계정으로 가져올 수 있음)', !(await fails(() => call('apiImportMastodon', tB, { actorUri: N }, [post(N, 9, '2023-02-01T10:00:00Z', '본인이 가져온 글')]))));
r = await call('apiImportMastodon', tA, { actorUri: N }, g1).catch(e => ({ err: e.message }));
check('본인이 가져간 계정은 내 이름으로 못 가져옴(기존 규칙)', /이미 @elena/.test(r.err || ''), r);
r = await call('apiImportMastodon', tA, { actorUri: L }, mine);
await call('apiImportFinish', tA);
check('삭제 후 내 이름으로 다시 가져오면 내 글', r.added === 1 && get(await call('apiTimeline', tB, 0), '내 이름 글').userId === A, r);
console.log(results.filter(Boolean).length + ' / ' + results.length);
process.exit(results.every(Boolean) ? 0 : 1);
