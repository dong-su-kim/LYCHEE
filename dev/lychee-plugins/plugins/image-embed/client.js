// 이미지 주소 보기(화면만): 글 속 https 이미지 주소를 글 아래에 이미지로 보여 줍니다(4장까지).
// 서버는 쓰지 않습니다. 이미지는 원래 사이트에서 바로 불러오며, 어느 사이트에서 보는지(리퍼러)는 알리지 않습니다.
// 리치의 이미지 첨부와 같은 모양으로 그려서, 누르면 같은 ‘크게 보기’가 열리고 CW 글에서는 함께 접힙니다.
const URL_RE = /https:\/\/[^\s<>"'*]+/g;
const EXT_RE = /\.(?:jpe?g|png|gif|webp|avif)$/i;
const MAX = 4;

function isImage(u) {
  let x;
  try { x = new URL(u); } catch (e) { return false; }
  if (x.protocol !== 'https:') return false;
  if (EXT_RE.test(x.pathname)) return true;
  // 주소 끝에 확장자가 없어도 ?format=jpg 처럼 형식을 적은 이미지 주소(트위터 등)
  const f = x.searchParams.get('format');
  return !!(f && /^(?:jpe?g|png|gif|webp)$/i.test(f));
}

function imageUrls(text) {
  const out = [];
  for (const m of String(text || '').matchAll(URL_RE)) {
    const u = m[0].replace(/[.,!?;:)\]}'"」』>]+$/, '');
    if (isImage(u) && out.indexOf(u) < 0) out.push(u);
    if (out.length >= MAX) break;
  }
  return out;
}

lychee.plugin('image-embed', api => ({
  postExtra(post) {
    const list = imageUrls(post.content);
    if (!list.length) return '';
    const n = list.length;
    return `<div class="post-media ie-media n${n}">` + list.map((u, i) =>
      `<button type="button" class="pm-item" data-act="media" data-i="${i}" aria-label="${n > 1 ? `이미지 ${i + 1}/${n}` : '이미지'} 크게 보기">` +
      `<img src="${api.esc(u)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"></button>`).join('') + '</div>';
  },
}));
