// 콕 찌르기 플러그인 화면(리치): 기타 기능 숫자, 찌르기·되찌르기·지우기, 상대 화면에 바로 반영(onChange),
// 프로필 단추로 바로 찌르기(run·show), 사이트를 열 때 밀린 콕 찌르기 알려 주기
// 플러그인을 plugins/에 넣어 묶고 빈 DB로 띄운 뒤 돌리고, 끝나면 다시 비웁니다: node ui-poke.js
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
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };
const toastIs = (p, re, timeout) => p.waitForFunction(src => { const t = document.querySelector('#toast'); return t && !t.hidden && new RegExp(src).test(t.textContent); }, re.source, { timeout: timeout || 8000 }).then(() => true, () => false);
const toastText = p => p.evaluate(() => { const t = document.querySelector('#toast'); return t && !t.hidden ? t.textContent : ''; });
const badge = (p, sel) => p.evaluate(s => { const b = document.querySelector(s); return b && !b.hidden ? b.textContent : ''; }, sel);

(async () => {
  cleanPlugins();
  fs.cpSync('/home/claude/lychee-plugins/plugins/poke', path.join(PDIR, 'poke'), { recursive: true });
  const bld = spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  if (bld.status !== 0) { console.log(bld.stderr); process.exit(1); }
  execSync('bash ' + __dirname + '/reset.sh', { stdio: 'ignore' });

  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' });
  const AU = (await api('apiSaveAu', tA, { name: '제국 AU', chat: false })).id;
  await api('apiSaveAuProfile', tA, AU, { name: '로타르 폰 데어 라우에' });

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const csp = [];
  const mk = async (tok, vp) => {
    const c = await b.newContext({ viewport: vp });
    await c.addInitScript(t => { try { localStorage.setItem('rp.token', t); } catch (e) { /* 빈 페이지 */ } }, tok);
    const p = await c.newPage();
    p.on('pageerror', e => errors.push(String(e)));
    p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) { errors.push(m.text()); if (/Content Security Policy/.test(m.text())) csp.push(m.text()); } });
    return p;
  };
  const A = await mk(tA, { width: 1200, height: 900 });
  const B = await mk(tB, { width: 400, height: 860 });
  await A.goto(BASE); await A.waitForSelector('#feed');
  await B.goto(BASE); await B.waitForSelector('#feed');

  // ── 1. 기타 기능 목록 ──
  await A.click('#rail-plugins [data-nav="extras"]');
  await A.waitForSelector('.extras-page [data-nav="x:poke:list"]');
  check('기타 기능에 [콕 찌르기](손가락 아이콘, 설명), 받은 것이 없으면 숫자 없음',
    /멤버를 콕 찔러 부르기/.test(await A.textContent('.extras-page [data-nav="x:poke:list"]')) &&
    (await A.getAttribute('.extras-page [data-nav="x:poke:list"] svg use', 'href')) === '#i-poke' &&
    (await badge(A, '.extras-page [data-nav="x:poke:list"] .badge')) === '' && (await badge(A, '#rail-plugins .badge')) === '');
  await A.click('.extras-page [data-nav="x:poke:list"]');
  await A.waitForSelector('.pk-page .pk-row');
  check('콕 찌르기 화면: 주소·제목, 나를 뺀 멤버, 구분 고르기', /#\/x\/poke\/list$/.test(A.url()) && (await A.textContent('#view-title')) === '콕 찌르기' &&
    (await A.$$('.pk-row')).length === 1 && /엘레나/.test(await A.textContent('.pk-row .pk-main b')) && !!(await A.$('.pk-au select')), A.url());

  // ── 2. 찌르기 → 상대 화면 ──
  await A.selectOption('.pk-au select', String(AU));
  await A.click('.pk-row [data-pk="poke"]');
  check('찌르면 안내 띠', await toastIs(A, /엘레나 님을 콕 찔렀습니다/));
  await A.waitForSelector('.pk-row .pk-acts button[disabled]');
  check('찌른 뒤: 기다리는 중(누를 수 없음)', /기다리는 중/.test(await A.textContent('.pk-row .pk-acts')) && /방금 콕 찔렀습니다/.test(await A.textContent('.pk-row .pk-main small')));
  check('상대 화면(어디에 있든)에 안내 띠: 구분 이름과 그 구분의 이름', await toastIs(B, /^\[제국 AU\] 로타르 폰 데어 라우에 님이 콕 찔렀습니다\.$/));
  await B.waitForFunction(() => { const x = document.querySelector('.tabbar .nav[data-nav="more"] .badge'); return x && !x.hidden; });
  check('휴대폰: [더보기]에 숫자 1', (await badge(B, '.tabbar .nav[data-nav="more"] .badge')) === '1');
  await B.click('.tabbar [data-nav="more"]');
  await B.waitForSelector('.menu-list [data-nav="extras"]');
  check('더보기 → [기타 기능]에 숫자 1', (await badge(B, '.menu-list [data-nav="extras"] .badge')) === '1');
  await B.click('.menu-list [data-nav="extras"]');
  await B.waitForSelector('.extras-page [data-nav="x:poke:list"]');
  check('기타 기능 목록의 [콕 찌르기]에 숫자 1', (await badge(B, '.extras-page [data-nav="x:poke:list"] .badge')) === '1');
  await B.screenshot({ path: SHOTS + '/poke-extras-mobile.png' });
  await B.click('.extras-page [data-nav="x:poke:list"]');
  await B.waitForSelector('.pk-row.is-got');
  check('받은 콕 찌르기: 누가(그 구분의 이름), 어느 구분, 언제', /로타르 폰 데어 라우에 님이 콕 찔렀습니다/.test(await B.textContent('.pk-row.is-got b')) &&
    /제국 AU · 방금/.test(await B.textContent('.pk-row.is-got small')) && (await B.$$('.pk-sec')).length === 1 && (await B.textContent('.pk-count')) === '1');
  await B.screenshot({ path: SHOTS + '/poke-got-mobile.png' });

  // ── 3. 되찌르기 → 찌른 사람 화면이 바로 바뀜 ──
  await B.click('.pk-row.is-got [data-pk="back"]');
  check('되찌르기 안내(그 구분의 이름으로)', await toastIs(B, /로타르 폰 데어 라우에 님을 되찔렀습니다/));
  await B.waitForFunction(() => !document.querySelector('.pk-row.is-got'));
  await B.waitForFunction(() => { const x = document.querySelector('.tabbar .nav[data-nav="more"] .badge'); return x && x.hidden; });
  check('되찌른 뒤: 받은 칸 사라지고 기다리는 중, 숫자 사라짐', /기다리는 중/.test(await B.textContent('.pk-row .pk-acts')));
  await A.waitForSelector('.pk-row.is-got', { timeout: 8000 });
  check('찌른 사람 화면: 바로 다시 그려 "되찔렀습니다 · 2번째"', /엘레나 님이 되찔렀습니다/.test(await A.textContent('.pk-row.is-got b')) && /2번째 주고받는 중/.test(await A.textContent('.pk-row.is-got small')));
  await A.waitForTimeout(400);
  check('콕 찌르기 화면을 보고 있으면 안내 띠는 띄우지 않음', !/되찔렀습니다\.$/.test(await toastText(A)), await toastText(A));
  check('왼쪽 메뉴 [기타 기능]에 숫자 1', (await badge(A, '#rail-plugins .badge')) === '1');
  await A.screenshot({ path: SHOTS + '/poke-got-desktop.png' });

  // ── 4. 지우기 ──
  await A.click('.pk-row.is-got [data-pk="clear"]');
  await A.waitForSelector('#modal .confirm');
  check('지우기 확인 창(상대에게 알리지 않음)', /엘레나 님의 콕 찌르기를 지울까요\? 상대에게는 알리지 않습니다/.test(await A.textContent('#modal .confirm p')));
  await A.click('#modal [data-c="1"]');
  await A.waitForFunction(() => !document.querySelector('.pk-row.is-got'));
  check('지운 뒤: 다시 찌를 수 있고, 지금까지 횟수, 숫자 사라짐', !!(await A.$('.pk-row [data-pk="poke"]')) && /지금까지 2번 찔렀습니다/.test(await A.textContent('.pk-row .pk-main small')) && (await badge(A, '#rail-plugins .badge')) === '');
  await B.waitForFunction(() => document.querySelector('.pk-row [data-pk="poke"]'), null, { timeout: 8000 });
  check('상대 화면도 다시 찌를 수 있게 바뀜', !!(await B.$('.pk-row [data-pk="poke"]')));

  // ── 5. 프로필 단추로 바로 찌르기, 사이트를 열 때 알려 주기 ──
  await A.goto('about:blank');
  await B.goto(BASE + '#/user/2'); await B.reload();
  await B.waitForSelector('.p-tabs');
  check('내 프로필에는 [콕 찌르기] 없음(show)', !(await B.$('.p-tabs .p-tab-run')));
  await B.goto(BASE + '#/user/1'); await B.reload();
  await B.waitForSelector('.p-tabs .p-tab-run');
  check('다른 사람 프로필 탭 줄에 [콕 찌르기](화살표 대신 손가락 아이콘)', (await B.textContent('.p-tabs .p-tab-run')).trim() === '콕 찌르기' && (await B.getAttribute('.p-tabs .p-tab-run svg use', 'href')) === '#i-poke');
  await B.screenshot({ path: SHOTS + '/poke-profile-mobile.png' });
  await B.click('.p-tabs .p-tab-run');
  check('누르면 화면을 바꾸지 않고 바로 찌름', await toastIs(B, /로타르 님을 콕 찔렀습니다/) && /#\/user\/1$/.test(B.url()), B.url());
  await B.waitForTimeout(300);
  await B.click('.p-tabs .p-tab-run');
  check('다시 누르면 기다리라는 안내', await toastIs(B, /이미 콕 찔렀습니다\. 로타르 님이 되찌를 때까지 기다려 주세요/));
  await A.goto(BASE); await A.waitForSelector('#feed');
  check('사이트를 열면 밀린 콕 찌르기 안내', await toastIs(A, /^엘레나 님이 콕 찔렀습니다\.$/), await toastText(A));
  check('열자마자 [기타 기능]에 숫자', (await badge(A, '#rail-plugins .badge')) === '1');
  await A.reload(); await A.waitForSelector('#feed');
  await A.waitForTimeout(1500);
  check('한 번 알려 준 것은 다시 열어도 띠 없음(숫자는 그대로)', !/콕 찔렀습니다/.test(await toastText(A)) && (await badge(A, '#rail-plugins .badge')) === '1', await toastText(A));

  check('CSP 위반 없음', csp.length === 0, csp);
  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
})().catch(e => { console.error(e); results.push(false); }).finally(() => {
  cleanPlugins();
  spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER });
  try { execSync('pkill -f "wrangler[ ]dev"'); } catch (e) { /* 이미 꺼짐 */ }
  const pass = results.filter(Boolean).length;
  console.log(`\n${pass}/${results.length} 통과`);
  process.exit(pass === results.length ? 0 : 1);
});
