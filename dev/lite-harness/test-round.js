// 리치 lite: 꾸미기 > 모서리 둥글기(shape.round) — 사이트 꾸미기·내 꾸미기 저장과 검사, 정하기 전의 내 꾸미기는 null
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const SRC = path.join(__dirname, '..', 'src');
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const INV = 'lychee-test-invite-2026';
const code = fs.readFileSync(path.join(SRC, 'Code.gs'), 'utf8').replace("INVITE_CODE: 'change-me'", 'INVITE_CODE: ' + JSON.stringify(INV));
const ctx = vm.createContext({ console, TextEncoder, crypto: globalThis.crypto, Buffer, setTimeout, BigInt });
vm.runInContext(fs.readFileSync(path.join(__dirname, 'mock-gas.js'), 'utf8'), ctx);
vm.runInContext(code, ctx);
require('./exec-reset')(ctx);
const M = ctx.__MOCK;
M.activeEmail = M.owner; ctx.setup(); M.activeEmail = '';
const J = v => JSON.parse(JSON.stringify(v));
const TYPE = { body: { font: 'gowun-batang', size: 16.5, line: 1.75, track: 0 }, ui: { font: 'ibm-plex', size: 15, track: 0 }, display: { font: 'gowun-batang' } };

check('기본값 100', ctx.themeDefault_().shape.round === 100 && J(ctx.sanitizeTheme_({})).shape.round === 100);
check('범위·10 단위', ctx.sanitizeTheme_({ shape: { round: 250 } }).shape.round === 200 && ctx.sanitizeTheme_({ shape: { round: -3 } }).shape.round === 0 && ctx.sanitizeTheme_({ shape: { round: 47 } }).shape.round === 50);
check('내 꾸미기: 정하기 전 것은 null', J(ctx.sanitizeLook_({ type: TYPE }, [])).shape === null && J(ctx.sanitizeLook_({ type: TYPE, shape: { round: 30 } }, [])).shape.round === 30);

const A = ctx.apiSignup({ handle: 'lothar', password: 'pass-lothar', invite: INV }).token;
const B = ctx.apiSignup({ handle: 'elena', password: 'pass-elena', invite: INV }).token;
const site = J(ctx.apiBootstrap(A, {})).theme;
check('부트스트랩의 사이트 꾸미기에 모서리', site.shape && site.shape.round === 100);
ctx.apiSaveTheme(A, Object.assign({}, site, { shape: { round: 60 } }));
check('사이트 꾸미기 저장', J(ctx.apiBootstrap(B, {})).theme.shape.round === 60);
ctx.apiSaveMyTheme(A, { preset: 'auto', type: TYPE, shape: { round: 0 } });
check('내 꾸미기 저장(0)', J(ctx.apiBootstrap(A, {})).myTheme.shape.round === 0);
ctx.apiSaveMyTheme(B, { preset: 'auto', type: TYPE });
check('모서리 없이 저장한 내 꾸미기는 null(사이트 것을 따름)', J(ctx.apiBootstrap(B, {})).myTheme.shape === null);

const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
