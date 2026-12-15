// TRPG 시트 화면(리치): 기타 기능 → TRPG 시트(구분 탭, 멤버 시트, 내 시트 만들기·고치기), 글쓰기 칸의 [팔레트],
// 자동봇 판정이 답글로, :HP-1로 바뀐 값이 상대의 시트 화면에도 바로
// 예제 플러그인을 plugins/에 넣어 묶고 빈 DB로 띄운 뒤 돌리고, 끝나면 다시 비웁니다: node ui-trpg.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execSync, spawnSync } = require('child_process');
const BASE = 'http://127.0.0.1:8787/';
const WORKER = '/home/claude/rp-cf/worker';
const PDIR = path.join(WORKER, 'plugins');
const SHOTS = __dirname + '/shots';
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };
const txt = (p, sel) => p.evaluate(s => { const e = document.querySelector(s); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; }, sel);

(async () => {
  cleanPlugins();
  fs.cpSync('/home/claude/lychee-plugins/plugins/trpg-sheet', path.join(PDIR, 'trpg-sheet'), { recursive: true });
  const bld = spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  if (bld.status !== 0) { console.log(bld.stderr); process.exit(1); }
  execSync('bash ' + __dirname + '/reset.sh', { stdio: 'ignore' });
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' });
  const AU = (await api('apiSaveAu', tA, { name: '크툴루 AU' })).id;
  await api('apiSaveAuProfile', tA, AU, { name: '탐사자 로타르', avatarUrl: '', color: '' });

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const mk = async (tok, vp) => {
    const c = await b.newContext({ viewport: vp });
    await c.addInitScript(t => { localStorage.setItem('rp.token', t); localStorage.setItem('rp.homeAu', 'all'); }, tok);
    const p = await c.newPage();
    p.on('pageerror', e => errors.push(String(e)));
    p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    return p;
  };
  const A = await mk(tA, { width: 1200, height: 900 });
  const B = await mk(tB, { width: 400, height: 860 });

  // ── 1. 기타 기능 → TRPG 시트 ──
  await A.goto(BASE + '#/extras'); await A.waitForSelector('[data-nav="x:trpg-sheet:sheets"]');
  check('기타 기능에 TRPG 시트(주사위 아이콘)', /TRPG 시트/.test(await txt(A, '[data-nav="x:trpg-sheet:sheets"]')) && !!(await A.$('[data-nav="x:trpg-sheet:sheets"] use[href="#i-dice"]')));
  await A.click('[data-nav="x:trpg-sheet:sheets"]');
  await A.waitForSelector('.ts-card');
  check('구분 탭(기본 구분·크툴루 AU)과 멤버 카드(내 카드가 맨 위)', JSON.stringify(await A.$$eval('.ts-au', bs => bs.map(x => x.textContent))) === JSON.stringify(['기본 구분', '크툴루 AU']) &&
    /로타르/.test(await txt(A, '.ts-card:first-child .ts-card-head')) && (await A.$$('.ts-card')).length === 2);
  check('시트가 없으면 [시트 만들기]', /아직 이 구분의 시트가 없습니다/.test(await txt(A, '.ts-card:first-child')) && (await txt(A, '.ts-card:first-child [data-ts="edit"]')) === '시트 만들기');
  await A.click('.ts-card:first-child [data-ts="edit"]');
  await A.waitForSelector('.ts-form');
  await A.fill('.ts-form [name="items"]', '근력 60\n민첩\nHP 12/15');
  check('스탯을 적는 동안 줄마다 검사', /2째 줄: ‘이름 값’/.test(await txt(A, '.ts-parse')));
  await A.fill('.ts-form [name="items"]', '근력 60\n민첩: 55\nHP 12/15\nSAN=50/99');
  check('형식: 이름 값 · 이름: 값 · 이름=값 · 값/최대', (await txt(A, '.ts-parse')) === '스탯 4개');
  await A.fill('.ts-form [name="palette"]', '[1d100<={근력}] 근력 판정\n[CC<={민첩}] 회피\n:HP-1');
  await A.click('.ts-form [type="submit"]');
  await A.waitForSelector('.ts-card:first-child .ts-stats');
  const stats = await A.$$eval('.ts-card:first-child .ts-stat', els => els.map(e => e.querySelector('dt').textContent + '=' + e.querySelector('dd').textContent));
  check('저장하면 스탯 칸(값/최대)과 팔레트 줄 수', JSON.stringify(stats) === JSON.stringify(['근력=60', '민첩=55', 'HP=12/15', 'SAN=50/99']) && /채팅 팔레트 3줄/.test(await txt(A, '.ts-card:first-child .ts-pal-box summary')), stats);
  await A.screenshot({ path: SHOTS + '/trpg-sheets.png' });
  // 구분 탭
  await A.click(`.ts-au[data-ts-au="${AU}"]`);
  await A.waitForFunction(au => /\/sheets\/(\d+)$/.test(location.hash) && location.hash.endsWith('/' + au), AU);
  await A.waitForSelector('.ts-card');
  check('구분 탭: 그 구분 이름의 카드, 시트가 없으면 기본 구분 시트로 판정한다는 안내', /탐사자 로타르/.test(await txt(A, '.ts-card:first-child .ts-card-head')) && /없으면 기본 구분 시트로 판정합니다/.test(await txt(A, '.ts-card:first-child')));
  await A.click('.ts-card:first-child [data-ts="edit"]');
  await A.waitForSelector('[data-ts="copy-base"]');
  await A.click('[data-ts="copy-base"]');
  check('기본 구분 시트를 불러와 시작', (await A.$eval('.ts-form [name="items"]', t => t.value)) === '근력 60\n민첩 55\nHP 12/15\nSAN 50/99');
  await A.keyboard.press('Escape');

  // ── 2. 글쓰기 칸의 [팔레트] ──
  const H = '.composer[data-key="home"]';
  await A.goto(BASE); await A.waitForSelector(`${H} textarea`);
  const tool = `${H} .pl-tool`;
  check('글쓰기 칸에 [팔레트]', (await txt(A, tool)) === '팔레트');
  await A.click(tool);
  await A.waitForSelector(`${H} .ts-pop .ts-pop-list button`);
  check('팔레트: 내 시트의 명령과 스탯', JSON.stringify(await A.$$eval(`${H} .ts-pop-list button`, bs => bs.map(x => x.textContent))) === JSON.stringify(['[1d100<={근력}] 근력 판정', '[CC<={민첩}] 회피', ':HP-1']) &&
    (await A.$$(`${H} .ts-pop-vars button`)).length === 4);
  await A.screenshot({ path: SHOTS + '/trpg-palette.png' });
  await A.click(`${H} .ts-pop-list button[data-ts-line="0"]`);
  check('누르면 @봇을 붙여 넣고 닫힘', (await A.$eval(`${H} textarea`, t => t.value)) === '@bot [1d100<={근력}] 근력 판정' && !(await A.$(`${H} .ts-pop`)));
  await A.click(tool);
  await A.waitForSelector(`${H} .ts-pop-vars button`);
  await A.click(`${H} .ts-pop-vars button[data-ts-var="HP"]`);
  check('스탯을 누르면 {이름}을 넣음(팔레트는 열린 채)', (await A.$eval(`${H} textarea`, t => t.value)) === '@bot [1d100<={근력}] 근력 판정{HP}' && !!(await A.$(`${H} .ts-pop`)));
  await A.keyboard.press('Escape');
  check('Esc로 닫힘', !(await A.$(`${H} .ts-pop`)));
  await A.fill(`${H} textarea`, '@bot 문을 밀어 본다 [1d100<={근력}]');
  await A.click(`${H} [type=submit]`);
  await A.waitForFunction(() => Array.from(document.querySelectorAll('#feed .post')).some(p => /1d100<=근력\(60\) → \d+ →/.test(p.textContent)), null, { timeout: 10000 });
  check('자동봇이 시트 값으로 판정한 답글', true);

  // ── 3. 상대: 시트 화면이 바로 바뀜 ──
  await B.goto(BASE + '#/x/trpg-sheet/sheets/0'); await B.reload();
  await B.waitForSelector('.ts-card .ts-stats');
  check('상대도 내 시트를 봄(고치기 단추는 자기 카드에만)', /HP\s*12\/15/.test(await txt(B, '.ts-list')) && (await B.$$('[data-ts="edit"]')).length === 1);
  await A.fill(`${H} textarea`, '@bot 계단에서 굴렀다 :HP-3');
  await A.click(`${H} [type=submit]`);
  await A.waitForFunction(() => Array.from(document.querySelectorAll('#feed .post')).some(p => /HP 12\/15 → 9\/15/.test(p.textContent)), null, { timeout: 10000 });
  await B.waitForFunction(() => /HP\s*9\/15/.test(document.querySelector('.ts-list').textContent), null, { timeout: 15000 });
  check(':HP-3 → 상대의 시트 화면에도 바로 9/15', true);
  await B.screenshot({ path: SHOTS + '/trpg-sheets-mobile.png' });
  const over = await B.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('휴대폰 폭: 옆으로 넘치지 않음', over <= 0, over);
  // 상대는 시트가 없어 팔레트에 안내
  // 휴대폰: 새 글 창의 글쓰기 칸
  await B.goto(BASE); await B.waitForSelector('.tab-write[data-act="compose"]');
  await B.click('.tab-write[data-act="compose"]');
  const M = '#modal .composer';
  await B.waitForSelector(`${M} .pl-tool`);
  await B.click(`${M} .pl-tool`);
  await B.waitForSelector(`${M} .ts-pop [data-ts-pop="sheet"]`); // 불러오는 중… 다음
  check('시트가 없으면 팔레트에 안내와 [시트 보기]', /아직 시트가 없습니다/.test(await txt(B, `${M} .ts-pop`)) && !!(await B.$(`${M} [data-ts-pop="sheet"]`)));
  await B.focus(`${M} textarea`);
  await B.keyboard.press('Escape');
  check('새 글 창에서 Esc는 팔레트만 닫음', !(await B.$(`${M} .ts-pop`)) && !!(await B.$(M)));
  await B.click(`${M} .pl-tool`);
  await B.waitForSelector(`${M} [data-ts-pop="sheet"]`);
  await B.click(`${M} [data-ts-pop="sheet"]`);
  await B.waitForSelector('.ts-page');
  check('[시트 보기] → 창을 닫고 TRPG 시트 화면', /#\/x\/trpg-sheet\/sheets/.test(B.url()) && !(await B.isVisible('#modal .composer')));

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  cleanPlugins();
  spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER });
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); try { cleanPlugins(); spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER }); } catch (x) { /* noop */ } process.exit(1); });
