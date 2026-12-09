// 자동봇: [ndn] 주사위, [선택](a, b), [문구 목록], 아이디 바꾸기, 공정성(서버에서 뽑기·고쳐도 다시 안 굴림)
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node bot.mjs [주소]
import nodeCrypto from 'crypto';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const INVITE = 'lychee-test-invite-2026';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); };
async function raw(fn, ...args) { const r = await fetch(BASE + '/api', { method: 'POST', body: JSON.stringify({ fn, args }) }); return r.json(); }
async function call(fn, ...args) { const j = await raw(fn, ...args); if (!j.ok) throw new Error(j.error); return j.value; }
async function fails(fn, ...args) { const j = await raw(fn, ...args); return j.ok ? '' : j.error; }
const proofOf = (pw, salt, it) => nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), it, 32, 'sha256').toString('base64');
const form = (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return { handle, invite: INVITE, salt, it: 600000, proof: proofOf(pw, salt, 600000) }; };
const BOT = -1;

// ── 준비 ──
const A = (await call('apiSignup', form('lothar', 'pw-a'))).token;
check('봇 아이디(bot)로는 가입할 수 없음', /자동봇 아이디/.test(await fails('apiSignup', form('Bot', 'pw-x'))));
let boot = await call('apiBootstrap', A, {});
check('첫 화면에 기본 봇(@bot, 봇)이 옴', boot.bot && boot.bot.id === BOT && boot.bot.handle === 'bot' && boot.bot.displayName === '봇' && boot.bot.bot === true, boot.bot);
check('봇은 계정 목록에 들지 않음(계정 수 제한과 무관)', boot.users.length === 1 && !boot.users.some(u => u.id === BOT));
const B = (await call('apiSignup', form('elena', 'pw-b'))).token;
check('봇이 있어도 사람 계정 두 개를 만들 수 있음', !!B);
const sinceRev = (await call('apiBootstrap', B, {})).rev;

// ── 주사위·선택 ──
const p1 = await call('apiCreatePost', A, '@bot [2d6] 굴려 보자. 그리고 [선택](사과, 배, 귤)', 0, 0, '');
const b1 = p1.bot;
check('봇을 부르면 바로 답글이 옴', b1 && b1.userId === BOT && b1.replyToId === p1.id && b1.rootId === p1.rootId, p1);
const [l1, l2] = (b1 && b1.content || '').split('\n');
const m1 = /^2d6 → ([1-6]) \+ ([1-6]) = \*\*(\d+)\*\*$/.exec(l1 || '');
check('[2d6]: 두 눈과 합(굵게)', m1 && Number(m1[1]) + Number(m1[2]) === Number(m1[3]), l1);
check('[선택](사과, 배, 귤): 셋 중 하나', /^선택\(사과, 배, 귤\) → \*\*(사과|배|귤)\*\*$/.test(l2 || ''), l2);
const poll = await call('apiPoll', B, 0, sinceRev, false, 0, true);
check('상대도 내 글과 봇 답글을 함께 받음', poll.posts.some(p => p.id === p1.id) && poll.posts.some(p => p.id === b1.id && p.content === b1.content), poll.posts.map(p => p.id));
check('상대가 받은 봇 정보', poll.bot && poll.bot.handle === 'bot');

const p2 = await call('apiCreatePost', A, '@bot [d20] [1d100+5] [3d6-2] [2D10]', 0, 0, '');
const ls2 = p2.bot.content.split('\n');
check('[d20] = 1d20 한 개', /^1d20 → \*\*([1-9]|1\d|20)\*\*$/.test(ls2[0]), ls2[0]);
const m2 = /^1d100\+5 → (\d+) \+ 5 = \*\*(\d+)\*\*$/.exec(ls2[1]);
check('[1d100+5]: 더하기', m2 && Number(m2[1]) + 5 === Number(m2[2]) && Number(m2[1]) >= 1 && Number(m2[1]) <= 100, ls2[1]);
const m3 = /^3d6-2 → \(([1-6]) \+ ([1-6]) \+ ([1-6])\) - 2 = \*\*(-?\d+)\*\*$/.exec(ls2[2]);
check('[3d6-2]: 빼기', m3 && Number(m3[1]) + Number(m3[2]) + Number(m3[3]) - 2 === Number(m3[4]), ls2[2]);
check('[2D10] 대문자 D도 됨', /^2d10 → \d+ \+ \d+ = \*\*\d+\*\*$/.test(ls2[3]), ls2[3]);

const p3 = await call('apiCreatePost', A, '@bot [0d6] [2d1] [101d6] [30d6]', 0, 0, '');
const ls3 = p3.bot.content.split('\n');
check('잘못된 주사위는 이유를 알려 줌', /1~100개/.test(ls3[0]) && /2~10,000/.test(ls3[1]) && /1~100개/.test(ls3[2]), ls3);
check('많이 굴리면(20개 넘음) 합계만', /^30d6 → 합계 \*\*(\d+)\*\*$/.test(ls3[3]) && Number(ls3[3].match(/\d+(?=\*\*$)/)[0]) >= 30 && Number(ls3[3].match(/\d+(?=\*\*$)/)[0]) <= 180, ls3[3]);

// 고르게 나오는지(1d6 600번: 눈마다 60번 안팎)
const tally = [0, 0, 0, 0, 0, 0, 0];
for (let k = 0; k < 60; k++) {
  const p = await call('apiCreatePost', A, '@bot ' + '[1d6]'.repeat(10), 0, 0, '');
  p.bot.content.split('\n').forEach(l => { tally[Number(l.match(/\*\*(\d)\*\*/)[1])]++; });
}
const chi = tally.slice(1).reduce((s, n) => s + (n - 100) ** 2 / 100, 0);
check('1d6 600번: 모든 눈이 나오고 고르게 퍼짐(카이제곱 < 20.5, 99.9%)', tally.slice(1).every(n => n > 0) && chi < 20.5, { tally: tally.slice(1), chi: chi.toFixed(2) });
check('한 글에서 명령은 10개까지', (await call('apiCreatePost', A, '@bot ' + '[1d6]'.repeat(15), 0, 0, '')).bot.content.split('\n').length === 10);

// ── 부르지 않으면 조용 ──
const q1 = await call('apiCreatePost', A, '[2d6] 태그 없이', 0, 0, '');
check('봇을 태그하지 않으면 답하지 않음', !q1.bot);
const q2 = await call('apiCreatePost', A, '이메일 x@bot.com [2d6], 그리고 @bottle [2d6]', 0, 0, '');
check('@bot.com·@bottle 같은 것은 봇 호출이 아님', !q2.bot, q2.bot);
const q3 = await call('apiCreatePost', A, '@bot 안녕! 명령은 없어', 0, 0, '');
check('명령이 없으면 답하지 않음', !q3.bot);

// ── 고쳐도 다시 굴리지 않음 ──
await call('apiEditPost', A, q1.id, '@bot [2d6] 고쳐서 부르기', '');
const t1 = await call('apiThread', A, q1.id);
check('글을 고쳐서 봇을 불러도 새로 굴리지 않음', t1.posts.length === 1, t1.posts.map(p => p.userId));
check('봇 답글은 아무도 고칠 수 없음', /내 글만/.test(await fails('apiEditPost', A, b1.id, '**12**', '')));

// ── 이어 쓰기·지우기 ──
const r1 = await call('apiCreatePost', B, '결과를 보고 이어서 씀', b1.id, 0, '');
check('봇 답글에 이어 쓰면 봇을 부른 사람에게 답글로(알림 대상)', r1.mentions.includes(1) && !r1.mentions.includes(BOT), r1.mentions);
check('상대(엘레나)는 내가 부른 봇 답글을 못 지움', /내 글만/.test(await fails('apiDeletePost', B, b1.id)));
const pD = await call('apiCreatePost', A, '@bot [1d6] 지울 것', 0, 0, '');
const del = await call('apiDeletePost', A, pD.bot.id);
check('봇을 부른 사람은 그 봇 답글을 지울 수 있음', del.deleted === true);

// ── CW ──
const pc = await call('apiCreatePost', A, '@bot [선택](진실, 거짓)', 0, 0, '스포일러');
check('내용 경고(CW) 글에 단 봇 답글도 같은 경고로 접힘', pc.bot && pc.bot.cw === '스포일러');

// ── 설정: 문구 목록·아이디·이름 ──
const cur = await call('apiGetBot', A);
check('설정 읽기: 기본값', cur.handle === 'bot' && cur.displayName === '봇' && cur.auto === false && Array.isArray(cur.lists) && cur.lists.length === 0, cur);
check('목록 이름이 주사위 명령과 겹치면 거절', /겹쳐/.test(await fails('apiSaveBot', A, { handle: 'bot', name: '봇', lists: [{ name: '2d6', items: ['a'] }] })));
check('목록 이름 "선택"은 거절', /겹쳐/.test(await fails('apiSaveBot', A, { handle: 'bot', name: '봇', lists: [{ name: '선택', items: ['a'] }] })));
check('같은 이름 목록 두 개는 거절', /같은 이름/.test(await fails('apiSaveBot', A, { handle: 'bot', name: '봇', lists: [{ name: '운세', items: ['a'] }, { name: '운세', items: ['b'] }] })));
check('사람 아이디로 바꿀 수 없음', /사람 계정/.test(await fails('apiSaveBot', A, { handle: 'Elena', name: '봇', lists: [] })));
check('아이디 형식 검사', /영문, 숫자/.test(await fails('apiSaveBot', A, { handle: '주사위', name: '봇', lists: [] })));
const saved = await call('apiSaveBot', B, { handle: 'dice', name: '주사위 요정', color: '#2b9468', lists: [{ name: '운세', items: '대길\n\n 길 \n흉' }, { name: 'Weather', items: ['맑음', '비'] }, { name: '', items: '' }] });
check('설정 저장(상대 계정도 바꿀 수 있음)', saved.handle === 'dice' && saved.displayName === '주사위 요정' && saved.lists.length === 2 && saved.lists[0].items.join('|') === '대길|길|흉', saved);
const old = await call('apiCreatePost', A, '@bot [2d6]', 0, 0, '');
check('아이디를 바꾸면 옛 아이디(@bot)로는 안 불림', !old.bot);
const p4 = await call('apiCreatePost', A, '@dice 오늘 [운세] 그리고 [weather] [없는목록]', 0, 0, '');
const ls4 = p4.bot.content.split('\n');
check('[운세]: 목록에서 한 줄', /^운세 → (대길|길|흉)$/.test(ls4[0]), ls4);
check('목록 이름은 대소문자 구분 없음, 없는 목록은 건너뜀', /^Weather → (맑음|비)$/.test(ls4[1]) && ls4.length === 2, ls4);
boot = await call('apiBootstrap', A, {});
check('바뀐 아이디·이름·색이 화면으로 감', boot.bot.handle === 'dice' && boot.bot.displayName === '주사위 요정' && boot.bot.color === '#2b9468', boot.bot);
check('바꾼 봇 아이디로도 가입할 수 없음(계정이 다 차지 않았다면)', /자동봇 아이디|2개까지/.test(await fails('apiSignup', form('DICE', 'pw'))));

// 태그 없이도 대답
await call('apiSaveBot', A, { handle: 'dice', name: '주사위 요정', color: '#2b9468', auto: true, lists: saved.lists });
const p5 = await call('apiCreatePost', A, '태그 없이 [1d6]', 0, 0, '');
check('"태그 없이도 대답"을 켜면 명령만 써도 답함', p5.bot && /^1d6 → \*\*[1-6]\*\*$/.test(p5.bot.content), p5.bot);
const p6 = await call('apiCreatePost', A, '그냥 대화, 대괄호 [메모] 만', 0, 0, '');
check('태그 없이 켜져 있어도 명령이 아니면 조용', !p6.bot);

const pass = results.filter(Boolean).length;
console.log(`\n${pass}/${results.length} 통과`);
process.exit(pass === results.length ? 0 : 1);
