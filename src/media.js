// 글에 붙이는 사진(글 하나에 4장까지).
// 사진 파일은 암호화하지 않습니다. 어느 글에 어떤 사진이 붙었는지(주소 목록)만 글 내용처럼 암호화해 둡니다.
//
// 저장 위치
//   - 구글 드라이브(기본): 브라우저가 서버에서 서명한 허가증을 받아 구글 도우미에게 바로 보냄 → https://lh3.googleusercontent.com/d/<id>
//   - Cloudflare R2(선택): wrangler.toml에 MEDIA 버킷을 연결했을 때 설정에서 고를 수 있음.
//     브라우저 → POST /media/upload → 'r2:m/<계정>/<무작위>.jpg' 로 적고, 화면은 GET /media/m/… 로 받아 봄
//     R2 파일은 media_files 표에 붙은 글과 함께 적어 두고, 글을 지우거나 사진을 빼면 같이 지웁니다.
//     올렸지만 글에 붙지 않은 파일(쓰다 만 글)은 하루 지나면 정리합니다.
//   - 드라이브 사진도 새 도우미(2판)가 준 영수증으로 'g:<파일 id>'로 기록해 R2처럼 글과 함께 관리합니다.
//     글을 지우거나 사진을 빼면 도우미에게 링크 공개를 끄고 휴지통으로 보내라고 하고(못 하면 하루 작업에서 다시),
//     올렸지만 글에 붙지 않은 사진은 7일 지나면 같은 방법으로 정리합니다. 기록이 없는 사진(예전에 올린 것)은 건드리지 않습니다.
import { q, all, batch, setMetaStmt, takeRate } from './db.js';
import { enc, dec, b64enc, randomBytes, hmacKey, hmac, utf8, sameBytes } from './crypto.js';
import { helperReady, helperConf, helperCall, imageTickets } from './helper.js';
import { makeCtx } from './context.js';
import { withSchema } from './schema.js';
import { publicError } from './util.js';

export const MEDIA_MAX = 4;
const MAX_BYTES = 4 * 1024 * 1024; // 도우미와 같은 한도
const DRIVE_RE = /^https:\/\/lh3\.googleusercontent\.com\/d\/[A-Za-z0-9_-]{2,200}$/;
const KEY_RE = /^m\/\d{1,9}\/[A-Za-z0-9_-]{22}\.(?:jpg|png|gif|webp)$/;
const R2_RE = /^r2:(m\/\d{1,9}\/[A-Za-z0-9_-]{22}\.(?:jpg|png|gif|webp))$/;
const DRIVE_ID_RE = /^https:\/\/lh3\.googleusercontent\.com\/d\/([A-Za-z0-9_-]{2,200})$/;
const GKEY_RE = /^g:[A-Za-z0-9_-]{2,200}$/;
const DRIVE_ORPHAN_DAYS = 7;
const RATE = { post: ['mpost_', 120], import: ['mimp_', 3000] }; // 한 시간에

function chunks(list, n) { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; }
const marks = n => Array(n).fill('?').join(',');

/** 브라우저가 보낸 사진 목록 검사: [{ u, w, h, a }] */
export function cleanMedia(v) {
  if (v == null) return [];
  if (!Array.isArray(v)) throw new Error('이미지 목록을 읽지 못했습니다.');
  if (v.length > MEDIA_MAX) throw new Error('이미지는 글 하나에 ' + MEDIA_MAX + '장까지 첨부할 수 있습니다.');
  const seen = new Set();
  return v.map(x => {
    x = x || {};
    const u = String(x.u || '').trim();
    if (!DRIVE_RE.test(u) && !R2_RE.test(u)) throw new Error('이미지 주소가 올바르지 않습니다. 이미지를 다시 업로드해 주세요.');
    if (seen.has(u)) throw new Error('같은 이미지를 두 번 첨부했습니다.');
    seen.add(u);
    const out = { u };
    const dim = n => { n = Math.round(Number(n) || 0); return n > 0 && n <= 20000 ? n : 0; };
    const w = dim(x.w), h = dim(x.h);
    if (w && h) { out.w = w; out.h = h; }
    const a = String(x.a == null ? '' : x.a).replace(/[\u0000-\u001F\u007F]+/g, ' ').trim().slice(0, 1500);
    if (a) out.a = a;
    return out;
  });
}
/** 목록 중 R2 파일 이름들 */
export function r2Keys(list) { return (list || []).map(m => (String(m.u || '').match(R2_RE) || [])[1]).filter(Boolean); }
/** 목록 중 드라이브 사진의 기록 이름 'g:<파일 id>'들(기록이 있는지는 따로 확인) */
export function driveKeys(list) { return (list || []).map(m => (String(m.u || '').match(DRIVE_ID_RE) || [])[1]).filter(Boolean).map(id => 'g:' + id); }
/** keys 중 media_files에 기록된 것 */
export async function knownKeys(env, keys) {
  const found = new Set();
  for (const g of chunks(keys || [], 90)) (await all(env, `SELECT key FROM media_files WHERE key IN (${marks(g.length)})`, ...g)).forEach(r => found.add(r.key));
  return found;
}
/** 글 사진 중 서버가 기록해 둔 파일: R2 전부 + 기록된 드라이브 사진 */
export async function trackedKeys(env, list) {
  const g = driveKeys(list);
  const known = g.length ? await knownKeys(env, g) : new Set();
  return r2Keys(list).concat(g.filter(k => known.has(k)));
}

export async function encMedia(env, list, id) { return list && list.length ? enc(env, JSON.stringify(list), 'post:' + id + ':media') : ''; }
export async function decMedia(env, v, id) {
  if (!v) return [];
  try {
    const a = JSON.parse(await dec(env, v, 'post:' + id + ':media'));
    return Array.isArray(a) ? a.slice(0, MEDIA_MAX) : [];
  } catch (e) { return []; }
}

/** 새로 붙일 사진(R2·기록된 드라이브)이 내가 올린 것이고 다른 글에 붙지 않았는지(이 글에 이미 붙은 것은 괜찮음) */
export async function checkOwned(env, keys, uid, postId) {
  if (!keys.length) return;
  const rows = [];
  for (const g of chunks(keys, 90)) rows.push(...await all(env, `SELECT key, user_id, post_id FROM media_files WHERE key IN (${marks(g.length)})`, ...g));
  const m = new Map(rows.map(r => [r.key, r]));
  for (const k of keys) {
    const r = m.get(k);
    if (!r || Number(r.user_id) !== uid || (Number(r.post_id) && Number(r.post_id) !== Number(postId))) {
      throw new Error('업로드한 이미지를 찾지 못했습니다. 이미지를 제거하고 다시 업로드해 주세요.');
    }
  }
}
/** 같은 묶음 안에서 사진(R2·기록된 드라이브)을 글에 붙이는 문장 */
export function attachStmt(env, keys, uid, postId, fromId) {
  return q(env, `UPDATE media_files SET post_id = ? WHERE key IN (${marks(keys.length)}) AND user_id = ? AND post_id IN (0, ?, ?)`, postId, ...keys, uid, postId, Number(fromId) || postId);
}

/**
 * 글에서 떨어진 사진 정리. R2는 파일과 기록을 바로 지웁니다.
 * 드라이브는 기록을 '붙지 않음(오래됨)'으로 돌려 두고 도우미에게 링크 공개 끄기·휴지통을 맡깁니다(못 하면 하루 작업에서 다시).
 * later: 응답을 보낸 뒤 할 일로 넘기는 함수(waitUntil). 없으면 끝날 때까지 기다립니다
 */
export async function dropMedia(env, keys, later) {
  keys = keys || [];
  const r2 = keys.filter(k => KEY_RE.test(k)), g = keys.filter(k => GKEY_RE.test(k));
  if (r2.length) {
    if (env.MEDIA) {
      for (const part of chunks(r2, 1000)) {
        try { await env.MEDIA.delete(part); } catch (e) { console.error('r2 delete', e); }
      }
    }
    for (const part of chunks(r2, 90)) await q(env, `DELETE FROM media_files WHERE key IN (${marks(part.length)})`, ...part).run();
  }
  if (g.length) {
    for (const part of chunks(g, 90)) await q(env, `UPDATE media_files SET post_id = 0, created_at = 0 WHERE key IN (${marks(part.length)})`, ...part).run();
    const p = trashDrive(env, g).catch(e => console.error('drive trash', e));
    if (later) later(p); else await p;
  }
}
export const dropR2 = dropMedia;

/** 도우미에게 드라이브 사진 정리를 맡기고, 정리했거나 정리 대상이 아닌 것은 기록에서 뺍니다(다시 글에 붙은 것은 그대로) */
export async function trashDrive(env, keys) {
  const h = await helperConf(env);
  if (!h) return 0;
  let n = 0;
  for (const part of chunks(keys, 100)) {
    const r = await helperCall(env, 'trash', { ids: part.map(k => k.slice(2)) }, h);
    const gone = [].concat((r && r.done) || [], (r && r.skipped) || []).map(id => 'g:' + id).filter(k => part.includes(k));
    for (const gg of chunks(gone, 90)) await q(env, `DELETE FROM media_files WHERE key IN (${marks(gg.length)}) AND post_id = 0`, ...gg).run();
    n += gone.length;
  }
  return n;
}

/** 글 번호들에 붙은 사진(R2·기록된 드라이브) 정리 */
export async function dropPostMedia(env, postIds, later) {
  const keys = [];
  for (const g of chunks((postIds || []).filter(Boolean), 90)) {
    keys.push(...(await all(env, `SELECT key FROM media_files WHERE post_id IN (${marks(g.length)})`, ...g)).map(r => r.key));
  }
  await dropMedia(env, keys, later);
}

/** 하루 한 번: 올렸지만 글에 붙지 않은 사진 정리(R2는 하루, 드라이브는 7일 지난 것) */
export async function cleanOrphans(env) {
  return withSchema(env, () => cleanOrphansNow(env));
}
async function cleanOrphansNow(env) {
  const old = Date.now() - 24 * 3600e3;
  for (let round = 0; round < 10; round++) {
    const rows = await all(env, "SELECT key FROM media_files WHERE post_id = 0 AND created_at < ? AND key NOT LIKE 'g:%' LIMIT 1000", old);
    if (!rows.length) break;
    await dropMedia(env, rows.map(r => r.key));
    if (rows.length < 1000) break;
  }
  // 시험용(.dev.vars의 DEV_ALLOW_LOCAL과 DEV_DRIVE_ORPHAN_MS): 기다리는 시간을 짧게
  const wait = env.DEV_ALLOW_LOCAL && Number(env.DEV_DRIVE_ORPHAN_MS) > 0 ? Number(env.DEV_DRIVE_ORPHAN_MS) : DRIVE_ORPHAN_DAYS * 24 * 3600e3;
  const oldDrive = Date.now() - wait;
  for (let round = 0; round < 5; round++) {
    const rows = await all(env, "SELECT key FROM media_files WHERE post_id = 0 AND created_at < ? AND key LIKE 'g:%' LIMIT 200", oldDrive);
    if (!rows.length) break;
    if (!(await trashDrive(env, rows.map(r => r.key)))) break; // 도우미가 없거나 하나도 정리하지 못함: 내일 다시
    if (rows.length < 200) break;
  }
}

/**
 * 드라이브에 사진을 올린 뒤 브라우저가 부릅니다: 도우미 영수증이 맞으면 'g:<파일 id>'로 기록합니다(아직 글에 붙지 않음).
 * 영수증은 도우미가 비밀값으로 서명한 것이라, 내가 올리지 않은 파일은 기록할 수 없습니다. 예전 도우미는 영수증이 없어 기록하지 않습니다.
 */
export async function apiMediaRegister(c, token, items) {
  const me = await c.auth(token);
  const h = await helperConf(c.env);
  if (!h || !Array.isArray(items)) return { n: 0 };
  const k = await hmacKey(utf8(String(h.secret)));
  const now = Date.now();
  const stmts = [];
  for (const x of items.slice(0, 20)) {
    const m = String((x && x.u) || '').match(DRIVE_ID_RE);
    const rc = String((x && x.rc) || '');
    if (!m || !rc || rc.length > 100) continue;
    let ok = false;
    for (const sub of ['post', 'import']) {
      const want = b64enc(await hmac(k, utf8('rp-receipt|' + m[1] + '|' + me.id + '|' + sub)), true);
      if (sameBytes(utf8(want), utf8(rc))) ok = true;
    }
    if (ok) stmts.push(q(c.env, 'INSERT OR IGNORE INTO media_files (key, user_id, post_id, size, created_at) VALUES (?, ?, 0, 0, ?)', 'g:' + m[1], me.id, now));
  }
  if (stmts.length) await batch(c.env, stmts);
  return { n: stmts.length };
}

// ───── 저장 위치 ─────
/** pref: meta.media_store 값. 드라이브가 기본, R2는 연결돼 있고 골랐을 때 */
export async function mediaInfo(env, pref) {
  const r2 = !!env.MEDIA;
  const drive = await helperReady(env);
  const want = pref === 'r2' ? 'r2' : 'drive';
  const store = want === 'r2' && r2 ? 'r2' : drive ? 'drive' : r2 ? 'r2' : '';
  return { max: MEDIA_MAX, store, pref: want, r2, drive };
}

export async function apiMediaInfo(c, token) {
  await c.auth(token, [q(c.env, "SELECT v FROM meta WHERE k = 'media_store'")]);
  return mediaInfo(c.env, (c.extra[0][0] || {}).v);
}

/** 설정: 사진 저장 위치(드라이브 / R2). 이미 올린 사진은 옮기지 않습니다 */
export async function apiSetMediaStore(c, token, which) {
  await c.auth(token);
  which = which === 'r2' ? 'r2' : 'drive';
  if (which === 'r2' && !c.env.MEDIA) throw new Error('R2 버킷이 연결되어 있지 않습니다. 설치 안내의 ‘이미지를 R2에 저장하기’를 먼저 진행해 주세요.');
  await setMetaStmt(c.env, 'media_store', which).run();
  return mediaInfo(c.env, which);
}

/** 드라이브에 올릴 사진 허가증. purpose: 'post'(최대 4장) | 'import'(한 번에 20장까지) */
export async function apiMediaTickets(c, token, n, purpose) {
  const me = await c.auth(token);
  const p = purpose === 'import' ? 'import' : 'post';
  n = Math.max(1, Math.min(p === 'import' ? 20 : MEDIA_MAX, Math.floor(Number(n) || 1)));
  if (!(await helperReady(c.env))) throw new Error('구글 도우미가 연결되지 않아 이미지를 업로드할 수 없습니다. 설정 → 구글 도우미를 먼저 연결하세요.');
  await takeRate(c.env, RATE[p][0] + me.id, RATE[p][1], 3600, n);
  return { tickets: await imageTickets(c.env, me, p, n) };
}

// ───── R2: 올리기·보여 주기·(내보내기용) 드라이브 사진 받아 오기 ─────
function sniff(b) {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg', type: 'image/jpeg' };
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { ext: 'png', type: 'image/png' };
  if (b.length > 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return { ext: 'gif', type: 'image/gif' };
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return { ext: 'webp', type: 'image/webp' };
  return null;
}

function jsonRes(obj, cors, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, cors || {}),
  });
}

/** POST /media/upload?purpose=post|import  (몸통: 사진 파일 그대로, 머리: X-Token) → { ok, value: { u } } */
export async function mediaUpload(req, env, ctx, cors) {
  try {
    if (!env.MEDIA) throw new Error('이 사이트에는 R2 버킷이 연결되어 있지 않습니다.');
    const c = makeCtx(req, env, ctx);
    const me = await c.auth(req.headers.get('X-Token') || '');
    const p = new URL(req.url).searchParams.get('purpose') === 'import' ? 'import' : 'post';
    if (Number(req.headers.get('Content-Length') || 0) > MAX_BYTES) throw new Error('이미지는 4MB 이하만 업로드할 수 있습니다.');
    await takeRate(env, RATE[p][0] + me.id, RATE[p][1], 3600);
    const buf = new Uint8Array(await req.arrayBuffer());
    if (!buf.length) throw new Error('이미지 파일이 비어 있습니다.');
    if (buf.length > MAX_BYTES) throw new Error('이미지는 4MB 이하만 업로드할 수 있습니다.');
    const kind = sniff(buf);
    if (!kind) throw new Error('jpg, png, webp, gif 이미지만 업로드할 수 있습니다.');
    const key = 'm/' + me.id + '/' + b64enc(randomBytes(16), true) + '.' + kind.ext;
    await env.MEDIA.put(key, buf, { httpMetadata: { contentType: kind.type, cacheControl: 'public, max-age=31536000, immutable' } });
    await withSchema(env, () => q(env, 'INSERT INTO media_files (key, user_id, post_id, size, created_at) VALUES (?, ?, 0, ?, ?)', key, me.id, buf.length, Date.now()).run());
    return jsonRes({ ok: true, value: { u: 'r2:' + key } }, cors);
  } catch (e) {
    return jsonRes({ ok: false, error: publicError('mediaUpload', e) }, cors);
  }
}

/** GET /media/m/… : R2 사진. 주소를 아는 사람은 볼 수 있습니다(드라이브의 '링크가 있는 사람'과 같음) */
export async function mediaGet(req, env, key) {
  if (!env.MEDIA || !KEY_RE.test(key)) return new Response('not found', { status: 404 });
  const obj = await env.MEDIA.get(key, { onlyIf: req.headers });
  if (!obj) return new Response('not found', { status: 404 });
  const h = new Headers();
  obj.writeHttpMetadata(h);
  h.set('ETag', obj.httpEtag);
  h.set('Cache-Control', 'public, max-age=31536000, immutable');
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Access-Control-Allow-Origin', '*'); // 내보내기에서 화면이 다른 주소(Pages)일 때도 읽을 수 있게
  h.set('Cross-Origin-Resource-Policy', 'cross-origin');
  h.set('Content-Security-Policy', "default-src 'none'");
  if (!('body' in obj) || !obj.body) return new Response(null, { status: 304, headers: h });
  return new Response(req.method === 'HEAD' ? null : obj.body, { status: 200, headers: h });
}

/**
 * POST /media/proxy {token, url}: 내보내기에서 드라이브 사진을 받아 옵니다.
 * 구글 사진 주소는 다른 사이트의 화면이 바로 읽지 못하게 막혀 있을 수 있어서, 서버가 대신 받아 그대로 넘깁니다.
 * 구글 사진 주소(lh3.googleusercontent.com/d/…)만 받습니다.
 */
export async function mediaProxy(req, env, ctx, cors) {
  const fail = (msg, status) => new Response(msg, { status, headers: Object.assign({ 'Content-Type': 'text/plain; charset=utf-8' }, cors || {}) });
  let body;
  try { body = JSON.parse(await req.text()); } catch (e) { return fail('bad request', 400); }
  const url = String((body && body.url) || '');
  if (!DRIVE_RE.test(url)) return fail('not allowed', 400);
  try {
    const c = makeCtx(req, env, ctx);
    const me = await c.auth(String((body && body.token) || ''));
    await takeRate(env, 'mprox_' + me.id, 5000, 3600);
  } catch (e) { return fail('auth', 401); }
  let r;
  try { r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'lychee export' } }); } catch (e) { return fail('fetch failed', 502); }
  const type = r.headers.get('content-type') || '';
  if (!r.ok || !/^image\//i.test(type)) return fail('not an image', 502);
  if (Number(r.headers.get('content-length') || 0) > 25 * 1024 * 1024) return fail('too big', 413);
  return new Response(r.body, { headers: Object.assign({ 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, cors || {}) });
}
