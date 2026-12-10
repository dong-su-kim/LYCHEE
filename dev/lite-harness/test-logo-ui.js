// 리치 lite 화면: 기본 리치 그림이 보이는 곳마다 꾸미기의 로고로(MODE=gas|static)
// node server.js 를 띄운 뒤: node test-logo-ui.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const BASE = 'http://localhost:8787/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'run/' + fn, { method: 'POST', body: JSON.stringify(args) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.message); return j.value; });
const STATIC = process.env.MODE === 'static';
const signup = async (handle, pw) => (await api('apiSignup', { handle, password: pw, invite: 'lychee-test-invite-2026' })).token;
const LOGO = 'https://logo.test/mark.png';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1');
  await signup('elena', 'pw-elena-1');
  await api('apiSaveTheme', tA, { siteTitle: '성문 기록', logoUrl: LOGO });

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 1300, height: 900 } });
  await ctx.route('https://logo.test/**', route => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const P = await ctx.newPage();
  P.on('pageerror', e => errors.push(String(e)));
  P.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
  await P.goto(BASE);
  await P.waitForSelector('#feed');
  await P.waitForTimeout(800);
  const s = await P.evaluate(() => ({
    brand: (document.querySelector('.brand .logo-img') || {}).src,
    boot: (document.querySelector('#boot .logo-img') || {}).src,
    pp: (document.querySelector('#presence .pp-mark .logo-img') || {}).src,
    manifest: (document.querySelector('link[rel=manifest]') || {}).href || '',
  }));
  check('왼쪽 메뉴 로고', s.brand === LOGO, s);
  check('시작 화면 로고', s.boot === LOGO, s);
  check('멤버 목록 머리 로고', s.pp === LOGO, s);
  await P.click('.rail .nav[data-nav="notifs"]');
  await P.waitForSelector('#nlist .empty');
  check('빈 화면 그림도 로고', await P.evaluate(() => { const i = document.querySelector('#nlist .empty .logo-img'); return !!i && i.src === 'https://logo.test/mark.png'; }));
  if (STATIC) {
    check('lite는 고정 앱 정보 파일 그대로', /manifest\.webmanifest$/.test(s.manifest), s.manifest);
    const brand = await P.evaluate(() => caches.open('lychee-meta').then(c => c.match('brand')).then(x => (x ? x.json() : null)));
    check('앱 알림 아이콘용으로 로고를 적어 둠', brand && brand.logo === 'https://logo.test/mark.png', brand);
  }
  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`[${process.env.MODE || 'gas'}] ${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
