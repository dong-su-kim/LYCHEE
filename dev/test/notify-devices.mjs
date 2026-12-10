// 앱 알림 조건을 기기마다: 알릴 글, 보고 있을 때 보내지 않기, 글 앞부분 표시. 이메일은 계정 설정 그대로.
// 같은 사람에게 5분에 한 번 묶음이 있어서 상황마다 서버를 빈 DB로 다시 띄웁니다(./reset.sh). 실행: node notify-devices.mjs
// 가짜 푸시 서비스(127.0.0.1:9912)와 가짜 구글 도우미(127.0.0.1:9911)를 이 프로세스에서 띄웁니다.
import http from 'http';
import nodeCrypto, { webcrypto as wc } from 'crypto';
import { execSync } from 'child_process';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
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
async function signup(handle, pw) {
  const salt = b64(wc.getRandomValues(new Uint8Array(16)));
  const key = await wc.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const proof = b64(new Uint8Array(await wc.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(salt, 'base64'), iterations: 600000 }, key, 256)));
  return (await call('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof })).token;
}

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

// 상황마다: 빈 DB → 두 사람, 도우미, 엘레나의 이메일(멘션만·보고 있으면 안 보냄·앞부분 없음), 폰·컴퓨터
const phone = device('elena-phone'), pc = device('elena-pc');
async function setup() {
  execSync('./reset.sh', { cwd: '/home/claude/rp-cf/test', stdio: 'ignore' });
  got.push = []; got.mail = [];
  const tA = await signup('lothar', 'pw-lothar-1');
  const tB = await signup('elena', 'pw-elena-1');
  await call('apiSetHelper', tA, 'http://127.0.0.1:9911/exec', HELPER_SECRET);
  await call('apiSaveNotify', tB, { email: 'elena@example.com', events: 'mentions', onlyAway: true, preview: false });
  await call('apiSavePush', tB, phone.sub, '엘레나 폰');
  await call('apiSavePush', tB, pc.sub, '엘레나 컴퓨터');
  // 폰만 따로: 모든 글, 보고 있어도 보냄, 앞부분 표시
  const n = await call('apiSavePushPrefs', tB, phone.sub.endpoint, { events: 'all', onlyAway: false, preview: true });
  return { tA, tB, n };
}
async function look(token) {
  const ws = new WebSocket(BASE.replace(/^http/, 'ws') + '/ws');
  await new Promise(res => { ws.onopen = () => ws.send(JSON.stringify({ t: 'auth', token, vis: true })); ws.onmessage = e => { if (JSON.parse(e.data).t === 'ok') res(); }; });
  return ws;
}
async function waitSent(min) { for (let i = 0; i < 60 && got.push.length + got.mail.length < min; i++) await sleep(50); await sleep(600); }

// 1) 저장·불러오기
{
  const { tB, n } = await setup();
  const dev = id => n.push.devices.find(d => d.label === id);
  check('새로 켠 기기는 계정 설정으로 시작', dev('엘레나 컴퓨터').events === 'mentions' && dev('엘레나 컴퓨터').onlyAway === true && dev('엘레나 컴퓨터').preview === false, n.push.devices);
  check('이 기기 조건만 바꿈', dev('엘레나 폰').events === 'all' && dev('엘레나 폰').onlyAway === false && dev('엘레나 폰').preview === true, n.push.devices);
  check('이메일(계정) 설정은 그대로', n.email === 'elena@example.com' && n.events === 'mentions' && n.onlyAway === true && n.preview === false, n);
  const again = await call('apiSavePush', tB, phone.sub, '엘레나 폰');
  const ph = again.push.devices.find(d => d.label === '엘레나 폰');
  check('사이트를 열 때 다시 등록해도 기기 조건 유지', ph.events === 'all' && ph.onlyAway === false && ph.preview === true && again.push.devices.length === 2, again.push.devices);
  const n2 = await call('apiSaveNotify', tB, { email: 'elena@example.com', events: 'all', onlyAway: false, preview: true });
  const pc2 = n2.push.devices.find(d => d.label === '엘레나 컴퓨터');
  check('이메일 설정을 바꿔도 기기 조건은 그대로', pc2.events === 'mentions' && pc2.onlyAway === true && pc2.preview === false, n2.push.devices);
  check('켜지 않은 기기는 조건 저장 거절', /꺼져 있습니다/.test(await fails('apiSavePushPrefs', tB, 'http://127.0.0.1:9912/push/nope', { events: 'all' })));
  check('로그인 없이 거절', !!(await fails('apiSavePushPrefs', 'bad-token', phone.sub.endpoint, { events: 'all' })));
}

// 2) 부르지 않은 글(엘레나는 자리 비움): 모든 글을 받는 폰만, 앞부분 표시
{
  const { tA } = await setup();
  await call('apiCreatePost', tA, '혼잣말로 성문을 지킨다.', 0, 0, '');
  await waitSent(1);
  const ph = pushTo(phone);
  check('모든 글을 받는 기기만 받음', ph.length === 1 && pushTo(pc).length === 0 && got.mail.length === 0, { phone: ph.length, pc: pushTo(pc).length, mail: got.mail.length });
  check('그 기기는 글 앞부분 표시', ph[0] && /새 글을 올렸습니다/.test(ph[0].body) && ph[0].body.includes('혼잣말로 성문을'), ph[0]);
}

// 3) 엘레나를 부른 글(자리 비움): 셋 다 받음, 앞부분은 폰에만
{
  const { tA } = await setup();
  await call('apiCreatePost', tA, '@elena 성문 앞으로 와 줘', 0, 0, '');
  await waitSent(3);
  const ph = pushTo(phone), p2 = pushTo(pc);
  check('부른 글은 모든 곳으로', ph.length === 1 && p2.length === 1 && got.mail.length === 1, { phone: ph.length, pc: p2.length, mail: got.mail.length });
  check('앞부분 표시를 켠 기기에만 글 내용', ph[0] && ph[0].body.includes('성문 앞으로') && p2[0] && !p2[0].body.includes('성문 앞으로') && /나를 멘션했습니다/.test(p2[0].body), { ph: ph[0], pc: p2[0] });
  check('이메일은 계정 설정대로 앞부분 없음', got.mail[0] && !got.mail[0].body.includes('성문 앞으로') && /나를 멘션했습니다/.test(got.mail[0].body), got.mail[0]);
}

// 4) 엘레나가 사이트를 보고 있을 때 부른 글: 보고 있어도 보내는 폰만
{
  const { tA, tB } = await setup();
  const ws = await look(tB);
  await call('apiCreatePost', tA, '@elena 보고 있어?', 0, 0, '');
  await waitSent(1);
  check('보고 있을 때는 그 조건을 끈 기기만', pushTo(phone).length === 1 && pushTo(pc).length === 0 && got.mail.length === 0, { phone: pushTo(phone).length, pc: pushTo(pc).length, mail: got.mail.length });
  ws.close();
}

// 5) 시험 알림은 모든 기기와 이메일로
{
  const { tB } = await setup();
  const r = await call('apiTestNotify', tB);
  check('시험 알림: 받는 곳마다 결과', r.map(x => x.via).sort().join() === 'email,push,push' && r.every(x => x.ok), r);
}

svc.close(); helper.close();
execSync('pkill -f "wrangler[ ]dev" || true');
const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
