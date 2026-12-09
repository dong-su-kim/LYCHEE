// 설정형 플러그인(리치): 검사, 설치(파일·주소·카탈로그), 끄기·지우기·다시 받기, 봇 매크로·목록, 테마 프리셋
// 빈 DB로 띄운 서버(./reset.sh, .dev.vars에 DEV_ALLOW_LOCAL=1)에 대고 돌립니다: node plugins.mjs [주소]
import nodeCrypto from 'crypto';
import http from 'http';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const INVITE = 'lychee-test-invite-2026';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); };
async function raw(fn, ...args) { const r = await fetch(BASE + '/api', { method: 'POST', body: JSON.stringify({ fn, args }) }); return r.json(); }
async function call(fn, ...args) { const j = await raw(fn, ...args); if (!j.ok) throw new Error(j.error); return j.value; }
async function fails(fn, ...args) { const j = await raw(fn, ...args); return j.ok ? '' : j.error; }
const proofOf = (pw, salt, it) => nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), it, 32, 'sha256').toString('base64');
const form = (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return { handle, invite: INVITE, salt, it: 600000, proof: proofOf(pw, salt, 600000) }; };

// ── 시험용 파일 서버(카탈로그 흉내) ──
const FILES = {};
const srv = http.createServer((req, res) => {
  const body = FILES[req.url.split('?')[0]];
  if (body === undefined) { res.writeHead(404); res.end('없음'); return; }
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }); res.end(body);
});
await new Promise(r => srv.listen(8799, '127.0.0.1', r));
const HOST = 'http://127.0.0.1:8799';
const dice = (v = '1.0.0', extra = {}) => JSON.stringify(Object.assign({
  lychee: 1, id: 'trpg-dice', name: 'TRPG 주사위 모음', version: v, author: '시험', description: '판정·능력치',
  bot: { macros: [{ name: '판정', roll: '1d100' }, { name: '능력치', roll: '3d6' }, { name: '보너스', roll: '1d20 + 5' }], lists: [{ name: '날씨', items: ['맑음', '흐림', '<img src=x onerror=alert(1)>'] }] },
}, extra));
const themes = JSON.stringify({ lychee: 1, id: 'lychee-themes', name: '리치 테마 모음', version: '1.0.0',
  themes: [{ id: 'sakura', name: '꽃잎', colors: { bg: '#F9EEF1', surface: '#ffffff', ink: '#3a2a30', muted: '#8a6f78', accent: '#c2577a', rule: '#eedbe1' } }] });
FILES['/cat/index.json'] = JSON.stringify({ lychee: 1, name: '시험 카탈로그', plugins: [
  { id: 'trpg-dice', name: 'TRPG 주사위 모음', version: '1.0.0', kind: 'data', path: 'plugins/trpg-dice' },
  { id: 'lychee-themes', name: '리치 테마 모음', version: '1.0.0', kind: 'data', path: 'plugins/lychee-themes/' },
  { id: 'poll', name: '투표', version: '1.0.0', kind: 'code', path: 'plugins/poll' },
  { id: 'Bad_ID', name: '나쁜', path: 'x' }, { id: 'evil', name: '위로', path: '../../etc' },
] });
FILES['/cat/plugins/trpg-dice/plugin.json'] = dice();
FILES['/cat/plugins/lychee-themes/plugin.json'] = themes;

// ── 준비 ──
const A = (await call('apiSignup', form('lothar', 'pw-a'))).token;
const B = (await call('apiSignup', form('elena', 'pw-b'))).token;
let list = await call('apiPlugins', A);
check('처음: 설치된 것 없음, 카탈로그 주소 없음', list.data.length === 0 && list.code.length === 0 && list.catalog === '', list);

// ── 검사 ──
const bad = async (text, re, label) => { const e = await fails('apiPluginInstall', A, { text }); check('검사: ' + label, re.test(e), e); };
await bad('{이건 json 아님', /JSON이 아닙니다/, '깨진 JSON');
await bad(JSON.stringify({ lychee: 2, id: 'abc', name: 'x', themes: [] }), /지원하지 않는 플러그인 형식/, '모르는 형식 판(lychee: 2)');
await bad(JSON.stringify({ lychee: 1, id: 'A B', name: 'x' }), /id는 영문 소문자/, '잘못된 id');
await bad(JSON.stringify({ lychee: 1, id: 'abc', name: 'x', bot: { macros: [{ name: '판정', roll: 'rm -rf' }] } }), /주사위 식이 맞지 않습니다/, '매크로 주사위 식');
await bad(JSON.stringify({ lychee: 1, id: 'abc', name: 'x', bot: { macros: [{ name: '2d6', roll: '1d6' }] } }), /겹치거나/, '명령과 겹치는 이름');
await bad(JSON.stringify({ lychee: 1, id: 'abc', name: 'x', bot: { lists: [{ name: '운세', items: ['a'] }, { name: '운세', items: ['b'] }] } }), /같은 이름/, '같은 이름 두 개');
await bad(JSON.stringify({ lychee: 1, id: 'abc', name: 'x', themes: [{ id: 't', name: '빨강', colors: { bg: 'red', surface: '#fff', ink: '#000000', muted: '#000000', accent: '#000000', rule: '#000000' } }] }), /#rrggbb/, '테마 색 형식');
await bad(JSON.stringify({ lychee: 1, id: 'abc', name: 'x' }), /사용할 수 있는 내용/, '내용 없음');
await bad(JSON.stringify({ lychee: 1, id: 'abc', name: 'x', kind: 'code' }), /코드 플러그인이라 설정 화면에서 설치할 수 없습니다/, '코드형은 설정 화면에서 설치 불가');
await bad(JSON.stringify({ lychee: 1, id: 'abc', name: 'x', bot: { lists: [{ name: 'big', items: ['x'.repeat(70000)] }] } }), /64KB/, '64KB 넘음');
check('검사: http 주소는 거절(시험용 127.0.0.1만 예외)', /https/.test(await fails('apiPluginInstall', A, { url: 'http://example.com/plugin.json' })));
check('검사: 없는 주소는 이유를 알려 줌', /받지 못했습니다/.test(await fails('apiPluginInstall', A, { url: HOST + '/nope.json' })));

// ── 설치: 파일 ──
list = await call('apiPluginInstall', A, { text: themes });
check('파일로 설치', list.installed === 'lychee-themes' && list.data.length === 1 && list.data[0].on && list.data[0].src === '' && list.data[0].themes[0] === '꽃잎', list);
let boot = await call('apiBootstrap', B, {});
check('상대 첫 화면에 테마 플러그인이 옴(색은 소문자로 정리)', boot.plugins.length === 1 && boot.plugins[0].themes[0].id === 'sakura' && boot.plugins[0].themes[0].colors.bg === '#f9eef1', boot.plugins);
check('같은 id는 다시 설치 안 됨', /이미 설치/.test(await fails('apiPluginInstall', B, { text: themes })));

// ── 설치: 주소 ──
list = await call('apiPluginInstall', B, { url: HOST + '/cat/plugins/trpg-dice/plugin.json' });
check('주소로 설치(상대 계정도 가능)', list.installed === 'trpg-dice' && list.data.find(p => p.id === 'trpg-dice').src.endsWith('/trpg-dice/plugin.json'), list);

// ── 봇: 매크로·목록 ──
const p1 = await call('apiCreatePost', A, '@bot [판정] [능력치] [보너스] [날씨] [2d6]', 0, 0, '');
const ls = (p1.bot && p1.bot.content || '').split('\n');
check('매크로 [판정] → 판정(1d100) → **n**', /^판정\(1d100\) → \*\*(\d+)\*\*$/.test(ls[0]) && Number(ls[0].match(/\*\*(\d+)/)[1]) <= 100, ls[0]);
const m2 = /^능력치\(3d6\) → ([1-6]) \+ ([1-6]) \+ ([1-6]) = \*\*(\d+)\*\*$/.exec(ls[1] || '');
check('매크로 [능력치] → 세 눈과 합', m2 && Number(m2[1]) + Number(m2[2]) + Number(m2[3]) === Number(m2[4]), ls[1]);
check('매크로 [보너스] 1d20+5(식의 빈칸은 정리)', /^보너스\(1d20\+5\) → \d+ \+ 5 = \*\*\d+\*\*$/.test(ls[2] || ''), ls[2]);
check('플러그인 문구 목록 [날씨]', /^날씨 → (맑음|흐림|<img src=x onerror=alert\(1\)>)$/.test(ls[3] || ''), ls[3]);
check('기본 주사위도 그대로', /^2d6 → /.test(ls[4] || ''), ls);
// 자동봇 설정의 목록이 먼저
await call('apiSaveBot', A, { handle: 'bot', name: '봇', lists: [{ name: '날씨', items: '눈' }] });
const p2 = await call('apiCreatePost', A, '@bot [날씨]', 0, 0, '');
check('같은 이름이면 자동봇 설정의 목록이 먼저', p2.bot && p2.bot.content === '날씨 → 눈', p2.bot);
await call('apiSaveBot', A, { handle: 'bot', name: '봇', lists: [] });

// ── 끄기 ──
list = await call('apiPluginSet', A, 'trpg-dice', false);
check('끄기', list.data.find(p => p.id === 'trpg-dice').on === false);
const p3 = await call('apiCreatePost', A, '@bot [판정] [2d6]', 0, 0, '');
check('끈 플러그인의 명령은 무시', p3.bot && p3.bot.content.split('\n').length === 1 && /^2d6/.test(p3.bot.content), p3.bot);
await call('apiPluginSet', A, 'lychee-themes', false);
boot = await call('apiBootstrap', A, {});
check('끈 테마 플러그인은 화면에 안 감', boot.plugins.length === 0, boot.plugins);
await call('apiPluginSet', A, 'lychee-themes', true);
await call('apiPluginSet', A, 'trpg-dice', true);

// ── 테마 고르기: 플러그인 프리셋 이름을 받아 줌, 지워도 색은 남음 ──
const cur = (await call('apiBootstrap', A, {})).theme || {};
const colors = { bg: '#f9eef1', surface: '#ffffff', ink: '#3a2a30', muted: '#8a6f78', accent: '#c2577a', rule: '#eedbe1' };
const saved = await call('apiSaveTheme', A, Object.assign({}, cur, { preset: 'pl:lychee-themes:sakura', colors }));
const st = saved.theme || saved;
check('플러그인 테마 프리셋으로 저장', st.preset === 'pl:lychee-themes:sakura' && st.colors && st.colors.accent === '#c2577a', st);
const evil = await call('apiSaveTheme', A, Object.assign({}, cur, { preset: 'pl:../x', colors }));
check('이상한 프리셋 이름은 기본으로', (evil.theme || evil).preset === 'auto');
await call('apiSaveTheme', A, Object.assign({}, cur, { preset: 'pl:lychee-themes:sakura', colors }));

// ── 다시 받기 ──
FILES['/cat/plugins/trpg-dice/plugin.json'] = dice('1.1.0', { bot: { macros: [{ name: '판정', roll: '1d1000' }] } });
list = await call('apiPluginRefresh', B, 'trpg-dice');
check('다시 받기: 새 판(1.1.0)', list.refreshed === 'trpg-dice' && list.version === '1.1.0' && list.data.find(p => p.id === 'trpg-dice').macros.join() === '판정', list);
const p4 = await call('apiCreatePost', A, '@bot [판정] [능력치]', 0, 0, '');
check('새 판이 바로 적용(1d1000, 없어진 매크로는 무시)', /^판정\(1d1000\)/.test(p4.bot.content) && p4.bot.content.split('\n').length === 1, p4.bot);
FILES['/cat/plugins/trpg-dice/plugin.json'] = dice('2.0.0', { id: 'other-id' });
check('다시 받은 파일의 id가 다르면 거절', /id\(other-id\)/.test(await fails('apiPluginRefresh', A, 'trpg-dice')));
check('파일로 올린 플러그인은 다시 받기 안내', /다시 받을 주소가 없습니다/.test(await fails('apiPluginRefresh', A, 'lychee-themes')));

// ── 지우기 ──
list = await call('apiPluginRemove', A, 'lychee-themes');
check('지우기', !list.data.some(p => p.id === 'lychee-themes'));
const th2 = await call('apiBootstrap', A, {});
check('플러그인을 지워도 골라 둔 테마 색은 그대로', th2.theme && th2.theme.preset === 'pl:lychee-themes:sakura' && th2.theme.colors.accent === '#c2577a', th2.theme);
check('없는 플러그인 지우기는 오류', /설치되지 않은/.test(await fails('apiPluginRemove', A, 'nope-nope')));

// ── 카탈로그 ──
check('카탈로그 주소도 https만', /https/.test(await fails('apiPluginSetCatalog', A, 'http://example.com/index.json')));
list = await call('apiPluginSetCatalog', A, HOST + '/cat/index.json');
check('카탈로그 주소 저장', list.catalog === HOST + '/cat/index.json');
const cat = await call('apiPluginCatalog', B);
const ids = cat.plugins.map(p => p.id);
check('카탈로그 목록(잘못된 id·위로 가는 경로는 뺌)', cat.name === '시험 카탈로그' && ids.join() === 'trpg-dice,lychee-themes,poll', ids);
const tdc = cat.plugins.find(p => p.id === 'trpg-dice'), ltc = cat.plugins.find(p => p.id === 'lychee-themes');
check('카탈로그: 설치 여부와 받을 주소', tdc.installed && !ltc.installed && ltc.url === HOST + '/cat/plugins/lychee-themes/plugin.json' && cat.plugins.find(p => p.id === 'poll').kind === 'code', cat.plugins);
list = await call('apiPluginInstall', B, { url: ltc.url });
check('카탈로그에서 설치', list.installed === 'lychee-themes');
const poll = await call('apiPoll', A, 0, 0, false, 0, true);
check('동기화로도 테마 플러그인 정보가 옴', Array.isArray(poll.plugins) && poll.plugins.some(p => p.id === 'lychee-themes'), poll.plugins);

srv.close();
const pass = results.filter(Boolean).length;
console.log(`\n${pass}/${results.length} 통과`);
process.exit(pass === results.length ? 0 : 1);
