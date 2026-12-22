// 설치한 앱(홈 화면 앱)의 이름·아이콘: 꾸미기의 사이트 이름·로고로 앱 정보 파일(manifest)을 만듭니다.
// 로그인 화면에도 보이는 정보(사이트 이름·로고)만 씁니다.
// 아이콘은 화면이 로고로 그려 보낸 것(정사각형에 맞추고, 투명한 로고는 홈 화면용만 사이트 배경색을 깔아 줌)을 이 서버 주소로 줍니다.
// 아직 없으면(로고 주소를 직접 입력해 그리지 못한 경우 등) 예전처럼 정사각형 144px 이상인 로고만 그대로 씁니다.
import { readTheme, ICON_KINDS, iconMetaKey, BADGE_KIND } from './theme.js';
import { getMeta, setMetaStmt, delMetaStmt, q, batch, takeRate, BUMP_REV } from './db.js';
import { b64enc, b64dec, concat, utf8, sha256, hex } from './crypto.js';

const DEFAULT_ICONS = [
  { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
  { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
  { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
];
const RETRY_MS = 24 * 3600 * 1000; // 크기를 못 읽은 로고는 하루 뒤 다시 확인
const READ_MAX = 256 * 1024;       // 크기는 파일 앞부분에 있으므로 앞쪽만 읽음
const LOGO_MAX = 4 * 1024 * 1024;  // 아이콘을 그리려고 로고를 통째로 받을 때
const ICON_MAX = 900 * 1024;       // 아이콘 한 장
/** 만든 아이콘이 아직 없을 때 대신 주는 기본 아이콘 */
const ICON_FALLBACK = { 'any-192': 'icons/icon-192.png', 'any-512': 'icons/icon-512.png', 'maskable-512': 'icons/maskable-512.png', 'apple-180': 'icons/apple-touch-icon.png', [BADGE_KIND]: 'icons/badge-72.png' };

/** 이미지 파일 앞부분 → { type, w, h } (PNG·JPEG·GIF·WebP). 모르면 null */
export function imageSize(b) {
  const u16be = i => (b[i] << 8) | b[i + 1];
  const u32be = i => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
  const u16le = i => b[i] | (b[i + 1] << 8);
  const u24le = i => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    return { type: 'image/png', w: u32be(16), h: u32be(20) };
  }
  if (b.length >= 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) {
    return { type: 'image/gif', w: u16le(6), h: u16le(8) };
  }
  if (b.length >= 30 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    const kind = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (kind === 'VP8X') return { type: 'image/webp', w: u24le(24) + 1, h: u24le(27) + 1 };
    if (kind === 'VP8L') {
      const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
      return { type: 'image/webp', w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (kind === 'VP8 ') return { type: 'image/webp', w: u16le(26) & 0x3fff, h: u16le(28) & 0x3fff };
    return null;
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      const len = u16be(i + 2);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { type: 'image/jpeg', w: u16be(i + 7), h: u16be(i + 5) };
      i += 2 + len;
    }
  }
  return null;
}

/** 이미지 주소에서 max바이트까지 읽음. whole이면 끝까지 읽고, max를 넘으면 null */
async function readBytes(url, max, ms, whole) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { redirect: 'follow', signal: ac.signal, headers: { Accept: 'image/*' } });
    if (!r.ok || !r.body) return null;
    const reader = r.body.getReader();
    const parts = [];
    let n = 0;
    for (;;) {
      if (n >= max) {
        reader.cancel().catch(() => {});
        if (whole) return null;
        break;
      }
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      n += value.length;
    }
    const out = new Uint8Array(n);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 로고의 종류·크기(저장해 둔 것, 로고가 바뀌었으면 새로 읽어 저장) */
export async function logoInfo(env, ctx, url) {
  let info = null;
  try { info = JSON.parse((await getMeta(env, 'logo_info')) || 'null'); } catch (e) { info = null; }
  if (info && info.url === url && (info.w || Date.now() - (info.at || 0) < RETRY_MS)) return info;
  const head = await readBytes(url, READ_MAX, 4000, false);
  const size = head ? imageSize(head) : null;
  info = Object.assign({ url, at: Date.now(), w: 0, h: 0, type: '' }, size || {});
  const save = setMetaStmt(env, 'logo_info', JSON.stringify(info)).run().catch(() => {});
  if (ctx && ctx.waitUntil) ctx.waitUntil(save); else await save;
  return info;
}

/** 로고를 설치 앱 아이콘으로 쓸 수 있으면 아이콘 목록, 아니면 null */
export function logoIcons(info) {
  if (!info || !info.w || info.w !== info.h || info.w < 144 || !/^image\/(png|webp|jpeg|gif)$/.test(info.type)) return null;
  return [{ src: info.url, sizes: `${info.w}x${info.h}`, type: info.type, purpose: 'any' }];
}

/** 화면이 로고로 만든 아이콘 목록(앱 정보 파일 기준 상대 주소) */
export function brandIcons(ic) {
  const src = kind => `brand-icon/${kind}.png?v=${ic.v}`;
  return [
    { src: src('any-192'), sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: src('any-512'), sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: src('maskable-512'), sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ];
}

export async function appManifest(env, ctx) {
  const t = await readTheme(env);
  const name = t.siteTitle || '리치';
  let icons = DEFAULT_ICONS;
  if (t.icons) icons = brandIcons(t.icons);
  else if (t.logoUrl) icons = logoIcons(await logoInfo(env, ctx, t.logoUrl)) || DEFAULT_ICONS;
  const m = {
    name, short_name: name,
    id: './', start_url: './', scope: './',
    display: 'standalone',
    // 앱을 열 때 잠깐 보이는 바탕은 아이콘 배경색과 같게
    background_color: t.icons ? t.icons.bg : '#f7f1f0', theme_color: '#f7f1f0',
    lang: 'ko',
    icons,
    // 다른 앱의 '공유' 목록에 리치(안드로이드에 설치한 앱). 서비스 워커(sw.js)가 받습니다
    share_target: { action: './share', method: 'POST', enctype: 'multipart/form-data', params: { title: 'title', text: 'text', url: 'url', files: [{ name: 'files', accept: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] }] } },
  };
  return new Response(JSON.stringify(m, null, 2) + '\n', {
    headers: { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' },
  });
}

/** GET /brand-icon/<종류>.png — 로고로 만든 아이콘. 주소의 v가 지금 것이면 오래 캐시, 아직 없으면 기본 아이콘으로 보냅니다 */
export async function brandIconGet(req, env, kind) {
  const url = new URL(req.url);
  const [t, b64] = await Promise.all([readTheme(env), getMeta(env, iconMetaKey(kind))]);
  if (!t.icons || !b64 || (kind === BADGE_KIND && t.icons.badge !== true)) return Response.redirect(new URL('/' + ICON_FALLBACK[kind], url).toString(), 302);
  const body = b64dec(b64);
  return new Response(req.method === 'HEAD' ? null : body, {
    headers: {
      'Content-Type': 'image/png',
      'Content-Length': String(body.length),
      'Cache-Control': url.searchParams.get('v') === t.icons.v ? 'public, max-age=31536000, immutable' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
    },
  });
}

/** 아이콘을 그릴 로고 원본(화면은 다른 주소의 그림을 그림판에서 읽을 수 없어서 서버가 받아 줌). 지금 사이트 로고만 */
export async function apiLogoImage(c, token) {
  await c.auth(token);
  await takeRate(c.env, 'logo_image', 20, 3600);
  const t = await readTheme(c.env);
  if (!t.logoUrl) throw new Error('사이트 로고가 없습니다.');
  const b = await readBytes(t.logoUrl, LOGO_MAX, 10000, true);
  const info = b ? imageSize(b) : null;
  if (!info) throw new Error('로고 이미지를 받지 못했습니다. 로고 주소를 확인하거나 사이트 관리에서 로고를 다시 올려 주세요.');
  return 'data:' + info.type + ';base64,' + b64enc(b);
}

/**
 * 로고로 만든 아이콘 저장. p: { logo: 로고 주소, bg: '#rrggbb', icons: { 'any-192': 'data:image/png;base64,…', … }, badge: 알림 배지(96px PNG) 또는 null }
 * 그사이 로고가 바뀌었으면 사이트 꾸미기에는 붙이지 않습니다(새 로고로 다시 만들어 보냄)
 */
export async function apiSetBrandIcons(c, token, p) {
  await c.auth(token);
  await takeRate(c.env, 'brand_icons', 20, 3600);
  p = p && typeof p === 'object' ? p : {};
  const theme = await readTheme(c.env);
  if (!theme.logoUrl || String(p.logo || '') !== theme.logoUrl) throw new Error('그사이 로고가 바뀌어 아이콘을 저장하지 않았습니다.');
  const bg = String(p.bg || '').toLowerCase();
  if (!/^#[0-9a-f]{6}$/.test(bg)) throw new Error('아이콘 배경색이 올바르지 않습니다.');
  const src = p.icons && typeof p.icons === 'object' ? p.icons : {};
  const bytes = {};
  for (const [kind, size] of Object.entries(ICON_KINDS)) {
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(src[kind] || ''));
    const b = m && m[1].length <= ICON_MAX * 4 / 3 + 4 ? b64dec(m[1]) : null;
    const info = b && b.length <= ICON_MAX ? imageSize(b) : null;
    if (!info || info.type !== 'image/png' || info.w !== size || info.h !== size) throw new Error('아이콘 이미지가 올바르지 않습니다.');
    bytes[kind] = b;
  }
  // 알림 배지: 화면이 로고 윤곽을 뽑았을 때만(없으면 기본 배지)
  let badge = null;
  if (p.badge != null && p.badge !== '') {
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(p.badge));
    const b = m && m[1].length <= 200 * 1024 ? b64dec(m[1]) : null;
    const info = b ? imageSize(b) : null;
    if (!info || info.type !== 'image/png' || info.w !== 96 || info.h !== 96) throw new Error('알림 배지 이미지가 올바르지 않습니다.');
    badge = b;
  }
  // 판 번호는 앱 아이콘만으로(배지만 더해도 설치한 앱의 아이콘 주소가 바뀌지 않게: 크롬은 아이콘 주소가 바뀌면 업데이트를 묻습니다)
  const v = hex(await sha256(concat(...Object.values(bytes), utf8(bg)))).slice(0, 12);
  // badge: true(만듦) · false(로고로 윤곽을 뽑지 못함). 배지를 모르는 예전 화면이 보낸 것이면 비워 두어 새 화면이 한 번 만들게 함
  const icons = { for: theme.logoUrl, v, bg };
  if (p.badge !== undefined) icons.badge = !!badge;
  const res = await batch(c.env, [
    ...Object.keys(bytes).map(k => setMetaStmt(c.env, iconMetaKey(k), b64enc(bytes[k]))),
    badge ? setMetaStmt(c.env, iconMetaKey(BADGE_KIND), b64enc(badge)) : delMetaStmt(c.env, iconMetaKey(BADGE_KIND)),
    // 다른 값은 건드리지 않고 아이콘만, 로고가 그대로일 때만
    q(c.env, "UPDATE meta SET v = json_set(v, '$.icons', json(?)) WHERE k = 'theme' AND json_extract(v, '$.logoUrl') = ?", JSON.stringify(icons), theme.logoUrl),
    q(c.env, "UPDATE counters SET n = n + 1 WHERE k = 'theme_v' RETURNING n"),
    q(c.env, BUMP_REV),
  ]);
  const n = res.length;
  c.changed(Number(res[n - 1][0].n));
  return { theme: await readTheme(c.env), themeV: Number(res[n - 2][0].n) };
}
