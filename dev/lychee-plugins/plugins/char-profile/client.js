// 간단 프로필 플러그인(화면)
// - 프로필 화면의 '소개' 탭: 그 구분에서 그 사람의 카드(본인만 고침). '모든 글'에서는 기본 구분의 카드
// - '프로필 모음' 화면: 구분마다 멤버 카드와 별도 페이지(NPC 등, 두 사람 모두 고침)

lychee.plugin('char-profile', api => {
  const esc = api.esc;
  const st = { au: 0 };

  /** 카드 본문: 이미지·소개 글·항목/내용 표 */
  const cardHTML = (c, head) => `<div class="cp-card${c.image ? ' has-img' : ''}">
      ${c.image ? `<img class="cp-img" src="${esc(c.image)}" alt="" referrerpolicy="no-referrer" loading="lazy">` : ''}
      <div class="cp-body">
        ${head || ''}
        ${c.text ? `<div class="cp-text">${api.renderText(c.text)}</div>` : ''}
        ${c.rows && c.rows.length ? `<table class="cp-table"><tbody>${c.rows.map(r => `<tr><th scope="row">${esc(r.k)}</th><td>${esc(r.v)}</td></tr>`).join('')}</tbody></table>` : ''}
      </div>
    </div>`;
  const auSelect = aus => `<label class="cp-au">구분 <select>${[{ id: 0, name: api.auName(0) }].concat(aus).map(a =>
    `<option value="${a.id}"${a.id === st.au ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>`;
  const pickAu = params => {
    const aus = api.aus();
    let au = params.au != null ? params.au : Number(api.local.get('au')) || 0;
    if (au && !aus.some(a => a.id === au)) au = 0;
    st.au = au;
    api.local.set('au', au);
    return aus;
  };

  // ── 프로필 화면의 '소개' 탭 ──
  async function renderTab(box, p) {
    const au = p.au == null ? 0 : p.au;
    const me = api.me();
    const mine = me && me.id === p.uid;
    box.innerHTML = '<div class="loading">불러오는 중…</div>';
    const c = await api.call('get', au, p.uid);
    const note = p.au == null && api.aus().length ? '<p class="hint-line cp-note">기본 구분의 소개입니다. 위에서 구분을 고르면 그 구분의 소개가 보입니다.</p>' : '';
    const edit = mine ? `<div class="row cp-actions"><button type="button" class="btn" data-x="edit">${c ? '소개 수정' : '소개 작성'}</button></div>` : '';
    box.innerHTML = note + (c ? cardHTML(c) : api.emptyHTML('아직 소개가 없습니다.', mine ? '이미지, 소개 글, 항목·내용 표로 이 구분의 캐릭터를 소개해 보세요.' : '')) + edit;
    const b = box.querySelector('[data-x="edit"]');
    if (b) b.addEventListener('click', () => openEdit({ kind: 'mine', au, data: c }, () => renderTab(box, p)));
  }

  // ── 프로필 모음 ──
  async function renderList(box, params) {
    const aus = pickAu(params);
    const r = await api.call('list', st.au);
    const people = api.members();
    box.innerHTML = `<div class="cp-page">
      <div class="cp-head">${auSelect(aus)}<button type="button" class="btn btn-primary" data-x="add">페이지 추가</button></div>
      <h3 class="cp-sec">멤버</h3>
      <div class="cp-grid">${people.map(u => {
        const p = api.persona(u.id, st.au);
        const c = r.members[u.id];
        return `<button type="button" class="cp-tile" data-uid="${u.id}">
          ${c && c.image ? `<img src="${esc(c.image)}" alt="" referrerpolicy="no-referrer" loading="lazy">` : `<span class="cp-tile-av">${api.avatarHTML(u.id, st.au, 'lg')}</span>`}
          <b>${esc(p.displayName)}</b><small>${c ? esc(tileSub(c)) : '아직 소개가 없습니다'}</small></button>`;
      }).join('')}</div>
      <h3 class="cp-sec">별도 페이지</h3>
      ${r.pages.length ? `<div class="cp-grid">${r.pages.map(pg => `<button type="button" class="cp-tile" data-page="${esc(pg.id)}">
          ${pg.image ? `<img src="${esc(pg.image)}" alt="" referrerpolicy="no-referrer" loading="lazy">` : `<span class="cp-tile-av cp-initial">${esc(Array.from(pg.title)[0] || '')}</span>`}
          <b>${esc(pg.title)}</b><small>${esc(tileSub(pg))}</small></button>`).join('')}</div>`
        : '<p class="hint-line">NPC나 장소처럼 멤버가 아닌 것도 [페이지 추가]로 소개를 만들 수 있습니다.</p>'}
    </div>`;
    box.querySelector('.cp-au select').addEventListener('change', e => api.go('list', { au: Number(e.target.value) }, { replace: true }));
    box.querySelector('[data-x="add"]').addEventListener('click', () => openEdit({ kind: 'page', au: st.au, data: null }, saved => api.go('view', { au: st.au, id: saved.id })));
    box.querySelectorAll('[data-uid]').forEach(b => b.addEventListener('click', () => api.openProfile(Number(b.dataset.uid), st.au, 'card')));
    box.querySelectorAll('[data-page]').forEach(b => b.addEventListener('click', () => api.go('view', { au: st.au, id: b.dataset.page })));
  }
  const tileSub = c => (c.rows && c.rows.length ? c.rows.slice(0, 2).map(r => `${r.k} ${r.v}`).join(' · ') : String(c.text || '').split('\n')[0]).slice(0, 60);

  // ── 별도 페이지 하나 ──
  async function renderView(box, params) {
    pickAu(params);
    const pg = await api.call('getPage', st.au, params.id);
    api.setTitle(pg.title);
    box.innerHTML = `<div class="cp-page">${cardHTML(pg, `<h3 class="cp-title">${esc(pg.title)}</h3><p class="cp-au-tag">${esc(api.auName(st.au))}</p>`)}
      <div class="row cp-actions"><button type="button" class="btn" data-x="edit">수정</button><button type="button" class="link-btn danger" data-x="del">삭제</button></div></div>`;
    box.querySelector('[data-x="edit"]').addEventListener('click', () => openEdit({ kind: 'page', au: st.au, data: pg }, () => renderView(box, params)));
    box.querySelector('[data-x="del"]').addEventListener('click', async () => {
      if (!(await api.confirm(`‘${pg.title}’ 페이지를 삭제할까요?`, '삭제'))) return;
      try { await api.call('removePage', st.au, pg.id); api.toast('페이지를 삭제했습니다.'); api.back(); } catch (ex) { api.toast(api.errMsg(ex)); }
    });
  }

  /** 고치기 창. t: { kind: 'mine'|'page', au, data } */
  function openEdit(t, done) {
    const d = t.data || { title: '', image: '', text: '', rows: [] };
    const rows = (d.rows && d.rows.length ? d.rows : [{ k: '', v: '' }]).map(r => Object.assign({}, r));
    const rowHTML = (r, i) => `<div class="cp-row" data-i="${i}">
        <input name="k" maxlength="20" value="${esc(r.k)}" placeholder="항목" aria-label="항목">
        <input name="v" maxlength="200" value="${esc(r.v)}" placeholder="내용" aria-label="내용">
        <button type="button" class="icon-btn" data-x="rm" aria-label="이 줄 삭제">✕</button></div>`;
    api.openModal(api.modalHead(t.kind === 'mine' ? '이 구분의 소개' : t.data ? '페이지 수정' : '페이지 추가') + `<form class="stack cp-form" novalidate>
      ${t.kind === 'page' ? `<label>페이지 이름 <small>예: NPC 이름, 장소</small><input name="title" maxlength="40" value="${esc(d.title || '')}"></label>` : ''}
      <label>이미지 <small>업로드하거나 https:// 주소를 입력합니다</small><input name="image" value="${esc(d.image || '')}" placeholder="https://…" spellcheck="false"></label>
      <div class="row"><span class="btn file-btn">이미지 업로드<input type="file" accept="image/*" name="file"></span>
        <button type="button" class="link-btn" data-x="noimg">이미지 삭제</button></div>
      <label>소개 글 <small>선택. 글처럼 **굵게**, __기울임__을 쓸 수 있습니다</small><textarea class="field" name="text" rows="5" maxlength="3000">${esc(d.text || '')}</textarea></label>
      <fieldset class="fs"><legend>표 <small>항목·내용, 30줄까지</small></legend>
        <div class="cp-rows">${rows.map(rowHTML).join('')}</div>
        <button type="button" class="btn" data-x="addrow">줄 추가</button>
      </fieldset>
      <p class="form-err" role="alert"></p>
      <div class="row"><button type="submit" class="btn btn-primary">저장</button></div>
    </form>`, m => {
      const f = m.querySelector('form');
      const box = f.querySelector('.cp-rows');
      const readRows = () => Array.from(box.querySelectorAll('.cp-row')).map(r => ({ k: r.querySelector('[name=k]').value.trim(), v: r.querySelector('[name=v]').value.trim() }));
      f.addEventListener('click', e => {
        const b = e.target.closest('[data-x]');
        if (!b) return;
        if (b.dataset.x === 'addrow') {
          if (box.children.length >= 30) { api.toast('표는 30줄까지 넣을 수 있습니다.'); return; }
          box.insertAdjacentHTML('beforeend', rowHTML({ k: '', v: '' }, box.children.length));
          box.lastElementChild.querySelector('[name=k]').focus();
        }
        if (b.dataset.x === 'rm') b.closest('.cp-row').remove();
        if (b.dataset.x === 'noimg') f.elements.image.value = '';
      });
      f.elements.file.addEventListener('change', async e => {
        const file = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!file) return;
        const holder = f.querySelector('.file-btn');
        holder.firstChild.textContent = '업로드 중…';
        try { f.elements.image.value = await api.uploadImage(file, { kind: 'avatar', max: 1200 }); } catch (ex) { api.toast(api.errMsg(ex)); }
        finally { holder.firstChild.textContent = '이미지 업로드'; }
      });
      f.addEventListener('submit', async e => {
        e.preventDefault();
        const err = f.querySelector('.form-err');
        const btn = f.querySelector('[type=submit]');
        err.textContent = '';
        const card = { image: f.elements.image.value.trim(), text: f.elements.text.value, rows: readRows().filter(r => r.k || r.v) };
        btn.disabled = true;
        try {
          let saved;
          if (t.kind === 'mine') saved = await api.call('saveMine', t.au, card);
          else saved = await api.call('savePage', t.au, Object.assign(card, { id: t.data ? t.data.id : '', title: f.elements.title.value }));
          api.closeModal();
          api.toast('저장했습니다.');
          if (done) done(saved);
        } catch (ex) { err.textContent = api.errMsg(ex); } finally { btn.disabled = false; }
      });
    });
  }

  return {
    menu: [{ page: 'list', label: '프로필 모음', icon: 'card' }],
    auLinks: [{ page: 'list', label: '프로필 모음' }],
    profileTabs: [{ id: 'card', label: '소개', render: renderTab }],
    pages: {
      list: { title: () => '프로필 모음', nav: 'list', render: renderList, refresh: renderList },
      view: { title: () => '프로필', nav: 'list', render: renderView, refresh: renderView },
    },
  };
});
