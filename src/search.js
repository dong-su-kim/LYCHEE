// 글 검색: FTS5 색인(post_search)에 글마다 '두 글자 조각을 사이트 키로 바꾼 기호'만 넣어 두고(stoken.js),
// 검색어도 같은 기호로 바꿔 찾은 뒤, 찾은 글만 풀어서 낱말이 정말 들어 있는지 확인합니다.
//
// 색인은 글을 올릴 때가 아니라 모아서 넣습니다(D1 쓰기 행 수: 하나씩이면 글당 7행쯤, 수백 개씩이면 1행쯤).
// - 새로 바뀐 글: 변경 번호(rev)가 지난번보다 큰 글을 검색할 때마다, 그리고 뒤에서 이어서 넣습니다
// - 예전 글: 색인을 처음 만들 때 있던 글을 최근 것부터 하루 BACK_DAY개까지(쓰기 한도 보호) 뒤에서 넣습니다
// 이 일은 모두 작업용 Durable Object의 'search' 인스턴스 하나에서만 하므로 서로 겹치지 않습니다.
//
// 색인 번호(rowid)는 글 번호가 아니라 '쓴 시각(초) × 2^21 + 글 번호 아래 21비트'입니다.
// 가져온 글은 번호와 시각 순서가 달라서, 이렇게 해야 최근 글부터 바로 끊어 읽을 수 있습니다.
import { q, all, first, batch, setMetaStmt } from './db.js';
import { keys, dec } from './crypto.js';
import { auth } from './accounts.js';
import { rowToPost } from './posts.js';
import { decoratePosts } from './plugins.js';
import { VISIBLE_SQL } from './npcs.js';
import { textTokens, queryTerms, textHasAll, sipToken, sipKey } from './stoken.js';
import { MUL, MASK, KEY_SQL, postKey } from './skey.js';

const ALGO = 1;                 // 조각 만드는 방식이 바뀌면 올림(색인을 처음부터 다시)
const SENTINEL = 1;             // 색인이 살아 있다는 표시(데이터베이스를 되돌리거나 옮기면 사라짐)
const CHUNK = 400;              // 한 번에 읽고 넣는 글 수(D1 묶음 하나)
const BACK_DAY = 20000;         // 예전 글은 하루 이만큼까지
const LIVE_PER_SEARCH = 2400;   // 검색 한 번에 먼저 넣는 새 글
const BACK_PER_SEARCH = 800;    // 검색 한 번에 넣는 예전 글(처음 검색부터 최근 글은 찾히게)
const PAGE = 20;                // 결과 한 쪽
const CAND = 200;               // 색인에서 한 번에 꺼내는 후보
const LOOPS = 10;               // 검색 한 번에 후보를 꺼내는 횟수(그 안에 다 못 채우면 '더 찾기')
const MAX_KEY = 9007199254740991;
/** 한도(시험용: .dev.vars의 DEV_ALLOW_LOCAL과 DEV_SIDX_*로 작게) */
function limits(env) {
  const dev = k => (env && env.DEV_ALLOW_LOCAL && Number(env[k]) > 0 ? Number(env[k]) : 0);
  return { chunk: dev('DEV_SIDX_CHUNK') || CHUNK, backDay: dev('DEV_SIDX_BACK_DAY') || BACK_DAY, livePer: dev('DEV_SIDX_LIVE') || LIVE_PER_SEARCH, backPer: dev('DEV_SIDX_BACK') || BACK_PER_SEARCH };
}

function today() { return new Date().toISOString().slice(0, 10); } // D1 한도는 UTC 0시에 초기화
const HAS_SQL = `EXISTS(SELECT 1 FROM post_search_docsize d WHERE d.id = ${KEY_SQL('p.')}) AS has`;

async function searchKey(env) { return sipKey((await keys(env)).sidx); }
const fpOf = K => sipToken(K, '\u0000fp');

/** 색인 상태(meta 'sidx'). 없거나 방식·키가 바뀌었거나 색인이 비었으면 새로 시작합니다 */
async function loadState(c) {
  const env = c.env;
  const K = await searchKey(env);
  const [m, s] = await batch(env, [
    q(env, "SELECT v FROM meta WHERE k = 'sidx'"),
    q(env, `SELECT EXISTS(SELECT 1 FROM post_search_docsize WHERE id = ${SENTINEL}) AS ok`),
  ]);
  let st = null;
  try { st = m[0] ? JSON.parse(m[0].v) : null; } catch (e) { st = null; }
  if (!st || st.v !== ALGO || st.fp !== fpOf(K) || !(s[0] && Number(s[0].ok))) st = await resetIndex(c, K);
  if (st.day !== today()) { st.day = today(); st.live = 0; st.back = 0; }
  return { st, K };
}

/** 색인을 비우고 처음부터: 지금 있는 글은 예전 글 차례로, 앞으로 바뀌는 글은 새 글 차례로 */
async function resetIndex(c, K) {
  const env = c.env;
  const [revRow, cnt] = await batch(env, [
    q(env, "SELECT n FROM counters WHERE k = 'rev'"),
    q(env, 'SELECT count(*) AS n FROM posts WHERE deleted = 0'),
  ]);
  const st = {
    v: ALGO, fp: fpOf(K), at: Date.now(),
    hi: [Number(revRow[0] && revRow[0].n) || 0, MAX_KEY], // 이 변경 번호까지는 예전 글 차례
    bf: [MAX_KEY, MAX_KEY],                               // 예전 글: 이 (시각, 번호)보다 앞의 글을 아직 넣어야 함
    total: Number(cnt[0] && cnt[0].n) || 0, done: 0,      // 예전 글 수(처음 셀 때)와 넣은 수
    day: today(), live: 0, back: 0,
  };
  await batch(env, [
    q(env, "INSERT INTO post_search(post_search) VALUES('delete-all')"),
    q(env, "INSERT INTO post_search(post_search, rank) VALUES('pgsz', 65536)"), // 행을 크게: D1은 행 수로 셉니다
    q(env, 'INSERT INTO post_search(rowid, t) VALUES (?, ?)', SENTINEL, 'z0sentinel'),
    setMetaStmt(env, 'sidx', JSON.stringify(st)),
  ]);
  return st;
}

/** 글 행들을 색인 문장으로. 지운 글은 빼고, 아직 없는 글만 넣습니다(있는 글은 고칠 때 이미 빠졌으므로 그대로) */
async function indexStmts(env, K, rows) {
  const stmts = [];
  let n = 0;
  const todo = rows.filter(r => !Number(r.deleted) && !Number(r.has));
  const texts = await Promise.all(todo.map(r => Promise.all([dec(env, r.content, 'post:' + r.id), dec(env, r.cw, 'post:' + r.id + ':cw')])));
  for (const r of rows) {
    if (Number(r.deleted) && Number(r.has)) stmts.push(q(env, 'DELETE FROM post_search WHERE rowid = ?', postKey(r.created_at, r.id)));
  }
  todo.forEach((r, i) => {
    stmts.push(q(env, 'INSERT INTO post_search(rowid, t) VALUES (?, ?)', postKey(r.created_at, r.id), textTokens(K, texts[i][0], texts[i][1])));
    n++;
  });
  return { stmts, n };
}

/** 새로 바뀐 글(변경 번호 순서). 돌려주는 값: 남았는지 */
async function livePass(c, st, K, max) {
  const env = c.env;
  const CH = limits(env).chunk;
  let left = max;
  while (left > 0) {
    const rows = await all(env, `SELECT p.id, p.created_at, p.deleted, p.content, p.cw, p.rev, ${HAS_SQL}
      FROM posts p WHERE (p.rev, p.id) > (?, ?) ORDER BY p.rev, p.id LIMIT ?`, st.hi[0], st.hi[1], Math.min(CH, left));
    if (!rows.length) return false;
    const { stmts, n } = await indexStmts(env, K, rows);
    const last = rows[rows.length - 1];
    st.hi = [Number(last.rev), Number(last.id)];
    st.live += n;
    await batch(env, [...stmts, setMetaStmt(env, 'sidx', JSON.stringify(st))]);
    left -= rows.length;
    if (rows.length < Math.min(CH, left + rows.length)) return false;
  }
  return true;
}

/** 오늘 예전 글을 더 넣어도 되는 수: 하루 몫에서 이미 넣은 것, 새 글(가져오기 등)이 쓴 몫을 뺌 */
function backAllowance(st, env) { return Math.max(0, limits(env).backDay - st.back - 3 * st.live); }

/** 예전 글(최근 것부터). 돌려주는 값: 남았는지 */
async function backPass(c, st, K, max) {
  const env = c.env;
  const CH = limits(env).chunk;
  if (!st.bf) return false;
  let left = Math.min(max, backAllowance(st, env));
  while (left > 0) {
    const rows = await all(env, `SELECT p.id, p.created_at, p.deleted, p.content, p.cw, ${HAS_SQL}
      FROM posts p WHERE (p.created_at, p.id) < (?, ?) AND p.deleted = 0 ORDER BY p.created_at DESC, p.id DESC LIMIT ?`, st.bf[0], st.bf[1], Math.min(CH, left));
    if (!rows.length) { st.bf = null; await setMetaStmt(env, 'sidx', JSON.stringify(st)).run(); return false; }
    const { stmts, n } = await indexStmts(env, K, rows);
    const last = rows[rows.length - 1];
    st.bf = [Number(last.created_at), Number(last.id)];
    st.back += n;
    st.done += rows.length;
    if (rows.length < Math.min(CH, left)) st.bf = null; // 끝까지 넣음
    await batch(env, [...stmts, setMetaStmt(env, 'sidx', JSON.stringify(st))]);
    left -= rows.length;
    if (!st.bf) return false;
  }
  return true;
}

// 같은 인스턴스 안에서 색인 일이 겹치지 않게(검색 둘이 동시에 와도 하나씩)
let RUNNING = Promise.resolve();
function serial(fn) {
  const run = RUNNING.then(fn, fn);
  RUNNING = run.catch(() => {});
  return run;
}

/** 색인 따라잡기. 돌려주는 값: { st, K, liveLeft, backLeft } */
export function catchUp(c, opts) {
  return serial(async () => {
    const { st, K } = await loadState(c);
    const liveLeft = await livePass(c, st, K, opts.live);
    const backLeft = opts.back > 0 && !liveLeft ? await backPass(c, st, K, opts.back) : !!st.bf;
    return { st, K, liveLeft, backLeft };
  });
}

/** 남은 일이 있으면 알람으로 이어서(검색 인스턴스의 alarm → searchAlarm) */
async function armMore(c, r, soon) {
  if (!c.ctx || !c.ctx.storage) return;
  const more = r.liveLeft || (r.st.bf && backAllowance(r.st, c.env) > 0);
  if (!more) return;
  const want = Date.now() + (soon ? 1000 : 30000);
  const cur = await c.ctx.storage.getAlarm();
  if (!cur || cur > want) await c.ctx.storage.setAlarm(want);
}

/** 검색 인스턴스의 알람: 남은 색인을 이어서. 한 번에 D1 질의 50번 안(묶음 2번 × 20)에서 */
export async function searchAlarm(c) {
  const L = limits(c.env);
  const r = await catchUp(c, { live: L.chunk * 10, back: L.chunk * 10 });
  await armMore(c, r, false);
}

/** 다른 곳(매일 할 일·가져오기 끝)에서 '색인할 것이 생겼다'고 알림 */
export async function searchKick(c) {
  if (!c.ctx || !c.ctx.storage) return;
  const cur = await c.ctx.storage.getAlarm();
  const want = Date.now() + 2000;
  if (!cur || cur > want) await c.ctx.storage.setAlarm(want);
}

/** 관리: 색인 상태(meta 'sidx' 행으로). 예전 글을 다 넣었으면 before가 0 */
export function searchStatusFrom(row) {
  let st = null;
  try { st = row && row.v ? JSON.parse(row.v) : null; } catch (e) { st = null; }
  if (!st) return { ready: false };
  return {
    ready: true, since: st.at, total: st.total, done: Math.min(st.done, st.total),
    before: st.bf ? (st.bf[0] === MAX_KEY ? Date.now() : st.bf[0]) : 0,
    today: st.day === today() ? st.back + st.live : 0, perDay: BACK_DAY,
  };
}

/** 관리: 색인을 처음부터 다시(상태를 지우면 다음 색인 때 새로 시작) */
export async function searchRebuild(c) {
  await serial(async () => {
    await q(c.env, "DELETE FROM meta WHERE k = 'sidx'").run();
    await loadState(c);
  });
  await searchKick(c);
  return searchStatusFrom(await first(c.env, "SELECT v FROM meta WHERE k = 'sidx'"));
}

function cleanOpts(o) {
  o = o && typeof o === 'object' ? o : {};
  const out = {};
  if (o.au !== undefined && o.au !== null && o.au !== '' && o.au !== 'all') out.au = Math.max(0, Number(o.au) || 0);
  const who = /^(u|n):(-?\d{1,9})$/.exec(String(o.who || ''));
  if (who) out.who = { kind: who[1], id: Number(who[2]) };
  const from = Number(o.from) || 0, to = Number(o.to) || 0;
  if (from > 0) out.from = from;
  if (to > 0) out.to = to;
  if (o.saved) out.saved = true;
  return out;
}

/**
 * 글 검색. query: 검색어(두 글자 이상 낱말이 하나는 있어야 함), opts: { au, who: 'u:멤버' | 'n:NPC', from, to(밀리초), saved },
 * cursor: 이어 찾을 자리(처음은 0). 돌려주는 값: { posts, cursor, hasMore, words, index: { pending, before } }
 */
export async function apiSearch(c, token, query, opts, cursor) {
  const env = c.env;
  const me = await auth(c, token);
  const o = cleanOpts(opts);
  const L = limits(env);
  const r = await catchUp(c, { live: L.livePer, back: L.backPer });
  const terms = queryTerms(r.K, query);
  if (!terms.tokens.length) throw new Error(terms.words.length ? '두 글자 이상인 낱말을 하나 이상 넣어 주세요.' : '찾을 낱말을 입력해 주세요.');
  const match = terms.tokens.map(t => '"' + t + '"').join(' ');

  let hi = Number(cursor) > 0 ? Number(cursor) : MAX_KEY;
  if (o.to) hi = Math.min(hi, (Math.floor(o.to / 1000) + 1) * MUL);
  const lo = o.from ? Math.max(SENTINEL, Math.floor(o.from / 1000) * MUL - 1) : SENTINEL;
  let where = `p.deleted = 0 AND ${VISIBLE_SQL('p.')}`;
  const args = [me.id, me.id];
  if (o.au !== undefined) { where += ' AND p.au = ?'; args.push(o.au); }
  if (o.who && o.who.kind === 'u') { where += ' AND p.user_id = ? AND p.npc = 0'; args.push(o.who.id); } // NPC 글은 쓴 멤버를 드러내지 않음
  if (o.who && o.who.kind === 'n') { where += ' AND p.npc = ?'; args.push(o.who.id); }
  if (o.saved) { where += ' AND p.root_id IN (SELECT root_id FROM thread_saves WHERE user_id = ?)'; args.push(me.id); }
  if (o.from) { where += ' AND p.created_at >= ?'; args.push(o.from); }
  if (o.to) { where += ' AND p.created_at <= ?'; args.push(o.to); }

  const found = [];
  let next = hi, done = false;
  outer:
  for (let loop = 0; loop < LOOPS; loop++) {
    const ks = (await all(env, 'SELECT rowid AS k FROM post_search WHERE post_search MATCH ? AND rowid < ? AND rowid > ? ORDER BY rowid DESC LIMIT ?', match, next, lo, CAND)).map(x => Number(x.k));
    if (!ks.length) { done = true; break; }
    const rows = await all(env, `SELECT p.*, ${KEY_SQL('p.')} AS _k FROM json_each(?) j JOIN posts p
      ON p.created_at >= (j.value / ${MUL}) * 1000 AND p.created_at < (j.value / ${MUL} + 1) * 1000 AND (p.id & ${MASK}) = (j.value % ${MUL})
      WHERE ${where}`, JSON.stringify(ks), ...args);
    const byKey = new Map(rows.map(x => [Number(x._k), x]));
    for (const k of ks) {
      next = k;
      const row = byKey.get(k);
      if (!row) continue;
      const p = await rowToPost(env, row);
      if (!textHasAll(terms.words, p.content, p.cw)) continue;
      found.push(p);
      if (found.length >= PAGE) break outer;
    }
    if (ks.length < CAND) { done = true; break; }
  }
  // 마지막 후보까지 다 봤으면 끝. 쪽을 채우고 멈췄거나 정한 횟수를 다 썼으면 그 자리(next)부터 이어서
  const hasMore = !done;
  const posts = await decoratePosts(c, found);
  await armMore(c, r, true);
  return {
    posts, words: terms.words,
    cursor: hasMore ? next : 0, hasMore,
    index: { pending: r.liveLeft, before: r.st.bf ? (r.st.bf[0] === MAX_KEY ? Date.now() : r.st.bf[0]) : 0 },
  };
}
