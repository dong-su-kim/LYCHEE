// 링크 미리보기(서버)
// 글의 첫 https 링크를 받아 그 페이지의 미리보기 태그(og:title·og:description·og:image)를 읽고, 하루 동안 기억합니다(u:<주소 해시>).
const URL_RE = /https:\/\/[^\s<>"'*-]+/;
const DAY = 864e5;

export function firstLink(text) {
  const m = URL_RE.exec(String(text || ''));
  return m ? m[0].replace(/[.,!?;:)\]}'"」』>]+$/, '') : '';
}
async function keyOf(url) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url));
  return 'u:' + Array.from(new Uint8Array(d)).slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('');
}
const unescape = s => String(s || '').replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|#39|nbsp);/gi, (all, e) => {
  const k = e.toLowerCase();
  if (k[0] === '#') { const n = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
  return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[k] || all;
}).replace(/\s+/g, ' ').trim();
function metaOf(html, names) {
  for (const name of names) {
    const re1 = new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']*)["']`, 'i');
    const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${name}["']`, 'i');
    const m = re1.exec(html) || re2.exec(html);
    if (m && m[1].trim()) return unescape(m[1]);
  }
  return '';
}
function cardOf(url, finalUrl, html) {
  const head = html.slice(0, 200000);
  const t = metaOf(head, ['og:title', 'twitter:title']) || unescape((/<title[^>]*>([^<]{1,300})<\/title>/i.exec(head) || [])[1]);
  const d = metaOf(head, ['og:description', 'twitter:description', 'description']);
  let img = metaOf(head, ['og:image', 'og:image:url', 'twitter:image']);
  try { img = img ? new URL(img, finalUrl).href : ''; } catch (e) { img = ''; }
  if (!/^https:\/\//.test(img)) img = '';
  let site = metaOf(head, ['og:site_name']);
  if (!site) { try { site = new URL(finalUrl).hostname.replace(/^www\./, ''); } catch (e) { site = ''; } }
  return { url, title: t.slice(0, 120), desc: d.slice(0, 200), img: img.slice(0, 500), site: site.slice(0, 60) };
}

export default {
  api: {
    async preview(ctx, url) {
      url = String(url || '');
      if (url.length > 500 || url !== firstLink(url)) throw new Error('미리 볼 수 없는 주소입니다.');
      const k = await keyOf(url);
      const hit = await ctx.kv.get(k);
      if (hit && ctx.now() - hit.at < (hit.ttl || DAY)) return hit.card;
      const r = await ctx.fetch(url, { max: 400 * 1024 });
      let card = r.ok && /html/i.test(r.type) ? cardOf(url, r.url, r.text) : null;
      if (!card || !card.title) card = { url, empty: true };
      // 연결이 안 됐을 때는 잠깐(1시간)만 기억해서, 사이트가 돌아오면 다시 시도합니다
      await ctx.kv.put(k, { at: ctx.now(), card, ttl: r.ok ? DAY : 36e5 });
      return card;
    },
  },
  /** 이미 받아 둔 미리보기는 글과 함께 보내서 화면이 따로 부르지 않게 합니다 */
  async decoratePosts(ctx, posts) {
    const list = posts.map(p => [p, firstLink(p.content)]).filter(x => x[1]);
    if (!list.length) return;
    const keys = await Promise.all(list.map(([, u]) => keyOf(u)));
    const got = await ctx.kv.getMany(keys);
    list.forEach(([p], i) => {
      const v = got[keys[i]];
      if (v && v.card && ctx.now() - v.at < 7 * DAY) ctx.setExt(p, v.card);
    });
  },
};
