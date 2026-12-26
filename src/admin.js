// 관리 계정(긴급 조치용, GitHub판)
//
// 배포 설정의 비밀값 ADMIN_KEY로만 들어갑니다(사이트 화면에서는 만들거나 없앨 수 없음). 두 사람의 계정 수에 들지 않고 글을 쓸 수 없습니다.
// 할 수 있는 일: 모든 글·타래 읽기, 글 숨기기·다시 보이기·삭제, 계정마다 임시 비밀번호 만들기·모든 기기에서 로그아웃, 사이트 잠그기,
// 사이트 설정(사이트 이름·로고·기본 꾸미기, 사이트 주소, 이미지 저장 위치, 자동 백업, 플러그인 켜기·끄기. index.js의 apiAdminSite).
// 두 사람에게는 관리 계정이 있다는 것만 알립니다(설정 → 계정). 조치 기록은 남기지 않습니다.
//
// 로그인: 관리 키는 16자 이상의 긴 값이라 브라우저에서 늘려 섞지 않고 https로 보내고, 서버는 SHA-256끼리 비교합니다.
// 세션은 sessions 표에 user_id 0으로 두고, 토큰 해시에 키의 지문을 섞습니다. 그래서 ADMIN_KEY를 바꾸거나 지우면 관리 로그인이 바로 끊기고,
// 관리 토큰으로는 두 사람의 기능(글쓰기 등)을 부를 수 없습니다(계정 목록에 0번이 없음).
// 숨긴 글은 posts.deleted = 2: 두 사람의 목록·타래·알림에서는 지운 글처럼 빠지고, 내용은 그대로 남아 다시 보이게 할 수 있습니다.
import { authErr } from './util.js';
import { searchStatusFrom } from './search.js';
import { searchStub } from './job.js';
import { q, first, batch, takeRate, clearRateStmt, clientIp, BUMP_REV, REV_NOW, setMetaStmt } from './db.js';
import { sha256, sha256Hex, hex, randomBytes, sameBytes, utf8 } from './crypto.js';
import { readUsers, publicUsers, pwRecord } from './accounts.js';
import { rowToPost, afterCursor, clearPostStmts } from './posts.js';
import { liveAusStmt, publicAus } from './aus.js';
import { BOT_META_SQL, botFromRows, publicBot } from './bot.js';
import { dropPostMedia } from './media.js';

const ADMIN_HOURS = 12;   // 관리 로그인 유지 시간
const ADMIN_PAGE = 30;    // 글 목록 한 번에
const HIDDEN = 2;         // posts.deleted: 0 보임, 1 지움, 2 관리 계정이 숨김
const later = c => (c.ctx && typeof c.ctx.waitUntil === 'function' ? p => c.ctx.waitUntil(p) : null);

/** 관리 계정을 쓸 수 없는 까닭(없으면 '') */
export function adminIssue(env) {
  const k = String((env && env.ADMIN_KEY) || '').trim();
  const where = 'Cloudflare 대시보드의 이 Worker → Settings → Variables and Secrets에서 비밀값(Secret) ADMIN_KEY를 16자 이상으로 넣어 주세요.';
  if (!k) return '관리 계정이 꺼져 있습니다. ' + where;
  if (k.length < 16 || /^change[-_ ]?me/i.test(k)) return '관리 키(ADMIN_KEY)가 예시값이거나 16자보다 짧아 관리 계정을 막아 두었습니다. ' + where;
  return '';
}
export function adminOn(env) { return !adminIssue(env); }

async function sessionHash(env, token) {
  const fp = await sha256Hex('lychee-admin-key:' + String(env.ADMIN_KEY).trim());
  return sha256Hex('admin:' + fp + ':' + token);
}

/** 관리 토큰 확인. 아니면 로그인 화면으로(AUTH) */
export async function adminAuth(c, token, extra) {
  if (adminIssue(c.env) || typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) throw authErr();
  const th = await sessionHash(c.env, token);
  const [sess, ...rest] = await batch(c.env, [q(c.env, 'SELECT expires_at FROM sessions WHERE token_hash = ? AND user_id = 0', th), ...(extra || [])]);
  if (!sess[0] || Number(sess[0].expires_at) < Date.now()) throw authErr();
  c.adminHash = th;
  c.adminExpires = Number(sess[0].expires_at);
  c.extra = rest;
}

export async function apiAdminLogin(c, key) {
  const env = c.env;
  const issue = adminIssue(env);
  if (issue) throw new Error(issue);
  // 한 곳에서 15분에 5번, 전체 1시간에 30번
  const ipKey = 'admin_ip:' + clientIp(c);
  await takeRate(env, ipKey, 5, 900);
  await takeRate(env, 'admin_all', 30, 3600);
  const want = await sha256(utf8(String(env.ADMIN_KEY).trim()));
  const got = await sha256(utf8(String(key == null ? '' : key).trim().slice(0, 1000)));
  if (!sameBytes(want, got)) throw new Error('관리 키가 맞지 않습니다.');
  const token = hex(randomBytes(32));
  const now = Date.now();
  const exp = now + ADMIN_HOURS * 3600e3;
  await batch(env, [
    q(env, 'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, 0, ?, ?)', await sessionHash(env, token), now, exp),
    clearRateStmt(env, ipKey),
  ]);
  return { token, expiresAt: exp };
}

export async function apiAdminLogout(c, token) {
  if (adminIssue(c.env) || typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return true;
  await q(c.env, 'DELETE FROM sessions WHERE token_hash = ? AND user_id = 0', await sessionHash(c.env, token)).run();
  return true;
}

/** 관리 화면 첫 자료: 계정(로그인한 기기 수·임시 비밀번호 여부), 구분·봇 이름, 잠금, 글 수 */
export async function apiAdminState(c, token) {
  const env = c.env;
  await adminAuth(c, token, [
    q(env, 'SELECT user_id, COUNT(*) AS n, MAX(created_at) AS last FROM sessions WHERE user_id > 0 AND expires_at > ? GROUP BY user_id', Date.now()),
    q(env, "SELECT k FROM meta WHERE k LIKE 'pw_temp:%'"),
    q(env, "SELECT n FROM counters WHERE k = 'site_lock'"),
    q(env, 'SELECT SUM(deleted = 0) AS shown, SUM(deleted = ?) AS hidden FROM posts', HIDDEN),
    liveAusStmt(env),
    q(env, BOT_META_SQL),
    q(env, "SELECT v FROM meta WHERE k = 'sidx'"),
  ]);
  const [sess, temps, lock, cnt, aus, botRows, sidx] = c.extra;
  const bySess = new Map(sess.map(r => [Number(r.user_id), r]));
  const temp = new Set(temps.map(r => Number(String(r.k).slice(8))));
  const [users, ausOut, bot] = await Promise.all([publicUsers(env, await readUsers(env)), publicAus(env, aus), botFromRows(env, botRows)]);
  return {
    users: users.map(u => Object.assign(u, {
      sessions: Number((bySess.get(u.id) || {}).n) || 0,
      lastLogin: Number((bySess.get(u.id) || {}).last) || 0,
      pwTemp: temp.has(u.id),
    })),
    aus: ausOut, bot: publicBot(bot),
    locked: Number((lock[0] || {}).n) || 0,
    counts: { posts: Number((cnt[0] || {}).shown) || 0, hidden: Number((cnt[0] || {}).hidden) || 0 },
    search: searchStatusFrom(sidx[0]),
    cfg: { title: c.conf.title, pwIt: c.conf.pwIterations },
    expiresAt: c.adminExpires,
  };
}

/** 관리 화면용 글: 숨긴 글도 내용을 풀어 보여 주고 hidden 표시 */
async function adminPost(env, r) {
  const hidden = Number(r.deleted) === HIDDEN;
  const p = await rowToPost(env, hidden ? Object.assign({}, r, { deleted: 0 }) : r);
  p.hidden = hidden;
  if (r.visibility) p.visibility = String(r.visibility);
  if (Number(r.npc)) p.npcWriter = Number(r.user_id); // 관리 계정에는 NPC 글을 쓴 멤버도
  return p;
}
const adminPosts = (env, rows) => Promise.all(rows.map(r => adminPost(env, r)));

/** 모든 글(지운 글 빼고, 숨긴 글·가져온 글 포함), 쓴 시각 순. userId: 쓴 사람만, onlyHidden: 숨긴 글만 */
export async function apiAdminPosts(c, token, beforeId, userId, onlyHidden) {
  const env = c.env;
  const cur = afterCursor(beforeId);
  const uid = Number(userId) || 0; // 0이면 모두, 자동봇은 -1
  const byUser = Number.isInteger(uid) && uid !== 0;
  await adminAuth(c, token, [q(env, `SELECT * FROM posts WHERE ${onlyHidden ? 'deleted = ' + HIDDEN : 'deleted != 1'}${byUser ? ' AND user_id = ?' : ''}${cur.sql}
    ORDER BY created_at DESC, id DESC LIMIT ?`, ...(byUser ? [uid] : []), ...cur.args, ADMIN_PAGE + 1)]);
  const rows = c.extra[0];
  const posts = await adminPosts(env, rows.slice(0, ADMIN_PAGE));
  return { posts, hasMore: rows.length > ADMIN_PAGE, cursor: posts.length ? posts[posts.length - 1].id : 0 };
}

/** 타래 하나(숨긴 글 포함). 지운 글은 아래에 남은 답글이 있을 때만 자리로 남깁니다 */
export async function apiAdminThread(c, token, postId) {
  const env = c.env;
  postId = Number(postId) || 0;
  await adminAuth(c, token, [q(env, 'SELECT * FROM posts WHERE root_id = (SELECT root_id FROM posts WHERE id = ?) ORDER BY created_at, id', postId)]);
  const rows = c.extra[0];
  const focus = rows.find(r => Number(r.id) === postId);
  if (!focus) throw new Error('글을 찾을 수 없습니다.');
  const gone = r => Number(r.deleted) === 1;
  const parentOf = new Map(rows.map(r => [Number(r.id), Number(r.reply_to) || 0]));
  const needed = new Set();
  rows.forEach(r => {
    if (gone(r)) return;
    for (let up = parentOf.get(Number(r.id)), guard = 0; up && !needed.has(up) && guard < 10000; up = parentOf.get(up), guard++) needed.add(up);
  });
  const posts = await adminPosts(env, rows.filter(r => !gone(r) || needed.has(Number(r.id))));
  return { rootId: Number(focus.root_id) || postId, focusId: postId, posts };
}

/** 글 숨기기(on) / 다시 보이기 */
export async function apiAdminHide(c, token, postId, on) {
  const env = c.env;
  postId = Number(postId) || 0;
  await adminAuth(c, token, [q(env, 'SELECT * FROM posts WHERE id = ?', postId)]);
  const r = c.extra[0][0];
  if (!r || Number(r.deleted) === 1) throw new Error('글을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.');
  const from = Number(r.deleted);
  const to = on ? HIDDEN : 0;
  if (from !== to) {
    const res = await batch(env, [q(env, BUMP_REV), q(env, `UPDATE posts SET deleted = ?, rev = ${REV_NOW} WHERE id = ? AND deleted = ?`, to, postId, from)]);
    c.changed(Number(res[0][0].n));
  }
  return adminPost(env, Object.assign({}, r, { deleted: to }));
}

/** 글 삭제(되돌릴 수 없음). 두 사람이 지울 때와 같이 비웁니다(답글이 달렸으면 '삭제된 글' 자리만) */
export async function apiAdminDelete(c, token, postId) {
  const env = c.env;
  postId = Number(postId) || 0;
  await adminAuth(c, token, [q(env, 'SELECT id, media, deleted FROM posts WHERE id = ?', postId)]);
  const r = c.extra[0][0];
  if (!r || Number(r.deleted) === 1) return { id: postId, deleted: true };
  const hadMedia = !!r.media;
  const res = await batch(env, [q(env, BUMP_REV), ...clearPostStmts(env, postId, hadMedia)]);
  if (hadMedia) await dropPostMedia(env, [postId], later(c));
  c.changed(Number(res[0][0].n));
  return { id: postId, deleted: true };
}

/**
 * 임시 비밀번호: 관리 화면의 브라우저가 만든 비밀번호의 증명값({ salt, it, proof })만 받습니다(서버는 비밀번호를 모름).
 * 그 계정은 모든 기기에서 로그아웃되고, 다음 로그인 때 새 비밀번호로 바꾸라는 안내가 뜹니다(바꾸면 사라짐)
 */
export async function apiAdminResetPassword(c, token, userId, next) {
  const env = c.env;
  userId = Number(userId) || 0;
  await adminAuth(c, token, [q(env, 'SELECT id, handle, handle_lc FROM users WHERE id = ?', userId)]);
  const u = c.extra[0][0];
  if (!u || userId <= 0) throw new Error('계정을 찾을 수 없습니다.');
  const rec = await pwRecord(c, next, '임시 비밀번호');
  const lc = String(u.handle_lc);
  const pre = 'login:' + lc + '|';
  await batch(env, [
    q(env, 'UPDATE users SET pw = ?, updated_at = ? WHERE id = ?', rec, Date.now(), userId),
    q(env, 'DELETE FROM sessions WHERE user_id = ?', userId),
    setMetaStmt(env, 'pw_temp:' + userId, Date.now()),
    q(env, 'DELETE FROM meta WHERE k = ?', 'pw_reset:' + userId), // 메일로 보낸 임시 비밀번호는 못 쓰게
    // 틀린 시도로 잠겨 있었으면 풀어서 바로 들어갈 수 있게
    q(env, 'DELETE FROM rate WHERE k = ? OR substr(k, 1, ?) = ?', 'login_all:' + lc, pre.length, pre),
  ]);
  return { id: userId, handle: String(u.handle) };
}

/** 한 계정을 모든 기기에서 로그아웃 */
export async function apiAdminLogoutUser(c, token, userId) {
  const env = c.env;
  userId = Number(userId) || 0;
  await adminAuth(c, token, [q(env, 'SELECT id, handle FROM users WHERE id = ?', userId)]);
  const u = c.extra[0][0];
  if (!u || userId <= 0) throw new Error('계정을 찾을 수 없습니다.');
  const r = await first(env, 'SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?', userId);
  await q(env, 'DELETE FROM sessions WHERE user_id = ?', userId).run();
  return { id: userId, handle: String(u.handle), ended: Number((r || {}).n) || 0 };
}

/** 사이트 잠그기(on) / 풀기. 잠그면 두 사람은 읽기만(새 글·수정·삭제·가입·설정 변경이 막힘) */
export async function apiAdminLock(c, token, on) {
  const env = c.env;
  await adminAuth(c, token, [q(env, "SELECT n FROM counters WHERE k = 'site_lock'")]);
  const was = Number((c.extra[0][0] || {}).n) || 0;
  const at = on ? (was || Date.now()) : 0;
  if (at !== was) {
    const res = await batch(env, [
      q(env, BUMP_REV), // 열어 둔 화면이 바로 알도록
      q(env, "INSERT INTO counters (k, n) VALUES ('site_lock', ?) ON CONFLICT(k) DO UPDATE SET n = excluded.n", at),
    ]);
    c.changed(Number(res[0][0].n));
  }
  return { locked: at };
}

/** 검색 색인을 처음부터 다시 만들기(색인이 이상할 때). 예전 글은 하루 2만 개씩 다시 넣습니다 */
export async function apiAdminSearchRebuild(c, token) {
  await adminAuth(c, token);
  return searchStub(c.env).searchRebuild();
}

export const ADMIN_API = {
  apiAdminLogin, apiAdminLogout, apiAdminState, apiAdminPosts, apiAdminThread,
  apiAdminHide, apiAdminDelete, apiAdminResetPassword, apiAdminLogoutUser, apiAdminLock, apiAdminSearchRebuild,
};
