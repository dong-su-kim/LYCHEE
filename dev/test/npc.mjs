// NPC로 글쓰기(GitHub판): 함께 쓰는 NPC·이번 글만 쓴 이름, 쓴 멤버 가리기, 수정·삭제는 쓴 사람만, 알림은 쓴 사람에게만
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node npc.mjs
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
const NPC_BASE = -1000, ONEOFF_BASE = -1000000000;

const a = await signup('lothar', 'pw-lothar-1');
const b = await signup('elena', 'pw-elena-1');
const tA = a.token, tB = b.token;
const bootA = await call('apiBootstrap', tA, {});
const bootB = await call('apiBootstrap', tB, {});
const meA = bootA.me, meB = bootB.me;
check('설정: NPC 켜짐, NPC 목록 빈 채로', bootA.cfg.npc === true && Array.isArray(bootA.npcs) && bootA.npcs.length === 0, bootA.cfg);
check('쓴 멤버를 묶어 볼 수 있는 표시(npcBy)를 보내지 않음', !('npcBy' in meA) && !('npcBy' in meB));
const au = (await call('apiSaveAu', tA, { name: '제국 AU' })).id;

// ── 1) NPC 만들기 ──
let r = await call('apiSaveNpc', tA, { name: '집사 한스', handle: 'hans', color: '#335577', bio: '라우에 가의 집사', avatarUrl: '' });
const hans = r.npc;
check('NPC 만들기', hans.id > 0 && r.npcs.length === 1 && r.npcs[0].name === '집사 한스' && r.npcs[0].handle === 'hans', r);
check('멤버 아이디와 겹치면 안 됨', /멤버가 사용 중/.test(await fails('apiSaveNpc', tB, { name: 'x', handle: 'Elena' })));
check('다른 NPC 아이디와 겹치면 안 됨', /다른 NPC/.test(await fails('apiSaveNpc', tB, { name: 'x', handle: 'HANS' })));
check('아이디 형식', /영문, 숫자/.test(await fails('apiSaveNpc', tB, { name: 'x', handle: '한스' })));
check('이름은 꼭', /이름을 입력/.test(await fails('apiSaveNpc', tB, { name: '  ', handle: '' })));
r = await call('apiSaveNpc', tB, { name: '황제', handle: '', au });
const emperor = r.npc;
check('상대도 NPC를 만들 수 있음(아이디 없이, 구분 전용)', emperor.au === au && emperor.handle === '' && r.npcs.length === 2);
const hans2 = await call('apiSaveNpc', tB, { id: hans.id, name: '집사 한스 (늙음)', handle: 'hans', color: '#335577', bio: '' });
check('누구나 NPC를 고칠 수 있음', hans2.npc.name === '집사 한스 (늙음)');
const botErr = await fails('apiSaveBot', tA, { handle: 'Hans', name: '봇', lists: [] });
check('NPC 아이디는 자동봇 아이디로도 못 씀', /NPC가 사용 중/.test(botErr), botErr);

// ── 2) NPC로 글쓰기 ──
const root = await call('apiCreatePost', tB, '엘레나의 타래 첫 글', 0, 0, '');
const np = await call('apiCreatePost', tA, '도련님, 손님이 오셨습니다.', root.id, 0, '', null, { id: hans.id });
check('NPC 글: 글쓴이가 NPC 번호', np.userId === NPC_BASE - hans.id && np.npc && np.npc.id === hans.id, np);
check('NPC 글: 쓴 사람에게만 npc.mine', np.npc.mine === true && !('by' in np.npc));
check('NPC 글: 쓴 멤버 번호(1)는 안 보냄', JSON.stringify(np).indexOf('"userId":' + meA.id) < 0, np);
let th = await call('apiThread', tB, root.id);
const seenB = th.posts.find(p => p.id === np.id);
check('상대가 볼 때도 NPC로(mine 없음)', seenB && seenB.userId === NPC_BASE - hans.id && !seenB.npc.mine && !('by' in seenB.npc), seenB);
const seenA = (await call('apiThread', tA, root.id)).posts.find(p => p.id === np.id);
check('쓴 사람이 다시 불러오면 npc.mine', seenA && seenA.npc.mine === true, seenA);
check('답글 알림: 원글 쓴 엘레나에게', (await call('apiNotifications', tB, 0)).posts.some(p => p.id === np.id));
// 프로필에는 안 나옴
const profA = await call('apiUserPosts', tB, meA.id, 0);
check('NPC 글은 쓴 멤버 프로필에 안 나옴', profA.posts.every(p => p.id !== np.id), profA.posts.map(p => p.id));
// 구분 전용 NPC를 다른 구분에서
check('구분 전용 NPC는 그 구분에서만', /제국 AU/.test(await fails('apiCreatePost', tA, '폐하의 말씀', 0, 0, '', null, { id: emperor.id })));
const ep = await call('apiCreatePost', tA, '짐이 왔노라', 0, au, '', null, { id: emperor.id });
check('그 구분에서는 됨(만든 사람이 아니어도)', ep.userId === NPC_BASE - emperor.id && ep.au === au);
// 이번 글만
const once = await call('apiCreatePost', tB, '지나가던 상인: 싸요 싸!', root.id, 0, '', null, { name: '지나가던 상인', color: '#aa7700', avatarUrl: '' });
check('이번 글만 쓴 이름', once.userId === ONEOFF_BASE - once.id && once.npc.id === 0 && once.npc.name === '지나가던 상인' && once.npc.color === '#aa7700', once);
check('이번 글만: 이미지 주소는 https만', /https/.test(await fails('apiCreatePost', tB, 'x', 0, 0, '', null, { name: '가', avatarUrl: 'http://x/y.png' })));
check('이번 글만: 이름은 꼭', /이름을 입력/.test(await fails('apiCreatePost', tB, 'x', 0, 0, '', null, { name: ' ' })));
th = await call('apiThread', tA, root.id);
const onceSeen = th.posts.find(p => p.id === once.id);
check('이번 글만 쓴 이름도 다시 불러올 때 그대로(암호화 저장, 남에게는 mine 없음)', onceSeen && onceSeen.npc.name === '지나가던 상인' && !onceSeen.npc.mine, onceSeen);

// ── 3) 수정·삭제는 쓴 사람만 ──
check('다른 멤버는 NPC 글 수정 불가', /내 글만/.test(await fails('apiEditPost', tB, np.id, '고침', '')));
const ed = await call('apiEditPost', tA, np.id, '도련님, 손님이 두 분 오셨습니다.', '');
check('쓴 사람은 수정 가능, 그대로 NPC', ed.userId === NPC_BASE - hans.id && ed.content.indexOf('두 분') >= 0, ed);
check('다른 멤버는 삭제 불가', !!(await fails('apiDeletePost', tB, np.id)));

// ── 4) 알림: NPC 글에 단 답글 → 쓴 멤버에게만 ──
await sleep(5);
const rep = await call('apiCreatePost', tB, '들여보내세요.', np.id, 0, '');
check('NPC 글에 단 답글 → 쓴 로타르에게 알림', (await call('apiNotifications', tA, 0)).posts.some(p => p.id === rep.id));
const repB = (await call('apiThread', tB, root.id)).posts.find(p => p.id === rep.id);
const repA = (await call('apiThread', tA, root.id)).posts.find(p => p.id === rep.id);
check('그 답글의 mentions: 엘레나(남)에게는 로타르가 안 보이고, 로타르에게만 보임', repB.mentions.indexOf(meA.id) < 0 && repA.mentions.indexOf(meA.id) >= 0, [repB.mentions, repA.mentions]);
check('답하지 않은 멘션에도', (await call('apiUnanswered', tA, 0)).posts.some(p => p.id === rep.id));
// @hans 멘션: 같은 타래에서 마지막으로 한스로 쓴 멤버(로타르)에게
await sleep(5);
const m1 = await call('apiCreatePost', tB, '@hans 차를 내오게', root.id, 0, '');
check('@NPC 멘션 → 그 타래에서 그 NPC로 쓴 멤버에게', (await call('apiNotifications', tA, 0)).posts.some(p => p.id === m1.id));
// 엘레나가 한스로 이어 쓰면 다음 @hans는 엘레나에게(자기 자신은 빠지므로, 로타르가 멘션)
await sleep(5);
await call('apiCreatePost', tB, '예, 곧 내오겠습니다.', m1.id, 0, '', null, { id: hans.id });
await sleep(5);
const m2 = await call('apiCreatePost', tA, '@hans 고맙네', root.id, 0, '');
check('마지막으로 한스로 쓴 엘레나에게', (await call('apiNotifications', tB, 0)).posts.some(p => p.id === m2.id));
check('로타르 자신에게는 안 감', !(await call('apiNotifications', tA, 0)).posts.some(p => p.id === m2.id));
// 새 타래에서 @hans → NPC를 만든 로타르에게
const m3 = await call('apiCreatePost', tB, '@hans 새 타래에서 부름', 0, 0, '');
check('그 타래에 한스 글이 없으면 NPC를 만든 멤버에게', (await call('apiNotifications', tA, 0)).posts.some(p => p.id === m3.id));
// 수정으로 @hans를 넣어도
const plain = await call('apiCreatePost', tB, '그냥 글', 0, 0, '');
await call('apiEditPost', tB, plain.id, '그냥 글 @hans', '');
check('수정해서 넣은 @NPC도 알림', (await call('apiNotifications', tA, 0)).posts.some(p => p.id === plain.id));

// NPC로 자동봇을 부르면, 봇 답글의 mentions에도 부른 멤버가 남에게 안 보임
const botCall = await call('apiCreatePost', tA, '@bot [1d6]', root.id, 0, '', null, { id: hans.id });
const botB = (await call('apiThread', tB, root.id)).posts.find(p => p.replyToId === botCall.id && p.userId === -1);
const botA = (await call('apiThread', tA, root.id)).posts.find(p => p.replyToId === botCall.id && p.userId === -1);
check('NPC로 부른 봇 답글: 남에게는 부른 멤버가 안 보이고, 부른 사람은 알림을 받음', botB && botB.mentions.indexOf(meA.id) < 0 && botA.mentions.indexOf(meA.id) >= 0
  && (await call('apiNotifications', tA, 0)).posts.some(p => p.id === botA.id), [botB && botB.mentions, botA && botA.mentions]);
// NPC 글에 답하며 자동봇을 부르면, 부른 사람이 받는 봇 답글(응답)에도 NPC를 쓴 멤버가 드러나지 않음
const botRe = await call('apiCreatePost', tB, '@bot [1d6]', np.id, 0, '');
check('NPC 글에 답하며 부른 봇 답글: 응답의 mentions에 NPC 쓴 멤버 없음', botRe.bot && botRe.bot.mentions.indexOf(meA.id) < 0 && botRe.mentions.indexOf(meA.id) < 0, botRe.bot && botRe.bot.mentions);
// 보관함의 '쓴 사람'에도 NPC로 쓴 멤버는 안 들어감
await call('apiSaveThread', tB, root.id, true);
const saved = await call('apiSavedThreads', tB, 0, 'saved');
check('보관함의 쓴 사람: NPC로만 쓴 멤버는 빠짐', saved.threads.length === 1 && saved.threads[0].userIds.indexOf(meA.id) >= 0 === (await call('apiThread', tB, root.id)).posts.some(p => p.userId === meA.id), saved.threads[0].userIds);

// ── 5) 실시간·목록 ──
const boot = await call('apiBootstrap', tB, {});
check('처음 받을 때 NPC 목록', boot.npcs.length === 2 && boot.npcs.some(n => n.name === '집사 한스 (늙음)'));
await call('apiSaveNpc', tA, { name: '하녀 마리', handle: 'marie' });
const poll = await call('apiPoll', tB, boot.lastId, boot.rev);
check('실시간: 새 NPC가 상대에게', (poll.npcs || []).some(n => n.name === '하녀 마리'), poll.npcs);
// 지우기
const del = await call('apiDeleteNpc', tB, hans.id);
check('NPC 지우기: 목록에서 deleted', del.npcs.find(n => n.id === hans.id).deleted === true);
check('지운 NPC로는 못 씀', /없거나 삭제/.test(await fails('apiCreatePost', tA, 'x', 0, 0, '', null, { id: hans.id })));
th = await call('apiThread', tA, root.id);
check('지운 NPC의 예전 글은 그대로', th.posts.some(p => p.userId === NPC_BASE - hans.id));
check('지운 NPC의 아이디는 다시 쓸 수 있음', (await call('apiSaveNpc', tA, { name: '새 한스', handle: 'hans' })).npc.handle === 'hans');

// ── 관리 계정에는 NPC 글을 쓴 멤버가 보임 ──
const adm = await call('apiAdminLogin', 'lychee-test-admin-key-2026');
const admPosts = (await call('apiAdminPosts', adm.token, 0, 0, false)).posts;
const admNpc = admPosts.find(p => p.id === np.id);
check('관리 계정: NPC 글을 쓴 멤버(npcWriter)', admNpc && admNpc.npcWriter === meA.id && admNpc.userId === NPC_BASE - hans.id, admNpc);

// ── 6) 공개 링크: NPC 이름으로 ──
const pub = await call('apiSetPublic', tA, ep.id, true).catch(e => ({ err: e.message }));
if (pub && pub.pubKey) {
  const pp = await call('apiPublicPost', `${ep.id}-${pub.pubKey}`).catch(e => ({ err: e.message }));
  check('공개 링크: 글쓴이는 NPC 이름', pp.author && pp.author.displayName === '황제', pp);
} else console.log('SKIP 공개 링크', pub);

const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} passed`);
process.exit(ok === results.length ? 0 : 1);
