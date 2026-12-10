// 내 꾸미기(사람마다)와 사이트 꾸미기(공용): 저장·받기·검사
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node theme-mine.mjs
import nodeCrypto from 'crypto';
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
async function call(fn, ...args) {
  const j = await (await fetch(BASE + '/api', { method: 'POST', body: JSON.stringify({ fn, args }) })).json();
  if (!j.ok) throw new Error(j.error);
  return j.value;
}
async function fails(fn, ...args) { try { await call(fn, ...args); return ''; } catch (e) { return e.message; } }
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await call('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };

const tA = await signup('lothar', 'pw-lothar-1');
const tB = await signup('elena', 'pw-elena-1');
let bA = await call('apiBootstrap', tA, {});
check('처음엔 내 꾸미기 없음(사이트 기본 꾸미기)', bA.myTheme === null && bA.theme.preset === 'auto', bA.myTheme);

// 사이트 관리: 이름·로고·글꼴·기본 꾸미기
const font = { id: 'gaegu', name: '개구', family: 'Gaegu', kind: 'css', url: 'https://fonts.example.com/gaegu.css' };
const site = await call('apiSaveTheme', tB, Object.assign({}, bA.theme, { siteTitle: '밤의 성문', logoUrl: 'https://example.com/logo.png', fonts: [font], preset: 'custom', colors: { bg: '#15141c', surface: '#1c1b26', ink: '#ebe9f3', muted: '#a7a3be', accent: '#b59cff', rule: '#343246' } }));
check('사이트 관리는 누구나 저장', site.theme.siteTitle === '밤의 성문' && site.theme.fonts.length === 1);

// 내 꾸미기
const v0 = site.themeV;
const mine = await call('apiSaveMyTheme', tA, { preset: 'auto', colors: null, bg: { url: 'https://example.com/bg.png', fit: 'cover', fixed: true, dim: 20, panel: 90 }, type: { body: { font: 'u:gaegu', size: 18, line: 1.8, track: 0 }, ui: { font: 'noto-sans', size: 15, track: 0 }, display: { font: 'gowun-batang' } }, siteTitle: '가로채기', logoUrl: 'https://evil.example/x.png', fonts: [] });
check('내 꾸미기 저장: 색·배경·글자만', mine.myTheme && mine.myTheme.bg.url === 'https://example.com/bg.png' && mine.myTheme.type.body.font === 'u:gaegu' && !('siteTitle' in mine.myTheme) && !('logoUrl' in mine.myTheme) && !('fonts' in mine.myTheme), mine.myTheme);
check('저장하면 변경 번호가 올라감(내 다른 기기가 받아 감)', mine.themeV > v0, [v0, mine.themeV]);
const siteAfter = (await call('apiBootstrap', tB, {})).theme;
check('사이트 꾸미기는 그대로', siteAfter.siteTitle === '밤의 성문' && siteAfter.bg.url === '' && siteAfter.type.body.font === 'gowun-batang', siteAfter);

bA = await call('apiBootstrap', tA, {});
const bB = await call('apiBootstrap', tB, {});
check('첫 화면: 내 꾸미기는 나에게만', bA.myTheme && bA.myTheme.type.body.size === 18 && bB.myTheme === null, [bA.myTheme && bA.myTheme.type.body, bB.myTheme]);
const pA = await call('apiPoll', tA, bA.lastId, bA.rev, null, v0, true);
const pB = await call('apiPoll', tB, bB.lastId, bB.rev, null, v0, true);
check('변경 확인: 바뀐 꾸미기와 각자의 내 꾸미기', pA.theme && pA.myTheme && pA.myTheme.type.body.size === 18 && pB.theme && pB.myTheme === null, [pA.myTheme, pB.myTheme]);
const pSame = await call('apiPoll', tA, bA.lastId, bA.rev, null, pA.themeV, true);
check('번호가 같으면 꾸미기를 보내지 않음', !('theme' in pSame) && !('myTheme' in pSame), Object.keys(pSame));

// 검사
check('잘못된 배경 주소 거절', /배경 이미지 주소/.test(await fails('apiSaveMyTheme', tA, { bg: { url: 'javascript:alert(1)' } })));
const odd = await call('apiSaveMyTheme', tA, { preset: 'custom', colors: { bg: 'red;x', surface: '#fff' }, type: { body: { font: 'u:nope', size: 999, line: -1 }, ui: {}, display: {} } });
check('이상한 값은 고치거나 버림(없는 글꼴·범위 밖 크기·틀린 색)', odd.myTheme.preset === 'auto' && odd.myTheme.type.body.font === 'gowun-batang' && odd.myTheme.type.body.size === 26 && odd.myTheme.type.body.line === 1.1, odd.myTheme);
check('로그인 없이 거절', !!(await fails('apiSaveMyTheme', 'bad-token', { preset: 'auto' })));

// 사이트에서 글꼴을 지우면 내 꾸미기의 그 글꼴은 기본 글꼴로
await call('apiSaveMyTheme', tA, { type: { body: { font: 'u:gaegu' }, ui: {}, display: {} } });
await call('apiSaveTheme', tB, Object.assign({}, siteAfter, { fonts: [] }));
bA = await call('apiBootstrap', tA, {});
check('사이트에서 지운 글꼴은 내 꾸미기에서도 기본 글꼴로', bA.myTheme.type.body.font === 'gowun-batang', bA.myTheme.type.body);

// 사이트 기본 꾸미기로 돌아가기
const back = await call('apiSaveMyTheme', tA, null);
check('null이면 내 꾸미기를 지우고 사이트 기본 꾸미기', back.myTheme === null && (await call('apiBootstrap', tA, {})).myTheme === null);

// 로그인하지 않은 화면에는 사이트 꾸미기만
const pub = await call('apiPublic');
check('로그인 화면은 사이트 꾸미기', pub.theme.siteTitle === '밤의 성문' && !('myTheme' in pub));

const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
