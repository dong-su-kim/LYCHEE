// 화면 파일 저장(리치): 판 번호(?v=)가 붙은 app.js·style.css는 서비스 워커가 저장해 둔 것을 먼저 쓰고,
// config.js·첫 화면도 저장해 둔 것으로 먼저 열고 뒤에서 새로 확인함. 오래 저장해도 되는 파일에는 긴 Cache-Control, 모든 응답에 HSTS
// node ui-sw-cache.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const BASE = 'http://127.0.0.1:8787/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };

(async () => {
  const head = async p => (await fetch(BASE + p)).headers;
  const app = await head('app.js?v=x');
  check('app.js: 오래 저장(immutable)', /max-age=31536000/.test(app.get('cache-control') || '') && /immutable/.test(app.get('cache-control') || ''), app.get('cache-control'));
  check('style.css: 오래 저장', /immutable/.test((await head('style.css?v=x')).get('cache-control') || ''));
  check('config.js·첫 화면: 저장하지 않음(no-cache)', /no-cache/.test((await head('config.js')).get('cache-control') || '') && /no-cache/.test((await head('')).get('cache-control') || ''));
  check('HSTS', /max-age=31536000/.test((await head('')).get('strict-transport-security') || ''));

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await b.newContext({ serviceWorkers: 'allow' });
  const net = [];
  ctx.on('request', r => { if (r.serviceWorker()) net.push(new URL(r.url()).pathname); });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(String(e)));
  await p.goto(BASE);
  await p.evaluate(() => navigator.serviceWorker.ready);
  await p.reload();
  await p.waitForFunction(() => !!navigator.serviceWorker.controller);
  net.length = 0;
  await p.reload();
  await p.waitForSelector('#auth, #app, body');
  await p.waitForTimeout(1000);
  check('다시 열 때 app.js·style.css는 저장해 둔 것(서비스 워커가 네트워크로 받지 않음)', !net.includes('/app.js') && !net.includes('/style.css'), net);
  check('config.js와 첫 화면은 뒤에서 새로 확인함', net.includes('/config.js') && net.includes('/'), net);
  check('화면 오류 없음', errs.length === 0, errs);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
