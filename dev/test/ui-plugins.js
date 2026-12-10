// 플러그인 관리 화면(리치): 주소·파일·카탈로그로 설치, 끄기, 꾸미기 프리셋, 봇 매크로, 지우기
// 빈 DB로 띄운 서버(./reset.sh, DEV_ALLOW_LOCAL=1)에 대고 돌립니다: node ui-plugins.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const http = require('http');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = __dirname + '/shots';
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };

const FILES = {
  '/cat/index.json': JSON.stringify({ lychee: 1, name: '리치 플러그인 모음(시험)', plugins: [
    { id: 'trpg-dice', name: 'TRPG 주사위 모음', version: '1.0.0', kind: 'data', description: '판정·능력치 주사위를 이름으로 부르기', path: 'plugins/trpg-dice' },
    { id: 'lychee-themes', name: '리치 테마 모음', version: '1.0.0', kind: 'data', description: '꽃잎·바다·새벽 테마', path: 'plugins/lychee-themes' },
    { id: 'poll', name: '투표', version: '1.0.0', kind: 'code', description: '글에 투표 칸 넣기', path: 'plugins/poll' },
  ] }),
  '/cat/plugins/trpg-dice/plugin.json': JSON.stringify({ lychee: 1, id: 'trpg-dice', name: 'TRPG 주사위 모음', version: '1.0.0', author: '리치', description: '판정·능력치 주사위를 이름으로 부르기',
    bot: { macros: [{ name: '판정', roll: '1d100' }, { name: '능력치', roll: '3d6' }], lists: [{ name: '날씨', items: ['<img src=x onerror="window.__pwned=1">'] }] } }),
  '/cat/plugins/lychee-themes/plugin.json': JSON.stringify({ lychee: 1, id: 'lychee-themes', name: '리치 테마 모음', version: '1.0.0', author: '리치',
    themes: [{ id: 'petal', name: '꽃잎', colors: { bg: '#f9eef1', surface: '#ffffff', ink: '#3a2a30', muted: '#8a6f78', accent: '#c2577a', rule: '#eedbe1' } },
      { id: 'sea', name: '바다', colors: { bg: '#e8f1f5', surface: '#ffffff', ink: '#1d2d36', muted: '#5f7684', accent: '#2a7aa0', rule: '#d3e3ea' } }] }),
};
const srv = http.createServer((req, res) => { const b = FILES[req.url.split('?')[0]]; if (b === undefined) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': 'application/json' }); res.end(b); });

(async () => {
  await new Promise(r => srv.listen(8799, '127.0.0.1', r));
  const HOST = 'http://127.0.0.1:8799';
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' });
  const tmp = '/tmp/lychee-themes-plugin.json';
  fs.writeFileSync(tmp, FILES['/cat/plugins/lychee-themes/plugin.json']);

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const watch = (P, who) => {
    P.on('pageerror', e => errors.push(who + ': ' + e));
    P.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(who + ': ' + m.text()); });
  };
  const ctxA = await b.newContext({ viewport: { width: 1100, height: 900 } });
  await ctxA.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const A = await ctxA.newPage(); watch(A, 'A');
  const ctxB = await b.newContext({ viewport: { width: 390, height: 820 }, isMobile: true, hasTouch: true });
  await ctxB.addInitScript(t => localStorage.setItem('rp.token', t), tB);
  const B = await ctxB.newPage(); watch(B, 'B');

  // 1) 더보기 → 플러그인
  await A.goto(BASE + '#/more'); await A.waitForSelector('.menu-list [data-nav="plugins"]');
  await A.click('.menu-list [data-nav="plugins"]');
  await A.waitForSelector('#pl-list .empty, #pl-list .pl-card', { timeout: 8000 });
  check('더보기에서 플러그인 화면으로, 처음엔 비어 있음', !!(await A.$('#pl-list .empty')) && (await A.textContent('.topbar')).includes('플러그인'));
  check('카탈로그 주소가 없으면 안내', /카탈로그 주소가 없습니다/.test(await A.textContent('#pl-cat')));

  // 2) 주소로 설치
  await A.fill('#pl-url [name=url]', HOST + '/cat/plugins/trpg-dice/plugin.json');
  await A.click('#pl-url [type=submit]');
  await A.waitForSelector('[data-pl="trpg-dice"]', { timeout: 8000 });
  const card = await A.textContent('[data-pl="trpg-dice"]');
  check('주소로 설치하면 카드가 보임(이름·판·명령)', /TRPG 주사위 모음/.test(card) && /1\.0\.0/.test(card) && /\[판정\]/.test(card) && /\[날씨\]/.test(card), card);
  // 3) 잘못된 주소는 폼에 이유
  await A.fill('#pl-url [name=url]', 'http://example.com/x.json');
  await A.click('#pl-url [type=submit]');
  await A.waitForFunction(() => /https/.test(document.querySelector('#pl-err').textContent), null, { timeout: 5000 }).catch(() => {});
  check('http 주소는 폼에 이유가 나옴', /https/.test(await A.textContent('#pl-err')));
  await A.fill('#pl-url [name=url]', '');

  // 4) 파일로 설치
  await A.setInputFiles('#pl-file', tmp);
  await A.waitForSelector('[data-pl="lychee-themes"]', { timeout: 8000 });
  check('파일로 설치', /꽃잎, 바다/.test(await A.textContent('[data-pl="lychee-themes"]')));
  check('파일로 올린 것은 [다시 받기]가 없음', !(await A.$('[data-pl="lychee-themes"] [data-pl-refresh]')) && !!(await A.$('[data-pl="trpg-dice"] [data-pl-refresh]')));

  // 5) 카탈로그
  await A.fill('#pl-cat-form [name=url]', HOST + '/cat/index.json');
  await A.click('#pl-cat-form [type=submit]');
  await A.waitForSelector('[data-pl-cat-load]', { timeout: 5000 });
  await A.click('[data-pl-cat-load]');
  await A.waitForSelector('[data-pl-cat="poll"]', { timeout: 8000 });
  const catTxt = await A.textContent('#pl-cat');
  check('카탈로그 목록: 설치된 것은 "설치됨", 코드형은 Actions 안내', /리치 플러그인 모음\(시험\)/.test(catTxt) && (await A.textContent('[data-pl-cat="trpg-dice"]')).includes('설치됨') && /Actions/.test(await A.textContent('[data-pl-cat="poll"]')), catTxt);
  await A.screenshot({ path: SHOTS + '/plugins-1-pc.png', fullPage: true });

  // 6) 끄고 켜기
  await A.click('[data-pl="trpg-dice"] [data-pl-on]');
  await A.waitForSelector('[data-pl="trpg-dice"].is-off', { timeout: 5000 });
  check('끄면 카드가 흐려짐', true);
  await A.click('[data-pl="trpg-dice"] [data-pl-on]');
  await A.waitForSelector('[data-pl="trpg-dice"]:not(.is-off)', { timeout: 5000 });

  // 7) 상대(모바일) 꾸미기에 플러그인 테마
  await B.goto(BASE + '#/theme'); await B.waitForSelector('#theme-form');
  await B.waitForSelector('[data-preset="pl:lychee-themes:petal"]', { timeout: 12000 }).catch(() => {});
  check('상대 화면 꾸미기에도 플러그인 테마가 프리셋으로', !!(await B.$('[data-preset="pl:lychee-themes:petal"]')) && !!(await B.$('[data-preset="pl:lychee-themes:sea"]')));
  await B.click('[data-preset="pl:lychee-themes:petal"]');
  await B.waitForTimeout(300);
  const acc = await B.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
  check('플러그인 테마를 고르면 색이 바로 바뀜', acc === '#c2577a', acc);
  check('고른 프리셋 표시', (await B.getAttribute('[data-preset="pl:lychee-themes:petal"]', 'aria-pressed')) === 'true');
  await B.screenshot({ path: SHOTS + '/plugins-2-theme-mobile.png' });

  // 8) 봇 매크로·문구(스크립트가 든 문구도 글자로만)
  const root = await api('apiCreatePost', tB, '안개 낀 성문 앞.', 0, 0, '');
  await A.goto(BASE + '#/post/' + root.id); await A.waitForSelector('#thread-dock textarea'); await A.waitForTimeout(500);
  await A.click('#thread-dock textarea');
  await A.keyboard.type('“결과를 보자.” @bot [판정] [능력치] [날씨]');
  await A.click('#thread-dock button[type=submit]');
  await A.waitForSelector('#thread-list .post .post-av[data-uid="-1"]', { timeout: 8000 });
  await A.waitForTimeout(400);
  const botHtml = await A.evaluate(() => [...document.querySelectorAll('#thread-list .post')].find(p => p.querySelector('.post-av[data-uid="-1"]')).querySelector('.post-text').innerHTML);
  check('매크로 결과가 굵게', /판정\(1d100\) → <strong>\d+<\/strong>/.test(botHtml) && /능력치\(3d6\) → [1-6] \+ [1-6] \+ [1-6] = <strong>\d+<\/strong>/.test(botHtml), botHtml);
  check('문구 속 태그는 글자로만(이미지·스크립트 안 됨)', /날씨 → &lt;img/.test(botHtml) && !(await A.evaluate(() => window.__pwned)) && !(await A.$('#thread-list .post-text img')), botHtml);
  await A.screenshot({ path: SHOTS + '/plugins-3-bot.png' });
  await A.click('.rail [data-nav="settings"]'); await A.click('.set-list [data-set="bot"]'); await A.waitForSelector('#bot-help');
  await A.waitForFunction(() => /판정/.test(document.querySelector('#bot-help').textContent), null, { timeout: 6000 }).catch(() => {});
  const help = await A.textContent('#bot-help');
  check('자동봇 설명에 플러그인 명령 이름', /TRPG 주사위 모음: \[판정\] \[능력치\] \[날씨\]/.test(help), help);

  // 9) 지우기
  await A.click('.rail [data-nav="settings"]'); await A.click('.set-list [data-set="plugins"]'); await A.waitForSelector('[data-pl="lychee-themes"]');
  await A.click('[data-pl="lychee-themes"] [data-pl-del]');
  await A.waitForSelector('#modal:not([hidden])');
  check('지우기 확인 문구', /테마 색은 그대로/.test(await A.textContent('#modal .modal-card')));
  await A.click('#modal .btn-danger, #modal [data-ok]').catch(async () => { await A.click('#modal button:has-text("삭제")'); });
  await A.waitForFunction(() => !document.querySelector('[data-pl="lychee-themes"]'), null, { timeout: 8000 });
  check('지우면 목록에서 사라짐', true);
  // 상대 화면: 테마 프리셋은 사라지고, 이미 고른 색은 그대로
  await B.waitForFunction(() => !document.querySelector('[data-preset="pl:lychee-themes:sea"]'), null, { timeout: 12000 }).catch(() => {});
  check('상대 꾸미기에서 플러그인 프리셋이 사라짐', !(await B.$('[data-preset="pl:lychee-themes:sea"]')));
  check('화면 오류 없음', errors.length === 0, errors);

  await b.close(); srv.close();
  const pass = results.filter(Boolean).length;
  console.log(`${pass}/${results.length} 통과`);
  process.exit(pass === results.length ? 0 : 1);
})().catch(e => { console.error(e); srv.close(); process.exit(1); });
