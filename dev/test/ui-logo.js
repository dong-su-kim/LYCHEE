// 로고: 기본 리치 그림이 보이는 곳마다 꾸미기의 로고로(화면·알림 아이콘), 설치 앱 이름·아이콘(app.webmanifest)
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-logo.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const { execSync } = require('child_process');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const manifest = () => fetch(BASE + 'app.webmanifest').then(async r => ({ type: r.headers.get('content-type'), m: await r.json() }));
const sql = s => execSync(`npx wrangler d1 execute DB --local --json --command ${JSON.stringify(s)}`, { cwd: '/home/claude/rp-cf/worker', stdio: ['ignore', 'pipe', 'ignore'] });
const FX = {"sq.png": "iVBORw0KGgoAAAANSUhEUgAAAgAAAAIAAQMAAADOtka5AAAAA1BMVEUAAACnej3aAAAANklEQVR42u3BAQEAAACCIP+vbkhAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB8G4IAAAFjdVCkAAAAAElFTkSuQmCC", "small.png": "iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAIAAAD/gAIDAAAANElEQVR4Xu3BAQ0AAADCoPdPbQ43oAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAfgx1lAABHywbagAAAABJRU5ErkJggg==", "wide.jpg": "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKT/wAARCADIASwDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwChRRRXpnCFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAf/9k=", "prog.jpg": "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKT/wgARCAFAAUADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAT/xAAWAQEBAQAAAAAAAAAAAAAAAAAAAwT/2gAMAwEAAhADEAAAAZxpgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB/8QAFBABAAAAAAAAAAAAAAAAAAAAoP/aAAgBAQABBQJIH//EABQRAQAAAAAAAAAAAAAAAAAAAID/2gAIAQMBAT8BSH//xAAUEQEAAAAAAAAAAAAAAAAAAACA/9oACAECAQE/AUh//8QAFBABAAAAAAAAAAAAAAAAAAAAoP/aAAgBAQAGPwJIH//EABQQAQAAAAAAAAAAAAAAAAAAAKD/2gAIAQEAAT8hSB//2gAMAwEAAgADAAAAEPvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvv/EABQRAQAAAAAAAAAAAAAAAAAAAID/2gAIAQMBAT8QSH//xAAUEQEAAAAAAAAAAAAAAAAAAACA/9oACAECAQE/EEh//8QAFBABAAAAAAAAAAAAAAAAAAAAoP/aAAgBAQABPxBIH//Z", "g.gif": "R0lGODdhyADIAIAAAAAAAAAAACwAAAAAyADIAEAI/wABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtKnTp1CjSp1KtarVq1izat3KtavXr2DDih1LtqzZs2jTql3Ltq3bt3Djyp1Lt67du3jz6t3Lt6/fv4ADCx5MuLDhw4gTK17MuLHjx5AjS55MubLly5gza97MubPnz6BDix5NurTp06hTq17NurXr17Bjy55Nu7bt27hz697Nu7fv38CDCx9OvLjx48iTK1/OvLnz59CjS59Ovbr169iza9/Ovbv37+DDi0YfT768+fPo06tfz769+/fw48ufT7++/fv48+vfz7+///8ABijggAQWaOCBCCao4IIMNujggxBGKOGEFFZo4YUYZqhhWAEBADs=", "lossy.webp": "UklGRqoAAABXRUJQVlA4IJ4AAADwEACdASoAAQABPm02mUmkIyKhICgAgA2JaW7hdrEbQAnsA99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk4UAA/v/UuAAAAAAAAAAAAA==", "lossless.webp": "UklGRioAAABXRUJQVlA4TB0AAAAvAEEvAAdQgVQIIAAKmv7HEJAk/v9PRfQ/7X99AAA=", "alpha.webp": "UklGRoIBAABXRUJQVlA4WAoAAAAQAAAAjwEAjwEAQUxQSBYAAAABB1CyiAgAKNL//xTR/9T//ve//0UEVlA4IEYBAADQJACdASqQAZABPm02mUmkIyKhIAgAgA2JaW7hd2EbQAnsA99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJwoAA/v/qXAAAAAAAAAAAAAAAAAAAAAAAAA=="};
const LOGO = 'https://logo.test/mark.png';

(async () => {
  // 1) 이미지 앞부분으로 종류·크기 읽기, 설치 앱 아이콘으로 쓸 수 있는지
  const { imageSize, logoIcons } = await import('/home/claude/rp-cf/worker/src/brand.js');
  const sz = f => imageSize(new Uint8Array(Buffer.from(FX[f], 'base64')));
  const want = { 'sq.png': ['image/png', 512, 512], 'small.png': ['image/png', 100, 100], 'wide.jpg': ['image/jpeg', 300, 200], 'prog.jpg': ['image/jpeg', 320, 320],
    'g.gif': ['image/gif', 200, 200], 'lossy.webp': ['image/webp', 256, 256], 'lossless.webp': ['image/webp', 257, 190], 'alpha.webp': ['image/webp', 400, 400] };
  const bad = Object.keys(want).filter(f => { const s = sz(f); return !s || s.type !== want[f][0] || s.w !== want[f][1] || s.h !== want[f][2]; });
  check('PNG·JPEG(점진)·GIF·WebP(손실·무손실·투명) 크기 읽기', bad.length === 0, bad.map(f => [f, sz(f)]));
  check('이미지가 아니면 모름', imageSize(new TextEncoder().encode('<html>not an image</html>')) === null);
  check('정사각형 144px 이상이면 앱 아이콘으로', !!logoIcons({ url: LOGO, type: 'image/png', w: 512, h: 512 }));
  check('정사각형이 아니면 기본 아이콘', logoIcons({ url: LOGO, type: 'image/jpeg', w: 300, h: 200 }) === null);
  check('144px보다 작으면 기본 아이콘', logoIcons({ url: LOGO, type: 'image/png', w: 100, h: 100 }) === null);
  check('크기를 못 읽었으면 기본 아이콘', logoIcons({ url: LOGO, type: '', w: 0, h: 0 }) === null);

  // 2) 앱 정보 파일: 처음엔 리치·기본 아이콘
  const html = await fetch(BASE).then(r => r.text());
  check('사이트가 서버가 만드는 앱 정보 파일을 가리킴', /<link rel="manifest" href="app\.webmanifest">/.test(html));
  let r = await manifest();
  check('앱 정보 파일 형식', /application\/manifest\+json/.test(r.type || ''), r.type);
  check('처음엔 앱 이름 리치, 기본 아이콘', r.m.name === '리치' && r.m.short_name === '리치' && r.m.icons.some(i => i.purpose === 'maskable'), r.m);
  check('앱 id·범위는 그대로(설치한 앱이 새 앱으로 바뀌지 않게)', r.m.id === './' && r.m.start_url === './' && r.m.scope === './' && r.m.display === 'standalone', r.m);

  const tA = await signup('lothar', 'pw-lothar-1');
  await api('apiSaveTheme', tA, { siteTitle: '성문 기록', logoUrl: LOGO });
  r = await manifest();
  check('사이트 이름이 앱 이름으로', r.m.name === '성문 기록' && r.m.short_name === '성문 기록', r.m);
  check('로고 크기를 못 읽으면 기본 아이콘 그대로', r.m.icons.length === 3 && r.m.icons[0].src === 'icons/icon-192.png', r.m.icons);
  // 서버가 읽어 둔 로고 크기(여기서는 바깥 주소에 못 나가서 직접 넣음)
  sql(`INSERT OR REPLACE INTO meta (k, v) VALUES ('logo_info', '${JSON.stringify({ url: LOGO, at: Date.now(), w: 512, h: 512, type: 'image/png' })}')`);
  r = await manifest();
  check('정사각형 로고면 앱 아이콘이 로고로', r.m.icons.length === 1 && r.m.icons[0].src === LOGO && r.m.icons[0].sizes === '512x512' && r.m.icons[0].purpose === 'any', r.m.icons);
  sql(`INSERT OR REPLACE INTO meta (k, v) VALUES ('logo_info', '${JSON.stringify({ url: LOGO, at: Date.now(), w: 600, h: 300, type: 'image/png' })}')`);
  r = await manifest();
  check('가로로 긴 로고면 기본 아이콘', r.m.icons[0].src === 'icons/icon-192.png', r.m.icons);
  sql(`INSERT OR REPLACE INTO meta (k, v) VALUES ('logo_info', '${JSON.stringify({ url: 'https://logo.test/old.png', at: Date.now(), w: 512, h: 512, type: 'image/png' })}')`);
  r = await manifest();
  check('예전 로고의 크기 기록은 쓰지 않음', r.m.icons[0].src === 'icons/icon-192.png', r.m.icons);

  // 3) 화면: 기본 그림 자리마다 로고
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 1300, height: 900 } });
  await ctx.route('https://logo.test/**', route => route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from(FX['sq.png'], 'base64') }));
  await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  // 시작 화면에 기본 그림이 한 번이라도 그려졌는지 적어 둡니다
  await ctx.addInitScript(() => {
    window.__bootMark = false;
    new MutationObserver(() => { if (document.querySelector('#boot svg use[href="#mark"]')) window.__bootMark = true; })
      .observe(document, { childList: true, subtree: true });
  });
  const P = await ctx.newPage();
  P.on('pageerror', e => errors.push(String(e)));
  P.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
  await P.goto(BASE);
  await P.waitForSelector('#feed');
  await P.waitForTimeout(600);
  const srcs = await P.evaluate(() => ({
    brand: (document.querySelector('.brand .logo-img') || {}).src,
    boot: (document.querySelector('#boot .logo-img') || {}).src,
    pp: (document.querySelector('#presence .pp-mark .logo-img') || {}).src,
    ppAlt: (document.querySelector('#presence .pp-mark .logo-img') || {}).alt,
    icon: document.querySelector('link[rel=icon]').href,
  }));
  check('왼쪽 메뉴 로고', srcs.brand === LOGO, srcs);
  check('시작 화면 로고', srcs.boot === LOGO, srcs);
  check('멤버 목록 머리 로고(옆 글이 있어 그림 설명은 비움)', srcs.pp === LOGO && srcs.ppAlt === '', srcs);
  check('브라우저 탭 아이콘 로고', srcs.icon === LOGO, srcs);
  await P.click('.rail .nav[data-nav="notifs"]');
  await P.waitForSelector('#nlist .empty');
  const empty = await P.evaluate(() => { const i = document.querySelector('#nlist .empty .logo-img'); return i && { src: i.src, w: i.getBoundingClientRect().width }; });
  check('빈 화면 그림도 로고', empty && empty.src === LOGO && Math.round(empty.w) === 48, empty);
  const brand = await P.evaluate(() => caches.open('lychee-meta').then(c => c.match('brand')).then(x => (x ? x.json() : null)));
  check('앱 알림 아이콘용으로 로고를 적어 둠', brand && brand.logo === LOGO && brand.title === '성문 기록', brand);

  // 다시 열 때: 기본 그림이 비치지 않고 처음부터 로고
  await P.goto(BASE);
  await P.waitForSelector('#feed');
  await P.waitForTimeout(400);
  check('다시 열 때 시작 화면에 기본 그림이 비치지 않음', !(await P.evaluate(() => window.__bootMark)));

  // 로고를 지우면 기본 그림으로
  await api('apiSaveTheme', tA, { siteTitle: '성문 기록', logoUrl: '' });
  await P.goto(BASE);
  await P.waitForSelector('#feed');
  await P.waitForTimeout(800);
  const back = await P.evaluate(() => ({
    brand: !!document.querySelector('.brand .logo-slot svg use[href="#mark"]'),
    pp: !!document.querySelector('#presence .pp-mark svg use[href="#mark"]'),
    img: document.querySelectorAll('.logo-img').length,
  }));
  check('로고를 지우면 기본 그림으로', back.brand && back.pp && back.img === 0, back);
  const brand2 = await P.evaluate(() => caches.open('lychee-meta').then(c => c.match('brand')).then(x => (x ? x.json() : null)));
  check('알림 아이콘용 기록도 비움', brand2 && brand2.logo === '', brand2);

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
