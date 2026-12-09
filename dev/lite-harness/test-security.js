// 구글 시트판 마지막 보안 손질: 가입 코드, 시도 횟수(먼저 세기·고정 시간 창·성공하면 초기화),
// 로그인 잠금 풀기 메뉴, 내부 오류 감추기, 알림 미리보기의 굵게·기울임 기호
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const SRC = path.join(__dirname, '..', 'src');
const results = [];
const check = (name, cond, extra) => {
  results.push(!!cond);
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
};
const code = fs.readFileSync(path.join(SRC, 'Code.gs'), 'utf8');
function load(invite) {
  const ctx = vm.createContext({ console, TextEncoder, crypto: globalThis.crypto, Buffer, setTimeout, BigInt });
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'mock-gas.js'), 'utf8'), ctx);
  vm.runInContext(invite === null ? code : code.replace("INVITE_CODE: 'change-me'", 'INVITE_CODE: ' + JSON.stringify(invite)), ctx);
  require('./exec-reset')(ctx);
  const M = ctx.__MOCK;
  M.activeEmail = M.owner; ctx.setup(); M.activeEmail = '';
  return ctx;
}
const err = f => { try { f(); return ''; } catch (e) { return String(e.message || e); } };
const INV = 'lychee-test-invite-2026';

// ── 가입 코드 ──
for (const [label, inv] of [['예시값 그대로(change-me)', null], ['빈 값', ''], ['너무 짧음', 'abc1234']]) {
  const ctx = load(inv);
  const e = err(() => ctx.apiSignup({ handle: 'stranger', password: 'pass1234', invite: inv === null ? 'change-me' : inv }));
  check('가입 코드가 ' + label + '이면 코드를 맞혀도 가입이 막힘', /INVITE_CODE/.test(e) && /막아 두었습니다/.test(e), e);
}
const ctx = load(INV);
check('공개 설정: 가입 코드는 늘 필요', ctx.apiPublic().cfg.needInvite === true);
check('강한 가입 코드로는 가입됨', !!ctx.apiSignup({ handle: 'lothar', password: 'pass-lothar', invite: INV }).token);
ctx.apiSignup({ handle: 'elena', password: 'pass-elena', invite: INV });

// ── 로그인 시도 횟수 ──
let checked = 0, blocked = 0;
for (let i = 0; i < 15; i++) {
  const e = err(() => ctx.apiLogin({ handle: 'lothar', password: 'wrong' + i }));
  if (/맞지 않습니다/.test(e)) checked++; else if (/너무 많습니다/.test(e)) blocked++;
}
check('틀린 비밀번호는 10번까지만 확인, 그 뒤로는 막힘', checked === 10 && blocked === 5, { checked, blocked });
check('막힌 동안에는 맞는 비밀번호도 막힘', /너무 많습니다/.test(err(() => ctx.apiLogin({ handle: 'lothar', password: 'pass-lothar' }))));
// 계속 두드려도 막힌 시간이 늘어나지 않음(창은 첫 시도부터 고정)
const raw = ctx.__MOCK.cache.get('rl_login_lothar');
const reset1 = Number(String(raw.v).split(':')[1]);
err(() => ctx.apiLogin({ handle: 'lothar', password: 'again' }));
const reset2 = Number(String(ctx.__MOCK.cache.get('rl_login_lothar').v).split(':')[1]);
check('계속 시도해도 풀리는 시각이 뒤로 밀리지 않음', reset1 > Date.now() && reset1 === reset2, { reset1, reset2 });
// 시트 주인이 메뉴로 바로 풀기
const M = ctx.__MOCK;
const ui = vm.runInContext('SpreadsheetApp.getUi', ctx);
let alerted = '';
vm.runInContext('SpreadsheetApp', ctx).getUi = () => ({ alert: m => { alerted = m; } });
M.activeEmail = M.owner; ctx.menuClearLoginLocks(); M.activeEmail = '';
vm.runInContext('SpreadsheetApp', ctx).getUi = ui;
check('시트 메뉴 "로그인 잠금 풀기"로 바로 풀림', /해제했습니다/.test(alerted) && !!ctx.apiLogin({ handle: 'lothar', password: 'pass-lothar' }).token);
// 성공하면 초기화
for (let i = 0; i < 9; i++) err(() => ctx.apiLogin({ handle: 'elena', password: 'typo' }));
const okB = ctx.apiLogin({ handle: 'elena', password: 'pass-elena' });
let after = 0;
for (let i = 0; i < 9; i++) if (/맞지 않습니다/.test(err(() => ctx.apiLogin({ handle: 'elena', password: 'typo' })))) after++;
check('9번 틀린 뒤 성공하면 횟수가 지워짐(다시 9번 틀려도 안 막힘)', !!okB.token && after === 9, { after });

// ── 비밀번호 바꾸기도 횟수 제한 ──
const tok = ctx.apiLogin({ handle: 'lothar', password: 'pass-lothar' }).token;
let pwBlocked = false;
for (let i = 0; i < 12; i++) if (/너무 많습니다/.test(err(() => ctx.apiChangePassword(tok, 'nope' + i, 'newpass123')))) pwBlocked = true;
check('지금 비밀번호 맞히기도 15분에 10번까지', pwBlocked);

// ── 가입 코드 맞히기 ──
const ctx2 = load(INV);
let inv = 0, invBlocked = 0;
for (let i = 0; i < 25; i++) {
  const e = err(() => ctx2.apiSignup({ handle: 'intruder', password: 'pass1234', invite: 'guess-' + i }));
  if (/가입 코드가 맞지 않습니다/.test(e)) inv++; else if (/너무 많습니다/.test(e)) invBlocked++;
}
check('가입 코드 맞히기는 1시간에 20번까지', inv === 20 && invBlocked === 5, { inv, invBlocked });

// ── 내부 오류는 일반 문구로(따로 올린 사이트가 부르는 길) ──
const post = (fn, args) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ fn, args }) } }).getContent());
const logs = [];
const origErr = console.error; console.error = (...a) => logs.push(a.join(' '));
const e1 = post('apiCreatePost', [tok, { toString: 1 }]);
console.error = origErr;
check('이상한 값을 보내도 영문 내부 오류 대신 한글 안내', !e1.ok && /[가-힣]/.test(e1.error) && !/Cannot|primitive|TypeError/.test(e1.error), e1);
check('내부 오류는 실행 기록에 남음', logs.length >= 1);
const e2 = post('apiLogin', [{ handle: 'lothar', password: 'x' }]);
check('사람이 읽는 안내(한글)는 그대로', e2.error === '아이디 또는 비밀번호가 맞지 않습니다.', e2);

// ── 알림 미리보기 ──
check('알림 미리보기에서 굵게·기울임 기호를 뺌', ctx.plainEm_('**굵게** 와 __기울임__이야, snake__case__ @a__b__') === '굵게 와 기울임이야, snake__case__ @a__b__', ctx.plainEm_('**굵게** 와 __기울임__이야, snake__case__ @a__b__'));

const pass = results.filter(Boolean).length;
console.log(`${pass}/${results.length} 통과`);
process.exit(pass === results.length ? 0 : 1);
