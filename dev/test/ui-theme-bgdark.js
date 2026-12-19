// 꾸미기: 어두운 화면 배경 이미지를 따로(비우면 밝은 화면 이미지를 같이 씀). 미리 보기 밝기, 저장, 기기 밝기, 사이트 기본 꾸미기(로그인 화면), 서버 검사
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-theme-bgdark.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const zlib = require('zlib');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = __dirname + '/shots';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const apiRaw = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json());
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
// 한 가지 색 PNG(시험 이미지 주소를 이 그림으로 돌려줌)
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = buf => { let c = 0xffffffff; for (const x of buf) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4), t = Buffer.from(type), c = Buffer.alloc(4); len.writeUInt32BE(data.length); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]); };
const png = rgb => { const w = 8, h = 8, hdr = Buffer.alloc(13); hdr.writeUInt32BE(w, 0); hdr.writeUInt32BE(h, 4); hdr[8] = 8; hdr[9] = 2; const row = Buffer.alloc(1 + w * 3); for (let x = 0; x < w; x++) row.set(rgb, 1 + x * 3); return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', hdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), chunk('IEND', Buffer.alloc(0))]); };
const LIGHT = 'https://img.test/light.png', DARK = 'https://img.test/dark.png';

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1');
  await api('apiCreatePost', tA, '배경 시험 글', 0, 0, '');
  // ── 서버 검사 ──
  let r = await api('apiSaveMyTheme', tA, { preset: 'auto', bg: { url: LIGHT, urlDark: DARK, fit: 'cover' } });
  check('어두운 화면 배경 이미지 저장', r.myTheme.bg.url === LIGHT && r.myTheme.bg.urlDark === DARK, r.myTheme.bg);
  const bad = await apiRaw('apiSaveMyTheme', tA, { preset: 'auto', bg: { url: LIGHT, urlDark: 'javascript:alert(1)' } });
  check('어두운 화면 배경 주소도 https만', !bad.ok && /어두운 화면 배경 이미지 주소는 https/.test(bad.error), bad);
  r = await api('apiSaveMyTheme', tA, { preset: 'auto', bg: { url: LIGHT } });
  check('예전 꾸미기(값 없음)는 빈 값으로', r.myTheme.bg.urlDark === '', r.myTheme.bg);
  await api('apiSaveMyTheme', tA, null);

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const open = async (scheme, token, w = 390) => {
    const ctx = await b.newContext({ viewport: { width: w, height: 844 }, colorScheme: scheme });
    await ctx.route('https://img.test/**', rt => rt.fulfill({ status: 200, contentType: 'image/png', body: png(/dark/.test(rt.request().url()) ? [20, 20, 40] : [240, 230, 200]) }));
    if (token) await ctx.addInitScript(t => { try { localStorage.setItem('rp.token', t); } catch (e) { /* */ } }, token);
    const P = await ctx.newPage();
    P.on('pageerror', e => errors.push(String(e)));
    await P.goto(BASE);
    await P.waitForSelector(token ? '#feed .post' : '#auth:not([hidden])');
    return { ctx, P };
  };
  const shown = P => P.evaluate(() => ({ scheme: document.documentElement.dataset.scheme, img: document.body.style.backgroundImage }));

  // ── 꾸미기 화면 ──
  const A = await open('light', tA);
  await A.P.evaluate(() => { location.hash = '#/theme'; });
  await A.P.waitForSelector('#theme-form [name="bg-url-dark"]');
  const labels = await A.P.$$eval('#theme-form .bg-mode', els => els.map(e => e.textContent));
  check('배경 이미지: 밝은 화면·어두운 화면 칸', labels.join('/') === '밝은 화면/어두운 화면', labels);
  await A.P.fill('#theme-form [name="bg-url"]', LIGHT);
  await A.P.waitForTimeout(150);
  let s = await shown(A.P);
  check('밝은 화면 이미지만: 미리 보기에 적용', s.scheme === 'light' && s.img.includes('light.png'), s);
  await A.P.fill('#theme-form [name="bg-url-dark"]', DARK);
  await A.P.press('#theme-form [name="bg-url-dark"]', 'Tab'); // 칸을 벗어나면(change) 미리 보기가 어두운 화면으로
  await A.P.waitForFunction(() => document.documentElement.dataset.scheme === 'dark', null, { timeout: 5000 }).catch(() => {});
  s = await shown(A.P);
  const tab = await A.P.$eval('[data-pal-tab="dark"]', el => el.getAttribute('aria-selected'));
  check('어두운 화면 이미지를 넣으면 미리 보기가 어두운 화면으로(그 이미지)', s.scheme === 'dark' && s.img.includes('dark.png') && tab === 'true', [s, tab]);
  await A.P.screenshot({ path: SHOTS + '/theme-bgdark-1-dark.png', fullPage: true });
  // 다시 밝은 쪽으로: 밝은 화면 이미지를 고치면
  await A.P.fill('#theme-form [name="bg-url"]', LIGHT + '?v=2');
  await A.P.press('#theme-form [name="bg-url"]', 'Tab');
  await A.P.waitForFunction(() => document.documentElement.dataset.scheme === 'light', null, { timeout: 5000 }).catch(() => {});
  s = await shown(A.P);
  check('밝은 화면 이미지를 고치면 미리 보기가 밝은 화면으로', s.scheme === 'light' && s.img.includes('light.png?v=2'), s);
  // 미리 보기 칸(작은 그림)도 각자
  const prevs = await A.P.$$eval('#theme-form .img-field .bg-prev', els => els.map(e => e.style.backgroundImage));
  check('칸마다 작은 미리 보기', prevs.length === 2 && prevs[0].includes('light.png') && prevs[1].includes('dark.png'), prevs);
  // ‘늘 밝게’ 안내
  await A.P.click('[data-set-scheme="light"]');
  await A.P.waitForTimeout(200);
  const hint = await A.P.$eval('#theme-form [name="bg-url-dark"]', el => el.closest('.img-field').nextElementSibling.textContent);
  check('‘늘 밝게’에서는 어두운 화면 이미지를 쓰지 않는다고 안내', /‘늘 밝게’에서는 어두운 화면 이미지를 쓰지 않습니다/.test(hint), hint);
  await A.P.click('[data-set-scheme="system"]');
  await A.P.waitForTimeout(200);
  await A.P.click('[data-act="theme-save"]');
  await A.P.waitForTimeout(800);
  await A.ctx.close();

  // ── 저장한 뒤: 기기 밝기에 따라 ──
  const L = await open('light', tA);
  s = await shown(L.P);
  check('기기가 밝은 모드: 밝은 화면 이미지', s.scheme === 'light' && s.img.includes('light.png?v=2') && !s.img.includes('dark.png'), s);
  await L.ctx.close();
  const D = await open('dark', tA);
  s = await shown(D.P);
  check('기기가 어두운 모드: 어두운 화면 이미지', s.scheme === 'dark' && s.img.includes('dark.png'), s);
  // 기기 밝기를 바꾸면 바로
  await D.P.emulateMedia({ colorScheme: 'light' });
  await D.P.waitForTimeout(300);
  s = await shown(D.P);
  check('쓰는 중에 기기 밝기를 바꾸면 이미지도 바로 바뀜', s.scheme === 'light' && s.img.includes('light.png?v=2'), s);
  await D.ctx.close();

  // 어두운 화면 이미지를 비우면 밝은 화면 이미지를 같이 씀
  await api('apiSaveMyTheme', tA, { preset: 'auto', scheme: 'system', bg: { url: LIGHT, urlDark: '' } });
  const D2 = await open('dark', tA);
  s = await shown(D2.P);
  check('어두운 화면 이미지가 비면 밝은 화면 이미지를 그대로', s.scheme === 'dark' && s.img.includes('light.png'), s);
  await D2.ctx.close();

  // ── 사이트 기본 꾸미기: 로그인 화면도 기기 밝기에 따라 ──
  await api('apiSaveMyTheme', tA, null);
  await api('apiSaveTheme', tA, { preset: 'auto', scheme: 'system', bg: { url: LIGHT, urlDark: DARK, fit: 'cover', fixed: true, dim: 0, panel: 100 } });
  const G1 = await open('dark', null);
  s = await shown(G1.P);
  check('로그인 화면(어두운 모드): 사이트의 어두운 화면 이미지', s.scheme === 'dark' && s.img.includes('dark.png'), s);
  await G1.P.screenshot({ path: SHOTS + '/theme-bgdark-2-login.png' });
  await G1.ctx.close();
  const G2 = await open('light', null);
  s = await shown(G2.P);
  check('로그인 화면(밝은 모드): 사이트의 밝은 화면 이미지', s.scheme === 'light' && s.img.includes('light.png') && !s.img.includes('dark.png'), s);
  await G2.ctx.close();
  // 사이트 관리 화면에도 칸
  const S2 = await open('light', tA, 1100);
  await S2.P.evaluate(() => { location.hash = '#/siteadmin'; });
  await S2.P.waitForSelector('#theme-form [name="bg-url-dark"]', { timeout: 10000 }).catch(() => {});
  check('사이트 관리(기본 꾸미기)에도 어두운 화면 배경 칸', !!(await S2.P.$('#theme-form [name="bg-url-dark"]')) && (await S2.P.$eval('#theme-form [name="bg-url-dark"]', el => el.value)) === DARK);
  await S2.ctx.close();
  await api('apiSaveTheme', tA, { preset: 'auto' });

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const pass = results.filter(Boolean).length;
  console.log(`${pass}/${results.length} 통과`);
  process.exit(pass === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
