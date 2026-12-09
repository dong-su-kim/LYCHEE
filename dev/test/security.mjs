// 보안 점검에서 찾은 ①~⑦을 고친 것이 실제로 막히는지 확인합니다.
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node security.mjs [주소]
// 가입 코드가 약한 경우(②)는 두 번째 서버(8788, 따로 저장 폴더)를 잠깐 띄워 확인합니다.
import nodeCrypto from 'crypto';
import fs from 'fs';
import { spawn, execSync } from 'child_process';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const INVITE = 'lychee-test-invite-2026';
const WORKER = '/home/claude/rp-cf/worker';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function raw(fn, args, ip, base = BASE) {
  const headers = { 'content-type': 'application/json' };
  if (ip) headers['CF-Connecting-IP'] = ip;
  const r = await fetch(base + '/api', { method: 'POST', headers, body: JSON.stringify({ fn, args }) });
  return r.json();
}
async function call(fn, args, ip) { const j = await raw(fn, args, ip); if (!j.ok) throw new Error(j.error); return j.value; }
async function fails(fn, args, ip) { const j = await raw(fn, args, ip); return j.ok ? '' : j.error; }
const proofOf = (pw, salt, it) => nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), it, 32, 'sha256').toString('base64');
const newSalt = () => nodeCrypto.randomBytes(16).toString('base64');
async function signup(handle, pw, ip) {
  const salt = newSalt();
  return (await call('apiSignup', [{ handle, invite: INVITE, salt, it: 600000, proof: proofOf(pw, salt, 600000) }], ip)).token;
}
async function login(handle, pw, ip) {
  const s = await call('apiLoginSalt', [{ handle }], ip);
  return raw('apiLogin', [{ handle, proof: proofOf(pw, s.salt, s.it) }], ip);
}
const TOO_MANY = /시도가 너무 많습니다/;
const LOGIN_FAIL = /아이디 또는 비밀번호/;

// ───────── ⑥ 보안 헤더(CSP): 실시간 연결은 같은 주소로만 ─────────
{
  const h = fs.readFileSync(WORKER + '/public/_headers', 'utf8');
  const cs = (h.match(/connect-src[^;\n]*/) || [''])[0];
  check('⑥ connect-src에 아무 서버나 허용하는 wss: 가 없음', cs && !/(^|\s)wss:(\s|$)/.test(cs) && !/(^|\s)wss:\/\/\*/.test(cs), cs);
  check('⑥ connect-src는 같은 주소(self)와 구글 도우미만', /connect-src 'self' https:\/\/script\.google\.com https:\/\/script\.googleusercontent\.com$/.test(cs), cs);
  const res = await fetch(BASE + '/');
  const live = res.headers.get('content-security-policy') || '';
  check('⑥ 실제 응답 헤더에도 같은 값', live.includes(cs), live);
}

// ───────── ④ CSV 칸이 수식으로 읽히지 않음 ─────────
{
  const src = fs.readFileSync('/home/claude/rp-sns/src/JavaScript.html', 'utf8');
  const m = src.match(/function csvCell\(v\) \{[\s\S]*?\n\}/);
  check('④ csvCell 함수가 있음', !!m);
  const csvCell = new Function(m[0] + '; return csvCell;')();
  const cases = [
    ['=HYPERLINK("http://x","y")', `"'=HYPERLINK(""http://x"",""y"")"`],
    ['+1+1', `"'+1+1"`], ['-2+3', `"'-2+3"`], ['@lothar', `"'@lothar"`],
    ['\t=1', `"'\t=1"`], ['\r=1', `"'\r=1"`],
    ['평범한 글 = 괜찮음', '"평범한 글 = 괜찮음"'], ['', '""'], [null, '""'], [42, '"42"'],
  ];
  const bad = cases.filter(([i, o]) => csvCell(i) !== o).map(([i, o]) => [i, csvCell(i), o]);
  check('④ = + - @ 탭·줄바꿈으로 시작하면 앞에 \' 를 붙이고, 나머지는 그대로', bad.length === 0, bad);
  check('④ CSV 내보내기가 csvCell을 씀', /fmt === 'csv'\) \{\s*const q = csvCell;/.test(src));
}

// ───────── ② 가입 코드 검사(단위) ─────────
const util = await import(WORKER + '/src/util.js');
{
  const bad = ['', '   ', 'change-me', 'CHANGE-ME', 'short', '1234567', '12345678'].filter(v => !util.inviteIssue(v));
  check('② 비었거나 예시값·짧은 가입 코드는 거절', bad.length === 0, bad);
  check('② 거절 안내에 고칠 곳(INVITE_CODE)이 나옴', /INVITE_CODE/.test(util.inviteIssue('change-me')) && /8자 이상/.test(util.inviteIssue('')));
  check('② 충분히 긴 가입 코드는 통과', util.inviteIssue(INVITE) === '' && util.inviteIssue('우리 둘만 아는 코드') === '');
}

// ───────── ⑦ 오류 문구(단위) ─────────
{
  const err = console.error; let logged = 0; console.error = () => { logged++; };
  const a = util.publicError('t', new Error('제목은 100자까지 쓸 수 있습니다.'));
  const b = util.publicError('t', new TypeError('Cannot convert object to primitive value'));
  const c = util.publicError('t', new Error('AUTH|로그인이 필요합니다.'));
  console.error = err;
  check('⑦ 한글 안내는 그대로', a === '제목은 100자까지 쓸 수 있습니다.');
  check('⑦ 내부(영문) 오류는 일반 문구로 바꾸고 기록은 남김', b === util.INTERNAL_ERROR && logged === 1, { b, logged });
  check('⑦ 로그인 풀림(AUTH|)은 그대로 전달', c === 'AUTH|로그인이 필요합니다.');
}

// ───────── 서버에 대고: 계정 준비 ─────────
const ATT = '198.51.100.7';  // 공격하는 곳
const OWNER = '203.0.113.20'; // 주인이 접속하는 곳
const PW = 'lothar-real-pass';
const tokA = await signup('lothar', PW, OWNER);
check('준비: 강한 가입 코드로 가입됨', !!tokA);
const pub = (await call('apiPublic', [])).cfg;
check('② 공개 설정에서 가입 코드가 늘 필요', pub && pub.needInvite === true, pub);

// ───────── ③ 아이디가 있는지 응답 모양으로 알 수 없음 ─────────
{
  const a = await call('apiLoginSalt', [{ handle: 'lothar' }]);
  const b = await call('apiLoginSalt', [{ handle: 'nobody_here' }]);
  const c = await call('apiLoginSalt', [{ handle: '!!' }]);
  const keys = o => Object.keys(o).sort().join(',');
  check('③ 있는 아이디·없는 아이디·잘못된 아이디의 응답 칸이 같음', keys(a) === keys(b) && keys(b) === keys(c), [keys(a), keys(b), keys(c)]);
  check('③ 값 모양도 같음(it·nextIt 숫자, upgrade 불리언, salt 길이)', typeof b.upgrade === 'boolean' && b.nextIt === a.nextIt && b.it === a.it && b.salt.length === a.salt.length, [a, b]);
  const b2 = await call('apiLoginSalt', [{ handle: 'nobody_here' }]);
  check('③ 없는 아이디도 매번 같은 소금값(바뀌면 없는 게 티 남)', b2.salt === b.salt);
}

// ───────── ① 동시에 몰아서 틀려도 정해진 횟수만 확인 ─────────
{
  const s = await call('apiLoginSalt', [{ handle: 'lothar' }], ATT);
  const wrong = proofOf('wrong-guess', s.salt, s.it);
  const rs = await Promise.all(Array.from({ length: 40 }, () => raw('apiLogin', [{ handle: 'lothar', proof: wrong }], ATT)));
  const checked = rs.filter(r => !r.ok && LOGIN_FAIL.test(r.error)).length;
  const blocked = rs.filter(r => !r.ok && TOO_MANY.test(r.error)).length;
  check('① 40번 동시에 틀려도 실제로 비밀번호를 확인한 건 10번 이하', checked <= 10 && checked + blocked === 40, { checked, blocked });
  check('① 그 뒤 같은 곳에서는 맞는 비밀번호도 잠시 막힘', TOO_MANY.test((await login('lothar', PW, ATT)).error || ''));
  const own = await login('lothar', PW, OWNER);
  check('① 다른 곳에서 접속한 주인은 잠기지 않음', own.ok && !!own.value.token, own);
}

// ───────── ① 로그인에 성공하면 그곳의 실패 횟수가 지워짐 ─────────
{
  const ip = '203.0.113.21';
  const s = await call('apiLoginSalt', [{ handle: 'lothar' }], ip);
  const wrong = { handle: 'lothar', proof: proofOf('typo', s.salt, s.it) };
  let ok1 = true; for (let i = 0; i < 9; i++) ok1 = ok1 && LOGIN_FAIL.test(await fails('apiLogin', [wrong], ip));
  const good = await login('lothar', PW, ip);
  let ok2 = true; for (let i = 0; i < 9; i++) ok2 = ok2 && LOGIN_FAIL.test(await fails('apiLogin', [wrong], ip));
  check('① 9번 틀리고 성공한 뒤 다시 9번 틀려도 잠기지 않음(성공하면 초기화)', ok1 && good.ok && ok2, { ok1, good: good.ok, ok2 });
}

// ───────── ① 여러 곳에서 나눠 시도해도 아이디 전체로 1시간 100번 ─────────
{
  const s = await call('apiLoginSalt', [{ handle: 'ghost_acct' }]);
  const wrong = { handle: 'ghost_acct', proof: proofOf('x', s.salt, s.it) };
  let checked = 0, blocked = 0;
  for (let k = 0; k < 11; k++) {
    const rs = await Promise.all(Array.from({ length: 10 }, () => raw('apiLogin', [wrong], '192.0.2.' + (k + 1))));
    for (const r of rs) { if (LOGIN_FAIL.test(r.error)) checked++; else if (TOO_MANY.test(r.error)) blocked++; }
  }
  check('① 11곳에서 10번씩(110번) 시도해도 확인은 100번까지', checked === 100 && blocked === 10, { checked, blocked });
}

// ───────── ① 가입 코드 맞추기도 한 곳에서 1시간 10번 ─────────
{
  const ip = '198.51.100.30';
  const form = v => [{ handle: 'intruder', invite: v, salt: newSalt(), it: 600000, proof: 'x' }];
  const rs = await Promise.all(Array.from({ length: 25 }, (_, i) => raw('apiSignup', form('guess-' + i), ip)));
  const checked = rs.filter(r => /가입 코드가 맞지 않습니다/.test(r.error)).length;
  const blocked = rs.filter(r => TOO_MANY.test(r.error)).length;
  check('① 가입 코드 25번 동시 시도 → 확인은 10번 이하', checked <= 10 && checked + blocked === 25, { checked, blocked });
  check('① 다른 곳에서는 가입 코드 확인이 계속됨', /가입 코드가 맞지 않습니다/.test(await fails('apiSignup', form('nope'), '198.51.100.31')));
}

// ───────── ⑦ 서버 내부 오류가 화면에 그대로 나가지 않음 ─────────
{
  const e1 = await fails('apiCreatePost', [tokA, { toString: 1 }]);
  check('⑦ 이상한 값을 보내도 영문 내부 오류 대신 한글 안내', e1 && /[가-힣]/.test(e1) && !/Cannot|primitive|TypeError/.test(e1), e1);
  const e2 = await fails('apiTimeline', ['bad-token']);
  check('⑦ 로그인 풀림 신호(AUTH|)는 그대로', /^AUTH\|/.test(e2), e2);
}

// ───────── ⑤ 로그인 없이 연 실시간 연결은 10초 뒤 닫힘 ─────────
{
  const url = BASE.replace(/^http/, 'ws') + '/ws';
  const opened = (ws) => new Promise(res => { ws.onopen = () => res(true); ws.onerror = () => res(false); });
  const idle = new WebSocket(url);
  const authed = new WebSocket(url);
  const ok = (await Promise.all([opened(idle), opened(authed)])).every(Boolean);
  const t0 = Date.now();
  let idleClose = null, authedClose = null, authedOk = false;
  idle.onclose = e => { idleClose = { code: e.code, after: Date.now() - t0 }; };
  authed.onclose = e => { authedClose = { code: e.code }; };
  authed.onmessage = e => { try { if (JSON.parse(e.data).t === 'ok') authedOk = true; } catch (x) { /* pong */ } };
  authed.send(JSON.stringify({ t: 'auth', token: tokA, vis: true }));
  // 서버가 닫기 신호를 보낸 순간(readyState 1 → 2)을 잽니다. 그 뒤 연결이 완전히 끊기는 건
  // 내 컴퓨터용 서버(wrangler dev)에서 조금 늦게(크롬 약 2초, Node 약 10초) 일어나서 따로 기다립니다
  let closingAt = 0;
  for (let i = 0; i < 300 && !idleClose; i++) { if (!closingAt && idle.readyState >= 2) closingAt = Date.now() - t0; await sleep(100); }
  check('⑤ 두 연결 모두 열림', ok);
  check('⑤ 로그인 안 한 연결에 약 10초 뒤 닫기 신호가 옴', closingAt >= 8000 && closingAt <= 13000, { closingAt });
  check('⑤ 닫힌 이유는 4008(로그인 시간 초과): 브라우저는 다시 연결을 시도함', idleClose && idleClose.code === 4008, idleClose);
  check('⑤ 로그인한 연결은 그대로 열려 있음', authedOk && !authedClose && authed.readyState === 1, { authedOk, authedClose, state: authed.readyState });
  authed.close();
}

// ───────── ② 실제 서버: 가입 코드가 예시값이면 가입이 막힘 ─────────
{
  const PORT = 8788, base = 'http://127.0.0.1:' + PORT, dir = '/tmp/wr-weak';
  execSync(`rm -rf ${dir}`);
  execSync(`npx wrangler d1 migrations apply DB --local --persist-to ${dir}`, { cwd: WORKER, stdio: 'ignore' });
  const p = spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--local', '--ip', '127.0.0.1', '--persist-to', dir, '--var', 'INVITE_CODE:change-me', '--inspector-port', '9330'], { cwd: WORKER, stdio: 'ignore', detached: true });
  let up = false;
  for (let i = 0; i < 60 && !up; i++) { await sleep(1000); up = await fetch(base + '/').then(() => true, () => false); }
  check('② 예시 가입 코드로 두 번째 서버 실행', up);
  if (up) {
    const salt = newSalt();
    const e = (await raw('apiSignup', [{ handle: 'stranger', invite: 'change-me', salt, it: 600000, proof: proofOf('p', salt, 600000) }], null, base)).error || '';
    check('② 예시값(change-me) 그대로면 코드를 맞혀도 가입 안 됨', /INVITE_CODE/.test(e) && /막아 두었습니다/.test(e), e);
  }
  try { process.kill(-p.pid, 'SIGTERM'); } catch (e) { /* 이미 끝남 */ }
}

const pass = results.filter(Boolean).length;
console.log(`\n${pass}/${results.length} 통과`);
process.exit(pass === results.length ? 0 : 1);
