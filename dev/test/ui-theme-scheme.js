// 꾸미기의 화면 밝기: 밝은·어두운 화면 색을 따로 정하기, 정하지 않은 쪽은 명도 반전, 기기 설정 따라가기·늘 밝게·늘 어둡게
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-theme-scheme.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = __dirname + '/shots';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const PARCH = { bg: '#ebe2cf', surface: '#f8f2e5', ink: '#3a2e22', muted: '#7a6a58', accent: '#6b4a2b', rule: '#ddd0b6' };
const NIGHT = { bg: '#15141c', surface: '#1c1b26', ink: '#ebe9f3', muted: '#a7a3be', accent: '#aa9dff', rule: '#2e2c3c' };

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'); await signup('elena', 'pw-elena-1');
  await api('apiCreatePost', tA, '꾸미기 시험 글', 0, 0, '');
  // ── 서버 검사 ──
  let r = await api('apiSaveMyTheme', tA, { preset: 'custom', colors: PARCH, colors2: Object.assign({}, NIGHT, { accent: '#ffcc00' }), scheme: 'system', type: {} });
  check('따로 정한 반대 밝기 색·화면 밝기 저장', r.myTheme.colors2 && r.myTheme.colors2.accent === '#ffcc00' && r.myTheme.scheme === 'system', r.myTheme);
  r = await api('apiSaveMyTheme', tA, { preset: 'custom', colors: PARCH, colors2: { bg: 'red' }, scheme: 'sometimes' });
  check('틀린 색·밝기 값은 버림(자동·예전처럼)', r.myTheme.colors2 === null && r.myTheme.scheme === '', r.myTheme);
  r = await api('apiSaveMyTheme', tA, { preset: 'auto', colors: null, colors2: NIGHT, scheme: 'dark' });
  check('리치 기본에는 반대 색을 두지 않음(밝기는 그대로)', r.myTheme.colors2 === null && r.myTheme.scheme === 'dark', r.myTheme);
  await api('apiSaveMyTheme', tA, null);

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
  await ctx.addInitScript(t => { try { localStorage.setItem('rp.token', t); } catch (e) { /* */ } }, tA);
  const P = await ctx.newPage();
  P.on('pageerror', e => errors.push(String(e)));
  const look = () => P.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    const v = k => cs.getPropertyValue('--' + k).trim().toLowerCase();
    return { scheme: document.documentElement.dataset.scheme, bg: v('bg'), surface: v('surface'), accent: v('accent'), ink: v('ink'), cs: cs.colorScheme };
  });
  const lum = h => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0); };
  const setColor = (k, v) => P.evaluate(([k, v]) => { const i = document.querySelector(`#theme-form [name="c-${k}"]`); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); }, [k, v]);
  await P.goto(BASE);
  await P.waitForSelector('#feed .post');

  // 1) 리치 기본 + 늘 밝게·늘 어둡게
  await P.evaluate(() => { location.hash = '#/theme'; });
  await P.waitForSelector('#theme-form [data-set-scheme]');
  check('처음: 리치 기본·기기 설정 따라가기·밝은 화면 색', /리치 기본/.test(await P.textContent('[data-preset="auto"][aria-pressed="true"]')) && !!(await P.$('[data-set-scheme="system"][aria-pressed="true"]')) && !!(await P.$('[data-pal-tab="light"][aria-selected="true"]')));
  await P.click('[data-set-scheme="dark"]');
  let L = await look();
  check('늘 어둡게: 기기가 밝아도 리치 기본 어두운 색', L.scheme === 'dark' && L.bg === '#1b1516' && L.cs === 'dark' && !!(await P.$('[data-pal-tab="dark"][aria-selected="true"]')), L);
  await P.click('[data-set-scheme="system"]');
  L = await look();
  check('기기 설정 따라가기로 되돌리면 밝게', L.scheme === 'light' && L.bg === '#f7f1f0', L);

  // 2) 양피지를 고르면 어두운 화면 색은 자동(명도 반전)
  await P.click('[data-preset="parchment"]');
  check('밝은 조합: 어두운 화면 색 탭에 ‘자동’', /자동/.test(await P.textContent('[data-pal-tab="dark"]')) && !/자동/.test(await P.textContent('[data-pal-tab="light"]')) && /명도를 뒤집어/.test(await P.textContent('#pal-note')));
  await P.click('[data-pal-tab="dark"]');
  L = await look();
  const autoDark = await P.$$eval('#pal-grid input[type=color]', els => Object.fromEntries(els.map(e => [e.name.slice(2), e.value])));
  check('어두운 화면 색 탭: 미리 보기도 어둡게, 바탕은 명도 반전(어둡게)', L.scheme === 'dark' && L.bg === autoDark.bg && lum(autoDark.bg) < 0.05 && lum(autoDark.ink) > 0.6, [L, autoDark]);
  check('자동 색의 흐린 글자·강조는 글 영역 위에서 읽힘(대비 4.5)', ['muted', 'accent'].every(k => (lum(autoDark[k]) + 0.05) / (lum(autoDark.surface) + 0.05) >= 4.5), autoDark);
  await P.screenshot({ path: SHOTS + '/theme-scheme-auto-dark.png' });
  // 어두운 쪽 강조색을 직접 바꾸면 따로 정함
  await setColor('accent', '#ffcc00');
  await P.waitForTimeout(150);
  L = await look();
  check('어두운 화면 색을 바꾸면 따로 정함(자동 표시 사라짐, 미리 보기 반영)', L.accent === '#ffcc00' && !/자동/.test(await P.textContent('[data-pal-tab="dark"]')) && !!(await P.$('#pal-note [data-act="pal-auto"]')), L);
  await P.click('[data-act="theme-save"]');
  await P.waitForFunction(() => /저장했습니다/.test(Array.from(document.querySelectorAll('.toast')).map(t => t.textContent).join(' ')));
  const mine = (await api('apiBootstrap', tA, {})).myTheme;
  check('저장: 기준 색 + 따로 정한 어두운 화면 색 + 기기 설정', mine.colors.bg === PARCH.bg && mine.colors2.accent === '#ffcc00' && mine.scheme === 'system' && mine.preset === 'custom', mine);

  // 3) 편집 화면을 나가면 기기 설정대로, 기기가 어두워지면 바로 바뀜
  await P.click('.tabbar [data-nav="home"]');
  await P.waitForSelector('#feed .post');
  L = await look();
  check('나가면 기기(밝음)에 맞춰 밝은 화면 색', L.scheme === 'light' && L.bg === PARCH.bg, L);
  await P.emulateMedia({ colorScheme: 'dark' });
  await P.waitForTimeout(200);
  L = await look();
  check('기기를 어둡게 바꾸면 바로 어두운 화면 색(따로 정한 강조색)', L.scheme === 'dark' && L.accent === '#ffcc00' && L.bg === autoDark.bg, L);
  await P.reload();
  await P.waitForSelector('#feed .post');
  L = await look();
  check('다시 열어도 그대로', L.scheme === 'dark' && L.accent === '#ffcc00', L);

  // 4) 따로 정한 색을 자동으로 되돌리기, 늘 밝게
  await P.evaluate(() => { location.hash = '#/theme'; });
  await P.waitForSelector('#theme-form [data-set-scheme]');
  check('기기가 어두우면 어두운 화면 색 탭부터', !!(await P.$('[data-pal-tab="dark"][aria-selected="true"]')));
  await P.click('#pal-note [data-act="pal-auto"]');
  check('자동(명도 반전)으로 되돌림', /자동/.test(await P.textContent('[data-pal-tab="dark"]')) && (await look()).accent !== '#ffcc00' && (await P.inputValue('#pal-grid [name="c-accent"]')) !== '#ffcc00');
  await P.click('[data-set-scheme="light"]');
  L = await look();
  check('늘 밝게: 기기가 어두워도 밝은 화면 색', L.scheme === 'light' && L.bg === PARCH.bg && !!(await P.$('[data-pal-tab="light"][aria-selected="true"]')), L);
  await P.click('[data-pal-tab="dark"]');
  check('늘 밝게일 때 어두운 화면 색 탭: 쓰지 않는다는 안내', /쓰지 않습니다/.test(await P.textContent('#pal-note')));
  await P.click('[data-preset="night"]');
  check('늘 밝게에서 어두운 조합(밤)을 고르면 늘 어둡게로', !!(await P.$('[data-set-scheme="dark"][aria-pressed="true"]')) && (await look()).bg === NIGHT.bg);
  await P.click('[data-pal-tab="light"]');
  const autoLight = await P.$$eval('#pal-grid input[type=color]', els => Object.fromEntries(els.map(e => [e.name.slice(2), e.value])));
  check('어두운 조합의 밝은 화면 색은 명도 반전(밝게)', lum(autoLight.bg) > 0.8 && lum(autoLight.ink) < 0.05, autoLight);
  // 기준(밝은 쪽) 바탕을 어둡게 바꾸면 어두운 화면 색으로 옮김
  await P.click('[data-preset="parchment"]');
  await P.click('[data-pal-tab="light"]').catch(() => {});
  await setColor('bg', '#101010');
  await P.waitForTimeout(200);
  check('기준 바탕을 반대 밝기로 바꾸면 그 탭으로 옮김', !!(await P.$('[data-pal-tab="dark"][aria-selected="true"]')) && /옮겼습니다/.test(await P.$$eval('.toast', t => t.map(x => x.textContent).join(' '))));
  await P.click('[data-act="theme-revert"]');

  // 5) 예전 꾸미기(밝기 값 없음): 고른 색 그대로(밤이면 기기가 밝아도 어둡게)
  await P.click('.tabbar [data-nav="home"]');
  await api('apiSaveMyTheme', tA, { preset: 'night', colors: NIGHT, type: {} });
  await P.emulateMedia({ colorScheme: 'light' });
  await P.evaluate(() => localStorage.removeItem('rp.myTheme'));
  await P.reload();
  await P.waitForSelector('#feed .post');
  await P.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() === '#15141c', null, { timeout: 8000 }).catch(() => {});
  L = await look();
  check('예전 꾸미기는 고른 색 그대로(기기 밝아도 밤)', L.scheme === 'dark' && L.bg === NIGHT.bg, L);

  // 6) 모든 조합의 자동 색: 글자·흐린 글자·강조 대비
  await P.evaluate(() => { location.hash = '#/theme'; });
  await P.waitForSelector('#theme-form [data-set-scheme]');
  await P.click('[data-set-scheme="system"]');
  const bad = [];
  const ratio = (a, b2) => { const x = lum(a), y = lum(b2); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  for (const k of ['lilac', 'night', 'parchment', 'forest', 'deepsea', 'rose', 'ink', 'dusk']) {
    await P.click(`[data-preset="${k}"]`);
    const auto = await P.$eval('.pal-tabs [aria-selected="false"]', e => e.dataset.palTab);
    await P.click(`[data-pal-tab="${auto}"]`);
    const p = await P.$$eval('#pal-grid input[type=color]', els => Object.fromEntries(els.map(e => [e.name.slice(2), e.value])));
    if ((lum(p.bg) < 0.2) !== (auto === 'dark')) bad.push(k + ' 밝기');
    [['ink', 7], ['muted', 4.5], ['accent', 4.5]].forEach(([f, min]) => { const r = ratio(p[f], p.surface); if (r < min) bad.push(`${k} ${f} ${r.toFixed(2)}`); });
    if (k === 'deepsea') await P.screenshot({ path: SHOTS + '/theme-scheme-deepsea-light.png' });
  }
  await P.click('[data-act="theme-revert"]');
  check('모든 조합의 자동 반대 색: 밝기가 뒤집히고 글자 대비 충분', !bad.length, bad);

  // 7) 화면 밝기를 고르기 전에는 고른 조합의 밝기 그대로(기기 설정 따라가기는 눌러서 켬)
  await P.evaluate(() => { location.hash = '#/siteadmin'; });
  await P.waitForSelector('#theme-form [data-set-scheme]');
  check('사이트 기본 꾸미기 처음: 리치 기본은 기기 설정 따라가기', !!(await P.$('[data-set-scheme="system"][aria-pressed="true"]')));
  await P.click('[data-preset="night"]');
  L = await look();
  check('밝기를 고르기 전 밤을 고르면 늘 어둡게(예전처럼 그 색 그대로)', !!(await P.$('[data-set-scheme="dark"][aria-pressed="true"]')) && L.bg === NIGHT.bg, L);
  await P.click('[data-act="theme-revert"]');

  // 8) 사이트 기본 꾸미기의 밝기는 로그인 화면에도
  await api('apiSaveTheme', tA, { preset: 'parchment', colors: PARCH, scheme: 'dark' });
  const anon = await b.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
  const Q = await anon.newPage();
  Q.on('pageerror', e => errors.push(String(e)));
  await Q.goto(BASE);
  await Q.waitForSelector('#auth:not([hidden]), .auth', { timeout: 10000 }).catch(() => {});
  await Q.waitForTimeout(500);
  const qL = await Q.evaluate(() => ({ scheme: document.documentElement.dataset.scheme, bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() }));
  check('사이트 기본 꾸미기의 ‘늘 어둡게’는 로그인 화면에도', qL.scheme === 'dark' && lum(qL.bg) < 0.05, qL);
  check('스크립트 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
