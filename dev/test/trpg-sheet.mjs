// TRPG 시트 플러그인(리치)과 자동봇의 플러그인 준비·저장 훅(botPrepare·botCommit)
// - 계산: 변수·주사위·비교, 크툴루의 부름 7판(대성공~대실패, 보너스·페널티), 값 보기, :HP-3
// - 서버: 시트 저장·검사·멤버 모두 보기, 자동봇 답글, 구분 시트가 없으면 기본 구분 시트, 바뀐 값 저장, 플러그인을 끄면 멈춤
// 예제 플러그인을 plugins/에 넣어 묶고 빈 DB로 띄운 뒤 돌리고, 끝나면 다시 비웁니다: node trpg-sheet.mjs
import fs from 'fs';
import path from 'path';
import { webcrypto as wc } from 'crypto';
import { execSync, spawnSync } from 'child_process';
import { bracket, change, calc, coc7, cleanSheet, BOT_RE } from '/home/claude/lychee-plugins/plugins/trpg-sheet/server.js';

const BASE = 'http://127.0.0.1:8787';
const WORKER = '/home/claude/rp-cf/worker';
const PDIR = path.join(WORKER, 'plugins');
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
async function call(fn, ...args) {
  const r = await fetch(BASE + '/api', { method: 'POST', body: JSON.stringify({ fn, args }) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error);
  return j.value;
}
async function fails(fn, ...args) { try { await call(fn, ...args); return ''; } catch (e) { return e.message; } }
const pcall = (tok, fn, ...args) => call('apiPluginCall', tok, 'trpg-sheet', fn, args);
const pfail = (tok, fn, ...args) => fails('apiPluginCall', tok, 'trpg-sheet', fn, args);
const b64 = u => Buffer.from(u).toString('base64');
async function signup(handle, pw) {
  const salt = b64(wc.getRandomValues(new Uint8Array(16)));
  const key = await wc.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const proof = b64(new Uint8Array(await wc.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(salt, 'base64'), iterations: 600000 }, key, 256)));
  return (await call('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof })).token;
}
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };

// ── 1. 계산(서버 없이) ──
let seq = [];
const rand = n => (seq.length ? seq.shift() : 0) % n;
const sheet = () => ({ sheet: { items: [{ k: '근력', v: 60 }, { k: 'HP', v: 12, max: 15 }, { k: 'SAN', v: 50, max: 99 }, { k: '피해보너스', v: 2 }] }, changed: false });
let st = sheet();
seq = [41]; check('[1d100<={근력}] 성공', bracket('1d100<={근력}', st, rand) === '1d100<=근력(60) → 42 → **성공**');
seq = [79]; check('[1d100<={근력}] 실패', bracket('1d100<={근력}', st, rand) === '1d100<=근력(60) → 80 → **실패**');
seq = [3, 2]; check('[2d6+{피해보너스}] 계산', bracket('2d6+{피해보너스}', st, rand) === '2d6+피해보너스(2) → (4 + 3) + 2 = **9**');
check('[({근력}+10)/3] 괄호·나눗셈 내림', bracket('({근력}+10)/3', st, rand) === '(근력(60)+10)/3 → (60 + 10) ÷ 3 = **23**');
seq = [12]; check('[1d20+{피해보너스}>=15] 비교', bracket('1d20+{피해보너스}>=15', st, rand) === '1d20+피해보너스(2)>=15 → 13 + 2 = 15 → **성공**');
check('중괄호 없이 비교에 이름을 써도 됨', (seq = [0], bracket('1d100<=근력', st, rand)) === '1d100<=근력(60) → 1 → **성공**');
check('[{HP}]·[{HP} {SAN}] 값 보기', bracket('{HP}', st, rand) === 'HP 12/15' && bracket('{HP} {SAN}', st, rand) === 'HP 12/15 · SAN 50/99');
check('없는 항목은 알려 줌', bracket('1d100<={민첩}', st, rand) === '1d100<={민첩} → 시트에 ‘민첩’ 항목이 없습니다');
check('시트가 없으면 알려 줌(변수를 쓸 때만)', /TRPG 시트가 있어야/.test(bracket('1d100<={근력}', null, rand)) && (seq = [3, 1], bracket('2d6+1d4', null, rand)) === '2d6+1d4 → (4 + 2) + 1 = **7**');
check('그냥 글([회상]·[근력]·[3])은 건드리지 않음', bracket('회상', st, rand) === '' && bracket('근력', st, rand) === '' && bracket('3', st, rand) === '' && bracket('독백', null, rand) === '');
check('주사위 제한', /1~100개/.test(bracket('101d6+{근력}', st, rand)) && /2~10,000/.test(bracket('1d1+{근력}', st, rand)) && /0으로 나눌 수/.test(bracket('{근력}/0', st, rand)));
// 크툴루의 부름 7판: 일의 자리 u, 십의 자리 t → t*10+u(00+0 = 100)
const cc = (tensUnits, target, bonus) => { seq = tensUnits.slice(); return coc7(target, bonus || 0, rand); };
check('CC: 01은 대성공', cc([1, 0], 60).res === '대성공');
check('CC: 1/5 이하 극단적, 1/2 이하 어려운, 이하 보통, 넘으면 실패', cc([2, 1], 60).res === '극단적 성공' && cc([0, 3], 60).res === '어려운 성공' && cc([5, 5], 60).res === '보통 성공' && cc([1, 6], 60).res === '실패');
check('CC: 대실패(기능치 50 미만은 96~100, 50 이상은 100만)', cc([6, 9], 40).res === '대실패' && cc([6, 9], 60).res === '실패' && cc([0, 0], 60).res === '대실패' && cc([0, 0], 60).v === 100);
check('CC: 보너스는 작은 십의 자리, 페널티는 큰 십의 자리', cc([5, 1, 4], 60, 1).v === 15 && cc([5, 1, 4], 60, -1).v === 45);
seq = [2, 1]; check('[CC<={근력}] 줄', bracket('CC<={근력}', st, rand) === 'CC<=근력(60) → 12 → **극단적 성공**');
seq = [5, 1, 4]; check('[CC(1)<={근력}] 보너스 주사위 줄', bracket('CC(1)<={근력}', st, rand) === 'CC(+1)<=근력(60) → 15 [15, 45] → **어려운 성공**');
check('CC 보너스는 3개까지', /3개까지/.test(bracket('CC(4)<=50', st, rand)));
// :HP-3
st = sheet();
check(':HP-3 → 값과 최대', change('HP', '-', '3', st, rand) === 'HP 12/15 → **9/15** (-3)' && st.changed && st.sheet.items[1].v === 9);
seq = [3]; check(':SAN-1d6 → 주사위로 깎기', change('SAN', '-', '1d6', st, rand) === 'SAN 50/99 → **46/99** (-1d6: 4)');
check(':근력=70, :근력+5', change('근력', '=', '70', st, rand) === '근력 60 → **70**' && change('근력', '+', '5', st, rand) === '근력 70 → **75** (+5)');
check(':없는이름 → 알려 줌, 시트가 없으면 조용히', /‘행운’ 항목이 없습니다/.test(change('행운', '=', '3', st, rand)) && change('HP', '-', '1', null, rand) === '');
check('명령 찾기: [ ]와 띄어쓰기 뒤 :이름±값만(:)·시간:3 은 아님)', JSON.stringify(Array.from('@bot 공격! [1d100<={근력}] 맞으면 :HP-3 :) 시간:3 (:MP+1)'.matchAll(BOT_RE), m => m[0])) === JSON.stringify(['[1d100<={근력}]', ':HP-3', ':MP+1']));
// 시트 검사
const sheetErr = d => { try { cleanSheet(d); return ''; } catch (e) { return e.message; } };
check('시트 검사: 이름·겹침·값·개수·팔레트', /쓸 수 없습니다/.test(sheetErr({ items: [{ k: '근 력', v: 1 }] })) && /두 번/.test(sheetErr({ items: [{ k: 'HP', v: 1 }, { k: 'hp', v: 2 }] })) &&
  /정수/.test(sheetErr({ items: [{ k: 'HP', v: 1.5 }] })) && /CC로 시작/.test(sheetErr({ items: [{ k: '2d6', v: 1 }] })) && /100개까지/.test(sheetErr({ items: Array.from({ length: 101 }, (_, i) => ({ k: 'a' + i, v: 1 })) })) &&
  /200자까지/.test(sheetErr({ items: [], palette: 'x'.repeat(201) })));
check('calc는 비교 없이 값만', calc('{근력}*5', new Map([['근력', { k: '근력', v: 60 }]]), rand).left.v === 300);

// ── 2. 서버 ──
cleanPlugins();
fs.cpSync('/home/claude/lychee-plugins/plugins/trpg-sheet', path.join(PDIR, 'trpg-sheet'), { recursive: true });
const bld = spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
if (bld.status !== 0) { console.log(bld.stdout, bld.stderr); process.exit(1); }
execSync('./reset.sh', { cwd: '/home/claude/rp-cf/test', stdio: 'ignore' });
try {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  const AU = (await call('apiSaveAu', tA, { name: '크툴루 AU' })).id;
  check('플러그인이 켜져 있음', (await call('apiPlugins', tA)).code.some(p => p.id === 'trpg-sheet' && p.on));
  check('시트 저장 검사', /쓸 수 없습니다/.test(await pfail(tA, 'save', AU, { items: [{ k: 'a b', v: 1 }] })) && /없는 구분/.test(await pfail(tA, 'save', 999, { items: [] })));
  const s1 = await pcall(tA, 'save', 0, { items: [{ k: '근력', v: 60 }, { k: 'HP', v: 12, max: 15 }], palette: '[1d100<={근력}] 근력 판정\n:HP-1' });
  check('기본 구분 시트 저장', s1.items.length === 2 && s1.palette === '[1d100<={근력}] 근력 판정\n:HP-1' && s1.at > 0);
  const l1 = await pcall(tB, 'list', 0);
  check('상대도 내 시트를 봄(시트가 없는 멤버는 null)', l1.sheets.find(s => s.uid === 1).sheet.items[0].k === '근력' && l1.sheets.find(s => s.uid === 2).sheet === null);
  check('구분 시트가 없으면 팔레트는 기본 구분 시트', (await pcall(tA, 'mine', AU)).from === 0 && (await pcall(tA, 'mine', AU)).sheet.items.length === 2);

  // 자동봇
  const p1 = await call('apiCreatePost', tA, '@bot 문을 밀어 본다 [1d100<={근력}] [{HP}]', 0, AU, '');
  const lines1 = p1.bot ? p1.bot.content.split('\n') : [];
  check('자동봇: 변수 판정과 값 보기(구분 시트가 없어 기본 구분 시트로)', /^1d100<=근력\(60\) → \d+ → \*\*(성공|실패)\*\*$/.test(lines1[0] || '') && lines1[1] === 'HP 12/15', lines1);
  const p2 = await call('apiCreatePost', tA, '@bot 넘어졌다 :HP-3 [{HP}]', p1.id, 0, '');
  check('자동봇: :HP-3 이후 값 보기는 바뀐 값', p2.bot && p2.bot.content === 'HP 12/15 → **9/15** (-3)\nHP 9/15', p2.bot && p2.bot.content);
  check('바뀐 값이 시트에 저장됨', (await pcall(tB, 'list', 0)).sheets.find(s => s.uid === 1).sheet.items[1].v === 9);
  const p3 = await call('apiCreatePost', tA, '줄 앞에서도\n:HP+1', 0, 0, '');
  check('봇을 부르지 않으면 바꾸지 않음', !p3.bot && (await pcall(tA, 'mine', 0)).sheet.items[1].v === 9);
  await pcall(tA, 'save', AU, { items: [{ k: '근력', v: 30 }], palette: '' });
  const p4 = await call('apiCreatePost', tA, '@bot [CC<={근력}]', 0, AU, '');
  check('구분 시트가 있으면 그 시트(CoC 7판)', p4.bot && /^CC<=근력\(30\) → \d+ → \*\*(대성공|극단적 성공|어려운 성공|보통 성공|실패|대실패)\*\*$/.test(p4.bot.content), p4.bot && p4.bot.content);
  const p5 = await call('apiCreatePost', tB, '@bot [1d100<={근력}]', 0, AU, '');
  check('시트가 없는 멤버는 안내', p5.bot && /TRPG 시트가 있어야/.test(p5.bot.content));
  const p6 = await call('apiCreatePost', tB, '@bot [2d6] [회상] [1d100<=50]', 0, 0, '');
  check('기본 주사위는 그대로, 그냥 글은 건드리지 않음, 변수 없는 비교도 굴림', p6.bot && p6.bot.content.split('\n').length === 2 && /^2d6 → /.test(p6.bot.content) && /^1d100<=50 → \d+ → \*\*(성공|실패)\*\*$/.test(p6.bot.content.split('\n')[1]), p6.bot && p6.bot.content);
  check('지우기', (await pcall(tA, 'remove', AU)) === true && (await pcall(tA, 'mine', AU)).from === 0);
  // 플러그인 끄기
  await call('apiPluginSet', tA, 'trpg-sheet', false);
  const p7 = await call('apiCreatePost', tA, '@bot [1d100<={근력}] :HP-1', 0, 0, '');
  await call('apiPluginSet', tA, 'trpg-sheet', true);
  check('플러그인을 끄면 변수 판정도 값 바꾸기도 하지 않음', !p7.bot && (await pcall(tA, 'mine', 0)).sheet.items[1].v === 9);
  // 잠금
  const adm = (await call('apiAdminLogin', 'lychee-test-admin-key-2026')).token;
  await call('apiAdminLock', adm, true);
  check('사이트를 잠그면 시트 저장 막힘', /잠가 두었습니다/.test(await pfail(tA, 'save', 0, { items: [] })));
  await call('apiAdminLock', adm, false);
} catch (e) {
  console.log('시험 도중 오류: ' + (e && e.stack || e));
  results.push(false);
} finally {
  cleanPlugins();
  spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
}
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
