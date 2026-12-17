// 내용 해시(?h=)로 화면 파일 지키기: 배포가 퍼지는 사이 새 주소로 바로 앞 판의 plugins.js가 와도(장소 보기가 옛 지도+새 꾸밈으로 깨지던 일)
// 서비스 워커가 해시가 맞지 않는 파일은 저장하지 않고 브라우저 캐시를 건너뛰어 다시 받습니다
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-sw-hash.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const crypto = require('crypto');
const fs = require('fs');
const BASE = 'http://127.0.0.1:8787/';
const PUB = '/home/claude/rp-cf/worker/public';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const h10 = b => crypto.createHash('sha256').update(b).digest('hex').slice(0, 10);

(async () => {
  const html = fs.readFileSync(PUB + '/index.html', 'utf8');
  const sw = fs.readFileSync(PUB + '/sw.js', 'utf8');
  const urls = ['app.js', 'style.css', 'plugins.js', 'plugins.css'].map(f => [f, (html.match(new RegExp(f.replace('.', '\\.') + '\\?h=([0-9a-f]{10})')) || [])[1]]);
  check('index.html: 화면 파일 주소에 각 파일 내용의 해시', urls.every(([f, h]) => h && h === h10(fs.readFileSync(PUB + '/' + f))), urls);
  check('서비스 워커가 미리 받는 파일도 같은 해시 주소', /app\.js\?h=[0-9a-f]{10}/.test(sw) && /style\.css\?h=[0-9a-f]{10}/.test(sw) && sw.includes(`app.js?h=${urls[0][1]}`));

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await b.newContext({ serviceWorkers: 'allow' });
  const real = fs.readFileSync(PUB + '/plugins.js', 'utf8');
  const STALE = real + '\nwindow.__stalePlugins = true; // 바로 앞 판(흉내)\n';
  let stale = 0, served = [];
  // 서비스 워커가 처음 받는 plugins.js 한 번은 바로 앞 판(배포가 퍼지는 중)
  await ctx.route('**/plugins.js?h=*', async route => {
    const r = route.request();
    served.push({ sw: !!r.serviceWorker(), cache: r.headers()['cache-control'] || '' });
    if (r.serviceWorker() && stale === 0) { stale++; return route.fulfill({ status: 200, contentType: 'text/javascript', body: STALE }); }
    return route.continue();
  });
  const P = await ctx.newPage();
  const errs = [];
  P.on('pageerror', e => errs.push(String(e)));
  await P.goto(BASE);
  await P.evaluate(() => navigator.serviceWorker.ready);
  // 서비스 워커가 맡은 첫 열기: plugins.js를 처음 받음(앞 판 → 해시가 달라 브라우저 캐시를 건너뛰고 다시 받음)
  served = [];
  await P.reload();
  await P.waitForFunction(() => !!navigator.serviceWorker.controller);
  await P.waitForSelector('#auth, #app, body');
  await P.waitForTimeout(800);
  const bySw = served.filter(s => s.sw);
  check('앞 판 파일이 오면 다시 받음(브라우저 캐시를 건너뜀)', stale === 1 && bySw.length === 2, served);
  check('화면은 새 판 파일로 열림', !(await P.evaluate(() => !!window.__stalePlugins)));
  const saved = await P.evaluate(() => caches.keys().then(ks => Promise.all(ks.filter(k => k.indexOf('rp-') === 0).map(k => caches.open(k).then(c => c.keys().then(rs => Promise.all(rs.filter(r => /plugins\.js\?h=/.test(r.url)).map(r => c.match(r).then(x => x.text())))))))).then(a => a.flat()));
  check('저장된 것은 해시가 맞는 새 판뿐', saved.length === 1 && h10(saved[0]) === urls[2][1], saved.map(s => h10(s)));
  // 다음에 열 때는 저장해 둔 것(네트워크로 받지 않음)
  served = [];
  await P.reload();
  await P.waitForSelector('#auth, #app, body');
  await P.waitForTimeout(800);
  check('다시 열면 저장해 둔 것을 씀', served.filter(s => s.sw).length === 0, served);
  check('화면 오류 없음', errs.length === 0, errs);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
