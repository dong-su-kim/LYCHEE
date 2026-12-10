// 리치 lite 화면: 자동봇 설정 칸, 플러그인 화면(파일 설치·끄기·코드형 안내), 봇 답글·매크로, 꾸미기 프리셋
// MODE=static 으로 하네스를 띄운 뒤 실행합니다(구글 주소 모드는 주소의 #으로 화면을 열지 않아서 정적 모드에서만)
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const fs = require('fs');
const BASE = 'http://localhost:8787/';
const SHOTS = __dirname + '/shots';
fs.mkdirSync(SHOTS, { recursive: true });
const MODE = process.env.MODE || 'gas';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : '')); };
const run = (fn, args) => fetch(BASE + 'run/' + fn, { method: 'POST', body: JSON.stringify(args) }).then(r => r.json()).then(r => { if (!r.ok) throw new Error(r.message); return r.value; });
const INV = 'lychee-test-invite-2026';
// 같은 페이지에서 주소의 # 부분만 바꾸면 앱의 뒤로 가기 기록 처리로 홈이 열리므로, 매번 새로 엽니다
const open = async (P, hash) => { await P.goto(BASE + hash); await P.reload(); };

(async () => {
  const tA = (await run('apiSignup', [{ handle: 'lothar', password: 'pass-lothar', invite: INV }])).token;
  const tB = (await run('apiSignup', [{ handle: 'elena', password: 'pass-elena', invite: INV }])).token;
  await run('apiUpdateProfile', [tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' }]);
  await run('apiUpdateProfile', [tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' }]);
  const pack = { lychee: 1, id: 'trpg-dice', name: 'TRPG 주사위 모음', version: '1.0.0', author: '리치', description: '판정·능력치',
    bot: { macros: [{ name: '판정', roll: '1d100' }] }, themes: [{ id: 'dawn', name: '새벽', colors: { bg: '#eef0f6', surface: '#ffffff', ink: '#232838', muted: '#6a7187', accent: '#4f5fa8', rule: '#dde1ec' } }] };
  fs.writeFileSync('/tmp/lite-pack.json', JSON.stringify(pack));
  fs.writeFileSync('/tmp/lite-code.json', JSON.stringify({ lychee: 1, id: 'poll', name: '투표', kind: 'code' }));

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 390, height: 820 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const P = await ctx.newPage();
  P.on('pageerror', e => errors.push(String(e)));

  // 1) 더보기 → 플러그인 / 설정의 자동봇 칸
  await open(P, '#/more'); await P.waitForSelector('.menu-list');
  check('더보기에 플러그인 메뉴', !!(await P.$('.menu-list [data-nav="plugins"]')));
  await open(P, '#/settings/bot'); await P.waitForSelector('#bot-form', { timeout: 10000 }).catch(() => {});
  check('설정에 자동봇 칸(리치 lite에도)', !!(await P.$('#bot-form')) && /@bot \[2d6\]/.test(await P.textContent('#bot-help')));
  await open(P, '#/plugins'); await P.waitForSelector('#pl-list .empty', { timeout: 10000 });
  check('플러그인 화면: lite 안내', /리치 lite에서는 설정형 플러그인/.test(await P.textContent('.plugins-page .lead')));

  // 2) 파일로 설치 / 코드형은 이유
  await P.setInputFiles('#pl-file', '/tmp/lite-code.json');
  await P.waitForFunction(() => /GitHub판/.test(document.querySelector('#pl-err').textContent), null, { timeout: 8000 }).catch(() => {});
  check('코드 플러그인 파일은 리치(GitHub판) 전용 안내', /GitHub판/.test(await P.textContent('#pl-err')));
  await P.setInputFiles('#pl-file', '/tmp/lite-pack.json');
  await P.waitForSelector('[data-pl="trpg-dice"]', { timeout: 10000 });
  check('설정형은 파일로 설치', /\[판정\]/.test(await P.textContent('[data-pl="trpg-dice"]')) && /새벽/.test(await P.textContent('[data-pl="trpg-dice"]')));
  await P.screenshot({ path: SHOTS + '/lite-plugins.png', fullPage: true });

  // 3) 봇: 매크로
  const root = await run('apiCreatePost', [tB, '바람이 분다.', 0, 0, '']);
  await open(P, '#/post/' + root.id); await P.waitForSelector('#thread-dock textarea'); await P.waitForTimeout(500);
  await P.click('#thread-dock textarea');
  await P.keyboard.type('@bot [판정] [선택](동쪽, 서쪽)');
  await P.click('#thread-dock button[type=submit]');
  await P.waitForSelector('#thread-list .post .post-av[data-uid="-1"]', { timeout: 12000 });
  await P.waitForTimeout(500);
  const html = await P.evaluate(() => [...document.querySelectorAll('#thread-list .post')].find(p => p.querySelector('.post-av[data-uid="-1"]')).querySelector('.post-text').innerHTML);
  check('lite에서도 봇 답글(매크로·선택, 굵게)', /판정\(1d100\) → <strong>\d+<\/strong>/.test(html) && /선택\(동쪽, 서쪽\) → <strong>(동쪽|서쪽)<\/strong>/.test(html), html);
  await P.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await P.screenshot({ path: SHOTS + '/lite-bot.png' });

  // 4) 꾸미기 프리셋
  await open(P, '#/theme'); await P.waitForSelector('#theme-form');
  await P.waitForSelector('[data-preset="pl:trpg-dice:dawn"]', { timeout: 10000 }).catch(() => {});
  check('꾸미기에 플러그인 테마', !!(await P.$('[data-preset="pl:trpg-dice:dawn"]')));
  check('화면 오류 없음', errors.length === 0, errors);

  await b.close();
  const pass = results.filter(Boolean).length;
  console.log(`[${MODE}] ${pass}/${results.length} 통과`);
  process.exit(pass === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
