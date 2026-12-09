// 2단계: 세계관, 공개 링크, 사이트 주소, 알림(앱 알림 암호·서명, 메일 도우미, 보고 있으면 건너뛰기, 5분 제한, 끝난 구독 지우기)
// 가짜 푸시 서비스(127.0.0.1:9912)와 가짜 구글 도우미(127.0.0.1:9911)를 이 프로세스에서 띄웁니다.
import http from 'http';
import nodeCrypto, { webcrypto as wc } from 'crypto';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const HELPER_SECRET = 'dev-helper-secret-0123456789';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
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
async function pbkdf2(pw, saltB64, it) {
  const key = await wc.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return b64(new Uint8Array(await wc.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(saltB64, 'base64'), iterations: it }, key, 256)));
}
async function signup(handle, pw) {
  const salt = b64(wc.getRandomValues(new Uint8Array(16)));
  return (await call('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: await pbkdf2(pw, salt, 600000) })).token;
}

// ── 가짜 바깥 서비스 ──
const got = { push: [], other: [], mail: [], badSig: 0 };
const readBody = req => new Promise(res => { const ch = []; req.on('data', c => ch.push(c)); req.on('end', () => res(Buffer.concat(ch))); });
const svc = http.createServer(async (req, res) => {
  const body = await readBody(req);
  if (req.url.startsWith('/push/')) {
    got.push.push({ path: req.url, headers: req.headers, body });
    res.writeHead(req.url.includes('gone') ? 410 : 201); res.end(); return;
  }
  got.other.push(req.url); res.writeHead(404); res.end();
}).listen(9912, '127.0.0.1');
const helper = http.createServer(async (req, res) => {
  const j = JSON.parse(await readBody(req));
  const want = nodeCrypto.createHmac('sha256', HELPER_SECRET).update('rp-helper|' + j.kind + '|' + j.ts + '|' + j.data).digest('base64url');
  const fresh = Math.abs(Date.now() - j.ts) < 300000;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  if (want !== j.sig || !fresh) { got.badSig++; res.end(JSON.stringify({ ok: false, error: '서명이 맞지 않습니다' })); return; }
  if (j.kind === 'mail') got.mail.push(JSON.parse(j.data));
  if (j.kind === 'ping') got.pings = (got.pings || 0) + 1;
  res.end(JSON.stringify({ ok: true, value: true }));
}).listen(9911, '127.0.0.1');

// 받는 기기(브라우저) 흉내: 키 만들기, 받은 알림 풀기(RFC 8291), 서명 확인(RFC 8292)
function device(name) {
  const ecdh = nodeCrypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = nodeCrypto.randomBytes(16);
  return { ecdh, auth, sub: { endpoint: 'http://127.0.0.1:9912/push/' + name, keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(auth) } } };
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
  if (pt[end] !== 2) throw new Error('구분 바이트 없음');
  return JSON.parse(pt.subarray(0, end).toString());
}
function verifyVapid(auth, aud) {
  const m = auth.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(\S+)$/);
  if (!m) return false;
  const k = Buffer.from(m[4], 'base64url');
  const key = nodeCrypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(k.subarray(1, 33)), y: b64u(k.subarray(33, 65)) }, format: 'jwk' });
  const ok = nodeCrypto.verify('sha256', Buffer.from(m[1] + '.' + m[2]), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3], 'base64url'));
  const body = JSON.parse(Buffer.from(m[2], 'base64url'));
  return ok && body.aud === aud && body.exp > Date.now() / 1000 && /^https:\/\//.test(body.sub) ? m[4] : false;
}

const tA = await signup('lothar', 'pw-lothar-1');
const tB = await signup('elena', 'pw-elena-1');

// ── 구글 도우미 연결(설정 화면) ──
check('도우미 연결 전', (await call('apiGetHelper', tA)).connected === false);
check('도우미 주소 형식 검사', /script\.google\.com/.test(await fails('apiSetHelper', tA, 'https://evil.example/exec', HELPER_SECRET)));
check('비밀값이 틀리면 연결 안 됨(도우미가 거절)', /연결하지 못했/.test(await fails('apiSetHelper', tA, 'http://127.0.0.1:9911/exec', 'wrong-secret-0123456789xx')));
const hc = await call('apiSetHelper', tA, 'http://127.0.0.1:9911/exec', HELPER_SECRET);
check('도우미 연결(실제로 불러 봄)', hc.connected === true && got.pings === 1, hc);

// ── 세계관 ──
const au1 = await call('apiSaveAu', tA, { name: '제국력 1024', chat: false });
check('세계관 만들기', au1.id === 1 && au1.aus.length === 1 && au1.aus[0].name === '제국력 1024' && au1.aus[0].chat === false, au1);
check('같은 이름 거절(대소문자 무시)', /같은 이름/.test(await fails('apiSaveAu', tB, { name: '제국력 1024' })));
const au2 = await call('apiSaveAu', tB, { name: '현대 AU', chat: true });
check('채팅 형식 세계관', au2.id === 2 && au2.aus.find(a => a.id === 2).chat === true);
const ren = await call('apiSaveAu', tA, { id: 1, name: '제국력 1025' });
check('이름 바꾸기(채팅 설정은 그대로)', ren.aus.find(a => a.id === 1).name === '제국력 1025' && ren.aus.find(a => a.id === 1).chat === false);
const prof = await call('apiSaveAuProfile', tA, 1, { name: '로타르 경', avatarUrl: 'https://example.com/a.png', color: '#123456' });
check('세계관 속 내 모습', prof.profiles['1'].name === '로타르 경' && prof.profiles['1'].color === '#123456', prof);
const p1 = await call('apiCreatePost', tA, '세계관 첫 장면', 0, 1, '');
const r1 = await call('apiCreatePost', tB, '답장', p1.id, 0, '');
check('세계관 글·답글은 원글 세계관을 따름', p1.au === 1 && r1.au === 1);
const tl1 = await call('apiTimeline', tA, 0, 1);
const tl0 = await call('apiTimeline', tA, 0, 0);
check('세계관별 타임라인', tl1.posts.map(p => p.id).join() === [r1.id, p1.id].join() && tl1.au === 1 && tl0.posts.length === 0, [tl1.posts.map(p => p.id), tl0.posts.length]);
check('글이 있으면 세계관을 못 지움', /글이 2개/.test(await fails('apiDeleteAu', tA, 1)));
const before = (await call('apiPoll', tB, 0, 0, null, 0, true)).rev;
const mv = await call('apiSetThreadAu', tB, r1.id, 2);
check('타래 세계관 옮기기(첫 글+답글 모두)', mv.rootId === p1.id && mv.au === 2 && mv.changed === 2, mv);
const pm = await call('apiPoll', tA, r1.id, before, null, 0, true);
check('옮긴 것이 상대에게 전달(고친 글로)', pm.updated && pm.updated.length === 2 && pm.updated.every(p => p.au === 2), pm.updated);
const del = await call('apiDeleteAu', tA, 1);
check('빈 세계관 지우기', del.length === 1 && del[0].id === 2);
check('지운 세계관에는 글을 못 씀', /존재하지 않는 구분/.test(await fails('apiCreatePost', tA, 'x', 0, 1, '')));
const th = await call('apiThread', tA, p1.id);
check('타래의 세계관', th.au === 2);

// ── 공개 링크 ──
const on = await call('apiSetPublic', tA, p1.id, true);
check('공개 링크 켜기', on.pub === true && on.pubKey.length >= 16);
const ref = p1.id + '-' + on.pubKey;
const pubv = await call('apiPublicPost', ref);
check('로그인 없이 그 글만 보기(세계관 속 이름은 지운 세계관이라 기본 이름)', pubv.post.content === '세계관 첫 장면' && pubv.author.handle === 'lothar' && pubv.cfg.backend === 'cf' && !('userId' in pubv.post), pubv);
check('남의 글은 못 켬', /글쓴이만/.test(await fails('apiSetPublic', tB, p1.id, true)));
check('틀린 열쇠는 안 열림', /공개가 꺼진/.test(await fails('apiPublicPost', p1.id + '-' + 'A'.repeat(22))));
await call('apiSetPublic', tA, p1.id, false);
check('끄면 바로 막힘', /공개가 꺼진/.test(await fails('apiPublicPost', ref)));
const on2 = await call('apiSetPublic', tA, p1.id, true);
check('다시 켜면 새 열쇠(예전 링크는 안 열림)', on2.pubKey !== on.pubKey && /공개가 꺼진/.test(await fails('apiPublicPost', ref)) && (await call('apiPublicPost', p1.id + '-' + on2.pubKey)).post.id === p1.id);
const pAu = await call('apiCreatePost', tB, '현대 AU 글', 0, 2, '조금 무서움');
await call('apiSaveAuProfile', tB, 2, { name: '엘레나(현대)', avatarUrl: '', color: '' });
const onB = await call('apiSetPublic', tB, pAu.id, true);
const pubB = await call('apiPublicPost', pAu.id + '-' + onB.pubKey);
check('공개 화면: 세계관 이름·세계관 속 이름·CW', pubB.auName === '현대 AU' && pubB.author.displayName === '엘레나(현대)' && pubB.post.cw === '조금 무서움', pubB);
await call('apiDeletePost', tB, pAu.id);
check('지운 글은 공개 링크도 막힘', /공개가 꺼진/.test(await fails('apiPublicPost', pAu.id + '-' + onB.pubKey)));

// ── 사이트 주소 ──
check('https가 아니면 거절', /https:\/\//.test(await fails('apiSaveSiteUrl', tA, 'http://rp.example.com')));
check('주소 지우기', (await call('apiSaveSiteUrl', tA, '')).siteUrl === '');

// ── 알림 설정 ──
const n0 = await call('apiGetNotify', tB);
check('알림 설정 기본값 + 서명 공개키(65바이트)', n0.events === 'mentions' && n0.onlyAway === true && Buffer.from(n0.push.key, 'base64url').length === 65 && n0.push.devices.length === 0 && n0.mailReady === true, n0);
const nB = await call('apiSaveNotify', tB, { email: 'elena@example.com', ntfy: 'http://127.0.0.1:9912/elena-topic', discord: 'http://127.0.0.1:9912/api/webhooks/1/tok', events: 'mentions', onlyAway: true, preview: true });
check('알림 설정 저장(예전 ntfy·디스코드 값은 무시)', nB.email === 'elena@example.com' && nB.preview === true && !('ntfy' in nB) && !('discord' in nB), nB);
check('지원하지 않는 푸시 주소 거절', /지원하지 않는/.test(await fails('apiSavePush', tB, { endpoint: 'https://evil.example/push', keys: device('x').sub.keys }, '폰')));
check('구독 키가 엉터리면 거절', /올바르지 않/.test(await fails('apiSavePush', tB, { endpoint: 'http://127.0.0.1:9912/push/x', keys: { p256dh: b64u(Buffer.alloc(65, 7)), auth: b64u(Buffer.alloc(16)) } }, '폰')));
const devB = device('elena-phone');
const sv = await call('apiSavePush', tB, devB.sub, '엘레나 폰');
check('이 기기 알림 켜기', sv.push.devices.length === 1 && sv.push.devices[0].label === '엘레나 폰' && sv.push.key === n0.push.key);

// ── 새 글 알림: 엘레나는 지금 사이트에 없음 → 모든 곳으로 ──
const mention = await call('apiCreatePost', tA, '@elena 성문 앞으로 와 줘', 0, 0, '');
for (let i = 0; i < 60 && (got.push.length < 1 || got.mail.length < 1); i++) await sleep(50);
check('앱 알림·메일 모두 도착, 다른 곳으로는 안 감', got.push.length === 1 && got.mail.length === 1 && got.other.length === 0, { push: got.push.length, mail: got.mail.length, other: got.other });
const pr = got.push[0];
const k = verifyVapid(pr.headers.authorization, 'http://127.0.0.1:9912');
check('앱 알림 서명(VAPID) 확인 + 공개키 일치', k === n0.push.key, pr.headers.authorization);
check('앱 알림 머리글', pr.headers['content-encoding'] === 'aes128gcm' && pr.headers.ttl === '86400' && pr.headers.urgency === 'high');
let data = null;
try { data = decryptPush(devB, pr.body); } catch (e) { data = { err: e.message }; }
check('기기에서만 풀리는 암호(RFC 8291) → 내용', data && data.title === '리치' && /lothar 님이 나를 멘션했습니다/.test(data.body) && data.body.includes('성문 앞으로') && data.hash === '#/post/' + mention.id && data.tag === 'rp-' + mention.id, data);
check('다른 기기 키로는 못 품', (() => { try { decryptPush(device('other'), pr.body); return false; } catch (e) { return true; } })());
check('메일(도우미 서명 확인됨)', got.mail[0].to === 'elena@example.com' && got.mail[0].subject === '리치 알림' && got.mail[0].body.includes('나를 멘션했습니다') && got.badSig === 1, got.mail[0]);

// 5분 안의 두 번째 글은 묶음
await call('apiCreatePost', tA, '@elena 한 번 더', 0, 0, '');
await sleep(1200);
check('5분 안에 또 쓰면 알림 안 감(묶음)', got.push.length === 1 && got.mail.length === 1);
// 부르지 않은 글은 'mentions' 설정이면 안 감
await call('apiCreatePost', tA, '혼잣말', 0, 0, '');
await sleep(800);
check('부르지 않은 글은 안 감', got.push.length === 1 && got.mail.length === 1);

// ── 보고 있으면 건너뛰기: 로타르가 화면을 보고 있음 ──
await call('apiSaveNotify', tA, { email: 'lothar@example.com', events: 'all', onlyAway: true });
const ws = new WebSocket(BASE.replace(/^http/, 'ws') + '/ws');
await new Promise(res => { ws.onopen = () => ws.send(JSON.stringify({ t: 'auth', token: tA, vis: true })); ws.onmessage = e => { if (JSON.parse(e.data).t === 'ok') res(); }; });
await call('apiCreatePost', tB, '@lothar 보고 있어?', 0, 0, '');
await sleep(1200);
check('보고 있으면 알림 안 감', !got.mail.some(x => x.to === 'lothar@example.com'));
ws.send(JSON.stringify({ t: 'vis', v: false }));
await sleep(300);
await call('apiCreatePost', tB, '방금 나갔지?', 0, 0, '');
await sleep(1200);
check('화면을 떠난 지 45초 안이면 아직 안 감', !got.mail.some(x => x.to === 'lothar@example.com'));
ws.close();

// ── 시험 알림 + 끝난 구독 지우기 ──
const devGone = device('gone');
await call('apiSavePush', tB, devGone.sub, '옛 태블릿');
const pushes = got.push.length;
const test = await call('apiTestNotify', tB);
const vias = test.map(r => r.via + ':' + (r.ok ? 'ok' : r.error)).sort();
check('시험 알림: 받는 곳마다 결과', vias.join() === ['email:ok', 'push:ok', 'push:구독이 만료되어 삭제했습니다'].sort().join(), vias);
check('시험 알림 내용이 기기에서 풀림', got.push.length === pushes + 2 && /시험 알림/.test(decryptPush(devB, got.push.find(p => p.path === '/push/elena-phone' && got.push.indexOf(p) >= pushes).body).body));
const after = await call('apiGetNotify', tB);
check('끝난 구독(410)은 지워짐', after.push.devices.length === 1 && after.push.devices[0].label === '엘레나 폰', after.push.devices);
const off = await call('apiDeletePush', tB, devB.sub.endpoint);
check('이 기기 알림 끄기', off.push.devices.length === 0);
let lim = '';
for (let i = 0; i < 6 && !lim; i++) lim = await fails('apiTestNotify', tB);
check('시험 알림은 10분에 5번까지', /너무 많습니다/.test(lim), lim);
const noHelper = await fails('apiSaveNotify', tA, { email: 'bad@' });
check('메일 형식 검사', /형식/.test(noHelper));

svc.close(); helper.close();
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
