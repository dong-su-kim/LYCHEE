// 리치 lite: 프로필 항목(자기소개 아래 라벨·내용, 3개까지)
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const SRC = path.join(__dirname, '..', 'src');
const results = [];
const check = (name, cond, extra) => {
  results.push(!!cond);
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 400) : ''));
};
const INV = 'lychee-test-invite-2026';
const code = fs.readFileSync(path.join(SRC, 'Code.gs'), 'utf8').replace("INVITE_CODE: 'change-me'", 'INVITE_CODE: ' + JSON.stringify(INV));
const ctx = vm.createContext({ console, TextEncoder, crypto: globalThis.crypto, Buffer, setTimeout, BigInt });
vm.runInContext(fs.readFileSync(path.join(__dirname, 'mock-gas.js'), 'utf8'), ctx);
vm.runInContext(code, ctx);
require('./exec-reset')(ctx);
const M = ctx.__MOCK;
M.activeEmail = M.owner; ctx.setup(); M.activeEmail = '';
const err = f => { try { f(); return ''; } catch (e) { return String(e.message || e); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const usersSheet = () => ctx.ss_().getSheetByName('Users');
const UI = vm.runInContext('UI', ctx);

check('Users 탭 머리글 끝에 fields 칸', usersSheet().getRange(1, 12).getValue() === 'fields');
const A = ctx.apiSignup({ handle: 'lothar', password: 'pass-lothar', invite: INV }).token;
const B = ctx.apiSignup({ handle: 'elena', password: 'pass-elena', invite: INV }).token;
let boot = ctx.apiBootstrap(A, {});
const meA = boot.me.id;
check('가입 직후 프로필 항목은 빈 목록', same(boot.me.fields, []), boot.me.fields);
const base = { displayName: '로타르', bio: '제국 북부의 기사.', avatarUrl: '', headerUrl: '', color: boot.me.color };

const saved = ctx.apiUpdateProfile(A, Object.assign({}, base, { fields: [
  { name: ' 소속 ', value: '제국 북부 기사단' }, { name: '', value: '' }, { name: '테마곡', value: 'https://example.com/song' },
] }));
const want = [{ name: '소속', value: '제국 북부 기사단' }, { name: '테마곡', value: 'https://example.com/song' }];
check('저장: 빈 줄은 빼고 앞뒤 공백은 다듬음', same(saved.fields, want), saved.fields);
check('상대의 첫 화면에도 옴', same(ctx.apiBootstrap(B, {}).users.find(u => u.id === meA).fields, want));
const cell = String(usersSheet().getRange(meA + 1, UI.fields + 1).getValue());
check('시트에는 암호문으로 저장', ctx.isEnc_(cell) && !/기사단/.test(cell), cell.slice(0, 40));
const keep = ctx.apiUpdateProfile(A, Object.assign({}, base, { bio: '소개만 바꿈' }));
check('프로필 항목을 보내지 않으면(마스토돈 가져오기) 그대로', same(keep.fields, want) && keep.bio === '소개만 바꿈', keep);
const cleared = ctx.apiUpdateProfile(A, Object.assign({}, base, { fields: [] }));
check('비우면 없음, 시트 칸도 빈 값', same(cleared.fields, []) && usersSheet().getRange(meA + 1, UI.fields + 1).getValue() === '', cleared.fields);

const four = [1, 2, 3, 4].map(n => ({ name: '라벨' + n, value: '내용' + n }));
check('4개는 거절', /3개까지/.test(err(() => ctx.apiUpdateProfile(A, Object.assign({}, base, { fields: four })))));
check('라벨만 있으면 거절', /라벨과 내용을 모두/.test(err(() => ctx.apiUpdateProfile(A, Object.assign({}, base, { fields: [{ name: '나이', value: '' }] })))));
check('라벨 21자는 거절', /라벨은\(는\) 20자까지/.test(err(() => ctx.apiUpdateProfile(A, Object.assign({}, base, { fields: [{ name: 'ㄱ'.repeat(21), value: 'x' }] })))));
check('내용 101자는 거절', /내용은\(는\) 100자까지/.test(err(() => ctx.apiUpdateProfile(A, Object.assign({}, base, { fields: [{ name: 'x', value: 'ㄱ'.repeat(101) }] })))));
check('목록이 아니면 거절', /형식이 올바르지 않습니다/.test(err(() => ctx.apiUpdateProfile(A, Object.assign({}, base, { fields: 'x' })))));

// ── 예전 시트(fields 칸 없음)에서 업데이트 ──
ctx.apiUpdateProfile(A, Object.assign({}, base, { fields: [{ name: '나이', value: '32' }] }));
usersSheet().getRange(1, 12).setValue('');
usersSheet().getRange(meA + 1, 12).setValue('');
ctx.PropertiesService.getScriptProperties().setProperty('SCHEMA_V', '5');
ctx.CacheService.getScriptCache().remove('users');
boot = ctx.apiBootstrap(A, {});
check('예전 시트: 첫 화면을 열면 fields 머리글이 붙음', usersSheet().getRange(1, 12).getValue() === 'fields' && ctx.PropertiesService.getScriptProperties().getProperty('SCHEMA_V') === vm.runInContext('SCHEMA_V', ctx));
check('예전 시트: 빈 칸은 빈 목록', same(boot.me.fields, []));
check('예전 시트: 업데이트 뒤 바로 저장 가능', same(ctx.apiUpdateProfile(A, Object.assign({}, base, { fields: [{ name: '나이', value: '32' }] })).fields, [{ name: '나이', value: '32' }]));

const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
