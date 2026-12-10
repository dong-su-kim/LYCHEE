// 디데이 플러그인(화면)
// [더보기]·왼쪽 메뉴의 '디데이', 또는 구분 화면의 구분 칸에서 엽니다. 구분마다 카드가 따로 있습니다.
const DAY = 86400000;
const VIEWS = [['card', '카드'], ['icon', '아이콘'], ['list', '목록']];

function today0() { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), t.getDate()); }
/** 없는 날(2월 29일 등)은 그달 마지막 날로 */
function mkDate(y, m, d) { return new Date(y, m - 1, Math.min(d, new Date(y, m, 0).getDate())); }
function ymd(s) { const [y, m, d] = String(s).split('-').map(Number); return { y, m, d }; }
const pad = n => String(n).padStart(2, '0');
const dotDate = dt => `${dt.getFullYear()}.${pad(dt.getMonth() + 1)}.${pad(dt.getDate())}`;

/** 오늘 기준 표시: { big: 'D-3' | 'D-DAY' | 'D+120', sub: '3주년' | '120일째' | '' } */
function ddayOf(it, now) {
  now = now || today0();
  const { y, m, d } = ymd(it.date);
  if (it.repeat) {
    let t = mkDate(now.getFullYear(), m, d);
    if (t < now) t = mkDate(now.getFullYear() + 1, m, d);
    const left = Math.round((t - now) / DAY);
    const nth = t.getFullYear() - y;
    return { big: left === 0 ? 'D-DAY' : 'D-' + left, sub: nth > 0 ? `${nth}주년` : '' };
  }
  const diff = Math.round((mkDate(y, m, d) - now) / DAY);
  if (diff > 0) return { big: 'D-' + diff, sub: '' };
  const past = -diff + (it.fromOne ? 1 : 0);
  if (past === 0) return { big: 'D-DAY', sub: '' };
  return { big: 'D+' + past, sub: it.fromOne ? `${past}일째` : '' };
}
function dateLabel(it) {
  const { y, m, d } = ymd(it.date);
  return it.repeat ? `매년 ${m}월 ${d}일 · ${y}년부터` : `${y}.${pad(m)}.${pad(d)}`;
}

lychee.plugin('dday', api => {
  const esc = api.esc;
  const st = { au: 0, items: [], view: api.local.get('view') || 'card' };

  const styleVars = it => {
    const s = it.style || {};
    return `--dd-bg:${esc(s.bg || '#f2e9e4')};--dd-ink:${esc(s.ink || '#3a2e2c')};--dd-dim:${(Number(s.dim) || 0) / 100};` +
      (s.image ? `--dd-img:url('${esc(s.image)}');` : '');
  };
  const cardHTML = (it, tag) => {
    const v = ddayOf(it);
    return `<${tag || 'article'} class="dd-card${it.style && it.style.image ? ' has-img' : ''}" style="${styleVars(it)}" data-dd="${esc(it.id || '')}"${tag === 'div' ? '' : ' tabindex="0" role="button"'} aria-label="${esc(it.title)} ${esc(v.big)}">
      <div class="dd-card-body">
        <p class="dd-title">${esc(it.title)}</p>
        <p class="dd-big">${esc(v.big)}</p>
        <p class="dd-date">${esc(dateLabel(it))}${v.sub ? ` · ${esc(v.sub)}` : ''}</p>
        ${it.note ? `<p class="dd-note">${esc(it.note)}</p>` : ''}
      </div></${tag || 'article'}>`;
  };
  const circle = (it, cls) => `<span class="dd-circle${cls ? ' ' + cls : ''}${it.style && it.style.image ? ' has-img' : ''}" style="${styleVars(it)}" aria-hidden="true">${it.style && it.style.image ? '' : esc(Array.from(it.title)[0] || '')}</span>`;
  const itemHTML = it => {
    const v = ddayOf(it);
    if (st.view === 'icon') {
      return `<button type="button" class="dd-icon" data-dd="${esc(it.id)}">${circle(it)}<b>${esc(v.big)}</b><span>${esc(it.title)}</span></button>`;
    }
    if (st.view === 'list') {
      return `<button type="button" class="dd-row" data-dd="${esc(it.id)}">${circle(it, 'sm')}
        <span class="dd-row-main"><b>${esc(it.title)}</b><small>${esc(dateLabel(it))}${v.sub ? ` · ${esc(v.sub)}` : ''}</small></span>
        <span class="dd-row-big">${esc(v.big)}</span></button>`;
    }
    return cardHTML(it);
  };

  async function load(box, params) {
    const aus = api.aus();
    let au = params.au != null ? params.au : Number(api.local.get('au')) || 0;
    if (au && !aus.some(a => a.id === au)) au = 0;
    st.au = au;
    api.local.set('au', au);
    const r = await api.call('list', au);
    st.items = r.items || [];
    draw(box, aus);
  }
  function draw(box, aus) {
    aus = aus || api.aus();
    box.innerHTML = `<div class="dd-page">
      <div class="dd-head">
        <label class="dd-au">구분 <select>${[{ id: 0, name: api.auName(0) }].concat(aus).map(a =>
          `<option value="${a.id}"${a.id === st.au ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
        <div class="seg seg-sm dd-views" role="group" aria-label="보기 방식">${VIEWS.map(([k, label]) =>
          `<button type="button" data-view="${k}" aria-pressed="${st.view === k}">${label}</button>`).join('')}</div>
        <button type="button" class="btn btn-primary dd-add">디데이 추가</button>
      </div>
      <div class="dd-items dd-v-${esc(st.view)}">${st.items.length ? st.items.map(itemHTML).join('')
        : api.emptyHTML('아직 디데이가 없습니다.', '[디데이 추가]로 기념일이나 사건의 날짜를 등록하세요.')}</div>
    </div>`;
    box.querySelector('.dd-au select').addEventListener('change', e => api.go('list', { au: Number(e.target.value) }, { replace: true }));
    box.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => {
      st.view = b.dataset.view;
      api.local.set('view', st.view);
      draw(box, aus);
    }));
    box.querySelector('.dd-add').addEventListener('click', () => openEdit(box, null));
    box.querySelectorAll('[data-dd]').forEach(el => {
      const open = () => openDetail(box, st.items.find(x => x.id === el.dataset.dd));
      el.addEventListener('click', open);
      el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    });
  }

  function openDetail(box, it) {
    if (!it) return;
    api.openModal(api.modalHead(it.title) + `<div class="dd-detail">${cardHTML(it, 'div')}
      <div class="row dd-detail-btns">
        <button type="button" class="btn" data-x="export">이미지로 저장</button>
        <button type="button" class="btn" data-x="edit">수정</button>
        <button type="button" class="link-btn danger" data-x="del">삭제</button>
      </div></div>`, m => {
      m.addEventListener('click', async e => {
        const b = e.target.closest('[data-x]');
        if (!b) return;
        if (b.dataset.x === 'export') { b.disabled = true; try { await exportPng(it); } finally { b.disabled = false; } }
        if (b.dataset.x === 'edit') openEdit(box, it);
        if (b.dataset.x === 'del') {
          if (!(await api.confirm(`‘${it.title}’ 디데이를 삭제할까요?`, '삭제'))) return;
          try { await api.call('remove', st.au, it.id); api.toast('디데이를 삭제했습니다.'); await load(box, { au: st.au }); } catch (ex) { api.toast(api.errMsg(ex)); }
        }
      });
    });
  }

  function openEdit(box, it) {
    const d = JSON.parse(JSON.stringify(it || { title: '', note: '', date: '', repeat: false, fromOne: false, style: { bg: '#f2e9e4', ink: '#3a2e2c', image: '', dim: 30 } }));
    const t = today0();
    if (!d.date) d.date = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
    api.openModal(api.modalHead(it ? '디데이 수정' : '디데이 추가') + `<form class="stack dd-form" novalidate>
      <div class="dd-preview"></div>
      <label>이름 <input name="title" maxlength="40" value="${esc(d.title)}" placeholder="예: 처음 만난 날"></label>
      <label>날짜 <input name="date" type="date" value="${esc(d.date)}" min="0001-01-01" max="9999-12-31"></label>
      <label class="check"><input type="checkbox" name="repeat"${d.repeat ? ' checked' : ''}><span>매년 반복 <small>생일·기념일처럼 해마다 다음 날짜까지 남은 날을 셉니다</small></span></label>
      <label class="check"><input type="checkbox" name="fromOne"${d.fromOne ? ' checked' : ''}><span>당일을 1일째로 세기 <small>지난 날을 셀 때 그날을 D+1로 셉니다(사귄 지 n일)</small></span></label>
      <label>한 줄 메모 <small>선택</small><input name="note" maxlength="60" value="${esc(d.note || '')}"></label>
      <fieldset class="fs"><legend>카드 꾸미기</legend>
        <div class="row dd-colors">
          <label class="color-field"><input type="color" name="bg" value="${esc(d.style.bg)}"><span>배경색</span></label>
          <label class="color-field"><input type="color" name="ink" value="${esc(d.style.ink)}"><span>글자색</span></label>
        </div>
        <label>배경 이미지 <small>업로드하거나 https:// 주소를 입력합니다</small>
          <input name="image" value="${esc(d.style.image || '')}" placeholder="https://…" spellcheck="false"></label>
        <div class="row"><span class="btn file-btn">이미지 업로드<input type="file" accept="image/*" name="file"></span>
          <button type="button" class="link-btn" data-x="noimg">이미지 삭제</button></div>
        <label class="slider"><span class="slider-head"><span>이미지 어둡게</span><output>${Number(d.style.dim) || 0}%</output></span>
          <input type="range" name="dim" min="0" max="80" step="1" value="${Number(d.style.dim) || 0}"></label>
      </fieldset>
      <p class="form-err" role="alert"></p>
      <div class="row"><button type="submit" class="btn btn-primary">저장</button></div>
    </form>`, m => {
      const f = m.querySelector('form');
      const read = () => {
        const el = f.elements;
        return Object.assign({}, d, {
          title: el.title.value.trim(), date: el.date.value, note: el.note.value.trim(),
          repeat: el.repeat.checked, fromOne: el.fromOne.checked,
          style: { bg: el.bg.value, ink: el.ink.value, image: el.image.value.trim(), dim: Number(el.dim.value) },
        });
      };
      const preview = () => {
        const x = read();
        f.querySelector('output').textContent = x.style.dim + '%';
        f.querySelector('.dd-preview').innerHTML = x.date ? cardHTML(Object.assign({}, x, { title: x.title || '디데이 이름' }), 'div') : '';
      };
      f.addEventListener('input', preview);
      f.addEventListener('change', preview);
      preview();
      f.querySelector('[data-x="noimg"]').addEventListener('click', () => { f.elements.image.value = ''; preview(); });
      f.elements.file.addEventListener('change', async e => {
        const file = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!file) return;
        const holder = f.querySelector('.file-btn');
        holder.firstChild.textContent = '업로드 중…';
        try { f.elements.image.value = await api.uploadImage(file, { kind: 'background', max: 1600 }); preview(); } catch (ex) { api.toast(api.errMsg(ex)); }
        finally { holder.firstChild.textContent = '이미지 업로드'; }
      });
      f.addEventListener('submit', async e => {
        e.preventDefault();
        const err = f.querySelector('.form-err');
        const btn = f.querySelector('[type=submit]');
        err.textContent = '';
        btn.disabled = true;
        try {
          await api.call('save', st.au, read());
          api.closeModal();
          api.toast(it ? '디데이를 수정했습니다.' : '디데이를 추가했습니다.');
          await load(box, { au: st.au });
        } catch (ex) { err.textContent = api.errMsg(ex); } finally { btn.disabled = false; }
      });
    });
  }

  /** 오늘 기준으로 카드를 그림 파일(1080×1080)로 저장 */
  async function exportPng(it) {
    const W = 1080;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = W;
    const g = cv.getContext('2d');
    const s = it.style || {};
    g.fillStyle = s.bg || '#f2e9e4';
    g.fillRect(0, 0, W, W);
    let missed = false;
    if (s.image) {
      const img = await api.loadImage(s.image);
      if (img) {
        const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
        const k = Math.max(W / iw, W / ih);
        g.drawImage(img, (W - iw * k) / 2, (W - ih * k) / 2, iw * k, ih * k);
        g.fillStyle = `rgba(0,0,0,${(Number(s.dim) || 0) / 100})`;
        g.fillRect(0, 0, W, W);
      } else missed = true;
    }
    try { await document.fonts.ready; } catch (e) { /* 기본 글꼴로 */ }
    const css = getComputedStyle(document.documentElement);
    const disp = css.getPropertyValue('--font-display').trim() || 'sans-serif';
    const ui = css.getPropertyValue('--font-ui').trim() || 'sans-serif';
    const v = ddayOf(it);
    g.fillStyle = s.ink || '#3a2e2c';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const wrap = (text, y, size, weight, font, maxLines) => {
      g.font = `${weight} ${size}px ${font}`;
      const words = Array.from(text);
      const lines = [];
      let cur = '';
      words.forEach(ch => { if (g.measureText(cur + ch).width > W - 160 && cur) { lines.push(cur); cur = ch; } else cur += ch; });
      if (cur) lines.push(cur);
      lines.slice(0, maxLines).forEach((l, i) => g.fillText(l, W / 2, y + i * size * 1.25));
      return Math.min(lines.length, maxLines) * size * 1.25;
    };
    wrap(it.title, 330, 64, 600, disp, 2);
    g.font = `700 210px ${disp}`;
    g.fillText(v.big, W / 2, 560);
    g.font = `500 44px ${ui}`;
    g.fillText(dateLabel(it) + (v.sub ? ' · ' + v.sub : ''), W / 2, 730);
    if (it.note) wrap(it.note, 810, 36, 400, ui, 2);
    g.globalAlpha = 0.75;
    g.font = `400 30px ${ui}`;
    g.fillText(`오늘(${dotDate(today0())}) 기준`, W / 2, W - 70);
    g.globalAlpha = 1;
    const blob = await new Promise(res => cv.toBlob(res, 'image/png'));
    if (!blob) { api.toast('이미지를 만들지 못했습니다.'); return; }
    api.download(`디데이 ${it.title} ${dotDate(today0()).replace(/\./g, '')}.png`, blob);
    api.toast(missed ? '배경 이미지를 가져올 수 없어 배경색으로 저장했습니다.' : '이미지 내려받기를 시작했습니다.');
  }

  return {
    menu: [{ page: 'list', label: '디데이', icon: 'calendar' }],
    auLinks: [{ page: 'list', label: '디데이' }],
    pages: {
      list: {
        title: () => '디데이',
        render: (box, params) => load(box, params),
        refresh: (box, params) => load(box, params),
      },
    },
  };
});
