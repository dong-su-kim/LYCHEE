// 삭제된 계정 반영하기: [설정]에 적어 둔 아이디의 멘션을 '@알 수 없는 사용자'로 보여 줍니다.
// 저장된 글은 바꾸지 않습니다. 화면은 JavaScript.html의 goneText가, 공개 링크는 여기의 goneText가 바꿉니다(같은 규칙).
// 목록은 meta 'gone'에 암호문 JSON 배열로 둡니다.
import { q, batch, all, BUMP_REV, setMetaStmt, takeRate } from './db.js';
import { enc, dec } from './crypto.js';
import { auth } from './accounts.js';
import { BOT_HANDLE_DEFAULT } from './util.js';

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

/** 아이디 하나를 목록에 넣거나(on) 뺍니다. 돌려주는 것: { gone: [아이디] } */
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
  return { gone: next };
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
