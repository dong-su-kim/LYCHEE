// 세계관(AU): 이름·채팅 형식·사람별 모습(이름·사진·색). 이름과 모습은 암호문으로 둡니다
import { cleanColor, cleanLine, cleanUrl } from './util.js';
import { q, first, all, batch, BUMP_REV, REV_NOW, nextSeq } from './db.js';
import { dec, enc } from './crypto.js';
import { auth } from './accounts.js';

/** 구분 보기 방식: ''(기본), 'chat'(채팅 형식), 'skin:<플러그인 id>.<스킨 id>'(플러그인이 더한 형식) */
const SKIN_VIEW_RE = /^skin:[a-z0-9][a-z0-9-]{1,38}[a-z0-9]\.[a-z0-9][a-z0-9-]{0,29}$/;
export function cleanAuView(v) {
  v = String(v == null ? '' : v);
  return v === 'chat' || SKIN_VIEW_RE.test(v) ? v : '';
}
export function rowToAu(r) {
  return {
    id: Number(r.id), name: r.name || '', profiles: r.profiles || '',
    createdBy: Number(r.created_by) || 0, createdAt: Number(r.created_at) || 0, updatedAt: Number(r.updated_at) || 0,
    deleted: !!Number(r.deleted), view: cleanAuView(r.view),
  };
}
export function liveAusStmt(env) { return q(env, 'SELECT * FROM aus WHERE deleted = 0 ORDER BY id'); }
export async function liveAus(env) { return (await all(env, 'SELECT * FROM aus WHERE deleted = 0 ORDER BY id')).map(rowToAu); }

export async function auProfiles(env, a) {
  try {
    const v = JSON.parse((await dec(env, a.profiles, 'au:' + a.id + ':profiles')) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch (e) { return {}; }
}

export async function publicAu(env, a) {
  const [prof, name] = await Promise.all([auProfiles(env, a), dec(env, a.name, 'au:' + a.id + ':name')]);
  const out = {};
  Object.keys(prof).forEach(k => {
    const p = prof[k] || {};
    const s = v => (v == null ? '' : String(v));
    out[k] = { name: s(p.name), avatarUrl: /^https:\/\//.test(s(p.avatarUrl)) ? s(p.avatarUrl) : '', color: cleanColor(p.color) };
  });
  // chat은 예전 화면용. view는 플러그인 형식까지(꺼졌거나 없는 플러그인의 형식이면 화면이 기본 형식으로 보여 줌)
  return { id: a.id, name, profiles: out, createdBy: a.createdBy, createdAt: a.createdAt, chat: a.view === 'chat', view: a.view || '' };
}
export function publicAus(env, rows) { return Promise.all(rows.map(r => publicAu(env, rowToAu(r)))); }

/** 고른 세계관 번호 확인(0 = 기본) */
export async function auId(env, v) {
  v = Number(v) || 0;
  if (!v) return 0;
  const a = await first(env, 'SELECT id FROM aus WHERE id = ? AND deleted = 0', v);
  if (!a) throw new Error('존재하지 않는 구분입니다. 새로고침한 뒤 다시 선택해 주세요.');
  return v;
}

// ───── 만들기·고치기·지우기 ─────
async function liveAusOut(env) { return publicAus(env, await all(env, 'SELECT * FROM aus WHERE deleted = 0 ORDER BY id')); }

/**
 * 세계관 만들기(id 없음) 또는 이름 바꾸기.
 * form.chat: true면 이 세계관의 타래를 채팅 형식(말풍선)으로 보여 줍니다. 두 사람 모두에게 적용. 빼면 그대로 둡니다.
 */
/** form.view(보기 방식) 또는 예전 form.chat. 둘 다 없으면 그대로 */
function formView(form, cur) {
  if (form.view !== undefined) {
    const v = cleanAuView(form.view);
    if (String(form.view || '') !== v) throw new Error('보기 방식이 올바르지 않습니다.');
    return v;
  }
  if (form.chat !== undefined) return form.chat ? 'chat' : '';
  return cur || '';
}
export async function apiSaveAu(c, token, form) {
  const me = await auth(c, token, [q(c.env, 'SELECT * FROM aus ORDER BY id')]);
  const env = c.env;
  form = form || {};
  const name = cleanLine(form.name, 20, '구분 이름');
  if (!name) throw new Error('구분 이름을 입력해 주세요.');
  const id = Number(form.id) || 0;
  const rows = c.extra[0].map(rowToAu);
  const live = rows.filter(a => !a.deleted);
  const names = await Promise.all(live.map(async a => ({ id: a.id, name: await dec(env, a.name, 'au:' + a.id + ':name') })));
  if (names.some(a => a.id !== id && a.name.toLowerCase() === name.toLowerCase())) throw new Error('같은 이름의 구분이 이미 있습니다.');
  const now = Date.now();
  let newId = id;
  let res;
  if (id) {
    const a = rows.find(x => x.id === id);
    if (!a || a.deleted) throw new Error('존재하지 않는 구분입니다.');
    const view = formView(form, a.view);
    res = await batch(env, [
      q(env, BUMP_REV),
      q(env, 'UPDATE aus SET name = ?, updated_at = ?, view = ? WHERE id = ?', await enc(env, name, 'au:' + id + ':name'), now, view, id),
    ]);
  } else {
    if (live.length >= c.conf.maxAus) throw new Error('구분은 ' + c.conf.maxAus + '개까지 만들 수 있습니다.');
    newId = await nextSeq(env, 'au_seq');
    res = await batch(env, [
      q(env, BUMP_REV),
      q(env, 'INSERT INTO aus (id, name, profiles, created_by, created_at, updated_at, deleted, view) VALUES (?, ?, \'\', ?, ?, ?, 0, ?)',
        newId, await enc(env, name, 'au:' + newId + ':name'), me.id, now, now, formView(form, '')),
    ]);
  }
  c.changed(Number(res[0][0].n));
  return { id: newId, aus: await liveAusOut(env) };
}

export async function apiDeleteAu(c, token, id) {
  id = Number(id) || 0;
  await auth(c, token, [
    q(c.env, 'SELECT deleted FROM aus WHERE id = ?', id),
    q(c.env, 'SELECT COUNT(*) AS n FROM posts WHERE au = ? AND deleted = 0', id),
  ]);
  const [a, used] = c.extra;
  if (a[0] && !Number(a[0].deleted)) {
    const n = Number(used[0].n) || 0;
    if (n) throw new Error('이 구분에 글이 ' + n + '개 있어 삭제할 수 없습니다. 타래의 구분을 먼저 변경해 주세요.');
    const res = await batch(c.env, [q(c.env, BUMP_REV), q(c.env, 'UPDATE aus SET deleted = 1, updated_at = ? WHERE id = ?', Date.now(), id)]);
    c.changed(Number(res[0][0].n));
  }
  return liveAusOut(c.env);
}

/** 이 세계관에서의 내 모습(이름·사진·색). 모두 비우면 기본 프로필을 씁니다 */
export async function apiSaveAuProfile(c, token, auIdArg, form) {
  const auIdN = Number(auIdArg) || 0;
  const me = await auth(c, token, [q(c.env, 'SELECT * FROM aus WHERE id = ?', auIdN)]);
  const env = c.env;
  form = form || {};
  const name = cleanLine(form.name, 30, '이름');
  const avatarUrl = cleanUrl(form.avatarUrl);
  const color = cleanColor(form.color);
  const r = c.extra[0][0];
  if (!r || Number(r.deleted)) throw new Error('존재하지 않는 구분입니다.');
  const a = rowToAu(r);
  const prof = await auProfiles(env, a);
  if (name || avatarUrl || color) prof[me.id] = { name, avatarUrl, color };
  else delete prof[me.id];
  const encProf = await enc(env, JSON.stringify(prof), 'au:' + auIdN + ':profiles');
  const now = Date.now();
  const res = await batch(env, [q(env, BUMP_REV), q(env, 'UPDATE aus SET profiles = ?, updated_at = ? WHERE id = ?', encProf, now, auIdN)]);
  c.changed(Number(res[0][0].n));
  return publicAu(env, Object.assign(a, { profiles: encProf, updatedAt: now }));
}

/** 타래 하나(첫 글 + 모든 답글, 가져온 글 포함)의 세계관 바꾸기 */
export async function apiSetThreadAu(c, token, postId, auIdArg) {
  postId = Number(postId) || 0;
  await auth(c, token, [q(c.env, 'SELECT root_id FROM posts WHERE id = ?', postId)]);
  const env = c.env;
  const au = await auId(env, auIdArg);
  const p = c.extra[0][0];
  if (!p) throw new Error('글을 찾을 수 없습니다.');
  const rootId = Number(p.root_id) || postId;
  const n = await first(env, 'SELECT COUNT(*) AS n FROM posts WHERE root_id = ? AND au != ?', rootId, au);
  let changed = Number(n.n) || 0;
  if (changed) {
    const res = await batch(env, [
      q(env, BUMP_REV),
      q(env, `UPDATE posts SET au = ?, rev = ${REV_NOW} WHERE root_id = ? AND au != ?`, au, rootId, au),
    ]);
    c.changed(Number(res[0][0].n));
  }
  return { rootId, au, changed };
}
