// 꾸미기 > 모서리 둥글기(GitHub판): 0~200%, 리치 기본 100%. 단추·입력 칸·상자·창·태그가 함께, 프로필 사진은 늘 원,
// 사이트 기본 꾸미기와 내 꾸미기, 모서리를 정하기 전의 내 꾸미기는 사이트 것을 따름, 테마 파일, 플러그인 화면도
// 플러그인을 plugins/에 넣어 묶고 빈 DB로 띄운 뒤 돌리고, 끝나면 다시 비웁니다: node ui-theme-round.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execSync, spawnSync } = require('child_process');
const BASE = 'http://127.0.0.1:8787/';
const WORKER = '/home/claude/rp-cf/worker';
const PDIR = path.join(WORKER, 'plugins');
const SRC = '/home/claude/lychee-plugins/plugins';
const SHOTS = __dirname + '/shots';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };
const TYPE = { body: { font: 'gowun-batang', size: 16.5, line: 1.75, track: 0 }, ui: { font: 'ibm-plex', size: 15, track: 0 }, display: { font: 'gowun-batang' } };

(async () => {
  // ── 0) 서버 검사(단위) ──
  const T = await import(WORKER + '/src/theme.js');
  check('기본값 100', T.themeDefault().shape.round === 100 && T.sanitizeTheme({}).shape.round === 100);
  check('범위·10 단위', T.sanitizeTheme({ shape: { round: 250 } }).shape.round === 200 && T.sanitizeTheme({ shape: { round: -5 } }).shape.round === 0 &&
    T.sanitizeTheme({ shape: { round: 47 } }).shape.round === 50 && T.sanitizeTheme({ shape: { round: 'x' } }).shape.round === 100);
  check('내 꾸미기: 정하면 그 값, 정하기 전 것은 null(사이트 것을 따름)', T.sanitizeLook({ type: TYPE, shape: { round: 30 } }).shape.round === 30 && T.sanitizeLook({ type: TYPE }).shape === null &&
    T.parseLook(JSON.stringify({ type: TYPE }), []).shape === null);

  cleanPlugins();
  fs.cpSync(SRC + '/trpg-log', path.join(PDIR, 'trpg-log'), { recursive: true });
  const bld = spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  if (bld.status !== 0) { console.log(bld.stderr); process.exit(1); }
  execSync('bash ' + __dirname + '/reset.sh', { stdio: 'ignore' });
  let code = 1;
  try {
    const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
    await api('apiCreatePost', tA, '첫 글 #태그', 0, 0, '');
    const AU = (await api('apiSaveAu', tA, { name: '제국 AU', chat: false })).id;
    await api('apiCreatePost', tA, '구분 글', 0, AU, '');
    const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
    const errors = [];
    const open = async (token, vp) => {
      const ctx = await b.newContext({ viewport: vp || { width: 1200, height: 900 } });
      await ctx.addInitScript(t => localStorage.setItem('rp.token', t), token);
      const P = await ctx.newPage();
      P.on('pageerror', e => errors.push(String(e)));
      await P.goto(BASE);
      await P.waitForSelector('#feed .post');
      return P;
    };
    // 지금 화면의 모서리(px 글자)
    const radii = P => P.evaluate(() => {
      const r = sel => { const e = document.querySelector(sel); return e ? getComputedStyle(e).borderTopLeftRadius : null; };
      return { btn: r('.btn'), tag: r('.au-tag'), av: r('.post-av .av, .av'), round: getComputedStyle(document.documentElement).getPropertyValue('--round').trim() };
    });
    const setRound = (P, v) => P.evaluate(v => { const i = document.querySelector('#theme-form [name="r-round"]'); i.value = String(v); i.dispatchEvent(new Event('input', { bubbles: true })); }, v);

    const P = await open(tA);
    let r = await radii(P);
    check('리치 기본: 단추 8px, 태그는 알약(999px), 프로필 사진은 원', r.btn === '8px' && r.tag === '999px' && r.av === '50%', r);
    await P.evaluate(() => { location.hash = '#/theme'; });
    await P.waitForSelector('#theme-form [name="r-round"]');
    check('꾸미기에 모서리 둥글기(100%), 미리 보기', (await P.$eval('output[data-for="r-round"]', e => e.textContent)) === '100%' && !!(await P.$('.shape-sample .btn')));
    await setRound(P, 0);
    r = await P.evaluate(() => ({ btn: getComputedStyle(document.querySelector('.shape-sample .btn')).borderTopLeftRadius, tag: getComputedStyle(document.querySelector('.shape-sample .au-tag')).borderTopLeftRadius, card: getComputedStyle(document.querySelector('.shape-card')).borderTopLeftRadius }));
    check('0%: 바로 미리 보임(단추·태그·상자 모두 각지게)', r.btn === '0px' && r.tag === '0px' && r.card === '0px' && (await P.$eval('output[data-for="r-round"]', e => e.textContent)) === '0%', r);
    await P.screenshot({ path: SHOTS + '/round-0-zero.png' });
    await setRound(P, 50);
    r = await P.evaluate(() => ({ btn: getComputedStyle(document.querySelector('.shape-sample .btn')).borderTopLeftRadius, tag: getComputedStyle(document.querySelector('.shape-sample .au-tag')).borderTopLeftRadius }));
    check('50%: 단추 4px, 태그는 모서리만 둥근 사각형(8px)', r.btn === '4px' && r.tag === '8px', r);
    await setRound(P, 150);
    r = await P.evaluate(() => ({ btn: getComputedStyle(document.querySelector('.shape-sample .btn')).borderTopLeftRadius, tag: getComputedStyle(document.querySelector('.shape-sample .au-tag')).borderTopLeftRadius }));
    check('150%: 단추 12px, 태그 알약', r.btn === '12px' && r.tag === '999px', r);
    await setRound(P, 0);
    await P.click('[data-act="theme-save"]');
    await P.waitForFunction(() => /저장했습니다/.test(document.querySelector('#toast').textContent));
    const bootA = await api('apiBootstrap', tA, {});
    check('저장: 내 꾸미기에 0', bootA.myTheme && bootA.myTheme.shape && bootA.myTheme.shape.round === 0 && bootA.theme.shape.round === 100, bootA.myTheme && bootA.myTheme.shape);
    await P.evaluate(() => { location.hash = '#/'; });
    await P.waitForSelector('#feed .post');
    r = await radii(P);
    check('홈: 단추·태그 각지게, 프로필 사진은 여전히 원', r.btn === '0px' && r.tag === '0px' && r.av === '50%' && r.round === '0', r);
    // 플러그인 화면도
    await P.evaluate(() => { location.hash = '#/x/trpg-log/list'; });
    await P.waitForSelector('.tl-page');
    check('플러그인 화면(TRPG 기록)의 단추도 각지게', (await P.$eval('.tl-page .btn', e => getComputedStyle(e).borderTopLeftRadius)) === '0px');
    await P.reload();
    await P.waitForSelector('.tl-page');
    check('다시 열어도(저장해 둔 화면으로 시작해도) 그대로', (await radii(P)).round === '0');
    await P.screenshot({ path: SHOTS + '/round-1-home.png' });

    // 상대는 그대로, 사이트 기본 꾸미기를 바꾸면 내 꾸미기가 없는 사람만 따라감
    const Q = await open(tB);
    check('상대는 리치 기본 그대로', (await radii(Q)).btn === '8px');
    const site = (await api('apiBootstrap', tB, {})).theme;
    await api('apiSaveTheme', tB, Object.assign({}, site, { shape: { round: 50 } }));
    const Q2 = await open(tB);
    check('사이트 기본 꾸미기 50%: 내 꾸미기가 없는 사람은 4px', (await radii(Q2)).btn === '4px');
    const P2 = await open(tA);
    check('내 꾸미기가 있는 사람은 자기 값(0)', (await radii(P2)).btn === '0px');
    // 모서리를 정하기 전에 저장한 내 꾸미기: 사이트 것을 따름
    await api('apiSaveMyTheme', tB, { preset: 'auto', colors: null, colors2: null, scheme: '', bg: null, type: TYPE });
    check('예전 꼴 내 꾸미기는 shape 없음(null)', (await api('apiBootstrap', tB, {})).myTheme.shape === null);
    const Q3 = await open(tB);
    check('예전 꼴 내 꾸미기: 사이트 기본(50%)을 따름', (await radii(Q3)).btn === '4px');
    await Q3.evaluate(() => { location.hash = '#/theme'; });
    await Q3.waitForSelector('#theme-form [name="r-round"]');
    check('그 사람의 꾸미기 화면에는 사이트 값(50%)', (await Q3.$eval('output[data-for="r-round"]', e => e.textContent)) === '50%');

    // 테마 파일: 내보내기에 들어가고, 불러오면 그 값
    const code1 = await P2.evaluate(() => { location.hash = '#/theme'; return true; });
    await P2.waitForSelector('#theme-form [name="r-round"]');
    await P2.click('[data-act="theme-code"]');
    const exported = JSON.parse(await P2.$eval('#theme-code', e => e.value)).theme.shape;
    check('테마 코드에 모서리', code1 && exported && exported.round === 0, exported);
    await P2.fill('#theme-code', JSON.stringify({ format: 'rp-sns-theme', version: 1, theme: { type: {}, shape: { round: 133 } } }));
    await P2.click('[data-act="theme-code-load"]');
    await P2.waitForFunction(() => document.querySelector('output[data-for="r-round"]') && document.querySelector('output[data-for="r-round"]').textContent === '130%');
    check('테마 코드 불러오기: 10 단위로(133 → 130%)', (await radii(P2)).round === '1.3');
    await P2.fill('#theme-code', JSON.stringify({ format: 'rp-sns-theme', version: 1, theme: { type: {} } }));
    await P2.click('[data-act="theme-code-load"]');
    await P2.waitForFunction(() => document.querySelector('output[data-for="r-round"]').textContent === '100%');
    check('모서리가 없는 예전 테마 코드는 100%', (await radii(P2)).round === '1');
    await P2.click('[data-act="theme-revert"]');

    // 휴대폰 폭: 꾸미기 화면 미리 보기가 넘치지 않음
    const M = await open(tA, { width: 390, height: 844 });
    await M.evaluate(() => { location.hash = '#/theme'; });
    await M.waitForSelector('.shape-sample');
    await M.$eval('.shape-sample', e => e.scrollIntoView());
    check('휴대폰: 가로로 넘치지 않음', !(await M.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
    await M.screenshot({ path: SHOTS + '/round-2-mobile.png' });
    check('스크립트 오류 없음', errors.length === 0, errors);
    await b.close();
    code = results.every(Boolean) ? 0 : 1;
  } catch (e) {
    console.error(e);
  } finally {
    cleanPlugins();
    spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER });
  }
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(code);
})();
