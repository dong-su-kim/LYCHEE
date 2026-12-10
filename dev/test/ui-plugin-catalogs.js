// 카탈로그 여러 개(리치): 설정에서 추가·삭제·순서 바꾸기, GitHub 저장소 주소 받기, 모음별 목록,
// 다른 카탈로그의 코드형은 [플러그인 설치]에 넣을 주소, 받지 못한 카탈로그는 그것만 오류, 새 버전 확인도 모든 카탈로그에서
// node ui-plugin-catalogs.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { execSync, spawnSync } = require('child_process');
const BASE = 'http://127.0.0.1:8787/';
const WORKER = '/home/claude/rp-cf/worker';
const PDIR = path.join(WORKER, 'plugins');
const SHOTS = __dirname + '/shots';
const A_DIR = '/tmp/lychee-cat-a', B_DIR = '/tmp/lychee-cat-b';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const fails = async (fn, ...args) => { try { await api(fn, ...args); return ''; } catch (e) { return e.message; } };
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };
const serve = (dir, port) => new Promise(r => {
  const srv = http.createServer((req, res) => {
    const f = path.join(dir, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, ''));
    if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(fs.readFileSync(f));
  });
  srv.listen(port, '127.0.0.1', () => r(srv));
});
const write = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v)); };

(async () => {
  // 카탈로그 A: 리치 플러그인 모음 사본, 카탈로그 B: 작은 모음(설정형 하나, 코드형 하나)
  fs.rmSync(A_DIR, { recursive: true, force: true });
  fs.cpSync('/home/claude/lychee-plugins', A_DIR, { recursive: true });
  fs.rmSync(B_DIR, { recursive: true, force: true });
  const dice = v => ({ lychee: 1, id: 'my-dice', name: '내 주사위', version: v, kind: 'data', bot: { macros: [{ name: '행운', roll: '1d6' }] } });
  write(B_DIR + '/plugins/my-dice/plugin.json', dice('1.0.0'));
  write(B_DIR + '/plugins/my-code/plugin.json', { lychee: 1, id: 'my-code', name: '내 코드 플러그인', version: '1.0.0', kind: 'code', client: 'client.js' });
  const bIndex = v => ({ lychee: 1, name: '두 번째 모음', plugins: [
    { id: 'my-dice', name: '내 주사위', version: v, kind: 'data', path: 'plugins/my-dice' },
    { id: 'my-code', name: '내 코드 플러그인', version: '1.0.0', kind: 'code', path: 'plugins/my-code' },
  ] });
  write(B_DIR + '/index.json', bIndex('1.0.0'));
  const sa = await serve(A_DIR, 8794), sb = await serve(B_DIR, 8793);
  const CA = 'http://127.0.0.1:8794/index.json', CB = 'http://127.0.0.1:8793/index.json', CDEAD = 'http://127.0.0.1:8792/index.json';
  cleanPlugins();
  spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER });
  execSync('bash ' + __dirname + '/reset.sh', { stdio: 'ignore' });
  const tA = await signup('lothar', 'pw-lothar-1');
  await signup('elena', 'pw-elena-1');

  // ── 1. 서버 ──
  let l = await api('apiPlugins', tA);
  check('처음: 기본값(여기서는 없음)', JSON.stringify(l.catalogs) === '[]' && l.catalogCustom === false);
  l = await api('apiPluginSetCatalogs', tA, ['https://github.com/dong-su-kim/LYCHEE-PLUGIN', 'https://github.com/dong-su-kim/LYCHEE-PLUGIN/', 'https://github.com/a/b/tree/dev/cat']);
  check('GitHub 저장소·폴더 주소를 index.json 주소로(같은 주소는 한 번)', JSON.stringify(l.catalogs) === JSON.stringify(['https://raw.githubusercontent.com/dong-su-kim/LYCHEE-PLUGIN/HEAD/index.json', 'https://raw.githubusercontent.com/a/b/dev/cat/index.json']) && l.catalogCustom === true, l.catalogs);
  check('https가 아니면 거절', /https/.test(await fails('apiPluginSetCatalogs', tA, ['http://example.com/index.json'])));
  check('10개까지', /10개까지/.test(await fails('apiPluginSetCatalogs', tA, Array.from({ length: 11 }, (_, i) => `https://x${i}.example/index.json`))));
  l = await api('apiPluginSetCatalogs', tA, [CA, CB, CDEAD]);
  const cat = await api('apiPluginCatalog', tA);
  check('카탈로그별 목록(이름·주소)', cat.catalogs.length === 3 && cat.catalogs[0].name === '리치 플러그인 모음' && cat.catalogs[1].name === '두 번째 모음' && cat.catalogs[1].plugins.length === 2, cat.catalogs.map(x => x.name));
  check('받지 못한 카탈로그는 그것만 오류', !!cat.catalogs[2].error && !cat.catalogs[0].error && cat.catalogs[2].plugins.length === 0);
  const mc = cat.catalogs[1].plugins.find(x => x.id === 'my-code');
  check('다른 카탈로그의 코드형: 설치에 넣을 폴더 주소', mc.folder === 'http://127.0.0.1:8793/plugins/my-code/' && mc.byId === false && mc.from === CB, mc);
  check('예전 화면용 값도(첫 카탈로그 이름, 모든 플러그인)', cat.catalog === CA && cat.name === '리치 플러그인 모음' && cat.plugins.some(x => x.id === 'my-dice') && cat.plugins.some(x => x.id === 'dday'));
  await api('apiPluginInstall', tA, { url: 'http://127.0.0.1:8793/plugins/my-dice/plugin.json' });
  write(B_DIR + '/plugins/my-dice/plugin.json', dice('1.2.0'));
  write(B_DIR + '/index.json', bIndex('1.2.0'));
  const up = await api('apiPluginUpdates', tA);
  check('새 버전 확인도 모든 카탈로그에서(받지 못한 카탈로그는 알림만)', up.updates.some(x => x.id === 'my-dice' && x.latest === '1.2.0') && /8792/.test(up.error), up);
  l = await api('apiPluginSetCatalog', tA, CB);
  check('예전 방식(한 개로 바꾸기)도 동작', JSON.stringify(l.catalogs) === JSON.stringify([CB]) && l.catalog === CB);
  l = await api('apiPluginSetCatalogs', tA, null);
  check('기본값으로 되돌리기', JSON.stringify(l.catalogs) === '[]' && l.catalogCustom === false);
  await api('apiPluginRemove', tA, 'my-dice'); // 화면에서 다시 설치해 보려고

  // ── 2. 화면 ──
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const c = await b.newContext({ viewport: { width: 1200, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await c.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const A = await c.newPage();
  A.on('pageerror', e => errors.push(String(e)));
  A.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await A.goto(BASE + '#/plugins'); await A.reload();
  await A.waitForSelector('#pl-cat-form');
  check('카탈로그가 없으면 안내', /카탈로그 주소가 없습니다/.test(await A.textContent('#pl-cat')) && (await A.$$('.pl-cat-list li')).length === 0);
  for (const u of [CA, CB]) {
    await A.fill('#pl-cat-form [name=url]', u);
    await A.click('#pl-cat-form [type=submit]');
    await A.waitForFunction(n => document.querySelectorAll('.pl-cat-list li').length === n, u === CA ? 1 : 2);
  }
  check('카탈로그 추가(입력칸은 비워짐)', JSON.stringify(await A.$$eval('.pl-cat-list .pl-cat-url', e => e.map(x => x.textContent))) === JSON.stringify([CA, CB]) && (await A.inputValue('#pl-cat-form [name=url]')) === '');
  await A.fill('#pl-cat-form [name=url]', 'ftp://nope');
  await A.click('#pl-cat-form [type=submit]');
  await A.waitForFunction(() => /https/.test(document.querySelector('#pl-cat-err').textContent));
  check('잘못된 주소는 오류(목록은 그대로)', (await A.$$('.pl-cat-list li')).length === 2);
  await A.click('[data-cat-up="1"]');
  await A.waitForFunction(cb => document.querySelector('.pl-cat-list .pl-cat-url').textContent === cb, CB);
  check('순서 바꾸기(위로)', true);
  await A.click('[data-pl-cat-load]');
  await A.waitForSelector('.pl-cat-group');
  check('모음별로 목록, 이름도 표시', JSON.stringify(await A.$$eval('.pl-cat-group h4', e => e.map(x => x.firstChild.textContent))) === JSON.stringify(['두 번째 모음', '리치 플러그인 모음']) && /두 번째 모음/.test(await A.textContent('.pl-cat-list li:first-child')));
  check('다른 카탈로그의 코드형: [플러그인 설치]에 넣을 카탈로그 주소#id와 복사', /http:\/\/127\.0\.0\.1:8793\/index\.json#my-code/.test(await A.textContent('[data-pl-cat="my-code"] .pl-folder')) && !!(await A.$('[data-pl-cat="my-code"] [data-copy]')));
  await A.click('[data-pl-cat="my-code"] [data-copy]');
  await A.waitForSelector('.toast');
  check('주소 복사', (await A.evaluate(() => navigator.clipboard.readText())) === 'http://127.0.0.1:8793/index.json#my-code');
  await A.screenshot({ path: SHOTS + '/pl-catalogs.png', fullPage: true });
  await A.setViewportSize({ width: 390, height: 844 });
  await A.evaluate(() => document.querySelector('#pl-cat-form').scrollIntoView({ block: 'center' }));
  await A.waitForTimeout(4000); // 복사 알림이 사라진 뒤
  await A.screenshot({ path: SHOTS + '/pl-catalogs-mobile.png' });
  await A.setViewportSize({ width: 1200, height: 900 });
  await A.click('[data-pl-cat="my-dice"] [data-pl-cat-install]');
  await A.waitForSelector('[data-pl="my-dice"]');
  check('다른 카탈로그에서도 설정형 설치', (await api('apiPlugins', tA)).data.some(x => x.id === 'my-dice'));
  await A.click('[data-cat-del="0"]');
  await A.click('.confirm [data-c="1"]');
  await A.waitForFunction(() => document.querySelectorAll('.pl-cat-list li').length === 1);
  check('카탈로그 빼기(설치한 플러그인은 그대로)', JSON.stringify(await A.$$eval('.pl-cat-list .pl-cat-url', e => e.map(x => x.textContent))) === JSON.stringify([CA]) && (await api('apiPlugins', tA)).data.some(x => x.id === 'my-dice'));
  check('오류 없음', errors.length === 0, errors);
  await b.close();
  sa.close(); sb.close();
  cleanPlugins();
  spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER });
  fs.rmSync(A_DIR, { recursive: true, force: true });
  fs.rmSync(B_DIR, { recursive: true, force: true });
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); try { cleanPlugins(); spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER }); } catch (x) { /* noop */ } process.exit(1); });
