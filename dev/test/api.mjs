// 새 서버(로컬 wrangler dev: 실제 Workers 런타임 + D1 + Durable Object)에 대고 1단계 기능을 시험합니다.
// 사용: node api.mjs [서버 주소]   (DB는 비어 있어야 합니다)
import { webcrypto as wc } from 'crypto';
import { execFileSync } from 'child_process';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const WORKER_DIR = '/home/claude/rp-cf/worker';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 300) : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const b64 = u => Buffer.from(u).toString('base64');
const unb64 = s => new Uint8Array(Buffer.from(s, 'base64'));

async function call(fn, ...args) {
  const r = await fetch(BASE + '/api', { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8', Origin: 'http://localhost:8080' }, body: JSON.stringify({ fn, args }) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error);
  return j.value;
}
async function fails(fn, ...args) { try { await call(fn, ...args); return ''; } catch (e) { return e.message; } }

// 브라우저가 하는 계산(PBKDF2-SHA256)
async function pbkdf2(pw, saltB64, it) {
  const key = await wc.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return b64(new Uint8Array(await wc.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(saltB64), iterations: it }, key, 256)));
}
async function newPw(pw, it) { const salt = b64(wc.getRandomValues(new Uint8Array(16))); return { salt, it, proof: await pbkdf2(pw, salt, it) }; }
async function login(handle, pw) {
  const s = await call('apiLoginSalt', { handle });
  const form = { handle, proof: await pbkdf2(pw, s.salt, s.it) };
  if (s.upgrade) form.next = await newPw(pw, s.nextIt || s.it);
  return call('apiLogin', form);
}
function d1(sql) {
  return JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--json', '--command', sql], { cwd: WORKER_DIR, stdio: ['ignore', 'pipe', 'ignore'] }).toString())[0].results;
}

function socket(token) {
  const ws = new WebSocket(BASE.replace(/^http/, 'ws') + '/ws', { headers: { Origin: 'http://localhost:8080' } });
  const msgs = [];
  const ready = new Promise((res, rej) => {
    ws.onopen = () => ws.send(JSON.stringify({ t: 'auth', token, vis: true }));
    ws.onmessage = e => { const m = JSON.parse(e.data); msgs.push(m); if (m.t === 'ok') res(); };
    ws.onclose = e => { msgs.push({ t: 'closed', code: e.code }); rej(new Error('closed ' + e.code)); };
  });
  return { ws, msgs, ready };
}

const pub = await call('apiPublic');
check('공개 설정: 서버 종류·반복 횟수', pub.cfg.backend === 'cf' && pub.cfg.pwIt === 600000 && pub.cfg.needInvite === true && pub.theme.preset === 'auto', pub.cfg);

// ── 가입 ──
const IT = pub.cfg.pwIt;
check('가입 코드 틀리면 거절', /가입 코드/.test(await fails('apiSignup', Object.assign({ handle: 'lothar', invite: 'nope' }, await newPw('pw-lothar', IT)))));
check('반복 횟수가 적으면 거절', /처리에 실패/.test(await fails('apiSignup', Object.assign({ handle: 'lothar', invite: 'lychee-test-invite-2026' }, await newPw('pw-lothar', 1000)))));
const A = await call('apiSignup', Object.assign({ handle: 'lothar', invite: 'lychee-test-invite-2026' }, await newPw('pw-lothar', IT)));
check('가입(로타르)', A.token && A.token.length === 64 && A.isNew);
check('같은 아이디 거절', /이미 사용 중/.test(await fails('apiSignup', Object.assign({ handle: 'Lothar', invite: 'lychee-test-invite-2026' }, await newPw('x', IT)))));
const B = await call('apiSignup', Object.assign({ handle: 'elena', invite: 'lychee-test-invite-2026' }, await newPw('pw-elena', IT)));
check('가입(엘레나)', !!B.token);
check('계정 수 제한(2)', /2개까지/.test(await fails('apiSignup', Object.assign({ handle: 'third', invite: 'lychee-test-invite-2026' }, await newPw('x', IT)))));
const users = d1('SELECT id, handle, display_name, pw FROM users ORDER BY id');
check('DB: 비밀번호는 브라우저 증명값의 해시만, 이름은 암호문', users.length === 2 && users.every(u => /^pbkdf2c\$600000\$/.test(u.pw) && /^enc1:/.test(u.display_name)), users);

// ── 로그인 ──
const L1 = await login('lothar', 'pw-lothar');
check('로그인', L1.token && L1.token !== A.token);
check('틀린 비밀번호', /맞지 않습니다/.test(await fails('apiLogin', { handle: 'lothar', proof: await pbkdf2('wrong', (await call('apiLoginSalt', { handle: 'lothar' })).salt, IT) })));
const s1 = await call('apiLoginSalt', { handle: 'ghost' });
const s2 = await call('apiLoginSalt', { handle: 'ghost' });
check('없는 아이디도 늘 같은 가짜 재료(있는지 알 수 없음)', s1.salt === s2.salt && s1.it === IT && !('v' in s1));

// ── 첫 화면 ──
const boot = await call('apiBootstrap', A.token, { siteUrl: '', origin: 'https://rp-test.pages.dev/' });
check('첫 화면: 나·사람들·빈 타임라인', boot.me.handle === 'lothar' && boot.me.displayName === 'lothar' && boot.users.length === 2 && boot.posts.length === 0 && boot.rev >= 2, boot);
check('첫 화면: 사이트 주소 기억', boot.cfg.siteUrl === 'https://rp-test.pages.dev/', boot.cfg);
check('로그인 안 하면 AUTH', /^AUTH\|/.test(await fails('apiBootstrap', 'x'.repeat(64))));

// ── 실시간 연결 ──
const wa = socket(A.token), wb = socket(B.token);
await Promise.all([wa.ready, wb.ready]);
check('실시간 연결 + 로그인 확인', wa.msgs[0].t === 'ok' && wb.msgs[0].t === 'ok');
const bad = socket('y'.repeat(64));
await bad.ready.catch(() => {});
await sleep(200);
check('틀린 토큰은 연결 끊김(4001)', bad.msgs.some(m => m.t === 'closed' && m.code === 4001), bad.msgs);

// ── 글 쓰기 → 상대에게 바로 ──
const rev0 = boot.rev;
const t0 = Date.now();
const p1 = await call('apiCreatePost', A.token, '성문 앞에 섰다. @elena', 0, 0, '');
check('글 쓰기', p1.id === 1 && p1.rootId === 1 && p1.mentions.join() === '2' && p1.content.startsWith('성문'), p1);
for (let i = 0; i < 40 && !wb.msgs.some(m => m.t === 'rev'); i++) await sleep(25);
const got = wb.msgs.find(m => m.t === 'rev');
check('상대 브라우저에 바로 신호(rev)', got && got.rev > rev0, { ms: Date.now() - t0, msgs: wb.msgs });
const poll1 = await call('apiPoll', B.token, 0, rev0, null, boot.themeV, true);
check('바뀐 것 받기: 새 글', poll1.posts.length === 1 && poll1.posts[0].id === 1 && poll1.updated.length === 0 && poll1.lastId === 1 && poll1.rev === got.rev, poll1);
const same = await call('apiPoll', B.token, 1, poll1.rev, null, boot.themeV, true);
check('바뀐 게 없으면 빈 응답', same.rev === poll1.rev && !same.posts && !same.theme, same);

// ── 답글·멘션·알림 ──
const r1 = await call('apiCreatePost', B.token, '그 앞에 엘레나가 서 있었다.', 1, 0, '조금 어두움');
check('답글', r1.replyToId === 1 && r1.rootId === 1 && r1.mentions.join() === '1' && r1.cw === '조금 어두움', r1);
const r2 = await call('apiCreatePost', A.token, '로타르가 칼을 거뒀다.', r1.id, 0, '');
const notesA = await call('apiNotifications', A.token, 0);
check('알림 목록(로타르)', notesA.posts.map(p => p.id).join() === String(r1.id), notesA);
const notesB = await call('apiNotifications', B.token, 0);
check('알림 목록(엘레나: 멘션+답글)', notesB.posts.map(p => p.id).join() === [r2.id, 1].join(), notesB);
const th = await call('apiThread', B.token, r2.id);
check('타래', th.rootId === 1 && th.focusId === r2.id && th.posts.map(p => p.id).join() === [1, r1.id, r2.id].join() && th.posts[1].cw === '조금 어두움', th);
check('없는 글에 답글은 거절', /없거나 삭제/.test(await fails('apiCreatePost', A.token, 'x', 999, 0, '')));
check('글자 수 제한', /5000자까지/.test(await fails('apiCreatePost', A.token, 'x'.repeat(5001), 0, 0, '')));
check('5000자는 됨', (await call('apiCreatePost', A.token, '가'.repeat(5000), 0, 0, '')).content.length === 5000);

// ── 고치기 ──
const ed = await call('apiEditPost', A.token, 1, '성문 앞에 섰다. (고침)', '');
check('고치기', ed.content.endsWith('(고침)') && ed.editedAt > 0 && ed.mentions.length === 0, ed);
check('남의 글은 못 고침', /내 글만/.test(await fails('apiEditPost', B.token, 1, 'x', '')));
const notesB2 = await call('apiNotifications', B.token, 0);
check('멘션을 지우면 알림 목록에서도 빠짐', notesB2.posts.map(p => p.id).join() === String(r2.id), notesB2);
const poll2 = await call('apiPoll', B.token, poll1.lastId, poll1.rev, null, boot.themeV, true);
check('바뀐 것 받기: 새 글 3 + 고친 글 1', poll2.posts.map(p => p.id).join() === [r1.id, r2.id, 4].join() && poll2.updated.map(p => p.id).join() === '1' && poll2.updated[0].content.endsWith('(고침)'), { posts: (poll2.posts || []).map(p => p.id), upd: (poll2.updated || []).map(p => p.id) });

// ── 지우기(답글 달린 글은 자리만) ──
const del = await call('apiDeletePost', B.token, r1.id);
check('지우기', del.deleted && del.content === '');
check('남의 글은 못 지움', /내 글만/.test(await fails('apiDeletePost', B.token, 1)));
const th2 = await call('apiThread', A.token, 1);
check('타래에 지운 글 자리만 남음(답글이 있어서)', th2.posts.length === 3 && th2.posts[1].deleted && th2.posts[1].content === '' && th2.posts[1].cw === '', th2.posts.map(p => [p.id, p.deleted]));
const row = d1(`SELECT content, cw, mentions, deleted FROM posts WHERE id = ${r1.id}`)[0];
check('DB: 지운 글 내용·CW·멘션이 비워짐', row.content === '' && row.cw === '' && row.mentions === '' && row.deleted === 1, row);
const del2 = await call('apiDeletePost', A.token, r2.id);
const th3 = await call('apiThread', A.token, 1);
check('살아 있는 답글이 없는 지운 글은 타래에서 빠짐', th3.posts.map(p => p.id).join() === '1' && del2.deleted, th3.posts.map(p => p.id));
const poll3 = await call('apiPoll', B.token, poll2.lastId, poll2.rev, null, boot.themeV, true);
check('바뀐 것 받기: 지운 글', poll3.updated.map(p => p.id).sort().join() === [r1.id, r2.id].sort().join() && poll3.updated.every(p => p.deleted), poll3.updated);
const tl = await call('apiTimeline', A.token, 0);
check('타임라인(지운 글 빼고 최신순)', tl.posts.map(p => p.id).join() === '4,1' && tl.lastId === 4 && tl.hasMore === false, tl.posts.map(p => p.id));

// ── 목록 넘기기 ──
for (let i = 0; i < 45; i++) await call('apiCreatePost', B.token, '장면 ' + i, 0, 0, '');
const pg1 = await call('apiTimeline', A.token, 0);
const pg2 = await call('apiTimeline', A.token, pg1.posts[pg1.posts.length - 1].id);
check('타임라인 쪽 넘기기(40 + 나머지)', pg1.posts.length === 40 && pg1.hasMore && pg2.posts.length === 7 && !pg2.hasMore, [pg1.posts.length, pg2.posts.length]);
const up = await call('apiUserPosts', A.token, 2, 0);
check('한 사람의 글', up.posts.length === 40 && up.hasMore && up.posts.every(p => p.userId === 2) && up.cursor === up.posts[39].id, up.posts.length);
const pollBig = await call('apiPoll', A.token, 0, rev0, null, boot.themeV, true);
check('밀린 게 아주 많으면 처음부터 다시(resync)', pollBig.resync === true || (pollBig.posts && pollBig.posts.length), Object.keys(pollBig));
const pollOld = await call('apiPoll', A.token, 0, 999999, null, boot.themeV, true);
check('모르는 번호(데이터 옮김 등)면 resync', pollOld.resync === true);

// ── 프로필·테마 ──
const prof = await call('apiUpdateProfile', A.token, { displayName: '로타르 폰 데어 라우에', bio: '제국 북부의 기사', avatarUrl: 'https://drive.google.com/file/d/ABCDEFGHIJKLMN/view', headerUrl: '', color: '#8456c2' });
check('프로필(구글 드라이브 주소 변환)', prof.displayName === '로타르 폰 데어 라우에' && prof.avatarUrl === 'https://lh3.googleusercontent.com/d/ABCDEFGHIJKLMN' && prof.color === '#8456c2', prof);
const theme = await call('apiSaveTheme', A.token, { preset: 'night', colors: { bg: '#101018', surface: '#181822', ink: '#eeeeee', muted: '#999999', accent: '#c8a2ff', rule: '#333344' }, logoUrl: 'javascript:alert(1)' }).catch(e => e.message);
check('테마: 위험한 주소 거절', /https:\/\//.test(theme), theme);
const th4 = await call('apiSaveTheme', A.token, { preset: 'night', colors: { bg: '#101018', surface: '#181822', ink: '#eeeeee', muted: '#999999', accent: '#c8a2ff', rule: '#333344' } });
const pt = await call('apiPoll', B.token, 0, (await call('apiPoll', B.token, 0, 0, null, 0, true)).rev, null, 0, true);
check('테마 저장 → 상대가 받음', th4.themeV === 1 && pt.themeV === 1 && pt.theme && pt.theme.preset === 'night', pt);

// ── 비밀번호 바꾸기(다른 기기 로그인은 끊김) ──
const salt = await call('apiLoginSalt', { handle: 'lothar' });
check('지금 비밀번호 틀리면 거절', /맞지 않습니다/.test(await fails('apiChangePassword', A.token, await pbkdf2('nope', salt.salt, salt.it), await newPw('new-pass', IT))));
await call('apiChangePassword', A.token, await pbkdf2('pw-lothar', salt.salt, salt.it), await newPw('new-pass', IT));
check('비밀번호 바꾸면 다른 기기 로그인 끊김', /^AUTH\|/.test(await fails('apiTimeline', L1.token, 0)));
check('지금 기기는 그대로', (await call('apiTimeline', A.token, 0)).posts.length > 0);
check('새 비밀번호로 로그인', !!(await login('lothar', 'new-pass')).token);
check('예전 비밀번호는 안 됨', /맞지 않습니다/.test(await login('lothar', 'pw-lothar').then(() => '', e => e.message)));

// ── 반복 횟수 설정을 올렸을 때: 다음 로그인 때 새 횟수로 바뀜 ──
const lowSalt = b64(wc.getRandomValues(new Uint8Array(16)));
const lowProof = await pbkdf2('low-pw', lowSalt, 100000);
const lowHash = Buffer.from(await wc.subtle.digest('SHA-256', unb64(lowProof))).toString('hex');
d1(`UPDATE users SET pw = 'pbkdf2c$100000$${lowSalt}$${lowHash}' WHERE handle = 'elena'`);
const sl = await call('apiLoginSalt', { handle: 'elena' });
check('적은 반복 횟수로 저장된 값 → 로그인 때 올려 저장', sl.upgrade && sl.it === 100000 && !!(await login('elena', 'low-pw')).token && /^pbkdf2c\$600000\$/.test(d1("SELECT pw FROM users WHERE handle = 'elena'")[0].pw));
check('올린 뒤에도 같은 비밀번호로 로그인', !!(await login('elena', 'low-pw')).token && !(await call('apiLoginSalt', { handle: 'elena' })).upgrade);

// ── 너무 잦은 시도 ──
let blocked = '';
for (let i = 0; i < 12 && !blocked; i++) {
  const m = await fails('apiLogin', { handle: 'elena', proof: b64(new Uint8Array(32)) });
  if (/너무 많습니다/.test(m)) blocked = m;
}
check('로그인 실패 10번이면 잠시 막힘', !!blocked);

// ── 로그아웃 ──
const L3 = await login('lothar', 'new-pass');
await call('apiLogout', L3.token);
check('로그아웃하면 토큰이 무효', /^AUTH\|/.test(await fails('apiTimeline', L3.token, 0)));

wa.ws.close(); wb.ws.close();
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
