// 무거운 일: 마스토돈 가져오기·타래 다시 잇기·보관함 목록·내보내기·통째 백업.
// 이 함수들은 Worker(한 번에 계산 10ms)가 아니라 작업용 Durable Object 'Job'(한 번에 30초) 안에서 돕니다.
// 한 번에 하나씩만 돌아서 시트 버전의 '잠금'과 같은 역할도 합니다.
import { isMissingTable } from './schema.js';
import { ARCHIVE_BASE, IMPORT_MAX_LENGTH, CW_IMPORT_MAX, cleanText, cleanLine, mentionStr } from './util.js';
import { q, all, first, batch, BUMP_REV, REV_NOW, getMeta, setMetaStmt, takeRate } from './db.js';
import { enc, idx, b64enc } from './crypto.js';
import { auth, publicUsers } from './accounts.js';
import { auId, publicAus } from './aus.js';
import { markGone } from './gone.js';
import { rowsToPosts, syncArchiveMentions, applyImportLikes } from './posts.js';
import { forViewer, hiddenFor, VISIBLE_SQL, NPC_BASE, NPCS_SQL, npcUseProblem } from './npcs.js';
import { helperReady, helperCall, helperConf } from './helper.js';
import { cleanMedia, r2Keys, driveKeys, knownKeys, encMedia, attachStmt, dropPostMedia, MEDIA_MAX } from './media.js';

const te = new TextEncoder();

const VISIBILITY = { public: 1, unlisted: 1, private: 1, direct: 1 };
const REMOVED = 'removed'; // 가져온 글을 하나씩 지운 표시(다시 가져와도 되살리지 않음)
const ID_CHUNK = 90;       // D1 한 문장에 넣을 수 있는 값은 100개까지

// 디스코드 기록에는 답글 관계가 없어서, 글마다 어느 대화(채널)인지를 source_mentions에 'ch:<색인>' 줄로 남기고
// relinkArchive가 같은 대화의 글을 쓴 시각 순으로 잇습니다. 이 시간(시간 단위) 이상 끊기면 새 타래(0이면 나누지 않음)
const LANE_RE = /(?:^|\n)ch:(\S+)/;
const GAP_DEFAULT = 72;
const srcName = meta => ({ x: '트위터', discord: '디스코드' })[meta && meta.src] || '마스토돈';
async function laneGaps(env) {
  try { return JSON.parse((await getMeta(env, 'discord_gaps')) || '{}'); } catch (e) { return {}; }
}

async function actorMap(env) {
  try { return JSON.parse((await getMeta(env, 'masto_actors')) || '{}'); } catch (e) { return {}; }
}
function chunks(list, n) { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; }

/** 여러 문장을 나눠 실행. 묶음마다 변경 번호를 올려서 동기화 중인 화면이 중간 상태를 놓치지 않게 합니다 */
async function writeInGroups(c, stmts, size) {
  let rev = 0;
  for (const g of chunks(stmts, size || 150)) {
    const res = await batch(c.env, [q(c.env, BUMP_REV), ...g]);
    rev = Number(res[0][0].n);
  }
  if (rev) c.changed(rev);
  return rev;
}

/**
 * 가져온 글 묶음(최대 500개)을 넣습니다. 같은 글(원래 주소 기준)은 건너뜁니다.
 * meta: { actorUri, au, src, gap, npc?: { id }, npcMove? }  chunk: [{ uri, createdAt, content, cw, replyUri, mentions: [actorUri], visibility, channel }]
 * channel·gap은 답글 관계가 없는 기록(디스코드 플러그인)용: 같은 대화의 글을 시각 순으로 잇고, gap시간 이상 끊기면 타래를 나눕니다
 * npc를 주면 함께 쓰는 NPC의 글로 넣습니다(이 계정의 글이 아니므로 원래 계정을 내 계정에 묶지 않음).
 * npcMove면 내가 이미 가져온 같은 글도 그 NPC의 글로 바꿉니다(구분이 정해진 NPC면 그 구분의 글만). 반환의 moved
 */
export async function apiImportMastodon(c, token, meta, chunk) {
  const me = await auth(c, token);
  const env = c.env;
  const actorUri = String((meta && meta.actorUri) || '').trim();
  const importAu = await auId(env, meta && meta.au);
  if (!/^https?:\/\/\S+$/.test(actorUri) || actorUri.length > 300) throw new Error(srcName(meta) + ' 계정 주소를 읽지 못했습니다.');
  let npcId = 0;
  let npcAu = 0;
  if (meta && meta.npc) {
    npcId = Number(meta.npc.id) || 0;
    if (!(npcId > 0)) throw new Error('글을 올릴 NPC를 골라 주세요.');
    const npcRows = await all(env, NPCS_SQL);
    if (npcUseProblem({ id: npcId }, npcRows, importAu)) throw new Error('고른 NPC는 이 구분에서 쓸 수 없습니다. 구분이나 NPC를 바꿔 주세요.');
    npcAu = Number(npcRows.find(x => Number(x.id) === npcId).au) || 0;
  }
  const npcMove = !!(npcId && meta.npcMove);
  if (!Array.isArray(chunk) || chunk.length > 500) throw new Error('한 번에 500개까지 보낼 수 있습니다.');

  const rows = [];
  chunk.forEach(x => {
    x = x || {};
    const uri = String(x.uri || '').trim();
    const createdAt = Number(x.createdAt);
    if (!/^https?:\/\/\S+$/.test(uri) || uri.length > 500 || !(createdAt > 0)) return;
    const content = cleanText(String(x.content || '').slice(0, IMPORT_MAX_LENGTH), IMPORT_MAX_LENGTH, '글');
    const cw = cleanLine(String(x.cw || '').slice(0, CW_IMPORT_MAX), CW_IMPORT_MAX, 'CW 문구');
    const replyUri = String(x.replyUri || '').trim();
    const channel = String(x.channel || '').trim();
    const mentions = (Array.isArray(x.mentions) ? x.mentions : [])
      .map(a => String(a || '').trim())
      .filter(a => /^https?:\/\/\S+$/.test(a) && a.length <= 300)
      .slice(0, 50);
    let media = [];
    try { media = cleanMedia(Array.isArray(x.media) ? x.media.slice(0, MEDIA_MAX) : []); } catch (e) { media = []; } // 사진이 이상하면 사진만 빼고 글은 가져옵니다
    if (!content.trim() && !media.length) return;
    rows.push({
      uri, createdAt, content, cw, mentions, media,
      channel: /^https?:\/\/\S+$/.test(channel) && channel.length <= 300 ? channel : '',
      replyUri: /^https?:\/\/\S+$/.test(replyUri) && replyUri.length <= 500 ? replyUri : '',
      visibility: VISIBILITY[x.visibility] ? x.visibility : '',
    });
  });
  // R2 사진과 기록된 드라이브 사진은 내가 올렸고 아직 글에 붙지 않은 것만(아니면 그 사진만 뺍니다). 기록이 없는 드라이브 사진은 그대로
  const r2Ask = [].concat(...rows.map(r => r2Keys(r.media)));
  const gAll = [].concat(...rows.map(r => driveKeys(r.media)));
  const gKnown = gAll.length ? await knownKeys(env, gAll) : new Set();
  const askKeys = r2Ask.concat(gAll.filter(k => gKnown.has(k)));
  const ok = new Set();
  for (const g of chunks(askKeys, ID_CHUNK)) {
    (await all(env, `SELECT key FROM media_files WHERE key IN (${g.map(() => '?').join(',')}) AND user_id = ? AND post_id = 0`, ...g, me.id)).forEach(f => ok.add(f.key));
  }
  const keyOf = m => (/^r2:/.test(m.u) ? m.u.slice(3) : driveKeys([m])[0] || '');
  rows.forEach(r => {
    r.media = r.media.filter(m => { const k = keyOf(m); return !k || (k.indexOf('g:') === 0 && !gKnown.has(k)) || ok.has(k); });
    r.keys = r.media.map(keyOf).filter(k => k && (k.indexOf('g:') !== 0 || gKnown.has(k)));
  });

  // 계정 주소는 원문 대신 HMAC 색인으로만 남깁니다
  const map = await actorMap(env);
  const actorKey = await idx(env, actorUri);
  if (map[actorKey] && map[actorKey] !== me.id) {
    const other = c.users.find(u => u.id === map[actorKey]);
    throw new Error('이 ' + srcName(meta) + ' 계정은 이미 @' + (other ? other.handle : '다른 사람') + ' 계정으로 불러왔습니다. 각자 자신의 계정으로 로그인해 불러오세요.');
  }
  if (!npcId && map[actorKey] !== me.id) {
    map[actorKey] = me.id;
    await setMetaStmt(env, 'masto_actors', JSON.stringify(map)).run();
  }
  const lanes = new Map();
  for (const ch of new Set(rows.map(r => r.channel).filter(Boolean))) lanes.set(ch, await idx(env, ch));
  if (lanes.size) {
    const gaps = await laneGaps(env);
    const g = Number(meta && meta.gap);
    const gap = Number.isFinite(g) && g >= 0 ? Math.min(Math.round(g), 8760) : GAP_DEFAULT;
    const before = JSON.stringify(gaps);
    lanes.forEach(k => { gaps[k] = gap; });
    if (JSON.stringify(gaps) !== before) await setMetaStmt(env, 'discord_gaps', JSON.stringify(gaps)).run();
  }
  for (const r of rows) {
    r.uriKey = await idx(env, r.uri);
    r.replyKey = await idx(env, r.replyUri);
    r.mentionKeys = (await Promise.all(r.mentions.map(a => idx(env, a)))).concat(r.channel ? 'ch:' + lanes.get(r.channel) : []).join('\n');
  }

  // 이미 있는 글 찾기(원래 주소 색인)
  const known = new Map();
  for (const g of chunks(Array.from(new Set(rows.map(r => r.uriKey))), ID_CHUNK)) {
    (await all(env, `SELECT id, user_id, deleted, content, visibility, au, npc, source_uri FROM posts WHERE source_uri IN (${g.map(() => '?').join(',')})`, ...g))
      .forEach(f => known.set(f.source_uri, f));
  }

  const fresh = [];
  const stmts = [];
  let skipped = 0;
  let revived = 0;
  let moved = 0;
  for (const r of rows) {
    const old = known.get(r.uriKey);
    if (old && old !== -1) {
      // '내가 가져온 글 지우기'로 비운 글이면 같은 번호로 되살립니다(사이트에서 이어 쓴 답글이 다시 붙도록)
      const cleared = Number(old.user_id) === me.id && Number(old.deleted) && old.content === '' && old.visibility !== REMOVED;
      if (!cleared && npcMove && Number(old.user_id) === me.id && !Number(old.deleted) && Number(old.npc) !== npcId && (!npcAu || Number(old.au) === npcAu)) {
        stmts.push(q(env, `UPDATE posts SET npc = ?, npc_enc = NULL, rev = ${REV_NOW} WHERE id = ?`, npcId, Number(old.id)));
        known.set(r.uriKey, -1);
        moved++;
        continue;
      }
      if (!cleared) { skipped++; continue; }
      const oid = Number(old.id);
      const [ec, eu, ecw, em] = await Promise.all([enc(env, r.content, 'post:' + oid), enc(env, r.uri, 'post:' + oid + ':uri'), enc(env, r.cw, 'post:' + oid + ':cw'), encMedia(env, r.media, oid)]);
      stmts.push(q(env, `UPDATE posts SET content = ?, created_at = ?, deleted = 0, edited_at = 0, source_uri = ?, source_reply = ?, source_mentions = ?,
          visibility = ?, source_enc = ?, cw = ?, media = ?, au = CASE WHEN ? > 0 AND au = 0 THEN ? ELSE au END, npc = ?, npc_enc = NULL, rev = ${REV_NOW} WHERE id = ?`,
      ec, r.createdAt, r.uriKey, r.replyKey, r.mentionKeys, r.visibility, eu, ecw, em, importAu, importAu, npcId, oid));
      const rk = r.keys;
      if (rk.length) stmts.push(attachStmt(env, rk, me.id, oid));
      known.set(r.uriKey, -1);
      revived++;
      continue;
    }
    if (old === -1) { skipped++; continue; } // 같은 묶음 안의 중복
    known.set(r.uriKey, -1);
    fresh.push(r);
  }
  if (fresh.length) {
    const end = Number((await first(env, "UPDATE counters SET n = n + ? WHERE k = 'import_seq' RETURNING n", fresh.length)).n);
    let id = end - fresh.length + 1;
    for (const r of fresh) {
      const [ec, eu, ecw, em] = await Promise.all([enc(env, r.content, 'post:' + id), enc(env, r.uri, 'post:' + id + ':uri'), enc(env, r.cw, 'post:' + id + ':cw'), encMedia(env, r.media, id)]);
      stmts.push(q(env, `INSERT INTO posts (id, user_id, content, created_at, reply_to, root_id, mentions, edited_at, deleted, au, cw, pub, rev, crev,
          imported, source_uri, source_reply, source_mentions, visibility, source_enc, media, npc)
        VALUES (?, ?, ?, ?, 0, ?, '', 0, 0, ?, ?, 0, ${REV_NOW}, ${REV_NOW}, 1, ?, ?, ?, ?, ?, ?, ?)`,
      id, me.id, ec, r.createdAt, id, importAu, ecw, r.uriKey, r.replyKey, r.mentionKeys, r.visibility, eu, em, npcId));
      const rk = r.keys;
      if (rk.length) stmts.push(attachStmt(env, rk, me.id, id));
      id++;
    }
  }
  if (stmts.length) await writeInGroups(c, stmts, 120);
  return { added: fresh.length + revived, skipped: skipped + (chunk.length - rows.length), moved };
}

/**
 * 가져오기 전에: 보낼 글 중 실제로 들어갈 글(새 글, 또는 '내가 가져온 글 지우기'로 비운 글)의 원래 주소.
 * 브라우저는 이 글들의 사진만 올립니다(이미 있는 글의 사진을 다시 올리지 않게).
 */
export async function apiImportPending(c, token, uris) {
  const me = await auth(c, token);
  const env = c.env;
  if (!Array.isArray(uris) || uris.length > 1000) throw new Error('한 번에 1000개까지 확인할 수 있습니다.');
  const list = uris.map(u => String(u || '').trim()).filter(u => /^https?:\/\/\S+$/.test(u) && u.length <= 500);
  const keyOf = new Map();
  for (const u of list) keyOf.set(u, await idx(env, u));
  const known = new Map();
  for (const g of chunks(Array.from(new Set(keyOf.values())), ID_CHUNK)) {
    (await all(env, `SELECT user_id, deleted, content, visibility, source_uri FROM posts WHERE source_uri IN (${g.map(() => '?').join(',')})`, ...g))
      .forEach(f => known.set(f.source_uri, f));
  }
  const pending = list.filter(u => {
    const old = known.get(keyOf.get(u));
    return !old || (Number(old.user_id) === me.id && Number(old.deleted) && old.content === '' && old.visibility !== REMOVED);
  });
  return { pending };
}

/**
 * 아카이브의 좋아요(likes.json의 글 주소 목록, 한 번에 1000개까지)를 받아 둡니다. 원래 주소는 색인(HMAC)으로만 남기고,
 * apiImportFinish(타래 잇기)에서 가져온 글과 맞춰 마음으로 바꿉니다
 */
export async function apiImportLikes(c, token, uris) {
  const me = await auth(c, token);
  if (!Array.isArray(uris) || uris.length > 1000) throw new Error('좋아요 목록 형식이 올바르지 않습니다.');
  const list = Array.from(new Set(uris.filter(u => typeof u === 'string' && /^https?:\/\/\S{1,500}$/.test(u))));
  const keys = await Promise.all(list.map(u => idx(c.env, u)));
  const stmts = [];
  for (let i = 0; i < keys.length; i += 45) {
    const part = keys.slice(i, i + 45);
    stmts.push(q(c.env, 'INSERT OR IGNORE INTO import_likes (user_id, source_uri) VALUES ' + part.map(() => '(?, ?)').join(', '), ...part.flatMap(k => [me.id, k])));
  }
  if (stmts.length) await batch(c.env, stmts);
  return { saved: keys.length };
}

/** 다 보낸 뒤 한 번 부릅니다. 두 사람 아카이브를 통틀어 답글·타래·멘션·세계관을 다시 잇습니다 */
export async function apiImportFinish(c, token) {
  await auth(c, token);
  const out = await relinkArchive(c);
  await markGone(c); // 알 수 없는 사용자에게 보낸 글은 답글로
  return out;
}

/** 몇 번을 돌려도 결과가 같습니다(시트 버전과 같은 규칙) */
export async function relinkArchive(c) {
  const env = c.env;
  const [arch, site] = await batch(env, [
    q(env, 'SELECT id, user_id, created_at, reply_to, root_id, mentions, source_uri, source_reply, source_mentions, au, npc, npc_to FROM posts WHERE id > ? ORDER BY id', ARCHIVE_BASE),
    q(env, 'SELECT id, reply_to, root_id, au FROM posts WHERE id < ? ORDER BY id', ARCHIVE_BASE),
  ]);
  if (!arch.length) return { posts: 0, threads: 0, linked: 0 };
  const actors = await actorMap(env);
  const byUri = {};
  const byId = {};
  const recs = arch.map(r => {
    const x = {
      id: Number(r.id), userId: Number(r.user_id), createdAt: Number(r.created_at) || 0,
      reply: Number(r.reply_to) || 0, root: Number(r.root_id) || 0, mentions: r.mentions || '',
      uri: r.source_uri || '', replyUri: r.source_reply || '', actors: r.source_mentions || '', au: Number(r.au) || 0, newRoot: 0,
      npc: Number(r.npc) || 0, npcTo: r.npc_to || '',
    };
    if (x.uri) byUri[x.uri] = x;
    byId[x.id] = x;
    return x;
  });
  // 1) 답글 대상: 원래 주소로 찾되, 자기보다 늦게 쓴 글은 부모로 보지 않습니다
  recs.forEach(x => {
    const parent = x.replyUri ? byUri[x.replyUri] : null;
    x.newReply = parent && parent.id !== x.id && parent.createdAt <= x.createdAt ? parent.id : 0;
  });
  // 1-1) 디스코드: 같은 대화의 글을 쓴 시각 순으로 잇습니다
  const lanes = {};
  recs.forEach(x => { const m = LANE_RE.exec(x.actors); if (m) (lanes[m[1]] = lanes[m[1]] || []).push(x); });
  if (Object.keys(lanes).length) {
    const gaps = await laneGaps(env);
    Object.keys(lanes).forEach(k => {
      const gap = (k in gaps ? Number(gaps[k]) : GAP_DEFAULT) * 3600000;
      lanes[k].sort((a, b) => a.createdAt - b.createdAt || a.id - b.id).forEach((x, i, list) => {
        const prev = list[i - 1];
        x.newReply = prev && (!gap || x.createdAt - prev.createdAt < gap) ? prev.id : 0;
      });
    });
  }
  // 2) 타래 첫 글
  recs.forEach(x => {
    if (x.newRoot) return;
    const chain = [];
    const seen = {};
    let cur = x;
    while (!cur.newRoot && cur.newReply && !seen[cur.id]) {
      seen[cur.id] = true;
      chain.push(cur);
      cur = byId[cur.newReply];
    }
    const root = cur.newRoot || cur.id;
    if (!cur.newRoot) cur.newRoot = root;
    chain.forEach(ch => { ch.newRoot = root; });
  });
  // 3) 멘션: 가져온 계정끼리만 사이트 계정으로 바꿉니다
  recs.forEach(x => {
    const set = {};
    x.actors.split('\n').forEach(a => { if (actors[a]) set[actors[a]] = true; });
    // NPC로 가져온 글에 단 답글: 그 글을 쓴 멤버는 npc_to로(멘션 목록에 드러나지 않게)
    const parent = x.newReply ? byId[x.newReply] : null;
    let hid = 0;
    if (parent && parent.npc) { hid = parent.userId; delete set[hid]; } else if (parent) set[parent.userId] = true;
    delete set[x.userId];
    x.newNpcTo = hid > 0 && hid !== x.userId ? mentionStr([hid]) : '';
    x.newMentions = mentionStr(Object.keys(set).map(Number).sort((a, b) => a - b));
  });
  // 3-1) 세계관: 타래 첫 글의 세계관을 따릅니다(첫 글에 없으면 가장 먼저 쓴 글 중 세계관이 있는 글)
  const rootAu = {};
  recs.forEach(x => { if (x.id === x.newRoot && x.au) rootAu[x.newRoot] = x.au; });
  recs.slice().sort((a, b) => a.createdAt - b.createdAt || a.id - b.id).forEach(x => {
    if (!(x.newRoot in rootAu) && x.au) rootAu[x.newRoot] = x.au;
  });
  const stmts = [];
  recs.forEach(x => {
    const want = rootAu[x.newRoot] || 0;
    if (x.newReply !== x.reply || x.newRoot !== x.root || x.newMentions !== x.mentions || x.newNpcTo !== x.npcTo || want !== x.au) {
      stmts.push(q(env, `UPDATE posts SET reply_to = ?, root_id = ?, mentions = ?, npc_to = ?, au = ?, rev = ${REV_NOW} WHERE id = ?`, x.newReply, x.newRoot, x.newMentions, x.newNpcTo, want, x.id));
    }
  });
  // 4) 보관함 타래에 사이트에서 이어 쓴 글도 같은 타래로 맞춥니다
  const liveRoot = {};
  site.forEach(r => {
    const id = Number(r.id);
    const rep = Number(r.reply_to) || 0;
    const oldRoot = Number(r.root_id) || id;
    let root = id;
    if (rep > ARCHIVE_BASE) root = byId[rep] ? byId[rep].newRoot : oldRoot;
    else if (rep) root = liveRoot[rep] || oldRoot;
    liveRoot[id] = root;
    const oldAu = Number(r.au) || 0;
    const au = root > ARCHIVE_BASE && byId[root] ? (rootAu[root] || 0) : oldAu;
    if (root !== oldRoot || au !== oldAu) stmts.push(q(env, `UPDATE posts SET root_id = ?, au = ?, rev = ${REV_NOW} WHERE id = ?`, root, au, id));
  });
  if (stmts.length) await writeInGroups(c, stmts, 400); // 무료 요금제는 요청 하나에 DB 호출 50번까지라 크게 묶습니다
  // 5) 알림창의 멘션 기록과 아카이브의 좋아요(마음)
  await syncArchiveMentions(c);
  await applyImportLikes(c);
  const roots = {};
  recs.forEach(x => { roots[x.newRoot] = true; });
  return { posts: recs.length, threads: Object.keys(roots).length, linked: recs.filter(x => x.newReply).length };
}

/**
 * 보관함: 가져온 글을 타래별로 묶은 목록
 * filter: 'shared'(두 사람 이상이 쓴 타래) | 'all' | 'auto'(두 사람 모두 가져왔으면 shared)
 */
export async function apiArchive(c, token, offset, order, filter, au) {
  const me = await auth(c, token);
  const env = c.env;
  const res = { threads: [], total: 0, totalAll: 0, posts: 0, mine: 0, nextOffset: 0, importers: 0, filter: 'all' };
  // 묶을 때는 본문 없이 번호·시각만 읽고, 화면에 보낼 첫 글만 풉니다
  const [arch, site] = await batch(env, [
    // 바깥 계정하고만 나눈 남의 DM은 빼고
    q(env, `SELECT id, user_id, created_at, root_id, au, npc FROM posts WHERE id > ? AND deleted = 0 AND ${VISIBLE_SQL('')}`, ARCHIVE_BASE, me.id, me.id),
    q(env, 'SELECT id, user_id, created_at, root_id, au, npc FROM posts WHERE id < ? AND root_id > ? AND deleted = 0', ARCHIVE_BASE, ARCHIVE_BASE),
  ]);
  if (!arch.length) return res;
  const groups = {};
  const add = p => {
    let g = groups[p.rootId];
    if (!g) g = groups[p.rootId] = { rootId: p.rootId, count: 0, firstAt: Infinity, lastAt: 0, users: {}, root: null, first: null };
    g.count++;
    g.users[p.npc ? NPC_BASE - p.npc : p.userId] = true; // NPC 글은 NPC로(쓴 멤버를 드러내지 않음)
    if (p.createdAt < g.firstAt) { g.firstAt = p.createdAt; g.first = p; }
    if (p.createdAt > g.lastAt) g.lastAt = p.createdAt;
    if (p.id === p.rootId) g.root = p;
  };
  const meta = r => ({ id: Number(r.id), userId: Number(r.user_id), createdAt: Number(r.created_at) || 0, rootId: Number(r.root_id) || Number(r.id), au: Number(r.au) || 0, npc: Number(r.npc) || 0 });
  const importers = {};
  arch.map(meta).forEach(p => {
    res.posts++;
    if (p.userId === me.id) res.mine++;
    importers[p.userId] = true;
    add(p);
  });
  site.map(meta).forEach(p => { if (groups[p.rootId]) add(p); });
  res.importers = Object.keys(importers).length;
  res.filter = filter === 'shared' || filter === 'all' ? filter : (res.importers >= 2 ? 'shared' : 'all');
  let list = Object.values(groups);
  res.totalAll = list.length;
  if (res.filter === 'shared') list = list.filter(g => Object.keys(g.users).length >= 2);
  if (au !== undefined && au !== null && au !== '' && au !== 'all') {
    const want = Number(au) || 0;
    list = list.filter(g => ((g.root || g.first).au || 0) === want);
  }
  list.sort((a, b) => (order === 'asc' ? a.firstAt - b.firstAt : b.firstAt - a.firstAt));
  offset = Math.max(0, Number(offset) || 0);
  const size = 30;
  res.total = list.length;
  const page = list.slice(offset, offset + size);
  const heads = page.map(g => (g.root || g.first).id);
  const full = new Map();
  if (heads.length) forViewer(c, await rowsToPosts(env, await all(env, `SELECT * FROM posts WHERE id IN (${heads.map(() => '?').join(',')})`, ...heads))).forEach(p => full.set(p.id, p));
  res.threads = page.map((g, i) => ({ rootId: g.rootId, post: full.get(heads[i]), count: g.count, firstAt: g.firstAt, lastAt: g.lastAt, userIds: Object.keys(g.users).map(Number) }));
  res.nextOffset = offset + size < list.length ? offset + size : 0;
  return res;
}

/**
 * 내가 가져온 글을 모두 지웁니다. 번호와 연결 정보는 남기고 내용만 비웁니다.
 * 같은 아카이브를 다시 가져오면 같은 번호로 되살아나 타래가 그대로 이어집니다.
 */
export async function apiClearMyImport(c, token) {
  const me = await auth(c, token);
  const env = c.env;
  const res = await batch(env, [
    q(env, BUMP_REV),
    q(env, `UPDATE posts SET content = '', cw = '', media = '', deleted = 1, pub = CASE WHEN pub > 0 THEN -pub ELSE pub END, rev = ${REV_NOW}
      WHERE id > ? AND user_id = ? AND NOT (deleted = 1 AND content = '') AND IFNULL(visibility, '') != ? RETURNING id`, ARCHIVE_BASE, me.id, REMOVED),
  ]);
  await dropPostMedia(env, res[1].map(r => Number(r.id))); // R2에 둔 사진 파일도(다시 가져오면 다시 올라감)
  c.changed(Number(res[0][0].n));
  const map = await actorMap(env);
  Object.keys(map).forEach(a => { if (map[a] === me.id) delete map[a]; });
  await setMetaStmt(env, 'masto_actors', JSON.stringify(map)).run();
  const linked = await relinkArchive(c);
  return { cleared: res[1].length, left: linked.posts };
}

/** 내보내기(나눠서): cursor = { t: 작성 시각, id } 다음부터 1000개. 첫 쪽에 사람·세계관도 */
export async function apiExportPage(c, token, cursor) {
  await auth(c, token);
  const env = c.env;
  const t = Number(cursor && cursor.t) || 0;
  const id = Number(cursor && cursor.id) || 0;
  const size = 1000;
  const rows = await all(env, 'SELECT * FROM posts WHERE deleted = 0 AND (created_at > ? OR (created_at = ? AND id > ?)) ORDER BY created_at, id LIMIT ?', t, t, id, size + 1);
  // 바깥 계정하고만 나눈 남의 DM은 빼고(다음 쪽 표시는 빼기 전 마지막 글로)
  const pageRows = rows.slice(0, size);
  const posts = forViewer(c, await rowsToPosts(env, pageRows.filter(r => !hiddenFor(r, c.me.id))));
  const lastRow = pageRows[pageRows.length - 1];
  const out = { posts, next: rows.length > size ? { t: Number(lastRow.created_at) || 0, id: Number(lastRow.id) } : null };
  if (!cursor) {
    out.site = c.conf.title;
    out.exportedAt = Date.now();
    out.users = await publicUsers(env, c.users);
    out.aus = await publicAus(env, await all(env, 'SELECT * FROM aus WHERE deleted = 0 ORDER BY id'));
  }
  return out;
}

// ───── 통째 백업(암호문 그대로) → 구글 드라이브 ─────
const BACKUP_TABLES = ['counters', 'meta', 'users', 'posts', 'mentions', 'notif_hidden', 'mention_done', 'import_likes', 'bookmarks', 'thread_saves', 'pins', 'aus', 'npcs', 'scheduled', 'settings', 'media_files'];

function stamp() {
  const d = new Date(Date.now() + 9 * 3600e3); // 한국 시각
  const p = n => String(n).padStart(2, '0');
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + p(d.getUTCMinutes());
}

function withoutIcons(v) {
  try { const t = JSON.parse(v); if (t && typeof t === 'object' && t.icons) { delete t.icons; return JSON.stringify(t); } } catch (e) { /* 그대로 */ }
  return v;
}

// 한 파일에 담는 JSON 크기(압축 전). 넘으면 다음 파일로 이어 씁니다(도우미가 한 번에 받을 수 있는 크기 안으로)
const PART_RAW = 16 * 1024 * 1024;
const READ_ROWS = 1000;

/**
 * 데이터베이스를 통째로(로그인 기록 빼고, 글은 암호문 그대로) JSON으로 만들어 도우미에게 맡깁니다.
 * - 표를 rowid 순서로 나눠 읽습니다(OFFSET은 건너뛴 행까지 읽은 것으로 세어 글이 많을수록 읽기량이 크게 늘어남).
 * - 새 도우미(2판 이상)면 gzip으로 압축해 .json.gz로, 예전 도우미면 .json으로 저장합니다.
 * - 크면 여러 파일로 나눕니다(이름 끝 ' 1', ' 2' …). 파일마다 그대로 읽을 수 있는 JSON이며, 복원할 때는 표별 목록을 이어 붙입니다.
 * - 자동 백업은 저장한 뒤 최근 AUTO_BACKUP_KEEP개(기본 14)만 남기고 오래된 것을 휴지통으로 보냅니다(새 도우미만).
 */
export async function dbBackup(c, label) {
  const env = c.env;
  const h = await helperConf(env);
  if (!h) throw new Error('구글 도우미가 연결되지 않아 드라이브에 백업할 수 없습니다. 설정 → 구글 도우미에서 먼저 연결하세요.');
  let hv = 1;
  try { hv = Number((await helperCall(env, 'ping', {}, h) || {}).v) || 1; } catch (e) { hv = 1; }
  const gz = hv >= 2 && typeof CompressionStream === 'function';
  // 시험용(.dev.vars의 DEV_ALLOW_LOCAL과 DEV_BACKUP_PART_BYTES): 작은 크기로 나눠 보기
  const partRaw = env.DEV_ALLOW_LOCAL && Number(env.DEV_BACKUP_PART_BYTES) > 0 ? Number(env.DEV_BACKUP_PART_BYTES) : PART_RAW;
  const base = c.conf.title + ' 백업 ' + stamp() + ' ' + label;
  const at = Date.now();
  const head = n => '{"format":"rp-d1-backup","v":2,"at":' + at + ',"note":' +
    JSON.stringify('글은 암호문 그대로입니다. 복원할 때 같은 암호화 키(ENC_KEY)가 필요합니다. 여러 파일로 나뉜 백업은 표별 목록을 이어 붙입니다.') +
    ',"part":' + n + ',"tables":{';
  const files = [];
  let part = null;
  const open = n => {
    const p = { n, raw: 0, table: '', firstRow: true, firstTable: true, chunks: [] };
    if (gz) {
      const cs = new CompressionStream('gzip');
      p.w = cs.writable.getWriter();
      p.out = new Response(cs.readable).arrayBuffer(); // 쓰는 동안 함께 읽어야 막히지 않습니다
    }
    return p;
  };
  const write = async (p, s) => {
    p.raw += s.length;
    if (gz) await p.w.write(te.encode(s)); else p.chunks.push(s);
  };
  const finish = async (p, last) => {
    await write(p, (p.table ? ']' : '') + '},"last":' + (last ? 'true' : 'false') + '}');
    const many = !last || p.n > 1;
    const name = base + (many ? ' ' + p.n : '') + (gz ? '.json.gz' : '.json');
    let data;
    if (gz) {
      await p.w.close();
      data = { name, mime: 'application/gzip', encoding: 'base64', content: b64enc(new Uint8Array(await p.out)), folder: 'backup' };
    } else {
      data = { name, mime: 'application/json', content: p.chunks.join(''), folder: 'backup' };
    }
    if (last && label === '자동' && hv >= 2) data.prune = { keep: c.conf.backupKeep, prefix: c.conf.title + ' 백업 ' };
    files.push(await helperCall(env, 'file', data, h));
  };
  part = open(1);
  await write(part, head(1));
  for (const t of BACKUP_TABLES) {
    let after = -Infinity;
    let started = false;
    for (;;) {
      // 새 판에서 생긴 표가 아직 없으면(첫 접속 전) 빈 표로 칩니다
      const rows = await all(env, `SELECT rowid AS _r, * FROM ${t} WHERE rowid > ? ORDER BY rowid LIMIT ${READ_ROWS}`, after === -Infinity ? -9007199254740991 : after)
        .catch(e => { if (isMissingTable(e)) return []; throw e; });
      if (!started) {
        await write(part, (part.firstTable ? '' : ',') + JSON.stringify(t) + ':[');
        part.firstTable = false; part.table = t; part.firstRow = true; started = true;
      }
      for (const r of rows) {
        after = r._r;
        delete r._r;
        // 로고로 만든 아이콘은 빼고(복원한 뒤 화면이 로고로 다시 만듭니다)
        if (t === 'meta' && String(r.k).indexOf('brand_icon:') === 0) continue;
        if (t === 'meta' && r.k === 'sidx') continue; // 검색 색인 상태(색인 표는 백업하지 않으므로 복원한 뒤 새로 만듭니다)
        if (t === 'meta' && r.k === 'theme') r.v = withoutIcons(r.v);
        if (part.raw >= partRaw) {
          await finish(part, false);
          part = open(part.n + 1);
          await write(part, head(part.n) + JSON.stringify(t) + ':[');
          part.firstTable = false; part.table = t; part.firstRow = true;
        }
        await write(part, (part.firstRow ? '' : ',') + JSON.stringify(r));
        part.firstRow = false;
      }
      if (rows.length < READ_ROWS) break;
    }
    await write(part, ']');
    part.table = '';
  }
  await finish(part, true);
  const first = files[0];
  const r = { name: first.name, url: first.url, parts: files.length };
  await setMetaStmt(env, 'last_backup', JSON.stringify({ at: Date.now(), name: r.name, url: r.url, parts: r.parts, label })).run();
  return r;
}

export async function apiDriveBackup(c, token) {
  const me = await auth(c, token);
  await takeRate(c.env, 'backup', 1, 60);
  void me;
  return dbBackup(c, '수동');
}

export async function apiBackupInfo(c, token) {
  await auth(c, token);
  const [auto, last] = await Promise.all([getMeta(c.env, 'auto_backup'), getMeta(c.env, 'last_backup')]);
  let l = null;
  try { l = last ? JSON.parse(last) : null; } catch (e) { l = null; }
  return { helper: await helperReady(c.env), auto: auto === '1', last: l };
}

export async function apiSetAutoBackup(c, token, on) {
  await auth(c, token);
  if (on && !(await helperReady(c.env))) throw new Error('구글 도우미를 먼저 연결해야 자동 백업을 켤 수 있습니다.');
  await setMetaStmt(c.env, 'auto_backup', on ? '1' : '0').run();
  return apiBackupInfo(c, token);
}

/** 하루 한 번(예약 실행): 켜져 있으면 통째 백업 */
export async function dailyJob(c) {
  if ((await getMeta(c.env, 'auto_backup')) === '1' && await helperReady(c.env)) {
    try { await dbBackup(c, '자동'); } catch (e) { console.error('auto backup', e); }
  }
}
