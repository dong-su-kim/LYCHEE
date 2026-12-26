// NPC: 회원이 아닌 이름으로 올리는 글(스토리 진행용). 멤버 모두 쓸 수 있습니다.
// 글에는 쓴 멤버가 그대로 남지만(수정·삭제는 쓴 사람만, 관리 계정·백업은 압니다), 화면에는 NPC로만 보입니다.
// - 함께 쓰는 NPC: 목록(npcs)에 올려 두고 누구나 골라 씀. 구분을 정해 두면 그 구분의 글에서만
// - 이번 글만: 그 글에만 쓰는 이름·이미지·색(글의 npc_enc에 암호화)
// NPC 글에 단 답글과 @NPC 멘션 알림은 그 NPC 글을 쓴 멤버에게만 갑니다.
import { HANDLE_RE, cleanLine, cleanText, cleanUrl, cleanColor } from './util.js';
import { q, all, batch, BUMP_REV, nextSeq, takeRate } from './db.js';
import { enc, dec } from './crypto.js';
import { auth } from './accounts.js';

export const NPC_BASE = -1000;          // 함께 쓰는 NPC n의 글쓴이 번호: -1000 - n
export const ONEOFF_BASE = -1000000000; // 이번 글만 쓴 이름: -1000000000 - 글 번호
export const NPC_MAX = 100;
export const NPCS_SQL = 'SELECT * FROM npcs ORDER BY id';
const NAME_MAX = 30;
const BIO_MAX = 300;

/**
 * 글 객체에 숨겨 두는 값(JSON으로 화면에 가지 않음): 쓴 멤버(_by), NPC 때문에 알림을 받는 멤버(_npcTo).
 * 화면으로 보내기 직전에 forViewer가 받는 사람에게만 npc.mine·mentions를 채웁니다.
 */
function hide(p, k, v) { Object.defineProperty(p, k, { value: v, enumerable: false, configurable: true, writable: true }); }
export function hiddenRecipients(p, list) { hide(p, '_npcTo', list); }
/** NPC로 가져온 글의 원래 주소: 계정이 드러나므로 가져온 멤버에게만 보냅니다 */
export function hiddenSource(p, uri) { hide(p, '_src', uri); }
/** 받는 사람(c.me)에 맞추기: 내가 쓴 NPC 글이면 npc.mine, 내가 NPC 알림을 받는 글이면 mentions에 나를 */
export function forViewer(c, posts) {
  const me = c && c.me ? Number(c.me.id) : 0;
  if (!me || !posts) return posts;
  for (const p of posts) {
    if (!p) continue;
    if (p.npc && p._by === me) {
      p.npc.mine = true;
      if (p._src) p.sourceUri = p._src;
    }
    if (p._npcTo && p._npcTo.indexOf(me) >= 0 && p.mentions && p.mentions.indexOf(me) < 0) p.mentions = p.mentions.concat(me).sort((a, b) => a - b);
  }
  return posts;
}

async function readData(env, r) {
  try { return JSON.parse(await dec(env, r.data, 'npc:' + r.id)) || {}; } catch (e) { return {}; }
}
/** 화면으로 보내는 NPC 목록(지운 NPC도 예전 글을 그리려고 이름만 함께) */
export async function publicNpcs(env, rows) {
  return Promise.all((rows || []).map(async r => {
    const d = await readData(env, r);
    const out = { id: Number(r.id), au: Number(r.au) || 0, handle: String(r.handle || ''), name: String(d.name || 'NPC'), avatarUrl: String(d.avatarUrl || ''), color: String(d.color || '#7a7f8c'), bio: String(d.bio || '') };
    if (Number(r.deleted)) out.deleted = true;
    return out;
  }));
}

/** 글을 쓸 때 고른 NPC: { id } 또는 이번 글만 { name, avatarUrl, color }. 없으면 null */
export function cleanNpcPick(v) {
  if (!v || typeof v !== 'object') return null;
  const id = Number(v.id) || 0;
  if (id > 0) return { id };
  const name = cleanLine(v.name, NAME_MAX, 'NPC 이름').trim();
  if (!name) throw new Error('NPC 이름을 입력해 주세요.');
  return { id: 0, name, avatarUrl: cleanUrl(v.avatarUrl), color: cleanColor(v.color) || '#7a7f8c' };
}
export function encOneOff(env, o, postId) {
  return enc(env, JSON.stringify({ name: o.name, avatarUrl: o.avatarUrl, color: o.color }), 'post:' + postId + ':npc');
}

/** rowToPost: NPC 글이면 글쓴이를 NPC로 바꿉니다(쓴 멤버 번호는 보내지 않음) */
export async function npcPost(env, r, p) {
  const npc = Number(r.npc) || 0;
  if (!npc) return;
  hide(p, '_by', Number(r.user_id));
  if (npc > 0) {
    p.userId = NPC_BASE - npc;
    p.npc = { id: npc };
    return;
  }
  let d = {};
  try { d = JSON.parse(await dec(env, r.npc_enc, 'post:' + p.id + ':npc')) || {}; } catch (e) { d = {}; }
  p.userId = ONEOFF_BASE - p.id;
  p.npc = { id: 0, name: String(d.name || 'NPC'), avatarUrl: String(d.avatarUrl || ''), color: String(d.color || '#7a7f8c') };
}

const MENTION_TOKEN = /(^|[^A-Za-z0-9_])@([A-Za-z0-9_]{2,20})/g;
/** 글 속 @NPC(사람·봇 아이디와 겹치면 사람이 먼저) → 받을 멤버: 같은 타래에서 그 NPC로 가장 최근에 쓴 멤버, 없으면 NPC를 만든 멤버 */
export async function npcMentionUids(env, content, npcRows, rootId, users, botHandle) {
  if (!npcRows || !npcRows.length || String(content || '').indexOf('@') < 0) return [];
  const taken = new Set((users || []).map(u => String(u.handle).toLowerCase()).concat(botHandle ? [String(botHandle).toLowerCase()] : []));
  const live = new Map(npcRows.filter(r => !Number(r.deleted) && r.handle_lc).map(r => [String(r.handle_lc), r]));
  const hit = new Map();
  let m;
  MENTION_TOKEN.lastIndex = 0;
  while ((m = MENTION_TOKEN.exec(content))) {
    const h = m[2].toLowerCase();
    if (taken.has(h) || !live.has(h)) continue;
    const r = live.get(h);
    hit.set(Number(r.id), r);
  }
  if (!hit.size) return [];
  const ids = [...hit.keys()];
  const last = rootId ? await all(env, `SELECT npc, user_id FROM posts WHERE root_id = ? AND npc IN (${ids.map(() => '?').join(',')}) AND deleted = 0 ORDER BY created_at DESC, id DESC`, rootId, ...ids) : [];
  const out = new Set();
  ids.forEach(id => {
    const row = last.find(x => Number(x.npc) === id);
    const uid = row ? Number(row.user_id) : Number(hit.get(id).created_by);
    if (uid > 0) out.add(uid);
  });
  return [...out];
}

/** 글을 쓸 때: 고른 NPC를 쓸 수 없으면 오류. 구분이 맞지 않으면 { au: 그 NPC의 구분 } */
export function npcUseProblem(pick, npcRows, au) {
  if (!pick || !pick.id) return null;
  const r = (npcRows || []).find(x => Number(x.id) === pick.id);
  if (!r || Number(r.deleted)) throw new Error('고른 NPC가 없거나 삭제되었습니다. 다른 NPC를 골라 주세요.');
  const nau = Number(r.au) || 0;
  return nau && nau !== (Number(au) || 0) ? { au: nau } : null;
}

/** NPC 만들기·고치기(멤버 누구나). form: { id?, name, handle, avatarUrl, color, bio, au } */
export async function apiSaveNpc(c, token, form) {
  form = form || {};
  const env = c.env;
  const me = await auth(c, token, [q(env, NPCS_SQL), q(env, "SELECT v FROM meta WHERE k = 'bot_handle'"), q(env, 'SELECT id FROM aus WHERE deleted = 0')]);
  await takeRate(env, 'npc_' + me.id, 60, 600);
  const id = Number(form.id) || 0;
  const name = cleanLine(form.name, NAME_MAX, 'NPC 이름').trim();
  if (!name) throw new Error('NPC 이름을 입력해 주세요.');
  const handle = String(form.handle == null ? '' : form.handle).trim().replace(/^@/, '');
  if (handle && !HANDLE_RE.test(handle)) throw new Error('NPC 아이디는 영문, 숫자, _를 사용해 2~20자로 정해 주세요. 비워 두면 멘션할 수 없는 NPC가 됩니다.');
  const lc = handle.toLowerCase();
  const [rows, botRow, auRows] = c.extra;
  if (lc) {
    if (c.users.some(u => String(u.handle).toLowerCase() === lc)) throw new Error('@' + handle + ' 은(는) 멤버가 사용 중인 아이디입니다.');
    if (lc === String((botRow[0] && botRow[0].v) || 'bot').toLowerCase()) throw new Error('@' + handle + ' 은(는) 자동봇 아이디입니다.');
    if (rows.some(r => !Number(r.deleted) && Number(r.id) !== id && String(r.handle_lc) === lc)) throw new Error('@' + handle + ' 은(는) 다른 NPC가 사용 중인 아이디입니다.');
  }
  const au = Number(form.au) || 0;
  if (au && !auRows.some(r => Number(r.id) === au)) throw new Error('존재하지 않는 구분입니다.');
  const data = { name, avatarUrl: cleanUrl(form.avatarUrl), color: cleanColor(form.color) || '#7a7f8c', bio: cleanText(form.bio, BIO_MAX, 'NPC 소개') };
  const now = Date.now();
  let nid = id;
  let res;
  if (id) {
    const r = rows.find(x => Number(x.id) === id);
    if (!r || Number(r.deleted)) throw new Error('없거나 삭제된 NPC입니다.');
    res = await batch(env, [
      q(env, BUMP_REV),
      q(env, 'UPDATE npcs SET au = ?, handle = ?, handle_lc = ?, data = ?, updated_at = ? WHERE id = ?', au, handle, lc, await enc(env, JSON.stringify(data), 'npc:' + id), now, id),
    ]);
  } else {
    if (rows.filter(r => !Number(r.deleted)).length >= NPC_MAX) throw new Error(`NPC는 ${NPC_MAX}명까지 만들 수 있습니다.`);
    // 예전 판에서 올라온 사이트는 번호표가 없을 수 있어 먼저 만들어 둡니다
    await q(env, "INSERT OR IGNORE INTO counters (k, n) VALUES ('npc_seq', (SELECT IFNULL(MAX(id), 0) FROM npcs))").run();
    nid = await nextSeq(env, 'npc_seq');
    res = await batch(env, [
      q(env, BUMP_REV),
      q(env, 'INSERT INTO npcs (id, au, handle, handle_lc, data, created_by, created_at, updated_at, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)',
        nid, au, handle, lc, await enc(env, JSON.stringify(data), 'npc:' + nid), me.id, now, now),
    ]);
  }
  c.changed(Number(res[0][0].n));
  return { npc: Object.assign({ id: nid, au, handle }, data), npcs: await publicNpcs(env, await all(env, NPCS_SQL)) };
}

/** NPC 지우기: 목록에서만 빠지고, 이미 올린 글은 그 이름 그대로 남습니다 */
export async function apiDeleteNpc(c, token, npcId) {
  const env = c.env;
  npcId = Number(npcId) || 0;
  await auth(c, token);
  const res = await batch(env, [q(env, BUMP_REV), q(env, 'UPDATE npcs SET deleted = 1, handle_lc = \'\', updated_at = ? WHERE id = ? AND deleted = 0 RETURNING id', Date.now(), npcId)]);
  if (!res[1].length) throw new Error('없거나 이미 삭제된 NPC입니다.');
  c.changed(Number(res[0][0].n));
  return { id: npcId, npcs: await publicNpcs(env, await all(env, NPCS_SQL)) };
}

/**
 * 가져온 DM('멘션한 사람만' 공개)은 당사자에게만 보냅니다: 가져온 사람과 그 글에서 멘션된 멤버(npc_to: NPC 글에 단 답글이면 그 NPC 글을 쓴 멤버).
 * 바깥 계정하고만 나눈 DM은 가져온 사람만 봅니다
 */
export function hiddenFor(r, uid) {
  if (Number(r.imported) !== 1 || String(r.visibility || '') !== 'direct') return false;
  uid = Number(uid);
  return Number(r.user_id) !== uid && (String(r.mentions || '') + String(r.npc_to || '')).indexOf(',' + uid + ',') < 0;
}
/** SQL 조건(a: 'p.' 같은 앞붙임). ? 두 개 모두 보는 멤버 번호 */
// (번호는 정수로 바꿔 붙임: 자바스크립트 숫자가 실수로 넘어가면 ',2.0,'이 되어 찾지 못함)
export const VISIBLE_SQL = a => `NOT (${a}imported = 1 AND IFNULL(${a}visibility, '') = 'direct' AND ${a}user_id != ? AND instr(${a}mentions || ${a}npc_to, ',' || CAST(? AS INTEGER) || ',') = 0)`;
