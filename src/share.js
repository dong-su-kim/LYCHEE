// 공개 링크 주소 /p/<번호-열쇠>
// SNS·메신저가 링크 미리보기를 만들 때 이 주소를 읽습니다. 미리보기 정보(제목·설명·이미지)는
// 켜진 코드 플러그인의 sharePreview가 정하고, 없으면 사이트 이름과 로고만 보여 줍니다.
// 사람이 열면 바로 사이트의 #/p/<번호-열쇠>(예전 공개 링크와 같은 화면)로 넘어갑니다.
import { makeCtx } from './context.js';
import { loadPublic } from './posts.js';
import { sharePreview } from './plugins.js';
import { parseTheme } from './theme.js';
import { normSite } from './util.js';
import { b64enc } from './crypto.js';

export const SHARE_PATH_RE = /^\/p\/(\d{1,9}-[A-Za-z0-9_-]{16,40})\/?$/;

// 화면으로 넘기는 짧은 코드. 내용이 늘 같아서 CSP에 해시로 허용합니다
const GO = "location.replace(document.querySelector('meta[name=lychee-go]').content)";
let goHash = '';
async function goSha() {
  if (!goHash) goHash = b64enc(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(GO))));
  return goHash;
}

const attr = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const line = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const imgOk = u => /^https:\/\/[^\s"'<>]{1,1000}$/.test(u) || /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/[^\s"'<>]{0,1000}$/.test(u);

/** 내용 경고와 본문(굵게·기울임 기호를 뺀 글자). 예전에 가져온 글은 첫 줄의 '[CW] …'를 경고로 봅니다 */
export function postText(p) {
  let cw = String(p.cw || ''), body = String(p.content || '');
  if (!cw && p.imported) {
    const m = body.match(/^\[CW\] ([^\n]*)\n+([\s\S]*)$/);
    if (m) { cw = m[1]; body = m[2]; }
  }
  body = body.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '$1').replace(/(^|[^A-Za-z0-9_/@.=?&#:%~-])__(?=\S)([\s\S]*?\S)__(?![A-Za-z0-9_])/g, '$1$2');
  return { cw, text: body };
}

/** 플러그인에게 넘기는 글 정보: 사진 주소는 바로 열 수 있는 전체 주소로 */
function infoOf(r, origin, url, siteUrl, siteTitle) {
  const { p, author, auName } = r;
  const t = postText(p);
  const media = (p.media || []).map(m => {
    const u = String(m.u || '');
    const full = u.startsWith('r2:') ? origin + '/media/' + u.slice(3) : u;
    return { url: full, width: m.w || 0, height: m.h || 0, alt: m.a || '' };
  }).filter(m => imgOk(m.url));
  return {
    url, siteUrl, siteTitle,
    post: { id: p.id, userId: p.userId, au: p.au || 0, cw: t.cw, text: t.text, createdAt: p.createdAt, editedAt: p.editedAt || 0, media },
    author: { displayName: author.displayName, handle: author.handle, avatarUrl: imgOk(String(author.avatarUrl || '')) ? author.avatarUrl : '', color: author.color },
    auName,
  };
}

export async function sharePage(req, env, ctx, ref) {
  const u = new URL(req.url);
  const url = u.origin + '/p/' + ref;
  const c = makeCtx(req, env, ctx);
  let r = null;
  try { r = await loadPublic(c, ref); } catch (e) { console.error('share page', e && e.stack ? e.stack : e); }
  let M = r ? r.M : {};
  if (!r) {
    try {
      const rows = (await env.DB.prepare("SELECT k, v FROM meta WHERE k IN ('theme', 'site_url')").all()).results || [];
      M = Object.fromEntries(rows.map(x => [x.k, x.v]));
    } catch (e) { M = {}; }
  }
  const theme = parseTheme(M.theme);
  const siteTitle = line(theme.siteTitle, 60) || line(env.SITE_TITLE, 60) || '리치';
  const siteUrl = normSite(env.SITE_URL) || normSite(M.site_url) || u.origin + '/';
  const target = siteUrl + '#/p/' + ref;

  let meta = null;
  if (r) {
    try { meta = await sharePreview(c, infoOf(r, u.origin, url, siteUrl, siteTitle)); } catch (e) { console.error('share preview', e && e.stack ? e.stack : e); }
  }
  const logo = imgOk(String(theme.logoUrl || '')) ? theme.logoUrl : siteUrl + 'icons/icon-512.png';
  const title = (meta && meta.title) || (r ? siteTitle + ' 공개 글' : siteTitle);
  const desc = (meta && meta.description) || (r ? '로그인 없이 볼 수 있는 공개 글입니다.' : '존재하지 않는 글이거나 공개가 꺼진 글입니다.');
  const img = meta && meta.image ? meta.image : { url: logo, width: 0, height: 0, alt: siteTitle };
  const large = !!(meta && meta.image && meta.large);

  const tags = [
    `<title>${attr(title)}</title>`,
    `<meta name="description" content="${attr(desc)}">`,
    '<meta name="robots" content="noindex">',
    `<meta property="og:type" content="article">`,
    `<meta property="og:site_name" content="${attr(siteTitle)}">`,
    `<meta property="og:title" content="${attr(title)}">`,
    `<meta property="og:description" content="${attr(desc)}">`,
    `<meta property="og:url" content="${attr(url)}">`,
    '<meta property="og:locale" content="ko_KR">',
    `<meta property="og:image" content="${attr(img.url)}">`,
    img.width && img.height ? `<meta property="og:image:width" content="${img.width}">\n<meta property="og:image:height" content="${img.height}">` : '',
    img.alt ? `<meta property="og:image:alt" content="${attr(img.alt)}">` : '',
    `<meta name="twitter:card" content="${large ? 'summary_large_image' : 'summary'}">`,
    `<meta name="twitter:title" content="${attr(title)}">`,
    `<meta name="twitter:description" content="${attr(desc)}">`,
    `<meta name="twitter:image" content="${attr(img.url)}">`,
    img.alt ? `<meta name="twitter:image:alt" content="${attr(img.alt)}">` : '',
    `<link rel="canonical" href="${attr(url)}">`,
    `<meta name="lychee-go" content="${attr(target)}">`,
  ].filter(Boolean).join('\n');
  const html = `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${tags}
<style>body{font:16px/1.6 system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;color:#3a2e2c;background:#f7f1f0}a{color:inherit}</style>
</head>
<body>
<p><a href="${attr(target)}">${attr(title)} 열기</a></p>
<script>${GO}</script>
</body>
</html>
`;
  const headers = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': `default-src 'none'; script-src 'sha256-${await goSha()}'; style-src 'unsafe-inline'; img-src https: data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  };
  return new Response(req.method === 'HEAD' ? null : html, { status: r ? 200 : 404, headers });
}
