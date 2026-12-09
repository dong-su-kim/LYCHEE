// 링크 미리보기(화면): 서버가 글과 함께 보낸 카드가 있으면 그리고, 없으면 한 번 받아 와서 그 글을 다시 그립니다
const URL_RE = /https:\/\/[^\s<>"'*-]+/;
const firstLink = text => { const m = URL_RE.exec(String(text || '')); return m ? m[0].replace(/[.,!?;:)\]}'"」』>]+$/, '') : ''; };
const seen = new Map(); // 주소 → 'loading' | 'fail' | 카드

lychee.plugin('link-preview', api => {
  const cardHTML = c => `<a class="lp-card" href="${api.esc(c.url)}" target="_blank" rel="noopener noreferrer">
      ${c.img ? `<img class="lp-img" src="${api.esc(c.img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
      <span class="lp-body"><span class="lp-site">${api.esc(c.site || '')}</span><strong class="lp-title">${api.esc(c.title)}</strong>${c.desc ? `<span class="lp-desc">${api.esc(c.desc)}</span>` : ''}</span>
    </a>`;
  return {
    postExtra(post) {
      const url = firstLink(post.content);
      if (!url) return '';
      const mine = post.ext && post.ext['link-preview'];
      const card = mine && mine.url === url ? mine : (typeof seen.get(url) === 'object' ? seen.get(url) : null);
      if (card) return card.empty ? '' : cardHTML(card);
      if (!seen.has(url)) {
        seen.set(url, 'loading');
        setTimeout(async () => {
          try {
            const c = await api.call('preview', url);
            seen.set(url, c);
            api.applyPost({ id: post.id, ext: { 'link-preview': c } });
          } catch (e) { seen.set(url, 'fail'); }
        }, 0);
      }
      return '';
    },
  };
});
