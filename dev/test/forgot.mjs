// 비밀번호 찾기(GitHub판): 이메일 등록, 메일로 임시 비밀번호, 임시 비밀번호로 로그인한 때에만 바뀜, 드러나지 않는 답, 시도 제한
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node forgot.mjs
import { webcrypto as wc } from 'crypto';
import http from 'http';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const b64 = u => Buffer.from(u).toString('base64');
async function raw(fn, ...args) { return (await fetch(BASE + '/api', { method: 'POST', body: JSON.stringify({ fn, args }) })).json(); }
async function call(fn, ...args) { const j = await raw(fn, ...args); if (!j.ok) throw new Error(fn + ': ' + j.error); return j.value; }
const fails = async (fn, ...args) => { const j = await raw(fn, ...args); return j.ok ? '' : j.error; };
async function pbkdf2(pw, saltB64, it) {
  const key = await wc.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return b64(await wc.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(saltB64, 'base64'), iterations: it }, key, 256));
}
async function rec(pw) { const salt = b64(wc.getRandomValues(new Uint8Array(16))); return { salt, it: 600000, proof: await pbkdf2(pw, salt, 600000) }; }
async function proofOf(handle, pw) { const s = await call('apiLoginSalt', { handle }); return pbkdf2(pw, s.salt, s.it); }
async function login(handle, pw, mail) {
  const form = { handle, proof: await proofOf(handle, pw) };
  if (mail) form.temp = { proof: b64(await wc.subtle.digest('SHA-256', new TextEncoder().encode('lychee-temp|' + handle.toLowerCase() + '|' + pw))), next: await rec(pw) };
  return raw('apiLogin', form);
}
const alive = async t => (await raw('apiBootstrap', t, {})).ok;

// 메일을 받아 두는 흉내 도우미
const mails = [];
const helper = http.createServer((req, res) => {
  let s = '';
  req.on('data', d => { s += d; });
  req.on('end', () => {
    const j = JSON.parse(s);
    if (j.kind === 'mail') mails.push(JSON.parse(j.data));
    res.end(JSON.stringify({ ok: true, value: true }));
  });
}).listen(9911, '127.0.0.1');
async function nextMail(n) { for (let i = 0; i < 30 && mails.length < n; i++) await sleep(100); return mails[n - 1]; }
const pwIn = m => (m.body.match(/임시 비밀번호: (\S+)/) || [])[1];

const tA = (await call('apiSignup', Object.assign({ handle: 'Lothar', invite: 'lychee-test-invite-2026' }, await rec('pw-lothar-1')))).token;
const tB = (await call('apiSignup', Object.assign({ handle: 'elena', invite: 'lychee-test-invite-2026' }, await rec('pw-elena-1')))).token;

// 1) 도우미가 없을 때
check('도우미가 없으면 화면에 알림(forgot: false)', (await call('apiPublic')).cfg.forgot === false);
check('도우미가 없으면 요청 불가', /구글 도우미를 연결한/.test(await fails('apiForgotPassword', { handle: 'lothar' })));
check('도우미가 없으면 등록 불가', /구글 도우미를 연결해야/.test(await fails('apiSaveRecover', tA, await proofOf('Lothar', 'pw-lothar-1'), 'a@example.com')));
await call('apiSetHelper', tA, 'http://127.0.0.1:9911/exec', 'x'.repeat(30));
check('도우미를 연결하면 forgot: true', (await call('apiPublic')).cfg.forgot === true && (await call('apiBootstrap', tA, {})).cfg.forgot === true);

// 2) 등록
check('비밀번호가 틀리면 등록 불가', /현재 비밀번호가 맞지/.test(await fails('apiSaveRecover', tA, await proofOf('Lothar', 'nope-nope'), 'a@example.com')));
check('이메일 형식', /형식이 맞지/.test(await fails('apiSaveRecover', tA, await proofOf('Lothar', 'pw-lothar-1'), 'not-mail')));
await call('apiSaveRecover', tA, await proofOf('Lothar', 'pw-lothar-1'), 'a@example.com');
check('등록됨, 상대에게는 보이지 않음', (await call('apiGetRecover', tA)).email === 'a@example.com' && (await call('apiGetRecover', tB)).email === '');

// 3) 요청: 답은 늘 같고, 메일은 등록한 사람에게만
const r1 = await raw('apiForgotPassword', { handle: 'nobody' });
const r2 = await raw('apiForgotPassword', { handle: 'elena' });
const r3 = await raw('apiForgotPassword', { handle: '@lothar' });
check('답이 같음(없는 아이디, 미등록, 등록)', JSON.stringify(r1) === JSON.stringify(r2) && JSON.stringify(r2) === JSON.stringify(r3) && r3.ok, [r1, r2, r3]);
const m1 = await nextMail(1);
await sleep(500);
const pw1 = pwIn(m1);
check('등록한 주소로 한 통', mails.length === 1 && m1.to === 'a@example.com' && /임시 비밀번호$/.test(m1.subject), mails);
check('무작위 16자', /^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/.test(pw1), pw1);
check('요청만으로는 로그아웃되지 않음', await alive(tA));
const old = await login('lothar', 'pw-lothar-1');
check('기존 비밀번호도 그대로', old.ok, old);

// 4) 다시 요청하면 앞의 것은 못 씀, 틀린 시도로 잠겨 있어도 임시 비밀번호로는 들어감
await call('apiForgotPassword', { handle: 'lothar' });
const pw2 = pwIn(await nextMail(2));
check('요청마다 다른 값', pw2 !== pw1);
check('앞 메일의 임시 비밀번호는 안 됨', !(await login('lothar', pw1, true)).ok);
check('다른 아이디에는 안 됨', !(await login('elena', pw2, true)).ok);
for (let i = 0; i < 10; i++) await raw('apiLogin', { handle: 'lothar', proof: b64(new Uint8Array(32)) });
check('틀린 시도로 잠김', /너무 많습니다/.test((await login('lothar', 'pw-lothar-1')).error || ''));
const weak = await login('lothar', pw2, true).then(() => null, e => e);
check('임시 비밀번호로 로그인', weak === null && !(await alive(tA)) && !(await alive(old.value.token)));
const again = await login('lothar', pw2);
check('이제 그 비밀번호가 계정 비밀번호', again.ok, again);
const tA2 = again.value.token;
check('새 비밀번호로 바꾸라는 안내', (await call('apiBootstrap', tA2, {})).pwTemp === true);
check('기존 비밀번호는 안 됨', !(await login('lothar', 'pw-lothar-1')).ok);
await call('apiChangePassword', tA2, await proofOf('lothar', pw2), await rec('pw-lothar-2'));
check('바꾸면 임시 비밀번호는 끝', (await call('apiBootstrap', tA2, {})).pwTemp === false && !(await login('lothar', pw2, true)).ok);

// 5) 남은 임시 비밀번호는 이메일을 지우면 무효, 시도 제한
await call('apiForgotPassword', { handle: 'lothar' });
const pw3 = pwIn(await nextMail(3));
await call('apiSaveRecover', tA2, await proofOf('lothar', 'pw-lothar-2'), '');
check('이메일을 삭제하면 보낸 임시 비밀번호도 무효', (await call('apiGetRecover', tA2)).email === '' && !(await login('lothar', pw3, true)).ok);
check('한 아이디에 1시간 3번', /너무 많습니다/.test(await fails('apiForgotPassword', { handle: 'lothar' })));
check('다른 사람은 영향 없음', await alive(tB));

helper.close();
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length}`);
process.exit(ok === results.length ? 0 : 1);
