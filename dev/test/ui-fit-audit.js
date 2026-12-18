// 좁은 화면 맞춤 점검(GitHub판): 공식 코드형 플러그인을 모두 넣고, 가장 큰 글자·각진 모서리·어두운 꾸미기로
// 휴대폰(360·390)에서 기본 화면·창·플러그인 화면을 열어
//  - 옆으로 넘치지 않는지, 글자가 화면 끝(8px)에 붙지 않는지
//  - 빈 안내(.empty)가 들어 있는 칸의 폭을 다 쓰고 가운데 있는지(격자 한 칸에 끼지 않았는지)
//  - 타래 아래 입력창(받침)의 도구가 한 줄인지
// 를 재고 화면을 찍어 shots/fit/에 남깁니다. 끝나면 plugins/를 다시 비웁니다: node ui-fit-audit.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execSync, spawnSync } = require('child_process');
const BASE = 'http://127.0.0.1:8787/';
const WORKER = '/home/claude/rp-cf/worker';
const PDIR = path.join(WORKER, 'plugins');
const SRC = '/home/claude/lychee-plugins/plugins';
const SHOTS = path.join(__dirname, 'shots', 'fit');
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 600) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(fn + ': ' + j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };

const measure = () => {
  const vw = document.documentElement.clientWidth;
  const out = { overflowX: document.documentElement.scrollWidth - vw, wide: [], edge: [], empty: [] };
  const vis = el => { const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0'; };
  const label = el => (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '') || el.tagName.toLowerCase();
  for (const el of document.querySelectorAll('#view *, #modal *, .thread-dock *')) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight * 4) continue;
    if (el.closest('[hidden], .sr-only, script, style, svg') || !vis(el)) continue;
    if (r.right > vw + 1 || r.left < -1) {
      let p = el.parentElement, scroller = false;
      while (p && p !== document.body) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') { const pr = p.getBoundingClientRect(); if (pr.right <= vw + 1 && pr.left >= -1) { scroller = true; break; } } p = p.parentElement; }
      if (!scroller && getComputedStyle(el).position !== 'fixed') out.wide.push(label(el) + ` ${Math.round(r.left)}~${Math.round(r.right)}`);
    }
  }
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = w.nextNode())) {
    if (!n.data.trim()) continue;
    const el = n.parentElement;
    if (!el || !el.closest('#view, #modal, .thread-dock') || el.closest('[hidden], .sr-only, script, style') || !vis(el)) continue;
    const rg = document.createRange(); rg.selectNodeContents(n);
    let cl = -1e9, cr = 1e9;
    for (let a = el; a && a !== document.body; a = a.parentElement) { const o = getComputedStyle(a).overflowX; if (o !== 'visible') { const ar = a.getBoundingClientRect(); cl = Math.max(cl, ar.left); cr = Math.min(cr, ar.right); } }
    for (const r0 of rg.getClientRects()) {
      const r = { left: Math.max(r0.left, cl), right: Math.min(r0.right, cr), top: r0.top, bottom: r0.bottom };
      if (r.right <= r.left || r.bottom < 0 || r.top > innerHeight * 4) continue;
      if (r.left < 8 || r.right > vw - 8) { out.edge.push(label(el) + ' «' + n.data.trim().slice(0, 14) + `» ${Math.round(r.left)}~${Math.round(r.right)}`); break; }
    }
  }
  // 빈 안내: 들어 있는 칸(안쪽 폭)의 90% 이상을 쓰고 가운데
  for (const e of document.querySelectorAll('#view .empty, #modal .empty')) {
    if (!vis(e) || e.closest('[hidden]')) continue;
    const p = e.parentElement, pr = p.getBoundingClientRect(), cs = getComputedStyle(p);
    const inner = pr.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
    const er = e.getBoundingClientRect();
    if (er.width < inner * 0.9) out.empty.push(label(p) + ` ${Math.round(er.width)}/${Math.round(inner)}`);
  }
  out.wide = [...new Set(out.wide)].slice(0, 8);
  out.edge = [...new Set(out.edge)].slice(0, 8);
  return out;
};

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  for (const f of fs.readdirSync(SHOTS)) fs.rmSync(path.join(SHOTS, f));
  cleanPlugins();
  const code = fs.readdirSync(SRC).filter(p => { try { return JSON.parse(fs.readFileSync(path.join(SRC, p, 'plugin.json'), 'utf8')).kind === 'code'; } catch (e) { return false; } });
  for (const p of code) fs.cpSync(path.join(SRC, p), path.join(PDIR, p), { recursive: true });
  const bld = spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  if (bld.status !== 0) { console.log(bld.stdout, bld.stderr); cleanPlugins(); process.exit(1); }
  execSync('bash ' + __dirname + '/reset.sh', { stdio: 'ignore' });
  let exit = 1;
  try {
    const tA = await signup('vit0', 'pw-vito-1'), tB = await signup('Aksil_', 'pw-aksil-1');
    await api('apiUpdateProfile', tA, { displayName: '비토 볼테라', bio: '큐브 관리인', avatarUrl: '', headerUrl: '', color: '#d8343f' });
    await api('apiUpdateProfile', tB, { displayName: '아크실 메지아니', bio: '', avatarUrl: '', headerUrl: '', color: '#3a7bd5' });
    const AU = (await api('apiSaveAu', tA, { name: '제국 AU' })).id;
    await api('apiSaveNpc', tA, { name: '집사 한스', handle: 'hans' });
    const root = await api('apiCreatePost', tA, '성문 앞에서 기다린다. 눈발이 거세지고 횃불이 흔들렸다.', 0, AU, '', null, null, { title: '북쪽 성문', place: '라우에 저택 응접실', year: 1023, month: 3, day: 5 });
    let last = root;
    for (let i = 0; i < 5; i++) last = await api('apiCreatePost', i % 2 ? tA : tB, '누운 놈들이 빽빽한데 자리 지키는 인간은 있어야 할 거 아니야. (앞의 상대 훑어본다.) '.slice(0, 30 + i * 10), last.id, AU, '');
    await api('apiCreatePost', tB, '[투표](차, 커피, 물)', 0, 0, '');
    await api('apiSaveThread', tB, root.id, true);
    const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
    const errors = [];
    await api('apiSaveMyTheme', tB, { preset: 'forest', colors: null, colors2: null, scheme: 'dark', bg: null, shape: { round: 0 },
      type: { body: { font: 'gowun-batang', size: 22, line: 2, track: 0.02 }, ui: { font: 'ibm-plex', size: 20, track: 0.03 }, display: { font: 'gowun-batang' } } });
    for (const vp of [{ width: 360, height: 740 }, { width: 390, height: 844 }]) {
      const tag = String(vp.width);
      const c = await b.newContext({ viewport: vp, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
      await c.addInitScript(t => { try { localStorage.setItem('rp.token', t); } catch (e) { /* */ } }, tB);
      const P = await c.newPage();
      P.on('pageerror', e => errors.push(tag + ' ' + String(e)));
      await P.goto(BASE);
      await P.waitForSelector('#feed .post');
      await P.waitForTimeout(600);
      const visit = async (name, go, wait) => {
        try { await go(); } catch (e) { check(`${tag} ${name}: 열림`, false, e.message); return; }
        if (wait) await P.waitForSelector(wait, { timeout: 8000 }).catch(() => {});
        await P.waitForTimeout(500);
        const m = await P.evaluate(measure);
        check(`${tag} ${name}: 옆 넘침 없음`, m.overflowX <= 0 && !m.wide.length, m.wide);
        check(`${tag} ${name}: 글자가 화면 끝에 붙지 않음`, !m.edge.length, m.edge);
        check(`${tag} ${name}: 빈 안내가 칸 전체`, !m.empty.length, m.empty);
        await P.screenshot({ path: path.join(SHOTS, `${tag}-${name}.png`) });
      };
      const hash = h => async () => { await P.evaluate(x => { location.hash = x; }, h); };
      await visit('home', hash('#/'), '#feed .post');
      await visit('thread', hash('#/post/' + root.id), '.thread-dock .composer-foot');
      const dock = await P.evaluate(() => { const t = document.querySelector('.thread-dock .foot-tools'); const kids = [...t.children].filter(e => e.offsetParent); return { rows: new Set(kids.map(e => Math.round(e.getBoundingClientRect().top))).size, h: Math.round(document.querySelector('.thread-dock').getBoundingClientRect().height) }; });
      check(`${tag} 타래 받침: 도구 한 줄(받침 ${dock.h}px)`, dock.rows === 1 && dock.h <= vp.height * 0.3, dock);
      await visit('compose', async () => { await P.evaluate(() => { location.hash = '#/'; }); await P.waitForSelector('#feed .post'); await P.click('.tabbar [data-act="compose"]'); }, '#modal .composer');
      await P.keyboard.press('Escape');
      for (const h of ['#/notifs', '#/search', '#/archive', '#/bookmarks', '#/aus', '#/more', '#/settings', '#/theme', '#/plugins', '#/extras', '#/user/2']) await visit(h.slice(2).replace('/', '-'), hash(h), '#view > *');
      // 플러그인 화면: 기타 기능 목록과 프로필의 플러그인 탭에서
      await P.evaluate(() => { location.hash = '#/extras'; });
      await P.waitForTimeout(500);
      const pages = await P.$$eval('#view [data-nav^="x:"]', els => [...new Set(els.map(e => e.dataset.nav + '|' + (e.dataset.au || '') + '|' + (e.dataset.id || '')))]);
      await P.evaluate(() => { location.hash = '#/user/2'; });
      await P.waitForTimeout(600);
      const prof = await P.$$eval('#view [data-nav^="x:"]', els => els.map(e => e.dataset.nav + '|' + (e.dataset.au || '') + '|' + (e.dataset.id || '')));
      for (const k of [...new Set(pages.concat(prof))]) {
        const [nav, au, id] = k.split('|');
        const [, pl, pg] = nav.split(':');
        const h = '#/x/' + pl + '/' + pg + (au ? '/' + au : (id ? '/0' : '')) + (id ? '/' + id : '');
        await visit('x-' + pl + '-' + pg, hash(h), '#view > *');
      }
      await c.close();
    }
    await b.close();
    check('스크립트 오류 없음', errors.length === 0, errors);
    for (const w of ['360', '390']) {
      const files = fs.readdirSync(SHOTS).filter(f => f.startsWith(w + '-') && f.endsWith('.png')).sort();
      spawnSync('montage', [...files.map(f => path.join(SHOTS, f)), '-label', '%t', '-tile', '6x', '-geometry', '260x+6+6', '-pointsize', '13', path.join(SHOTS, `_sheet-${w}.png`)], { stdio: 'ignore' });
    }
    const ok = results.filter(Boolean).length;
    console.log(`${ok}/${results.length} 통과`);
    exit = ok === results.length ? 0 : 1;
  } catch (e) { console.error(e); }
  cleanPlugins();
  spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  process.exit(exit);
})();
