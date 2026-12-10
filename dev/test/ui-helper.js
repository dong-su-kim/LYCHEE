// 브라우저로: 가입 → 설정의 구글 도우미 연결(실제 도우미.gs를 흉내 환경에서 띄움), 프로필 사진 올리기(브라우저 → 도우미로 바로),
// 백업 화면(통째 백업·자동 백업·암호화 키 보기), 내보내기(나눠 받기)
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const fs = require('fs');
const zlib = require('zlib');
const vm = require('vm');
const http = require('http');
const path = require('path');
const nodeCrypto = require('crypto');
const BASE = 'http://127.0.0.1:8787/';
const SHOTS = '/home/claude/rp-cf/test/shots';
require('fs').mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 300) : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// 구글 도우미(실제 도우미.gs)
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

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  // 시험용 도우미 주소(127.0.0.1)로 바로 보내도록 보안 정책만 건너뜀(실제로는 script.google.com이 허용돼 있음)
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 860 }, bypassCSP: true, acceptDownloads: true });
  const A = await ctx.newPage();
  const errs = [];
  A.on('pageerror', e => errs.push(e.message));
  A.on('dialog', d => d.dismiss());

  // ── 가입 ──
  await A.goto(BASE);
  await A.waitForSelector('#auth:not([hidden])');
  await A.click('[data-auth-tab="signup"]');
  await A.fill('#signup-form [name=handle]', 'lothar');
  await A.fill('#signup-form [name=password]', 'old-pass-1');
  await A.fill('#signup-form [name=invite]', 'lychee-test-invite-2026');
  await A.click('#signup-form [type=submit]');
  await A.waitForSelector('#profile-form', { timeout: 15000 });
  await A.fill('#profile-form [name=displayName]', '로타르');
  await A.click('#profile-form [type=submit]');
  await A.waitForSelector('#feed');
  const tok = await A.evaluate(() => localStorage.getItem('rp.token'));
  for (let i = 1; i <= 12; i++) await fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn: 'apiCreatePost', args: [tok, '장면 ' + i, 0, 0, ''] }) });
  await A.reload();
  await A.waitForFunction(() => document.querySelector('#feed') && document.querySelector('#feed').textContent.includes('장면 12'), null, { timeout: 15000 });
  check('가입하고 글 12개', true);

  // ── 구글 도우미 연결 ──
  await A.click('.rail [data-nav="settings"]');
  await A.click('.set-list [data-set="site"]');
  await A.waitForSelector('#helper-form');
  await A.waitForFunction(() => /아직 연결되지 않았습니다/.test(document.querySelector('#helper-state').textContent));
  await A.fill('#helper-form [name=url]', 'http://127.0.0.1:9911/exec');
  await A.fill('#helper-form [name=secret]', 'wrong-secret-xxxxxxxxxxxx');
  await A.click('#helper-form [type=submit]');
  await A.waitForFunction(() => /연결하지 못했/.test(document.querySelector('#helper-form .form-err').textContent), null, { timeout: 10000 });
  check('비밀값이 틀리면 연결 안 됨', true);
  await A.fill('#helper-form [name=secret]', secret);
  await A.click('#helper-form [type=submit]');
  await A.waitForFunction(() => /연결됨:/.test(document.querySelector('#helper-state').textContent), null, { timeout: 10000 });
  check('설정에서 구글 도우미 연결', await A.isVisible('[data-act="helper-off"]'));
  await A.screenshot({ path: SHOTS + '/12-helper.png', fullPage: false });

  // ── 프로필 사진 올리기(브라우저 → 도우미) ──
  const before = Object.keys(HX.__MOCK.files).length;
  await A.click('.topbar .back');
  await A.click('.set-list [data-set="profile"]');
  await A.waitForSelector('#profile-form');
  const fileInput = await A.$('#profile-form input[type=file]');
  await fileInput.setInputFiles('/home/claude/rp-sns/harness/fixtures/logo.png');
  await A.waitForFunction(() => /^https:\/\/lh3\.googleusercontent\.com\/d\//.test(document.querySelector('#profile-form [name=avatarUrl]').value), null, { timeout: 15000 });
  const img = Object.values(HX.__MOCK.files).find(f => /^avatar_lothar_/.test(f.name || ''));
  check('프로필 사진이 도우미를 거쳐 드라이브에(서버는 허가증만)', Object.keys(HX.__MOCK.files).length > before && img && img.sharing);
  check('투명한 점이 없는 PNG 프로필 사진은 JPEG로', img && img.mime === 'image/jpeg' && /\.jpg$/.test(img.name), img && [img.mime, img.name]);

  // ── 백업 화면 ──
  await A.click('.rail [data-nav="backup"]');
  await A.waitForSelector('#key-form');
  await A.waitForFunction(() => !document.querySelector('#auto-backup').disabled, null, { timeout: 8000 });
  check('도우미가 연결돼 있으면 자동 백업을 켤 수 있음', true);
  await A.click('[data-act="sheet-backup"]');
  await A.waitForFunction(() => /드라이브에 백업했습니다/.test(document.querySelector('#sheet-result').textContent), null, { timeout: 15000 });
  const bks = Object.values(HX.__MOCK.files).filter(f => /백업 .* 수동(?: \d+)?\.json\.gz$/.test(f.name || ''));
  const bkParts = bks.map(f => JSON.parse(zlib.gunzipSync(Buffer.from(Array.from(f.content, x => x & 255))).toString('utf8')));
  check('데이터베이스 통째 백업 → 드라이브(gzip, 나눠 저장)', bkParts.length > 1 && bkParts.every(p => p.format === 'rp-d1-backup' && p.v === 2), bks.map(f => f.name));
  check('여러 파일이면 화면에 알림', new RegExp(`외 ${bkParts.length - 1}개 파일`).test(await A.textContent('#sheet-result')), await A.textContent('#sheet-result'));
  await A.check('#auto-backup');
  await A.waitForFunction(() => /자동 백업을 켰습니다/.test(document.querySelector('#toast').textContent), null, { timeout: 8000 });
  check('매일 자동 백업 켜기', await A.isChecked('#auto-backup'));
  await A.fill('#key-form [name=pw]', 'nope');
  await A.click('#key-form [type=submit]');
  await A.waitForFunction(() => /맞지 않습니다/.test(document.querySelector('#key-err').textContent), null, { timeout: 10000 });
  await A.fill('#key-form [name=pw]', 'old-pass-1');
  await A.click('#key-form [type=submit]');
  await A.waitForSelector('#key-box:not([hidden])', { timeout: 10000 });
  check('암호화 키 보기(비밀번호 확인 후, 저절로 만든 32바이트 키)', Buffer.from(await A.textContent('#key-text'), 'base64').length === 32);
  await A.screenshot({ path: SHOTS + '/13-backup.png', fullPage: true });

  // ── 내보내기(나눠 받기) ──
  const [d] = await Promise.all([A.waitForEvent('download'), A.click('[data-act="export"][data-fmt="json"][data-to="download"]')]);
  const data = JSON.parse(fs.readFileSync(await d.path(), 'utf8'));
  check('내보내기 JSON(사람·글)', data.users.length === 1 && data.posts.length === 12, { users: data.users.length, posts: data.posts.length });
  await A.click('[data-act="export"][data-fmt="log"][data-to="drive"]');
  await A.waitForFunction(() => /드라이브/.test(document.querySelector('#export-result').textContent) && /저장했습니다/.test(document.querySelector('#export-result').textContent), null, { timeout: 15000 }).catch(() => {});
  check('내보내기 파일을 드라이브에(브라우저 → 도우미)', Object.values(HX.__MOCK.files).some(f => /\.txt$/.test(f.name || '')), await A.textContent('#export-result'));

  check('화면 오류 없음', errs.length === 0, errs);
  await browser.close();
  helper.close();
  const ok = results.filter(Boolean).length;
  console.log(`\n${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error('TEST CRASH', e); process.exit(1); });
