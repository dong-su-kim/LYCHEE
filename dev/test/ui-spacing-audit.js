// 여백 점검(GitHub판): 주요 화면·창을 휴대폰(360·390)과 PC 크기로 열어
//  - 화면이 옆으로 넘치지 않는지, 글자가 화면 가장자리에 붙지 않는지, 창(모달) 안쪽 여백이 있는지 재고
//  - 화면을 찍어 shots/spacing/에 남깁니다(눈으로 보기용)
// 플러그인(장소 보기·연표·링크 미리보기)을 plugins/에 넣어 묶고 빈 DB로 띄운 뒤 돌리고, 끝나면 다시 비웁니다: node ui-spacing-audit.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execSync, spawnSync } = require('child_process');
const BASE = 'http://127.0.0.1:8787/';
const WORKER = '/home/claude/rp-cf/worker';
const PDIR = path.join(WORKER, 'plugins');
const SRC = '/home/claude/lychee-plugins/plugins';
const SHOTS = path.join(__dirname, 'shots', 'spacing');
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 600) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(fn + ': ' + j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };

// 화면 전체: 옆 넘침, 화면 끝에 붙은 글자
const measurePage = () => {
  const vw = document.documentElement.clientWidth;
  const out = { overflowX: document.documentElement.scrollWidth - vw, wide: [], edge: [] };
  const vis = el => { const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0'; };
  const label = el => (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '') || el.tagName.toLowerCase();
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight * 3) continue;
    if (el.closest('[hidden], .sr-only, .yt-off, .lb-nav, script, style, svg')) continue;
    if (!vis(el)) continue;
    if (r.right > vw + 1 || r.left < -1) {
      const cs = getComputedStyle(el);
      // 옆으로 미는 목록(overflow:auto 안)은 괜찮음
      let p = el.parentElement, scroller = false;
      while (p && p !== document.body) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') { const pr = p.getBoundingClientRect(); if (pr.right <= vw + 1 && pr.left >= -1) { scroller = true; break; } } p = p.parentElement; }
      if (!scroller && cs.position !== 'fixed') out.wide.push(label(el) + ` ${Math.round(r.left)}~${Math.round(r.right)}`);
    }
  }
  // 글자(텍스트 노드)가 화면 끝 8px 안에
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = w.nextNode())) {
    if (!n.data.trim()) continue;
    const el = n.parentElement;
    if (!el || el.closest('[hidden], .sr-only, script, style, .lightbox, .reader') || !vis(el)) continue;
    const rg = document.createRange(); rg.selectNodeContents(n);
    // 말줄임(…)처럼 부모가 잘라 보이는 글자는 잘린 범위로
    let cl = -1e9, cr = 1e9;
    for (let a = el; a && a !== document.body; a = a.parentElement) { const o = getComputedStyle(a).overflowX; if (o !== 'visible') { const ar = a.getBoundingClientRect(); cl = Math.max(cl, ar.left); cr = Math.min(cr, ar.right); } }
    for (const r0 of rg.getClientRects()) {
      const r = { left: Math.max(r0.left, cl), right: Math.min(r0.right, cr), width: r0.width, top: r0.top, bottom: r0.bottom };
      if (!r.width || r.right <= r.left || r.bottom < 0 || r.top > innerHeight * 3) continue;
      if (r.left < 8 || r.right > vw - 8) { out.edge.push(label(el) + ' «' + n.data.trim().slice(0, 14) + `» ${Math.round(r.left)}~${Math.round(r.right)}`); break; }
    }
  }
  out.wide = [...new Set(out.wide)].slice(0, 8);
  out.edge = [...new Set(out.edge)].slice(0, 8);
  return out;
};
// 창(모달·아래에서 올라오는 목록) 안쪽 여백
const measureCard = sel => {
  const card = document.querySelector(sel);
  if (!card) return null;
  const cr = card.getBoundingClientRect();
  let minL = 1e9, maxR = -1e9, maxB = -1e9, minT = 1e9;
  card.querySelectorAll('input, textarea, select, button, p, label, h3, h4, img, canvas, .row, li').forEach(e => {
    if (e.closest('.modal-head, [hidden]')) return;
    const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'absolute') return;
    const r = e.getBoundingClientRect(); if (!r.width || !r.height) return;
    minL = Math.min(minL, r.left); maxR = Math.max(maxR, r.right); maxB = Math.max(maxB, r.bottom + card.scrollTop); minT = Math.min(minT, r.top);
  });
  const head = card.querySelector('.modal-head');
  const hb = head ? head.getBoundingClientRect().bottom : cr.top;
  return { left: Math.round(minL - cr.left), right: Math.round(cr.right - maxR), top: Math.round(minT - hb), bottom: Math.round(cr.top + card.scrollHeight - maxB), w: Math.round(cr.width) };
};

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  for (const f of fs.readdirSync(SHOTS)) fs.rmSync(path.join(SHOTS, f));
  cleanPlugins();
  for (const p of ['places', 'timeline', 'og-preview']) fs.cpSync(path.join(SRC, p), path.join(PDIR, p), { recursive: true });
  const bld = spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  if (bld.status !== 0) { console.log(bld.stderr); process.exit(1); }
  execSync('bash ' + __dirname + '/reset.sh', { stdio: 'ignore' });
  let code = 1;
  try {
    const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
    const AU = (await api('apiSaveAu', tA, { name: '제국 AU', chat: false })).id;
    await api('apiSaveNpc', tA, { name: '집사 한스', handle: 'hans' });
    const root = await api('apiCreatePost', tB, '성문 앞에서 기다린다. 눈발이 거세지고 횃불이 흔들렸다. 엘레나는 망토를 여미며 북쪽 길 끝을 바라보았다.', 0, AU, '', null, null, { title: '북쪽 성문', place: '라우에 저택 응접실', year: 1023, month: 3, day: 5 });
    let last = root;
    for (let i = 0; i < 4; i++) last = await api('apiCreatePost', i % 2 ? tB : tA, (i % 2 ? '엘레나: ' : '로타르: ') + '말을 몰아 다가왔다. '.repeat(3 + i), last.id, AU, '');
    await api('apiCreatePost', tA, '명동 거리에서 만났다.', 0, 0, '', null, null, { place: '서울 명동' });
    await api('apiSaveThread', tA, root.id, true);
    await api('apiSaveThreadNote', tA, root.id, '북쪽 성문의 겨울', '첫 장면.\n다시 읽을 것');
    await api('apiSchedulePost', tA, Date.now() + 3600e3, '내일 아침에 올라갈 글', 0, 0, '');
    const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
    const errors = [];
    for (const vp of [{ width: 360, height: 740, m: true }, { width: 390, height: 844, m: true }, { width: 1100, height: 860 }]) {
      const c = await b.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: !!vp.m, hasTouch: !!vp.m, deviceScaleFactor: 1 });
      await c.addInitScript(t => { try { localStorage.setItem('rp.token', t); } catch (e) { /* */ } }, tA);
      const P = await c.newPage();
      P.on('pageerror', e => errors.push(vp.width + ' ' + String(e)));
      await P.goto(BASE);
      await P.waitForSelector('#feed .post');
      await P.waitForTimeout(500);
      const tag = String(vp.width);
      const shot = async name => { await P.waitForTimeout(250); await P.screenshot({ path: path.join(SHOTS, `${tag}-${name}.png`) }); };
      const page = async (name, hash, wait) => {
        if (ONLY && !ONLY.includes(name)) return;
        await P.evaluate(h => { location.hash = h; }, hash);
        if (wait) await P.waitForSelector(wait, { timeout: 8000 }).catch(() => console.log('  (기다림 실패) ' + name));
        await P.waitForTimeout(400);
        const m = await P.evaluate(measurePage);
        check(`${tag} ${name}: 옆 넘침 없음`, m.overflowX <= 0 && !m.wide.length, m);
        if (vp.m) check(`${tag} ${name}: 글자가 화면 끝(8px)에 붙지 않음`, !m.edge.length, m.edge);
        await shot(name);
      };
      const card = async (name, open, sel, close) => {
        if (ONLY && !ONLY.includes(name)) return;
        try { await open(); } catch (e) { console.log('  (열기 실패) ' + name + ' ' + e.message); return; }
        await P.waitForSelector(sel, { timeout: 6000 }).catch(() => {});
        await P.waitForTimeout(350);
        const m = await P.evaluate(measureCard, sel);
        if (!m) { check(`${tag} ${name}: 창이 열림`, false); return; }
        // 목록 창(구분·NPC 고르기)은 줄마다 안쪽 여백이 있어 6px
        const g = sel === '.au-menu' ? 6 : 12;
        check(`${tag} ${name}: 창 안쪽 여백(왼·오른·아래 ${g}px, 위 ${g === 6 ? 6 : 8}px 이상)`, m.left >= g && m.right >= g && m.top >= (g === 6 ? 6 : 8) && m.bottom >= g, m);
        const pm = await P.evaluate(measurePage);
        check(`${tag} ${name}: 옆 넘침 없음`, pm.overflowX <= 0 && !pm.wide.length, pm);
        await shot(name);
        if (close) await close(); else await P.keyboard.press('Escape');
        await P.waitForTimeout(250);
      };

      await page('home', '#/', '#feed .post');
      await card('compose', async () => { await P.click(vp.m ? '.tabbar [data-act="compose"]' : '.rail [data-act="compose"]'); }, '#modal .modal-card');
      await card('reply', async () => { await P.click(`#feed .post[data-id="${root.id}"] [data-act="reply"]`); }, '#modal .modal-card');
      const where = vp.m ? '#modal' : '.home-composer';
      const openC = async () => { if (vp.m) { await P.click('.tabbar [data-act="compose"]'); await P.waitForSelector('#modal .composer'); } };
      const closeC = async () => { await P.keyboard.press('Escape'); await P.waitForTimeout(200); if (vp.m) { await P.keyboard.press('Escape'); await P.waitForTimeout(200); } };
      await card('npc-menu', async () => { await openC(); await P.click(where + ' [data-npc-toggle]'); }, '.au-menu', closeC);
      await card('au-menu', async () => { await openC(); await P.click(where + ' button.persona-chip'); }, '.au-menu', closeC);
      await card('event-modal', async () => { await openC(); await P.click(where + ' [data-ev-toggle]'); }, vp.m ? '#modal .modal-card' : '.home-composer', closeC);
      await page('thread', '#/post/' + root.id, '.thread-note');
      await card('note-form', async () => { await P.click('.thread-note [data-act="thread-note"]'); }, '#modal .modal-card');
      await card('share', async () => { await P.$eval(`#thread-list [data-act="share"][data-id="${root.id}"]`, e => e.click()); }, '#modal .modal-card');
      if (!ONLY || ONLY.includes('reader')) {
        await P.click('.thread-au [data-act="read-book"]').catch(() => {});
        await P.waitForSelector('.reader').catch(() => {});
        await P.waitForTimeout(500);
        await shot('reader');
        await P.keyboard.press('Escape');
      }
      await page('notifs', '#/notifs', '.page');
      await page('archive', '#/archive', '.sv-item');
      await page('scheduled', '#/scheduled', '.page');
      await page('bookmarks', '#/bookmarks', '.page');
      await page('aus', '#/aus', '.page');
      await page('more', '#/more', '.page');
      await page('extras', '#/extras', '.extras-page');
      await page('profile', '#/user/1', '.page, .profile');
      await page('settings', '#/settings', '.page');
      await page('plugins', '#/plugins', '.page');
      await page('theme', '#/theme', '.page');
      await page('siteadmin', '#/siteadmin', '.page');
      await page('places', '#/x/places/map', '.pm-map, .places-page, .page');
      await card('places-pick', async () => { await P.click('.pm-row [data-pick]'); }, '#modal .modal-card');
      await page('timeline', '#/x/timeline/list/' + AU, '.page');
      await c.close();
    }
    await b.close();
    check('스크립트 오류 없음', errors.length === 0, errors);
    // 크기별로 한 장에 모아 보기
    for (const w of ['360', '390', '1100']) {
      const files = fs.readdirSync(SHOTS).filter(f => f.startsWith(w + '-') && f.endsWith('.png')).sort();
      if (!files.length) continue;
      spawnSync('montage', [...files.map(f => path.join(SHOTS, f)), '-label', '%t', '-tile', w === '1100' ? '3x' : '6x', '-geometry', w === '1100' ? '550x430+6+6' : '270x+6+6', '-pointsize', '14', path.join(SHOTS, `_sheet-${w}.png`)], { stdio: 'ignore' });
    }
    const ok = results.filter(Boolean).length;
    console.log(`${ok}/${results.length} 통과`);
    code = ok === results.length ? 0 : 1;
  } catch (e) { console.error(e); }
  cleanPlugins();
  spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  process.exit(code);
})();
