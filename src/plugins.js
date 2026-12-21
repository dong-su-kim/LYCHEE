// 플러그인
// - 설정형(JSON): 설정 화면에서 설치합니다. 서버가 형식을 검사하고 정해진 칸만 읽습니다(봇 매크로·문구 목록, 테마).
//   저장: meta 'plug:<id>' = { m: 검사한 설명서, on: 켜짐, src: 받은 주소, at: 설치 시각 }
// - 코드형: 저장소의 plugins/<id>/ 에 넣고 배포할 때 묶습니다(tools/build-plugins.mjs → plugins.gen.js).
//   Cloudflare Workers는 실행 중에 문자열을 코드로 바꾸지 못하기 때문입니다. 끈 코드 플러그인은 meta 'plugins_off'.
// - 카탈로그: index.json 목록(기본값은 설정 PLUGIN_CATALOG 하나, 화면에서 추가·삭제한 목록은 meta 'plugin_catalogs'. 예전 한 개짜리는 'plugin_catalog')
import { threadEvents } from './events.js';
import { forViewer, hiddenFor } from './npcs.js';
import { q, first, all, batch, BUMP_REV, REV_NOW, setMetaStmt, delMetaStmt, takeRate, assertOpen } from './db.js';
import { auth } from './accounts.js';
import { enc, dec, b64enc, b64dec } from './crypto.js';
import { randInt } from './bot.js';
import { rowToPost } from './posts.js';
import { liveAus, publicAu } from './aus.js';
import { notifyFromPlugin, personaName } from './notify.js';
import { CODE_PLUGINS } from './plugins.gen.js';

export const PLUGIN_FORMAT = 1;
export const PLUGINS_SQL = "SELECT k, v FROM meta WHERE k LIKE 'plug:%' OR k = 'plugins_off'";
const ID_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const THEME_ID_RE = /^[a-z0-9][a-z0-9-]{0,29}$/;
const HEX_RE = /^#[0-9a-f]{6}$/i;
const COLOR_KEYS = ['bg', 'surface', 'ink', 'muted', 'accent', 'rule'];
export const DICE_EXPR = /^\s*(\d{1,4})?\s*[dD]\s*(\d{1,6})\s*(?:([+-])\s*(\d{1,7})\s*)?$/;
const LIM = { bytes: 64 * 1024, macros: 50, lists: 30, items: 200, itemLen: 300, nameLen: 20, themes: 20, installed: 30 };

// ───── 설명서 검사 ─────
const str = (v, max, label, need) => {
  const s = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (need && !s) throw new Error(`플러그인 설명서에 ${label}이(가) 없습니다.`);
  if (s.length > max) throw new Error(`플러그인 ${label}은(는) ${max}자까지 가능합니다.`);
  return s;
};
/** 명령으로 보일 수 있는 이름(주사위 식, 선택)은 봇 명령 이름으로 쓰지 않습니다 */
export function badCommandName(name) {
  return /^\s*\d*\s*[dD]\s*\d+/.test(name) || /^\s*선택\s*$/.test(name) || /[[\]()]/.test(name);
}

/** plugin.json 하나를 검사해 정리한 설명서를 돌려줍니다. 문제가 있으면 한국어 오류 */
export function validateManifest(raw) {
  let j = raw;
  if (typeof raw === 'string') {
    if (raw.length > LIM.bytes) throw new Error('플러그인 파일은 64KB까지 가능합니다.');
    try { j = JSON.parse(raw); } catch (e) { throw new Error('플러그인 파일이 올바른 JSON이 아닙니다.'); }
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('플러그인 파일의 형식이 맞지 않습니다.');
  if (Number(j.lychee) !== PLUGIN_FORMAT) throw new Error(`이 리치가 지원하지 않는 플러그인 형식입니다(lychee: ${j.lychee}). 리치를 업데이트하거나 다른 버전을 받아 주세요.`);
  const id = String(j.id || '');
  if (!ID_RE.test(id)) throw new Error('플러그인 id는 영문 소문자·숫자·-로 3~40자여야 합니다.');
  const kind = j.kind === 'code' ? 'code' : j.kind === 'data' || j.kind == null ? 'data' : '';
  if (!kind) throw new Error("플러그인 kind는 'data' 또는 'code'여야 합니다.");
  const out = {
    lychee: PLUGIN_FORMAT, id, kind,
    name: str(j.name, 40, '이름', true),
    version: str(j.version, 20, '버전') || '0',
    author: str(j.author, 40, '만든 사람'),
    description: str(j.description, 200, '설명'),
    homepage: /^https:\/\/[^\s"'<>]{1,300}$/.test(String(j.homepage || '')) ? String(j.homepage) : '',
    bot: { macros: [], lists: [] },
    themes: [],
  };
  if (kind === 'code') {
    out.permissions = (Array.isArray(j.permissions) ? j.permissions : []).map(p => str(p, 20, '권한')).filter(Boolean).slice(0, 10);
    return out;
  }
  const names = new Set();
  const useName = (n, what) => {
    const name = str(n, LIM.nameLen, what + ' 이름', true);
    if (badCommandName(name)) throw new Error(`'${name}'은(는) 주사위·선택 명령과 겹치거나 [ ] ( )가 있어 ${what} 이름으로 사용할 수 없습니다.`);
    if (names.has(name.toLowerCase())) throw new Error(`플러그인 안에 같은 이름의 명령이 두 개 있습니다: ${name}`);
    names.add(name.toLowerCase());
    return name;
  };
  const bot = j.bot && typeof j.bot === 'object' ? j.bot : {};
  const macros = Array.isArray(bot.macros) ? bot.macros : [];
  if (macros.length > LIM.macros) throw new Error(`봇 매크로는 ${LIM.macros}개까지 가능합니다.`);
  macros.forEach(m => {
    const name = useName(m && m.name, '매크로');
    const roll = String((m && m.roll) || '').trim();
    if (!DICE_EXPR.test(roll)) throw new Error(`'${name}' 매크로의 주사위 식이 맞지 않습니다: ${roll.slice(0, 30)} (예: 2d6, 1d100+5, d20)`);
    out.bot.macros.push({ name, roll: roll.replace(/\s+/g, '') });
  });
  const lists = Array.isArray(bot.lists) ? bot.lists : [];
  if (lists.length > LIM.lists) throw new Error(`봇 문구 목록은 ${LIM.lists}개까지 가능합니다.`);
  lists.forEach(l => {
    const name = useName(l && l.name, '문구 목록');
    const items = (Array.isArray(l && l.items) ? l.items : []).map(s => String(s == null ? '' : s).replace(/[\r\n\t]+/g, ' ').trim()).filter(Boolean);
    if (!items.length) throw new Error(`'${name}' 목록에 문구가 없습니다.`);
    if (items.length > LIM.items) throw new Error(`'${name}' 목록의 문구는 ${LIM.items}줄까지 가능합니다.`);
    if (items.some(s => s.length > LIM.itemLen)) throw new Error(`'${name}' 목록에 ${LIM.itemLen}자가 넘는 문구가 있습니다.`);
    out.bot.lists.push({ name, items });
  });
  const themes = Array.isArray(j.themes) ? j.themes : [];
  if (themes.length > LIM.themes) throw new Error(`테마는 ${LIM.themes}개까지 가능합니다.`);
  const tids = new Set();
  themes.forEach(t => {
    const tid = String((t && t.id) || '');
    if (!THEME_ID_RE.test(tid)) throw new Error('테마 id는 영문 소문자·숫자·-로 1~30자여야 합니다.');
    if (tids.has(tid)) throw new Error(`같은 id의 테마가 두 개 있습니다: ${tid}`);
    tids.add(tid);
    const c = (t && t.colors) || {};
    const colors = {};
    COLOR_KEYS.forEach(k => {
      if (!HEX_RE.test(String(c[k] || ''))) throw new Error(`'${tid}' 테마의 ${k} 색이 #rrggbb 형식이 아닙니다.`);
      colors[k] = String(c[k]).toLowerCase();
    });
    out.themes.push({ id: tid, name: str(t.name, 20, '테마 이름', true), colors });
  });
  if (!out.bot.macros.length && !out.bot.lists.length && !out.themes.length) throw new Error('이 플러그인에는 사용할 수 있는 내용(봇 명령·테마)이 없습니다.');
  return out;
}

// ───── 읽기 ─────
/** meta 행들 → { data: [설치된 설정형, 설치 순], off: Set(끈 코드형 id) } */
export function pluginsFromRows(rows) {
  const data = [];
  let off = new Set();
  (rows || []).forEach(r => {
    if (r.k === 'plugins_off') { try { off = new Set(JSON.parse(r.v)); } catch (e) { /* 망가진 값 */ } return; }
    try {
      const p = JSON.parse(r.v);
      if (p && p.m && p.m.id) data.push(p);
    } catch (e) { /* 망가진 값은 건너뜀 */ }
  });
  data.sort((a, b) => (a.at || 0) - (b.at || 0));
  return { data, off };
}
/** 켜진 코드 플러그인(배포에 들어 있고 끄지 않은 것) */
export function activeCode(off) {
  return CODE_PLUGINS.filter(p => codeLive(p, off));
}
/** 켜져 있고, 함께 필요한 플러그인(requires)도 모두 배포에 있고 켜져 있는지 */
function codeLive(p, off) {
  const isOff = id => !!(off && off.has(id));
  return !isOff(p.manifest.id) && (p.manifest.requires || []).every(r => CODE_PLUGINS.some(x => x.manifest.id === r) && !isOff(r));
}
/** 자동봇이 쓸 추가 명령: 켜진 설정형의 매크로·문구 목록 + 켜진 코드형의 botCommands */
export function botExtras(P) {
  const macros = new Map();
  const lists = new Map();
  P.data.filter(p => p.on).forEach(p => {
    p.m.bot.macros.forEach(m => { const k = m.name.toLowerCase(); if (!macros.has(k) && !lists.has(k)) macros.set(k, m); });
    p.m.bot.lists.forEach(l => { const k = l.name.toLowerCase(); if (!macros.has(k) && !lists.has(k)) lists.set(k, l); });
  });
  const commands = [];
  activeCode(P.off).forEach(p => {
    const cmds = p.server && Array.isArray(p.server.botCommands) ? p.server.botCommands : [];
    cmds.forEach(cmd => { if (cmd && cmd.pattern instanceof RegExp && typeof cmd.run === 'function') commands.push({ id: p.manifest.id, cmd }); });
  });
  return { macros, lists, commands };
}
/**
 * 자동봇 명령을 굴리기 전(코드형 botPrepare): 이 글을 쓴 사람·구분으로 명령에 쓸 자료를 읽어 둡니다(TRPG 시트의 스탯 등).
 * info: { userId, au, text, postId, rootId, replyToId }. 돌려받은 값은 그 플러그인의 botCommands.run(m, { randInt, state })의 state로 갑니다.
 * 돌려주는 것: Map(플러그인 id → state)
 */
export async function botPrepare(c, P, info) {
  const out = new Map();
  for (const p of activeCode(P.off)) {
    if (!p.server || typeof p.server.botPrepare !== 'function') continue;
    try { out.set(p.manifest.id, await p.server.botPrepare(pluginCtx(c, p.manifest.id), info)); } catch (e) { console.error('플러그인 botPrepare 오류', p.manifest.id, e && e.stack ? e.stack : e); }
  }
  return out;
}
/** 자동봇 답글을 넣은 뒤(코드형 botCommit): 명령이 바꾼 자료를 저장합니다(:HP-3 등) */
export async function botCommit(c, P, states) {
  for (const p of activeCode(P.off)) {
    if (!p.server || typeof p.server.botCommit !== 'function' || !states.has(p.manifest.id)) continue;
    try { await p.server.botCommit(pluginCtx(c, p.manifest.id), states.get(p.manifest.id)); } catch (e) { console.error('플러그인 botCommit 오류', p.manifest.id, e && e.stack ? e.stack : e); }
  }
}

/** 화면에 보낼 것: 켜진 설정형의 테마(꾸미기 프리셋으로 보임) */
export function publicPlugins(P) {
  // 테마(꾸미기 프리셋)와 봇 명령 이름(자동봇 설명에 표시)만 화면으로 보냅니다
  return P.data.filter(p => p.on && (p.m.themes.length || p.m.bot.macros.length || p.m.bot.lists.length)).map(p => ({
    id: p.m.id, name: p.m.name, themes: p.m.themes, cmds: p.m.bot.macros.map(m => m.name).concat(p.m.bot.lists.map(l => l.name)),
  }));
}

// ───── 받기 ─────
/** 시험용(.dev.vars의 DEV_ALLOW_LOCAL=1): 내 컴퓨터 주소(http://127.0.0.1:포트/)도 받기 */
const httpsOk = (env, url) => /^https:\/\/[^\s"'<>]{1,500}$/.test(String(url || '')) || (!!(env && env.DEV_ALLOW_LOCAL) && /^http:\/\/127\.0\.0\.1:\d+\/[^\s"'<>]{0,500}$/.test(String(url || '')));
async function fetchText(env, url, max, what) {
  if (!httpsOk(env, url)) throw new Error(`${what} 주소는 https://로 시작해야 합니다.`);
  let res;
  try {
    res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(10000), headers: { accept: 'application/json, text/plain, */*' } });
  } catch (e) { throw new Error(`${what}을(를) 받지 못했습니다. 주소가 맞는지, 그 사이트가 열려 있는지 확인해 주세요.`); }
  if (!res.ok) throw new Error(`${what}을(를) 받지 못했습니다(응답 ${res.status}). 주소를 확인해 주세요.`);
  const len = Number(res.headers.get('content-length') || 0);
  const big = () => new Error(`${what}이(가) 너무 큽니다(${Math.round(max / 1024)}KB까지).`);
  if (len > max) throw big();
  // 크기를 알려 주지 않는 응답도 한도까지만 읽습니다(끝없이 큰 응답을 다 받은 뒤에 거르지 않게)
  const reader = res.body ? res.body.getReader() : null;
  if (!reader) return '';
  const parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max * 4) { reader.cancel().catch(() => {}); throw big(); } // 글자 수 한도(max)보다 넉넉한 바이트 한도
    parts.push(value);
  }
  const bytes = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { bytes.set(p, o); o += p.length; }
  const text = new TextDecoder().decode(bytes);
  if (text.length > max) throw big();
  return text;
}
const CATALOG_MAX = 10;
/**
 * 카탈로그 목록: 화면에서 정한 목록(plugin_catalogs) → 예전의 한 개(plugin_catalog) → 설정의 기본값(PLUGIN_CATALOG).
 * 돌려주는 것: { list: [주소…], custom: 화면에서 정한 목록인지, def: 기본값 }
 */
function catalogsOf(c, rows) {
  const def = String(c.conf.pluginCatalog || '');
  const many = (rows || []).find(r => r.k === 'plugin_catalogs');
  if (many) {
    let a = [];
    try { a = JSON.parse(many.v); } catch (e) { a = []; }
    return { list: (Array.isArray(a) ? a : []).map(String).filter(u => httpsOk(c.env, u)).slice(0, CATALOG_MAX), custom: true, def };
  }
  const one = (rows || []).find(r => r.k === 'plugin_catalog');
  if (one) return { list: one.v ? [String(one.v)] : [], custom: true, def };
  return { list: def ? [def] : [], custom: false, def };
}
/**
 * 사람이 넣은 주소를 카탈로그(index.json) 주소로: GitHub 저장소·폴더·파일 주소도 받습니다.
 *   https://github.com/계정/저장소            → https://raw.githubusercontent.com/계정/저장소/HEAD/index.json
 *   https://github.com/계정/저장소/tree/가지/폴더 → …/가지/폴더/index.json
 *   https://github.com/계정/저장소/blob/가지/…/index.json → raw 주소
 *   …/ 로 끝나는 주소 → …/index.json
 */
export function normCatalog(u) {
  u = String(u == null ? '' : u).trim();
  let m = /^https:\/\/github\.com\/([^/?#]+)\/([^/?#]+?)(?:\.git)?\/?$/.exec(u);
  if (m) return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/HEAD/index.json`;
  m = /^https:\/\/github\.com\/([^/?#]+)\/([^/?#]+)\/(tree|blob)\/([^/?#]+)(\/[^?#]*)?$/.exec(u);
  if (m) {
    let p = String(m[5] || '').replace(/\/+$/, '');
    if (!/\.json$/.test(p)) p += '/index.json';
    return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[4]}${p.startsWith('/') ? p : '/' + p}`;
  }
  if (/\/$/.test(u)) return u + 'index.json';
  return u;
}
const baseOf = url => url.replace(/[^/]*$/, '');

// ───── API ─────
async function load(c, token) {
  const me = await auth(c, token, [q(c.env, PLUGINS_SQL), q(c.env, "SELECT k, v FROM meta WHERE k IN ('plugin_catalog', 'plugin_catalogs')")]);
  return { me, P: pluginsFromRows(c.extra[0]), catalog: catalogsOf(c, c.extra[1]) };
}
function listOut(P, cats) {
  return {
    catalog: cats.list[0] || '', // 예전 화면용(첫 카탈로그)
    catalogs: cats.list, catalogCustom: cats.custom, catalogDefault: cats.def,
    live: publicCode(P), // 화면에서 실제로 쓰는 켜짐 상태(함께 필요한 플러그인이 꺼졌으면 꺼짐)
    data: P.data.map(p => ({
      id: p.m.id, name: p.m.name, version: p.m.version, author: p.m.author, description: p.m.description, homepage: p.m.homepage,
      on: !!p.on, src: p.src || '', at: p.at || 0,
      macros: p.m.bot.macros.map(m => m.name), lists: p.m.bot.lists.map(l => l.name), themes: p.m.themes.map(t => t.name),
    })),
    code: CODE_PLUGINS.map(p => ({
      id: p.manifest.id, name: p.manifest.name, version: p.manifest.version, author: p.manifest.author || '',
      description: p.manifest.description || '', homepage: p.manifest.homepage || '', permissions: p.manifest.permissions || [],
      requires: (p.manifest.requires || []).map(r => { const x = CODE_PLUGINS.find(y => y.manifest.id === r); return x ? x.manifest.name : r; }),
      on: !P.off.has(p.manifest.id),
    })),
  };
}
async function save(c, stmts) {
  const res = await batch(c.env, [q(c.env, BUMP_REV), ...stmts]);
  c.changed(Number(res[0][0].n)); // 상대 화면도 다시 받도록
}

export async function apiPlugins(c, token) {
  const { P, catalog } = await load(c, token);
  return listOut(P, catalog);
}

/** 설치: { url } (plugin.json 주소) 또는 { text } (올린 파일 내용) */
export async function apiPluginInstall(c, token, form) {
  form = form || {};
  const { me, P, catalog } = await load(c, token);
  await takeRate(c.env, 'plugin_' + me.id, 30, 600);
  const url = String(form.url || '').trim();
  const text = url ? await fetchText(c.env, url, LIM.bytes, '플러그인 파일') : String(form.text || '');
  if (!text.trim()) throw new Error('플러그인 파일 주소를 입력하거나 파일을 선택해 주세요.');
  const m = validateManifest(text);
  if (m.kind === 'code') {
    throw new Error(`'${m.name}'은(는) 코드 플러그인이라 설정 화면에서 설치할 수 없습니다. GitHub 저장소의 Actions → [플러그인 설치]로 설치해 주세요.`);
  }
  if (P.data.some(p => p.m.id === m.id) || CODE_PLUGINS.some(p => p.manifest.id === m.id)) {
    throw new Error(`'${m.id}' 플러그인은 이미 설치되어 있습니다. 새 버전으로 업데이트하려면 [다시 받기]를 눌러 주세요.`);
  }
  if (P.data.length >= LIM.installed) throw new Error(`플러그인은 ${LIM.installed}개까지 설치할 수 있습니다.`);
  P.data.push({ m, on: true, src: url, at: Date.now() });
  await save(c, [setMetaStmt(c.env, 'plug:' + m.id, JSON.stringify(P.data.at(-1)))]);
  return Object.assign(listOut(P, catalog), { installed: m.id });
}

/** 다시 받기: 설치한 주소에서 새 판을 받아 바꿉니다(켜짐 상태·설치 순서는 그대로) */
export async function apiPluginRefresh(c, token, id, url) {
  const { me, P, catalog } = await load(c, token);
  await takeRate(c.env, 'plugin_' + me.id, 30, 600);
  const p = P.data.find(x => x.m.id === id);
  if (!p) throw new Error('설치되지 않은 플러그인입니다.');
  // url: 카탈로그의 새 판 주소(파일로 올린 플러그인도 카탈로그에 있으면 그 주소로 업데이트)
  url = String(url || '').trim();
  if (url && !httpsOk(c.env, url)) throw new Error('플러그인 파일 주소는 https://로 시작해야 합니다.');
  const src = url || p.src;
  if (!src) throw new Error('파일로 업로드한 플러그인은 다시 받을 주소가 없습니다. 새 파일을 업로드하려면 삭제한 뒤 다시 설치해 주세요.');
  const m = validateManifest(await fetchText(c.env, src, LIM.bytes, '플러그인 파일'));
  if (m.id !== id) throw new Error(`받은 파일의 id(${m.id})가 설치된 플러그인(${id})과 다릅니다.`);
  if (m.kind !== 'data') throw new Error('받은 파일이 코드 플러그인으로 바뀌었습니다. 설정 화면에서는 변경할 수 없습니다.');
  p.m = m;
  p.src = src;
  await save(c, [setMetaStmt(c.env, 'plug:' + id, JSON.stringify(p))]);
  return Object.assign(listOut(P, catalog), { refreshed: id, version: m.version });
}

/** 켜고 끄기(설정형·코드형 모두) */
export async function apiPluginSet(c, token, id, on) {
  const { P, catalog } = await load(c, token);
  on = !!on;
  const p = P.data.find(x => x.m.id === id);
  if (p) {
    p.on = on;
    await save(c, [setMetaStmt(c.env, 'plug:' + id, JSON.stringify(p))]);
  } else if (CODE_PLUGINS.some(x => x.manifest.id === id)) {
    if (on) P.off.delete(id); else P.off.add(id);
    await save(c, [setMetaStmt(c.env, 'plugins_off', JSON.stringify(Array.from(P.off)))]);
  } else throw new Error('설치되지 않은 플러그인입니다.');
  return listOut(P, catalog);
}

/** 지우기(설정형만. 이미 쓴 글과 골라 둔 테마 색은 그대로 남습니다) */
export async function apiPluginRemove(c, token, id) {
  const { P, catalog } = await load(c, token);
  if (CODE_PLUGINS.some(x => x.manifest.id === id)) throw new Error('코드 플러그인은 GitHub 저장소의 Actions → [플러그인 지우기]로 제거할 수 있습니다. 이곳에서는 끄기만 가능합니다.');
  if (!P.data.some(x => x.m.id === id)) throw new Error('설치되지 않은 플러그인입니다.');
  P.data = P.data.filter(x => x.m.id !== id);
  await save(c, [delMetaStmt(c.env, 'plug:' + id)]);
  return listOut(P, catalog);
}

/** 카탈로그 목록 받기 */
export async function apiPluginCatalog(c, token) {
  const { me, P, catalog: cats } = await load(c, token);
  if (!cats.list.length) return { catalog: '', name: '', plugins: [], catalogs: [] };
  await takeRate(c.env, 'plugin_' + me.id, 30, 600);
  const catalogs = await readCatalogs(c, P, cats);
  const first = catalogs[0];
  // 예전 화면용: catalog·name은 첫 카탈로그, plugins는 모두 이어 붙인 것
  return { catalog: first.url, name: first.name, plugins: catalogs.flatMap(x => x.plugins), catalogs };
}
/** 카탈로그 여럿을 한꺼번에 받기. 받지 못한 카탈로그는 error만 */
async function readCatalogs(c, P, cats) {
  return Promise.all(cats.list.map(async url => {
    try {
      const r = await readCatalog(c, P, url);
      const byId = !!cats.def && url === cats.def; // [플러그인 설치]에 id만 넣어도 되는 카탈로그(wrangler.toml의 PLUGIN_CATALOG)
      r.plugins.forEach(x => { x.from = url; x.byId = byId; });
      return { url, name: r.name, plugins: r.plugins, byId };
    } catch (e) { return { url, name: '', plugins: [], error: String((e && e.message) || e) }; }
  }));
}
/** 판 비교: '1.10.0' > '1.9.2'. 숫자가 아닌 판은 글자가 다르면 새 판으로 봅니다 */
export function newerVersion(latest, have) {
  const a = String(latest || '').trim(), b = String(have || '').trim();
  if (!a || a === b) return false;
  const num = v => (/^v?\d+(\.\d+)*$/.test(v) ? v.replace(/^v/, '').split('.').map(Number) : null);
  const x = num(a), y = num(b);
  if (!x || !y) return true;
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0; }
  return false;
}
/**
 * 새 판 확인: 설치한 플러그인 중 카탈로그에 더 새 판이 있는 것.
 * 돌려주는 것: { catalog, updates: [{ id, kind, name, installed, latest, url }], error }
 */
export async function apiPluginUpdates(c, token) {
  const { me, P, catalog: cats } = await load(c, token);
  if (!cats.list.length) return { catalog: '', updates: [] };
  await takeRate(c.env, 'plugup_' + me.id, 60, 600);
  const catalogs = await readCatalogs(c, P, cats);
  const all = catalogs.flatMap(x => x.plugins);
  const errors = catalogs.filter(x => x.error).map(x => x.url + ': ' + x.error);
  const have = P.data.map(p => ({ id: p.m.id, kind: 'data', version: p.m.version, src: p.src || '' }))
    .concat(CODE_PLUGINS.map(p => ({ id: p.manifest.id, kind: 'code', version: p.manifest.version, src: '' })));
  const updates = have.map(x => {
    // 같은 id가 여러 카탈로그에 있으면 설치한 주소와 같은 것, 없으면 목록에서 먼저 오는 카탈로그
    const same = all.filter(y => y.id === x.id && y.kind === x.kind);
    const e = same.find(y => x.src && y.url === x.src) || same[0];
    return e && newerVersion(e.version, x.version) ? { id: x.id, kind: x.kind, name: e.name, installed: x.version || '', latest: e.version, url: e.url } : null;
  }).filter(Boolean);
  return { catalog: cats.list[0], updates, error: errors.join(' / ') };
}
async function readCatalog(c, P, catalog) {
  let j;
  try { j = JSON.parse(await fetchText(c.env, catalog, 512 * 1024, '카탈로그')); } catch (e) {
    throw new Error(/[가-힣]/.test(e.message) ? e.message : '카탈로그가 올바른 JSON이 아닙니다.');
  }
  if (!j || Number(j.lychee) !== PLUGIN_FORMAT || !Array.isArray(j.plugins)) throw new Error('카탈로그 형식이 맞지 않습니다(index.json의 lychee: 1, plugins 목록).');
  const base = baseOf(catalog);
  const have = new Set(P.data.map(p => p.m.id).concat(CODE_PLUGINS.map(p => p.manifest.id)));
  const plugins = j.plugins.slice(0, 200).filter(x => x && ID_RE.test(String(x.id || '')) && /^[A-Za-z0-9._/-]{1,200}$/.test(String(x.path || '')) && !/\.\./.test(String(x.path))).map(x => ({
    id: String(x.id), name: String(x.name || x.id).slice(0, 40), version: String(x.version || '').slice(0, 20),
    kind: x.kind === 'code' ? 'code' : 'data', description: String(x.description || '').slice(0, 200), author: String(x.author || '').slice(0, 40),
    url: base + String(x.path).replace(/^\/+|\/+$/g, '') + '/plugin.json', installed: have.has(String(x.id)),
    requires: (Array.isArray(x.requires) ? x.requires : []).map(String).filter(r => ID_RE.test(r)).slice(0, 5),
  }));
  // 함께 필요한 플러그인은 이름으로(카탈로그 안에서 찾음)
  plugins.forEach(x => { x.requires = x.requires.map(r => { const y = plugins.find(z => z.id === r); return { id: r, name: y ? y.name : r, installed: have.has(r) }; }); });
  // 설치한 판(카탈로그 판과 다르면 화면에 '새 버전' 표시)
  const ver = new Map(P.data.map(p => [p.m.id, p.m.version]).concat(CODE_PLUGINS.map(p => [p.manifest.id, p.manifest.version])));
  plugins.forEach(x => { if (x.installed) { x.have = String(ver.get(x.id) || ''); x.newer = newerVersion(x.version, x.have); } });
  // 코드형: [플러그인 설치]에 넣을 폴더 주소
  plugins.forEach(x => { x.folder = x.url.replace(/plugin\.json$/, ''); });
  return { catalog, name: String(j.name || '').slice(0, 60), plugins };
}

/** 카탈로그 주소 하나로 바꾸기(예전 화면용, '' = 설치 설정의 기본값으로) */
export async function apiPluginSetCatalog(c, token, url) {
  url = String(url || '').trim();
  return apiPluginSetCatalogs(c, token, url ? [url] : null);
}
/**
 * 카탈로그 목록 바꾸기(추가·삭제·순서). urls가 null이면 설정의 기본값(PLUGIN_CATALOG)으로 되돌림.
 * GitHub 저장소 주소는 index.json 주소로 바꿔 저장합니다. 같은 주소는 한 번만, 10개까지.
 */
export async function apiPluginSetCatalogs(c, token, urls) {
  await load(c, token);
  if (urls == null) {
    await save(c, [delMetaStmt(c.env, 'plugin_catalogs'), delMetaStmt(c.env, 'plugin_catalog')]);
  } else {
    if (!Array.isArray(urls)) throw new Error('카탈로그 목록을 읽지 못했습니다.');
    const list = [];
    for (const raw of urls.slice(0, 50)) {
      const u = normCatalog(raw);
      if (!u) continue;
      if (u.length > 500 || !httpsOk(c.env, u)) throw new Error('카탈로그 주소는 https://로 시작해야 합니다.');
      if (!list.includes(u)) list.push(u);
    }
    if (list.length > CATALOG_MAX) throw new Error(`카탈로그는 ${CATALOG_MAX}개까지 추가할 수 있습니다.`);
    await save(c, [setMetaStmt(c.env, 'plugin_catalogs', JSON.stringify(list)), delMetaStmt(c.env, 'plugin_catalog')]);
  }
  const { P, catalog } = await load(c, token);
  return listOut(P, catalog);
}

// ═════════ 코드 플러그인 실행 ═════════
const KV_KEY_RE = /^[A-Za-z0-9._:-]{1,100}$/;
const KV_MAX = 32 * 1024;
function offFromRows(rows) {
  const r = (rows || []).find(x => x.k === 'plugins_off');
  try { return new Set(r ? JSON.parse(r.v) : []); } catch (e) { return new Set(); }
}
/** 화면에 보낼 것: 배포에 든 코드 플러그인과 켜짐 상태 */
export function publicCode(P) {
  // on: 켜짐(함께 필요한 플러그인이 꺼졌으면 화면에서는 꺼진 것으로)
  return CODE_PLUGINS.map(p => ({ id: p.manifest.id, on: codeLive(p, P.off) }));
}

// ───── 플러그인 공개 파일(meta 'pf:<플러그인>:<이름>' = '<종류>;<base64>') ─────
const FILE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const FILE_MAX = 512 * 1024;
const FILE_COUNT = 500;
function fileKey(id, name) {
  name = String(name == null ? '' : name);
  if (!FILE_NAME_RE.test(name)) throw new Error('플러그인 공개 파일 이름은 영문·숫자·._-로 1~80자입니다.');
  return 'pf:' + id + ':' + name;
}
function fromDataUrl(s) {
  const m = /^data:image\/(?:png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(String(s).slice(0, FILE_MAX * 2));
  if (!m) return null;
  try { return b64dec(m[1]); } catch (e) { return null; }
}
function sniffImage(b) {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return '';
}
function originOf(c) { try { return new URL(c.req.url).origin; } catch (e) { return ''; } }

/** GET /x/<플러그인>/f/<이름>: 플러그인 공개 파일. 플러그인을 끄거나 빼면 열리지 않습니다 */
export async function pluginFileGet(req, env, id, name) {
  const nf = () => new Response('not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  const p = CODE_PLUGINS.find(x => x.manifest.id === id);
  if (!p) return nf();
  let full;
  try { full = fileKey(id, decodeURIComponent(name)); } catch (e) { return nf(); }
  const rows = await all(env, "SELECT k, v FROM meta WHERE k IN (?, 'plugins_off')", full);
  if (!codeLive(p, offFromRows(rows))) return nf(); // 꺼졌거나, 함께 필요한 플러그인이 꺼짐
  const r = rows.find(x => x.k === full);
  if (!r) return nf();
  const i = String(r.v).indexOf(';');
  const type = String(r.v).slice(0, i);
  if (!/^image\/(?:png|jpeg|webp|gif)$/.test(type)) return nf();
  const bytes = b64dec(String(r.v).slice(i + 1));
  return new Response(req.method === 'HEAD' ? null : bytes, {
    headers: {
      'Content-Type': type, 'Content-Length': String(bytes.length),
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    },
  });
}

/** 플러그인에게 주는 도구(ctx). 저장소(kv)는 플러그인마다 따로이고, 값은 글처럼 암호화해 둡니다 */
export function pluginCtx(c, id) {
  const env = c.env;
  const pre = 'pkv:' + id + ':';
  const keyOf = k => {
    k = String(k == null ? '' : k);
    if (!KV_KEY_RE.test(k)) throw new Error('플러그인 저장소의 이름은 영문·숫자·._:-로 1~100자입니다.');
    return pre + k;
  };
  const read = async (full, v) => { try { return JSON.parse(await dec(env, v, full)); } catch (e) { return null; } };
  const fileUrl = name => { fileKey(id, name); return originOf(c) + '/x/' + id + '/f/' + encodeURIComponent(String(name)); };
  return {
    plugin: id,
    me: c.me ? { id: c.me.id, handle: c.me.handle } : null,
    users: (c.users || []).map(u => ({ id: Number(u.id), handle: u.handle })),
    randInt,
    now: () => Date.now(),
    /**
     * 그 구분에서 장소·날짜(연도)가 있는 타래 첫 글 [{ postId, au, title, place, era, year, month, day, members, excerpt, at }]
     * opts.places: 연도 없이 장소만 있는 타래도(연도가 없으면 year는 null). au가 'all'이면 모든 구분
     */
    threadEvents: (au, opts) => threadEvents(env, au === 'all' ? 'all' : au, c.me ? c.me.id : 0, { places: !!(opts && opts.places) }),
    /** 화면으로 가는 글에 이 플러그인의 자료를 붙입니다(post.ext.<id>) */
    setExt(post, data) { if (post && typeof post === 'object') { post.ext = post.ext || {}; post.ext[id] = data; } },
    kv: {
      async get(k) { const full = keyOf(k); const r = await first(env, 'SELECT v FROM meta WHERE k = ?', full); return r ? read(full, r.v) : null; },
      async getMany(keys) {
        const fulls = (keys || []).slice(0, 500).map(keyOf);
        const out = {};
        if (!fulls.length) return out;
        const rows = await all(env, `SELECT k, v FROM meta WHERE k IN (${fulls.map(() => '?').join(',')})`, ...fulls);
        for (const r of rows) out[r.k.slice(pre.length)] = await read(r.k, r.v);
        return out;
      },
      async put(k, value) {
        const full = keyOf(k);
        const json = JSON.stringify(value === undefined ? null : value);
        if (json.length > KV_MAX) throw new Error('플러그인 저장소의 값 하나는 32KB까지 가능합니다.');
        await assertOpen(env); // 사이트가 잠겨 있으면 플러그인도 읽기만
        await setMetaStmt(env, full, await enc(env, json, full)).run();
      },
      async del(k) { await assertOpen(env); await delMetaStmt(env, keyOf(k)).run(); },
      async list(prefix) {
        const p0 = pre + String(prefix || '');
        const rows = await all(env, "SELECT k FROM meta WHERE substr(k, 1, ?) = ? ORDER BY k LIMIT 1000", p0.length, p0);
        return rows.map(r => r.k.slice(pre.length));
      },
    },
    /**
     * 바깥 주소 받기(permissions에 network를 적은 플러그인용): https만, 8초 안에, 512KB까지.
     * 돌려주는 것: { ok, status, url, type, text }
     */
    async fetch(url, opts) {
      // plugin.json의 permissions에 network를 적은 플러그인만 씁니다(설치하는 사람이 보고 고르도록)
      const man = (CODE_PLUGINS.find(x => x.manifest.id === id) || {}).manifest || {};
      if (!(man.permissions || []).includes('network')) throw new Error('이 플러그인에는 외부 주소에 접속할 권한(network)이 없습니다. plugin.json의 permissions에 "network"를 추가해 주세요.');
      if (!httpsOk(env, url)) throw new Error('https:// 주소만 받을 수 있습니다.');
      opts = opts || {};
      let res;
      try {
        res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(8000), headers: Object.assign({ 'user-agent': 'lychee-plugin/1 (+https://github.com)', accept: 'text/html,application/json;q=0.9,*/*;q=0.5' }, opts.headers || {}) });
      } catch (e) { return { ok: false, status: 0, url, type: '', text: '' }; }
      const max = Math.min(Number(opts.max) || 512 * 1024, 2 * 1024 * 1024);
      let text = '';
      if (res.body) {
        const reader = res.body.getReader();
        const dec8 = new TextDecoder();
        let got = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          got += value.length;
          text += dec8.decode(value, { stream: true });
          if (got >= max) { try { await reader.cancel(); } catch (e) { /* 이미 닫힘 */ } break; }
        }
      }
      return { ok: res.ok, status: res.status, url: res.url || url, type: res.headers.get('content-type') || '', text };
    },
    /**
     * 공개 파일(이미지만: png·jpg·webp·gif, 하나에 512KB, 플러그인마다 500개까지).
     * 주소(/x/<플러그인>/f/<이름>)를 아는 누구나 열 수 있습니다. 링크 미리보기 이미지처럼 바깥에서 읽어 가야 하는 파일용.
     */
    files: {
      /** 저장(같은 이름이면 바꿈). data: 'data:image/…;base64,…' 또는 Uint8Array. 돌려주는 것: 주소 */
      async put(name, data) {
        const full = fileKey(id, name);
        const bytes = typeof data === 'string' ? fromDataUrl(data) : (data instanceof Uint8Array ? data : null);
        if (!bytes || !bytes.length) throw new Error('파일 내용을 읽지 못했습니다.');
        if (bytes.length > FILE_MAX) throw new Error('플러그인 공개 파일 하나는 512KB까지 가능합니다.');
        const type = sniffImage(bytes);
        if (!type) throw new Error('플러그인 공개 파일은 png·jpg·webp·gif 이미지만 저장할 수 있습니다.');
        const exists = await first(env, 'SELECT 1 AS x FROM meta WHERE k = ?', full);
        if (!exists) {
          const n = await first(env, 'SELECT COUNT(*) AS n FROM meta WHERE substr(k, 1, ?) = ?', ('pf:' + id + ':').length, 'pf:' + id + ':');
          if (n && Number(n.n) >= FILE_COUNT) throw new Error('플러그인 공개 파일은 ' + FILE_COUNT + '개까지 저장할 수 있습니다.');
        }
        await setMetaStmt(env, full, type + ';' + b64enc(bytes)).run();
        return fileUrl(name);
      },
      async del(name) { await delMetaStmt(env, fileKey(id, name)).run(); },
      /** 파일 주소(저장했는지는 보지 않음) */
      url: fileUrl,
      async list() {
        const p0 = 'pf:' + id + ':';
        const rows = await all(env, 'SELECT k FROM meta WHERE substr(k, 1, ?) = ? ORDER BY k LIMIT 1000', p0.length, p0);
        return rows.map(r => r.k.slice(p0.length));
      },
    },
    /** 이 사이트의 멤버인지 */
    isMember(uid) { return (c.users || []).some(u => Number(u.id) === Number(uid)); },
    /** 그 구분에서의 이름: { displayName, handle, auName }(구분 프로필 이름이 없으면 기본 이름, 기본 구분이면 auName은 '') */
    async persona(uid, au) {
      const u = (c.users || []).find(x => Number(x.id) === Number(uid));
      if (!u) return null;
      au = Number(au) || 0;
      const auRow = au > 0 ? await first(env, 'SELECT * FROM aus WHERE id = ? AND deleted = 0', au) : null;
      const p = await personaName(env, u, auRow);
      return { displayName: p.name, handle: String(u.handle), auName: p.au || '' };
    },
    /**
     * 멤버 한 사람에게 앱 알림(푸시)을 보냅니다(이메일은 보내지 않음). 그 사람을 부른 것으로 보고 보내며,
     * 기기마다 정한 '보고 있을 때는 보내지 않기'를 따르고, 같은 플러그인이 같은 사람에게 1분에 한 번까지입니다.
     * permissions에 notify가 있어야 합니다. text: 140자까지. opts: { page, au, id } 알림을 누르면 열 이 플러그인의 화면.
     * 보내기는 응답 뒤에 합니다(기다리지 않음). 돌려주는 것: 보내기로 했으면 true(자기 자신에게는 보내지 않고 false). 받는 기기가 없으면 조용히 건너뜁니다
     */
    notify(uid, text, opts) {
      // plugin.json의 permissions에 notify를 적은 플러그인만(설치하는 사람이 보고 고르도록)
      const man = (CODE_PLUGINS.find(x => x.manifest.id === id) || {}).manifest || {};
      if (!(man.permissions || []).includes('notify')) throw new Error('이 플러그인에는 알림을 보낼 권한(notify)이 없습니다. plugin.json의 permissions에 "notify"를 추가해 주세요.');
      uid = Number(uid);
      if (!(c.users || []).some(u => Number(u.id) === uid)) throw new Error('알림을 받을 멤버를 찾을 수 없습니다.');
      text = String(text == null ? '' : text).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 140);
      if (!text || (c.me && Number(c.me.id) === uid)) return false;
      opts = opts || {};
      let hash = '';
      if (opts.page) {
        const page = String(opts.page);
        const pid = opts.id != null && opts.id !== '' ? String(opts.id) : '';
        // 화면 주소(#/x/<플러그인>/<화면>/<구분>/<번호>)로 읽을 수 있는 모양만
        if (!/^[a-z0-9][a-z0-9-]{0,29}$/.test(page) || (pid && !/^[A-Za-z0-9_-]{1,40}$/.test(pid))) throw new Error('알림으로 열 화면(page·id)이 올바르지 않습니다.');
        const au = opts.au != null ? String(Math.max(0, Number(opts.au) || 0)) : (pid ? '0' : '');
        hash = '#/x/' + id + '/' + page + (au ? '/' + au : '') + (pid ? '/' + pid : '');
      }
      const job = notifyFromPlugin(c, id, uid, text, hash, c.me ? ((c.users || []).find(u => Number(u.id) === Number(c.me.id)) || c.me) : null).catch(e => console.error('플러그인 알림 오류', id, e && e.stack ? e.stack : e));
      if (c.ctx && typeof c.ctx.waitUntil === 'function') c.ctx.waitUntil(job);
      return true;
    },
    /** 구분 목록 [{ id, name, view }](지운 구분 빼고). view: 보기 방식(''·'chat'·'skin:<플러그인>.<스킨>'). 구분 0(기본 구분)은 목록에 없지만 언제나 쓸 수 있음 */
    async aus() {
      const rows = await liveAus(env);
      return Promise.all(rows.map(async a => ({ id: a.id, name: (await publicAu(env, a)).name, view: a.view || '' })));
    },
    /** 있는 구분인지(0 = 기본 구분은 언제나 있음) */
    async auOk(au) {
      au = Number(au);
      if (!Number.isInteger(au) || au < 0) return false;
      if (au === 0) return true;
      return !!(await first(env, 'SELECT id FROM aus WHERE id = ? AND deleted = 0', au));
    },
    /** 이 플러그인 자료가 바뀌었음을 두 사람 화면에 알립니다(그 플러그인 화면을 보고 있으면 다시 그림) */
    async touch() {
      const res = await batch(env, [
        q(env, "INSERT INTO counters (k, n) VALUES (?, 1) ON CONFLICT(k) DO UPDATE SET n = n + 1", 'pl:' + id),
        q(env, BUMP_REV),
      ]);
      c.changed(Number(res[1][0].n));
    },
    /** 글 하나 읽기(지운 글은 내용 없이) */
    async post(postId) {
      const r = await first(env, 'SELECT * FROM posts WHERE id = ?', Number(postId) || 0);
      if (!r || (c.me && hiddenFor(r, c.me.id))) return null; // 바깥 계정하고만 나눈 남의 DM은 없는 글로
      return forViewer(c, [await rowToPost(env, r)])[0];
    },
    /** 부른 사람이 쓴 글인지(NPC로 쓴 글 포함). ctx.post(id)로 받은 글에 씁니다 */
    isMine(post) { return !!(c.me && post && (Number(post.userId) === c.me.id || (post.npc && post.npc.mine))); },
    /** 이 글을 두 사람 화면에서 다시 받게 합니다(투표 결과가 바뀌었을 때 등) */
    async touchPost(postId) {
      const res = await batch(env, [q(env, BUMP_REV), q(env, `UPDATE posts SET rev = ${REV_NOW} WHERE id = ?`, Number(postId) || 0)]);
      c.changed(Number(res[0][0].n));
    },
  };
}

/** 화면으로 보내는 글 목록에 켜진 코드 플러그인의 자료를 붙입니다. 플러그인 하나가 오류를 내도 그 플러그인만 건너뜁니다 */
export async function decoratePosts(c, posts) {
  forViewer(c, posts); // 받는 사람에 맞추기(내 NPC 글 표시, NPC 때문에 받는 알림)
  const hooks = CODE_PLUGINS.filter(p => p.server && typeof p.server.decoratePosts === 'function');
  if (!hooks.length || !posts || !posts.length) return posts;
  const off = offFromRows(await all(c.env, "SELECT k, v FROM meta WHERE k = 'plugins_off'"));
  const live = posts.filter(p => p && !p.deleted);
  for (const p of hooks) {
    if (!codeLive(p, off) || !live.length) continue;
    try { await p.server.decoratePosts(pluginCtx(c, p.manifest.id), live); } catch (e) { console.error('플러그인 decoratePosts 오류', p.manifest.id, e && e.stack ? e.stack : e); }
  }
  return posts;
}

/**
 * 공개 링크 미리보기(/p/<번호-열쇠>): 켜진 코드 플러그인 중 sharePreview가 처음 돌려준 값.
 * 돌려받는 것: { title, description, image: { url, width, height, alt }, large } (모두 선택)
 */
export async function sharePreview(c, info) {
  const hooks = CODE_PLUGINS.filter(p => p.server && typeof p.server.sharePreview === 'function');
  if (!hooks.length) return null;
  const off = offFromRows(await all(c.env, "SELECT k, v FROM meta WHERE k = 'plugins_off'"));
  for (const p of hooks) {
    if (!codeLive(p, off)) continue;
    try {
      const out = cleanPreview(await p.server.sharePreview(pluginCtx(c, p.manifest.id), info));
      if (out) return out;
    } catch (e) { console.error('플러그인 sharePreview 오류', p.manifest.id, e && e.stack ? e.stack : e); }
  }
  return null;
}
function cleanPreview(o) {
  if (!o || typeof o !== 'object') return null;
  const s = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
  const dim = v => { v = Math.round(Number(v) || 0); return v > 0 && v <= 20000 ? v : 0; };
  const out = { title: s(o.title, 120), description: s(o.description, 300), image: null, large: o.large !== false };
  const im = typeof o.image === 'string' ? { url: o.image } : (o.image && typeof o.image === 'object' ? o.image : null);
  const u = im ? String(im.url || '') : '';
  if (/^https:\/\/[^\s"'<>]{1,1000}$/.test(u) || /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/[^\s"'<>]{0,1000}$/.test(u)) {
    out.image = { url: u, width: dim(im.width), height: dim(im.height), alt: s(im.alt, 200) };
  }
  return out.title || out.description || out.image ? out : null;
}

/** 하루 한 번(예약 작업): 켜진 코드 플러그인의 daily(ctx). 로그인한 사람 없이 돕니다(ctx.me = null). 정리 작업용 */
export async function pluginsDaily(env) {
  const hooks = CODE_PLUGINS.filter(p => p.server && typeof p.server.daily === 'function');
  if (!hooks.length) return;
  const off = offFromRows(await all(env, "SELECT k, v FROM meta WHERE k = 'plugins_off'"));
  const users = (await all(env, 'SELECT id FROM users')).map(u => ({ id: Number(u.id), handle: '' }));
  const c = { env, me: null, users, req: null, extra: [], changed() { /* 예약 작업에서는 실시간 알림 없음 */ } };
  for (const p of hooks) {
    if (!codeLive(p, off)) continue;
    try { await p.server.daily(pluginCtx(c, p.manifest.id)); } catch (e) { console.error('플러그인 daily 오류', p.manifest.id, e && e.stack ? e.stack : e); }
  }
}

/** 화면의 플러그인 코드가 부르는 서버 함수: api.<fn>(ctx, ...args). 로그인한 사람만 */
export async function apiPluginCall(c, token, id, fn, args) {
  const me = await auth(c, token, [q(c.env, "SELECT k, v FROM meta WHERE k = 'plugins_off'")]);
  const p = CODE_PLUGINS.find(x => x.manifest.id === String(id || ''));
  if (!p) throw new Error('설치되지 않은 플러그인입니다.');
  const off = offFromRows(c.extra[0]);
  if (off.has(p.manifest.id)) throw new Error(`‘${p.manifest.name}’ 플러그인은 꺼져 있습니다.`);
  // 함께 필요한 플러그인이 꺼져 있으면 확장도 쓰지 않습니다
  for (const r of p.manifest.requires || []) {
    const base = CODE_PLUGINS.find(x => x.manifest.id === r);
    if (!base || off.has(r)) throw new Error(`‘${base ? base.manifest.name : r}’ 플러그인이 꺼져 있어 ‘${p.manifest.name}’을(를) 쓸 수 없습니다.`);
  }
  const api = p.server && p.server.api;
  fn = String(fn || '');
  if (!api || !Object.prototype.hasOwnProperty.call(api, fn) || typeof api[fn] !== 'function') throw new Error('플러그인에 해당 기능이 없습니다.');
  await takeRate(c.env, 'papi_' + me.id, 300, 60);
  try {
    const out = await api[fn](pluginCtx(c, p.manifest.id), ...(Array.isArray(args) ? args.slice(0, 8) : []));
    return out === undefined ? null : out;
  } catch (e) {
    const msg = String((e && e.message) || e || '');
    if (/[가-힣]/.test(msg)) throw new Error(msg);
    console.error('플러그인 api 오류', p.manifest.id, fn, e && e.stack ? e.stack : e);
    throw new Error(`‘${p.manifest.name}’ 플러그인에서 문제가 발생했습니다.`);
  }
}
