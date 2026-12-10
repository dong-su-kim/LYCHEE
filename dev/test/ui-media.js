// 브라우저로: 글에 이미지 첨부(R2 저장소). 고르기·붙여넣기·빼기, 4장 제한, 올린 글의 이미지·실시간 전달,
// 크게 보기(←/→, Esc), CW 글은 이미지도 가림, 이미지만 있는 글, 수정(빼고 더하기), 촬영 위치 정보 지우기, 설정의 저장 위치, 휴대폰 받침
// 사용: R2=1 ./reset.sh && node ui-media.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const fs = require('fs');
const nodeCrypto = require('crypto');
const { execSync } = require('child_process');
const vm = require('vm');
const http = require('http');
const BASE = 'http://127.0.0.1:8787/';
const SHOTS = '/home/claude/rp-cf/test/shots';
const IMG = '/tmp/media-test/';
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 300) : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const b64 = u => Buffer.from(u).toString('base64');
const pbkdf2 = (pw, salt, it) => nodeCrypto.pbkdf2Sync(Buffer.from(pw), Buffer.from(salt, 'base64'), it, 32, 'sha256').toString('base64');
async function api(fn, ...args) {
  const j = await (await fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) })).json();
  if (!j.ok) throw new Error(j.error);
  return j.value;
}
async function signup(handle, pw) {
  const salt = b64(nodeCrypto.webcrypto.getRandomValues(new Uint8Array(16)));
  return api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: pbkdf2(pw, salt, 600000) });
}
async function settle(p) {
  await p.waitForFunction(() => !document.querySelector('.is-pending') && !document.querySelector('.mt-item.is-busy'), null, { timeout: 20000 }).catch(() => {});
}
const files = names => names.map(n => IMG + n);

(async () => {
  // ── 계정 두 개(가입은 서버로 바로, 프로필도) ──
  const A = await signup('lothar', 'pass-lothar-1');
  const B = await signup('elena', 'pass-elena-1');
  await api('apiUpdateProfile', A.token, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
  await api('apiUpdateProfile', B.token, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' });

  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const open = async (tok, vp, hash, csp) => {
    const ctx = await browser.newContext({ viewport: vp || { width: 1100, height: 860 }, acceptDownloads: true, bypassCSP: !!csp });
    await ctx.addInitScript(t => { try { localStorage.setItem('rp.token', t); } catch (e) { /* noop */ } }, tok);
    const p = await ctx.newPage();
    p.errs = [];
    p.on('pageerror', e => p.errs.push(e.message));
    p.on('dialog', d => d.dismiss());
    await p.goto(BASE + (hash || ''));
    await p.waitForSelector(hash ? '#thread-list' : '#feed', { timeout: 20000 });
    return p;
  };
  const pa = await open(A.token);
  const pb = await open(B.token);

  // ── 글쓰기 칸의 이미지 버튼 ──
  const comp = '#view .composer';
  check('홈 글쓰기 칸에 이미지 버튼', await pa.isVisible(comp + ' [data-media-pick]'));
  await pa.setInputFiles(comp + ' [data-media-file]', files(['a.jpg', 'b.png']));
  await pa.waitForFunction(s => document.querySelectorAll(s + ' .mt-item').length === 2, comp, { timeout: 5000 }).catch(() => {});
  check('두 장 고르면 미리 보기 두 칸', (await pa.$$(comp + ' .mt-item')).length === 2);
  await settle(pa);
  check('업로드가 끝나면 ‘업로드 중’ 표시가 사라짐', !(await pa.$(comp + ' .mt-item.is-busy')));
  await pa.fill(comp + ' textarea', '성문 앞 풍경 두 장');
  await pa.click(comp + ' [type=submit]');
  await settle(pa);
  check('올리고 나면 입력칸의 이미지가 비워짐', (await pa.$$(comp + ' .mt-item')).length === 0 && await pa.$eval(comp + ' .media-tray', e => e.hidden));
  const first = '#feed .post:not(.is-pending)';
  await pa.waitForSelector(first + ' .post-media.n2 img', { timeout: 10000 }).catch(() => {});
  const srcs = await pa.$$eval(first + ' .post-media img', is => is.map(i => i.getAttribute('src')));
  check('글에 이미지 두 장(서버의 /media/ 주소)', srcs.length === 2 && srcs.every(u => /\/media\/m\/\d+\/[\w-]{22}\.(jpg|png|webp)$/.test(u)), srcs);
  await pa.waitForFunction(() => Array.from(document.querySelectorAll('#feed .post .post-media img')).slice(0, 2).every(i => i.complete && i.naturalWidth > 0), null, { timeout: 10000 }).catch(() => {});
  const dims = await pa.$$eval('#feed .post .post-media img', is => is.slice(0, 2).map(i => [i.naturalWidth, i.naturalHeight]));
  check('큰 사진은 긴 쪽 2048px로 줄어듦, PNG는 크기 그대로', dims[0] && dims[0][0] === 2048 && dims[0][1] === 1365 && dims[1][0] === 800, dims);
  // 올라간 JPEG에 촬영 위치(GPS)가 남지 않았는지: 서버에서 받은 파일을 직접 봄
  const jpgUrl = srcs.find(u => /\.jpg$/.test(u));
  const jpg = Buffer.from(await (await fetch(jpgUrl)).arrayBuffer());
  fs.writeFileSync('/tmp/media-test/uploaded.jpg', jpg);
  const exifOut = execSync(`python3 -c "from PIL import Image; e=Image.open('/tmp/media-test/uploaded.jpg').getexif(); print(0x8825 in e, 0x010F in e)"`).toString().trim();
  check('올린 사진에는 촬영 위치·기기 정보가 없음', exifOut === 'False False', exifOut);
  const png = Buffer.from(await (await fetch(srcs.find(u => /\.png$/.test(u)) || srcs[1])).arrayBuffer());
  check('투명한 PNG는 PNG로(투명 유지)', png[0] === 0x89 && png[1] === 0x50);
  // 투명한 점이 없는 PNG(화면 캡처 등)는 JPEG로 올라감
  await pa.setInputFiles(comp + ' [data-media-file]', ['/home/claude/rp-sns/harness/fixtures/bg.png']);
  await settle(pa);
  await pa.fill(comp + ' textarea', '불투명한 PNG');
  await pa.click(comp + ' [type=submit]');
  await settle(pa);
  const opq = await pa.$$eval('#feed .post', ps => { const p = ps.find(x => /불투명한 PNG/.test(x.textContent)); const i = p && p.querySelector('.post-media img'); return i ? i.getAttribute('src') : ''; });
  const opqBytes = opq ? Buffer.from(await (await fetch(opq)).arrayBuffer()) : Buffer.alloc(0);
  check('투명한 점이 없는 PNG는 JPEG로(투명한 PNG는 위처럼 PNG 그대로)', /\.jpg$/.test(opq) && opqBytes[0] === 0xff && opqBytes[1] === 0xd8, opq);
  await api('apiDeletePost', A.token, await pa.$$eval('#feed .post', ps => Number((ps.find(x => /불투명한 PNG/.test(x.textContent)) || {}).dataset.id)));

  // ── 상대 화면 ──
  await pb.waitForSelector('#feed .post .post-media.n2', { timeout: 15000 }).catch(() => {});
  check('상대 화면에도 이미지 글이 바로 나타남', !!(await pb.$('#feed .post .post-media.n2')));

  // ── 크게 보기 ──
  await pb.click('#feed .post .post-media .pm-item[data-i="0"]');
  await pb.waitForSelector('.lightbox', { timeout: 3000 }).catch(() => {});
  check('이미지를 누르면 크게 보기(1 / 2)', (await pb.textContent('.lightbox .lb-count').catch(() => '')) === '1 / 2');
  await pb.screenshot({ path: SHOTS + '/media-2-lightbox.png' });
  await pb.keyboard.press('ArrowRight');
  check('→ 로 다음 이미지(2 / 2)', (await pb.textContent('.lightbox .lb-count')) === '2 / 2');
  await pb.keyboard.press('ArrowRight');
  check('끝에서 → 는 처음으로(1 / 2)', (await pb.textContent('.lightbox .lb-count')) === '1 / 2');
  await pb.keyboard.press('Escape');
  check('Esc로 닫기, 초점은 누른 이미지로', !(await pb.$('.lightbox')) && await pb.evaluate(() => document.activeElement && document.activeElement.classList.contains('pm-item')));
  await pb.click('#feed .post .post-media .pm-item[data-i="1"]');
  await pb.click('.lightbox', { position: { x: 30, y: 120 } });
  check('바깥을 누르면 닫힘', !(await pb.$('.lightbox')));

  // ── 이미지만 있는 글, CW 글 ──
  await pa.setInputFiles(comp + ' [data-media-file]', files(['c.jpg']));
  await settle(pa);
  await pa.click(comp + ' [type=submit]');
  await settle(pa);
  const only = await pa.$eval('#feed .post:not(.is-pending)', el => ({ id: +el.dataset.id, text: !!el.querySelector('.post-text'), pics: el.querySelectorAll('.post-media img').length, n1: el.querySelector('.post-media').classList.contains('n1') }));
  check('글 없이 이미지만 올리기(빈 글 칸 없이)', !only.text && only.pics === 1 && only.n1, only);
  await pa.click(comp + ' [data-cw-toggle]');
  await pa.fill(comp + ' [name=cw]', '피 묘사');
  await pa.fill(comp + ' textarea', '상처를 감싼 붕대');
  await pa.setInputFiles(comp + ' [data-media-file]', files(['e.jpg']));
  await settle(pa);
  await pa.click(comp + ' [type=submit]');
  await settle(pa);
  await pb.waitForFunction(() => { const p = document.querySelector('#feed .post'); return p && p.querySelector('.cw-box'); }, null, { timeout: 15000 }).catch(() => {});
  const cw = await pb.$eval('#feed .post', el => ({ hidden: el.querySelector('.post-media').hidden, label: (el.querySelector('.cw-pics') || {}).textContent }));
  check('CW 글: 이미지도 접혀 있고, 경고 옆에 ‘이미지 1장’', cw.hidden && cw.label === '이미지 1장', cw);
  await pb.click('#feed .post .cw-toggle');
  check('펼치면 글과 이미지가 함께 보임', await pb.$eval('#feed .post', el => !el.querySelector('.post-media').hidden && !el.querySelector('.post-text').hidden));
  await pb.click('#feed .post .cw-toggle');
  check('다시 접으면 함께 가려짐', await pb.$eval('#feed .post', el => el.querySelector('.post-media').hidden && el.querySelector('.post-text').hidden));

  // ── 4장 제한, 빼기, 붙여넣기 ──
  await pa.setInputFiles(comp + ' [data-media-file]', files(['a.jpg', 'b.png', 'c.jpg', 'e.jpg', 'f.jpg']));
  await pa.waitForSelector('.toast', { timeout: 3000 }).catch(() => {});
  const toast4 = await pa.textContent('.toast').catch(() => '');
  check('5장을 고르면 4장만, 안내 문구', (await pa.$$(comp + ' .mt-item')).length === 4 && /4장까지/.test(toast4), toast4);
  await settle(pa);
  await pa.click(comp + ' .mt-item:nth-child(2) .mt-del');
  check('✕ 로 한 장 빼기', (await pa.$$(comp + ' .mt-item')).length === 3);
  await pa.click(comp + ' [data-media-pick]');
  await pa.evaluate(async s => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 48;
    c.getContext('2d').fillRect(0, 0, 64, 48);
    const blob = await new Promise(r => c.toBlob(r, 'image/png'));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'paste.png', { type: 'image/png' }));
    document.querySelector(s + ' textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, comp);
  await pa.waitForFunction(s => document.querySelectorAll(s + ' .mt-item').length === 4, comp, { timeout: 5000 }).catch(() => {});
  check('이미지 붙여넣기(Ctrl+V)로도 첨부', (await pa.$$(comp + ' .mt-item')).length === 4);
  await settle(pa);
  await pa.screenshot({ path: SHOTS + '/media-3-tray.png' });
  await pa.fill(comp + ' textarea', '네 장');
  await pa.click(comp + ' [type=submit]');
  await settle(pa);
  check('네 장 글은 2×2', !!(await pa.$('#feed .post .post-media.n4')));

  // ── 수정: 한 장 빼고 한 장 더하기 ──
  const four = await pa.$eval('#feed .post', el => ({ id: +el.dataset.id, src: Array.from(el.querySelectorAll('.post-media img')).map(i => i.getAttribute('src')) }));
  await pa.click(`#feed .post[data-id="${four.id}"] [data-act=edit]`);
  await pa.waitForSelector('#modal .composer .mt-item', { timeout: 5000 }).catch(() => {});
  check('수정 창에 올린 이미지 네 장이 들어 있음', (await pa.$$('#modal .composer .mt-item')).length === 4);
  await pa.click('#modal .composer .mt-item:first-child .mt-del');
  await pa.setInputFiles('#modal .composer [data-media-file]', files(['d.gif']));
  await settle(pa);
  await pa.click('#modal .composer [type=submit]');
  await pa.waitForSelector('#modal', { state: 'hidden', timeout: 10000 }).catch(() => {});
  await settle(pa);
  const after = await pa.$eval(`#feed .post[data-id="${four.id}"]`, el => Array.from(el.querySelectorAll('.post-media img')).map(i => i.getAttribute('src')));
  check('수정 후: 첫 장은 빠지고 GIF가 마지막에', after.length === 4 && after[0] === four.src[1] && /\.gif$/.test(after[3]), after);
  check('뺀 이미지 파일은 서버에서 지워짐', (await fetch(four.src[0])).status === 404);
  check('GIF는 그대로(움직임 유지)', (await (await fetch(after[3])).arrayBuffer()).byteLength === fs.statSync(IMG + 'd.gif').size);

  // ── 답글 창의 원글 미리 보기, 타래 ──
  await pb.click(`#feed .post[data-id="${four.id}"] [data-act=reply]`);
  await pb.waitForSelector('#modal .parent .post-media', { timeout: 5000 }).catch(() => {});
  check('답글 창의 원글에도 이미지', !!(await pb.$('#modal .parent .post-media')));
  await pb.keyboard.press('Escape');

  // ── 지우기 ──
  await pa.click(`#feed .post[data-id="${four.id}"] [data-act=delete]`);
  await pa.click('#modal [data-c="1"]');
  await sleep(800);
  check('글을 지우면 이미지 파일도 지워짐', (await fetch(after[1])).status === 404);

  // ── 설정: 저장 위치 ──
  await pa.click('[data-nav="settings"]');
  await pa.click('.set-list [data-set="site"]');
  await pa.waitForSelector('#media-form', { timeout: 5000 }).catch(() => {});
  const st = await pa.$eval('#media-form', f => ({ drive: f.querySelector('[value=drive]').checked, r2dis: f.querySelector('[value=r2]').disabled, state: f.querySelector('#media-state').textContent }));
  check('설정: 기본은 드라이브, 도우미가 없어 실제로는 R2 사용 안내', st.drive && !st.r2dis && /R2를 사용/.test(st.state), st);
  await pa.click('#media-form [value=r2]');
  await pa.waitForFunction(() => /현재 Cloudflare R2에 저장합니다\.$/.test(document.querySelector('#media-state').textContent), null, { timeout: 5000 }).catch(() => {});
  check('R2로 바꾸기', /현재 Cloudflare R2에 저장합니다\.$/.test(await pa.textContent('#media-state')));
  await pa.screenshot({ path: SHOTS + '/media-4-settings.png', fullPage: false });

  // ── 휴대폰: 타래 받침의 글쓰기 칸 ──
  const pm = await open(B.token, { width: 390, height: 780 }, '#/post/' + only.id);
  await pm.waitForSelector('#thread-tail .composer [data-media-pick]', { timeout: 8000 }).catch(() => {});
  const dock = await pm.$eval('#thread-tail .composer [data-media-pick]', b => { const r = b.getBoundingClientRect(); return { w: r.width, inView: r.right <= innerWidth && r.bottom <= innerHeight + 1 }; }).catch(() => null);
  check('휴대폰 타래 받침에도 이미지 버튼', dock && dock.w > 20 && dock.inView, dock);
  await pm.setInputFiles('#thread-tail .composer [data-media-file]', files(['f.jpg']));
  await settle(pm);
  await pm.screenshot({ path: SHOTS + '/media-5-mobile.png' });
  await pm.fill('#thread-tail .composer textarea', '받침에서 이미지 답글');
  await pm.click('#thread-tail .composer [type=submit]');
  await settle(pm);
  check('휴대폰 받침에서 이미지 답글', await pm.$$eval('#thread-list .post-media, #thread-list .bubble .post-media', l => l.length >= 1));

  await pa.click('[data-nav="home"]');
  await settle(pa);
  await pa.screenshot({ path: SHOTS + '/media-1-home.png' });

  // ── 구글 드라이브(도우미)로 올리기: 실제 도우미.gs를 흉내 환경에서 웹 앱처럼 띄움 ──
  const HX = vm.createContext({ console, TextEncoder, crypto: nodeCrypto.webcrypto, Buffer, setTimeout, BigInt });
  vm.runInContext(fs.readFileSync('/home/claude/rp-sns/harness/mock-gas.js', 'utf8'), HX);
  Object.assign(HX, {
    __hmac: (v, k) => Array.from(nodeCrypto.createHmac('sha256', Buffer.from(k, 'utf8')).update(Buffer.from(v, 'utf8')).digest()).map(x => (x > 127 ? x - 256 : x)),
    __b64ws: b => Buffer.from(Array.from(b).map(x => x & 255)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
  });
  vm.runInContext('Utilities.computeHmacSha256Signature = function (v, k) { return __hmac(String(v), String(k)); }; Utilities.base64EncodeWebSafe = function (b) { return __b64ws(b); };', HX);
  vm.runInContext(fs.readFileSync('/home/claude/rp-cf/worker/google/helper/도우미.gs', 'utf8'), HX);
  const secret = HX.setup();
  const helper = http.createServer((req, res) => {
    if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type' }); res.end(); return; }
    const ch = [];
    req.on('data', c => ch.push(c));
    req.on('end', () => {
      const out = HX.doPost({ postData: { contents: Buffer.concat(ch).toString() } });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(out.getContent());
    });
  }).listen(9911, '127.0.0.1');
  await api('apiSetHelper', A.token, 'http://127.0.0.1:9911/', secret);
  const mi = await api('apiSetMediaStore', A.token, 'drive');
  check('도우미를 연결하고 드라이브를 고르면 드라이브에 저장', mi.store === 'drive' && mi.drive, mi);
  const pd = await open(A.token, null, '', true);
  await pd.setInputFiles(comp + ' [data-media-file]', files(['e.jpg', 'b.png']));
  await settle(pd);
  await pd.fill(comp + ' textarea', '드라이브에 올린 두 장');
  await pd.click(comp + ' [type=submit]');
  await settle(pd);
  const dsrc = await pd.$$eval('#feed .post', ps => { const p = ps.find(x => /드라이브에 올린 두 장/.test(x.textContent)); return p ? Array.from(p.querySelectorAll('.post-media img')).map(i => i.getAttribute('src')) : []; });
  check('드라이브 이미지 주소(lh3.googleusercontent.com/d/…)로 글에 붙음', dsrc.length === 2 && dsrc.every(u => /^https:\/\/lh3\.googleusercontent\.com\/d\/[\w-]{2,}$/.test(u)), dsrc);
  if (!dsrc.length) console.log('DEBUG', await pd.textContent('.toast').catch(() => ''), (await pd.$$eval('#feed .post', ps => ps.slice(0, 3).map(x => x.textContent.replace(/\s+/g, ' ').slice(0, 80)))));
  const posts = Object.values(HX.__MOCK.files).filter(f => /^post_lothar_/.test(f.name || '')).slice(0, 2);
  check('도우미 드라이브의 ‘역극 이미지’에 post_ 파일 두 개, 링크 공유', posts.length === 2 && posts.every(f => f.sharing), posts.map(f => f.name));
  // 큰 사진은 타임라인에서 작은 이미지(=w1200)로, 크게 보기는 원본. 작은 이미지를 받지 못하면 원본으로
  await pd.setInputFiles(comp + ' [data-media-file]', files(['a.jpg']));
  await settle(pd);
  await pd.fill(comp + ' textarea', '큰 사진 한 장');
  await pd.click(comp + ' [type=submit]');
  await settle(pd);
  const big = await pd.$$eval('#feed .post', ps => { const p = ps.find(x => /큰 사진 한 장/.test(x.textContent)); const i = p && p.querySelector('.post-media img'); return i ? { src: i.getAttribute('src'), full: i.dataset.full, html: i.outerHTML.slice(0, 300) } : null; });
  check('큰 드라이브 사진은 작은 이미지 주소(=w1200), 원본은 data-full', big && /^https:\/\/lh3\.googleusercontent\.com\/d\/[\w-]{2,}$/.test(big.full) && (big.src === big.full + '=w1200' || big.src === big.full), big);
  await pd.waitForFunction(() => { const i = Array.from(document.querySelectorAll('#feed .post-media img')).find(x => x.dataset.full && /큰 사진/.test(x.closest('.post').textContent)); return i && i.getAttribute('src') === i.dataset.full; }, null, { timeout: 15000 }).catch(() => {});
  check('작은 이미지를 받지 못하면 원본 주소로 바꿈(시험 환경은 구글에 접속 못 함)', await pd.$$eval('#feed .post-media img', is => is.some(i => i.dataset.full && i.getAttribute('src') === i.dataset.full && /큰 사진/.test(i.closest('.post').textContent))));
  await pd.click('#feed .post:has-text("큰 사진 한 장") .pm-item');
  const lbSrc = await pd.$eval('.lightbox img', i => i.getAttribute('src'));
  check('크게 보기는 원본', lbSrc === big.full, lbSrc);
  await pd.keyboard.press('Escape');
  // 화면에서 올린 사진도 영수증으로 기록돼, 글을 지우면 링크 공개를 끄고 휴지통으로
  const did = await pd.$$eval('#feed .post', ps => { const p = ps.find(x => /드라이브에 올린 두 장/.test(x.textContent)); return p ? Number(p.dataset.id) : 0; });
  await api('apiDeletePost', A.token, did);
  for (let i = 0; i < 40 && !posts.every(f => f.trashed); i++) await new Promise(r => setTimeout(r, 250));
  check('글을 지우면 드라이브 사진도 정리(링크 공개 끔·휴지통)', posts.every(f => f.trashed && f.sharing[0] === 'PRIVATE'), posts.map(f => [f.trashed, f.sharing]));
  helper.close();
  pa.errs.push(...pd.errs);
  check('화면 오류 없음', !pa.errs.length && !pb.errs.length && !pm.errs.length, [pa.errs, pb.errs, pm.errs]);
  await browser.close();
  const fail = results.filter(x => !x).length;
  console.log(`\n${results.length - fail}/${results.length} 통과`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
