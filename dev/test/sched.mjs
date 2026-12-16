// 예약 글(GitHub판): 정한 시각에 올라감(작업용 Durable Object 알람), 고치기·취소·지금 올리기, 원글이 지워지면 못 올림
// 빈 DB로 띄운 서버(./reset.sh, .dev.vars의 DEV_SCHED_MIN_MS=3000)에 대고 돌립니다: node sched.mjs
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
async function waitFor(fn, ms) { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(500); } return null; }

const a = await signup('lothar', 'pw-lothar-1');
const b = await signup('elena', 'pw-elena-1');
const tA = a.token, tB = b.token;
const boot = await call('apiBootstrap', tA, {});
check('설정: 예약 켜짐, 예약 수 0', boot.cfg.schedule === true && boot.sched && boot.sched.wait === 0 && boot.sched.fail === 0, [boot.cfg.schedule, boot.sched]);
const au = (await call('apiSaveAu', tA, { name: '제국 AU' })).id;

// ── 1) 시각 검사 ──
check('지난 시각은 안 됨', /1분 뒤/.test(await fails('apiSchedulePost', tA, Date.now() - 1000, '글', 0, 0, '')));
check('1년이 넘으면 안 됨', /1년/.test(await fails('apiSchedulePost', tA, Date.now() + 400 * 86400e3, '글', 0, 0, '')));
check('빈 글은 안 됨', /내용을 입력/.test(await fails('apiSchedulePost', tA, Date.now() + 3600e3, '   ', 0, 0, '')));

// ── 2) 예약 → 목록 → 고치기 ──
let r = await call('apiSchedulePost', tA, Date.now() + 3600e3, '한 시간 뒤의 글', 0, au, '스포일러');
check('예약하기', r.item.id > 0 && r.item.state === 'wait' && r.item.au === au && r.item.cw === '스포일러' && r.counts.wait === 1, r);
const later = r.item;
let list = await call('apiScheduled', tA);
check('내 예약 목록', list.items.length === 1 && list.items[0].content === '한 시간 뒤의 글', list);
check('상대 목록에는 없음', (await call('apiScheduled', tB)).items.length === 0);
check('상대는 고칠 수 없음', /찾을 수 없/.test(await fails('apiEditScheduled', tB, later.id, Date.now() + 7200e3, '남의 예약', '')));
r = await call('apiEditScheduled', tA, later.id, Date.now() + 7200e3, '두 시간 뒤로 미룬 글', '');
check('고치기(시각·본문·CW)', r.item.content === '두 시간 뒤로 미룬 글' && r.item.cw === '' && r.item.at > Date.now() + 7000e3, r.item);
check('예약 글은 아직 타임라인에 없음', (await call('apiTimeline', tB, 0)).posts.every(p => p.content.indexOf('미룬 글') < 0));
check('처음 받을 때 예약 수', (await call('apiBootstrap', tA, {})).sched.wait === 1);

// ── 3) 정한 시각에 올라감 ──
const root = await call('apiCreatePost', tB, '엘레나의 타래', 0, 0, '');
r = await call('apiSchedulePost', tA, Date.now() + 4000, '@elena 몇 초 뒤의 답글', root.id, 0, '');
const soon = r.item;
check('답글 예약: 구분은 원글을 따름', soon.replyTo === root.id && soon.au === 0);
const posted = await waitFor(async () => (await call('apiThread', tB, root.id)).posts.find(p => p.content === '@elena 몇 초 뒤의 답글'), 25000);
check('정한 시각에 답글로 올라감', posted && posted.replyToId === root.id && posted.userId === (await call('apiBootstrap', tA, {})).me.id, posted);
check('올라간 예약 글은 목록에서 빠짐', (await call('apiScheduled', tA)).items.every(x => x.id !== soon.id));
check('멘션 알림도 감', (await call('apiNotifications', tB, 0)).posts.some(p => posted && p.id === posted.id));

// ── 4) NPC로 예약 ──
const hans = (await call('apiSaveNpc', tA, { name: '집사 한스', handle: 'hans' })).npc;
await call('apiSchedulePost', tA, Date.now() + 3500, '예약된 NPC 대사', 0, 0, '', null, { id: hans.id });
const npcPost = await waitFor(async () => (await call('apiTimeline', tB, 0)).posts.find(p => p.content === '예약된 NPC 대사'), 25000);
check('NPC로 예약한 글도 NPC로 올라감', npcPost && npcPost.userId === -1000 - hans.id, npcPost);

// ── 5) 원글이 지워지면 못 올림 → 새 글로 올리기 ──
const root2 = await call('apiCreatePost', tB, '곧 지워질 글', 0, 0, '');
r = await call('apiSchedulePost', tA, Date.now() + 3500, '지워진 글에 단 답글', root2.id, 0, '');
const orphan = r.item;
await call('apiDeletePost', tB, root2.id);
const failed = await waitFor(async () => (await call('apiScheduled', tA)).items.find(x => x.id === orphan.id && x.state === 'fail'), 25000);
check('원글이 지워지면 못 올림(까닭과 함께)', failed && /삭제/.test(failed.error || ''), failed);
check('못 올린 수', (await call('apiScheduled', tA)).counts.fail === 1);
check('그대로 지금 올리기도 실패', /삭제/.test(await fails('apiPublishScheduled', tA, orphan.id, false)));
r = await call('apiPublishScheduled', tA, orphan.id, true);
check('새 글로 올리기', r.post.replyToId === 0 && r.post.content === '지워진 글에 단 답글' && r.counts.fail === 0, r);

// ── 6) 지금 올리기·취소 ──
r = await call('apiPublishScheduled', tA, later.id, false);
check('지금 올리기: 그 구분으로 바로 올라감', r.post.au === au && r.post.content === '두 시간 뒤로 미룬 글', r.post);
check('이미 올린 예약은 다시 못 올림', /찾을 수 없/.test(await fails('apiPublishScheduled', tA, later.id, false)));
r = await call('apiSchedulePost', tA, Date.now() + 3600e3, '취소할 글', 0, 0, '');
const c1 = await call('apiCancelScheduled', tA, r.item.id);
check('취소', c1.counts.wait === 0 && (await call('apiScheduled', tA)).items.length === 0, c1);
check('취소한 예약은 다시 취소 못 함', /찾을 수 없/.test(await fails('apiCancelScheduled', tA, r.item.id)));
// 고친 뒤 실패에서 다시 기다림으로
r = await call('apiSchedulePost', tA, Date.now() + 3500, '다시 지워질 원글에 답', (await call('apiCreatePost', tB, '원글2', 0, 0, '')).id, 0, '');
const f2 = r.item;
await call('apiDeletePost', tB, f2.replyTo);
await waitFor(async () => (await call('apiScheduled', tA)).items.find(x => x.id === f2.id && x.state === 'fail'), 25000);
r = await call('apiEditScheduled', tA, f2.id, Date.now() + 3600e3, '고친 글', '');
check('못 올린 글을 고치면 다시 기다림', r.item.state === 'wait' && !r.item.error && r.counts.fail === 0 && r.counts.wait === 1, r);
await call('apiCancelScheduled', tA, f2.id);

const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} passed`);
process.exit(ok === results.length ? 0 : 1);
