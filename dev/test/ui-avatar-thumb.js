// 작게 보이는 아바타를 곱게: 이미지를 받은 뒤 화면 크기(기기 픽셀)에 맞춰 반씩 줄인 캔버스로 덮음(가는 선이 끊겨 보이지 않게)
// 1px 줄무늬 그림은 곱게 줄이면 고른 회색, 픽셀을 건너뛰며 줄이면 물결무늬가 됩니다
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-avatar-thumb.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const zlib = require('zlib');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = buf => { let c = 0xffffffff; for (const x of buf) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4), t = Buffer.from(type), c = Buffer.alloc(4); len.writeUInt32BE(data.length); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]); };
const png = (w, h, px) => { const hdr = Buffer.alloc(13); hdr.writeUInt32BE(w, 0); hdr.writeUInt32BE(h, 4); hdr[8] = 8; hdr[9] = 2; const rows = []; for (let y = 0; y < h; y++) { const row = Buffer.alloc(1 + w * 3); for (let x = 0; x < w; x++) row.set(px(x, y), 1 + x * 3); rows.push(row); } return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', hdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]); };
// 480×480 1px 세로 줄무늬(검정·흰색) / 같은 크기의 파란 그림(바꾼 뒤 확인용)
const IMG = { 'stripes.png': png(480, 480, x => (x % 2 ? [255, 255, 255] : [0, 0, 0])), 'blue.png': png(480, 480, () => [40, 90, 200]) };

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  const meA = await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: 'https://img.test/stripes.png', headerUrl: '', color: '#3b6ea5' });
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#a5662a' });
  let last = await api('apiCreatePost', tA, '타래 시작', 0, 0, '');
  for (let i = 0; i < 5; i++) last = await api('apiCreatePost', i % 2 ? tB : tA, `이어진 글 ${i}`, last.id, 0, '');
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  // 화면을 찍어 아바타 안쪽(가운데 60%)의 밝기 평균·표준편차
  const tone = async (P, sel) => {
    const box = await P.$eval(sel, e => { const r = e.getBoundingClientRect(); return { x: r.x + r.width * 0.2, y: r.y + r.height * 0.2, width: r.width * 0.6, height: r.height * 0.6 }; });
    const shot = await P.screenshot({ clip: box });
    return P.evaluate(async b64 => {
      const im = new Image(); im.src = 'data:image/png;base64,' + b64; await im.decode();
      const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data; let s = 0, s2 = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) { const v = (d[i] + d[i + 1] + d[i + 2]) / 3; s += v; s2 += v * v; n++; }
      const m = s / n; return { mean: Math.round(m), sd: Math.round(Math.sqrt(Math.max(0, s2 / n - m * m)) * 10) / 10 };
    }, shot.toString('base64'));
  };
  for (const [w, h, dpr, tag] of [[1100, 800, 1, '넓은 화면 1배'], [390, 844, 3, '휴대폰 3배'], [1100, 800, 2, '넓은 화면 2배']]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
    await ctx.route('https://img.test/**', r => { const f = IMG[r.request().url().split('/').pop()]; return f ? r.fulfill({ status: 200, contentType: 'image/png', body: f }) : r.fulfill({ status: 404 }); });
    await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
    const P = await ctx.newPage();
    P.on('pageerror', e => errors.push(String(e)));
    await P.goto(BASE);
    await P.waitForSelector('#feed .post');
    await P.waitForFunction(() => document.querySelector('#feed .post .av.is-thumb'), null, { timeout: 8000 }).catch(() => {});
    const st = await P.$$eval('#feed .post .av', (els, dpr) => els.filter(e => e.getBoundingClientRect().width && e.querySelector('img')).map(e => {
      const c = e.querySelector(':scope > canvas'), css = e.getBoundingClientRect().width;
      return { thumb: e.classList.contains('is-thumb'), cw: c ? c.width : 0, want: Math.round(css * dpr), imgHidden: getComputedStyle(e.querySelector('img')).visibility === 'hidden', letter: getComputedStyle(e).color };
    }), dpr);
    check(`${tag}: 글 옆 아바타마다 기기 픽셀 크기의 캔버스(이미지는 숨김, 첫 글자도 숨김)`, st.length >= 2 && st.every(x => x.thumb && x.cw === x.want && x.imgHidden && x.letter === 'rgba(0, 0, 0, 0)'), st);
    const t1 = await tone(P, '#feed .post .av.is-thumb');
    check(`${tag}: 1px 줄무늬가 고른 회색으로(물결무늬 없음)`, Math.abs(t1.mean - 128) <= 14 && t1.sd <= 12, t1);
    // 비교: 같은 그림을 픽셀을 건너뛰며 줄이면(일부 브라우저·그래픽 처리에서 생기는 일) 물결무늬
    await P.evaluate(() => { const a = document.querySelector('#feed .post .av.is-thumb'); a.classList.remove('is-thumb'); a.querySelector('canvas').remove(); a.querySelector('img').style.imageRendering = 'pixelated'; });
    await P.waitForTimeout(150);
    const t0 = await tone(P, '#feed .post .av img');
    check(`${tag}: (비교) 건너뛰며 줄이면 물결무늬나 한쪽 색만 — 시험이 차이를 알아봄`, t0.sd > Math.max(20, t1.sd * 3) || Math.abs(t0.mean - 128) > 40, { t0, t1 });

    // 접힌 글은 펼쳐서 보이게 될 때
    const fold = await P.$('#feed .feed-fold');
    if (fold) {
      await fold.click();
      await P.waitForTimeout(500);
      const un = await P.$$eval('#feed .post .av', els => els.filter(e => e.getBoundingClientRect().width && e.querySelector('img') && e.closest('.post').getBoundingClientRect().top < innerHeight).map(e => e.classList.contains('is-thumb') || !!e.querySelector('img').style.imageRendering));
      check(`${tag}: 펼친 글의 아바타도 곱게`, un.length >= 3 && un.every(Boolean), un);
    }
    // 프로필 화면의 큰 아바타·멤버 목록
    await P.evaluate(id => { location.hash = '#/user/' + id; }, meA.id);
    await P.waitForSelector('.p-top .av');
    await P.waitForFunction(() => document.querySelector('.p-top .av.is-thumb'), null, { timeout: 8000 }).catch(() => {});
    const big = await P.$eval('.p-top .av', (e, dpr) => ({ thumb: e.classList.contains('is-thumb'), cw: (e.querySelector('canvas') || {}).width, want: Math.round(e.getBoundingClientRect().width * dpr) }), dpr);
    check(`${tag}: 프로필 큰 아바타도`, big.thumb && big.cw === big.want, big);
    const t2 = await tone(P, '.p-top .av');
    // 3배 화면의 큰 아바타는 480 → 276(1.74배)이라 1px 줄무늬 같은 극단적인 그림에는 약한 물결이 남음(그대로 줄이면 50~70)
    check(`${tag}: 큰 아바타도 고른 회색`, Math.abs(t2.mean - 128) <= 14 && t2.sd <= (dpr === 3 ? 20 : 12), t2);
    // 크게 보기는 원래 이미지로
    await P.click('.p-top .av-view');
    await P.waitForSelector('.lightbox');
    const lb = await P.$eval('.lightbox .lb-fig img', i => ({ src: i.getAttribute('src'), nw: i.naturalWidth }));
    check(`${tag}: 눌러서 크게 보기는 원래 이미지(480px)`, lb.src === 'https://img.test/stripes.png' && lb.nw === 480, lb);
    await P.keyboard.press('Escape');
    await ctx.close();
  }

  // 프로필 이미지를 바꾸면 새 이미지로(예전 것을 다시 쓰지 않음)
  const ctx = await b.newContext({ viewport: { width: 1100, height: 800 }, deviceScaleFactor: 1 });
  await ctx.route('https://img.test/**', r => { const f = IMG[r.request().url().split('/').pop()]; return f ? r.fulfill({ status: 200, contentType: 'image/png', body: f }) : r.fulfill({ status: 404 }); });
  await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tB);
  const P = await ctx.newPage();
  P.on('pageerror', e => errors.push(String(e)));
  await P.goto(BASE);
  await P.waitForSelector('#feed .post .av.is-thumb');
  await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: 'https://img.test/blue.png', headerUrl: '', color: '#3b6ea5' });
  await P.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await P.waitForFunction(() => [...document.querySelectorAll('#feed .post .av img')].some(i => /blue/.test(i.src)), null, { timeout: 15000 }).catch(() => {});
  await P.waitForTimeout(600);
  const blue = await P.evaluate(() => {
    const a = [...document.querySelectorAll('#feed .post .av')].find(e => e.querySelector('img') && /blue/.test(e.querySelector('img').src));
    return a ? { thumb: a.classList.contains('is-thumb'), canvases: a.querySelectorAll('canvas').length } : null;
  });
  const tb = blue ? await tone(P, '#feed .post .av.is-thumb') : null;
  check('프로필 이미지를 바꾸면 새 이미지로 다시 곱게(파란색)', blue && blue.thumb && blue.canvases === 1 && tb && tb.mean < 120 && tb.sd < 6, { blue, tb });
  await ctx.close();

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const pass = results.filter(Boolean).length;
  console.log(`${pass}/${results.length} 통과`);
  process.exit(pass === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
