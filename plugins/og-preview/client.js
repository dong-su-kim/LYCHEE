// 공개 링크 미리보기 플러그인(화면)
// - 공유 창의 '공개 링크' 칸: 이 링크의 미리보기 방식(기본값·이미지형·발췌형)과 미리 보기
// - 발췌형 카드는 글쓴이의 브라우저가 그려서 올립니다(공개 링크를 켤 때, 글을 고친 뒤 공유 창을 열 때)
// - 설정 → 플러그인: 사이트 기본 방식과 카드 색
lychee.plugin('og-preview', api => {
  const W = 1200, H = 630, PAD = 88;
  const MODE_NAME = { image: '이미지형', excerpt: '발췌형' };
  const esc = api.esc;
  const busy = new Set(); // 카드를 그리는 중인 글

  /** 이 글의 미리보기에 카드가 필요한지(이미지형이어도 사진이 없거나 열람 주의 글이면 카드) */
  const needsCard = (post, mode) => {
    const t = api.postText(post);
    return mode === 'excerpt' || !(post.media && post.media.length) || !!t.cw;
  };

  // ── 카드 그리기 ──
  async function fontsOf() {
    const css = getComputedStyle(document.documentElement);
    const body = css.getPropertyValue('--font-body').trim() || 'serif';
    const ui = css.getPropertyValue('--font-ui').trim() || 'sans-serif';
    try {
      await Promise.race([
        Promise.all([document.fonts.load(`400 44px ${body}`, '가'), document.fonts.load(`700 40px ${ui}`, '가')]),
        new Promise(res => setTimeout(res, 2500)),
      ]);
    } catch (e) { /* 기본 글꼴로 */ }
    return { body, ui };
  }
  /** 글자를 폭에 맞춰 줄로 나눔. 띄어쓰기에서 먼저 나누고, 한 단어가 너무 길면 글자 단위로 */
  function lines(g, text, width, max) {
    const out = [];
    const paras = String(text).replace(/\r/g, '').split(/\n+/).map(s => s.replace(/[ \t]+/g, ' ').trim()).filter(Boolean);
    let cut = false;
    for (const para of paras) {
      let cur = '';
      for (const word of para.split(' ')) {
        const tryLine = cur ? cur + ' ' + word : word;
        if (g.measureText(tryLine).width <= width) { cur = tryLine; continue; }
        if (cur) { out.push(cur); cur = ''; }
        if (g.measureText(word).width <= width) { cur = word; continue; }
        for (const ch of Array.from(word)) {
          if (g.measureText(cur + ch).width > width && cur) { out.push(cur); cur = ch; } else cur += ch;
        }
      }
      if (cur) out.push(cur);
      if (out.length > max) { cut = true; break; }
    }
    if (out.length > max) { out.length = max; cut = true; }
    if (cut && out.length) {
      let last = out[out.length - 1];
      while (last && g.measureText(last + '…').width > width) last = Array.from(last).slice(0, -1).join('');
      out[out.length - 1] = last.replace(/\s+$/, '') + '…';
    }
    return out;
  }
  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }
  /** 카드 그림판. post: 화면의 글, cfg: { bg, ink } */
  async function drawCard(post, cfg) {
    const who = api.persona(post.userId, post.au);
    const t = api.postText(post);
    const f = await fontsOf();
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    g.fillStyle = cfg.bg;
    g.fillRect(0, 0, W, H);
    g.fillStyle = who.color || cfg.ink;
    g.fillRect(0, 0, 16, H);

    // 글쓴이: 프로필 사진(없거나 못 불러오면 이름 첫 글자)과 이름
    const AV = 104, ax = PAD, ay = 76;
    const img = who.avatarUrl ? await api.loadImage(who.avatarUrl) : null;
    g.save();
    g.beginPath();
    g.arc(ax + AV / 2, ay + AV / 2, AV / 2, 0, Math.PI * 2);
    g.closePath();
    g.clip();
    if (img) {
      const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      const k = Math.max(AV / iw, AV / ih);
      g.drawImage(img, ax + (AV - iw * k) / 2, ay + (AV - ih * k) / 2, iw * k, ih * k);
    } else {
      g.fillStyle = who.color || cfg.ink;
      g.fillRect(ax, ay, AV, AV);
      g.fillStyle = '#fff';
      g.font = `700 46px ${f.ui}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(Array.from(who.displayName || '?')[0], ax + AV / 2, ay + AV / 2 + 2);
    }
    g.restore();
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    g.fillStyle = cfg.ink;
    const nx = ax + AV + 28, nw = W - nx - PAD;
    g.font = `700 40px ${f.ui}`;
    g.fillText(lines(g, who.displayName || '', nw, 1)[0] || '', nx, ay + 50);
    g.globalAlpha = 0.6;
    g.font = `400 28px ${f.ui}`;
    g.fillText('@' + (who.handle || ''), nx, ay + 92);
    g.globalAlpha = 1;

    // 본문 앞부분(열람 주의 글은 경고 문구만)
    const TW = W - PAD * 2;
    let y = 290;
    if (t.cw) {
      g.font = `600 26px ${f.ui}`;
      const label = '열람 주의';
      const lw = g.measureText(label).width + 36;
      g.strokeStyle = cfg.ink;
      g.lineWidth = 2;
      roundRect(g, PAD, y - 34, lw, 46, 23);
      g.stroke();
      g.fillText(label, PAD + 18, y - 2);
      y += 76;
      g.font = `400 44px ${f.body}`;
      lines(g, t.cw, TW, 3).forEach((l, i) => g.fillText(l, PAD, y + i * 68));
    } else if (t.text.trim()) {
      // 짧은 글은 크게: 네 줄 안에 다 들어가는 가장 큰 크기(못 들어가면 44px로 자르고 …)
      let size = 44, ls = null;
      for (const s of [56, 52, 48, 44]) {
        g.font = `400 ${s}px ${f.body}`;
        ls = lines(g, t.text, TW, 4);
        size = s;
        if (!/…$/.test(ls[ls.length - 1] || '')) break;
      }
      g.font = `400 ${size}px ${f.body}`;
      ls.forEach((l, i) => g.fillText(l, PAD, y + i * Math.round(size * 1.58)));
    } else {
      g.globalAlpha = 0.6;
      g.font = `400 40px ${f.ui}`;
      g.fillText(`사진 ${(post.media || []).length}장`, PAD, y);
      g.globalAlpha = 1;
    }
    return cv;
  }
  /** 올릴 파일: PNG(글자가 또렷함), 너무 크면 JPEG로 */
  async function cardData(cv) {
    const png = cv.toDataURL('image/png');
    if (png.length < 600 * 1024) return png;
    return cv.toDataURL('image/jpeg', 0.9);
  }

  // ── 공유 창 ──
  function thumbHTML(post, st, mode) {
    const t = api.postText(post);
    if (!needsCard(post, mode)) {
      return `<img class="ogp-thumb" alt="" src="${esc(api.mediaUrl(post.media[0]))}">`;
    }
    if (st.card && st.fresh) return `<img class="ogp-thumb" alt="" src="${esc(st.card)}">`;
    return `<div class="ogp-thumb ogp-empty">${t.cw ? '열람 주의' : '카드'}</div>`;
  }
  function hint(post, st, mode, mine, err) {
    if (err) return `카드를 만들지 못했습니다. ${esc(err)}`;
    const t = api.postText(post);
    if (!needsCard(post, mode)) return '글의 첫 사진이 미리보기로 표시됩니다.';
    const why = mode === 'image' ? (t.cw ? '열람 주의 글이라 사진 대신 ' : '사진이 없는 글이라 ') : '';
    if (busy.has(post.id)) return '미리보기 카드를 만드는 중입니다…';
    if (st.card && st.fresh) return why + (t.cw ? '경고 문구와 글쓴이를 담은 카드가 표시됩니다.' : '본문 앞부분과 글쓴이를 담은 카드가 표시됩니다.');
    return mine ? '카드를 아직 만들지 않았습니다.' : '글쓴이가 이 공유 창을 열면 카드가 만들어집니다. 그 전에는 글쓴이 프로필 사진이 작게 표시됩니다.';
  }
  function paint(box, post, st, mine, err) {
    const mode = st.mode || st.cfg.mode;
    box.innerHTML = `<div class="ogp">
      <p class="ogp-head">SNS 미리보기</p>
      <div class="ogp-row">
        ${thumbHTML(post, st, mode)}
        <div class="ogp-side">
          ${mine ? `<label class="ogp-mode"><span>방식</span><select data-ogp-mode aria-label="미리보기 방식">
              <option value=""${st.mode ? '' : ' selected'}>기본값(${MODE_NAME[st.cfg.mode]})</option>
              <option value="image"${st.mode === 'image' ? ' selected' : ''}>이미지형</option>
              <option value="excerpt"${st.mode === 'excerpt' ? ' selected' : ''}>발췌형</option>
            </select></label>` : `<p class="ogp-mode">방식: ${MODE_NAME[mode]}</p>`}
          <p class="hint-line" data-ogp-hint>${hint(post, st, mode, mine, err)}</p>
          ${mine && needsCard(post, mode) && !busy.has(post.id) && (err || st.card) ? '<button type="button" class="link-btn" data-ogp-redo>카드 다시 만들기</button>' : ''}
        </div>
      </div>
    </div>`;
    const sel = box.querySelector('[data-ogp-mode]');
    if (sel) sel.addEventListener('change', async () => {
      sel.disabled = true;
      try { await show(box, post, mine, await api.call('setMode', post.id, sel.value)); } catch (e) { api.toast(api.errMsg(e)); sel.disabled = false; }
    });
    const redo = box.querySelector('[data-ogp-redo]');
    if (redo) redo.addEventListener('click', () => make(box, post, mine, st));
  }
  async function make(box, post, mine, st) {
    if (busy.has(post.id)) return;
    busy.add(post.id);
    paint(box, post, st, mine);
    let err = '';
    try {
      const cv = await drawCard(post, st.cfg);
      st = await api.call('saveCard', post.id, await cardData(cv));
    } catch (e) { err = api.errMsg(e); }
    busy.delete(post.id);
    if (box.isConnected) paint(box, post, st, mine, err);
  }
  /** 상태를 받아 그리고, 글쓴이면 필요한 카드를 만듭니다 */
  async function show(box, post, mine, st) {
    const mode = st.mode || st.cfg.mode;
    paint(box, post, st, mine);
    if (mine && needsCard(post, mode) && !(st.card && st.fresh)) await make(box, post, mine, st);
  }

  return {
    share: {
      /** ctx: { post, mine, change: 'on' | 'off' | '' } */
      async render(box, ctx) {
        const post = ctx.post;
        if (!post.pub) {
          box.innerHTML = '';
          if (ctx.change === 'off' && ctx.mine) api.call('dropCard', post.id).catch(() => { /* 다음에 켤 때 새로 만듦 */ });
          return;
        }
        box.innerHTML = '<p class="hint-line">SNS 미리보기를 불러오는 중…</p>';
        try { await show(box, post, ctx.mine, await api.call('get', post.id)); } catch (e) { box.innerHTML = `<p class="hint-line">${esc(api.errMsg(e))}</p>`; }
      },
    },
    settings: {
      async render(box) {
        box.innerHTML = '<p class="hint-line">불러오는 중…</p>';
        let cfg;
        try { cfg = await api.call('getCfg'); } catch (e) { box.innerHTML = `<p class="hint-line">${esc(api.errMsg(e))}</p>`; return; }
        box.innerHTML = `<form class="ogp-set" novalidate>
          <p class="ogp-head">기본 방식</p>
          <div class="ogp-modes">
            <label class="check"><input type="radio" name="mode" value="image"${cfg.mode === 'image' ? ' checked' : ''}><span>이미지형 <small>글의 첫 사진(사진이 없으면 발췌형)</small></span></label>
            <label class="check"><input type="radio" name="mode" value="excerpt"${cfg.mode === 'excerpt' ? ' checked' : ''}><span>발췌형 <small>본문 앞부분과 글쓴이를 담은 카드</small></span></label>
          </div>
          <p class="ogp-head">카드 색</p>
          <div class="ogp-colors">
            <label><input type="color" name="bg" value="${esc(cfg.bg)}"><span>배경</span></label>
            <label><input type="color" name="ink" value="${esc(cfg.ink)}"><span>글자</span></label>
            <div class="ogp-swatch" style="background:${esc(cfg.bg)};color:${esc(cfg.ink)}">가나다 Aa</div>
          </div>
          <p class="hint-line">글쓴이가 공유 창에서 링크마다 바꿀 수 있습니다. 카드 색은 새로 만드는 카드부터 적용됩니다.</p>
          <button class="btn" type="submit">저장</button>
        </form>`;
        const form = box.querySelector('form');
        const sw = box.querySelector('.ogp-swatch');
        form.addEventListener('input', () => { sw.style.background = form.elements.bg.value; sw.style.color = form.elements.ink.value; });
        form.addEventListener('submit', async e => {
          e.preventDefault();
          const b = form.querySelector('[type=submit]');
          b.disabled = true;
          try {
            await api.call('saveCfg', { mode: form.elements.mode.value, bg: form.elements.bg.value, ink: form.elements.ink.value });
            api.toast('공개 링크 미리보기 설정을 저장했습니다.');
          } catch (x) { api.toast(api.errMsg(x)); } finally { b.disabled = false; }
        });
      },
    },
  };
});
