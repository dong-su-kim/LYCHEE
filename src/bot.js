// 자동봇: 글에서 @봇을 부르면 [주사위]·[선택]·[문구] 결과를 서버가 뽑아 그 글에 답글로 답니다.
//
// - 봇은 로그인하는 계정이 아니라 글쓴이 번호 -1로 남는 '목소리'입니다. 그래서 계정 수(2개)에 들지 않습니다.
// - 결과는 서버에서 뽑으므로(암호용 난수) 어느 쪽도 결과를 미리 알거나 고를 수 없습니다.
// - 글을 처음 올릴 때만 답합니다. 나중에 고쳐도 다시 굴리지 않습니다.
// - 설정: 아이디(meta bot_handle, 평문: 멘션·가입 아이디 겹침 확인용), 나머지(meta bot, 암호문 JSON)
import { HANDLE_RE, BOT_HANDLE_DEFAULT, cleanLine, cleanColor } from './util.js';
import { q, first, batch, BUMP_REV, setMetaStmt, takeRate } from './db.js';
import { enc, dec } from './crypto.js';
import { auth } from './accounts.js';

export const BOT_ID = -1;
export const BOT_DEFAULT = { handle: BOT_HANDLE_DEFAULT, name: '봇', color: '#6f7486', auto: false, lists: [] };
export const BOT_META_SQL = "SELECT k, v FROM meta WHERE k IN ('bot', 'bot_handle')";
const LIM = { lists: 30, items: 200, itemLen: 300, nameLen: 20, cmds: 10, dice: 100, faces: 10000, mod: 100000, choices: 50 };

/** meta 행들 → 봇 설정 */
export async function botFromRows(env, rows) {
  const m = {};
  (rows || []).forEach(r => { m[r.k] = r.v; });
  const out = Object.assign({}, BOT_DEFAULT, { lists: [] });
  if (m.bot_handle && HANDLE_RE.test(m.bot_handle)) out.handle = m.bot_handle;
  if (m.bot) {
    try {
      const j = JSON.parse(await dec(env, m.bot, 'meta:bot') || '{}');
      if (typeof j.name === 'string' && j.name.trim()) out.name = j.name;
      if (typeof j.color === 'string' && /^#[0-9a-f]{6}$/i.test(j.color)) out.color = j.color;
      out.auto = j.auto === true;
      if (Array.isArray(j.lists)) out.lists = j.lists.filter(l => l && typeof l.name === 'string' && Array.isArray(l.items));
    } catch (e) { /* 망가진 값이면 기본값 */ }
  }
  return out;
}

/** 브라우저에 보낼 봇 모습(문구 목록은 빼고) */
export function publicBot(b) {
  return { id: BOT_ID, handle: b.handle, displayName: b.name, color: b.color, avatarUrl: '', headerUrl: '', bio: '', bot: true };
}

// ───── 뽑기 ─────
/** 0 ≤ 결과 < n, 고르게(나머지 쏠림 없이) */
export function randInt(n) {
  const max = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < max) return buf[0] % n;
  }
}

/** [2d6] [d20] [1d100+5]  ·  [선택](사과, 배)  ·  [목록 이름] */
const CMD_RE = /\[\s*(\d{1,4})?\s*[dD]\s*(\d{1,6})\s*(?:([+-])\s*(\d{1,7})\s*)?\]|\[\s*선택\s*\]\s*\(([^()\n]{0,600})\)|\[([^[\]\n]{1,20})\]/g;
const nf = n => n.toLocaleString('ko-KR');

/** 주사위 식 하나 굴리기. name이 있으면 매크로: '판정(1d100) → **42**' */
function rollDice(nStr, fStr, sign, modStr, name) {
  const s = rollDiceRaw(nStr, fStr, sign, modStr);
  if (!name) return s;
  const i = s.indexOf(' → ');
  return `${name}(${s.slice(0, i)})${s.slice(i)}`;
}
function rollDiceRaw(nStr, fStr, sign, modStr) {
  const n = nStr ? Number(nStr) : 1;
  const f = Number(fStr);
  const mod = modStr ? (sign === '-' ? -1 : 1) * Number(modStr) : 0;
  const label = n + 'd' + f + (mod ? (mod > 0 ? '+' : '-') + Math.abs(mod) : '');
  if (n < 1 || n > LIM.dice) return `${label} → 주사위는 한 번에 1~${LIM.dice}개까지 굴릴 수 있습니다`;
  if (f < 2 || f > LIM.faces) return `${label} → 주사위 면 수는 2~${nf(LIM.faces)}입니다`;
  if (Math.abs(mod) > LIM.mod) return `${label} → 더하거나 빼는 수는 ${nf(LIM.mod)}까지입니다`;
  const rolls = Array.from({ length: n }, () => randInt(f) + 1);
  const sum = rolls.reduce((a, b) => a + b, 0);
  const total = sum + mod;
  const modTxt = mod ? ` ${mod > 0 ? '+' : '-'} ${nf(Math.abs(mod))}` : '';
  if (n === 1) return mod ? `${label} → ${nf(rolls[0])}${modTxt} = **${nf(total)}**` : `${label} → **${nf(rolls[0])}**`;
  if (n > 20) return `${label} → 합계 ${mod ? nf(sum) + modTxt + ' = ' : ''}**${nf(total)}**`;
  const list = rolls.map(nf).join(' + ');
  return `${label} → ${mod ? '(' + list + ')' + modTxt : list} = **${nf(total)}**`;
}

function choose(raw) {
  const opts = String(raw).split(/[,，、]/).map(s => s.trim()).filter(Boolean).slice(0, LIM.choices);
  if (!opts.length) return '';
  return `선택(${opts.join(', ')}) → **${opts[randInt(opts.length)]}**`;
}

const MACRO_RE = /^\s*(\d{1,4})?\s*[dD]\s*(\d{1,6})\s*(?:([+-])\s*(\d{1,7})\s*)?$/;

/**
 * 글 내용에서 명령을 찾아 결과 줄들을 돌려줍니다(최대 10개, 쓴 순서대로).
 * ex(플러그인): { macros: Map(이름→{name, roll}), lists: Map(이름→{name, items}), commands: [{ id, cmd: { pattern, run } }], states: Map(id→botPrepare 값) }
 * [이름]은 자동봇 설정의 문구 목록 → 플러그인 매크로 → 플러그인 문구 목록 순으로 찾습니다.
 * 코드 플러그인 명령은 자기 pattern이 글에서 찾은 자리에서 결과를 냅니다(같은 자리를 기본 명령이 먼저 차지하면 건너뜀).
 */
export function runCommands(text, b, ex) {
  text = String(text || '');
  ex = ex || {};
  const lists = new Map((b.lists || []).map(l => [l.name.trim().toLowerCase(), l]));
  const found = []; // { at, end, line }
  CMD_RE.lastIndex = 0;
  let m;
  while ((m = CMD_RE.exec(text)) && found.length < LIM.cmds * 3) {
    let line = '';
    if (m[2] !== undefined) line = rollDice(m[1], m[2], m[3], m[4]);
    else if (m[5] !== undefined) line = choose(m[5]);
    else {
      const key = m[6].trim().toLowerCase();
      const l = lists.get(key) || (ex.lists && !(ex.macros && ex.macros.has(key)) ? ex.lists.get(key) : null);
      const mac = !lists.has(key) && ex.macros ? ex.macros.get(key) : null;
      if (mac) { const d = MACRO_RE.exec(mac.roll); if (d) line = rollDice(d[1], d[2], d[3], d[4], mac.name); }
      else if (l && l.items.length) line = `${l.name} → ${l.items[randInt(l.items.length)]}`;
    }
    if (line) found.push({ at: m.index, end: m.index + m[0].length, line });
  }
  // 코드 플러그인 명령: 오류가 나도 그 명령만 건너뜁니다
  (ex.commands || []).forEach(({ id, cmd }) => {
    try {
      const re = new RegExp(cmd.pattern.source, cmd.pattern.flags.includes('g') ? cmd.pattern.flags : cmd.pattern.flags + 'g');
      let k, guard = 0;
      while ((k = re.exec(text)) && guard++ < LIM.cmds) {
        if (!k[0]) { re.lastIndex++; continue; }
        const at = k.index, end = at + k[0].length;
        if (found.some(f => at < f.end && end > f.at)) continue;
        const line = String(cmd.run(k, { randInt, state: ex.states ? ex.states.get(id) : undefined }) || '').replace(/\r/g, '').slice(0, 1000).trim();
        if (line) found.push({ at, end, line });
      }
    } catch (e) { console.error('플러그인 봇 명령 오류', id, e && e.stack ? e.stack : e); }
  });
  return found.sort((x, y) => x.at - y.at).slice(0, LIM.cmds).map(f => f.line);
}

/** 이 글이 봇을 불렀는지: @아이디(앞뒤가 영문·숫자·_ 가 아님) 또는 '태그 없이도 대답' */
export function callsBot(text, b, users) {
  const lc = b.handle.toLowerCase();
  if (users && users.some(u => String(u.handle).toLowerCase() === lc)) return false; // 사람이 같은 아이디를 쓰면 그 사람
  if (b.auto) return true;
  return new RegExp('(^|[^A-Za-z0-9_])@' + b.handle + '(?![A-Za-z0-9_])', 'i').test(String(text || ''));
}

/** 명령으로 보일 수 있는 이름은 목록 이름으로 쓰지 않습니다 */
function badListName(name) {
  return /^\s*\d*\s*[dD]\s*\d+/.test(name) || /^\s*선택\s*$/.test(name);
}

// ───── 설정 ─────
export async function apiGetBot(c, token) {
  await auth(c, token, [q(c.env, BOT_META_SQL)]);
  const b = await botFromRows(c.env, c.extra[0]);
  return Object.assign(publicBot(b), { auto: b.auto, lists: b.lists, defaultHandle: BOT_DEFAULT.handle });
}

export async function apiSaveBot(c, token, form) {
  form = form || {};
  const env = c.env;
  const me = await auth(c, token, []);
  await takeRate(env, 'bot_' + me.id, 30, 600);
  const handle = String(form.handle || '').trim();
  if (!HANDLE_RE.test(handle)) throw new Error('봇 아이디는 영문, 숫자, _를 사용해 2~20자로 정해 주세요.');
  if (c.users.some(u => String(u.handle).toLowerCase() === handle.toLowerCase())) throw new Error('@' + handle + ' 은(는) 사람 계정이 사용 중인 아이디입니다.');
  if (await first(env, 'SELECT 1 AS x FROM npcs WHERE handle_lc = ? AND deleted = 0', handle.toLowerCase())) throw new Error('@' + handle + ' 은(는) NPC가 사용 중인 아이디입니다.');
  const name = cleanLine(form.name, 30, '봇 이름').trim() || BOT_DEFAULT.name;
  const color = cleanColor(form.color) || BOT_DEFAULT.color;
  const raw = Array.isArray(form.lists) ? form.lists : [];
  if (raw.length > LIM.lists) throw new Error(`문구 목록은 ${LIM.lists}개까지 만들 수 있습니다.`);
  const seen = new Set();
  const lists = [];
  for (const l of raw) {
    const ln = cleanLine(l && l.name, LIM.nameLen, '목록 이름').trim().replace(/^\[|\]$/g, '').trim();
    const items = (Array.isArray(l && l.items) ? l.items : String((l && l.items) || '').split('\n'))
      .map(s => String(s).replace(/[\r\n\t]+/g, ' ').trim()).filter(Boolean);
    if (!ln && !items.length) continue; // 비워 둔 줄
    if (!ln) throw new Error('이름이 없는 문구 목록이 있습니다. 이름을 입력하거나 목록을 삭제해 주세요.');
    if (/[[\]()]/.test(ln)) throw new Error(`목록 이름에는 [ ] ( )를 사용할 수 없습니다: ${ln}`);
    if (badListName(ln)) throw new Error(`'${ln}'은(는) 주사위·선택 명령과 겹쳐 목록 이름으로 사용할 수 없습니다.`);
    if (seen.has(ln.toLowerCase())) throw new Error(`같은 이름의 문구 목록이 두 개 있습니다: ${ln}`);
    if (!items.length) throw new Error(`'${ln}' 목록에 문구를 한 줄 이상 입력해 주세요.`);
    if (items.length > LIM.items) throw new Error(`'${ln}' 목록의 문구는 ${LIM.items}줄까지 가능합니다.`);
    const long = items.find(s => s.length > LIM.itemLen);
    if (long) throw new Error(`문구는 한 줄에 ${LIM.itemLen}자까지 가능합니다: ${long.slice(0, 20)}…`);
    seen.add(ln.toLowerCase());
    lists.push({ name: ln, items });
  }
  const b = { handle, name, color, auto: form.auto === true, lists };
  const res = await batch(env, [
    q(env, BUMP_REV), // 상대 화면에도 새 이름·아이디가 바로 가도록
    setMetaStmt(env, 'bot_handle', handle),
    setMetaStmt(env, 'bot', await enc(env, JSON.stringify({ name, color, auto: b.auto, lists }), 'meta:bot')),
  ]);
  c.changed(Number(res[0][0].n));
  return Object.assign(publicBot(b), { auto: b.auto, lists, defaultHandle: BOT_DEFAULT.handle });
}
