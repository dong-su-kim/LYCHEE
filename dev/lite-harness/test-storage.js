// 리치 lite: 드라이브·시트 용량 — 오래된 자동 백업은 영구 삭제(안 되면 휴지통), 쓰지 않는 빈 열 정리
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
const sheet = n => ctx.ss_().getSheetByName(n);
const COLS = vm.runInContext('COLS', ctx);
const props = ctx.PropertiesService.getScriptProperties();

// ── 1. 빈 열 정리 ──
check('새로 만든 시트는 쓰는 열만', ['Users', 'Posts', 'Sessions', 'Archive', 'Aus'].every(n => sheet(n).getMaxColumns() === COLS[n].length),
  ['Users', 'Posts', 'Sessions', 'Archive', 'Aus'].map(n => [n, sheet(n).getMaxColumns(), COLS[n].length]));
const A = ctx.apiSignup({ handle: 'lothar', password: 'pass-lothar', invite: INV }).token;
ctx.apiCreatePost(A, '첫 글', 0, 0, '');
// 예전 시트: 26열, 사용자가 메모를 적어 둔 열(15번째)이 있음
sheet('Posts').insertColumnsAfter(12, 14);
sheet('Users').insertColumnsAfter(12, 14);
sheet('Users').getRange(1, 15).setValue('내 메모');
props.setProperty('SCHEMA_V', '6');
ctx.apiBootstrap(A, {});
check('업데이트 뒤 처음 열 때 빈 열을 지움', sheet('Posts').getMaxColumns() === COLS.Posts.length && props.getProperty('SCHEMA_V') === vm.runInContext('SCHEMA_V', ctx), sheet('Posts').getMaxColumns());
check('내용이 있는 열은 그대로(그 뒤의 빈 열만 지움)', sheet('Users').getMaxColumns() === 15 && sheet('Users').getRange(1, 15).getValue() === '내 메모', sheet('Users').getMaxColumns());
check('글은 그대로', ctx.apiBootstrap(A, {}).posts.some(p => p.content === '첫 글'));

// ── 2. 자동 백업: 14개만 남기고 영구 삭제 ──
const KEEP = vm.runInContext('CONFIG.AUTO_BACKUP_KEEP', ctx);
const autos = () => Array.from(new Set(Object.values(M.files))).filter(f => / 자동$/.test(f.name || ''));
let clock = Date.now() - 864e5 * 100;
const runDaily = n => {
  for (let i = 0; i < n; i++) {
    props.setProperty('LAST_AUTO_BACKUP', '0');
    const before = new Set(autos());
    ctx.dailyBackup(); // 새 백업은 지금 시각이라 가장 새것
    clock += 864e5;
    autos().filter(f => !before.has(f)).forEach(f => { f.created = new Date(clock); }); // 하루씩 지난 것처럼
  }
};
runDaily(KEEP + 2);
const deletes = M.fetches.filter(f => /^https:\/\/www\.googleapis\.com\/drive\/v3\/files\//.test(f.url) && f.method === 'delete');
check(`자동 백업은 ${KEEP}개만 남음`, autos().filter(f => !f.trashed).length === KEEP, autos().length);
check('넘친 것은 휴지통이 아니라 영구 삭제(Drive API)', deletes.length === 2 && autos().every(f => !f.trashed) &&
  deletes.every(d => d.headers && d.headers.Authorization === 'Bearer test-oauth-token'), deletes.length);
M.driveDeleteFails = true;
runDaily(1);
check('영구 삭제가 안 되면 휴지통으로', autos().filter(f => !f.trashed).length === KEEP && autos().filter(f => f.trashed).length === 1);
M.driveDeleteFails = false;
const manual = ctx.apiDriveBackup(A);
runDaily(3);
check('수동 백업은 정리하지 않음', Object.values(M.files).some(f => f.name === manual.name));

const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
