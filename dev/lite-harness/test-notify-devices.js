// 리치 lite 서버: 앱 알림 조건을 기기마다(알릴 글, 보고 있을 때 보내지 않기, 글 앞부분). 이메일은 계정 설정 그대로
// 실행: node test-notify-devices.js
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const nodeCrypto = require('crypto');

const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : '')); };
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re ? re.test(e.message) : true; } };

const ctx = vm.createContext({ console, TextEncoder, crypto: globalThis.crypto, Buffer, setTimeout, BigInt });
vm.runInContext(fs.readFileSync(path.join(__dirname, 'mock-gas.js'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'Code.gs'), 'utf8').replace("INVITE_CODE: 'change-me'", "INVITE_CODE: 'lychee-test-invite-2026'"), ctx);
require('./exec-reset')(ctx);
const M = ctx.__MOCK;
M.activeEmail = M.owner; ctx.setup(); M.activeEmail = '';
const J = v => JSON.parse(JSON.stringify(v));
const tA = ctx.apiSignup({ handle: 'lothar', password: 'secret12', invite: 'lychee-test-invite-2026' }).token;
const tB = ctx.apiSignup({ handle: 'elena', password: 'secret34', invite: 'lychee-test-invite-2026' }).token;

function device(name) {
  const ua = nodeCrypto.createECDH('prime256v1'); ua.generateKeys();
  const auth = nodeCrypto.randomBytes(16);
  return { ua, auth, sub: { endpoint: 'https://fcm.googleapis.com/fcm/send/' + name, keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } } };
}
function decrypt(dev, bytes) {
  const body = Buffer.from(bytes.map(b => (b < 0 ? b + 256 : b)));
  const salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
  const secret = dev.ua.computeSecret(asPub);
  const ikm = Buffer.from(nodeCrypto.hkdfSync('sha256', secret, dev.auth, Buffer.concat([Buffer.from('WebPush: info\0'), dev.ua.getPublicKey(), asPub]), 32));
  const cek = Buffer.from(nodeCrypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(nodeCrypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = nodeCrypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString('utf8'));
}
const phone = device('elena-phone'), pc = device('elena-pc');
const sentTo = (dev, from) => M.fetches.slice(from).filter(f => f.url === dev.sub.endpoint).map(f => decrypt(dev, f.payload));
const fresh = () => { M.cache.delete('ntf_2'); M.cache.delete('ntfn_2'); M.cache.delete('look_2'); M.mails = []; return M.fetches.length; };

// 엘레나: 이메일은 멘션만·보고 있으면 안 보냄·앞부분 없음. 폰·컴퓨터 켜기
ctx.apiSaveNotify(tB, { email: 'elena@example.com', events: 'mentions', onlyAway: true, preview: false });
ctx.apiSavePush(tB, phone.sub, '엘레나 폰');
ctx.apiSavePush(tB, pc.sub, '엘레나 컴퓨터');
let n = J(ctx.apiSavePushPrefs(tB, phone.sub.endpoint, { events: 'all', onlyAway: false, preview: true }));
const dev = (x, label) => x.push.devices.find(d => d.label === label);
check('새로 켠 기기는 계정 설정으로 시작', dev(n, '엘레나 컴퓨터').events === 'mentions' && dev(n, '엘레나 컴퓨터').onlyAway === true && dev(n, '엘레나 컴퓨터').preview === false, n.push.devices);
check('이 기기 조건만 바꿈', dev(n, '엘레나 폰').events === 'all' && dev(n, '엘레나 폰').onlyAway === false && dev(n, '엘레나 폰').preview === true, n.push.devices);
check('이메일(계정) 설정은 그대로', n.events === 'mentions' && n.onlyAway === true && n.preview === false, n);
n = J(ctx.apiSavePush(tB, phone.sub, '엘레나 폰'));
check('다시 등록해도 기기 조건 유지', dev(n, '엘레나 폰').events === 'all' && n.push.devices.length === 2, n.push.devices);
check('기기 조건도 암호화해 저장', !JSON.stringify(M.props).includes('elena-phone') && /^enc1:/.test(M.props.PUSH_2));
check('켜지 않은 기기는 조건 저장 거절', throws(() => ctx.apiSavePushPrefs(tB, 'https://fcm.googleapis.com/fcm/send/nope', { events: 'all' }), /꺼져 있습니다/));

// 부르지 않은 글(자리 비움): 모든 글을 받는 폰만, 앞부분 표시
let f0 = fresh();
ctx.apiCreatePost(tA, '혼잣말로 성문을 지킨다.', 0, 0, '');
let ph = sentTo(phone, f0);
check('부르지 않은 글: 모든 글을 받는 기기만', ph.length === 1 && sentTo(pc, f0).length === 0 && M.mails.length === 0, { ph: ph.length, pc: sentTo(pc, f0).length, mail: M.mails.length });
check('그 기기는 글 앞부분 표시', ph[0] && ph[0].body.includes('혼잣말로 성문을'), ph[0]);

// 부른 글(자리 비움): 셋 다, 앞부분은 폰에만
f0 = fresh();
ctx.apiCreatePost(tA, '@elena 성문 앞으로 와 줘', 0, 0, '');
ph = sentTo(phone, f0);
const p2 = sentTo(pc, f0);
check('부른 글은 모든 곳으로', ph.length === 1 && p2.length === 1 && M.mails.length === 1, { ph: ph.length, pc: p2.length, mail: M.mails.length });
check('앞부분 표시를 켠 기기에만 글 내용', ph[0].body.includes('성문 앞으로') && !p2[0].body.includes('성문 앞으로'), { ph: ph[0], pc: p2[0] });
check('이메일은 계정 설정대로 앞부분 없음', !M.mails[0].body.includes('성문 앞으로') && /나를 멘션했습니다/.test(M.mails[0].body), M.mails[0]);

// 보고 있을 때 부른 글: 보고 있어도 보내는 폰만
f0 = fresh();
M.cache.set('look_2', { v: String(Date.now()), exp: Date.now() + 60000 });
ctx.apiCreatePost(tA, '@elena 보고 있어?', 0, 0, '');
check('보고 있을 때는 그 조건을 끈 기기만', sentTo(phone, f0).length === 1 && sentTo(pc, f0).length === 0 && M.mails.length === 0, { ph: sentTo(phone, f0).length, pc: sentTo(pc, f0).length, mail: M.mails.length });

// 예전에 켠 기기(조건이 없음)는 계정 설정을 따름
const legacy = JSON.parse(vm.runInContext(`JSON.stringify(readPush_(2))`, ctx)).map(x => { delete x.p; return x; });
vm.runInContext(`writePush_(2, ${JSON.stringify(legacy)})`, ctx);
n = J(ctx.apiGetNotify(tB));
check('예전 기기는 계정 설정을 따름', n.push.devices.every(d => d.events === 'mentions' && d.onlyAway === true && d.preview === false), n.push.devices);
n = J(ctx.apiSavePush(tB, pc.sub, '엘레나 컴퓨터'));
check('예전 기기가 다시 등록되면 그때 계정 설정으로 조건이 생김', /"p":"m10"/.test(vm.runInContext(`JSON.stringify(readPush_(2))`, ctx)), n.push.devices);

// 시험 알림은 모든 곳으로
M.cache.delete('ntest_2');
const tr = J(ctx.apiTestNotify(tB));
check('시험 알림: 받는 곳마다', tr.map(x => x.via).sort().join() === 'email,push,push' && tr.every(x => x.ok), tr);

const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
