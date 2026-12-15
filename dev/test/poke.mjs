// 콕 찌르기 플러그인(리치)과 플러그인 알림(ctx.notify)
// - 규칙: 자기 자신·없는 멤버 거절, 되찌를 때까지 다시 못 찌름, 되찌르면 횟수 이어 세기, 지우면 다시 찌를 수 있음
// - 알림: notify 권한 없는 플러그인 거절, 알림 내용(구분 이름·누르면 콕 찌르기 화면), 같은 사람에게 1분에 한 번,
//         기기의 '보고 있을 때는 보내지 않기', 이메일은 보내지 않음, 글 알림(5분 간격)과 따로 셈
// 예제 플러그인을 plugins/에 넣어 묶고 빈 DB로 띄운 뒤 돌리고, 끝나면 다시 비웁니다: node poke.mjs
import http from 'http';
import fs from 'fs';
import path from 'path';
import nodeCrypto, { webcrypto as wc } from 'crypto';
import { execSync, spawnSync } from 'child_process';

const BASE = 'http://127.0.0.1:8787';
const WORKER = '/home/claude/rp-cf/worker';
const PDIR = path.join(WORKER, 'plugins');
const HELPER_SECRET = 'dev-helper-secret-0123456789';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const b64 = u => Buffer.from(u).toString('base64');
const b64u = u => Buffer.from(u).toString('base64url');
async function call(fn, ...args) {
  const r = await fetch(BASE + '/api', { method: 'POST', body: JSON.stringify({ fn, args }) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error);
  return j.value;
}
async function fails(fn, ...args) { try { await call(fn, ...args); return ''; } catch (e) { return e.message; } }
const pcall = (tok, id, fn, ...args) => call('apiPluginCall', tok, id, fn, args);
const pfail = (tok, id, fn, ...args) => fails('apiPluginCall', tok, id, fn, args);
async function signup(handle, pw) {
  const salt = b64(wc.getRandomValues(new Uint8Array(16)));
  const key = await wc.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const proof = b64(new Uint8Array(await wc.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(salt, 'base64'), iterations: 600000 }, key, 256)));
  return (await call('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof })).token;
}

// 가짜 푸시 서비스·구글 도우미(이메일이 가지 않는지 보려고)
const got = { push: [], mail: [] };
const readBody = req => new Promise(res => { const ch = []; req.on('data', c => ch.push(c)); req.on('end', () => res(Buffer.concat(ch))); });
const svc = http.createServer(async (req, res) => {
  const body = await readBody(req);
  if (req.url.startsWith('/push/')) got.push.push({ path: req.url, body });
  res.writeHead(201); res.end();
}).listen(9912, '127.0.0.1');
const helper = http.createServer(async (req, res) => {
  const j = JSON.parse(await readBody(req));
  if (j.kind === 'mail') got.mail.push(JSON.parse(j.data));
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, value: true }));
}).listen(9911, '127.0.0.1');
function device(name) {
  const ecdh = nodeCrypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = nodeCrypto.randomBytes(16);
  return { name, ecdh, auth, sub: { endpoint: 'http://127.0.0.1:9912/push/' + name, keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(auth) } } };
}
const hm = (k, d) => nodeCrypto.createHmac('sha256', k).update(d).digest();
function decryptPush(dev, body) {
  const salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
  const shared = dev.ecdh.computeSecret(asPub);
  const ikm = hm(hm(dev.auth, shared), Buffer.concat([Buffer.from('WebPush: info\0'), dev.ecdh.getPublicKey(), asPub, Buffer.from([1])]));
  const prk = hm(salt, ikm);
  const cek = hm(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])])).subarray(0, 16);
  const nonce = hm(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])])).subarray(0, 12);
  const d = nodeCrypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const pt = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  let end = pt.length - 1;
  while (end >= 0 && pt[end] === 0) end--;
  return JSON.parse(pt.subarray(0, end).toString());
}
const pushTo = dev => got.push.filter(p => p.path === '/push/' + dev.name).map(p => decryptPush(dev, p.body));
async function look(token) {
  const ws = new WebSocket(BASE.replace(/^http/, 'ws') + '/ws');
  await new Promise(res => { ws.onopen = () => ws.send(JSON.stringify({ t: 'auth', token, vis: true })); ws.onmessage = e => { if (JSON.parse(e.data).t === 'ok') res(); }; });
  return ws;
}
const settle = () => sleep(900);

// 시험 전용 플러그인: notify 권한 없이 알림을 보내려는 것, 권한은 있지만 화면 주소가 이상한 것
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };
function testPlugin(id, perms) {
  fs.mkdirSync(path.join(PDIR, id));
  fs.writeFileSync(path.join(PDIR, id, 'plugin.json'), JSON.stringify({ lychee: 1, id, name: id, kind: 'code', server: 'server.js', permissions: perms }));
  fs.writeFileSync(path.join(PDIR, id, 'server.js'), `export default { api: {
    ping(ctx, uid, opts) { return ctx.notify(uid, '부릅니다', opts); },
    who(ctx, uid, au) { return ctx.persona(uid, au); },
  } };`);
}

const phone = device('elena-phone'), pc = device('elena-pc'), lphone = device('lothar-phone');
let tA, tB, AU;
async function setup() {
  execSync('./reset.sh', { cwd: '/home/claude/rp-cf/test', stdio: 'ignore' });
  got.push = []; got.mail = [];
  tA = await signup('lothar', 'pw-lothar-1');
  tB = await signup('elena', 'pw-elena-1');
  await call('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
  await call('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' });
  AU = (await call('apiSaveAu', tA, { name: '제국 AU', chat: false })).id;
  await call('apiSaveAuProfile', tA, AU, { name: '로타르 폰 데어 라우에' });
  await call('apiSetHelper', tA, 'http://127.0.0.1:9911/exec', HELPER_SECRET);
  // 엘레나: 이메일(모든 글), 폰(보고 있어도 보냄), 컴퓨터(계정 설정 = 보고 있으면 안 보냄)
  await call('apiSaveNotify', tB, { email: 'elena@example.com', events: 'all', onlyAway: false, preview: false });
  await call('apiSavePush', tB, phone.sub, '엘레나 폰');
  await call('apiSavePush', tB, pc.sub, '엘레나 컴퓨터');
  await call('apiSavePushPrefs', tB, phone.sub.endpoint, { events: 'mentions', onlyAway: false, preview: false });
  await call('apiSavePushPrefs', tB, pc.sub.endpoint, { events: 'mentions', onlyAway: true, preview: false });
  await call('apiSavePush', tA, lphone.sub, '로타르 폰');
}

try {
  cleanPlugins();
  fs.cpSync('/home/claude/lychee-plugins/plugins/poke', path.join(PDIR, 'poke'), { recursive: true });
  testPlugin('pk-noperm', []);
  testPlugin('pk-perm', ['notify']);
  const bld = spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  if (bld.status !== 0) { console.log(bld.stderr); process.exit(1); }

  // ── 1. 규칙과 알림 ──
  await setup();
  check('자기 자신은 못 찌름', /자기 자신/.test(await pfail(tA, 'poke', 'poke', 1, 0)));
  check('없는 멤버는 못 찌름', /멤버를 찾을 수 없습니다/.test(await pfail(tA, 'poke', 'poke', 9, 0)) && /멤버를 찾을 수 없습니다/.test(await pfail(tA, 'poke', 'poke', 'x', 0)));
  check('로그인 없이 거절', !!(await pfail('bad-token', 'poke', 'state')));
  const p1 = await pcall(tA, 'poke', 'poke', 2, AU);
  check('콕 찌르기', p1.from === 1 && p1.to === 2 && p1.other === 2 && p1.n === 1 && p1.total === 1 && p1.au === AU && p1.cleared === false, p1);
  const again = await pfail(tA, 'poke', 'poke', 2, 0);
  check('되찌를 때까지 다시 못 찌름(상대 이름으로 안내)', /이미 콕 찔렀습니다\. 엘레나 님이 되찌를 때까지/.test(again), again);
  const sB = await pcall(tB, 'poke', 'state');
  check('상대의 상태: 나에게 온 콕 찌르기', sB.me === 2 && sB.pairs.length === 1 && sB.pairs[0].other === 1 && sB.pairs[0].to === 2 && !sB.pairs[0].cleared, sB);
  await settle();
  let ph = pushTo(phone), pcs = pushTo(pc);
  check('앱 알림: 폰과 컴퓨터 모두(아무도 보고 있지 않음)', ph.length === 1 && pcs.length === 1, { ph, pcs });
  check('알림 내용: 구분 이름과 그 구분의 이름', ph[0] && ph[0].body === '[제국 AU] 로타르 폰 데어 라우에 님이 콕 찔렀습니다.', ph[0]);
  check('알림을 누르면 콕 찌르기 화면', ph[0] && ph[0].hash === '#/x/poke/list' && ph[0].tag === 'rp-pl-poke', ph[0]);
  check('이메일은 보내지 않음(모든 글을 받는 설정이어도)', got.mail.length === 0, got.mail);

  const p2 = await pcall(tB, 'poke', 'poke', 1, 0);
  check('되찌르기: 이어서 2번째, 모두 2번', p2.from === 2 && p2.to === 1 && p2.n === 2 && p2.total === 2, p2);
  await settle();
  const la = pushTo(lphone);
  check('되찌르면 상대에게 "되찔렀습니다"(기본 구분은 구분 이름 없이)', la.length === 1 && la[0].body === '엘레나 님이 되찔렀습니다.', la);
  const p3 = await pcall(tA, 'poke', 'poke', 2, AU);
  check('3번째 주고받기', p3.n === 3 && p3.total === 3, p3);
  await settle();
  check('같은 사람에게 1분에 한 번까지(두 번째 알림은 건너뜀)', pushTo(phone).length === 1 && pushTo(pc).length === 1, got.push.length);

  check('찌른 사람은 지울 수 없음(그대로)', (await pcall(tA, 'poke', 'clear', 2)).cleared === false);
  const c1 = await pcall(tB, 'poke', 'clear', 1);
  check('받은 사람이 지우기', c1.cleared === true && c1.to === 2, c1);
  check('지운 뒤에는 누구든 새로 찌를 수 있음(횟수는 1부터)', (await pcall(tA, 'poke', 'poke', 2, 0)).n === 1);
  const c2 = await pcall(tB, 'poke', 'clear', 1);
  const p5 = await pcall(tB, 'poke', 'poke', 1, 0);
  check('지운 쪽이 먼저 찔러도 1부터, 모두 횟수는 이어 셈', c2.cleared && p5.n === 1 && p5.total === 5 && p5.from === 2, p5);
  const sA = await pcall(tA, 'poke', 'state');
  check('두 사람이 같은 기록을 봄', sA.pairs.length === 1 && sA.pairs[0].total === 5 && sA.pairs[0].to === 1, sA);

  // 플러그인 알림 권한·검사
  check('notify 권한 없는 플러그인은 알림 못 보냄', /권한\(notify\)/.test(await pfail(tA, 'pk-noperm', 'ping', 2)));
  check('없는 멤버에게는 못 보냄', /멤버를 찾을 수 없습니다/.test(await pfail(tA, 'pk-perm', 'ping', 9)));
  check('화면 주소로 쓸 수 없는 page·id 거절', /page·id/.test(await pfail(tA, 'pk-perm', 'ping', 2, { page: '../x' })) && /page·id/.test(await pfail(tA, 'pk-perm', 'ping', 2, { page: 'list', id: 'a/b' })));
  check('자기 자신에게는 보내지 않음(false)', (await pcall(tA, 'pk-perm', 'ping', 1)) === false && (await pcall(tA, 'pk-perm', 'ping', 2, { page: 'view', au: AU, id: 'abc_1' })) === true);
  await settle();
  const other = pushTo(phone).filter(x => x.tag === 'rp-pl-pk-perm');
  check('1분 간격은 플러그인마다 따로(콕 찌르기 직후에도 감), 주소는 구분·번호까지', other.length === 1 && other[0].hash === '#/x/pk-perm/view/' + AU + '/abc_1', other);
  const who = await pcall(tA, 'pk-perm', 'who', 1, AU);
  check('ctx.persona: 구분에서의 이름', who && who.displayName === '로타르 폰 데어 라우에' && who.auName === '제국 AU' && who.handle === 'lothar', who);
  check('ctx.persona: 기본 구분·없는 사람', (await pcall(tA, 'pk-perm', 'who', 2, 0)).auName === '' && (await pcall(tA, 'pk-perm', 'who', 9, 0)) === null);

  // 글 알림은 그대로(플러그인 알림이 글 알림의 5분 간격을 쓰지 않음)
  got.push = [];
  await call('apiCreatePost', tA, '@elena 안녕', 0, 0, '');
  await settle();
  check('플러그인 알림 뒤에도 글 알림은 바로 감', pushTo(phone).length === 1 && pushTo(phone)[0].tag !== 'rp-pl-poke', pushTo(phone));

  // ── 2. 보고 있을 때 ──
  await setup();
  const ws = await look(tB);
  await pcall(tA, 'poke', 'poke', 2, 0);
  await settle();
  check('보고 있으면: "보고 있을 때 보내지 않기"인 컴퓨터는 건너뛰고 폰만', pushTo(phone).length === 1 && pushTo(pc).length === 0, { phone: pushTo(phone).length, pc: pushTo(pc).length });
  ws.close();
} catch (e) {
  console.log('실패 시험 도중 오류: ' + (e && e.stack || e));
  results.push(false);
} finally {
  cleanPlugins();
  spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  svc.close(); helper.close();
}
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
