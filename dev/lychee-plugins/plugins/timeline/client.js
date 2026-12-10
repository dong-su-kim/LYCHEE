// 연표 플러그인(화면)
// [더보기]·왼쪽 메뉴의 '연표', 또는 구분 화면의 구분 칸에서 엽니다. 구분마다 연표가 따로 있습니다.
// 연도(숫자)·월로 정렬하고, 연도 앞에는 구분의 기본 수식어(예: 제국력) 또는 사건마다 정한 수식어를 붙입니다.

lychee.plugin('timeline', api => {
  const esc = api.esc;
  const st = { au: 0, era: '', entries: [], filter: 'all', order: api.local.get('order') === 'desc' ? 'desc' : 'asc' };

  const eraOf = e => e.era || st.era;
  const whenLabel = e => `${eraOf(e) ? eraOf(e) + ' ' : ''}${e.year}년${e.month ? ` ${e.month}월` : ''}`;
  const yearLabel = e => `${eraOf(e) ? eraOf(e) + ' ' : ''}${e.year}년`;
  const members = () => api.members();
  /** 관련 멤버가 없거나 모두면 공통 사건 */
  const isCommon = e => !e.members || !e.members.length || members().every(m => e.members.indexOf(m.id) >= 0);
  const sorted = () => {
    const list = st.entries.filter(e => st.filter === 'all' ? true : st.filter === 'common' ? isCommon(e)
      : isCommon(e) || e.members.indexOf(Number(st.filter)) >= 0);
    list.sort((a, b) => (a.year - b.year) || ((a.month || 0) - (b.month || 0)) || ((a.at || 0) - (b.at || 0)));
    return st.order === 'desc' ? list.reverse() : list;
  };
  const whoHTML = e => (isCommon(e)
    ? '<span class="tl-common">공통</span>'
    : e.members.map(id => { const p = api.persona(id, st.au); return `<span class="tl-person">${api.avatarHTML(id, st.au, 'xs')}${esc(p.displayName)}</span>`; }).join(''));
  const entryHTML = e => `<article class="tl-ev" data-ev="${esc(e.id)}">
      <div class="tl-dot" aria-hidden="true"></div>
      <div class="tl-main">
        <p class="tl-when">${esc(whenLabel(e))}</p>
        <h4 class="tl-title">${esc(e.title)}</h4>
        ${e.subtitle ? `<p class="tl-sub">${esc(e.subtitle)}</p>` : ''}
        ${e.content ? `<div class="tl-text">${api.renderText(e.content)}</div>` : ''}
        <div class="tl-foot"><span class="tl-who">${whoHTML(e)}</span>
          <button type="button" class="link-btn" data-edit="${esc(e.id)}">수정</button></div>
      </div>
    </article>`;
  function bodyHTML() {
    const list = sorted();
    if (!list.length) {
      return st.entries.length ? api.emptyHTML('이 조건에 맞는 사건이 없습니다.')
        : api.emptyHTML('아직 사건이 없습니다.', '[사건 추가]로 연도와 함께 사건을 기록하세요.');
    }
    // 같은 연도(수식어 포함)끼리 묶어 머리글을 한 번만
    let html = '', cur = null;
    list.forEach(e => {
      const k = yearLabel(e);
      if (k !== cur) { if (cur !== null) html += '</section>'; html += `<section class="tl-year"><h3 class="tl-year-head">${esc(k)}</h3>`; cur = k; }
      html += entryHTML(e);
    });
    return html + '</section>';
  }

  async function load(box, params) {
    const aus = api.aus();
    let au = params.au != null ? params.au : Number(api.local.get('au')) || 0;
    if (au && !aus.some(a => a.id === au)) au = 0;
    if (au !== st.au) st.filter = 'all';
    st.au = au;
    api.local.set('au', au);
    const r = await api.call('list', au);
    st.era = r.era || '';
    st.entries = r.entries || [];
    draw(box, aus);
  }
  function draw(box, aus) {
    aus = aus || api.aus();
    const chip = (v, label) => `<button type="button" class="au-chip" data-filter="${esc(v)}" aria-pressed="${String(st.filter) === String(v)}">${label}</button>`;
    box.innerHTML = `<div class="tl-page">
      <div class="tl-head">
        <label class="tl-au">구분 <select>${[{ id: 0, name: api.auName(0) }].concat(aus).map(a =>
          `<option value="${a.id}"${a.id === st.au ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
        <span class="tl-era">기본 수식어 <b>${st.era ? esc(st.era) : '없음'}</b> <button type="button" class="link-btn" data-x="era">변경</button></span>
        <div class="seg seg-sm" role="group" aria-label="정렬">
          <button type="button" data-order="asc" aria-pressed="${st.order === 'asc'}">오래된 순</button>
          <button type="button" data-order="desc" aria-pressed="${st.order === 'desc'}">최신 순</button></div>
        <button type="button" class="btn btn-primary tl-add">사건 추가</button>
      </div>
      <div class="tl-filters" role="group" aria-label="관련 멤버로 거르기">${chip('all', '전체')}${chip('common', '공통')}${members().map(m =>
        chip(m.id, `${api.avatarHTML(m.id, st.au, 'xs')}${esc(api.persona(m.id, st.au).displayName)}`)).join('')}</div>
      <div class="tl-list">${bodyHTML()}</div>
    </div>`;
    box.querySelector('.tl-au select').addEventListener('change', e => api.go('list', { au: Number(e.target.value) }, { replace: true }));
    box.querySelectorAll('[data-order]').forEach(b => b.addEventListener('click', () => { st.order = b.dataset.order; api.local.set('order', st.order); draw(box, aus); }));
    box.querySelectorAll('[data-filter]').forEach(b => b.addEventListener('click', () => { st.filter = b.dataset.filter; draw(box, aus); }));
    box.querySelector('.tl-add').addEventListener('click', () => openEdit(box, null));
    box.querySelector('[data-x="era"]').addEventListener('click', () => openEra(box));
    box.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => openEdit(box, st.entries.find(x => x.id === b.dataset.edit))));
  }

  function openEra(box) {
    api.openModal(api.modalHead('기본 수식어') + `<form class="stack" novalidate>
      <label>연도 앞에 붙일 말 <small>예: 제국력, 성력, 서기. 비워 두면 숫자만 표시합니다. 사건마다 따로 정할 수도 있습니다</small>
        <input name="era" maxlength="12" value="${esc(st.era)}"></label>
      <p class="form-err" role="alert"></p>
      <div class="row"><button type="submit" class="btn btn-primary">저장</button></div></form>`, m => {
      const f = m.querySelector('form');
      f.addEventListener('submit', async e => {
        e.preventDefault();
        try { await api.call('saveEra', st.au, f.elements.era.value); api.closeModal(); await load(box, { au: st.au }); }
        catch (ex) { f.querySelector('.form-err').textContent = api.errMsg(ex); }
      });
    });
  }

  function openEdit(box, ev) {
    const d = ev || { era: '', year: '', month: 0, title: '', subtitle: '', content: '', members: [] };
    const months = ['없음'].concat(Array.from({ length: 12 }, (_, i) => `${i + 1}월`));
    api.openModal(api.modalHead(ev ? '사건 수정' : '사건 추가') + `<form class="stack tl-form" novalidate>
      <div class="tl-date-row">
        <label>수식어 <small>비우면 ${st.era ? `‘${esc(st.era)}’` : '없음'}</small><input name="era" maxlength="12" value="${esc(d.era || '')}" placeholder="${esc(st.era)}"></label>
        <label>연도 <input name="year" type="number" inputmode="numeric" step="1" value="${esc(String(d.year))}" required></label>
        <label>월 <select name="month">${months.map((m, i) => `<option value="${i}"${Number(d.month) === i ? ' selected' : ''}>${m}</option>`).join('')}</select></label>
      </div>
      <label>제목 <input name="title" maxlength="60" value="${esc(d.title)}"></label>
      <label>소제목 <small>선택</small><input name="subtitle" maxlength="80" value="${esc(d.subtitle || '')}"></label>
      <label>내용 <small>선택. 글처럼 **굵게**, __기울임__을 쓸 수 있습니다</small><textarea class="field" name="content" rows="5" maxlength="3000">${esc(d.content || '')}</textarea></label>
      <fieldset class="fs"><legend>관련 멤버 <small>고르지 않거나 모두 고르면 공통 사건으로 표시됩니다</small></legend>
        <div class="tl-members">${members().map(m => `<label class="check"><input type="checkbox" name="m" value="${m.id}"${(d.members || []).indexOf(m.id) >= 0 ? ' checked' : ''}><span>${api.avatarHTML(m.id, st.au, 'xs')} ${esc(api.persona(m.id, st.au).displayName)}</span></label>`).join('')}</div>
      </fieldset>
      <p class="form-err" role="alert"></p>
      <div class="row"><button type="submit" class="btn btn-primary">저장</button>${ev ? '<button type="button" class="link-btn danger" data-x="del">삭제</button>' : ''}</div>
    </form>`, m => {
      const f = m.querySelector('form');
      const del = f.querySelector('[data-x="del"]');
      if (del) del.addEventListener('click', async () => {
        if (!(await api.confirm(`‘${ev.title}’ 사건을 삭제할까요?`, '삭제'))) return;
        try { await api.call('remove', st.au, ev.id); api.toast('사건을 삭제했습니다.'); await load(box, { au: st.au }); } catch (ex) { api.toast(api.errMsg(ex)); }
      });
      f.addEventListener('submit', async e => {
        e.preventDefault();
        const el = f.elements;
        const err = f.querySelector('.form-err');
        const btn = f.querySelector('[type=submit]');
        err.textContent = '';
        if (!el.title.value.trim()) { err.textContent = '사건 제목을 입력해 주세요.'; el.title.focus(); return; }
        if (el.year.value.trim() === '' || !Number.isInteger(Number(el.year.value))) { err.textContent = '연도는 숫자로 입력해 주세요.'; el.year.focus(); return; }
        btn.disabled = true;
        try {
          await api.call('save', st.au, {
            id: ev ? ev.id : '', era: el.era.value, year: Number(el.year.value), month: Number(el.month.value),
            title: el.title.value, subtitle: el.subtitle.value, content: el.content.value,
            members: Array.from(f.querySelectorAll('input[name=m]:checked')).map(x => Number(x.value)),
          });
          api.closeModal();
          api.toast(ev ? '사건을 수정했습니다.' : '사건을 추가했습니다.');
          await load(box, { au: st.au });
        } catch (ex) { err.textContent = api.errMsg(ex); } finally { btn.disabled = false; }
      });
    });
  }

  return {
    menu: [{ page: 'list', label: '연표', icon: 'timeline' }],
    auLinks: [{ page: 'list', label: '연표' }],
    pages: {
      list: {
        title: () => '연표',
        render: (box, params) => load(box, params),
        refresh: (box, params) => load(box, params),
      },
    },
  };
});
