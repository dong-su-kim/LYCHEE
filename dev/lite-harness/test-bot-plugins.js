// 리치 lite: 자동봇(리치와 같은 규칙) + 설정형 플러그인(검사·설치·끄기·지우기·다시 받기·카탈로그·테마)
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
const BOT = -1;

// ── 준비 ──
check('봇 아이디(bot)로는 가입할 수 없음', /자동봇 아이디/.test(err(() => ctx.apiSignup({ handle: 'BOT', password: 'pass1234', invite: INV }))));
const A = ctx.apiSignup({ handle: 'lothar', password: 'pass-lothar', invite: INV }).token;
const B = ctx.apiSignup({ handle: 'elena', password: 'pass-elena', invite: INV }).token;
let boot = ctx.apiBootstrap(A, {});
check('첫 화면에 기본 봇과 기능 표시', boot.bot.id === BOT && boot.bot.handle === 'bot' && boot.cfg.bot === true && boot.cfg.plugins === true && boot.cfg.edition === 'lite' && Array.isArray(boot.plugins), { bot: boot.bot, cfg: boot.cfg });
check('봇은 계정 목록에 들지 않음', boot.users.length === 2 && !boot.users.some(u => u.id === BOT));

// ── 주사위·선택 ──
const p1 = ctx.apiCreatePost(A, '@bot [2d6] [선택](사과, 배, 귤) [1d100+5] [0d6]', 0, 0, '');
const ls = (p1.bot && p1.bot.content || '').split('\n');
const m1 = /^2d6 → ([1-6]) \+ ([1-6]) = \*\*(\d+)\*\*$/.exec(ls[0] || '');
check('[2d6]: 두 눈과 합', m1 && Number(m1[1]) + Number(m1[2]) === Number(m1[3]), ls[0]);
check('[선택]: 셋 중 하나', /^선택\(사과, 배, 귤\) → \*\*(사과|배|귤)\*\*$/.test(ls[1] || ''), ls[1]);
check('[1d100+5]', /^1d100\+5 → \d+ \+ 5 = \*\*\d+\*\*$/.test(ls[2] || ''), ls[2]);
check('잘못된 주사위는 이유', /1~100개/.test(ls[3] || ''), ls[3]);
check('봇 답글은 내 글 바로 다음 번호, 같은 타래', p1.bot.id === p1.id + 1 && p1.bot.replyToId === p1.id && p1.bot.rootId === p1.rootId && p1.bot.userId === BOT);
const th = ctx.apiThread(B, p1.id);
check('상대가 타래를 열면 봇 답글도 보임(시트에 저장됨)', th.posts.some(p => p.id === p1.bot.id && p.userId === BOT && p.content === p1.bot.content));
check('태그 없으면 조용', !ctx.apiCreatePost(A, '[2d6] 혼잣말', 0, 0, '').bot);
check('@bottle·x@bot.com은 봇 호출 아님', !ctx.apiCreatePost(A, 'x@bot.com @bottle [2d6]', 0, 0, '').bot);
// 고르게
const tally = [0, 0, 0, 0, 0, 0, 0];
for (let k = 0; k < 60; k++) ctx.apiCreatePost(A, '@bot ' + '[1d6]'.repeat(10), 0, 0, '').bot.content.split('\n').forEach(l => { tally[Number(l.match(/\*\*(\d)\*\*/)[1])]++; });
const chi = tally.slice(1).reduce((s, n) => s + (n - 100) ** 2 / 100, 0);
check('1d6 600번 고르게(카이제곱 < 20.5)', tally.slice(1).every(n => n > 0) && chi < 20.5, { tally: tally.slice(1), chi });

// ── 고치기·지우기·이어 쓰기 ──
const q = ctx.apiCreatePost(A, '그냥 글', 0, 0, '');
ctx.apiEditPost(A, q.id, '@bot [2d6] 고쳐서 부르기', '');
check('고쳐도 다시 굴리지 않음', ctx.apiThread(A, q.id).posts.length === 1);
check('봇 답글은 고칠 수 없음', /내 글만/.test(err(() => ctx.apiEditPost(A, p1.bot.id, '**12**', ''))));
const r1 = ctx.apiCreatePost(B, '결과 보고 이어 씀', p1.bot.id, 0, '');
check('봇 답글에 이어 쓰면 부른 사람에게 답글(알림 대상)', r1.mentions.includes(1) && !r1.mentions.includes(BOT), r1.mentions);
const e1 = ctx.apiEditPost(B, r1.id, '결과 보고 이어 씀(고침)', '');
check('고쳐도 부른 사람 멘션 유지', e1.mentions.includes(1), e1.mentions);
check('상대는 내가 부른 봇 답글을 못 지움', /내 글만/.test(err(() => ctx.apiDeletePost(B, p1.bot.id))));
check('부른 사람은 지울 수 있음', ctx.apiDeletePost(A, p1.bot.id).deleted === true);
const pc = ctx.apiCreatePost(A, '@bot [선택](진실, 거짓)', 0, 0, '스포일러');
check('CW 글의 봇 답글도 같은 경고', pc.bot.cw === '스포일러' && ctx.apiThread(B, pc.id).posts.find(p => p.id === pc.bot.id).cw === '스포일러');

// ── 봇 설정 ──
check('사람 아이디로 못 바꿈', /사람 계정/.test(err(() => ctx.apiSaveBot(A, { handle: 'Elena', name: '봇', lists: [] }))));
check('목록 이름 2d6 거절', /겹쳐/.test(err(() => ctx.apiSaveBot(A, { handle: 'bot', name: '봇', lists: [{ name: '2d6', items: 'a' }] }))));
const saved = ctx.apiSaveBot(B, { handle: 'dice', name: '숲의 목소리', lists: [{ name: '운세', items: '대길\n\n 길 \n흉' }] });
check('봇 설정 저장(시트에 암호문으로)', saved.handle === 'dice' && saved.lists[0].items.join('|') === '대길|길|흉' && !/대길/.test(JSON.stringify(M.sheet ? '' : '')));
const raw = ctx.readExtras_().bot;
check('설정은 암호문으로 저장', typeof raw === 'string' && raw.length > 20 && !/대길|숲의/.test(raw));
check('옛 아이디(@bot)로는 안 불림', !ctx.apiCreatePost(A, '@bot [2d6]', 0, 0, '').bot);
const p4 = ctx.apiCreatePost(A, '@dice [운세]', 0, 0, '');
check('새 아이디·문구 목록', /^운세 → (대길|길|흉)$/.test(p4.bot.content), p4.bot);
check('바꾼 봇 아이디로도 가입 불가', /자동봇 아이디|2개까지/.test(err(() => ctx.apiSignup({ handle: 'DICE', password: 'pass1234', invite: INV }))));
boot = ctx.apiBootstrap(A, {});
check('바뀐 이름이 화면으로', boot.bot.handle === 'dice' && boot.bot.displayName === '숲의 목소리');
ctx.apiSaveBot(A, { handle: 'dice', name: '숲의 목소리', auto: true, lists: saved.lists });
check('태그 없이도 대답', /^1d6 → \*\*[1-6]\*\*$/.test((ctx.apiCreatePost(A, '그냥 [1d6]', 0, 0, '').bot || {}).content || ''));
ctx.apiSaveBot(A, { handle: 'bot', name: '봇', auto: false, lists: [] });

// ── 설정형 플러그인 ──
const dice = (v, extra) => JSON.stringify(Object.assign({ lychee: 1, id: 'trpg-dice', name: 'TRPG 주사위 모음', version: v || '1.0.0',
  bot: { macros: [{ name: '판정', roll: '1d100' }, { name: '능력치', roll: '3d6' }], lists: [{ name: '날씨', items: ['맑음', '흐림'] }] } }, extra || {}));
const themes = JSON.stringify({ lychee: 1, id: 'lychee-themes', name: '리치 테마 모음', version: '1.0.0',
  themes: [{ id: 'petal', name: '꽃잎', colors: { bg: '#F9EEF1', surface: '#ffffff', ink: '#3a2a30', muted: '#8a6f78', accent: '#c2577a', rule: '#eedbe1' } }] });
check('처음엔 비어 있음(lite 표시, 코드형 없음)', (() => { const l = ctx.apiPlugins(A); return l.data.length === 0 && l.code.length === 0 && l.lite === true; })());
check('검사: 깨진 JSON', /JSON이 아닙니다/.test(err(() => ctx.apiPluginInstall(A, { text: '{x' }))));
check('검사: 주사위 식', /주사위 식이 맞지 않습니다/.test(err(() => ctx.apiPluginInstall(A, { text: JSON.stringify({ lychee: 1, id: 'abc', name: 'x', bot: { macros: [{ name: '판정', roll: 'abc' }] } }) }))));
check('검사: 테마 색', /#rrggbb/.test(err(() => ctx.apiPluginInstall(A, { text: JSON.stringify({ lychee: 1, id: 'abc', name: 'x', themes: [{ id: 't', name: 't', colors: { bg: 'red' } }] }) }))));
check('코드 플러그인은 리치(GitHub판) 전용 안내', /리치\(GitHub판\)에서만/.test(err(() => ctx.apiPluginInstall(A, { text: JSON.stringify({ lychee: 1, id: 'poll', name: '투표', kind: 'code' }) }))));
check('http 주소 거절', /https/.test(err(() => ctx.apiPluginInstall(A, { url: 'http://example.com/p.json' }))));
let l = ctx.apiPluginInstall(A, { text: themes });
check('파일로 설치', l.installed === 'lychee-themes' && l.data[0].themes[0] === '꽃잎');
M.fetchBodies = { 'https://plugins.example/cat/plugins/trpg-dice/plugin.json': dice(), 'https://plugins.example/cat/index.json': JSON.stringify({ lychee: 1, name: '시험 카탈로그', plugins: [
  { id: 'trpg-dice', name: 'TRPG 주사위 모음', kind: 'data', path: 'plugins/trpg-dice' }, { id: 'poll', name: '투표', kind: 'code', path: 'plugins/poll' }, { id: 'x', path: '../etc' }] }) };
l = ctx.apiPluginInstall(B, { url: 'https://plugins.example/cat/plugins/trpg-dice/plugin.json' });
check('주소로 설치(상대 계정)', l.installed === 'trpg-dice' && l.data.find(p => p.id === 'trpg-dice').src);
check('같은 id 다시 설치 불가', /이미 설치/.test(err(() => ctx.apiPluginInstall(A, { text: themes }))));
const pm = ctx.apiCreatePost(A, '@bot [판정] [능력치] [날씨] [2d6]', 0, 0, '');
const pl = pm.bot.content.split('\n');
check('매크로 [판정]', /^판정\(1d100\) → \*\*\d+\*\*$/.test(pl[0]), pl[0]);
check('매크로 [능력치]', /^능력치\(3d6\) → [1-6] \+ [1-6] \+ [1-6] = \*\*\d+\*\*$/.test(pl[1]), pl[1]);
check('플러그인 문구 [날씨]', /^날씨 → (맑음|흐림)$/.test(pl[2]), pl[2]);
boot = ctx.apiBootstrap(B, {});
const thp = boot.plugins.find(p => p.id === 'lychee-themes'), dcp = boot.plugins.find(p => p.id === 'trpg-dice');
check('테마 플러그인 정보가 화면으로(색은 소문자)', boot.plugins.length === 2 && thp.themes[0].colors.bg === '#f9eef1', boot.plugins);
check('봇 명령 이름도 화면으로(자동봇 설명용, 문구 내용은 안 감)', dcp && dcp.cmds.join() === '판정,능력치,날씨' && !JSON.stringify(dcp).includes('맑음'), dcp);
ctx.apiPluginSet(A, 'trpg-dice', false);
check('끄면 명령 무시', ctx.apiCreatePost(A, '@bot [판정] [2d6]', 0, 0, '').bot.content.split('\n').length === 1);
ctx.apiPluginSet(A, 'trpg-dice', true);
const ts = ctx.apiSaveTheme(A, Object.assign({}, boot.theme, { preset: 'pl:lychee-themes:petal', colors: { bg: '#f9eef1', surface: '#ffffff', ink: '#3a2a30', muted: '#8a6f78', accent: '#c2577a', rule: '#eedbe1' } }));
check('플러그인 테마 프리셋으로 저장', (ts.theme || ts).preset === 'pl:lychee-themes:petal');
M.fetchBodies['https://plugins.example/cat/plugins/trpg-dice/plugin.json'] = dice('1.1.0');
check('다시 받기', ctx.apiPluginRefresh(B, 'trpg-dice').version === '1.1.0');
check('파일로 올린 건 다시 받기 안내', /다시 받을 주소가 없습니다/.test(err(() => ctx.apiPluginRefresh(A, 'lychee-themes'))));
ctx.apiPluginRemove(A, 'lychee-themes');
boot = ctx.apiBootstrap(A, {});
check('지워도 고른 테마 색은 그대로', !boot.plugins.some(p => p.id === 'lychee-themes') && boot.theme.preset === 'pl:lychee-themes:petal' && boot.theme.colors.accent === '#c2577a');
ctx.apiPluginSetCatalog(A, 'https://plugins.example/cat/index.json');
const cat = ctx.apiPluginCatalog(B);
check('카탈로그: 목록·설치 여부·주소(위로 가는 경로 뺌)', cat.name === '시험 카탈로그' && cat.plugins.length === 2 && cat.plugins[0].installed && cat.plugins[1].kind === 'code' && cat.plugins[0].url === 'https://plugins.example/cat/plugins/trpg-dice/plugin.json', cat);
// 카탈로그 여러 개
M.fetchBodies['https://plugins.example/two/index.json'] = JSON.stringify({ lychee: 1, name: '두 번째 모음', plugins: [{ id: 'my-dice', name: '내 주사위', version: '1.0.0', kind: 'data', path: 'plugins/my-dice' }] });
M.fetchCodes = { 'https://dead.example/': 404 };
l = ctx.apiPluginSetCatalogs(A, ['https://plugins.example/cat/index.json', 'https://github.com/someone/my-plugins', 'https://plugins.example/two/', 'https://plugins.example/cat/index.json', 'https://dead.example/index.json']);
check('카탈로그 여러 개: GitHub 주소·폴더 주소 바꿈, 같은 주소는 한 번', JSON.stringify(l.catalogs) === JSON.stringify(['https://plugins.example/cat/index.json', 'https://raw.githubusercontent.com/someone/my-plugins/HEAD/index.json', 'https://plugins.example/two/index.json', 'https://dead.example/index.json']) && l.catalogCustom === true, l.catalogs);
check('카탈로그 여러 개: http 거절·10개까지', /https/.test(err(() => ctx.apiPluginSetCatalogs(A, ['http://x.example/index.json']))) && /10개까지/.test(err(() => ctx.apiPluginSetCatalogs(A, Array.from({ length: 11 }, (_, i) => `https://x${i}.example/index.json`)))));
const cats = ctx.apiPluginCatalog(B);
check('카탈로그 여러 개: 모음별 목록, 받지 못한 것은 그것만 오류', cats.catalogs.length === 4 && cats.catalogs[0].name === '시험 카탈로그' && cats.catalogs[2].name === '두 번째 모음' && cats.catalogs[2].plugins[0].url === 'https://plugins.example/two/plugins/my-dice/plugin.json' && !!cats.catalogs[3].error && !cats.catalogs[0].error && cats.plugins.some(x => x.id === 'my-dice'), cats.catalogs.map(x => [x.name, x.error]));
l = ctx.apiPluginSetCatalogs(A, null);
check('카탈로그 여러 개: 기본값으로 되돌리기', l.catalogCustom === false);
M.fetchCodes = {};
ctx.apiPluginSetCatalog(A, 'https://plugins.example/cat/index.json');
// 시트 한 칸 한도
const big = JSON.stringify({ lychee: 1, id: 'big-pack', name: '큰 묶음', bot: { lists: Array.from({ length: 30 }, (_, i) => ({ name: '목록' + i, items: Array.from({ length: 10 }, () => 'x'.repeat(200)) })) } });
check('리치 lite는 시트 한 칸을 넘으면 이유를 알려 줌', /시트 한 칸/.test(err(() => ctx.apiPluginInstall(A, { text: big }))));
const polled = ctx.apiPoll(A, 0, 0, null, 0, true);
check('동기화에도 봇·플러그인 정보', polled.bot && Array.isArray(polled.plugins));

const pass = results.filter(Boolean).length;
console.log(`${pass}/${results.length} 통과`);
process.exit(pass === results.length ? 0 : 1);
