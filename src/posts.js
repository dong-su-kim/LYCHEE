// 글: 첫 화면, 타임라인, 타래, 알림 목록, 쓰기·고치기·지우기, 바뀐 것 받기(동기화)
//
// 동기화 방식: 글이 바뀔 때마다 counters.rev를 1 올리고 그 글의 rev 칸에 적습니다(만든 때는 crev에도).
// 브라우저는 마지막으로 받은 rev만 보내고, 서버는 그보다 큰 rev의 글만 돌려줍니다(색인으로 바로 찾음).
import { helperReady } from './helper.js';
import { ARCHIVE_BASE, IMPORT_MAX_LENGTH, CW_MAX, CW_IMPORT_MAX, DEFAULT_COLORS, cleanText, cleanLine, mentionIds, mentionStr, parseMentions, normSite, looksLikeSite } from './util.js';
import { q, first, all, batch, BUMP_REV, REV_NOW, nextSeq, setMetaStmt, takeRate } from './db.js';
import { adminOn } from './admin.js';
import { enc, dec, pubKey } from './crypto.js';
import { auth, authAs, publicUser, publicUsers, rowToUser } from './accounts.js';
import { liveAusStmt, publicAus, publicAu, rowToAu, auId } from './aus.js';
import { GONE_SQL, GONE_READY_SQL, goneFromRows, goneTextFor, markGone } from './gone.js';
import { jobStub } from './job.js';
import { BOT_ID, BOT_META_SQL, botFromRows, publicBot, callsBot, runCommands } from './bot.js';
import { PLUGINS_SQL, pluginsFromRows, botExtras, botPrepare, botCommit, publicPlugins, publicCode, decoratePosts } from './plugins.js';
import { parseTheme, parseLook, MY_THEME_SQL } from './theme.js';
import { cleanMedia, trackedKeys, encMedia, decMedia, checkOwned, attachStmt, dropMedia, dropPostMedia, mediaInfo } from './media.js';
import { NPCS_SQL, publicNpcs, npcPost, cleanNpcPick, encOneOff, npcMentionUids, npcUseProblem, hiddenRecipients, hiddenSource, forViewer, hiddenFor, VISIBLE_SQL } from './npcs.js';
import { unindexStmt } from './skey.js';
import { schedCounts } from './sched.js';
import { cleanEvent, encEvent, decEvent, setEventStmt } from './events.js';

const POLL_MAX_ROWS = 150; // 한 번에 받을 바뀐 글 수. 넘으면 처음부터 다시 받게 합니다
/** 응답을 보낸 뒤 할 일(드라이브 사진 정리처럼 오래 걸리는 것) */
const later = c => (c.ctx && typeof c.ctx.waitUntil === 'function' ? p => c.ctx.waitUntil(p) : null);
const MAX_SITE_ID = "SELECT IFNULL(MAX(id), 0) AS n FROM posts WHERE id < " + ARCHIVE_BASE;
/**
 * 홈·구분·프로필 목록에 보이는 글: 사이트에서 쓴 글, 그리고 마스토돈에서 가져온 글 중
 * '멘션한 사람만'(DM)이 아닌 글과 상대와 주고받은 멘션(mentions에 사이트 계정이 있음. 공개 범위와 상관없이)
 */
// 홈·프로필에 보이는 글: 사이트 글과 가져온 글. 가져온 DM은 당사자(가져온 사람, 멘션된 멤버)에게만,
// 바깥 계정하고만 나눈 DM은 목록에 넣지 않음(NPC로 가져온 DM은 가져온 사람의 목록에). ? 두 개는 보는 사람의 로그인 표시(token_hash)
const VIEWER_SQL = '(SELECT user_id FROM sessions WHERE token_hash = ?)';
const FEED_SQL = `(id < ${ARCHIVE_BASE} OR (imported = 1 AND (IFNULL(visibility, '') != 'direct' OR ((npc != 0 OR mentions || npc_to != '') AND (user_id = ${VIEWER_SQL} OR instr(mentions || npc_to, ',' || ${VIEWER_SQL} || ',') > 0)))))`;
// 홈·구분 목록에서만 빼는 글(프로필·타래·알림·검색에는 그대로): 원글을 가져오지 않은 답글(화면의 '미확인 게시물의 답글', rowToPost의 orphan)과,
// 거기에 같은 사람이 이어 쓴 가져온 글. 다른 멤버가 답한 뒤의 글과 사이트에서 쓴 글은 보입니다
const OFF_HOME_SQL = `(imported = 1 AND EXISTS (SELECT 1 FROM posts o WHERE o.id = posts.root_id AND o.imported = 1 AND o.reply_to = 0 AND IFNULL(o.source_reply, '') != '')
  AND NOT EXISTS (SELECT 1 FROM posts e WHERE e.root_id = posts.root_id AND e.deleted = 0 AND e.user_id != posts.user_id AND (e.created_at, e.id) < (posts.created_at, posts.id)))`;
/** 목록 순서는 쓴 시각(같으면 번호). 이어 받을 때는 마지막으로 받은 글 번호를 받아 그 글 다음부터 */
export function afterCursor(beforeId) {
  const b = Number(beforeId) || 0;
  // 없는 번호(예전 화면이 보내는 '마지막 번호 + 1')면 처음부터
  return b > 0 ? { sql: ' AND (created_at, id) < (IFNULL((SELECT created_at FROM posts WHERE id = ?), 9007199254740991), ?)', args: [b, b] } : { sql: '', args: [] };
}

// ───── 글 행 → 화면용 ─────
export async function rowToPost(env, r) {
  const id = Number(r.id);
  const deleted = !!Number(r.deleted);
  const [content, cw, media] = deleted ? ['', '', []] : await Promise.all([dec(env, r.content, 'post:' + id), dec(env, r.cw, 'post:' + id + ':cw'), decMedia(env, r.media, id)]);
  const p = {
    id, userId: Number(r.user_id), content, createdAt: Number(r.created_at) || 0,
    replyToId: Number(r.reply_to) || 0, rootId: Number(r.root_id) || id, mentions: parseMentions(r.mentions),
    editedAt: Number(r.edited_at) || 0, deleted, au: Number(r.au) || 0, cw,
  };
  if (media.length) p.media = media; // 사진이 있을 때만(대부분의 글은 없음)
  if (r.likes && !deleted) { const lk = parseMentions(r.likes); if (lk.length) p.likes = lk; } // 마음을 찍은 멤버(있을 때만)
  if (Number(r.npc)) await npcPost(env, r, p); // NPC 글: 글쓴이를 NPC로(쓴 멤버는 보내지 않음)
  if (r.npc_to && !deleted) hiddenRecipients(p, parseMentions(r.npc_to)); // NPC 때문에 알림을 받는 멤버(그 멤버에게만 mentions로)
  if (r.event && !deleted && p.rootId === id) { const ev = await decEvent(env, r.event, id); if (ev) p.event = ev; } // 타래 첫 글의 장소·날짜
  const v = Number(r.pub) || 0;
  p.pub = v > 0 && !deleted;
  p.pubKey = p.pub ? await pubKey(env, id, v) : '';
  if (Number(r.imported)) {
    p.imported = true;
    const legacy = String(r.source_uri || '');
    const src = (await dec(env, r.source_enc, 'post:' + id + ':uri')) || (/^https?:\/\//.test(legacy) ? legacy : '');
    if (p.npc) hiddenSource(p, src); else p.sourceUri = src;
    if (!p.replyToId && r.source_reply) p.orphan = true;
    p.inFeed = String(r.visibility || '') !== 'direct' || p.mentions.length > 0 || !!p.npc || !!r.npc_to; // 홈·프로필에 보이는 글(FEED_SQL과 같은 기준)
    if (Number(r.off_home)) p.offHome = true; // 동기화와 타래로 받을 때만: 홈에 넣지 않는 글(OFF_HOME_SQL)
    if (String(r.visibility || '') === 'direct') p.direct = true; // 마스토돈 DM(프로필에 고정할 수 없음)
  }
  return p;
}
export function rowsToPosts(env, rows) { return Promise.all(rows.map(r => rowToPost(env, r))); }

// ───── 설정(브라우저로 보내는 값) ─────
export function publicConfig(c, storedSite) {
  const C = c.conf;
  const site = C.siteUrl || normSite(storedSite);
  return {
    title: C.title, maxPost: C.maxPost, pageSize: C.pageSize,
    pollMs: 2000, pollHiddenMs: 0, livePollMs: 30000,
    needInvite: true, // 가입 코드는 늘 필요(없거나 약하면 가입이 막힘) maxAccounts: C.maxAccounts, colors: DEFAULT_COLORS,
    importMax: IMPORT_MAX_LENGTH, archiveBase: ARCHIVE_BASE,
    importFeed: true, threadSaves: true, // 가져온 글을 홈·프로필에 보여 주고, 보관함은 고른 타래를 보관(lite는 예전대로)
    appUrl: site, siteUrl: site, gasUrl: '', siteFixed: !!C.siteUrl, maxAus: C.maxAus,
    bot: true, plugins: true, edition: 'github', // 자동봇·플러그인(설정형+코드형)
    likes: true, unanswered: true, // 마음, 답하지 않은 멘션 대기열
    npc: true, // NPC로 글쓰기
    gone: true, // 삭제된 계정 반영하기(gone.js)
    postEvent: true, // 타래 첫 글의 장소·날짜(연표)
    schedule: true, // 예약 글
    search: true, // 글 검색(search.js)
    savedCopy: true, // 보관한 타래 오프라인 저장(apiSavedIndex·apiSavedCopy)
    sendOnce: true, // 같은 표(nonce)로 다시 보낸 글은 한 번만 올림(apiCreatePost의 마지막 칸)
    backend: 'cf', live: true, pwIt: C.pwIterations,
  };
}

/** 사이트 주소 기억하기: 처음 들어온 주소, 또는 *.pages.dev에서 내 도메인으로 옮겼을 때 */
function rememberSiteStmt(c, client, stored) {
  if (c.conf.siteUrl || !client) return null;
  const https = v => (/^https:/.test(v) ? v : '');
  const cur = normSite(stored);
  const explicit = https(normSite(client.siteUrl));
  if (explicit) return cur !== explicit ? setMetaStmt(c.env, 'site_url', explicit) : null;
  const origin = https(normSite(client.origin));
  if (!origin || origin === cur) return null;
  const pagesDev = u => /\.pages\.dev\/$/.test(u);
  return !cur || (pagesDev(cur) && !pagesDev(origin)) ? setMetaStmt(c.env, 'site_url', origin) : null;
}

/** 코드 플러그인 자료의 변경 번호 { <플러그인 id>: n } (counters의 pl:<id>) */
function plugRevs(rows) {
  const o = {};
  rows.forEach(r => { if (String(r.k).indexOf('pl:') === 0) o[String(r.k).slice(3)] = Number(r.n) || 0; });
  return o;
}
function counterMap(rows) {
  const m = {};
  rows.forEach(r => { m[r.k] = Number(r.n) || 0; });
  return m;
}
function metaMap(rows) {
  const m = {};
  rows.forEach(r => { m[r.k] = r.v; });
  return m;
}

export async function apiPublic(c) {
  const [cnt, meta] = await batch(c.env, [
    q(c.env, "SELECT k, n FROM counters WHERE k = 'theme_v'"),
    q(c.env, "SELECT k, v FROM meta WHERE k IN ('theme', 'site_url')"),
  ]);
  const M = metaMap(meta);
  return { cfg: Object.assign(publicConfig(c, M.site_url), { forgot: await helperReady(c.env) }), theme: parseTheme(M.theme), themeV: counterMap(cnt).theme_v || 0 };
}

// ───── 목록 ─────
function pageSize(c) { return c.conf.pageSize; }

function timelineStmt(c, th, beforeId, au) {
  const cur = afterCursor(beforeId);
  const lim = pageSize(c) + 1;
  const auSql = isAuArg(au) ? 'au = ? AND ' : '';
  const auArgs = isAuArg(au) ? [Number(au) || 0] : [];
  return q(c.env, `SELECT * FROM posts WHERE ${auSql}deleted = 0 AND ${FEED_SQL} AND NOT ${OFF_HOME_SQL}${cur.sql} ORDER BY created_at DESC, id DESC LIMIT ?`, ...auArgs, th, th, ...cur.args, lim);
}
function isAuArg(au) { return !(au === undefined || au === null || au === '' || au === 'all'); }

/**
 * 홈에서 타래를 늘 첫 글부터 보여 주기: 목록에 첫 글이 없는 타래마다 { post: 홈에 보이는 첫 글, n: 홈에 보이는 글 수 }.
 * all이면(동기화) 첫 글이 posts에 있는 타래도 답니다(나머지 글을 받아 두었는지 모르므로)
 */
async function threadHeads(c, posts, all) {
  const live = posts.filter(p => !p.deleted);
  const have = new Set(live.map(p => p.id));
  const roots = [...new Set(live.filter(p => p.rootId && p.rootId !== p.id && (all || !have.has(p.rootId))).map(p => p.rootId))].slice(0, 90); // D1은 한 번에 값 100개까지
  if (!roots.length) return [];
  const th = c.me.tokenHash;
  // MIN이 하나뿐인 묶음에서 id는 가장 먼저 쓴 글의 것(SQLite)
  const res = await q(c.env, `SELECT p.*, x.n AS head_n FROM (SELECT id, COUNT(*) AS n, MIN(created_at) FROM posts
      WHERE root_id IN (${roots.map(() => '?').join(',')}) AND deleted = 0 AND ${FEED_SQL} AND NOT ${OFF_HOME_SQL} GROUP BY root_id) x JOIN posts p ON p.id = x.id`, ...roots, th, th).all();
  const rows = res.results || [];
  const heads = await decoratePosts(c, await rowsToPosts(c.env, rows));
  return heads.map((post, i) => ({ post, n: Number(rows[i].head_n) || 0 }));
}

async function page(c, rows) {
  const size = pageSize(c);
  const hasMore = rows.length > size;
  const posts = await decoratePosts(c, await rowsToPosts(c.env, rows.slice(0, size)));
  return { posts, hasMore, cursor: posts.length ? posts[posts.length - 1].id : 0 };
}

export async function apiBootstrap(c, token, client) {
  const env = c.env;
  await auth(c, token, th => [
    q(env, "SELECT k, n FROM counters WHERE k IN ('rev', 'theme_v', 'site_lock') OR k LIKE 'pl:%'"),
    q(env, "SELECT k, v FROM meta WHERE k IN ('theme', 'site_url', 'media_store') OR k = 'pw_temp:' || (SELECT user_id FROM sessions WHERE token_hash = ?)", th),
    liveAusStmt(env),
    timelineStmt(c, th, 0),
    q(env, MAX_SITE_ID),
    q(env, BOT_META_SQL),
    q(env, PLUGINS_SQL),
    q(env, 'SELECT b.post_id FROM sessions s JOIN bookmarks b ON b.user_id = s.user_id WHERE s.token_hash = ?', th),
    q(env, MY_THEME_SQL, th),
    q(env, SAVED_ROOTS_SQL, th),
    q(env, NPCS_SQL),
    q(env, MY_PINS_SQL, th),
    q(env, GONE_SQL),
    q(env, GONE_READY_SQL),
  ]);
  const [cnt, meta, aus, rows, last, botRows, plugRows, bmRows, myRows, savedRows, npcRows, pinRows, goneRows, goneReady] = c.extra;
  const C = counterMap(cnt);
  const M = metaMap(meta);
  const remember = rememberSiteStmt(c, client, M.site_url);
  if (remember) { await remember.run(); M.site_url = (await first(env, "SELECT v FROM meta WHERE k = 'site_url'") || {}).v; }
  const [me, users, ausOut, pg, bot, media, npcs] = await Promise.all([publicUser(env, c.me), publicUsers(env, c.users), publicAus(env, aus), page(c, rows), botFromRows(env, botRows), mediaInfo(env, M.media_store),
    publicNpcs(env, npcRows)]);
  const [sched, heads] = await Promise.all([schedCounts(env, c.me.id).catch(() => ({ wait: 0, fail: 0 })), threadHeads(c, pg.posts)]);
  const wait = later(c);
  if (!goneReady.length && wait) wait(jobStub(env).goneOnce().catch(e => console.error('삭제된 계정 반영', e)));
  const theme = parseTheme(M.theme);
  return {
    me, users, aus: ausOut, npcs, sched, bot: publicBot(bot), gone: await goneFromRows(env, goneRows), media, plugins: publicPlugins(pluginsFromRows(plugRows)), code: publicCode(pluginsFromRows(plugRows)), rev: C.rev || 0,
    posts: pg.posts, heads, lastId: Number(last[0].n) || 0, hasMore: pg.hasMore,
    now: Date.now(), cfg: Object.assign(publicConfig(c, M.site_url), { admin: adminOn(env), forgot: await helperReady(env) }), theme, themeV: C.theme_v || 0,
    myTheme: parseLook(myRows[0] && myRows[0].v, theme.fonts),
    locked: C.site_lock || 0, // 관리 계정이 사이트를 잠근 때(0이면 열림)
    pwTemp: M['pw_temp:' + c.me.id] !== undefined, // 임시 비밀번호(관리 계정이 만들었거나 메일로 받은 것)로 들어옴
    plugRev: plugRevs(cnt),
    bookmarks: bmRows.map(r => Number(r.post_id)),
    savedThreads: savedRows.map(r => Number(r.r)),
    pins: pinRows.map(r => Number(r.post_id)),
  };
}

export async function apiTimeline(c, token, beforeId, au) {
  await auth(c, token, th => [timelineStmt(c, th, beforeId, au), q(c.env, MAX_SITE_ID)]);
  const [rows, last] = c.extra;
  const pg = await page(c, rows);
  const out = { posts: pg.posts, heads: await threadHeads(c, pg.posts), lastId: Number(last[0].n) || 0, hasMore: pg.hasMore };
  if (isAuArg(au)) out.au = Number(au) || 0;
  return out;
}

// 글 안의 주소(화면에서 링크가 되는 것과 같은 기준)
const LINK_RE = /https?:\/\/[^\s<>"']/i;
// 프로필 탭의 조건. 원글을 가져오지 않은 답글(source_reply만 있는 글)도 답글로 칩니다
const KIND_SQL = {
  first: " AND reply_to = 0 AND IFNULL(source_reply, '') = ''",
  reply: " AND (reply_to != 0 OR IFNULL(source_reply, '') != '')",
  media: " AND media != ''",
};
const LINK_SCAN = 120; // 링크 탭: 한 번에 풀어 보는 글 수(요청 하나가 가볍게)

/** 프로필의 글. kind: ''(전체) · 'first'(타래를 시작한 글) · 'reply'(답글) · 'media'(이미지를 첨부한 글) · 'links'(본문에 링크가 있는 글) */
export async function apiUserPosts(c, token, userId, beforeId, au, kind) {
  userId = Number(userId) || 0;
  const cur = afterCursor(beforeId);
  const lim = pageSize(c) + 1;
  const auSql = isAuArg(au) ? ' AND au = ?' : '';
  const auArgs = isAuArg(au) ? [Number(au) || 0] : [];
  if (kind === 'links') return userLinkPosts(c, token, userId, cur, auSql, auArgs);
  const kindSql = KIND_SQL[kind] || '';
  // 글 탭 첫 쪽이면 고정한 글도 같이(고정한 순서: 최근에 고정한 것부터). 구분을 골랐으면 그 구분의 것만
  const pinned = (!kind || kind === 'first') && !Number(beforeId);
  await auth(c, token, th => [
    q(c.env, `SELECT * FROM posts WHERE user_id = ?${auSql}${kindSql} AND deleted = 0 AND npc = 0 AND ${FEED_SQL}${cur.sql} ORDER BY created_at DESC, id DESC LIMIT ?`, userId, ...auArgs, th, th, ...cur.args, lim),
    pinned ? q(c.env, `SELECT * FROM posts WHERE id IN (SELECT post_id FROM pins WHERE user_id = ?) AND user_id = ?${auSql} AND deleted = 0 AND npc = 0 AND ${FEED_SQL}
      ORDER BY (SELECT created_at FROM pins WHERE post_id = posts.id) DESC LIMIT ${PIN_MAX}`, userId, userId, ...auArgs, th, th) : null,
  ].filter(Boolean));
  const out = await page(c, c.extra[0]);
  if (pinned) out.pinned = await decoratePosts(c, await rowsToPosts(c.env, c.extra[1]));
  return out;
}

// ───── 프로필에 고정한 글(메인트) ─────
const PIN_MAX = 5;
const MY_PINS_SQL = 'SELECT n.post_id FROM sessions s JOIN pins n ON n.user_id = s.user_id JOIN posts p ON p.id = n.post_id WHERE s.token_hash = ? AND p.deleted = 0 ORDER BY n.created_at DESC';
/** 내 글을 프로필 맨 위에 고정(on) / 해제. 내가 쓴 글만(NPC로 쓴 글·DM은 빼고), 한 사람에 PIN_MAX개까지 */
export async function apiPinPost(c, token, postId, on) {
  postId = Number(postId) || 0;
  const env = c.env;
  const me = await auth(c, token, th => [
    q(env, 'SELECT id, user_id, deleted, npc, imported, visibility FROM posts WHERE id = ?', postId),
    q(env, MY_PINS_SQL, th),
  ]);
  if (!on) {
    await q(env, 'DELETE FROM pins WHERE post_id = ? AND user_id = ?', postId, me.id).run();
    return { id: postId, on: false };
  }
  const r = c.extra[0][0];
  if (!r || r.deleted) throw new Error('글을 찾을 수 없습니다.');
  if (Number(r.user_id) !== me.id) throw new Error('내가 쓴 글만 프로필에 고정할 수 있습니다.');
  if (Number(r.npc)) throw new Error('NPC로 쓴 글은 프로필에 고정할 수 없습니다.');
  if (Number(r.imported) && String(r.visibility || '') === 'direct') throw new Error('다이렉트 메시지는 프로필에 고정할 수 없습니다.');
  const mine = c.extra[1].map(x => Number(x.post_id));
  if (mine.indexOf(postId) >= 0) return { id: postId, on: true };
  if (mine.length >= PIN_MAX) throw new Error(`프로필에는 글을 ${PIN_MAX}개까지 고정할 수 있습니다. 고정한 글 하나를 해제한 뒤 다시 시도해 주세요.`);
  await q(env, 'INSERT OR IGNORE INTO pins (post_id, user_id, created_at) VALUES (?, ?, ?)', postId, me.id, Date.now()).run();
  return { id: postId, on: true };
}
/** 본문은 암호문이라 데이터베이스가 찾을 수 없어, 최근 글부터 조금씩 풀어 보며 고릅니다.
 *  다 못 채우면 어디까지 봤는지(cursor)와 함께 돌려주고, 화면이 이어서 부릅니다 */
async function userLinkPosts(c, token, userId, cur, auSql, auArgs) {
  await auth(c, token, th => [q(c.env, `SELECT * FROM posts WHERE user_id = ?${auSql} AND deleted = 0 AND npc = 0 AND ${FEED_SQL}${cur.sql} ORDER BY created_at DESC, id DESC LIMIT ?`, userId, ...auArgs, th, th, ...cur.args, LINK_SCAN + 1)]);
  const rows = c.extra[0];
  const size = pageSize(c);
  const scan = rows.slice(0, LINK_SCAN);
  const scanned = await rowsToPosts(c.env, scan);
  const hits = [];
  let cursor = 0;
  let seen = 0; // 훑어본 글 수(목록 순서대로)
  for (const p of scanned) {
    if (hits.length === size) break;
    cursor = p.id;
    seen++;
    if (LINK_RE.test(p.content || '')) hits.push(p);
  }
  const more = seen < scanned.length || rows.length > LINK_SCAN;
  return { posts: await decoratePosts(c, hits), hasMore: more, cursor: more ? cursor : 0 };
}

// ───── 알림·마음·답하지 않은 멘션 ─────
// 알림창은 나를 멘션한 글(답글은 원글 쓴 사람을 멘션한 것으로 침)을 쓴 시각 순으로. 마스토돈에서 가져온 글도 원래 날짜 자리에 들어갑니다
const notifCursor = (beforeId, n) => {
  const b = Number(beforeId) || 0;
  return b > 0 ? { sql: ` AND (p.created_at, p.id) < (IFNULL((SELECT created_at FROM posts WHERE id = ?${n}), 9007199254740991), ?${n})`, args: [b] } : { sql: '', args: [] };
};
const MENTION_FROM = `FROM sessions s JOIN mentions m ON m.user_id = s.user_id JOIN posts p ON p.id = m.post_id
  WHERE s.token_hash = ?1 AND p.deleted = 0 AND p.user_id != s.user_id`;
// 답하지 않은 멘션: 자동봇 글이 아니고, 마음을 찍지 않았고, 직접 빼지 않았고, 같은 타래에 그 뒤로 내가 쓴 글이 없음
const UNANSWERED_WHERE = ` AND p.user_id != ${BOT_ID} AND instr(p.likes, ',' || s.user_id || ',') = 0
  AND NOT EXISTS (SELECT 1 FROM mention_done d WHERE d.user_id = s.user_id AND d.post_id = p.id)
  AND NOT EXISTS (SELECT 1 FROM posts r WHERE r.root_id = p.root_id AND r.created_at > p.created_at AND r.user_id = s.user_id AND r.deleted = 0)`;

/**
 * 가져온 글의 멘션 기록 맞추기: 가져온 글은 멘션을 글에만 적어 두었으므로(posts.mentions) 알림용 표(mentions)에도 채웁니다.
 * 타래를 다시 이을 때(relinkArchive)마다, 그리고 예전 판에서 올라온 사이트는 알림창을 처음 열 때 한 번
 */
let ARCH_SYNCED = false;
export async function syncArchiveMentions(c) {
  const env = c.env;
  const [rows, have] = await batch(env, [
    q(env, "SELECT id, mentions || npc_to AS mentions FROM posts WHERE id > ? AND mentions || npc_to != '' AND deleted = 0", ARCHIVE_BASE),
    q(env, 'SELECT user_id, post_id FROM mentions WHERE post_id > ?', ARCHIVE_BASE),
  ]);
  const want = new Set();
  rows.forEach(r => parseMentions(r.mentions).forEach(uid => want.add(uid + ':' + r.id)));
  const got = new Set(have.map(r => r.user_id + ':' + r.post_id));
  const add = [...want].filter(k => !got.has(k)).map(k => k.split(':').map(Number));
  const del = [...got].filter(k => !want.has(k)).map(k => k.split(':').map(Number));
  const stmts = [];
  for (let i = 0; i < add.length; i += 45) {
    const part = add.slice(i, i + 45);
    stmts.push(q(env, 'INSERT OR IGNORE INTO mentions (user_id, post_id) VALUES ' + part.map(() => '(?, ?)').join(', '), ...part.flat()));
  }
  del.forEach(([u, pid]) => stmts.push(q(env, 'DELETE FROM mentions WHERE user_id = ? AND post_id = ?', u, pid)));
  for (let i = 0; i < stmts.length; i += 200) await batch(env, stmts.slice(i, i + 200));
  await setMetaStmt(env, 'arch_mentions', '1').run();
  ARCH_SYNCED = true;
  return { added: add.length, removed: del.length };
}
async function archMentionsReady(c) {
  if (ARCH_SYNCED) return;
  const row = await first(c.env, "SELECT v FROM meta WHERE k = 'arch_mentions'");
  if (row) { ARCH_SYNCED = true; return; }
  await syncArchiveMentions(c);
}

/**
 * 마스토돈 아카이브의 좋아요(import_likes) → 가져온 글의 마음. 들어간 것은 지워서, 나중에 마음을 취소해도 다시 생기지 않게 합니다.
 * 아직 가져오지 않은 글(상대가 나중에 가져올 글)의 좋아요는 남겨 둡니다
 */
export async function applyImportLikes(c) {
  const env = c.env;
  const rows = await all(env, 'SELECT l.user_id AS uid, l.source_uri AS su, p.id, p.likes FROM import_likes l JOIN posts p ON p.source_uri = l.source_uri WHERE p.deleted = 0');
  if (!rows.length) return 0;
  const byPost = new Map();
  rows.forEach(r => {
    const id = Number(r.id);
    if (!byPost.has(id)) byPost.set(id, { set: new Set(parseMentions(r.likes)), before: String(r.likes || '') });
    byPost.get(id).set.add(Number(r.uid));
  });
  const stmts = [];
  byPost.forEach((v, id) => {
    const next = mentionStr([...v.set].sort((a, b) => a - b));
    if (next !== v.before) stmts.push(q(env, `UPDATE posts SET likes = ?, rev = ${REV_NOW} WHERE id = ?`, next, id));
  });
  const done = rows.map(r => [Number(r.uid), r.su]);
  for (let i = 0; i < done.length; i += 45) {
    const part = done.slice(i, i + 45);
    stmts.push(q(env, 'DELETE FROM import_likes WHERE ' + part.map(() => '(user_id = ? AND source_uri = ?)').join(' OR '), ...part.flat()));
  }
  let rev = 0;
  for (let i = 0; i < stmts.length; i += 200) rev = Number((await batch(env, [q(env, BUMP_REV), ...stmts.slice(i, i + 200)]))[0][0].n);
  if (rev) c.changed(rev);
  return byPost.size;
}

export async function apiNotifications(c, token, beforeId) {
  await archMentionsReady(c);
  const cur = notifCursor(beforeId, 3);
  await auth(c, token, th => [q(c.env, `SELECT p.* ${MENTION_FROM}${cur.sql}
      AND NOT EXISTS (SELECT 1 FROM notif_hidden h WHERE h.user_id = m.user_id AND h.post_id = m.post_id) ORDER BY p.created_at DESC, p.id DESC LIMIT ?2`,
  th, pageSize(c) + 1, ...cur.args)]);
  return page(c, c.extra[0]);
}

/** 답하지 않은 멘션(대기열). total: 대기열 전체 수 */
export async function apiUnanswered(c, token, beforeId) {
  await archMentionsReady(c);
  const cur = notifCursor(beforeId, 3);
  await auth(c, token, th => [
    q(c.env, `SELECT p.* ${MENTION_FROM}${UNANSWERED_WHERE}${cur.sql} ORDER BY p.created_at DESC, p.id DESC LIMIT ?2`, th, pageSize(c) + 1, ...cur.args),
    q(c.env, `SELECT COUNT(*) AS n ${MENTION_FROM}${UNANSWERED_WHERE}`, th),
  ]);
  const r = await page(c, c.extra[0]);
  r.total = Number((c.extra[1][0] || {}).n) || 0;
  return r;
}
/** 대기열에서 하나 빼기(알림창의 알림과 글은 그대로) */
export async function apiMentionDone(c, token, postId) {
  postId = Number(postId) || 0;
  const me = await auth(c, token);
  await q(c.env, 'INSERT OR IGNORE INTO mention_done (user_id, post_id) VALUES (?, ?)', me.id, postId).run();
  return { id: postId };
}
/** 대기열 모두 비우기 */
export async function apiMentionDoneAll(c, token) {
  const me = await auth(c, token);
  const r = await q(c.env, `INSERT OR IGNORE INTO mention_done (user_id, post_id) SELECT s.user_id, p.id ${MENTION_FROM}${UNANSWERED_WHERE}`, me.tokenHash).run();
  return { ok: true, n: Number((r.meta && r.meta.changes) || 0) };
}

/** 마음 찍기·취소. 멤버 모두에게 보입니다(글 아래 ♥ 수와 이름) */
export async function apiLike(c, token, postId, on) {
  postId = Number(postId) || 0;
  const me = await auth(c, token, [q(c.env, 'SELECT id, deleted, imported, visibility, mentions, user_id FROM posts WHERE id = ?', postId)]);
  const row = c.extra[0][0];
  if (!row || Number(row.deleted) || hiddenFor(row, me.id)) throw new Error('글을 찾을 수 없습니다.');
  const tag = ',' + me.id + ',';
  const set = on
    ? `CASE WHEN instr(likes, ?2) > 0 THEN likes WHEN likes = '' THEN ?2 ELSE likes || ?3 END`
    : `CASE WHEN replace(likes, ?2, ',') = ',' THEN '' ELSE replace(likes, ?2, ',') END`;
  const res = await batch(c.env, [
    q(c.env, BUMP_REV),
    q(c.env, `UPDATE posts SET likes = ${set}, rev = ${REV_NOW} WHERE id = ?1 AND deleted = 0 RETURNING likes`, ...(on ? [postId, tag, me.id + ','] : [postId, tag])),
  ]);
  c.changed(Number(res[0][0].n));
  const lk = res[1][0] ? parseMentions(res[1][0].likes) : [];
  return { id: postId, likes: lk };
}

/** 알림창에서 알림 하나 삭제(글은 그대로) */
export async function apiHideNotification(c, token, postId) {
  postId = Number(postId) || 0;
  const me = await auth(c, token);
  await q(c.env, 'INSERT OR IGNORE INTO notif_hidden (user_id, post_id) VALUES (?, ?)', me.id, postId).run();
  return { id: postId };
}
/** 지금까지 받은 알림 모두 삭제(글은 그대로) */
export async function apiClearNotifications(c, token) {
  const me = await auth(c, token);
  await q(c.env, 'INSERT OR IGNORE INTO notif_hidden (user_id, post_id) SELECT user_id, post_id FROM mentions WHERE user_id = ?', me.id).run();
  return { ok: true };
}

// ───── 북마크 ─────
const BOOKMARK_MAX = 5000;
/** on이면 북마크에 추가, 아니면 삭제 */
export async function apiBookmark(c, token, postId, on) {
  postId = Number(postId) || 0;
  const me = await auth(c, token, th => [
    q(c.env, 'SELECT id, deleted, imported, visibility, mentions, user_id FROM posts WHERE id = ?', postId),
    q(c.env, 'SELECT COUNT(*) AS n FROM sessions s JOIN bookmarks b ON b.user_id = s.user_id WHERE s.token_hash = ?', th),
  ]);
  if (!on) {
    await q(c.env, 'DELETE FROM bookmarks WHERE user_id = ? AND post_id = ?', me.id, postId).run();
    return { id: postId, on: false };
  }
  const r = c.extra[0][0];
  if (!r || Number(r.deleted) || hiddenFor(r, me.id)) throw new Error('글을 찾을 수 없습니다.');
  if (Number(c.extra[1][0].n) >= BOOKMARK_MAX) throw new Error('북마크는 ' + BOOKMARK_MAX.toLocaleString('ko-KR') + '개까지 가능합니다.');
  await q(c.env, 'INSERT OR IGNORE INTO bookmarks (user_id, post_id, created_at) VALUES (?, ?, ?)', me.id, postId, Date.now()).run();
  return { id: postId, on: true };
}
/** 북마크한 글: 최근에 북마크한 것부터. cursor는 북마크한 시각 */
// 북마크 목록 다음 쪽 표시: '북마크한 시각:글 번호'(같은 때 북마크한 글이 쪽 경계에서 빠지지 않게)
function bmCursor(before) {
  const [t, id] = String(before || '').split(':').map(Number);
  return t > 0 ? [t, id > 0 ? id : Number.MAX_SAFE_INTEGER] : [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER];
}
export async function apiBookmarks(c, token, before) {
  const [bt, bid] = bmCursor(before);
  await auth(c, token, th => [q(c.env, `SELECT p.*, b.created_at AS bm_at FROM sessions s JOIN bookmarks b ON b.user_id = s.user_id JOIN posts p ON p.id = b.post_id
    WHERE s.token_hash = ? AND (b.created_at < ? OR (b.created_at = ? AND b.post_id < ?)) AND p.deleted = 0
    ORDER BY b.created_at DESC, b.post_id DESC LIMIT ?`, th, bt, bt, bid, pageSize(c) + 1)]);
  const rows = c.extra[0];
  const size = pageSize(c);
  const hasMore = rows.length > size;
  const keep = rows.slice(0, size);
  const posts = await decoratePosts(c, await rowsToPosts(c.env, keep));
  const last = keep[keep.length - 1];
  return { posts, hasMore, cursor: last ? Number(last.bm_at) + ':' + Number(last.id) : '' };
}

// ───── 보관함: 타래 통째로 보관(사람마다) ─────
const SAVE_MAX = 5000;
// 시험용(.dev.vars의 DEV_ALLOW_LOCAL과 DEV_SAVE_MAX): 한도를 작게
const saveMax = env => (env.DEV_ALLOW_LOCAL && Number(env.DEV_SAVE_MAX) > 0 ? Number(env.DEV_SAVE_MAX) : SAVE_MAX);
const SAVE_PAGE = 30;
/** 내가 보관한 타래의 지금 첫 글 번호(가져온 기록이 이어져 첫 글이 바뀌었어도 지금 것으로) */
const SAVED_ROOTS_SQL = 'SELECT DISTINCT p.root_id AS r FROM sessions s JOIN thread_saves t ON t.user_id = s.user_id JOIN posts p ON p.id = t.root_id WHERE s.token_hash = ?';
/** 사람(?)이 보관한 타래의 지금 첫 글 번호들(하위 질의) */
const SAVED_ROOTS_OF = 'SELECT DISTINCT sp.root_id FROM thread_saves st JOIN posts sp ON sp.id = st.root_id WHERE st.user_id = ?';

/** 글이 속한 타래를 보관(on) 또는 보관 해제 */
export async function apiSaveThread(c, token, postId, on) {
  postId = Number(postId) || 0;
  const env = c.env;
  const me = await auth(c, token, th => [
    q(env, 'SELECT id, root_id, deleted, imported, visibility, mentions, npc_to, user_id FROM posts WHERE id = ?', postId),
    q(env, 'SELECT COUNT(*) AS n FROM sessions s JOIN thread_saves t ON t.user_id = s.user_id WHERE s.token_hash = ?', th),
  ]);
  const r = c.extra[0][0];
  if (!r || (on && hiddenFor(r, me.id))) throw new Error('타래를 찾을 수 없습니다.');
  const root = Number(r.root_id) || Number(r.id);
  // 예전 첫 글 번호로 보관해 둔 것도 함께 지웁니다
  await q(env, 'DELETE FROM thread_saves WHERE user_id = ? AND (root_id = ? OR root_id IN (SELECT id FROM posts WHERE root_id = ?))', me.id, root, root).run();
  if (!on) return { rootId: root, on: false };
  if (Number(c.extra[1][0].n) >= saveMax(env)) throw new Error(`타래는 ${saveMax(env).toLocaleString('ko-KR')}개까지 보관할 수 있습니다. 보관함에서 오래된 타래를 정리해 주세요.`);
  await q(env, 'INSERT OR REPLACE INTO thread_saves (user_id, root_id, created_at) VALUES (?, ?, ?)', me.id, root, Date.now()).run();
  return { rootId: root, on: true };
}

/** 제목·메모가 바뀌면 달라지는 표(암호문의 끝자락) */
function noteMark(n) { return n ? '.' + String(n.title).slice(-6) + '.' + String(n.memo).slice(-6) : ''; }
/** 내가 보관한 타래마다 글 수·기간·쓴 사람·구분·표(fp), 그리고 제목·메모(암호문) */
async function savedInfo(c, token) {
  const env = c.env;
  const me = await auth(c, token, th => [q(env, `SELECT t.root_id AS saved, t.created_at AS at, t.title, t.memo, p.root_id AS root FROM sessions s
    JOIN thread_saves t ON t.user_id = s.user_id LEFT JOIN posts p ON p.id = t.root_id WHERE s.token_hash = ?`, th)]);
  const savedAt = new Map();
  const noteOf = new Map(); // 타래 → 제목·메모(암호문)
  const fix = [];
  c.extra[0].forEach(r => {
    const root = Number(r.root) || 0;
    const at = Number(r.at) || 0;
    if (!root) { fix.push(q(env, 'DELETE FROM thread_saves WHERE user_id = ? AND root_id = ?', me.id, Number(r.saved))); return; } // 글이 없어짐
    if ((savedAt.get(root) || 0) < at) savedAt.set(root, at);
    if ((r.title || r.memo) && !noteOf.has(root)) noteOf.set(root, { title: r.title || '', memo: r.memo || '' });
    if (root !== Number(r.saved)) {
      // 제목·메모도 함께 옮깁니다
      fix.push(q(env, 'INSERT OR IGNORE INTO thread_saves (user_id, root_id, created_at, title, memo) VALUES (?, ?, ?, ?, ?)', me.id, root, at, r.title || '', r.memo || ''));
      fix.push(q(env, 'DELETE FROM thread_saves WHERE user_id = ? AND root_id = ?', me.id, Number(r.saved)));
    }
  });
  if (fix.length) await batch(env, fix);
  const info = new Map();
  if (savedAt.size) {
    // 타래마다 글 수·기간·쓴 사람·구분(첫 글 기준)을 한 번에. 쓴 사람: NPC로 쓴 글은 빼고(쓴 멤버가 드러나지 않게), 바깥 계정하고만 나눈 남의 DM도 빼고
    const st = await all(env, `SELECT p.root_id, COUNT(*) AS n, MAX(p.rev) AS rv, MIN(p.created_at) AS a, MAX(p.created_at) AS b,
        GROUP_CONCAT(DISTINCT CASE WHEN p.npc = 0 THEN p.user_id END) AS u, (SELECT h.au FROM posts h WHERE h.id = p.root_id) AS au
      FROM posts p WHERE p.root_id IN (${SAVED_ROOTS_OF}) AND p.deleted = 0 AND ${VISIBLE_SQL('p.')} GROUP BY p.root_id`, me.id, me.id, me.id);
    st.forEach(x => {
      const root = Number(x.root_id);
      if (!savedAt.has(root)) return;
      info.set(root, {
        rootId: root, count: Number(x.n) || 0, firstAt: Number(x.a) || 0, lastAt: Number(x.b) || 0,
        userIds: String(x.u || '').split(',').filter(Boolean).map(Number).sort((a, b) => a - b),
        au: Number(x.au) || 0, savedAt: savedAt.get(root) || 0,
        fp: Number(x.rv) + '.' + Number(x.n) + noteMark(noteOf.get(root)), // 타래의 글이 바뀌면 달라지는 표(오프라인 저장이 다시 받을 타래를 고를 때)
      });
    });
  }
  return { me, info, noteOf }; // 남은 글이 하나도 없는 타래는 빠짐
}
/**
 * 보관함 목록. order: 'saved'(최근 보관한 순) | 'desc'(최근에 시작한 타래부터) | 'asc'(오래된 타래부터). 둘 다 타래 첫 글의 날짜 기준. au: 구분(타래 첫 글 기준)
 * 타래마다 첫 글(지워졌으면 남은 글 중 가장 먼저 쓴 글)과 글 수·기간·쓴 사람
 */
export async function apiSavedThreads(c, token, offset, order, au) {
  const env = c.env;
  const { me, info, noteOf } = await savedInfo(c, token);
  let list = Array.from(info.values(), t => { const o = Object.assign({}, t); delete o.fp; return o; });
  const res = { threads: [], total: 0, saved: list.length, nextOffset: 0 };
  if (isAuArg(au)) { const want = Number(au) || 0; list = list.filter(t => t.au === want); }
  if (order === 'asc') list.sort((a, b) => a.firstAt - b.firstAt || a.rootId - b.rootId);
  else if (order === 'desc') list.sort((a, b) => b.firstAt - a.firstAt || b.rootId - a.rootId);
  else list.sort((a, b) => b.savedAt - a.savedAt || b.rootId - a.rootId);
  offset = Math.max(0, Number(offset) || 0);
  res.total = list.length;
  const pageList = list.slice(offset, offset + SAVE_PAGE);
  res.nextOffset = offset + SAVE_PAGE < list.length ? offset + SAVE_PAGE : 0;
  if (!pageList.length) return res;
  // 첫 글(지워졌으면 남은 글 중 가장 먼저 쓴 글)
  const ids = pageList.map(t => t.rootId);
  const rows = await all(env, `SELECT * FROM posts WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids);
  const byId = new Map(rows.map(r => [Number(r.id), r]));
  for (const t of pageList) {
    const r = byId.get(t.rootId);
    if (!r || Number(r.deleted) || hiddenFor(r, me.id)) byId.set(t.rootId, await first(env, `SELECT * FROM posts WHERE root_id = ? AND deleted = 0 AND ${VISIBLE_SQL('')} ORDER BY created_at, id LIMIT 1`, t.rootId, me.id, me.id));
  }
  const heads = await decoratePosts(c, await rowsToPosts(env, pageList.map(t => byId.get(t.rootId)).filter(Boolean)));
  const headOf = new Map(heads.map(p => [p.rootId, p]));
  res.threads = await Promise.all(pageList.filter(t => headOf.has(t.rootId)).map(async t => Object.assign({ post: headOf.get(t.rootId) }, t, await openNote(env, me.id, noteOf.get(t.rootId)))));
  return res;
}

// ───── 한꺼번에 보관: 조건에 맞는 타래를 SQL 한 문장으로 넣습니다(타래가 수천 개여도 DB 호출 몇 번) ─────
/**
 * 조건에 맞는 타래(하위 질의). 반환 칸: r(첫 글 번호), b(마지막 글 시각)
 * scope: 'import'(가져온 타래: 첫 글이 가져온 글) | 'all', shared: 멤버 두 사람 이상이 쓴 타래만(기본), au: 구분(첫 글 기준, 없으면 모두)
 */
function bulkThreads(opts, uid) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const scope = o.scope === 'all' ? 'all' : 'import';
  const args = [uid, uid];
  let where = `p.deleted = 0 AND ${VISIBLE_SQL('p.')}`; // 바깥 계정하고만 나눈 남의 DM은 빼고
  if (scope === 'import') { where += ' AND p.root_id > ?'; args.push(ARCHIVE_BASE); }
  let having = 'COUNT(DISTINCT CASE WHEN p.user_id > 0 THEN p.user_id END) >= ?'; // 멤버만 셉니다(봇 답글은 빼고). NPC로 쓴 글은 쓴 멤버로
  args.push(o.shared === false ? 1 : 2);
  if (isAuArg(o.au)) { having += ' AND (SELECT h.au FROM posts h WHERE h.id = p.root_id) = ?'; args.push(Number(o.au) || 0); }
  return { sql: `SELECT p.root_id AS r, MAX(p.created_at) AS b FROM posts p WHERE ${where} GROUP BY p.root_id HAVING ${having}`, args };
}

/**
 * 타래 한꺼번에 보관. go가 아니면 세어 보기만 합니다.
 * 이미 보관한 타래는 그대로 두고(제목·메모도), 한도를 넘으면 최근에 글이 달린 타래부터 넣습니다.
 * 한 번에 넣은 타래는 같은 시각(at)으로 넣어 '되돌리기'로 그만큼만 뺄 수 있습니다.
 * 반환: match(조건에 맞는 타래) had(그중 이미 보관) add(넣을/넣은 수) over(한도 때문에 못 넣는 수) saved(보관한 타래 수) room(남은 자리) max,
 *   imports(사이트에 가져온 글이 있는지) at(넣은 시각) roots(넣은 타래)
 */
export async function apiSaveThreadsBulk(c, token, opts, go) {
  const me = await auth(c, token);
  const env = c.env;
  const t = bulkThreads(opts, me.id);
  const [cnt, have, imp] = await batch(env, [
    q(env, `SELECT COUNT(*) AS n, SUM(CASE WHEN g.r IN (${SAVED_ROOTS_OF}) THEN 1 ELSE 0 END) AS had FROM (${t.sql}) g`, me.id, ...t.args),
    q(env, 'SELECT COUNT(*) AS n FROM thread_saves WHERE user_id = ?', me.id),
    q(env, 'SELECT EXISTS (SELECT 1 FROM posts WHERE id > ? AND deleted = 0) AS x', ARCHIVE_BASE),
  ]);
  const match = Number(cnt[0].n) || 0;
  const had = Number(cnt[0].had) || 0;
  const saved = Number(have[0].n) || 0;
  const max = saveMax(env);
  const room = Math.max(0, max - saved);
  const want = match - had;
  const res = { match, had, add: Math.min(want, room), over: Math.max(0, want - room), saved, room, max, imports: !!Number(imp[0].x) };
  if (!go || !res.add) return Object.assign(res, { at: 0, roots: [] });
  const at = Date.now();
  const rows = await all(env, `INSERT OR IGNORE INTO thread_saves (user_id, root_id, created_at)
    SELECT ?, g.r, ? FROM (${t.sql}) g WHERE g.r NOT IN (${SAVED_ROOTS_OF}) ORDER BY g.b DESC, g.r DESC LIMIT ? RETURNING root_id`,
  me.id, at, ...t.args, me.id, res.add);
  const roots = rows.map(r => Number(r.root_id));
  return Object.assign(res, { add: roots.length, saved: saved + roots.length, room: Math.max(0, room - roots.length), at, roots });
}

/** 한꺼번에 보관한 것 되돌리기: 그때(at) 넣은 타래 중 아직 제목·메모를 넣지 않은 것만 뺍니다 */
export async function apiUndoSaveThreadsBulk(c, token, at) {
  const me = await auth(c, token);
  at = Number(at);
  if (!Number.isSafeInteger(at) || at <= 0) throw new Error('되돌릴 보관 기록이 없습니다.');
  const rows = await all(c.env, `DELETE FROM thread_saves WHERE user_id = ? AND created_at = ? AND title = '' AND memo = '' RETURNING root_id`, me.id, at);
  return { removed: rows.length, roots: rows.map(r => Number(r.root_id)) };
}

// 보관한 타래의 제목·메모: 보관한 사람만 봅니다. 글처럼 암호화하고, 타래 첫 글이 바뀌어도(가져온 기록이 이어짐) 따라가도록 사람 기준으로 묶습니다
const NOTE_TITLE_MAX = 60;
const NOTE_MEMO_MAX = 1000;
async function openNote(env, uid, n) {
  if (!n) return { title: '', memo: '' };
  const [title, memo] = await Promise.all([n.title ? dec(env, n.title, 'tsave:' + uid) : '', n.memo ? dec(env, n.memo, 'tsave:' + uid + ':memo') : '']);
  return { title: String(title || ''), memo: String(memo || '') };
}
/** 타래 화면에 붙일 내 제목·메모(보관한 타래만) */
export async function threadNote(env, uid, rootId) {
  const r = await first(env, 'SELECT title, memo FROM thread_saves WHERE user_id = ? AND root_id = ?', uid, rootId);
  return r ? openNote(env, uid, r) : null;
}
/** 보관한 타래에 제목·메모 넣기(보관하지 않은 타래면 함께 보관). 둘 다 비우면 지움 */
export async function apiSaveThreadNote(c, token, postId, title, memo) {
  postId = Number(postId) || 0;
  const env = c.env;
  title = cleanLine(title, NOTE_TITLE_MAX, '제목').trim();
  memo = cleanText(memo, NOTE_MEMO_MAX, '메모').trim();
  const me = await auth(c, token, th => [
    q(env, 'SELECT id, root_id, deleted, imported, visibility, mentions, npc_to, user_id FROM posts WHERE id = ?', postId),
    q(env, 'SELECT COUNT(*) AS n FROM sessions s JOIN thread_saves t ON t.user_id = s.user_id WHERE s.token_hash = ?', th),
  ]);
  const r = c.extra[0][0];
  if (!r || hiddenFor(r, me.id)) throw new Error('타래를 찾을 수 없습니다.');
  const root = Number(r.root_id) || Number(r.id);
  const [encT, encM] = await Promise.all([title ? enc(env, title, 'tsave:' + me.id) : '', memo ? enc(env, memo, 'tsave:' + me.id + ':memo') : '']);
  const had = await first(env, 'SELECT 1 AS x FROM thread_saves WHERE user_id = ? AND root_id = ?', me.id, root);
  if (!had && Number(c.extra[1][0].n) >= saveMax(env)) throw new Error(`타래는 ${saveMax(env).toLocaleString('ko-KR')}개까지 보관할 수 있습니다. 보관함에서 오래된 타래를 정리해 주세요.`);
  await batch(env, [
    q(env, 'INSERT OR IGNORE INTO thread_saves (user_id, root_id, created_at) VALUES (?, ?, ?)', me.id, root, Date.now()),
    q(env, 'UPDATE thread_saves SET title = ?, memo = ? WHERE user_id = ? AND root_id = ?', encT, encM, me.id, root),
  ]);
  return { rootId: root, on: true, title, memo };
}

/** 가져온 글 수(전체·내 것). 가져오기 화면에 보여 줌 */
export async function apiImportCount(c, token) {
  await auth(c, token, th => [q(c.env, `SELECT COUNT(*) AS n, SUM(CASE WHEN user_id = (SELECT user_id FROM sessions WHERE token_hash = ?) THEN 1 ELSE 0 END) AS mine
    FROM posts WHERE id > ? AND deleted = 0`, th, ARCHIVE_BASE)]);
  const r = c.extra[0][0] || {};
  return { posts: Number(r.n) || 0, mine: Number(r.mine) || 0 };
}

/** 타래 화면에 보낼 글(한 타래의 줄, 쓴 순서) */
function threadRows(rows) {
  // 지운 글은 그 아래에 아직 남은 답글이 있을 때만 '삭제된 글' 자리로 남깁니다(타래가 끊기지 않게)
  const parentOf = new Map(rows.map(r => [Number(r.id), Number(r.reply_to) || 0]));
  const needed = new Set();
  rows.forEach(r => {
    if (Number(r.deleted)) return;
    for (let up = parentOf.get(Number(r.id)), guard = 0; up && !needed.has(up) && guard < 10000; up = parentOf.get(up), guard++) needed.add(up);
  });
  return rows.filter(r => !Number(r.deleted) || needed.has(Number(r.id)));
}
// ───── 오프라인 저장: 브라우저가 보관한 타래를 기기에 받아 둡니다 ─────
const OFF_ROOTS = 20, OFF_POSTS = 150; // 한 번에 보낼 타래·글 수(첫 타래는 길어도 통째로)
/** 보관한 타래마다 지금의 표(fp). 기기에 있는 것과 다르거나 없는 타래만 apiSavedCopy로 받습니다 */
export async function apiSavedIndex(c, token) {
  const { info } = await savedInfo(c, token);
  return { threads: Array.from(info.values(), t => [t.rootId, t.fp, t.count, t.savedAt]) };
}
/** 고른 타래(보관한 것만)의 글 전부와 목록 정보. 다 담지 못한 타래는 rest로 돌려주므로 이어서 부릅니다 */
export async function apiSavedCopy(c, token, roots) {
  const env = c.env;
  const want = [...new Set((Array.isArray(roots) ? roots : []).map(Number).filter(n => Number.isSafeInteger(n) && n > 0))].slice(0, 200);
  const { me, info, noteOf } = await savedInfo(c, token);
  const list = want.filter(r => info.has(r));
  const pick = [];
  let n = 0;
  for (const r of list) {
    const k = info.get(r).count;
    if (pick.length && (pick.length >= OFF_ROOTS || n + k > OFF_POSTS)) break;
    pick.push(r);
    n += k;
  }
  const out = { threads: [], gone: want.filter(r => !info.has(r)), rest: list.slice(pick.length) };
  if (!pick.length) return out;
  const rows = (await all(env, `SELECT * FROM posts WHERE root_id IN (${pick.map(() => '?').join(',')}) ORDER BY created_at, id`, ...pick)).filter(r => !hiddenFor(r, me.id));
  const of = new Map(pick.map(r => [r, []]));
  rows.forEach(r => of.get(Number(r.root_id)).push(r));
  const posts = await decoratePosts(c, await rowsToPosts(env, pick.flatMap(r => threadRows(of.get(r)))));
  for (const r of pick) {
    out.threads.push(Object.assign({}, info.get(r), await openNote(env, me.id, noteOf.get(r)), { posts: posts.filter(p => (p.rootId || p.id) === r) }));
  }
  return out;
}

export async function apiThread(c, token, postId) {
  postId = Number(postId) || 0;
  await auth(c, token, [q(c.env, `SELECT *, ${OFF_HOME_SQL} AS off_home FROM posts WHERE root_id = (SELECT root_id FROM posts WHERE id = ?) ORDER BY created_at, id`, postId)]);
  const rows = c.extra[0].filter(r => !hiddenFor(r, c.me.id)); // 바깥 계정하고만 나눈 남의 DM은 빼고
  const focus = rows.find(r => Number(r.id) === postId);
  if (!focus) throw new Error('글을 찾을 수 없습니다.');
  const rootId = Number(focus.root_id) || postId;
  const posts = await decoratePosts(c, await rowsToPosts(c.env, threadRows(rows)));
  const root = posts.find(p => p.id === rootId);
  const out = { rootId, focusId: postId, posts, au: root ? root.au : Number(focus.au) || 0 };
  const note = await threadNote(c.env, c.me.id, rootId); // 내가 보관한 타래면 내 제목·메모
  if (note) out.note = note;
  return out;
}

// ───── 바뀐 것 받기 ─────
export async function apiPoll(c, token, sinceId, sinceRev, _typing, themeV, _visible) {
  const env = c.env;
  sinceRev = Number(sinceRev);
  sinceId = Number(sinceId) || 0;
  const valid = Number.isFinite(sinceRev) && sinceRev >= 0;
  await auth(c, token, [
    q(env, "SELECT k, n FROM counters WHERE k IN ('rev', 'theme_v', 'site_lock') OR k LIKE 'pl:%'"),
    q(env, `SELECT *, ${OFF_HOME_SQL} AS off_home FROM posts WHERE rev > ? ORDER BY rev, id LIMIT ?`, valid ? sinceRev : Number.MAX_SAFE_INTEGER, POLL_MAX_ROWS + 1),
    q(env, BOT_META_SQL),
    q(env, PLUGINS_SQL),
    q(env, GONE_SQL),
  ]);
  const [cnt, rows, botRows, plugRows, goneRows] = c.extra;
  const C = counterMap(cnt);
  const out = { rev: C.rev || 0, now: Date.now(), themeV: C.theme_v || 0, plugRev: plugRevs(cnt), locked: C.site_lock || 0 };
  if (Number(themeV) !== out.themeV) {
    const [site, mine] = await batch(env, [q(env, "SELECT v FROM meta WHERE k = 'theme'"), q(env, "SELECT v FROM settings WHERE user_id = ? AND k = 'theme'", c.me.id)]);
    out.theme = parseTheme(site[0] && site[0].v);
    out.myTheme = parseLook(mine[0] && mine[0].v, out.theme.fonts);
  }
  if (valid && out.rev === sinceRev) return out;
  // 처음 보는 번호(데이터를 옮겼거나 오래 쉬었음)이거나 바뀐 글이 너무 많으면 처음부터 다시 받게 합니다
  if (!valid || sinceRev > out.rev || rows.length > POLL_MAX_ROWS) {
    out.resync = true;
    return out;
  }
  // 새 글: 브라우저가 마지막으로 받은 뒤에 만들어진 글(crev). 나머지는 고친·지운 글
  const seen = rows.filter(r => !hiddenFor(r, c.me.id)); // 바깥 계정하고만 나눈 남의 DM은 보내지 않음
  const fresh = seen.filter(r => Number(r.crev) > sinceRev && Number(r.id) < ARCHIVE_BASE);
  const upd = seen.filter(r => !(Number(r.crev) > sinceRev && Number(r.id) < ARCHIVE_BASE));
  const [posts, updated, users, aus, bot, npcs] = await Promise.all([
    rowsToPosts(env, fresh.sort((a, b) => a.id - b.id)), rowsToPosts(env, upd),
    publicUsers(env, c.users), (async () => publicAus(env, (await liveAusStmt(env).all()).results || []))(),
    botFromRows(env, botRows), (async () => publicNpcs(env, await all(env, NPCS_SQL)))(),
  ]);
  out.sched = await schedCounts(env, c.me.id).catch(() => ({ wait: 0, fail: 0 }));
  await decoratePosts(c, posts.concat(updated));
  out.posts = posts;
  out.updated = updated;
  out.heads = await threadHeads(c, posts.concat(updated), true);
  out.lastId = posts.reduce((m, p) => Math.max(m, p.id), sinceId);
  out.users = users;
  out.aus = aus;
  out.npcs = npcs;
  out.bot = publicBot(bot);
  out.gone = await goneFromRows(env, goneRows);
  out.plugins = publicPlugins(pluginsFromRows(plugRows));
  out.code = publicCode(pluginsFromRows(plugRows));
  return out;
}

// ───── 쓰기 ─────
/** 구분 이름(오류 문구용) */
async function auNameOf(env, au) {
  const r = await first(env, 'SELECT * FROM aus WHERE id = ? AND deleted = 0', au);
  return r ? (await publicAu(env, rowToAu(r))).name : '';
}
/** 멘션 목록에 @NPC로 알림 받을 멤버를 더함(나는 빼고, 번호 순) */
function withNpcMentions(list, extra, selfId) {
  if (!extra || !extra.length) return list;
  const set = new Set(list.concat(extra));
  set.delete(selfId);
  return [...set].sort((a, b) => a - b);
}

export async function apiCreatePost(c, token, content, replyToId, auIdArg, cw, mediaArg, npcArg, eventArg, nonce) {
  nonce = /^[A-Za-z0-9_-]{16,64}$/.test(String(nonce || '')) ? String(nonce) : '';
  const args = [content, replyToId, auIdArg, cw, mediaArg, npcArg, eventArg];
  if (!nonce) return createPost(c, { token }, ...args);
  try { return await createPost(c, { token, nonce }, ...args); } catch (e) {
    // 앞의 요청이 아직 처리되는 사이 다시 온 것: 표가 겹쳐 통째로 되돌려졌으니, 한 번 더 부르면 먼저 올라간 글을 돌려줍니다
    if (!/UNIQUE constraint failed: post_nonces/i.test(String((e && e.message) || e))) throw e;
    return createPost(c, { token, nonce }, ...args);
  }
}
/** 이 사람이 이 표(nonce)로 이미 올린 글 */
const SENT_SQL = 'SELECT p.* FROM post_nonces n JOIN posts p ON p.id = n.post_id WHERE n.user_id = (SELECT user_id FROM sessions WHERE token_hash = ?) AND n.nonce = ?';
/**
 * 글 올리기. who: { token(, nonce) } 또는 예약 글을 올릴 때 { uid, mediaFrom }(mediaFrom: 예약 글에 붙여 둔 사진의 번호 -예약번호)
 */
export async function createPost(c, who, content, replyToId, auIdArg, cw, mediaArg, npcArg, eventArg) {
  const env = c.env;
  const event = Number(replyToId) ? null : cleanEvent(eventArg) || null; // 장소·날짜는 타래 첫 글에만
  content = cleanText(content, c.conf.maxPost, '글');
  const media = cleanMedia(mediaArg);
  const npcPick = cleanNpcPick(npcArg); // NPC로 올리기(함께 쓰는 NPC 또는 이번 글만 쓴 이름)
  const needNpcs = !!(npcPick && npcPick.id) || content.indexOf('@') >= 0;
  if (!content.trim() && !media.length) throw new Error('내용을 입력해 주세요.');
  cw = cleanLine(cw, CW_MAX, 'CW 문구');
  replyToId = Number(replyToId) || 0;
  // 명령([ ])이 있을 때만 봇 설정을 함께 읽습니다
  // 봇 명령이 있을 수 있는 글: [명령], 또는 줄 앞·띄어쓰기 뒤의 :이름±값(TRPG 시트의 스테이터스 바꾸기)
  const maybeBot = content.indexOf('[') >= 0 || /(^|\s)[:：][^\s:：]/.test(content);
  const stmts0 = [
    q(env, 'SELECT id, user_id, root_id, au, deleted, npc, imported, visibility, mentions, npc_to, (SELECT user_id FROM posts WHERE id = p.reply_to) AS parent_uid, (SELECT npc FROM posts WHERE id = p.reply_to) AS parent_npc FROM posts p WHERE id = ?', replyToId),
    ...(maybeBot ? [q(env, BOT_META_SQL), q(env, PLUGINS_SQL)] : []),
    ...(needNpcs ? [q(env, NPCS_SQL), q(env, "SELECT v FROM meta WHERE k = 'bot_handle'")] : []),
  ];
  const me = who.uid ? await authAs(c, who.uid, stmts0) : await auth(c, who.token, who.nonce ? th => stmts0.concat(q(env, SENT_SQL, th, who.nonce)) : stmts0);
  if (who.nonce) {
    const sent = c.extra[stmts0.length][0];
    if (sent) return forViewer(c, [await rowToPost(env, sent)])[0]; // 답을 못 받은 브라우저가 다시 보낸 것
  }
  const mediaFrom = Number(who.mediaFrom) || 0;
  const npcRows = needNpcs ? c.extra[maybeBot ? 3 : 1] : [];
  const botHandle = needNpcs ? ((c.extra[maybeBot ? 4 : 2][0] || {}).v || 'bot') : '';
  const keys = await trackedKeys(env, media);
  if (keys.length) await checkOwned(env, keys, me.id, mediaFrom);
  let parent = null;
  let au = 0;
  if (replyToId) {
    const r = c.extra[0][0];
    if (!r || Number(r.deleted) || hiddenFor(r, me.id)) throw new Error('답글을 달 글이 없거나 삭제되었습니다.');
    parent = { id: Number(r.id), userId: Number(r.user_id), rootId: Number(r.root_id) || Number(r.id), au: Number(r.au) || 0, npc: Number(r.npc) || 0 };
    // 봇 답글에 이어 쓰면, 봇을 부른 사람에게 답글을 단 것으로 봅니다(알림이 그 사람에게 가도록)
    if (parent.userId === BOT_ID) { parent.userId = Number(r.parent_uid) || 0; parent.npc = Number(r.parent_npc) || 0; }
    au = parent.au;
  } else {
    au = await auId(env, auIdArg);
  }
  const id = await nextSeq(env, 'post_seq');
  if (id >= ARCHIVE_BASE) throw new Error('글 번호가 가득 찼습니다.');
  const rootId = parent ? parent.rootId : id;
  const npcBad = npcUseProblem(npcPick, npcRows, au);
  if (npcBad) throw new Error(`이 NPC는 ‘${(await auNameOf(env, npcBad.au)) || '다른 구분'}’ 구분의 글에서만 쓸 수 있습니다.`);
  // 알림 받는 멤버: mentions(모두에게 보임)와, NPC 때문에 받는 멤버(npcTo: 그 멤버에게만 보임)를 나눕니다.
  // NPC 글에 단 답글의 원글 쓴 멤버, @NPC로 부른 멤버가 npcTo라서 NPC를 쓴 사람이 드러나지 않습니다
  const mentions = mentionIds(content, c.users, me.id, parent && !parent.npc ? parent : null);
  const npcTo = withNpcMentions(parent && parent.npc && parent.userId > 0 ? [parent.userId] : [], await npcMentionUids(env, content, npcRows, parent ? rootId : 0, c.users, botHandle), me.id)
    .filter(uid => mentions.indexOf(uid) < 0);
  const notifyAll = mentions.concat(npcTo).sort((a, b) => a - b);
  const now = Date.now();
  const [encContent, encCw, encM, encNpc, encEv] = await Promise.all([enc(env, content, 'post:' + id), enc(env, cw, 'post:' + id + ':cw'), encMedia(env, media, id),
    npcPick && !npcPick.id ? encOneOff(env, npcPick, id) : null, encEvent(env, event, id)]);
  const npcCol = npcPick ? (npcPick.id || -1) : 0;
  const stmts = [
    q(env, BUMP_REV),
    // 답글이면 넣는 순간 원글이 아직 있는지 한 번 더 확인합니다
    q(env, `INSERT INTO posts (id, user_id, content, created_at, reply_to, root_id, mentions, au, cw, rev, crev, media, npc, npc_enc, event, npc_to)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ${REV_NOW}, ${REV_NOW}, ?, ?, ?, ?, ?
      WHERE ? = 0 OR EXISTS (SELECT 1 FROM posts WHERE id = ? AND deleted = 0) RETURNING rev`,
    id, me.id, encContent, now, replyToId, rootId, mentionStr(mentions), au, encCw, encM, npcCol, encNpc, encEv, mentionStr(npcTo), replyToId, replyToId),
    ...notifyAll.map(uid => q(env, 'INSERT OR IGNORE INTO mentions (user_id, post_id) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM posts WHERE id = ?)', uid, id, id)),
  ];
  if (keys.length) stmts.push(attachStmt(env, keys, me.id, id, mediaFrom));
  // 자동봇: 이 글이 봇을 불렀고 명령이 있으면, 결과를 서버에서 뽑아 바로 답글로 붙입니다(같은 묶음이라 글이 들어갈 때만 들어감)
  let botPost = null;
  let botAfter = null; // 자동봇 명령이 바꾼 플러그인 자료(글이 들어간 뒤 저장)
  if (maybeBot) {
    const b = await botFromRows(env, c.extra[1]);
    let lines = [];
    if (callsBot(content, b, c.users)) {
      const P = pluginsFromRows(c.extra[2]);
      const ex = botExtras(P);
      // postId: 이 글, rootId: 타래 첫 글(새 타래면 이 글), replyToId: 답글을 단 글(새 타래면 0) — 게임팩처럼 타래마다 상태를 두는 플러그인용
      ex.states = ex.commands.length ? await botPrepare(c, P, { userId: me.id, au, text: content, postId: id, rootId, replyToId: replyToId || 0 }) : new Map();
      lines = runCommands(content, b, ex);
      if (ex.states.size) botAfter = () => botCommit(c, P, ex.states);
    }
    if (lines.length) {
      const bid = await nextSeq(env, 'post_seq');
      const text = lines.join('\n').slice(0, c.conf.maxPost);
      // 봇의 답글은 봇을 부른 사람과 그 글에서 멘션된 사람의 알림창에 들어갑니다(앱 알림·이메일은 보내지 않음)
      // NPC로 부른 봇이면 부른 사람은 그 사람에게만 보이게(npc_to)
      const botPub = (npcPick ? [] : [me.id]).concat(mentions.filter(uid => uid !== me.id && uid > 0)).sort((a, b) => a - b);
      const botHid = (npcPick ? [me.id] : []).concat(npcTo).filter(uid => botPub.indexOf(uid) < 0).sort((a, b) => a - b);
      const notify = botPub.concat(botHid);
      const [encB, encBcw] = await Promise.all([enc(env, text, 'post:' + bid), enc(env, cw, 'post:' + bid + ':cw')]);
      stmts.push(q(env, `INSERT INTO posts (id, user_id, content, created_at, reply_to, root_id, mentions, au, cw, rev, crev, npc_to)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ${REV_NOW}, ${REV_NOW}, ? WHERE EXISTS (SELECT 1 FROM posts WHERE id = ? AND deleted = 0)`,
      bid, BOT_ID, encB, now + 1, id, rootId, mentionStr(botPub), au, encBcw, mentionStr(botHid), id));
      notify.forEach(uid => stmts.push(q(env, 'INSERT OR IGNORE INTO mentions (user_id, post_id) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM posts WHERE id = ?)', uid, bid, bid)));
      // 화면에는 보는 사람(나) 기준으로: 다른 멤버에게만 보이는 받는 사람(npc_to)은 보내지 않음
      botPost = { id: bid, userId: BOT_ID, content: text, createdAt: now + 1, replyToId: id, rootId, mentions: botPub.concat(npcPick ? [me.id] : []).sort((a, b) => a - b), editedAt: 0, deleted: false, au, cw, pub: false, pubKey: '' };
    }
  }
  if (who.nonce) stmts.push(q(env, 'INSERT INTO post_nonces (user_id, nonce, post_id, created_at) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM posts WHERE id = ?)', me.id, who.nonce, id, now, id));
  const res = await batch(env, stmts);
  if (!res[1].length) throw new Error('답글을 달 글이 없거나 삭제되었습니다.');
  if (botAfter) await botAfter();
  const post = {
    id, userId: me.id, content, createdAt: now, replyToId, rootId, mentions,
    editedAt: 0, deleted: false, au, cw, pub: false, pubKey: '',
  };
  if (media.length) post.media = media;
  if (event) post.event = event;
  if (npcPick) {
    // NPC 글: 앱 알림에도 NPC 이름으로
    await npcPost(env, { npc: npcCol, npc_enc: encNpc, user_id: me.id }, post);
    post.npc.mine = true;
    const nr = npcPick.id ? npcRows.find(x => Number(x.id) === npcPick.id) : null;
    const np = npcPick.id ? ((await publicNpcs(env, nr ? [nr] : []))[0] || {}) : npcPick;
    post.npcName = npcPick.id ? np.name || 'NPC' : npcPick.name;
    post.npcFace = { icon: /^https:\/\//.test(String(np.avatarUrl || '')) ? String(np.avatarUrl) : '', color: String(np.color || '') }; // 앱 알림의 프로필 사진
  }
  // 앱 알림은 숨은 받는 사람(npcTo)까지
  c.changed(Number(res[0][0].n), { newPost: Object.assign({}, post, { mentions: notifyAll }) }); // 알림은 사람이 쓴 글로만
  delete post.npcName;
  delete post.npcFace;
  if (botPost) post.bot = botPost;
  return post;
}

const POST_AND_PARENT = 'SELECT p.*, (SELECT user_id FROM posts WHERE id = p.reply_to) AS parent_uid, (SELECT npc FROM posts WHERE id = p.reply_to) AS parent_npc, ' +
  '(SELECT user_id FROM posts WHERE id = (SELECT reply_to FROM posts WHERE id = p.reply_to)) AS gparent_uid, ' +
  '(SELECT npc FROM posts WHERE id = (SELECT reply_to FROM posts WHERE id = p.reply_to)) AS gparent_npc FROM posts p WHERE p.id = ?';

export async function apiEditPost(c, token, postId, content, cw, mediaArg, eventArg) {
  const env = c.env;
  postId = Number(postId) || 0;
  const archived = postId > ARCHIVE_BASE;
  content = cleanText(content, archived ? IMPORT_MAX_LENGTH : c.conf.maxPost, '글');
  cw = cleanLine(cw, archived ? CW_IMPORT_MAX : CW_MAX, 'CW 문구');
  const keep = mediaArg === undefined || mediaArg === null; // 사진 목록을 보내지 않으면 그대로 둡니다
  const asked = keep ? null : cleanMedia(mediaArg);
  const me = await auth(c, token, [q(env, POST_AND_PARENT, postId)]);
  const r = c.extra[0][0];
  if (!r || Number(r.deleted)) throw new Error('글을 찾을 수 없습니다.');
  if (Number(r.user_id) !== me.id) throw new Error('내 글만 수정할 수 있습니다.');
  const before = await decMedia(env, r.media, postId);
  const media = keep ? before : asked;
  if (!content.trim() && !media.length) throw new Error('내용을 입력해 주세요.');
  const oldKeys = await trackedKeys(env, before);
  const newKeys = keep ? oldKeys : await trackedKeys(env, media);
  const added = newKeys.filter(k => oldKeys.indexOf(k) < 0);
  const removed = oldKeys.filter(k => newKeys.indexOf(k) < 0);
  if (added.length) await checkOwned(env, added, me.id, postId);
  const viaBot = Number(r.parent_uid) === BOT_ID;
  const parent = r.parent_uid != null ? { userId: viaBot ? Number(r.gparent_uid) || 0 : Number(r.parent_uid), npc: Number(viaBot ? r.gparent_npc : r.parent_npc) || 0 } : null;
  let npcMent = [];
  if (!archived && content.indexOf('@') >= 0) {
    const [npcRows, bh] = await batch(env, [q(env, NPCS_SQL), q(env, "SELECT v FROM meta WHERE k = 'bot_handle'")]);
    npcMent = await npcMentionUids(env, content, npcRows, Number(r.root_id) || postId, c.users, (bh[0] || {}).v || 'bot');
  }
  const mentions = mentionIds(content, c.users, me.id, parent && !parent.npc ? parent : null);
  const npcTo = withNpcMentions(parent && parent.npc && parent.userId > 0 ? [parent.userId] : [], npcMent, me.id).filter(uid => mentions.indexOf(uid) < 0);
  const notifyAll = mentions.concat(npcTo);
  const now = Date.now();
  const [encContent, encCw, encM] = await Promise.all([enc(env, content, 'post:' + postId), enc(env, cw, 'post:' + postId + ':cw'), keep ? '' : encMedia(env, media, postId)]);
  const stmts = [
    q(env, BUMP_REV),
    keep
      ? q(env, `UPDATE posts SET content = ?, cw = ?, mentions = ?, npc_to = ?, edited_at = ?, rev = ${REV_NOW} WHERE id = ? AND user_id = ? AND deleted = 0 RETURNING id`,
        encContent, encCw, mentionStr(mentions), archived ? String(r.npc_to || '') : mentionStr(npcTo), now, postId, me.id)
      : q(env, `UPDATE posts SET content = ?, cw = ?, mentions = ?, npc_to = ?, edited_at = ?, media = ?, rev = ${REV_NOW} WHERE id = ? AND user_id = ? AND deleted = 0 RETURNING id`,
        encContent, encCw, mentionStr(mentions), archived ? String(r.npc_to || '') : mentionStr(npcTo), now, encM, postId, me.id),
  ];
  if (!archived) {
    stmts.push(q(env, 'DELETE FROM mentions WHERE post_id = ?', postId));
    notifyAll.forEach(uid => stmts.push(q(env, 'INSERT OR IGNORE INTO mentions (user_id, post_id) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM posts WHERE id = ? AND deleted = 0)', uid, postId, postId)));
  }
  if (added.length) stmts.push(attachStmt(env, added, me.id, postId));
  // 장소·날짜(타래 첫 글): 보내지 않으면 그대로, false면 지움
  const isRoot = (Number(r.root_id) || postId) === postId;
  const ev = isRoot ? cleanEvent(eventArg) : undefined;
  if (ev !== undefined) stmts.push(q(env, 'UPDATE posts SET event = ? WHERE id = ?', await encEvent(env, ev, postId), postId));
  stmts.push(unindexStmt(env, postId, me.id)); // 검색 색인: 빼 두면 다음 색인 때 고친 내용으로(search.js)
  const res = await batch(env, stmts);
  if (!res[1].length) throw new Error('글을 찾을 수 없습니다.');
  if (removed.length) await dropMedia(env, removed, later(c));
  c.changed(Number(res[0][0].n));
  const p = await rowToPost(env, r);
  Object.assign(p, { content, cw, mentions, editedAt: now });
  if (archived && await markGone(c, postId)) { if (p.orphan) delete p.orphan; else p.orphan = true; }
  if (media.length) p.media = media; else delete p.media;
  if (ev !== undefined) { if (ev) p.event = ev; else delete p.event; }
  return forViewer(c, [p])[0];
}

/** 타래 첫 글의 장소·날짜만 바꾸기(멤버 누구나, 연표에서). event가 false나 빈 값이면 지움 */
export async function apiSetPostEvent(c, token, postId, eventArg) {
  const env = c.env;
  postId = Number(postId) || 0;
  const ev = cleanEvent(eventArg === undefined || eventArg === null ? false : eventArg);
  const me = await auth(c, token, [q(env, 'SELECT * FROM posts WHERE id = ?', postId)]);
  const r = c.extra[0][0];
  if (!r || Number(r.deleted) || hiddenFor(r, me.id)) throw new Error('글을 찾을 수 없습니다.');
  if ((Number(r.root_id) || postId) !== postId) throw new Error('장소·날짜는 타래의 첫 글에만 넣을 수 있습니다.');
  const res = await batch(env, [q(env, BUMP_REV), setEventStmt(env, postId, await encEvent(env, ev, postId), REV_NOW)]);
  if (!res[1].length) throw new Error('글을 찾을 수 없습니다.');
  c.changed(Number(res[0][0].n));
  const p = await rowToPost(env, Object.assign({}, r, { event: await encEvent(env, ev, postId) }));
  if (!ev) delete p.event;
  return forViewer(c, [p])[0];
}

/** 글 지우기(내용·CW·멘션·사진 목록 비우기, 공개 링크 끄기, 알림·북마크에서 빼기). BUMP_REV 뒤에 이어 붙입니다. 관리 계정도 씀 */
export function clearPostStmts(env, postId, hadMedia) {
  return [
    q(env, `UPDATE posts SET deleted = 1, content = '', cw = '', mentions = ''${hadMedia ? ", media = ''" : ''},
        pub = CASE WHEN pub > 0 THEN -pub ELSE pub END,
        source_enc = CASE WHEN imported = 1 THEN '' ELSE source_enc END,
        visibility = CASE WHEN imported = 1 THEN 'removed' ELSE visibility END,
        rev = ${REV_NOW}
      WHERE id = ?`, postId),
    q(env, 'DELETE FROM mentions WHERE post_id = ?', postId),
    q(env, 'DELETE FROM notif_hidden WHERE post_id = ?', postId),
    q(env, 'DELETE FROM bookmarks WHERE post_id = ?', postId),
    q(env, 'DELETE FROM pins WHERE post_id = ?', postId),
  ];
}

/** 글 번호는 남기고 내용·CW·멘션을 바로 비웁니다. 답글이 달린 글이면 타래에 '삭제된 글' 자리만 남습니다 */
export async function apiDeletePost(c, token, postId) {
  const env = c.env;
  postId = Number(postId) || 0;
  const me = await auth(c, token, [q(env, POST_AND_PARENT, postId)]);
  const r = c.extra[0][0];
  if (!r || Number(r.deleted)) return { id: postId, deleted: true };
  const owner = Number(r.user_id);
  const botOfMine = owner === BOT_ID && Number(r.parent_uid) === me.id; // 내가 부른 봇의 답글
  if (owner !== me.id && !botOfMine) throw new Error('내 글만 삭제할 수 있습니다.');
  const hadMedia = !!r.media;
  const res = await batch(env, [q(env, BUMP_REV), ...clearPostStmts(env, postId, hadMedia)]);
  // R2에 둔 사진은 파일까지 지우고, 기록된 드라이브 사진은 링크 공개를 끈 뒤 휴지통으로(응답을 보낸 뒤)
  if (hadMedia) await dropPostMedia(env, [postId], later(c));
  c.changed(Number(res[0][0].n));
  const p = await rowToPost(env, Object.assign({}, r, { deleted: 1 }));
  return p;
}

// ───── 공개 링크 ─────
// 글쓴이가 글마다 켜고 끕니다. 켜면 '번호-열쇠' 링크로 로그인 없이 그 글 하나만 볼 수 있습니다.
// 열쇠는 HMAC(번호, 버전)이라 DB에는 버전 숫자만 남고, 끄면 바로 막히며, 다시 켜면 새 열쇠가 됩니다.
export async function apiSetPublic(c, token, postId, on) {
  postId = Number(postId) || 0;
  const me = await auth(c, token, [q(c.env, 'SELECT * FROM posts WHERE id = ?', postId)]);
  const r = c.extra[0][0];
  if (!r || Number(r.deleted)) throw new Error('글을 찾을 수 없습니다.');
  if (Number(r.user_id) !== me.id) throw new Error('공개 링크는 글쓴이만 켜고 끌 수 있습니다.');
  const v = Number(r.pub) || 0;
  const nv = on ? (v > 0 ? v : Math.abs(v) + 1) : (v > 0 ? -v : v);
  if (nv !== v) {
    const res = await batch(c.env, [q(c.env, BUMP_REV), q(c.env, `UPDATE posts SET pub = ?, rev = ${REV_NOW} WHERE id = ?`, nv, postId)]);
    c.changed(Number(res[0][0].n));
  }
  return rowToPost(c.env, Object.assign({}, r, { pub: nv }));
}

/** 공개 링크 '번호-열쇠' 모양 */
export const PUB_REF_RE = /^(\d{1,9})-([A-Za-z0-9_-]{16,40})$/;
/**
 * 공개 링크로 글 하나 읽기(apiPublicPost와 /p/ 주소가 함께 씀). 없거나 공개가 꺼졌으면 null.
 * 돌려주는 것: { p(글), author(그 구분의 이름·사진·색), auName, M(theme·site_url), themeV }
 */
export async function loadPublic(c, ref) {
  const m = String(ref || '').match(PUB_REF_RE);
  if (!m) return null;
  const env = c.env;
  const id = Number(m[1]);
  const [rows, cnt, meta, goneRows] = await batch(env, [
    q(env, 'SELECT * FROM posts WHERE id = ?', id),
    q(env, "SELECT k, n FROM counters WHERE k = 'theme_v'"),
    q(env, "SELECT k, v FROM meta WHERE k IN ('theme', 'site_url')"),
    q(env, GONE_SQL),
  ]);
  const r = rows[0];
  const v = r ? Number(r.pub) || 0 : 0;
  if (!r || !(v > 0) || Number(r.deleted)) return null;
  const want = await pubKey(env, id, v);
  let diff = want.length ^ m[2].length;
  for (let i = 0; i < Math.min(want.length, m[2].length); i++) diff |= want.charCodeAt(i) ^ m[2].charCodeAt(i);
  if (diff) return null;
  const p = await rowToPost(env, r);
  const gone = await goneTextFor(env, goneRows);
  p.content = gone(p.content);
  p.cw = gone(p.cw);
  if (p.npc) return { p, author: await npcAuthor(env, p), auName: p.au ? await auNameOf(env, p.au) : '', M: metaMap(meta), themeV: counterMap(cnt).theme_v || 0 };
  const [urow, arow] = await batch(env, [
    q(env, 'SELECT * FROM users WHERE id = ?', p.userId),
    q(env, 'SELECT * FROM aus WHERE id = ? AND deleted = 0', p.au || 0),
  ]);
  const base = urow[0] ? await publicUser(env, rowToUser(urow[0])) : { handle: 'unknown', displayName: '알 수 없음', avatarUrl: '', color: '#8a879c' };
  const author = { handle: base.handle, displayName: base.displayName, avatarUrl: base.avatarUrl, color: base.color };
  let auName = '';
  if (p.au && arow[0]) {
    const pa = await publicAu(env, rowToAu(arow[0]));
    auName = pa.name;
    const pr = pa.profiles[p.userId];
    if (pr) {
      if (pr.name) author.displayName = pr.name;
      if (pr.avatarUrl) author.avatarUrl = pr.avatarUrl;
      if (pr.color) author.color = pr.color;
    }
  }
  return { p, author, auName, M: metaMap(meta), themeV: counterMap(cnt).theme_v || 0 };
}

/** 공개 링크의 NPC 글쓴이(쓴 멤버는 드러내지 않음) */
async function npcAuthor(env, p) {
  if (!p.npc.id) return { handle: '', displayName: p.npc.name, avatarUrl: p.npc.avatarUrl, color: p.npc.color };
  const n = (await publicNpcs(env, await all(env, 'SELECT * FROM npcs WHERE id = ?', p.npc.id)))[0] || { name: 'NPC', handle: '', avatarUrl: '', color: '#7a7f8c' };
  return { handle: n.handle, displayName: n.name, avatarUrl: n.avatarUrl, color: n.color };
}

/** 로그인 없이: 공개 링크로 글 하나 */
export async function apiPublicPost(c, ref) {
  const r = await loadPublic(c, ref);
  if (!r) throw new Error('존재하지 않는 글이거나 공개가 꺼진 글입니다.');
  const { p, author, auName, M } = r;
  return {
    post: { id: p.id, content: p.content, cw: p.cw, createdAt: p.createdAt, editedAt: p.editedAt, imported: !!p.imported, media: p.media || [] },
    author, auName,
    cfg: publicConfig(c, M.site_url), theme: parseTheme(M.theme), themeV: r.themeV,
  };
}

// ───── 사이트 주소 ─────
export async function apiSaveSiteUrl(c, token, url) {
  const me = await auth(c, token);
  const env = c.env;
  if (c.conf.siteUrl) throw new Error('사이트 주소는 서버 설정(wrangler.toml의 SITE_URL)으로 지정되어 있습니다. 변경하려면 그 값을 수정한 뒤 다시 배포하세요.');
  url = String(url || '').trim();
  if (!url) {
    await q(env, "DELETE FROM meta WHERE k = 'site_url'").run();
    return publicConfig(c, '');
  }
  if (!/^[a-z]+:\/\//i.test(url)) url = 'https://' + url;
  url = url.replace(/^(https:\/\/[^/?#]+)[/?#].*$/i, '$1/');
  const v = /^https:/.test(url) ? normSite(url) : '';
  if (!v) throw new Error('https://로 시작하는 도메인 주소를 입력해 주세요. 예: https://rp.example.com');
  await takeRate(env, 'site_' + me.id, 10, 3600);
  // 지금 이 서버가 열려 있는 주소면 확인할 것 없이 저장합니다(같은 Worker를 부르는 fetch는 Routes 연결에서 막힐 수 있음)
  let here = '';
  try { here = c.req && c.req.url ? normSite(new URL(c.req.url).origin + '/') : ''; } catch (e) { here = ''; }
  let found = v === here;
  if (!found) {
    try {
      const r = await fetch(v, { redirect: 'follow', headers: { 'User-Agent': 'rp-api site check' } });
      found = looksLikeSite(r.status, await r.text());
    } catch (e) { found = false; }
  }
  if (!found) {
    throw new Error('그 주소에서 이 사이트를 찾지 못했습니다. Cloudflare에서 도메인 연결이 완료되어 https로 열리는지 확인하세요. ' +
      '확인이 계속 되지 않으면 서버 설정(wrangler.toml 또는 대시보드의 변수)의 SITE_URL에 주소를 넣어 다시 배포해도 됩니다.');
  }
  await setMetaStmt(env, 'site_url', v).run();
  return publicConfig(c, v);
}
