// 게임팩 엔진·서버 단위 시험(사이트 없이): node gamepack.mjs
// 엔진(gamepack/engine.js)의 식·주사위·값 바꾸기·검사·진행과, 만든 표준 게임팩(gp-north-gate/server.js)의 봇·글 꾸미기·API를 봅니다
import fs from 'node:fs';
import * as E from '/home/claude/lychee-plugins/gamepack/engine.js';
import SERVER, { PACK } from '/home/claude/lychee-plugins/plugins/gp-north-gate/server.js';

const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); };
const throws = (f, re) => { try { f(); return false; } catch (e) { return re.test(e.message); } };
/** 정한 눈을 차례로 내는 주사위(눈은 1부터): seq([4, 3]) → rng(6)이 3, 2를 돌려줌 */
const seq = faces => { let i = 0; return () => (faces[i++ % faces.length] - 1); };
const std = JSON.parse(fs.readFileSync('/home/claude/lychee-plugins/plugins/gp-north-gate/pack.json', 'utf8'));
const tpl = JSON.parse(fs.readFileSync('/home/claude/lychee-plugins/gamepack/template/pack.json', 'utf8'));

// ── 식 ──
const ev = (s, v) => E.evalExpr(E.parseExpr(s), v || {}, null);
check('식: 우선순위·나눗셈 내림·음수', ev('2 + 3 * 4') === 14 && ev('(2 + 3) * 4') === 20 && ev('7 / 2') === 3 && ev('-7 / 2') === -4 && ev('-(2+1)') === -3);
check('식: 비교·그리고·또는·아님, = 은 ==', ev('hp >= 3 && torch == 1', { hp: 3, torch: 1 }) === 1 && ev('hp > 3 || !key', { hp: 1, key: 0 }) === 1 && ev('hp = 2', { hp: 2 }) === 1 && ev('{hp} != 2', { hp: 2 }) === 0);
check('식: 없는 값은 0', ev('ghost + 1') === 1);
check('식 오류는 한국어로', throws(() => E.parseExpr('hp >= '), /끝에서 끊겼/) && throws(() => E.parseExpr('hp @ 3'), /읽을 수 없습니다/) && throws(() => E.parseExpr('(hp'), /‘\)’가 있어야/) && throws(() => E.parseExpr('99d6'), /굴릴 수 없습니다/));
check('조건 자리에서 주사위를 굴리면 오류', throws(() => E.evalExpr(E.parseExpr('1d6 > 3'), {}, null), /굴릴 수 없는 자리/));
// ── 주사위 ──
const r1 = E.roll('1d100', {}, seq([37]));
const r2 = E.roll('2d6', {}, seq([4, 3]));
const r3 = E.roll('2d6 + trust', { trust: 2 }, seq([5, 4]));
const r4 = E.roll('(1d4 + 1) * 2', {}, seq([3]));
check('주사위 보여 주기: 37 / 4+3 = 7 / (5+4)+2 = 11 / (3+1)*2 = 8', r1.shown === '37' && r2.shown === '4+3 = 7' && r3.shown === '(5+4)+2 = 11' && r3.natural === 9 && r4.shown === '(3+1)*2 = 8', [r1.shown, r2.shown, r3.shown, r4.shown]);
// ── 값 바꾸기 ──
const pk = { vars: [{ id: 'hp', start: 5, min: 0, max: 6 }, { id: 'coin', start: 1 }] };
const vars = { hp: 5, coin: 1 };
const ch = E.applySet(pk, vars, { hp: '+3', coin: '-1d4' }, seq([3]));
check('값 바꾸기: +3은 최대 6에서 멈춤, -1d4', vars.hp === 6 && vars.coin === -2 && ch.length === 2);
E.applySet(pk, vars, { hp: '=hp - 10', coin: 7 }, null);
check('값 바꾸기: =식(최소 0에서 멈춤), 숫자', vars.hp === 0 && vars.coin === 7);

// ── 검사 ──
const lintStd = E.lint(std), lintTpl = E.lint(tpl);
check('표준 게임팩·새 게임팩 틀은 오류·경고 없음', !lintStd.errors.length && !lintStd.warnings.length && !lintTpl.errors.length, [lintStd, lintTpl.errors]);
check('표준 게임팩: 장면 20, 결말 5, 모두 닿음', lintStd.stats.scenes === 20 && lintStd.stats.endings === 5 && lintStd.stats.reachable === 20, lintStd.stats);
const bad = JSON.parse(JSON.stringify(tpl));
bad.tag = '시작';
bad.scenes.door.choices[0].go = 'nowhere';
bad.scenes.door.choices[1].if = 'luck > 1';
bad.scenes.door.choices[1].check.target = '1d6';
delete bad.scenes.door.choices[1].fail;
bad.scenes.room.choices.push({ label: '판정', check: { dice: '2d6', bands: [{ min: 7, go: 'room' }] } });
bad.scenes.room.choices.push({ label: '아무것도' });
bad.scenes.lost = { title: '외딴 곳', text: '{nobody}', choices: [{ label: '맴돈다', go: 'lost' }] };
bad.scenes.far = { title: '먼 곳', text: '아무도 오지 않는다', choices: [{ label: '머문다', go: 'far' }] };
bad.scenes.room.choices.push({ label: '외딴 곳으로', go: 'lost' });
bad.scenes.end_good.text = 'x'.repeat(2100);
const lb = E.lint(bad);
const has = re => lb.errors.some(x => re.test(x));
const warn = re => lb.warnings.some(x => re.test(x));
check('검사: 다른 명령과 겹치는 태그', has(/tag ‘시작’/));
check('검사: 없는 장면으로 가기', has(/장면 ‘nowhere’이\(가\) 없습니다/));
check('검사: vars에 없는 값', has(/값 ‘luck’이\(가\) vars에 없습니다/));
check('검사: 목표값에 주사위', has(/조건·목표값에는 주사위/));
check('검사: 판정 실패(fail)가 없음', has(/fail\(실패했을 때\)이 없습니다/));
check('검사: 구간 판정에 나머지 구간이 없음', has(/min이 없는 구간/));
check('검사: 갈 곳 없는 선택지', has(/choices\[2\]\.go: 갈 장면이 없습니다/));
check('검사: 글이 너무 긺', has(/2000자를 넘습니다/));
check('경고: 갈 수 없는 장면·결말에 닿지 않는 장면(맴돌기)·채울 수 없는 {이름}', warn(/‘far’에는 어디서도 갈 수 없습니다/) && warn(/‘lost’에서는 어떤 결말에도/) && warn(/\{nobody\}/), lb.warnings);
const noEnd = { gamepack: 1, id: 'gp-x', name: 'x', version: '1', author: 'a', description: 'd', tag: 'x', start: 'a', scenes: { a: { text: 't', choices: [{ label: 'l', go: 'a' }] } } };
check('검사: 결말이 없으면 오류', E.lint(noEnd).errors.some(x => /결말\(end가 있는 장면\)이 하나도/.test(x)));
check('명령 꼴: [성문 2]·[성문]·[ 성문 시작 ]', E.parseCommand(E.commandPattern('성문').exec('@bot [성문 2]')).n === 2 && E.parseCommand(E.commandPattern('성문').exec('[성문]')).kind === 'auto' && E.parseCommand(E.commandPattern('성문').exec('[ 성문 시작 ]')).kind === 'start' && !E.commandPattern('성문').test('[성문 12345]'));

// ── 진행(표준 게임팩) ──
let n = 0;
const env = (rng, extra) => Object.assign({ who: '로타르', uid: 1, au: 0, rootId: 10, postId: 100 + n++, now: 1000 + n, rng: rng || seq([50]) }, extra || {});
let r = E.play(std, null, { kind: 'start' }, env());
let s = r.session;
check('시작: 제목·첫 장면·채운 {who}·선택지 4개·상태 줄', r.changed && /\*\*북쪽 성문의 밤\*\* 시작 — 로타르/.test(r.text) && /\*\*닫힌 성문\*\*/.test(r.text) && /로타르의 손에 들린 횃불/.test(r.text) && /\[성문 4\] 성벽 아래 배수로를 살핀다/.test(r.text) && /〔체력 6\/6 · 남은 밤 12 · 횃불 1 · 은화 2 · 신뢰 0〕/.test(r.text) && s.offer.length === 4, r.text);
check('이미 하고 있으면 시작하지 않음', !E.play(std, s, { kind: 'start' }, env()).changed && /이미 ‘북쪽 성문의 밤’을\(를\) 하고 있습니다/.test(E.play(std, s, { kind: 'start' }, env()).text));
// 등반(1d100 ≤ 35+횃불×15 = 50, 대성공 5 이하, 대실패 96 이상)
r = E.play(std, JSON.parse(JSON.stringify(s)), { kind: 'choose', n: 2 }, env(seq([4])));
check('판정 대성공: 눈 4 ≤ 5 → 대성공 결과(글 덧붙임)·성벽 위', /등반 1d100 → 4 \(50 이하\) → \*\*대성공\*\*/.test(r.text) && /숨소리 하나 흘리지 않고/.test(r.text) && r.session.scene === 'wall_top', r.text);
r = E.play(std, JSON.parse(JSON.stringify(s)), { kind: 'choose', n: 2 }, env(seq([50])));
check('판정 성공: 50 ≤ 50', /→ \*\*성공\*\*/.test(r.text) && r.session.scene === 'wall_top');
r = E.play(std, JSON.parse(JSON.stringify(s)), { kind: 'choose', n: 2 }, env(seq([51])));
check('판정 실패: 머무름(체력 -1, 장면 제목만 다시)·한 턴 지남', /→ \*\*실패\*\*/.test(r.text) && r.session.scene === 'gate' && r.session.vars.hp === 5 && r.session.vars.night === 11 && /\*\*닫힌 성문\*\*\n\n\[성문 1\]/.test(r.text), r.text);
r = E.play(std, JSON.parse(JSON.stringify(s)), { kind: 'choose', n: 2 }, env(seq([97, 2])));
check('판정 대실패 → 추락(체력 -1d3, 이어져 성문으로)', /\*\*대실패\*\*/.test(r.text) && /\*\*추락\*\*/.test(r.text) && r.session.scene === 'gate' && r.session.vars.hp === 4, [r.session.vars, r.text]);
// 조건이 안 맞는 선택지는 숨고 번호가 당겨짐
r = E.play(std, JSON.parse(JSON.stringify(s)), { kind: 'choose', n: 3 }, env());
check('신호(횃불 -1) → 불빛의 대답 → 이어져 쪽창(신뢰 +1이 글에 반영)', r.session.vars.torch === 0 && r.session.vars.trust === 1 && /\*\*불빛의 대답\*\*/.test(r.text) && /경비병의 눈빛이 아까보다/.test(r.text) && r.session.scene === 'knock', r.text);
const back = E.play(std, r.session, { kind: 'choose', n: 3 }, env()).session;
const offs = E.offers(std, back);
check('횃불이 없으면 신호 선택지가 숨고 번호가 당겨짐(배수로가 3번)', offs.length === 3 && offs[2].choice.label === '성벽 아래 배수로를 살핀다' && /횃불은 이미 꺼졌다/.test(E.renderText(std, std.scenes.gate.text, back, {})));
// 구간 판정(2d6 + 신뢰)
const k0 = E.play(std, JSON.parse(JSON.stringify(s)), { kind: 'choose', n: 1 }, env()).session;
r = E.play(std, JSON.parse(JSON.stringify(k0)), { kind: 'choose', n: 1 }, env(seq([6, 4])));
check('구간 판정 10 이상: 완전한 성공 → 열린 문 → 안뜰(신뢰 +1)', /설득 2d6 \+ 신뢰 → \(6\+4\)\+0 = 10 → \*\*완전한 성공\*\*/.test(r.text) && r.session.scene === 'courtyard' && r.session.vars.trust === 1, r.text);
r = E.play(std, JSON.parse(JSON.stringify(k0)), { kind: 'choose', n: 1 }, env(seq([1, 2])));
check('구간 판정 나머지: 실패(신뢰 -1, 글 덧붙이고 성문으로)', /\*\*실패\*\*/.test(r.text) && /쪽창이 탁 닫혔다/.test(r.text) && r.session.scene === 'gate' && r.session.vars.trust === -1);
// over 판정(1d20 ≥ 12, 대성공 20, 대실패 1)·한 번만
const d0 = E.play(std, JSON.parse(JSON.stringify(s)), { kind: 'choose', n: 4 }, env()).session;
r = E.play(std, JSON.parse(JSON.stringify(d0)), { kind: 'choose', n: 1 }, env(seq([1])));
check('over 판정 대실패(눈 1): 체력 -2, 성문으로', /힘 1d20 → 1 \(12 이상\) → \*\*대실패\*\*/.test(r.text) && r.session.vars.hp === 4 && r.session.scene === 'gate');
check('한 번만 고르는 선택지(배수로)는 다시 보이지 않음', !E.offers(std, r.session).some(o => /배수로/.test(o.choice.label)));
r = E.play(std, JSON.parse(JSON.stringify(d0)), { kind: 'choose', n: 1 }, env(seq([12, 30])));
check('over 판정 성공(12 ≥ 12) → 배수로 안', /→ \*\*성공\*\*/.test(r.text) && r.session.scene === 'drain_in');
// 규칙: 체력 0 → 쓰러짐, 밤 0 → 시간 초과
const low = JSON.parse(JSON.stringify(s)); low.vars.hp = 1;
r = E.play(std, low, { kind: 'choose', n: 2 }, env(seq([51])));
check('규칙: 체력 0이면 바로 결말(쓰러짐)·끝 안내', r.session.ended && r.session.ended.title === '쓰러짐' && /— 쓰러짐 —/.test(r.text) && /다시 하려면 \[성문 다시\]/.test(r.text) && !r.session.offer.length, r.text);
check('끝난 뒤에 고르면 안내만', !E.play(std, r.session, { kind: 'choose', n: 1 }, env()).changed);
const late = JSON.parse(JSON.stringify(s)); late.vars.night = 1;
r = E.play(std, late, { kind: 'choose', n: 1 }, env());
check('매 턴 값(남은 밤 -1) + 규칙 → 시간 초과', r.session.ended && r.session.ended.title === '시간 초과');
// 그 밖의 명령
r = E.play(std, JSON.parse(JSON.stringify(s)), { kind: 'choose', n: 9 }, env());
check('없는 번호: 바꾸지 않고 안내', !r.changed && /9번은 지금 고를 수 없습니다/.test(r.text));
r = E.play(std, s, { kind: 'status' }, env());
check('상태: 바꾸지 않고 지금 장면·선택지·값', !r.changed && /\*\*북쪽 성문의 밤\*\* · 닫힌 성문/.test(r.text) && /\[성문 1\]/.test(r.text));
const mid = E.play(std, JSON.parse(JSON.stringify(s)), { kind: 'choose', n: 1 }, env(null, { uid: 2, who: '엘레나' })).session;
r = E.play(std, mid, { kind: 'restart' }, env());
check('다시: 처음 값으로, 함께 한 멤버는 그대로', r.changed && r.session.scene === 'gate' && r.session.turn === 0 && r.session.vars.night === 12 && JSON.stringify(r.session.players) === '[1,2]', [r.changed, r.session.scene, r.session.turn, r.session.vars, r.session.players]);
check('그만: 상태를 지움', E.play(std, mid, { kind: 'stop' }, env()).session === null);
check('시작 전 명령: 시작 안내', /\[성문 시작\]으로 시작합니다/.test(E.play(std, null, { kind: 'choose', n: 1 }, env()).text));
const gone = JSON.parse(JSON.stringify(s)); gone.scene = 'removed';
check('게임팩이 바뀌어 장면이 없어지면 처음부터 안내', /지금 장면을 찾을 수 없습니다/.test(E.play(std, gone, { kind: 'choose', n: 1 }, env()).text));
// 아무렇게나 300판: 늘 결말에 닿고 막히지 않음
{
  const rng = E.seededRng(5);
  let ok = 0, stuck = 0;
  for (let t = 0; t < 300; t++) {
    let ss = E.play(std, null, { kind: 'start' }, env(rng)).session;
    for (let k = 0; k < 200 && !ss.ended; k++) {
      const list = E.offers(std, ss);
      if (!list.length) { stuck++; break; }
      ss = E.play(std, ss, { kind: 'choose', n: list[rng(list.length)].n }, env(rng)).session;
    }
    if (ss.ended) ok++;
  }
  check('아무렇게나 300판: 모두 결말, 막힘 없음', ok === 300 && !stuck, [ok, stuck]);
}

// ── 서버(봇·글 꾸미기·API) ──
const kv = new Map();
const touched = [];
let touches = 0;
const posts = new Map([[10, { id: 10, userId: 1, content: '@bot [성문 시작] 눈보라 치는 밤\n둘째 줄', cw: '' }], [20, { id: 20, userId: 1, content: '남의 DM', cw: '' }]]);
const ctx = {
  me: { id: 1 }, now: () => 5000,
  persona: async (uid) => ({ displayName: uid === 1 ? '로타르' : '엘레나' }), // 실제처럼 비동기
  isMember: uid => uid > 0,
  post: async id => (id === 20 ? null : posts.get(id) || null),
  touch: () => { touches++; }, touchPost: async id => { touched.push(id); },
  setExt: (p, x) => { p.ext = Object.assign(p.ext || {}, { [PACK.id]: x }); },
  kv: {
    get: async k => (kv.has(k) ? JSON.parse(JSON.stringify(kv.get(k))) : null),
    getMany: async ks => { const o = {}; ks.forEach(k => { if (kv.has(k)) o[k] = JSON.parse(JSON.stringify(kv.get(k))); }); return o; },
    put: async (k, v) => { kv.set(k, JSON.parse(JSON.stringify(v))); }, del: async k => { kv.delete(k); },
    list: async pre => [...kv.keys()].filter(k => k.startsWith(pre)).sort(),
  },
};
const cmd = SERVER.botCommands[0];
check('서버: 이 게임팩 명령이 없는 글은 읽지 않음', (await SERVER.botPrepare(ctx, { userId: 1, au: 0, text: '@bot [1d6]', rootId: 10 })) === null);
let st = await SERVER.botPrepare(ctx, { userId: 1, au: 0, text: '@bot [성문 시작]' });
check('서버: 예전 리치(타래 정보 없음)면 업데이트 안내', /리치를 최신 판으로 업데이트해야 합니다/.test(cmd.run(cmd.pattern.exec('[성문 시작]'), { randInt: seq([1]), state: st })));
st = await SERVER.botPrepare(ctx, { userId: 1, au: 3, text: '@bot [성문 시작] 로타르가 성문 앞에 선다', postId: 10, rootId: 10, replyToId: 0 });
let line = cmd.run(cmd.pattern.exec('[성문 시작]'), { randInt: seq([1]), state: st });
await SERVER.botCommit(ctx, st);
check('서버: 시작 → 저장소 s:10에 저장, 화면 다시 그림', /\*\*북쪽 성문의 밤\*\* 시작 — 로타르/.test(line) && kv.get('s:10').scene === 'gate' && kv.get('s:10').au === 3 && kv.get('s:10').last.post === 10 && touches === 1);
const bot1 = { id: 11, userId: -1, replyToId: 10, rootId: 10 }, other = { id: 12, userId: -1, replyToId: 99, rootId: 10 }, human = { id: 13, userId: 2, replyToId: 10, rootId: 10 };
await SERVER.decoratePosts(ctx, [bot1, other, human]);
const x = bot1.ext && bot1.ext[PACK.id];
check('글 꾸미기: 지금 장면 글(봇이 이 명령에 단 답글)에만 선택지', x && x.cur && x.scene === '닫힌 성문' && x.choices.length === 4 && x.choices[1].check === '등반' && !other.ext && !human.ext, [x, other.ext]);
check('글 꾸미기: 그 봇 글 번호를 기억(다음 장면 때 단추를 거두려고)', kv.get('s:10').bot === 11);
st = await SERVER.botPrepare(ctx, { userId: 2, au: 3, text: '엘레나가 쪽창을 두드린다 @bot [성문 1]', postId: 14, rootId: 10, replyToId: 11 });
line = cmd.run(cmd.pattern.exec(' [성문 1]'), { randInt: seq([1]), state: st });
await SERVER.botCommit(ctx, st);
check('서버: 고르기 → 다음 장면, 앞 장면 글은 다시 받게 함(단추 거둠)', /\*\*엘레나\*\* · 성문의 쪽창을 두드린다/.test(line) && kv.get('s:10').scene === 'knock' && kv.get('s:10').last.post === 14 && touched.includes(11) && JSON.stringify(kv.get('s:10').players) === '[1,2]');
delete bot1.ext;
await SERVER.decoratePosts(ctx, [bot1]);
check('글 꾸미기: 앞 장면 글에는 이제 선택지 없음', !bot1.ext);
kv.set('s:20', Object.assign({}, kv.get('s:10'), { root: 20 }));
const list = await SERVER.api.sessions(ctx);
check('API sessions: 볼 수 있는 타래만(요약: 첫 줄·장면·선택 수·함께 한 멤버·값)', list.length === 1 && list[0].root === 10 && list[0].excerpt === '눈보라 치는 밤' && list[0].scene === '쪽창' && list[0].turn === 1 && list[0].players.join() === '로타르,엘레나' && list[0].stats.length === 5, list);
const inf = SERVER.api.info(ctx);
check('API info: 이름·태그·장면·결말 수·보이는 값', inf.name === '북쪽 성문의 밤' && inf.tag === '성문' && inf.scenes === 20 && inf.endings === 5 && inf.vars.length === 5 && inf.engine === E.ENGINE_VERSION);
const mp = SERVER.api.map(ctx);
check('API map: 장면 지도(시작·결말·가는 길)와 검사 결과', mp.start === 'gate' && mp.scenes.length === 20 && !mp.errors.length && mp.scenes.find(z => z.id === 'gate').to.some(t => /대성공/.test(t.how)));
await SERVER.api.stop(ctx, 10);
check('API stop: 지우고 지금 장면 글도 다시 받게 함', !kv.has('s:10') && touched.filter(t => t === 11).length >= 1);
check('API stop: 타래 번호 검사', await SERVER.api.stop(ctx, 'x').then(() => false, e => /타래 번호가 올바르지 않습니다/.test(e.message)));

const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
