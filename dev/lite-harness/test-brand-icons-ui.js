// 리치 lite: 로고로 만든 아이콘(탭·아이폰 홈 화면·앱 알림). 로고를 올려 저장하면 화면이 그려서 드라이브에 맡김
// node server.js (MODE=static) 를 띄운 뒤: MODE=static node test-brand-icons-ui.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const BASE = 'http://localhost:8787/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'run/' + fn, { method: 'POST', body: JSON.stringify(args) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.message); return j.value; });
const apiErr = (fn, ...args) => api(fn, ...args).then(() => '', e => e.message);
const state = () => fetch(BASE + '__state').then(r => r.json());
const signup = async (handle, pw) => (await api('apiSignup', { handle, password: pw, invite: 'lychee-test-invite-2026' })).token;
const CLEAR = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAASwAAACWCAYAAABkW7XSAAADgklEQVR4Xu3awVFbQRBFUXA6RMCO0NkRAfHgAhZWmUISSOrp13NOAlg99P3zhe/uAAAAAAAAAAAAAAAAAAAAAAAY6H7gZ6LI8+PD229/1NPLq989fswvDSddEqafEjKOESy+qAzUKQLGIcHiQ6dIfUe8EKzNJYTqf8K1L8HaUGKk3Lp4J1gbmRQqt649CdYGJodKuPbyZ6+Pu5+dYvVut8+7GzesoSzunS/nB3LDGkisPpnDPG5Yg1jQ7/mvEDO4YQ0hVseZzwyCNYBlPI855fNKGMwC/p5XxExuWKHE6jLml0mwAlm26zDHPIIVxpJdl3lmEawglus2zDWHYIWwVLdlvhkEK4BlqmHO/QlWc5aolnn3JlhADMFqzNN+DXPvS7CasjRrmX9PgtWQZenBOfQjWEAMwWrGU70X59GLYDViOXpyLn0IFhBDsJrwFO/N+fQgWA1YhgzOaT3BAmII1mKe2lmc11qCBcQQrIU8rTM5t3UEC4ghWEAMwVrEa0U257eGYAExBGsBT+cZnGM9wQJiCBYQQ7CKeY2YxXnWEiwghmABMQQLiCFYhXzfMZNzrSNYQAzBAmIIFhBDsIAYggXEEKwi/pI0m/OtIVhADMECYggWEEOwgBiCBcQQLCCGYAExBAuIIVhADMECYggWEEOwgBiCBcQQLCCGYBV5enm9L/pRLOB8awgWEEOwgBiCBcQQLCCGYAExBKuQvyTN5FzrCBYQQ7CAGIIFxBCsYr7vmMV51hIsIIZgATEEawGvETM4x3qCBcQQrEU8nbM5vzUEC4ghWEAMwVrIa0Um57aOYAExBGsxT+sszmstwQJiCFYDntoZnNN6gtWEZejN+fQgWEAMwWrEU7wn59KHYDVjOXpxHr0IFhBDsBryVO/BOfQjWE1ZlrXMvyfBaszSrGHufQkWEEOwmvO0r2XevQlWAEtUw5z7E6wQlum2zDeDYAWxVLdhrjkEK4zlui7zzCJYgSzZdZhjHsEKZdkuY36Z7jP/2Rx6fnx4M5HzCFU2N6wBLOF5zCmfYA1hGY8znxm8Eg7kFfEfoZrFDWsgS/rJHOZxwxpux9uWUM3lhjXcbsu72+fdjRvWRibftoRqD4K1oUnhEqq9CNbmEuMlUvsSLD4khEuoECy+6BQvkeKQYHFSZcAEimMEi1+7JGTCBAAAAAAAAAAAAAAAAAAAAAC39hdNzBztfR10igAAAABJRU5ErkJggg==', 'base64'); // 배경을 지운 300×150 로고(빨간 원)
const SOLID = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAZAAAAGQCAIAAAAP3aGbAAAFVElEQVR4Xu3WsQ2DQBQFQUCuA5dBG0elbgOX4U4sCkAi9Moz8QVPF6z+vI5jAihYCiMBToIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmPzFIufF6bv7nvub/vP+bXuLCADMECMgQLyBAsIEOwgAzBAjIEC8gQLCBDsIAMwQIyBAvIECwgQ7CADMECMgQLyBAsIEOwgAzBAjIEC8gQLCBDsIAMwQIyBAvIECwgQ7CADMECMgQLyBAsIEOwgAzBAjIEC8gQLCBDsIAMwQIyBAvIECwgQ7CADMECMgQLyBAsIEOwgAzBAjIEC8gQLCBDsIAMwQIyBAvIECwgQ7CADMECMgQLyBAsIEOwgAzBAjIEC8gQLCBDsIAMwQIyBAvIECwgQ7CADMECMgQLyBAsIEOwgAzBAjIEC8gQLCBDsIAMwQIyBAvIECwgQ7CADMECMgQLyBAsIEOwgAzBAjIEC8gQLCBDsIAMwQIyBAvIECwgQ7CADMECMgQLyBAsIEOwgAzBAjIEC8gQLCBDsIAMwQIyBAvIECwgQ7CADMECMgQLyBAsIGNex5EZC/w3FxaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZAgWkCFYQIZgARmCBWQIFpAhWECGYAEZggVkCBaQIVhAhmABGYIFZHwBvUAIjZCEPjMAAAAASUVORK5CYII=', 'base64');
const FOREST = { bg: '#e6eee8', surface: '#f8fbf8', ink: '#1f2d25', muted: '#5d7064', accent: '#2f6b4f', rule: '#d1dfd5' };
const pngWH = b => [b.readUInt32BE(16), b.readUInt32BE(20)];
const iconFiles = s => s.files.filter(f => /^icon_/.test(f.name) && !f.trashed);

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1');
  await api('apiSaveTheme', tA, { siteTitle: '성문 기록', preset: 'forest', colors: FOREST });

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 1300, height: 900 } });
  // 드라이브 이미지 주소는 흉내 드라이브의 파일로(그림판에서 읽을 수 있게 CORS 허용)
  await ctx.route('https://lh3.googleusercontent.com/d/**', async route => {
    const id = route.request().url().split('/d/')[1];
    const r = await fetch(BASE + '__file?id=' + encodeURIComponent(id));
    route.fulfill({ status: r.status, contentType: r.headers.get('content-type') || 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: Buffer.from(await r.arrayBuffer()) });
  });
  let logoCalls = 0;
  await ctx.route('**/exec', route => {
    try { if (JSON.parse(route.request().postData() || '{}').fn === 'apiLogoImage') logoCalls++; } catch (e) { /* 그대로 */ }
    return route.continue();
  });
  await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const P = await ctx.newPage();
  P.on('pageerror', e => errors.push(String(e)));
  P.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
  await P.goto(BASE);
  await P.waitForSelector('#feed');

  // 1) 사이트 관리에서 투명한 로고를 올리고 저장하면 아이콘을 만들어 맡김(올린 원본 파일로, 다시 받지 않음)
  await P.evaluate(() => { location.hash = '#/siteadmin'; });
  await P.waitForSelector('#theme-form input[data-theme-upload="logo"]', { state: 'attached' });
  await P.setInputFiles('#theme-form input[data-theme-upload="logo"]', { name: 'logo.png', mimeType: 'image/png', buffer: CLEAR });
  await P.waitForFunction(() => /googleusercontent/.test(document.querySelector('#theme-form input[name="logo-url"]').value));
  const logoUrl = await P.inputValue('#theme-form input[name="logo-url"]');
  await P.click('[data-act="theme-save"]');
  await P.waitForFunction(() => { const h = document.querySelector('link[rel=apple-touch-icon]').href; const l = document.querySelector('#theme-form input[name="logo-url"]'); return /googleusercontent/.test(h) && l && h !== l.value; }, null, { timeout: 15000 }).catch(() => {});
  const pub = await api('apiPublic');
  const ic = pub.theme.icons || {};
  check('저장하면 아이콘 정보가 사이트 꾸미기에(지금 로고, 숲 배경색)', ic.for === logoUrl && ic.bg === '#e6eee8' && /^https:\/\/lh3\.googleusercontent\.com\/d\//.test(ic.fav) && /^https:\/\/lh3\.googleusercontent\.com\/d\//.test(ic.apple), ic);
  const links = await P.evaluate(() => ({ icon: document.querySelector('link[rel=icon]').href, apple: document.querySelector('link[rel=apple-touch-icon]').href }));
  check('탭 아이콘·아이폰 홈 화면 아이콘이 만든 아이콘으로', links.icon === ic.fav && links.apple === ic.apple, links);
  check('올린 원본으로 만들어 로고를 다시 받지 않음', logoCalls === 0, logoCalls);
  let s = await state();
  const files = iconFiles(s);
  check('드라이브 이미지 폴더에 아이콘 두 장 + 알림 배지(링크 공개)', files.length === 3 && files.some(f => /^icon_badge-96_/.test(f.name)) && files.every(f => f.mime === 'image/png' && f.sharing && f.folder === s.props.IMAGE_FOLDER_ID), files);

  const px = (url, pts) => P.evaluate(async ([u, pts]) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = u;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext('2d');
    x.drawImage(img, 0, 0);
    return { w: c.width, h: c.height, p: pts.map(([a, b]) => Array.from(x.getImageData(Math.round(a * c.width), Math.round(b * c.height), 1, 1).data)) };
  }, [url, pts]);
  const fav = await px(ic.fav, [[0.02, 0.02], [0.5, 0.5]]);
  check('탭 아이콘: 192px 정사각형, 모서리 투명, 가운데 로고', fav.w === 192 && fav.h === 192 && fav.p[0][3] === 0 && fav.p[1][0] > 150 && fav.p[1][3] === 255, fav);
  const ap = await px(ic.apple, [[0.02, 0.02], [0.5, 0.5]]);
  check('아이폰 아이콘: 180px, 투명한 곳에 사이트 배경색', ap.w === 180 && ap.p[0].join() === '230,238,232,255' && ap.p[1][0] > 150, ap);
  const brand = await P.evaluate(() => caches.open('lychee-meta').then(c => c.match('brand')).then(x => (x ? x.json() : null)));
  check('앱 알림 아이콘도 만든 아이콘', brand && brand.logo === ic.fav, brand);
  check('알림 배지: 드라이브에 올린 배지 주소를 꾸미기와 서비스 워커에', typeof ic.badge === 'string' && /^https:\/\//.test(ic.badge) && brand.badge === ic.badge, [ic.badge, brand]);
  const bd = await px(ic.badge, [[0.02, 0.02], [0.5, 0.5]]);
  check('배지: 96px, 로고 윤곽은 흰색, 바깥은 투명', bd.w === 96 && bd.p[0][3] === 0 && bd.p[1].slice(0, 3).join() === '255,255,255' && bd.p[1][3] > 200, bd);

  // 2) 서버: 로고 원본 읽기(이 사이트가 올린 로고는 드라이브에서), 검사
  const logo = await api('apiLogoImage', tA);
  const lb = Buffer.from(logo.split(',')[1], 'base64');
  check('로고 원본을 드라이브에서 읽어 줌', /^data:image\/png;base64,/.test(logo) && pngWH(lb).join() === '300,150', pngWH(lb));
  check('로고가 다르면 저장하지 않음', /로고가 바뀌어/.test(await apiErr('apiSetBrandIcons', tA, { logo: 'https://logo.test/x.png', bg: '#ffffff', icons: {} })));
  check('크기가 다르면 거절', /아이콘 이미지가 올바르지/.test(await apiErr('apiSetBrandIcons', tA, { logo: logoUrl, bg: '#ffffff', icons: { 'any-192': 'data:image/png;base64,' + CLEAR.toString('base64'), 'apple-180': 'data:image/png;base64,' + CLEAR.toString('base64') } })));
  check('배경색 형식 검사', /배경색/.test(await apiErr('apiSetBrandIcons', tA, { logo: logoUrl, bg: 'red', icons: {} })));
  check('로그인 없이 거절', !!(await apiErr('apiLogoImage', 'nope')));

  // 3) 다시 저장해도(로고 그대로) 유지, 화면이 보낸 아이콘 정보는 무시
  const saved = await api('apiSaveTheme', tA, Object.assign({}, pub.theme, { siteTitle: '성문 기록 2', icons: { for: logoUrl, bg: '#000000', fav: 'https://evil.test/a.png', apple: 'https://evil.test/b.png' } }));
  check('로고가 그대로면 아이콘 유지(보낸 값은 무시)', saved.theme.icons && saved.theme.icons.fav === ic.fav && saved.theme.icons.bg === '#e6eee8', saved.theme.icons);

  // 4) 다시 열 때 이미 있으면 만들지 않음
  logoCalls = 0;
  await P.goto(BASE);
  await P.waitForSelector('#feed');
  await P.waitForTimeout(5000);
  check('이미 있으면 다시 만들지 않음', logoCalls === 0 && iconFiles(await state()).length === 3, logoCalls);

  // 5) 로고를 다른 주소로 바꾸면 아이콘 정보를 지우고 예전 아이콘 파일도 삭제
  const swapped = await api('apiSaveTheme', tA, Object.assign({}, saved.theme, { logoUrl: 'https://logo.test/other.png' }));
  s = await state();
  check('로고를 바꾸면 아이콘 정보를 지우고 예전 파일도 삭제', swapped.theme.icons === null && iconFiles(s).length === 0, [swapped.theme.icons, iconFiles(s)]);
  // 접속하면 서버에서 로고를 받아 그림(바깥 주소를 못 받는 흉내 서버라 실패 → 로고 그대로, 화면 오류 없음)
  await P.goto(BASE);
  await P.waitForSelector('#feed');
  await P.waitForTimeout(5500);
  const after = await P.evaluate(() => document.querySelector('link[rel=icon]').href);
  check('아이콘을 못 만들면 로고 그대로', after === 'https://logo.test/other.png' && logoCalls === 1, [after, logoCalls]);

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`[${process.env.MODE || 'gas'}] ${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
