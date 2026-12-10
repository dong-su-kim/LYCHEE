// 플러그인 새 판 표시(리치): apiPluginUpdates, 플러그인 화면의 '새 버전'·[업데이트](설정형)·Actions 안내(코드형),
// 카탈로그 목록의 '새 버전 있음', 파일로 올린 설정형도 카탈로그 주소로 업데이트
// node ui-plugin-updates.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { execSync, spawnSync } = require('child_process');
const BASE = 'http://127.0.0.1:8787/';
const WORKER = '/home/claude/rp-cf/worker';
const PDIR = path.join(WORKER, 'plugins');
const CAT_DIR = '/tmp/lychee-cat-ui';
const SHOTS = __dirname + '/shots';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };
const bump = (id, v) => {
  const f = path.join(CAT_DIR, 'plugins', id, 'plugin.json');
  const m = JSON.parse(fs.readFileSync(f, 'utf8'));
  m.version = v;
  fs.writeFileSync(f, JSON.stringify(m, null, 2));
  const idx = JSON.parse(fs.readFileSync(path.join(CAT_DIR, 'index.json'), 'utf8'));
  idx.plugins.find(x => x.id === id).version = v;
  fs.writeFileSync(path.join(CAT_DIR, 'index.json'), JSON.stringify(idx));
};

(async () => {
  fs.rmSync(CAT_DIR, { recursive: true, force: true });
  fs.cpSync('/home/claude/lychee-plugins', CAT_DIR, { recursive: true });
  const srv = http.createServer((req, res) => {
    const f = path.join(CAT_DIR, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, ''));
    if (!f.startsWith(CAT_DIR) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(fs.readFileSync(f));
  });
  await new Promise(r => srv.listen(8795, '127.0.0.1', r));
  const CAT = 'http://127.0.0.1:8795/index.json';
  cleanPlugins();
  fs.cpSync('/home/claude/lychee-plugins/plugins/dday', path.join(PDIR, 'dday'), { recursive: true });
  const DV = JSON.parse(fs.readFileSync(path.join(PDIR, 'dday', 'plugin.json'), 'utf8')).version; // 설치한 디데이 판
  const DVre = DV.replace(/\./g, '\\.');
  const bld = spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  if (bld.status !== 0) { console.log(bld.stderr); process.exit(1); }
  execSync('bash ' + __dirname + '/reset.sh', { stdio: 'ignore' });
  const tA = await signup('lothar', 'pw-lothar-1');
  await signup('elena', 'pw-elena-1');
  await api('apiPluginSetCatalog', tA, CAT);
  await api('apiPluginInstall', tA, { url: 'http://127.0.0.1:8795/plugins/trpg-dice/plugin.json' });
  await api('apiPluginInstall', tA, { text: fs.readFileSync(path.join(CAT_DIR, 'plugins/lychee-themes/plugin.json'), 'utf8') });

  let u = await api('apiPluginUpdates', tA);
  check('새 판이 없으면 빈 목록', u.catalog === CAT && u.updates.length === 0, u);
  bump('dday', '2.0.0');
  bump('trpg-dice', '1.10.0');
  bump('lychee-themes', '1.0.0-beta'); // 숫자가 아닌 판: 다르면 새 판으로
  u = await api('apiPluginUpdates', tA);
  const by = Object.fromEntries(u.updates.map(x => [x.id, x]));
  check('새 판 찾기(코드형·설정형, 1.10.0 > 1.0.0)', by.dday && by.dday.kind === 'code' && by.dday.installed === DV && by.dday.latest === '2.0.0' && by['trpg-dice'] && by['trpg-dice'].latest === '1.10.0' && by['lychee-themes'], u);
  bump('dday', '0.9.0');
  check('카탈로그 판이 더 낮으면 새 판 아님', !(await api('apiPluginUpdates', tA)).updates.some(x => x.id === 'dday'));
  bump('dday', '2.0.0');

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const c = await b.newContext({ viewport: { width: 1200, height: 900 } });
  await c.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const A = await c.newPage();
  A.on('pageerror', e => errors.push(String(e)));
  A.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await A.goto(BASE + '#/plugins'); await A.reload();
  await A.waitForSelector('.pl-update-sum');
  check('플러그인 화면: 새 버전이 있는 플러그인 수', /3개/.test(await A.textContent('.pl-update-sum')));
  check('코드형: 새 버전과 Actions 안내(단추 없음)', /새 버전 2\.0\.0/.test(await A.textContent('[data-pl="dday"] .pl-update')) && new RegExp('지금 ' + DVre).test(await A.textContent('[data-pl="dday"] .pl-update')) && /플러그인 모두 업데이트/.test(await A.textContent('[data-pl="dday"] .pl-update')) && !(await A.$('[data-pl="dday"] [data-pl-update]')));
  await A.screenshot({ path: SHOTS + '/pl-updates.png', fullPage: true });
  await A.click('[data-pl="trpg-dice"] [data-pl-update]');
  await A.waitForFunction(() => /2개/.test((document.querySelector('.pl-update-sum') || {}).textContent || ''));
  check('설정형: [업데이트]로 바로 새 판', !(await A.$('[data-pl="trpg-dice"] .pl-update')) && /1\.10\.0/.test(await A.textContent('[data-pl="trpg-dice"] .pl-ver')));
  await A.click('[data-pl="lychee-themes"] [data-pl-update]');
  await A.waitForFunction(() => /1개/.test((document.querySelector('.pl-update-sum') || {}).textContent || ''));
  const lst = await api('apiPlugins', tA);
  check('파일로 올린 설정형도 카탈로그 주소로 업데이트(이후 다시 받기 가능)', lst.data.find(x => x.id === 'lychee-themes').version === '1.0.0-beta' && /lychee-themes\/plugin\.json$/.test(lst.data.find(x => x.id === 'lychee-themes').src));
  await A.click('[data-pl-cat-load]');
  await A.waitForSelector('[data-pl-cat="dday"]');
  check('카탈로그 목록: 설치한 판과 새 버전 있음', new RegExp('설치됨\\(지금 ' + DVre + '\\) · 새 버전 있음').test(await A.textContent('[data-pl-cat="dday"]')) && /^설치됨$/.test((await A.textContent('[data-pl-cat="trpg-dice"] .pl-acts')).trim()));
  // 기타 기능과 설정 목록은 같은 모양
  await A.goto(BASE + '#/extras'); await A.reload(); await A.waitForSelector('.extras-page .set-list button');
  const ex = await A.$eval('.extras-page .set-list button', e => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return [Math.round(r.left), Math.round(r.width), s.paddingLeft, s.paddingTop]; });
  await A.goto(BASE + '#/settings'); await A.reload(); await A.waitForSelector('.set-list button');
  const st = await A.$eval('.set-list button', e => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return [Math.round(r.left), Math.round(r.width), s.paddingLeft, s.paddingTop]; });
  check('기타 기능 목록은 설정 목록과 같은 자리·여백', JSON.stringify(ex) === JSON.stringify(st), [ex, st]);
  check('오류 없음', errors.length === 0, errors);
  await b.close();
  srv.close();
  cleanPlugins();
  spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER });
  fs.rmSync(CAT_DIR, { recursive: true, force: true });
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); try { cleanPlugins(); spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER }); } catch (x) { /* noop */ } process.exit(1); });
