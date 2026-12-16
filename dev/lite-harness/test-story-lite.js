// 리치 lite: 마음 · 답하지 않은 멘션 · 가져온 옛 멘션 알림 · likes.json · NPC · 장소·날짜 · 예약 글 · DM 당사자만
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const SRC = process.env.LITE_SRC || path.join(__dirname, '..', 'src');
const results = [];
const check = (name, cond, extra) => {
  results.push(!!cond);
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 400) : ''));
};
const INV = 'lychee-test-invite-2026';
const code = fs.readFileSync(path.join(SRC, 'Code.gs'), 'utf8')
  .replace("INVITE_CODE: 'change-me'", 'INVITE_CODE: ' + JSON.stringify(INV))
  .replace('MAX_ACCOUNTS: 2,', 'MAX_ACCOUNTS: 3,')
  .replace('PAGE_SIZE: 40,', 'PAGE_SIZE: 3,'); // 쪽 나누기 시험
const ctx = vm.createContext({ console, TextEncoder, crypto: globalThis.crypto, Buffer, setTimeout, BigInt });
vm.runInContext(fs.readFileSync(path.join(__dirname, 'mock-gas.js'), 'utf8'), ctx);
vm.runInContext(code, ctx);
require('./exec-reset')(ctx);
const M = ctx.__MOCK;
M.activeEmail = M.owner; ctx.setup(); M.activeEmail = '';
const J = x => JSON.parse(JSON.stringify(x));
const err = f => { try { f(); return ''; } catch (e) { return String(e.message || e); } };
const ids = r => r.posts.map(p => p.id);
const tick = () => { const t = Date.now(); while (Date.now() === t) { /* 다음 밀리초까지 */ } };
const allPages = (fn, tok) => { // 쪽을 넘기며 모두
  let out = [], cur = 0, guard = 0;
  do { const r = J(fn(tok, cur)); out = out.concat(r.posts); cur = r.cursor; if (!r.hasMore) break; } while (guard++ < 50);
  return out;
};

const A = ctx.apiSignup({ handle: 'lothar', password: 'pass-lothar', invite: INV }).token;
const B = ctx.apiSignup({ handle: 'elena', password: 'pass-elena', invite: INV }).token;
const C = ctx.apiSignup({ handle: 'mira', password: 'pass-mira', invite: INV }).token;
const bootA = J(ctx.apiBootstrap(A, {}));
const a = bootA.me.id, b = J(ctx.apiBootstrap(B, {})).me.id, c = J(ctx.apiBootstrap(C, {})).me.id;

// ── 0. 설정·시트 ──
const cfg = bootA.cfg;
check('설정: 마음·대기열·NPC·장소·날짜·예약 글 켜짐', cfg.likes && cfg.unanswered && cfg.npc && cfg.postEvent && cfg.schedule && cfg.edition === 'lite', cfg);
check('처음 화면: NPC 목록·예약 글 수', Array.isArray(bootA.npcs) && bootA.sched && bootA.sched.wait === 0 && bootA.sched.fail === 0, { npcs: bootA.npcs, sched: bootA.sched });
const head = name => ctx.ss_().getSheetByName(name).getRange(1, 1, 1, vm.runInContext('COLS', ctx)[name].length).getValues()[0];
check('Posts 머리글에 새 칸', ['likes', 'npc', 'npcEnc', 'npcTo', 'event'].every(k => head('Posts').includes(k)), head('Posts'));
check('처음에는 Npcs·Sched·ImportLikes 탭을 만들지 않음', !ctx.ss_().getSheetByName('Npcs') && !ctx.ss_().getSheetByName('Sched') && !ctx.ss_().getSheetByName('ImportLikes'));

// ── 1. 마음 ──
const root = ctx.apiCreatePost(A, '성문 앞에서', 0, 0, '');
let rev0 = J(ctx.apiPoll(A, root.id, -1)).rev;
let lk = J(ctx.apiLike(B, root.id, true));
check('마음 찍기', lk.likes.length === 1 && lk.likes[0] === b, lk);
const pollA = J(ctx.apiPoll(A, root.id, rev0));
const upd = (pollA.updated || []).find(p => p.id === root.id);
check('상대 화면에 바로(바뀐 글로)', upd && upd.likes && upd.likes[0] === b, pollA.updated);
check('같은 마음을 두 번 찍어도 하나', J(ctx.apiLike(B, root.id, true)).likes.length === 1);
lk = J(ctx.apiLike(C, root.id, true));
check('여러 명', lk.likes.join() === [b, c].sort((x, y) => x - y).join(), lk);
lk = J(ctx.apiLike(B, root.id, false));
check('마음 취소', lk.likes.join() === String(c), lk);
check('타래에도 마음', J(ctx.apiThread(A, root.id)).posts[0].likes.join() === String(c));
const gone = ctx.apiCreatePost(B, '지울 글', 0, 0, '');
ctx.apiDeletePost(B, gone.id);
check('지운 글에는 마음을 찍지 못함', /찾을 수 없/.test(err(() => ctx.apiLike(A, gone.id, true))));

// ── 2. 답하지 않은 멘션 ──
const m1 = ctx.apiCreatePost(B, '@lothar 기다리고 있어', 0, 0, '');
let q = J(ctx.apiUnanswered(A, 0));
check('받은 멘션이 대기열에', q.total >= 1 && ids(q).includes(m1.id), q);
tick();
ctx.apiCreatePost(A, '지금 갈게', m1.id, 0, '');
q = J(ctx.apiUnanswered(A, 0));
check('같은 타래에 답하면 빠짐', !allPages(ctx.apiUnanswered, A).some(p => p.id === m1.id), ids(q));
const m2 = ctx.apiCreatePost(B, '@lothar 두 번째', 0, 0, '');
check('새 멘션은 들어옴', allPages(ctx.apiUnanswered, A).some(p => p.id === m2.id));
ctx.apiLike(A, m2.id, true);
check('마음을 찍으면 빠짐', !allPages(ctx.apiUnanswered, A).some(p => p.id === m2.id));
const m3 = ctx.apiCreatePost(B, '@lothar 세 번째', 0, 0, '');
ctx.apiMentionDone(A, m3.id);
check('직접 빼면 빠짐(알림은 그대로)', !allPages(ctx.apiUnanswered, A).some(p => p.id === m3.id) && allPages(ctx.apiNotifications, A).some(p => p.id === m3.id));
const m4 = ctx.apiCreatePost(B, '@lothar @bot [1d6]', 0, 0, '');
const queue = allPages(ctx.apiUnanswered, A);
check('자동봇 답글은 대기열에 넣지 않음', m4.bot && queue.some(p => p.id === m4.id) && !queue.some(p => p.id === m4.bot.id), { q: queue.map(p => p.id), bot: m4.bot && m4.bot.id });
check('알림창에는 봇 답글도', allPages(ctx.apiNotifications, A).some(p => p.id === m4.bot.id));
ctx.apiCreatePost(B, '@lothar 네 번째', 0, 0, '');
ctx.apiCreatePost(B, '@lothar 다섯 번째', 0, 0, '');
ctx.apiCreatePost(B, '@lothar 여섯 번째', 0, 0, '');
q = J(ctx.apiUnanswered(A, 0));
check('쪽 나누기(3개씩)와 전체 수', q.posts.length === 3 && q.hasMore && q.total === allPages(ctx.apiUnanswered, A).length, { n: q.posts.length, total: q.total });
const r0 = J(ctx.apiMentionDoneAll(A));
check('모두 비우기', r0.n >= 3 && J(ctx.apiUnanswered(A, 0)).total === 0, r0);

// ── 3. 가져온 옛 멘션 · DM 당사자만 · likes.json ──
const L = 'https://masto.example/users/lothar', E = 'https://masto.example/users/elena', X = 'https://other.example/users/x';
ctx.apiImportMastodon(A, { actorUri: L }, [
  { uri: L + '/s/1', createdAt: 1700000000000, content: '옛 장면', replyUri: '', mentions: [], visibility: 'public' },
]);
ctx.apiImportMastodon(B, { actorUri: E }, [
  { uri: E + '/s/2', createdAt: 1700000100000, content: '엘레나의 답', replyUri: L + '/s/1', mentions: [L], visibility: 'public' },
  { uri: E + '/s/3', createdAt: 1700000200000, content: '둘만의 DM', replyUri: '', mentions: [L], visibility: 'direct' },
  { uri: E + '/s/4', createdAt: 1700000300000, content: '바깥 사람과 DM', replyUri: '', mentions: [X], visibility: 'direct' },
]);
ctx.apiImportLikes(A, [E + '/s/2', E + '/s/9', 'not-a-url']);
const fin = J(ctx.apiImportFinish(A));
const arch = J(ctx.apiExport(B)).posts.filter(p => p.imported);
const idOf = u => { const p = arch.find(x => x.sourceUri === u); return p && p.id; };
const s2 = idOf(E + '/s/2'), s3 = idOf(E + '/s/3'), s4 = idOf(E + '/s/4');
check('가져온 글 번호', s2 > 1000000 && s3 > 1000000 && s4 > 1000000, { s2, s3, s4, fin });
let nA = allPages(ctx.apiNotifications, A);
check('가져온 옛 멘션이 알림창에', nA.some(p => p.id === s2) && nA.some(p => p.id === s3), nA.map(p => p.id));
check('알림창은 쓴 시각 순(옛 글은 뒤에)', nA.every((p, i) => i === 0 || nA[i - 1].createdAt > p.createdAt || (nA[i - 1].createdAt === p.createdAt && nA[i - 1].id > p.id)) && nA[nA.length - 1].id === s2, nA.map(p => [p.id, p.createdAt]));
check('바깥 사람과 나눈 DM은 알림에 없음', !nA.some(p => p.id === s4));
const qA = allPages(ctx.apiUnanswered, A);
check('가져온 옛 멘션도 대기열에(likes.json으로 마음 찍은 글은 빼고)', qA.some(p => p.id === s3) && !qA.some(p => p.id === s2), qA.map(p => p.id));
check('likes.json → 가져온 글에 마음', (J(ctx.apiThread(A, s2)).posts.find(p => p.id === s2).likes || []).includes(a));
check('아직 가져오지 않은 글의 좋아요는 남겨 둠', ctx.ss_().getSheetByName('ImportLikes').getLastRow() === 2);
ctx.apiImportMastodon(B, { actorUri: E }, [{ uri: E + '/s/9', createdAt: 1700000400000, content: '나중에 가져온 글', replyUri: '', mentions: [], visibility: 'public' }]);
ctx.apiImportFinish(B);
const s9 = J(ctx.apiExport(B)).posts.find(p => p.sourceUri === E + '/s/9');
check('나중에 가져온 글에도 마음이 붙음', s9 && (s9.likes || []).includes(a), s9);
check('붙인 좋아요는 지움', ctx.ss_().getSheetByName('ImportLikes').getLastRow() <= 1 || ctx.ss_().getSheetByName('ImportLikes').getRange(2, 1).getValue() === '');
check('보관함 글에도 마음 찍기', J(ctx.apiLike(C, s2, true)).likes.includes(c));
// DM 당사자만
check('DM: 멘션된 멤버는 볼 수 있음', J(ctx.apiThread(A, s3)).posts.some(p => p.id === s3));
check('DM: 다른 멤버는 타래를 열 수 없음', /찾을 수 없/.test(err(() => ctx.apiThread(C, s3))));
check('바깥 사람과 나눈 DM: 가져온 사람만', J(ctx.apiThread(B, s4)).posts.length === 1 && /찾을 수 없/.test(err(() => ctx.apiThread(A, s4))));
check('DM: 마음·답글도 막힘', /찾을 수 없/.test(err(() => ctx.apiLike(C, s3, true))) && /없거나/.test(err(() => ctx.apiCreatePost(C, '끼어들기', s3, 0, ''))));
check('DM: 다른 멤버의 백업에도 빠짐', !J(ctx.apiExport(C)).posts.some(p => p.id === s3 || p.id === s4) && J(ctx.apiExport(A)).posts.some(p => p.id === s3) && !J(ctx.apiExport(A)).posts.some(p => p.id === s4));
const archC = J(ctx.apiArchive(C, 0, 'desc', 'all'));
const archA = J(ctx.apiArchive(A, 0, 'desc', 'all'));
check('DM: 보관함 목록에서도 당사자만', !archC.threads.some(t => t.rootId === s3 || t.rootId === s4) && archA.threads.some(t => t.rootId === s3) && !archA.threads.some(t => t.rootId === s4), { c: archC.threads.map(t => t.rootId), a: archA.threads.map(t => t.rootId) });
check('DM: 바뀐 글 알림(poll)에도 빠짐', (() => {
  const p = J(ctx.apiPoll(C, ctx.lastPostId_(), 0));
  return !p.resync ? !(p.updated || []).some(x => x.id === s3 || x.id === s4) : true;
})());
// 모두 삭제 뒤 새로 가져온 옛 멘션
ctx.apiClearNotifications(A);
check('알림 모두 삭제(가져온 글 포함)', J(ctx.apiNotifications(A, 0)).posts.length === 0);
ctx.apiImportMastodon(B, { actorUri: E }, [{ uri: E + '/s/5', createdAt: 1600000000000, content: '아주 옛 멘션', replyUri: '', mentions: [L], visibility: 'public' }]);
ctx.apiImportFinish(B);
nA = J(ctx.apiNotifications(A, 0));
check('모두 삭제한 뒤 새로 가져온 옛 멘션은 보임', nA.posts.length === 1 && nA.posts[0].content === '아주 옛 멘션', nA.posts.map(p => p.content));

// ── 4. NPC ──
let sv = J(ctx.apiSaveNpc(B, { name: '경비대장', handle: 'captain', color: '#aa3344', bio: '성문 경비' }));
const cap = sv.npc.id;
check('NPC 만들기', cap > 0 && sv.npcs.some(n => n.id === cap && n.name === '경비대장' && n.handle === 'captain'), sv);
check('NPC 아이디: 멤버·봇·다른 NPC와 겹치면 안 됨', /멤버가 사용 중/.test(err(() => ctx.apiSaveNpc(A, { name: 'x', handle: 'Lothar' }))) &&
  /자동봇/.test(err(() => ctx.apiSaveNpc(A, { name: 'x', handle: 'bot' }))) && /다른 NPC/.test(err(() => ctx.apiSaveNpc(A, { name: 'x', handle: 'CAPTAIN' }))));
check('봇 아이디를 NPC 아이디로 바꿀 수 없음', /NPC/.test(err(() => ctx.apiSaveBot(A, { handle: 'captain', name: '봇' }))));
check('처음 화면·poll에 NPC 목록', J(ctx.apiBootstrap(A, {})).npcs.some(n => n.id === cap));
const np = J(ctx.apiCreatePost(B, '멈춰라!', root.id, 0, '', null, { id: cap }));
check('NPC로 올린 글: 글쓴이는 NPC, 내 글 표시', np.userId === -1000 - cap && np.npc && np.npc.id === cap && np.npc.mine === true, np);
const thA = J(ctx.apiThread(A, root.id)).posts.find(p => p.id === np.id);
check('다른 멤버에게는 쓴 사람이 드러나지 않음', thA && thA.userId === -1000 - cap && !thA.npc.mine && !('_by' in thA) && JSON.stringify(thA).indexOf('"npcTo"') < 0, thA);
check('NPC 글은 쓴 멤버 프로필에 섞이지 않음', !J(ctx.apiUserPosts(A, b, 0)).posts.some(p => p.id === np.id));
const rep = J(ctx.apiCreatePost(A, '물러서지 않겠다', np.id, 0, ''));
check('NPC 글에 단 답글: 공개 멘션에 쓴 멤버가 없음', !rep.mentions.includes(b), rep.mentions);
check('답글 알림은 NPC 글을 쓴 멤버에게만', allPages(ctx.apiNotifications, B).some(p => p.id === rep.id) && !allPages(ctx.apiNotifications, C).some(p => p.id === rep.id));
check('쓴 멤버 화면에서는 멘션에 나', J(ctx.apiThread(B, root.id)).posts.find(p => p.id === rep.id).mentions.includes(b) && !J(ctx.apiThread(C, root.id)).posts.find(p => p.id === rep.id).mentions.includes(b));
const callNpc = J(ctx.apiCreatePost(C, '@captain 문을 열어 주세요', 0, 0, ''));
check('@NPC 멘션 알림은 NPC를 만든 멤버에게(타래에 그 NPC 글이 없을 때)', allPages(ctx.apiNotifications, B).some(p => p.id === callNpc.id) && !allPages(ctx.apiNotifications, A).some(p => p.id === callNpc.id));
sv = J(ctx.apiSaveNpc(A, { name: '왕', handle: 'king' }));
const king = sv.npc.id;
const kingPost = J(ctx.apiCreatePost(A, '짐이 왔노라', root.id, 0, '', null, { id: king }));
const callKing = J(ctx.apiCreatePost(C, '@king 폐하', root.id, 0, ''));
check('@NPC 멘션: 같은 타래에서 그 NPC로 마지막에 쓴 멤버에게', allPages(ctx.apiNotifications, A).some(p => p.id === callKing.id) && kingPost.npc.mine);
check('NPC 글 수정·삭제는 쓴 멤버만', /내 글만/.test(err(() => ctx.apiEditPost(A, np.id, '고침', ''))) && /내 글만/.test(err(() => ctx.apiDeletePost(A, np.id))) &&
  J(ctx.apiEditPost(B, np.id, '멈춰라!!', '')).content === '멈춰라!!');
const one = J(ctx.apiCreatePost(A, '지나가던 상인입니다', 0, 0, '', null, { name: '상인', color: '#123456' }));
check('이번 글만 쓴 NPC', one.userId === -1000000000 - one.id && one.npc.id === 0 && one.npc.name === '상인' && one.npc.color === '#123456' && one.npc.mine, one);
check('이번 글만 쓴 NPC도 다른 멤버에게 이름 그대로', J(ctx.apiThread(B, one.id)).posts[0].npc.name === '상인');
const au1 = J(ctx.apiSaveAu(A, { name: '학원물' })).id;
const auNpc = J(ctx.apiSaveNpc(A, { name: '교장', handle: 'principal', au: au1 })).npc.id;
check('구분 전용 NPC는 다른 구분의 글에 쓸 수 없음', /학원물/.test(err(() => ctx.apiCreatePost(A, '조회 시작', 0, 0, '', null, { id: auNpc }))) &&
  J(ctx.apiCreatePost(A, '조회 시작', 0, au1, '', null, { id: auNpc })).npc.id === auNpc);
ctx.apiSetPublic(B, np.id, true);
const pubNp = J(ctx.apiThread(B, np.id)).posts.find(p => p.id === np.id);
const pub = J(ctx.apiPublicPost(np.id + '-' + pubNp.pubKey));
check('공개 링크: NPC 이름으로, 쓴 멤버는 숨김', pub.author.displayName === '경비대장' && pub.author.handle === 'captain' && JSON.stringify(pub).indexOf('elena') < 0, pub.author);
ctx.apiDeleteNpc(B, cap);
check('NPC 지우기: 목록에는 지운 표시, 예전 글은 그대로', J(ctx.apiBootstrap(A, {})).npcs.find(n => n.id === cap).deleted === true && J(ctx.apiThread(A, root.id)).posts.some(p => p.id === np.id && p.npc.id === cap));
check('지운 NPC로는 못 올림', /없거나 삭제/.test(err(() => ctx.apiCreatePost(B, '또 왔다', 0, 0, '', null, { id: cap }))));

// ── 5. 장소·날짜 ──
const ev = J(ctx.apiCreatePost(A, '새 장면', 0, 0, '', null, null, { title: '첫 만남', place: '왕궁 정원', year: 1024, month: 3, day: 5 }));
check('타래 첫 글에 장소·날짜', ev.event && ev.event.place === '왕궁 정원' && ev.event.year === 1024 && ev.event.day === 5, ev.event);
check('다른 멤버 화면에도', J(ctx.apiThread(B, ev.id)).posts[0].event.title === '첫 만남');
const evr = J(ctx.apiCreatePost(B, '답글', ev.id, 0, '', null, null, { place: '무시' }));
check('답글에는 붙지 않음', !evr.event);
check('잘못된 날짜', /연도/.test(err(() => ctx.apiCreatePost(A, 'x', 0, 0, '', null, null, { month: 3 }))));
let ed = J(ctx.apiEditPost(A, ev.id, '새 장면(고침)', '', null, { place: '성벽', year: 1025 }));
check('수정에서 바꾸기', ed.event.place === '성벽' && ed.event.year === 1025 && !ed.event.title);
ed = J(ctx.apiEditPost(A, ev.id, '새 장면(다시)', ''));
check('보내지 않으면 그대로', ed.event && ed.event.place === '성벽' && J(ctx.apiThread(B, ev.id)).posts[0].event.place === '성벽');
ed = J(ctx.apiEditPost(A, ev.id, '새 장면(셋)', '', null, false));
check('false면 지움', !ed.event && !J(ctx.apiThread(B, ev.id)).posts[0].event);
const s1Id = idOf(L + '/s/1') || J(ctx.apiExport(A)).posts.find(p => p.sourceUri === L + '/s/1').id;
ed = J(ctx.apiEditPost(A, s1Id, '옛 장면', '', null, { place: '옛 성', year: 900 }));
check('가져온 타래 첫 글에도', ed.event && ed.event.place === '옛 성' && J(ctx.apiThread(C, s1Id)).posts.find(p => p.id === s1Id).event.year === 900);

// ── 6. 예약 글 ──
const shSched = () => ctx.ss_().getSheetByName('Sched');
const due = id => { // 예약 시각을 지난 것으로(시간이 흐른 것처럼)
  const sh = shSched();
  const vals = sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues();
  const i = vals.findIndex(r => Number(r[0]) === id);
  sh.getRange(i + 2, 3).setValue(Date.now() - 1000);
  ctx.PropertiesService.getScriptProperties().setProperty('SCHED_NEXT', String(Date.now() - 1000));
  ctx.CacheService.getScriptCache().put('sched_next', String(Date.now() - 1000), 600);
};
const trig = () => M.triggers.filter(t => t.getHandlerFunction() === 'runScheduledPosts');
check('1분이 안 되면 예약 불가', /1분 뒤/.test(err(() => ctx.apiSchedulePost(A, Date.now() + 10000, '너무 이름', 0, 0, ''))));
const at1 = Date.now() + 120000;
let sc = J(ctx.apiSchedulePost(A, at1, '예약 본문', 0, 0, '예약 CW', null, null, { place: '항구' }));
check('예약하기', sc.item.id > 0 && sc.item.content === '예약 본문' && sc.item.cw === '예약 CW' && sc.item.event.place === '항구' && sc.counts.wait === 1, sc);
check('시간 트리거를 그 시각으로', trig().length === 1 && trig()[0].at === at1, trig().map(t => t.at));
check('Sched 시트 본문은 암호문', String(shSched().getRange(2, 6).getValue()).indexOf('예약 본문') < 0);
check('내 예약 글 목록(남의 것은 안 보임)', J(ctx.apiScheduled(A)).items.length === 1 && J(ctx.apiScheduled(B)).items.length === 0);
check('남의 예약 글은 고치거나 취소 못 함', /찾을 수 없/.test(err(() => ctx.apiEditScheduled(B, sc.item.id, at1, 'x', ''))) && /찾을 수 없/.test(err(() => ctx.apiCancelScheduled(B, sc.item.id))));
const at2 = Date.now() + 300000;
let es = J(ctx.apiEditScheduled(A, sc.item.id, at2, '고친 예약 본문', ''));
check('예약 글 고치기(시각·본문)', es.item.content === '고친 예약 본문' && es.item.at === at2 && es.item.event.place === '항구' && trig().length === 1 && trig()[0].at === at2, { es, t: trig().map(t => t.at) });
check('처음 화면에 예약 글 수', J(ctx.apiBootstrap(A, {})).sched.wait === 1);
const lastBefore = ctx.lastPostId_();
due(sc.item.id);
ctx.runScheduledPosts();
const pubd = J(ctx.apiThread(B, lastBefore + 1)).posts[0];
check('때가 되면 트리거가 올림(장소·날짜 포함)', pubd && pubd.content === '고친 예약 본문' && pubd.userId === a && pubd.event.place === '항구', pubd);
check('올린 뒤 예약 목록·트리거 정리', J(ctx.apiScheduled(A)).items.length === 0 && trig().length === 0 && shSched().getLastRow() === 1);
// poll로 올리기(트리거가 늦을 때)
sc = J(ctx.apiSchedulePost(B, Date.now() + 120000, '화면이 올린 예약 글', root.id, 0, ''));
due(sc.item.id);
const before2 = ctx.lastPostId_();
const pl = J(ctx.apiPoll(C, before2, 0));
check('사이트를 연 화면이 확인할 때 때가 지난 예약 글을 올림', ctx.lastPostId_() === before2 + 1 && J(ctx.apiThread(C, before2 + 1)).posts.some(p => p.id === before2 + 1 && p.content === '화면이 올린 예약 글' && p.replyToId === root.id), { last: ctx.lastPostId_(), pl: Object.keys(pl) });
// 못 올림 → 새 글로 올리기
const parent = ctx.apiCreatePost(C, '곧 지울 글', 0, 0, '');
sc = J(ctx.apiSchedulePost(A, Date.now() + 120000, '지운 글에 단 예약 답글', parent.id, 0, ''));
ctx.apiDeletePost(C, parent.id);
due(sc.item.id);
ctx.runScheduledPosts();
let list = J(ctx.apiScheduled(A));
check('답글 대상이 지워졌으면 못 올림으로 남김', list.items.length === 1 && list.items[0].state === 'fail' && /답글을 달 글/.test(list.items[0].error) && list.counts.fail === 1, list);
check('poll에도 못 올린 수', J(ctx.apiPoll(A, ctx.lastPostId_(), 0)).sched.fail === 1);
check('못 올린 글을 다시 같은 대상에 올리면 오류', /답글을 달 글/.test(err(() => ctx.apiPublishScheduled(A, sc.item.id, false))));
const pn = J(ctx.apiPublishScheduled(A, sc.item.id, true));
check('새 글로 올리기', pn.post && pn.post.replyToId === 0 && pn.post.content === '지운 글에 단 예약 답글' && pn.counts.fail === 0 && pn.counts.wait === 0, pn);
// NPC 예약 + NPC 지움
const tmpNpc = J(ctx.apiSaveNpc(A, { name: '전령' })).npc.id;
sc = J(ctx.apiSchedulePost(A, Date.now() + 120000, '전령이 왔다', 0, 0, '', null, { id: tmpNpc }));
check('NPC 예약', sc.item.npc && sc.item.npc.id === tmpNpc);
const pnow = J(ctx.apiPublishScheduled(A, sc.item.id, false));
check('지금 올리기(NPC 그대로)', pnow.post.npc && pnow.post.npc.id === tmpNpc && pnow.post.npc.mine && pnow.post.userId === -1000 - tmpNpc, pnow.post);
sc = J(ctx.apiSchedulePost(A, Date.now() + 120000, '전령이 또 왔다', 0, 0, '', null, { id: tmpNpc }));
ctx.apiDeleteNpc(A, tmpNpc);
due(sc.item.id);
ctx.runScheduledPosts();
check('NPC가 지워졌으면 못 올림', J(ctx.apiScheduled(A)).items[0].state === 'fail');
check('예약 취소', J(ctx.apiCancelScheduled(A, sc.item.id)).counts.fail === 0 && J(ctx.apiScheduled(A)).items.length === 0);

// ── 7. 예전 시트(스키마 7)에서 올리기 ──
const posts = ctx.ss_().getSheetByName('Posts');
posts.getRange(1, 13, 1, 5).clearContent();
const archS = ctx.ss_().getSheetByName('Archive');
archS.getRange(1, 18, 1, 2).clearContent();
ctx.PropertiesService.getScriptProperties().setProperty('SCHEMA_V', '7');
ctx.CacheService.getScriptCache().remove('schema_v');
const afterUp = err(() => ctx.apiCreatePost(B, '업데이트 직후 열려 있던 화면에서', 0, 0, ''));
check('업데이트 직후(첫 화면을 다시 열기 전) 글 올리기도 됨', afterUp === '', afterUp);
check('업데이트 뒤 처음 열 때 새 칸 머리글을 붙임', head('Posts').slice(12).join() === 'likes,npc,npcEnc,npcTo,event' && head('Archive').slice(17).join() === 'likes,event', { p: head('Posts'), a: head('Archive') });

const fails = results.filter(x => !x).length;
console.log(`\n${results.length - fails}/${results.length} passed`);
process.exit(fails ? 1 : 0);
