// 로고로 만든 아이콘: 화면이 로고를 정사각형에 맞춰 그려 서버에 맡기고, 탭·홈 화면·설치 앱·알림 아이콘이 그것을 씀
// 투명한 로고는 탭·설치 앱 아이콘에서 투명한 그대로, 홈 화면(아이폰 apple-180·안드로이드 maskable)에서는 사이트 배경색 위에
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-brand-icons.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const { execSync } = require('child_process');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const apiErr = (fn, ...args) => api(fn, ...args).then(() => '', e => e.message);
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const manifest = () => fetch(BASE + 'app.webmanifest').then(r => r.json());
const sql = s => JSON.parse(execSync(`npx wrangler d1 execute DB --local --json --command ${JSON.stringify(s)}`, { cwd: '/home/claude/rp-cf/worker', stdio: ['ignore', 'pipe', 'ignore'] }).toString());
const CLEAR = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAASwAAACWCAYAAABkW7XSAAADgklEQVR4Xu3awVFbQRBFUXA6RMCO0NkRAfHgAhZWmUISSOrp13NOAlg99P3zhe/uAAAAAAAAAAAAAAAAAAAAAAAY6H7gZ6LI8+PD229/1NPLq989fswvDSddEqafEjKOESy+qAzUKQLGIcHiQ6dIfUe8EKzNJYTqf8K1L8HaUGKk3Lp4J1gbmRQqt649CdYGJodKuPbyZ6+Pu5+dYvVut8+7GzesoSzunS/nB3LDGkisPpnDPG5Yg1jQ7/mvEDO4YQ0hVseZzwyCNYBlPI855fNKGMwC/p5XxExuWKHE6jLml0mwAlm26zDHPIIVxpJdl3lmEawglus2zDWHYIWwVLdlvhkEK4BlqmHO/QlWc5aolnn3JlhADMFqzNN+DXPvS7CasjRrmX9PgtWQZenBOfQjWEAMwWrGU70X59GLYDViOXpyLn0IFhBDsJrwFO/N+fQgWA1YhgzOaT3BAmII1mKe2lmc11qCBcQQrIU8rTM5t3UEC4ghWEAMwVrEa0U257eGYAExBGsBT+cZnGM9wQJiCBYQQ7CKeY2YxXnWEiwghmABMQQLiCFYhXzfMZNzrSNYQAzBAmIIFhBDsIAYggXEEKwi/pI0m/OtIVhADMECYggWEEOwgBiCBcQQLCCGYAExBAuIIVhADMECYggWEEOwgBiCBcQQLCCGYBV5enm9L/pRLOB8awgWEEOwgBiCBcQQLCCGYAExBKuQvyTN5FzrCBYQQ7CAGIIFxBCsYr7vmMV51hIsIIZgATEEawGvETM4x3qCBcQQrEU8nbM5vzUEC4ghWEAMwVrIa0Um57aOYAExBGsxT+sszmstwQJiCFYDntoZnNN6gtWEZejN+fQgWEAMwWrEU7wn59KHYDVjOXpxHr0IFhBDsBryVO/BOfQjWE1ZlrXMvyfBaszSrGHufQkWEEOwmvO0r2XevQlWAEtUw5z7E6wQlum2zDeDYAWxVLdhrjkEK4zlui7zzCJYgSzZdZhjHsEKZdkuY36Z7jP/2Rx6fnx4M5HzCFU2N6wBLOF5zCmfYA1hGY8znxm8Eg7kFfEfoZrFDWsgS/rJHOZxwxpux9uWUM3lhjXcbsu72+fdjRvWRibftoRqD4K1oUnhEqq9CNbmEuMlUvsSLD4khEuoECy+6BQvkeKQYHFSZcAEimMEi1+7JGTCBAAAAAAAAAAAAAAAAAAAAAC39hdNzBztfR10igAAAABJRU5ErkJggg=='; // 배경을 지운 300×150 로고(빨간 원)
const SOLID = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAZAAAAGQCAIAAAAP3aGbAAAFVElEQVR4Xu3WsQ2DQBQFQUCuA5dBG0elbgOX4U4sCkAi9Moz8QVPF6z+vI5jAihYCiMBToIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmPzFIufF6bv7nvub/vP+bXuLCADMECMgQLyBAsIEOwgAzBAjIEC8gQLCBDsIAMwQIyBAvIECwgQ7CADMECMgQLyBAsIEOwgAzBAjIEC8gQLCBDsIAMwQIyBAvIECwgQ7CADMECMgQLyBAsIEOwgAzBAjIEC8gQLCBDsIAMwQIyBAvIECwgQ7CADMECMgQLyBAsIEOwgAzBAjIEC8gQLCBDsIAMwQIyBAvIECwgQ7CADMECMgQLyBAsIEOwgAzBAjIEC8gQLCBDsIAMwQIyBAvIECwgQ7CADMECMgQLyBAsIEOwgAzBAjIEC8gQLCBDsIAMwQIyBAvIECwgQ7CADMECMgQLyBAsIEOwgAzBAjIEC8gQLCBDsIAMwQIyBAvIECwgQ7CADMECMgQLyBAsIEOwgAzBAjIEC8gQLCBDsIAMwQIyBAvIECwgQ7CADMECMgQLyBAsIGNex5EZC/w3FxaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZHwBvUAIjZCEPjMAAAAASUVORK5CYII='; // 배경이 있는 400×400 로고(파란 바탕)
const LOGO = 'https://logo.test/clear.png';
const LOGO2 = 'https://logo.test/solid.png';

(async () => {
  // 1) 꾸미기 검사: 아이콘 정보는 지금 로고로 만든 것만
  const { sanitizeTheme } = await import('/home/claude/rp-cf/worker/src/theme.js');
  const ic = { for: LOGO, v: 'abcdef012345', bg: '#F7F1F0' };
  check('지금 로고로 만든 아이콘 정보는 남김', JSON.stringify(sanitizeTheme({ logoUrl: LOGO, icons: ic }).icons) === JSON.stringify({ for: LOGO, v: 'abcdef012345', bg: '#f7f1f0' }));
  check('다른 로고로 만든 것·형식이 틀린 것은 버림', sanitizeTheme({ logoUrl: LOGO2, icons: ic }).icons === null
    && sanitizeTheme({ logoUrl: LOGO, icons: Object.assign({}, ic, { v: 'x' }) }).icons === null
    && sanitizeTheme({ logoUrl: LOGO, icons: Object.assign({}, ic, { bg: 'red' }) }).icons === null
    && sanitizeTheme({ logoUrl: '', icons: ic }).icons === null);

  const tA = await signup('lothar', 'pw-lothar-1');
  await api('apiSaveTheme', tA, { siteTitle: '성문 기록', logoUrl: LOGO, preset: 'forest', colors: { bg: '#e6eee8', surface: '#f8fbf8', ink: '#1f2d25', muted: '#5d7064', accent: '#2f6b4f', rule: '#d1dfd5' } });

  // 2) 서버 검사
  const png = n => { const c = execSync(`python3 -c "from PIL import Image;import io,base64,sys;b=io.BytesIO();Image.new('RGBA',(${n},${n}),(1,2,3,0)).save(b,'PNG');sys.stdout.write(base64.b64encode(b.getvalue()).decode())"`).toString(); return 'data:image/png;base64,' + c; };
  const good = { 'any-192': png(192), 'any-512': png(512), 'maskable-512': png(512), 'apple-180': png(180) };
  check('로고가 다르면 저장하지 않음', /로고가 바뀌어/.test(await apiErr('apiSetBrandIcons', tA, { logo: LOGO2, bg: '#ffffff', icons: good })));
  check('크기가 다르면 거절', /아이콘 이미지가 올바르지/.test(await apiErr('apiSetBrandIcons', tA, { logo: LOGO, bg: '#ffffff', icons: Object.assign({}, good, { 'apple-180': png(192) }) })));
  check('PNG가 아니면 거절', /아이콘 이미지가 올바르지/.test(await apiErr('apiSetBrandIcons', tA, { logo: LOGO, bg: '#ffffff', icons: Object.assign({}, good, { 'any-192': 'data:image/png;base64,' + Buffer.from('<svg/>').toString('base64') }) })));
  check('배경색 형식 검사', /배경색/.test(await apiErr('apiSetBrandIcons', tA, { logo: LOGO, bg: 'red', icons: good })));
  check('알림 배지 크기·형식 검사', /알림 배지 이미지가 올바르지/.test(await apiErr('apiSetBrandIcons', tA, { logo: LOGO, bg: '#ffffff', icons: good, badge: good['any-192'] })));
  check('로그인 없이 거절', !!(await apiErr('apiSetBrandIcons', 'nope', { logo: LOGO, bg: '#ffffff', icons: good })));
  check('로고를 받지 못하면 알아볼 수 있는 안내', /로고 이미지를 받지 못했습니다/.test(await apiErr('apiLogoImage', tA)));
  let m = await manifest();
  check('아이콘을 만들기 전엔 기본 아이콘', m.icons[0].src === 'icons/icon-192.png', m.icons);
  const r0 = await fetch(BASE + 'brand-icon/any-192.png', { redirect: 'manual' });
  check('아직 없으면 기본 아이콘으로 넘김', r0.status === 302 && /\/icons\/icon-192\.png$/.test(r0.headers.get('location') || ''), [r0.status, r0.headers.get('location')]);

  // 3) 화면: 접속하면 로고로 아이콘을 만들어 맡김(로고 원본은 서버가 받아 주는 것을 흉내)
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 1300, height: 900 } });
  let logoData = CLEAR, logoCalls = 0;
  await ctx.route('https://logo.test/**', route => route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from(logoData.split(',')[1], 'base64') }));
  await ctx.route(BASE + 'api', route => {
    let body = {};
    try { body = JSON.parse(route.request().postData() || '{}'); } catch (e) { /* 그대로 */ }
    if (body.fn === 'apiLogoImage') { logoCalls++; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, value: logoData }) }); }
    return route.continue();
  });
  await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const P = await ctx.newPage();
  P.on('pageerror', e => errors.push(String(e)));
  P.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
  await P.goto(BASE);
  await P.waitForSelector('#feed');
  await P.waitForFunction(() => /brand-icon\/any-192\.png\?v=/.test(document.querySelector('link[rel=icon]').href), null, { timeout: 15000 }).catch(() => {});
  const links = await P.evaluate(() => ({ icon: document.querySelector('link[rel=icon]').href, apple: document.querySelector('link[rel=apple-touch-icon]').href }));
  check('접속하면 아이콘을 만들어 탭 아이콘으로', /\/brand-icon\/any-192\.png\?v=[0-9a-f]{12}$/.test(links.icon), links);
  check('아이폰 홈 화면 아이콘도', /\/brand-icon\/apple-180\.png\?v=[0-9a-f]{12}$/.test(links.apple), links);
  check('로고 원본은 한 번만 받음', logoCalls === 1, logoCalls);

  // 그린 결과(같은 주소라 그림판에서 읽을 수 있음)
  const px = (url, pts) => P.evaluate(async ([u, pts]) => {
    const img = new Image();
    img.src = u;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext('2d');
    x.drawImage(img, 0, 0);
    return { w: c.width, h: c.height, p: pts.map(([a, b]) => Array.from(x.getImageData(Math.round(a * c.width), Math.round(b * c.height), 1, 1).data)) };
  }, [url, pts]);
  const v = links.icon.split('v=')[1];
  const any = await px(BASE + 'brand-icon/any-192.png?v=' + v, [[0.02, 0.02], [0.5, 0.5]]);
  check('탭 아이콘: 192px 정사각형, 모서리는 투명, 가운데는 로고', any.w === 192 && any.h === 192 && any.p[0][3] === 0 && any.p[1][0] > 150 && any.p[1][3] === 255, any);
  const ap = await px(BASE + 'brand-icon/apple-180.png?v=' + v, [[0.02, 0.02], [0.5, 0.5]]);
  check('아이폰 아이콘: 180px, 투명한 곳에 사이트 배경색(숲 #e6eee8), 가운데는 로고', ap.w === 180 && ap.p[0].join() === '230,238,232,255' && ap.p[1][0] > 150 && ap.p[1][1] < 100, ap);
  const mk = await px(BASE + 'brand-icon/maskable-512.png?v=' + v, [[0.02, 0.02], [0.5, 0.5], [0.5, 0.2]]);
  check('안드로이드 아이콘: 512px, 배경색을 깔고 가운데에 작게(둥근 틀에 잘리지 않게)', mk.w === 512 && mk.p[0].join() === '230,238,232,255' && mk.p[1][0] > 150 && mk.p[2].join() === '230,238,232,255', mk);

  const res = await fetch(BASE + 'brand-icon/any-512.png?v=' + v);
  check('아이콘 응답: PNG, 판이 맞으면 오래 캐시', res.status === 200 && res.headers.get('content-type') === 'image/png' && /immutable/.test(res.headers.get('cache-control') || '') && res.headers.get('x-content-type-options') === 'nosniff');
  const old = await fetch(BASE + 'brand-icon/any-512.png?v=000000000000');
  check('판이 다르면 캐시하지 않음', old.status === 200 && old.headers.get('cache-control') === 'no-cache');
  m = await manifest();
  check('설치 앱 아이콘: 투명 any 192·512 + 배경색을 깐 maskable 512', m.icons.length === 3 && m.icons.every(i => i.src.indexOf('brand-icon/') === 0 && i.src.endsWith('?v=' + v))
    && m.icons.filter(i => i.purpose === 'maskable').length === 1 && m.background_color === '#e6eee8', m);
  const brand = await P.evaluate(() => caches.open('lychee-meta').then(c => c.match('brand')).then(x => (x ? x.json() : null)));
  check('앱 알림 아이콘도 만든 아이콘(전체 주소)', brand && /^http:\/\/127\.0\.0\.1:8787\/brand-icon\/any-192\.png\?v=/.test(brand.logo), brand);
  const th = await api('apiPublic');
  check('사이트 꾸미기에 아이콘 정보', th.theme.icons && th.theme.icons.for === LOGO && th.theme.icons.v === v && th.theme.icons.bg === '#e6eee8', th.theme.icons);

  // 3b) 알림 배지(안드로이드 상태 표시줄의 작은 단색 아이콘): 로고 윤곽만 흰색으로
  check('알림 배지도 만듦', th.theme.icons.badge === true, th.theme.icons);
  check('앱 알림 배지 주소도 서비스 워커에(전체 주소)', brand && /^http:\/\/127\.0\.0\.1:8787\/brand-icon\/badge-96\.png\?v=/.test(brand.badge || ''), brand);
  const bd = await px(BASE + 'brand-icon/badge-96.png?v=' + v, [[0.02, 0.02], [0.5, 0.5]]);
  check('배지: 96px, 로고 윤곽은 흰색, 바깥은 투명', bd.w === 96 && bd.h === 96 && bd.p[0][3] === 0 && bd.p[1].slice(0, 3).join() === '255,255,255' && bd.p[1][3] > 200, bd);
  // 배지를 모르던 예전 판으로 만든 아이콘: 한 번만 다시 만들고, 설치 앱 아이콘 주소(판)는 그대로(크롬이 업데이트를 묻지 않게)
  sql("UPDATE meta SET v = json_remove(v, '$.icons.badge') WHERE k = 'theme'");
  sql("DELETE FROM meta WHERE k = 'brand_icon:badge-96'");
  const r404 = await fetch(BASE + 'brand-icon/badge-96.png?v=' + v, { redirect: 'manual' });
  check('배지가 없으면 기본 배지로 넘김', r404.status === 302 && /\/icons\/badge-72\.png$/.test(r404.headers.get('location') || ''), r404.status);
  logoCalls = 0;
  await P.goto(BASE);
  await P.waitForSelector('#feed');
  let th2 = null;
  for (let i = 0; i < 30; i++) { th2 = await api('apiPublic'); if (th2.theme.icons && th2.theme.icons.badge === true) break; await new Promise(r => setTimeout(r, 500)); }
  check('예전 아이콘이면 배지를 한 번 만들고 설치 앱 아이콘 판은 그대로', th2.theme.icons.badge === true && th2.theme.icons.v === v && logoCalls === 1, [th2.theme.icons, logoCalls]);

  // 4) 사이트 관리를 저장해도(로고 그대로) 아이콘 유지, 화면이 보낸 아이콘 정보는 무시
  let saved = await api('apiSaveTheme', tA, Object.assign({}, th.theme, { siteTitle: '성문 기록 2', icons: { for: LOGO, v: 'ffffffffffff', bg: '#000000' } }));
  check('로고가 그대로면 아이콘 유지(화면이 보낸 값은 무시)', saved.theme.icons && saved.theme.icons.v === v && saved.theme.icons.bg === '#e6eee8', saved.theme.icons);
  // 다시 열어도 새로 만들지 않음
  logoCalls = 0;
  await P.goto(BASE);
  await P.waitForSelector('#feed');
  await P.waitForTimeout(5000);
  check('이미 있으면 다시 만들지 않음', logoCalls === 0, logoCalls);

  // 5) 로고를 바꾸면 아이콘을 지우고, 사이트 관리 저장 뒤 화면이 새로 만듦(배경이 있는 정사각형 로고는 꽉 채움)
  logoData = SOLID;
  saved = await api('apiSaveTheme', tA, Object.assign({}, saved.theme, { logoUrl: LOGO2 }));
  check('로고를 바꾸면 아이콘 정보를 지움', saved.theme.icons === null, saved.theme.icons);
  const rows = sql("SELECT COUNT(*) AS n FROM meta WHERE k LIKE 'brand_icon:%'")[0].results[0].n;
  check('예전 아이콘 그림도 지움', rows === 0, rows);
  await P.goto(BASE);
  await P.waitForSelector('#feed');
  await P.waitForFunction(old => { const h = document.querySelector('link[rel=apple-touch-icon]').href; return /brand-icon/.test(h) && h.indexOf(old) < 0; }, v, { timeout: 15000 }).catch(() => {});
  const v2 = (await P.evaluate(() => document.querySelector('link[rel=apple-touch-icon]').href)).split('v=')[1];
  check('새 로고로 다시 만듦', v2 && v2 !== v, v2);
  const ap2 = await px(BASE + 'brand-icon/apple-180.png?v=' + v2, [[0.02, 0.02], [0.5, 0.5]]);
  check('배경이 있는 정사각형 로고는 아이폰 아이콘을 꽉 채움', ap2.p[0].join() === '30,80,200,255' && ap2.p[1].join() === '255,255,255,255', ap2);
  const any2 = await px(BASE + 'brand-icon/any-192.png?v=' + v2, [[0.02, 0.02]]);
  check('탭 아이콘도 로고 그대로', any2.p[0].join() === '30,80,200,255', any2);
  const th3 = await api('apiPublic');
  const bd2 = await px(BASE + 'brand-icon/badge-96.png?v=' + v2, [[0.1, 0.1], [0.5, 0.5]]);
  check('배경이 있는 로고의 배지: 바탕색(모서리 색)과 다른 곳만 흰색', th3.theme.icons.badge === true && bd2.p[0][3] === 0 && bd2.p[1].slice(0, 3).join() === '255,255,255' && bd2.p[1][3] > 200, [th3.theme.icons, bd2]);

  // 6) 사이트 관리에서 로고 주소를 고치는 중(저장 전)에는 미리 보기로 로고 그대로
  await P.evaluate(() => { location.hash = '#/siteadmin'; });
  await P.waitForSelector('#theme-form input[name="logo-url"]');
  await P.fill('#theme-form input[name="logo-url"]', LOGO);
  await P.waitForTimeout(400);
  const prev = await P.evaluate(() => document.querySelector('link[rel=icon]').href);
  check('저장 전 미리 보기에서는 고친 로고 그대로', prev === LOGO, prev);

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
