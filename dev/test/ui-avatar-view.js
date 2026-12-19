// 프로필 이미지 크게 보기: 프로필 화면의 아바타·헤더, NPC 정보 창의 아바타를 누르면 이미지 보기 창으로 엽니다
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-avatar-view.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const fs = require('fs');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = __dirname + '/shots';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };

// 시험용 이미지(가로로 긴 480×360, 작은 96×96, 헤더 1600×600): 한 가지 색 PNG를 바로 만듭니다
const zlib = require('zlib');
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = buf => { let c = 0xffffffff; for (const x of buf) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4), t = Buffer.from(type), c = Buffer.alloc(4); len.writeUInt32BE(data.length); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]); };
// px(x, y) → [r, g, b] 또는 [r, g, b, a](투명 PNG)
const png = (w, h, px) => {
  const a = px(0, 0).length === 4, n = a ? 4 : 3;
  const hdr = Buffer.alloc(13); hdr.writeUInt32BE(w, 0); hdr.writeUInt32BE(h, 4); hdr[8] = 8; hdr[9] = a ? 6 : 2;
  const rows = [];
  for (let y = 0; y < h; y++) { const row = Buffer.alloc(1 + w * n); for (let x = 0; x < w; x++) row.set(px(x, y), 1 + x * n); rows.push(row); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', hdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
};
// small.png: 가운데가 비어 있는 투명 배경 이미지(윗줄만 칠함) — 뒤에 첫 글자가 비치면 안 됨
const IMG = { 'av.png': png(480, 360, () => [200, 120, 60]), 'small.png': png(96, 96, (x, y) => y < 8 ? [60, 120, 200, 255] : [0, 0, 0, 0]), 'hd.png': png(1600, 600, () => [90, 160, 110]) };
const AV = 'https://img.test/av.png', SMALL = 'https://img.test/small.png', HD = 'https://img.test/hd.png', MISSING = 'https://img.test/missing.png';

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  const tC = await signup('nobody', 'pw-nobody-1'), tD = await signup('broken', 'pw-broken-1');
  const ID = {};
  ID.lothar = (await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: AV, headerUrl: HD, color: '#3b6ea5' })).id;
  ID.elena = (await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: SMALL, headerUrl: '', color: '#a5662a' })).id;
  ID.nobody = (await api('apiUpdateProfile', tC, { displayName: '이름만', bio: '', avatarUrl: '', headerUrl: '', color: '#6b8f4e' })).id;
  ID.broken = (await api('apiUpdateProfile', tD, { displayName: '깨진', bio: '', avatarUrl: MISSING, headerUrl: '', color: '#8a5a9e' })).id;
  const hans = (await api('apiSaveNpc', tA, { name: '집사 한스', handle: 'hans', avatarUrl: AV })).npc;
  const first = await api('apiCreatePost', tA, '로타르의 글', 0, 0, '');
  await api('apiCreatePost', tA, '한스가 끼어듦', first.id, 0, '', null, { id: hans.id });

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const open = async (w, h) => {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    await ctx.route('https://img.test/**', r => {
      const f = IMG[r.request().url().split('/').pop()];
      return f ? r.fulfill({ status: 200, contentType: 'image/png', body: f }) : r.fulfill({ status: 404, body: '' });
    });
    await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
    const P = await ctx.newPage();
    P.on('pageerror', e => errors.push(String(e)));
    P.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await P.goto(BASE);
    await P.waitForSelector('#feed .post');
    return { ctx, P };
  };
  const goProfile = async (P, handle) => {
    await P.evaluate(h => { location.hash = h; }, '#/user/' + ID[handle]);
    await P.waitForFunction(n => { const el = document.querySelector('.p-name'); return el && el.textContent === n; }, { lothar: '로타르', elena: '엘레나', nobody: '이름만', broken: '깨진' }[handle]);
    await P.waitForTimeout(400);
  };
  const lbInfo = P => P.evaluate(() => {
    const lb = document.querySelector('.lightbox');
    if (!lb) return null;
    const img = lb.querySelector('.lb-fig img'), r = img.getBoundingClientRect(), cap = lb.querySelector('figcaption');
    return { cls: lb.className, src: img.getAttribute('src'), alt: img.alt, w: Math.round(r.width), h: Math.round(r.height), nw: img.naturalWidth, nh: img.naturalHeight, capHidden: cap.hidden, focus: document.activeElement.className };
  });

  for (const [w, h] of [[1100, 900], [390, 844]]) {
    const tag = w > 600 ? '넓은 화면' : '휴대폰';
    const { ctx, P } = await open(w, h);

    // 로타르: 가로로 긴 프로필 이미지 + 헤더
    await goProfile(P, 'lothar');
    const btn = await P.$eval('.p-top .av-view', el => {
      const r = el.getBoundingClientRect(), av = el.querySelector('.av').getBoundingClientRect();
      return { label: el.getAttribute('aria-label'), w: Math.round(r.width), h: Math.round(r.height), aw: Math.round(av.width), cursor: getComputedStyle(el).cursor };
    }).catch(() => null);
    check(`${tag}: 프로필 이미지가 단추(이름 붙음, 크기 그대로)`, btn && btn.label === '로타르 프로필 이미지 크게 보기' && btn.w === 92 && btn.h === 92 && btn.aw === 92 && btn.cursor === 'zoom-in', btn);
    const top = await P.$eval('.p-top', el => { const a = el.querySelector('.av-view').getBoundingClientRect(), e = el.querySelector('.btn').getBoundingClientRect(); return { avLeft: Math.round(a.left), editRight: Math.round(e.right), sameBottom: Math.abs(a.bottom - e.bottom) < 2 }; });
    check(`${tag}: 프로필 위쪽 배치 그대로(이미지 왼쪽, 편집 단추 오른쪽)`, top.avLeft === (w > 600 ? top.avLeft : 20) && top.editRight > w * 0.6 && top.sameBottom, top);

    await P.click('.p-top .av-view');
    await P.waitForSelector('.lightbox');
    let lb = await lbInfo(P);
    const fitW = Math.min(480, w - (w > 600 ? 144 : 12));
    check(`${tag}: 누르면 이미지 보기 창(잘리지 않은 원래 비율)`, lb && /is-av/.test(lb.cls) && lb.src === AV && lb.nw === 480 && Math.abs(lb.w - fitW) <= 1 && Math.abs(lb.w / lb.h - 480 / 360) < 0.02, lb);
    check(`${tag}: 설명 줄 없이, 이미지 이름은 읽어 줌`, lb.capHidden && lb.alt === '로타르 프로필 이미지', lb);
    if (w > 600) await P.screenshot({ path: SHOTS + '/avatar-view-1-desktop.png' }); else await P.screenshot({ path: SHOTS + '/avatar-view-2-mobile.png' });
    await P.keyboard.press('Escape');
    await P.waitForTimeout(150);
    const back1 = await P.evaluate(() => ({ lb: !!document.querySelector('.lightbox'), focus: document.activeElement.classList.contains('av-view') }));
    check(`${tag}: Esc로 닫히고 초점은 이미지 단추로`, !back1.lb && back1.focus, back1);

    // 헤더
    await P.click('.p-header-view');
    await P.waitForSelector('.lightbox');
    lb = await lbInfo(P);
    check(`${tag}: 헤더 이미지도 크게 보기(프로필 꾸밈 없이)`, lb && !/is-av/.test(lb.cls) && lb.src === HD && lb.nw === 1600 && lb.w <= w && Math.abs(lb.w / lb.h - 1600 / 600) < 0.02, lb);
    // 휴대폰 뒤로 가기: 창만 닫히고 프로필 화면은 그대로
    await P.goBack();
    await P.waitForTimeout(400);
    const back2 = await P.evaluate(() => ({ lb: !!document.querySelector('.lightbox'), hash: location.hash, name: (document.querySelector('.p-name') || {}).textContent }));
    check(`${tag}: 뒤로 가기로 이미지 창만 닫힘`, !back2.lb && back2.name === '로타르' && back2.hash === '#/user/' + ID.lothar, back2);

    // 엘레나: 작은 이미지도 알아볼 만한 크기로
    await goProfile(P, 'elena');
    await P.click('.p-top .av-view');
    await P.waitForSelector('.lightbox');
    lb = await lbInfo(P);
    check(`${tag}: 작은(96px) 프로필 이미지는 화면에 맞춰 키움`, lb && lb.nw === 96 && Math.abs(lb.w - fitW) <= 1 && Math.abs(lb.w - lb.h) <= 1, lb);
    const lbBg = await P.$eval('.lightbox', el => ({ c: el.style.getPropertyValue('--c'), bg: getComputedStyle(el.querySelector('.lb-fig img')).backgroundColor }));
    check(`${tag}: 투명 배경 이미지는 아바타와 같은 바탕 위에 크게`, lbBg.c === '#a5662a' && lbBg.bg !== 'rgba(0, 0, 0, 0)', lbBg);
    await P.click('.lb-close');
    await P.waitForTimeout(150);
    // 투명한 부분으로 첫 글자가 비치지 않음: 아바타 가운데 점이 바탕색과 같아야 함
    const avBox = await P.$eval('.p-top .av', el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, color: getComputedStyle(el).color }; });
    const shot = await P.screenshot({ clip: { x: avBox.x, y: avBox.y, width: avBox.w, height: avBox.h } });
    const pix = await P.evaluate(async b64 => {
      const im = new Image(); im.src = 'data:image/png;base64,' + b64; await im.decode();
      const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, 0, 0);
      const d = g.getImageData(Math.round(im.width * 0.25), Math.round(im.height * 0.25), Math.round(im.width * 0.5), Math.round(im.height * 0.5)).data; // 가운데 네모(글자가 있던 자리)
      const set = new Set(); for (let i = 0; i < d.length; i += 4) { const k = [d[i], d[i + 1], d[i + 2]].join(','); if (d[i + 3] === 255) set.add(k); }
      const cx = (Math.round(im.height * 0.3) * im.width + Math.round(im.width / 2)) * 4;
      const all = g.getImageData(0, 0, im.width, im.height).data;
      return { colors: set.size, mid: [all[cx], all[cx + 1], all[cx + 2]] };
    }, shot.toString('base64'));
    check(`${tag}: 투명 배경 이미지 뒤로 첫 글자가 비치지 않음`, avBox.color === 'rgba(0, 0, 0, 0)' && pix.colors === 1, { color: avBox.color, pix });
    const noHd = await P.$('.p-header-view');
    check(`${tag}: 헤더 이미지가 없으면 헤더는 단추가 아님`, !noHd);

    // 이미지 없는 사람: 첫 글자 아바타는 단추가 아님
    await goProfile(P, 'nobody');
    const plain = await P.evaluate(() => ({ btn: !!document.querySelector('.p-top .av-view'), av: !!document.querySelector('.p-top > .av') }));
    check(`${tag}: 이미지가 없으면 누를 수 없는 첫 글자 아바타`, !plain.btn && plain.av, plain);

    // 불러오지 못한 이미지: 눌러도 빈 창을 열지 않음
    await goProfile(P, 'broken');
    await P.waitForTimeout(300);
    const brAv = await P.$eval('.p-top .av', el => ({ text: el.textContent, color: getComputedStyle(el).color, img: !!el.querySelector('img') }));
    check(`${tag}: 이미지를 못 불러오면 첫 글자가 다시 보임`, brAv.text === '깨' && !brAv.img && brAv.color !== 'rgba(0, 0, 0, 0)', brAv);
    const br = await P.$('.p-top .av-view');
    if (br) await br.click();
    await P.waitForTimeout(250);
    const brokenOpen = await P.$('.lightbox');
    check(`${tag}: 깨진 이미지는 눌러도 열지 않음`, !brokenOpen);

    // NPC 정보 창 위에서
    await P.goto(BASE);
    await P.waitForSelector('#feed .post');
    await P.waitForTimeout(300);
    await P.click('#feed .post [data-act="profile"][data-uid^="-"]');
    await P.waitForSelector('#modal .npc-card');
    const npcBtn = await P.$eval('#modal .npc-card .av-view', el => el.getAttribute('aria-label')).catch(() => null);
    check(`${tag}: NPC 정보 창의 이미지도 단추`, npcBtn === '집사 한스 프로필 이미지 크게 보기', npcBtn);
    await P.click('#modal .npc-card .av-view');
    await P.waitForSelector('.lightbox');
    const over = await P.evaluate(() => {
      const lb = document.querySelector('.lightbox'), r = lb.getBoundingClientRect();
      const top = document.elementFromPoint(r.width / 2, r.height / 2);
      return { onTop: lb.contains(top), src: lb.querySelector('img').getAttribute('src') };
    });
    check(`${tag}: NPC 이미지 창이 정보 창 위에 뜸`, over.onTop && over.src === AV, over);
    await P.keyboard.press('Escape');
    await P.waitForTimeout(150);
    const modalStill = await P.evaluate(() => ({ lb: !!document.querySelector('.lightbox'), modal: !document.querySelector('#modal').hidden, overflow: document.body.style.overflow }));
    check(`${tag}: Esc는 이미지 창만 닫고 정보 창은 남음`, !modalStill.lb && modalStill.modal && modalStill.overflow === 'hidden', modalStill);
    await ctx.close();
  }

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const pass = results.filter(Boolean).length;
  console.log(`${pass}/${results.length} 통과`);
  process.exit(pass === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
