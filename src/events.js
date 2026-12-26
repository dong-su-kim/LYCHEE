// 타래 첫 글의 장소·날짜(사건): 글 머리에 '장소 · 날짜'로 보이고, 연표 플러그인이 그 구분의 연표에 타래 참여자 기준으로 올립니다.
// posts.event에 암호화해 둡니다(글 본문과 같은 열쇠). 첫 글에만 붙습니다.
import { q, all } from './db.js';
import { enc, dec } from './crypto.js';
import { BOT_ID } from './bot.js';
import { hiddenFor } from './npcs.js';

const YEAR_MAX = 999999;
const line = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);

/**
 * 받은 값 검사. undefined·null: 그대로 둠(undefined 반환), false: 지움(null), 객체: 검사한 값(칸이 모두 비면 null)
 */
export function cleanEvent(v) {
  if (v === undefined || v === null) return undefined;
  if (v === false || typeof v !== 'object') return null;
  const title = line(v.title, 60);
  const place = line(v.place, 40);
  const era = line(v.era, 12);
  const hasYear = !(v.year === '' || v.year == null);
  const year = hasYear ? Number(v.year) : 0;
  if (hasYear && (!Number.isInteger(year) || Math.abs(year) > YEAR_MAX)) throw new Error('연도는 숫자로 입력해 주세요.');
  const month = Number(v.month) || 0;
  if (!Number.isInteger(month) || month < 0 || month > 12) throw new Error('월을 확인해 주세요.');
  const day = Number(v.day) || 0;
  if (!Number.isInteger(day) || day < 0 || day > 31) throw new Error('일을 확인해 주세요.');
  if ((month || day || era) && !hasYear) throw new Error('날짜를 적으려면 연도를 입력해 주세요.');
  if (day && !month) throw new Error('일을 적으려면 월도 골라 주세요.');
  if (!title && !place && !hasYear) return null;
  const out = { title, place, era, year: hasYear ? year : null, month, day };
  return out;
}
export function encEvent(env, ev, postId) { return ev ? enc(env, JSON.stringify(ev), 'post:' + postId + ':event') : ''; }
export async function decEvent(env, s, postId) {
  if (!s) return null;
  try { return JSON.parse(await dec(env, s, 'post:' + postId + ':event')) || null; } catch (e) { return null; }
}

/**
 * 연표용: 그 구분에서 장소·날짜가 있는 타래(연도가 있는 것). members: 타래에 글을 쓴 멤버(봇·NPC 글은 빼고)
 * excerpt: 첫 글 앞부분(CW 글은 경고 문구만)
 */
export async function threadEvents(env, au, viewerId, opts) {
  opts = opts || {};
  // au가 'all'이면 모든 구분(장소 보기의 '모든 구분'). places면 연도 없이 장소만 있는 타래도
  const every = au === 'all';
  const rows = (await all(env, `SELECT id, au, event, content, cw, created_at, imported, visibility, mentions, npc_to, user_id FROM posts WHERE ${every ? '' : 'au = ? AND '}event != '' AND deleted = 0 AND id = root_id ORDER BY id LIMIT 500`, ...(every ? [] : [Number(au) || 0])))
    .filter(r => !viewerId || !hiddenFor(r, viewerId)); // 남의 DM 타래는 빼고
  if (!rows.length) return [];
  const ids = rows.map(r => Number(r.id));
  const who = [];
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90);
    who.push(...await all(env, `SELECT DISTINCT root_id, user_id FROM posts WHERE root_id IN (${part.map(() => '?').join(',')}) AND deleted = 0 AND npc = 0 AND user_id > 0 AND user_id != ?`, ...part, BOT_ID));
  }
  const byRoot = new Map();
  who.forEach(r => { const k = Number(r.root_id); if (!byRoot.has(k)) byRoot.set(k, []); byRoot.get(k).push(Number(r.user_id)); });
  const out = [];
  for (const r of rows) {
    const id = Number(r.id);
    const ev = await decEvent(env, r.event, id);
    if (!ev) continue;
    if (opts.places ? !String(ev.place || '').trim() : ev.year == null) continue; // 연표: 연도가 있는 것, 장소 보기: 장소가 있는 것
    const cw = await dec(env, r.cw, 'post:' + id + ':cw');
    const body = cw ? '' : await dec(env, r.content, 'post:' + id);
    const first = String(body || '').replace(/\*\*|__/g, '').split('\n').map(s => s.trim()).find(Boolean) || '';
    out.push(Object.assign({ postId: id, au: Number(r.au) || 0, at: Number(r.created_at) || 0, members: (byRoot.get(id) || []).sort((a, b) => a - b),
      excerpt: cw ? '[CW] ' + cw : first.slice(0, 80) }, ev));
  }
  return out;
}

/** 글의 장소·날짜만 바꾸기(문장). 첫 글만 */
export function setEventStmt(env, postId, encd, rev) {
  return q(env, `UPDATE posts SET event = ?, rev = ${rev} WHERE id = ? AND id = root_id AND deleted = 0 RETURNING id`, encd, postId);
}
