// 예약 글(GitHub판): 정한 시각에 작업용 Durable Object(Job)의 알람이 올립니다.
// 올릴 때 답글을 달 글이 지워졌거나 NPC가 없어졌으면 올리지 않고 '못 올림'으로 남겨, 쓴 사람에게 앱 알림을 보냅니다.
// 사진은 예약하는 순간 media_files.post_id = -예약번호로 붙여 두어 하루 정리 작업이 지우지 않습니다.
import { cleanText, cleanLine, CW_MAX, publicError } from './util.js';
import { q, first, all, batch, BUMP_REV, nextSeq, assertOpen } from './db.js';
import { enc, dec } from './crypto.js';
import { auth } from './accounts.js';
import { cleanMedia, trackedKeys, checkOwned, dropMedia } from './media.js';
import { cleanNpcPick } from './npcs.js';
import { cleanEvent } from './events.js';
import { createPost } from './posts.js';
import { makeCtx, afterWrite } from './context.js';
import { ensureSchema } from './schema.js';
import { notifyFromPlugin } from './notify.js';

export const SCHED_MAX = 100;            // 한 사람이 기다리게 둘 수 있는 예약 글
const MIN_AHEAD = 60 * 1000;             // 1분 뒤부터
const MAX_AHEAD = 366 * 24 * 3600 * 1000; // 1년 안
const PER_RUN = 5;                       // 알람 한 번에 올리는 글(데이터베이스 호출 한도 안에서)

export function schedStub(env) { return env.JOB.get(env.JOB.idFromName('job')); }

function cleanAt(at, env) {
  const t = Number(at) || 0;
  const now = Date.now();
  // 시험용(.dev.vars의 DEV_ALLOW_LOCAL과 DEV_SCHED_MIN_MS): 몇 초 뒤로도 예약
  const min = env && env.DEV_ALLOW_LOCAL && Number(env.DEV_SCHED_MIN_MS) > 0 ? Number(env.DEV_SCHED_MIN_MS) : MIN_AHEAD - 5000;
  if (!(t > now + min)) throw new Error('예약 시각은 지금부터 1분 뒤 이후로 정해 주세요.');
  if (t > now + MAX_AHEAD) throw new Error('예약은 1년 안으로만 할 수 있습니다.');
  return Math.round(t);
}
async function readData(env, r) {
  try { return JSON.parse(await dec(env, r.data, 'sched:' + r.id)) || {}; } catch (e) { return {}; }
}
async function publicItem(env, r) {
  const d = await readData(env, r);
  const out = {
    id: Number(r.id), at: Number(r.at), replyTo: Number(r.reply_to) || 0, au: Number(r.au) || 0,
    content: String(d.content || ''), cw: String(d.cw || ''), media: Array.isArray(d.media) ? d.media : [], state: String(r.state || 'wait'),
    createdAt: Number(r.created_at) || 0,
  };
  if (d.npc) out.npc = d.npc;
  if (d.event) out.event = d.event;
  if (r.error) out.error = String(r.error);
  return out;
}
const MY_SQL = "SELECT * FROM scheduled WHERE user_id = ? AND state != 'done' ORDER BY at, id";
/** 내 예약 글 수 { wait, fail } (처음 받을 때·실시간) */
export async function schedCounts(env, uid) {
  const rows = await all(env, "SELECT state, COUNT(*) AS n FROM scheduled WHERE user_id = ? GROUP BY state", uid);
  const out = { wait: 0, fail: 0 };
  rows.forEach(r => { if (r.state === 'fail') out.fail = Number(r.n); else out.wait += Number(r.n); });
  return out;
}

/** 알람을 이 시각(또는 더 이르게)으로. url: 알림에 쓸 사이트 주소 */
async function arm(c, at) {
  try { await schedStub(c.env).armSched(at, c.req && c.req.url ? String(c.req.url) : ''); } catch (e) { console.error('예약 알람', e && e.stack ? e.stack : e); }
}

/** 예약하기. 올리는 글과 같은 칸(본문·답글 대상·구분·CW·사진·NPC) */
export async function apiSchedulePost(c, token, at, content, replyToId, auIdArg, cw, mediaArg, npcArg, eventArg) {
  const env = c.env;
  at = cleanAt(at, env);
  content = cleanText(content, c.conf.maxPost, '글');
  const media = cleanMedia(mediaArg);
  if (!content.trim() && !media.length) throw new Error('내용을 입력해 주세요.');
  cw = cleanLine(cw, CW_MAX, 'CW 문구');
  const npc = cleanNpcPick(npcArg);
  replyToId = Number(replyToId) || 0;
  const event = replyToId ? null : cleanEvent(eventArg) || null;
  const me = await auth(c, token, th => [
    q(env, 'SELECT id, au, deleted FROM posts WHERE id = ?', replyToId),
    q(env, "SELECT COUNT(*) AS n FROM sessions s JOIN scheduled d ON d.user_id = s.user_id WHERE s.token_hash = ? AND d.state != 'done'", th),
    ...(npc && npc.id ? [q(env, 'SELECT id, deleted FROM npcs WHERE id = ?', npc.id)] : []),
  ]);
  const [prow, cnt, nrow] = c.extra;
  if (Number(cnt[0].n) >= SCHED_MAX) throw new Error(`예약 글은 ${SCHED_MAX}개까지 둘 수 있습니다.`);
  let au = Number(auIdArg) || 0;
  if (replyToId) {
    const r = prow[0];
    if (!r || Number(r.deleted)) throw new Error('답글을 달 글이 없거나 삭제되었습니다.');
    au = Number(r.au) || 0;
  }
  if (npc && npc.id && (!nrow[0] || Number(nrow[0].deleted))) throw new Error('고른 NPC가 없거나 삭제되었습니다. 다른 NPC를 골라 주세요.');
  const keys = await trackedKeys(env, media);
  if (keys.length) await checkOwned(env, keys, me.id, 0);
  await q(env, "INSERT OR IGNORE INTO counters (k, n) VALUES ('sched_seq', (SELECT IFNULL(MAX(id), 0) FROM scheduled))").run();
  const id = await nextSeq(env, 'sched_seq');
  const now = Date.now();
  const data = await enc(env, JSON.stringify({ content, cw, media, npc, event }), 'sched:' + id);
  const stmts = [q(env, 'INSERT INTO scheduled (id, user_id, at, reply_to, au, data, created_at, updated_at, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, \'wait\')', id, me.id, at, replyToId, au, data, now, now)];
  if (keys.length) stmts.push(q(env, `UPDATE media_files SET post_id = ? WHERE key IN (${keys.map(() => '?').join(',')}) AND user_id = ? AND post_id = 0`, -id, ...keys, me.id));
  await batch(env, stmts);
  await arm(c, at);
  return { item: await publicItem(env, { id, at, reply_to: replyToId, au, data, created_at: now, state: 'wait' }), counts: await schedCounts(env, me.id) };
}

/** 내 예약 글(기다리는 것·못 올린 것) */
export async function apiScheduled(c, token) {
  const me = await auth(c, token);
  const rows = await all(c.env, MY_SQL, me.id);
  const items = await Promise.all(rows.map(r => publicItem(c.env, r)));
  // 알람이 늦었으면(오래 쉰 뒤 등) 지금 한 번 깨웁니다
  if (rows.some(r => r.state === 'wait' && Number(r.at) < Date.now() - 60000)) await arm(c, Date.now());
  return { items, counts: await schedCounts(c.env, me.id) };
}

async function mine(c, token, id) {
  const me = await auth(c, token, [q(c.env, 'SELECT * FROM scheduled WHERE id = ?', Number(id) || 0)]);
  const r = c.extra[0][0];
  if (!r || Number(r.user_id) !== me.id || r.state === 'done') throw new Error('예약 글을 찾을 수 없습니다. 이미 올라갔거나 취소되었을 수 있습니다.');
  if (r.state === 'busy') throw new Error('지금 올리는 중인 예약 글입니다. 잠시 뒤 다시 확인해 주세요.');
  return { me, r };
}

/** 예약 글 고치기(시각·본문·CW). 못 올린 글을 고치면 다시 기다림으로 */
export async function apiEditScheduled(c, token, id, at, content, cw) {
  const env = c.env;
  const { me, r } = await mine(c, token, id);
  at = cleanAt(at, env);
  const d = await readData(env, r);
  content = cleanText(content, c.conf.maxPost, '글');
  if (!content.trim() && !(d.media || []).length) throw new Error('내용을 입력해 주세요.');
  cw = cleanLine(cw, CW_MAX, 'CW 문구');
  const data = await enc(env, JSON.stringify(Object.assign({}, d, { content, cw })), 'sched:' + r.id);
  const now = Date.now();
  const res = await q(env, "UPDATE scheduled SET at = ?, data = ?, updated_at = ?, state = 'wait', error = '' WHERE id = ? AND user_id = ? AND state IN ('wait', 'fail') RETURNING id", at, data, now, r.id, me.id).all();
  if (!(res.results || []).length) throw new Error('예약 글을 찾을 수 없습니다. 이미 올라갔거나 취소되었을 수 있습니다.');
  await arm(c, at);
  return { item: await publicItem(env, Object.assign({}, r, { at, data, state: 'wait', error: '' })), counts: await schedCounts(env, me.id) };
}

/** 예약 취소(붙여 둔 사진도 정리) */
export async function apiCancelScheduled(c, token, id) {
  const env = c.env;
  const { me, r } = await mine(c, token, id);
  const d = await readData(env, r);
  const res = await q(env, "DELETE FROM scheduled WHERE id = ? AND user_id = ? AND state IN ('wait', 'fail') RETURNING id", r.id, me.id).all();
  if (!(res.results || []).length) throw new Error('예약 글을 찾을 수 없습니다. 이미 올라갔거나 취소되었을 수 있습니다.');
  const keys = await trackedKeys(env, Array.isArray(d.media) ? d.media : []);
  if (keys.length) {
    await q(env, `UPDATE media_files SET post_id = 0 WHERE key IN (${keys.map(() => '?').join(',')}) AND post_id = ?`, ...keys, -Number(r.id)).run();
    await dropMedia(env, keys, c.ctx && c.ctx.waitUntil ? p => c.ctx.waitUntil(p) : undefined);
  }
  return { id: Number(r.id), counts: await schedCounts(env, me.id) };
}

/** 지금 올리기. asNew: 답글 대상이 지워졌을 때 새 타래로 */
export async function apiPublishScheduled(c, token, id, asNew) {
  const env = c.env;
  const { me, r } = await mine(c, token, id);
  const claim = await q(env, "UPDATE scheduled SET state = 'busy', updated_at = ? WHERE id = ? AND state IN ('wait', 'fail') RETURNING id", Date.now(), r.id).all();
  if (!(claim.results || []).length) throw new Error('예약 글을 찾을 수 없습니다. 이미 올라갔거나 취소되었을 수 있습니다.');
  const d = await readData(env, r);
  try {
    const post = await createPost(c, { token, mediaFrom: -Number(r.id) }, d.content, asNew ? 0 : Number(r.reply_to), Number(r.au), d.cw, d.media, d.npc, d.event || null);
    await q(env, 'DELETE FROM scheduled WHERE id = ?', r.id).run();
    return { post, counts: await schedCounts(env, me.id) };
  } catch (e) {
    await q(env, "UPDATE scheduled SET state = 'fail', error = ?, updated_at = ? WHERE id = ?", publicError('apiPublishScheduled', e), Date.now(), r.id).run();
    throw e;
  }
}

/** 알람: 때가 된 예약 글을 올립니다. 돌려주는 것: 다음 알람 시각(없으면 0) */
export async function runDue(env, ctx, url) {
  let rows;
  try { rows = await all(env, "SELECT * FROM scheduled WHERE state = 'wait' AND at <= ? ORDER BY at, id LIMIT ?", Date.now(), PER_RUN + 1); } catch (e) {
    if (!/no such table/i.test(String(e && e.message))) throw e;
    await ensureSchema(env);
    return 0;
  }
  try { await assertOpen(env); } catch (e) { return Date.now() + 15 * 60 * 1000; } // 사이트가 잠겨 있으면 15분 뒤에 다시
  for (const r of rows.slice(0, PER_RUN)) await publishDue(env, ctx, url, r);
  if (rows.length > PER_RUN) return Date.now() + 1000;
  const nx = await first(env, "SELECT MIN(at) AS at FROM scheduled WHERE state = 'wait'");
  return nx && nx.at ? Math.max(Number(nx.at), Date.now() + 1000) : 0;
}
async function publishDue(env, ctx, url, r) {
  const claim = await q(env, "UPDATE scheduled SET state = 'busy', updated_at = ? WHERE id = ? AND state = 'wait' RETURNING id", Date.now(), r.id).all();
  if (!(claim.results || []).length) return;
  const c = makeCtx({ url: url || 'https://localhost/' }, env, ctx);
  const d = await readData(env, r);
  try {
    await createPost(c, { uid: Number(r.user_id), mediaFrom: -Number(r.id) }, d.content, Number(r.reply_to), Number(r.au), d.cw, d.media, d.npc, d.event || null);
    await q(env, 'DELETE FROM scheduled WHERE id = ?', r.id).run();
  } catch (e) {
    const why = publicError('scheduled', e);
    const rev = await batch(env, [q(env, BUMP_REV), q(env, "UPDATE scheduled SET state = 'fail', error = ?, updated_at = ? WHERE id = ?", why, Date.now(), r.id)]);
    c.changed(Number(rev[0][0].n)); // 화면의 '예약 글' 수를 고치도록
    try { await notifyFromPlugin(c, 'sched', Number(r.user_id), '예약한 글을 올리지 못했습니다. ' + why, '#/scheduled'); } catch (e2) { console.error('예약 알림', e2); }
  } finally {
    if (c.rev) await afterWrite(c);
  }
}
