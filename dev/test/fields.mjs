// 프로필 항목(자기소개 아래 라벨·내용, 3개까지)
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node fields.mjs [주소]
// OLDDB=1 ./reset.sh 로 띄우면 fields 칸이 없던 옛 표에서 저절로 칸이 붙는지도 확인합니다
import nodeCrypto from 'crypto';
import { execFileSync } from 'child_process';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const WORKER_DIR = '/home/claude/rp-cf/worker';
const INVITE = 'lychee-test-invite-2026';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); };
async function raw(fn, ...args) { const r = await fetch(BASE + '/api', { method: 'POST', body: JSON.stringify({ fn, args }) }); return r.json(); }
async function call(fn, ...args) { const j = await raw(fn, ...args); if (!j.ok) throw new Error(fn + ': ' + j.error); return j.value; }
async function fails(fn, ...args) { const j = await raw(fn, ...args); return j.ok ? '' : j.error; }
const proofOf = (pw, salt, it) => nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), it, 32, 'sha256').toString('base64');
const form = (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return { handle, invite: INVITE, salt, it: 600000, proof: proofOf(pw, salt, 600000) }; };
const d1 = sql => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--json', '--command', sql], { cwd: WORKER_DIR, stdio: ['ignore', 'pipe', 'ignore'] }).toString())[0].results;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const A = (await call('apiSignup', form('lothar', 'pw-a'))).token;
const B = (await call('apiSignup', form('elena', 'pw-b'))).token;
let boot = await call('apiBootstrap', A, {});
const meA = boot.me.id;
check('처음에는 프로필 항목이 비어 있음', same(boot.me.fields, []), boot.me.fields);
const base = { displayName: '로타르', bio: '제국 북부의 기사.', avatarUrl: '', headerUrl: '', color: boot.me.color };
const rev0 = (await call('apiBootstrap', B, {})).rev;

// ── 저장 ──
const saved = await call('apiUpdateProfile', A, Object.assign({}, base, { fields: [
  { name: ' 소속 ', value: '제국 북부 기사단' }, { name: '', value: '' }, { name: '테마곡', value: 'https://example.com/song' },
] }));
const want = [{ name: '소속', value: '제국 북부 기사단' }, { name: '테마곡', value: 'https://example.com/song' }];
check('저장: 빈 줄은 빼고 앞뒤 공백은 다듬음', same(saved.fields, want), saved.fields);
boot = await call('apiBootstrap', B, {});
check('상대의 첫 화면에도 프로필 항목이 옴', same(boot.users.find(u => u.id === meA).fields, want), boot.users.find(u => u.id === meA));
const poll = await call('apiPoll', B, 0, rev0, false, 0, true);
check('새로 받기에도 바뀐 프로필 항목이 옴', poll.users && same(poll.users.find(u => u.id === meA).fields, want), poll.users);
const row = d1('SELECT fields FROM users WHERE id = ' + meA)[0];
check('DB에는 암호문으로 저장', row && /^enc1:/.test(row.fields) && !/기사단/.test(row.fields), row);

// ── 그대로 두기·비우기 ──
const keep = await call('apiUpdateProfile', A, Object.assign({}, base, { bio: '소개만 바꿈' }));
check('프로필 항목을 보내지 않으면(마스토돈 가져오기) 그대로', same(keep.fields, want) && keep.bio === '소개만 바꿈', keep);
const cleared = await call('apiUpdateProfile', A, Object.assign({}, base, { fields: [{ name: '', value: '' }, { name: '', value: '' }, { name: '', value: '' }] }));
check('모두 비우면 프로필 항목 없음', same(cleared.fields, []), cleared.fields);
check('비우면 DB 칸도 빈 값', d1('SELECT fields FROM users WHERE id = ' + meA)[0].fields === '');

// ── 막는 경우 ──
const four = [1, 2, 3, 4].map(n => ({ name: '라벨' + n, value: '내용' + n }));
check('4개는 거절', /3개까지/.test(await fails('apiUpdateProfile', A, Object.assign({}, base, { fields: four }))));
check('라벨만 있으면 거절', /라벨과 내용을 모두/.test(await fails('apiUpdateProfile', A, Object.assign({}, base, { fields: [{ name: '나이', value: '' }] }))));
check('내용만 있으면 거절', /라벨과 내용을 모두/.test(await fails('apiUpdateProfile', A, Object.assign({}, base, { fields: [{ name: '', value: '32' }] }))));
check('라벨 21자는 거절', /라벨은\(는\) 20자까지/.test(await fails('apiUpdateProfile', A, Object.assign({}, base, { fields: [{ name: 'ㄱ'.repeat(21), value: 'x' }] }))));
check('내용 101자는 거절', /내용은\(는\) 100자까지/.test(await fails('apiUpdateProfile', A, Object.assign({}, base, { fields: [{ name: 'x', value: 'ㄱ'.repeat(101) }] }))));
check('목록이 아니면 거절', /형식이 올바르지 않습니다/.test(await fails('apiUpdateProfile', A, Object.assign({}, base, { fields: 'x' }))));
check('거절되면 아무것도 바뀌지 않음', same((await call('apiBootstrap', A, {})).me.fields, []));
const edge = await call('apiUpdateProfile', A, Object.assign({}, base, { fields: [{ name: 'ㄱ'.repeat(20), value: 'ㄴ'.repeat(100) }, { name: '줄\n바꿈', value: '탭\t문자' }] }));
check('20자·100자는 저장, 줄바꿈·탭은 띄어쓰기로', edge.fields.length === 2 && edge.fields[0].name.length === 20 && edge.fields[0].value.length === 100 && edge.fields[1].name === '줄 바꿈' && edge.fields[1].value === '탭 문자', edge.fields);
check('다른 사람 프로필 항목은 그대로', same((await call('apiBootstrap', B, {})).me.fields, []));

const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
