// 꾸미기(테마): 사이트 전체에 하나. 로그인 화면에도 쓰여서 암호화하지 않습니다.
// 저장 전에 모든 값을 검사하고, 글꼴은 이름·주소만 받아 CSS는 브라우저에서 다시 만듭니다(CSS 주입 차단).
import { cleanLine } from './util.js';
import { q, first, batch, setMetaStmt, getMeta, BUMP_REV } from './db.js';

const THEME_PRESETS = ['auto', 'custom', 'lilac', 'night', 'parchment', 'forest', 'deepsea', 'rose', 'ink', 'dusk'];
const THEME_FONTS = ['gowun-batang', 'gowun-dodum', 'nanum-myeongjo', 'nanum-gothic', 'noto-serif', 'noto-sans',
  'hahmlet', 'ibm-plex', 'song-myung', 'nanum-pen', 'system'];
const THEME_COLOR_KEYS = ['bg', 'surface', 'ink', 'muted', 'accent', 'rule'];

export function themeDefault() {
  return {
    v: 1, preset: 'auto', colors: null,
    siteTitle: '', showTitle: true, logoUrl: '',
    bg: { url: '', fit: 'cover', fixed: true, dim: 0, panel: 100 },
    fonts: [],
    type: {
      body: { font: 'gowun-batang', size: 16.5, line: 1.75, track: 0 },
      ui: { font: 'ibm-plex', size: 15, track: 0 },
      display: { font: 'gowun-batang' },
    },
  };
}

/** CSS url() 안에 들어가도 안전한 https 주소만 */
function cssUrl(v, label) {
  v = String(v == null ? '' : v).trim();
  if (!v) return '';
  if (v.length > 400 || !/^https:\/\/[^\s"'<>()\\;{}`]+$/.test(v)) {
    throw new Error((label || '주소') + '는 https://로 시작하고 따옴표·괄호·공백이 없어야 합니다.');
  }
  return v;
}

function themeNum(v, min, max, def, step) {
  v = Number(v);
  if (!Number.isFinite(v)) return def;
  v = Math.min(max, Math.max(min, v));
  return Number((Math.round(v / step) * step).toFixed(4));
}

function cleanFont(f, used) {
  if (!f || typeof f !== 'object') return null;
  const family = String(f.family || '').trim();
  if (!/^[\p{L}\p{N} _-]{1,40}$/u.test(family)) throw new Error('글꼴 이름(font-family)은 글자·숫자·공백·_·-로 40자까지 사용할 수 있습니다.');
  let id = String(f.id || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12) || 'f';
  while (used[id]) id = (id + Math.floor(Math.random() * 10)).slice(-12);
  used[id] = true;
  const name = cleanLine(f.name || family, 30, '글꼴 표시 이름') || family;
  if (f.kind === 'css') {
    const url = cssUrl(f.url, '글꼴 CSS 주소');
    return url ? { id, name, family, kind: 'css', url } : null;
  }
  const files = (Array.isArray(f.files) ? f.files : []).slice(0, 4).map(x => {
    x = x || {};
    const w = Number(x.weight);
    return {
      url: cssUrl(x.url, '글꼴 파일 주소'),
      weight: w >= 100 && w <= 900 && w % 100 === 0 ? w : 400,
      style: x.style === 'italic' ? 'italic' : 'normal',
    };
  }).filter(x => x.url);
  return files.length ? { id, name, family, kind: 'file', files } : null;
}

export function sanitizeTheme(t) {
  t = t && typeof t === 'object' ? t : {};
  const D = themeDefault();
  const out = themeDefault();
  const hex = v => { v = String(v || '').toLowerCase(); return /^#[0-9a-f]{6}$/.test(v) ? v : null; };
  // 플러그인 테마는 'pl:<플러그인 id>:<테마 id>' (색은 테마에 복사되므로 플러그인을 지워도 그대로)
  out.preset = THEME_PRESETS.includes(t.preset) || /^pl:[a-z0-9][a-z0-9-]{1,38}[a-z0-9]:[a-z0-9][a-z0-9-]{0,29}$/.test(String(t.preset || '')) ? t.preset : 'auto';
  if (out.preset !== 'auto') {
    const c = t.colors || {};
    if (THEME_COLOR_KEYS.every(k => hex(c[k]))) {
      out.colors = {};
      THEME_COLOR_KEYS.forEach(k => { out.colors[k] = hex(c[k]); });
    } else {
      out.preset = 'auto';
    }
  }
  out.siteTitle = cleanLine(t.siteTitle, 30, '사이트 이름');
  out.showTitle = t.showTitle !== false;
  out.logoUrl = cssUrl(t.logoUrl, '로고 주소');
  const bg = t.bg || {};
  out.bg = {
    url: cssUrl(bg.url, '배경 이미지 주소'),
    fit: ['cover', 'contain', 'repeat'].includes(bg.fit) ? bg.fit : 'cover',
    fixed: bg.fixed !== false,
    dim: themeNum(bg.dim, 0, 85, 0, 1),
    panel: themeNum(bg.panel, 50, 100, 100, 1),
  };
  const used = {};
  out.fonts = (Array.isArray(t.fonts) ? t.fonts : []).slice(0, 8).map(f => cleanFont(f, used)).filter(Boolean);
  const fontOk = k => THEME_FONTS.includes(k) || out.fonts.some(f => 'u:' + f.id === k);
  const ty = t.type || {};
  const b = ty.body || {}, u = ty.ui || {}, d = ty.display || {};
  out.type = {
    body: {
      font: fontOk(b.font) ? b.font : D.type.body.font,
      size: themeNum(b.size, 12, 26, 16.5, 0.5),
      line: themeNum(b.line, 1.1, 2.6, 1.75, 0.05),
      track: themeNum(b.track, -0.1, 0.3, 0, 0.005),
    },
    ui: {
      font: fontOk(u.font) ? u.font : D.type.ui.font,
      size: themeNum(u.size, 12, 20, 15, 0.5),
      track: themeNum(u.track, -0.05, 0.15, 0, 0.005),
    },
    display: { font: fontOk(d.font) ? d.font : D.type.display.font },
  };
  return out;
}

/** 저장된 JSON 문자열 → 테마(검사 통과한 값만) */
export function parseTheme(raw) {
  try { return raw ? sanitizeTheme(JSON.parse(raw)) : themeDefault(); } catch (e) { return themeDefault(); }
}
export async function readTheme(env) { return parseTheme(await getMeta(env, 'theme')); }

export async function apiSaveTheme(c, token, theme) {
  await c.auth(token);
  const clean = sanitizeTheme(theme);
  const json = JSON.stringify(clean);
  if (json.length > 8500) throw new Error('꾸미기 설정이 너무 깁니다. 추가한 글꼴 수나 주소 길이를 줄여 주세요.');
  // 변경 번호도 올려 상대 화면이 바로 받아 가게 합니다(실시간 신호)
  const [, v, rev] = await batch(c.env, [
    setMetaStmt(c.env, 'theme', json),
    q(c.env, "UPDATE counters SET n = n + 1 WHERE k = 'theme_v' RETURNING n"),
    q(c.env, BUMP_REV),
  ]);
  c.changed(Number(rev[0].n));
  return { theme: clean, themeV: Number(v[0].n) };
}

export async function themeV(env) {
  const r = await first(env, "SELECT n FROM counters WHERE k = 'theme_v'");
  return r ? Number(r.n) : 0;
}
