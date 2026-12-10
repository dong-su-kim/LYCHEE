// 설치한 앱(홈 화면 앱)의 이름·아이콘: 꾸미기의 사이트 이름·로고로 앱 정보 파일(manifest)을 만듭니다.
// 로그인 화면에도 보이는 정보(사이트 이름·로고)만 씁니다.
// 안드로이드는 정사각형 144px 이상 아이콘만 쓰므로, 로고가 그 조건일 때만 아이콘을 로고로 바꾸고 아니면 기본 아이콘을 둡니다.
import { readTheme } from './theme.js';
import { getMeta, setMetaStmt } from './db.js';

const DEFAULT_ICONS = [
  { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
  { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
  { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
];
const RETRY_MS = 24 * 3600 * 1000; // 크기를 못 읽은 로고는 하루 뒤 다시 확인
const READ_MAX = 256 * 1024;       // 크기는 파일 앞부분에 있으므로 앞쪽만 읽음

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

async function readHead(url) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 4000);
  try {
    const r = await fetch(url, { redirect: 'follow', signal: ac.signal, headers: { Accept: 'image/*' } });
    if (!r.ok || !r.body) return null;
    const reader = r.body.getReader();
    const parts = [];
    let n = 0;
    while (n < READ_MAX) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      n += value.length;
    }
    reader.cancel().catch(() => {});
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
  const head = await readHead(url);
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

export async function appManifest(env, ctx) {
  const t = await readTheme(env);
  const name = t.siteTitle || '리치';
  let icons = DEFAULT_ICONS;
  if (t.logoUrl) icons = logoIcons(await logoInfo(env, ctx, t.logoUrl)) || DEFAULT_ICONS;
  const m = {
    name, short_name: name,
    id: './', start_url: './', scope: './',
    display: 'standalone',
    background_color: '#f7f1f0', theme_color: '#f7f1f0',
    lang: 'ko',
    icons,
  };
  return new Response(JSON.stringify(m, null, 2) + '\n', {
    headers: { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' },
  });
}
