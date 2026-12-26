// 삭제된 계정 반영하기: [설정]에 적어 둔 아이디의 멘션을 '@알 수 없는 사용자'로 보여 줍니다.
// 저장된 글은 바꾸지 않습니다. 화면은 JavaScript.html의 goneText가, 공개 링크는 여기의 goneText가 바꿉니다(같은 규칙).
// 목록은 meta 'gone'에 암호문 JSON 배열로 둡니다.
// 가져온 글 중 알 수 없는 사용자에게 보낸 글(그 멘션으로 시작하는 글)은 답글로 칩니다. 원글이 삭제되면 아카이브에 답글 정보가 남지 않기 때문입니다.
// 이런 글은 source_reply를 GONE_REPLY로 적어, 원글을 가져오지 않은 답글(orphan)과 똑같이 다룹니다(프로필 [답글] 탭, 홈에서 빼기).
import { q, batch, all, BUMP_REV, REV_NOW, setMetaStmt, takeRate } from './db.js';
import { enc, dec } from './crypto.js';
import { auth } from './accounts.js';
import { ARCHIVE_BASE, BOT_HANDLE_DEFAULT } from './util.js';

export const GONE_LABEL = '@알 수 없는 사용자';
export const GONE_SQL = "SELECT v FROM meta WHERE k = 'gone'";
const GONE_MAX = 200, GONE_LEN = 60;

export async function goneFromRows(env, rows) {
  const r = (rows || [])[0];
  if (!r) return [];
  try { return JSON.parse(await dec(env, r.v, 'meta:gone') || '[]').filter(x => typeof x === 'string' && x); } catch (e) { return []; }
}
/** 지금 있는 멤버·NPC·자동봇의 아이디(소문자) */
async function liveHandles(env) {
  const rows = await all(env, "SELECT handle_lc AS h FROM users UNION SELECT handle_lc FROM npcs WHERE deleted = 0 AND handle_lc != '' UNION SELECT lower(v) FROM meta WHERE k = 'bot_handle'");
  const set = new Set(rows.map(r => String(r.h)));
  if (!(await all(env, "SELECT 1 AS x FROM meta WHERE k = 'bot_handle'")).length) set.add(BOT_HANDLE_DEFAULT);
  return set;
}

/** 아이디 하나를 목록에 넣거나(on) 뺍니다. 돌려주는 것: { gone: [아이디], moved: 답글로 옮긴(또는 되돌린) 글 수 } */
export async function apiSetGone(c, token, name, on) {
  const env = c.env;
  const me = await auth(c, token, [q(env, GONE_SQL)]);
  await takeRate(env, 'gone_' + me.id, 120, 600);
  const id = String(name == null ? '' : name).normalize('NFC').trim().replace(/^@+/, '').trim();
  if (!id) throw new Error('아이디를 입력해 주세요.');
  if (id.length > GONE_LEN) throw new Error(`아이디는 ${GONE_LEN}자까지 입력할 수 있습니다.`);
  if (/[\u0000-\u001f\u007f<>]/.test(id)) throw new Error('아이디에 사용할 수 없는 문자가 있습니다.');
  const lc = id.toLowerCase();
  const list = await goneFromRows(env, c.extra[0]);
  const has = list.some(x => x.toLowerCase() === lc);
  if (on && !has) {
    if ((await liveHandles(env)).has(lc)) throw new Error('@' + id + ' 은(는) 지금 사용 중인 아이디입니다.');
    if (list.length >= GONE_MAX) throw new Error(`삭제된 계정은 ${GONE_MAX}개까지 등록할 수 있습니다.`);
  }
  const next = on ? (has ? list : list.concat(id)) : list.filter(x => x.toLowerCase() !== lc);
  if (next.length !== list.length) {
    const res = await batch(env, [q(env, BUMP_REV), setMetaStmt(env, 'gone', await enc(env, JSON.stringify(next), 'meta:gone'))]);
    c.changed(Number(res[0][0].n));
  }
  return { gone: next, moved: await markGone(c) };
}

/** 등록한 아이디의 멘션을 바꾼 글. 주소(https://…) 속의 @는 그대로 두고, 서버 이름이 붙은 멘션(@아이디@서버)은 통째로 바꿉니다 */
export function goneText(text, list) {
  text = String(text || '');
  if (!list.length || text.indexOf('@') < 0) return text;
  const names = list.slice().sort((a, b) => b.length - a.length).map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + (/[A-Za-z0-9_]$/.test(x) ? '(?!\\.?[A-Za-z0-9_])' : ''));
  const re = new RegExp('https?:\\/\\/[^\\s<>"]+|(^|[^A-Za-z0-9_])@(?:' + names.join('|') + ')(?:@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)+)?', 'gi');
  return text.replace(re, (all, pre) => (pre === undefined ? all : pre + GONE_LABEL));
}
/** 공개 링크처럼 로그인하지 않은 화면에 보낼 때 */
export async function goneTextFor(env, rows) {
  let list = await goneFromRows(env, rows);
  if (list.length) { const live = await liveHandles(env); list = list.filter(x => !live.has(x.toLowerCase())); }
  return t => goneText(t, list);
}

// ───── 알 수 없는 사용자에게 보낸 글을 답글로 ─────
export const GONE_REPLY = 'gone'; // 진짜 색인(HMAC)과 겹치지 않는 값
const MARK_PAGE = 1000;
// 맨 앞에 이어진 멘션 중에 알 수 없는 사용자가 있는 글. 예전에 가져온 글은 첫 줄의 '[CW] …'를 빼고 봅니다
const LEAD_RE = new RegExp('^\\s*(?:@[^\\s@]+(?:@[\\w.-]+)?\\s+)*' + GONE_LABEL);
const sentToGone = text => LEAD_RE.test(text.replace(/^\[CW\] [^\n]*\n+/, ''));

/** 가져온 글의 답글 표시를 지금 목록에 맞춥니다(몇 번을 돌려도 결과가 같음). postId를 주면 그 글만. 돌려주는 것: 바뀐 글 수 */
export async function markGone(c, postId) {
  const env = c.env;
  const fix = await goneTextFor(env, await all(env, GONE_SQL));
  const on = [], off = [];
  for (let after = postId ? postId - 1 : ARCHIVE_BASE; ;) {
    const rows = await all(env, `SELECT id, content, source_reply FROM posts WHERE id > ?${postId ? ' AND id = ' + Number(postId) : ''} AND imported = 1 AND deleted = 0
      AND ((reply_to = 0 AND IFNULL(source_reply, '') = '') OR source_reply = '${GONE_REPLY}') ORDER BY id LIMIT ${MARK_PAGE}`, after);
    const texts = await Promise.all(rows.map(r => dec(env, r.content, 'post:' + r.id)));
    rows.forEach((r, i) => {
      const want = sentToGone(fix(texts[i]));
      if (want !== (r.source_reply === GONE_REPLY)) (want ? on : off).push(Number(r.id));
    });
    if (rows.length < MARK_PAGE) break;
    after = Number(rows[rows.length - 1].id);
  }
  const stmts = [];
  // 이어 쓴 글도 홈에서 빠지거나 돌아오므로 타래의 가져온 글 전부에 새 변경 번호를 줍니다
  [[on, GONE_REPLY], [off, '']].forEach(([ids, v]) => {
    for (let i = 0; i < ids.length; i += 500) {
      const part = ids.slice(i, i + 500).join(',');
      stmts.push(q(env, `UPDATE posts SET source_reply = ? WHERE id IN (${part})`, v), q(env, `UPDATE posts SET rev = ${REV_NOW} WHERE imported = 1 AND (id IN (${part}) OR root_id IN (${part}))`));
    }
  });
  if (stmts.length) {
    const res = await batch(env, [q(env, BUMP_REV), ...stmts]);
    c.changed(Number(res[0][0].n));
  }
  return on.length + off.length;
}

/** 이 기능이 생기기 전에 등록한 아이디와 가져온 글: 업데이트한 뒤 처음 열 때 한 번만 맞춥니다 */
export const GONE_READY_SQL = "SELECT 1 AS x FROM meta WHERE k = 'gone_marked'";
export async function markGoneOnce(c) {
  if ((await all(c.env, GONE_READY_SQL)).length) return;
  await markGone(c);
  await setMetaStmt(c.env, 'gone_marked', '1').run();
}
