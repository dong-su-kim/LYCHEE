// D1 도우미
export function q(env, sql, ...binds) { return env.DB.prepare(sql).bind(...binds); }
export async function first(env, sql, ...binds) { return q(env, sql, ...binds).first(); }
export async function all(env, sql, ...binds) { return (await q(env, sql, ...binds).all()).results || []; }
/** 여러 문장을 한 번에(한 왕복, 하나의 트랜잭션). 결과는 문장마다 행 배열 */
export async function batch(env, stmts) { return (await env.DB.batch(stmts)).map(r => r.results || []); }

/** 변경 번호(rev)를 올리는 문장. 같은 batch 안에서 REV_NOW로 새 번호를 씁니다 */
export const BUMP_REV = "UPDATE counters SET n = n + 1 WHERE k = 'rev' RETURNING n";
export const REV_NOW = "(SELECT n FROM counters WHERE k = 'rev')";
export function bumpRev(env) { return q(env, BUMP_REV); }

export async function counters(env, keys) {
  const rows = await all(env, `SELECT k, n FROM counters WHERE k IN (${keys.map(() => '?').join(',')})`, ...keys);
  const out = {};
  keys.forEach(k => { out[k] = 0; });
  rows.forEach(r => { out[r.k] = Number(r.n) || 0; });
  return out;
}
/** 번호 하나 받기(글·계정·세계관 번호) */
export async function nextSeq(env, k) {
  const r = await first(env, 'UPDATE counters SET n = n + 1 WHERE k = ? RETURNING n', k);
  if (!r) throw new Error('번호표(' + k + ')가 없습니다. 데이터베이스 준비(migrations)를 먼저 하세요.');
  return Number(r.n);
}

export async function getMeta(env, k) {
  const r = await first(env, 'SELECT v FROM meta WHERE k = ?', k);
  return r ? r.v : null;
}
export function setMetaStmt(env, k, v) {
  return q(env, 'INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, String(v));
}
export function delMetaStmt(env, k) { return q(env, 'DELETE FROM meta WHERE k = ?', k); }

// ───── 너무 잦은 시도 막기 ─────
export const TOO_MANY = '시도가 너무 많습니다. 잠시 후 다시 시도하세요.';

/**
 * 시도 한 번을 먼저 세고(한 문장이라 동시에 여러 요청이 와도 정확히 셈), max를 넘으면 막습니다.
 * 예전처럼 '확인 → 나중에 세기'로 하면 동시에 보낸 요청이 그 사이로 빠져나갑니다.
 */
export async function takeRate(env, key, max, windowSec, amount) {
  const now = Date.now();
  const k = Math.max(1, Math.floor(Number(amount) || 1)); // 한 번에 여러 개(사진 허가증 여러 장)
  const r = await first(env, `INSERT INTO rate (k, n, reset_at) VALUES (?1, ?4, ?2)
    ON CONFLICT(k) DO UPDATE SET
      n = CASE WHEN rate.reset_at <= ?3 THEN ?4 ELSE rate.n + ?4 END,
      reset_at = CASE WHEN rate.reset_at <= ?3 THEN ?2 ELSE rate.reset_at END
    RETURNING n`, key, now + windowSec * 1000, now, k);
  if (r && Number(r.n) > max) throw new Error(TOO_MANY);
}
/** 성공했을 때 그 사람(그 접속 주소)의 실패 횟수 지우기 */
export function clearRateStmt(env, key) { return q(env, 'DELETE FROM rate WHERE k = ?', key); }

/** 요청한 곳의 IP(Cloudflare가 붙여 줌). 없으면(내 컴퓨터 시험) 'local' */
export function clientIp(c) {
  const h = c && c.req && c.req.headers;
  const ip = h && typeof h.get === 'function' ? String(h.get('CF-Connecting-IP') || '').trim() : '';
  return ip.slice(0, 64) || 'local';
}

// ───── 사이트 잠금(관리 계정) ─────
// 잠그면 counters의 site_lock에 잠근 시각이 들어갑니다(0이면 열림). 글을 읽는 일과 각자의 설정(북마크·알림 등)만 됩니다
export const LOCK_MSG = '관리 계정이 사이트를 잠가 두었습니다. 잠금이 풀릴 때까지 글을 읽을 수만 있습니다.';
export async function assertOpen(env) {
  const r = await first(env, "SELECT n FROM counters WHERE k = 'site_lock'");
  if (r && Number(r.n) > 0) throw new Error(LOCK_MSG);
}
