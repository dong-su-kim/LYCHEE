// 관리 계정(GitHub판): ADMIN_KEY로만 들어가고, 글 읽기·숨기기·삭제, 임시 비밀번호, 로그아웃, 사이트 잠금
// 빈 DB로 띄운 서버(./reset.sh, .dev.vars의 ADMIN_KEY)에 대고 돌립니다: node admin.mjs
import { webcrypto as wc } from 'crypto';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const KEY = 'lychee-test-admin-key-2026';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); };
const b64 = u => Buffer.from(u).toString('base64');
async function raw(fn, ...args) {
  const r = await fetch(BASE + '/api', { method: 'POST', body: JSON.stringify({ fn, args }) });
  return r.json();
}
async function call(fn, ...args) {
  const j = await raw(fn, ...args);
  if (!j.ok) throw new Error(j.error);
  return j.value;
}
const fails = async (fn, ...args) => { const j = await raw(fn, ...args); return j.ok ? '' : j.error; };
async function pbkdf2(pw, saltB64, it) {
  const key = await wc.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return b64(new Uint8Array(await wc.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(saltB64, 'base64'), iterations: it }, key, 256)));
}
async function rec(pw) { const salt = b64(wc.getRandomValues(new Uint8Array(16))); return { salt, it: 600000, proof: await pbkdf2(pw, salt, 600000) }; }
async function signup(handle, pw) { return call('apiSignup', Object.assign({ handle, invite: 'lychee-test-invite-2026' }, await rec(pw))); }
async function login(handle, pw) { const s = await call('apiLoginSalt', { handle }); return raw('apiLogin', { handle, proof: await pbkdf2(pw, s.salt, s.it) }); }

const a = await signup('lothar', 'pw-lothar-1');
const b = await signup('elena', 'pw-elena-1');
const tA = a.token, tB = b.token;
const boot0 = await call('apiBootstrap', tA, {});
const A = boot0.me, B = (await call('apiBootstrap', tB, {})).me;
check('두 사람에게 관리 계정이 있다는 것만(cfg.admin)', boot0.cfg.admin === true && boot0.locked === 0 && boot0.pwTemp === false, boot0.cfg);

// 1) 로그인
check('틀린 관리 키', /관리 키가 맞지 않습니다/.test(await fails('apiAdminLogin', 'wrong-key-wrong-key')));
const L = await call('apiAdminLogin', KEY);
const T = L.token;
check('관리 키로 로그인(12시간)', /^[0-9a-f]{64}$/.test(T) && Math.abs(L.expiresAt - Date.now() - 12 * 3600e3) < 60e3);
check('관리 토큰으로는 글을 쓸 수 없음', /로그인이 필요/.test(await fails('apiCreatePost', T, '관리 계정의 글', 0, 0, '')));
check('관리 토큰으로 두 사람의 화면을 열 수 없음', /로그인이 필요/.test(await fails('apiBootstrap', T, {})));
check('사람 토큰으로 관리 기능을 쓸 수 없음', /로그인이 필요/.test(await fails('apiAdminState', tA)));
check('이상한 토큰', /로그인이 필요/.test(await fails('apiAdminPosts', 'x'.repeat(64), 0)));
const st = await call('apiAdminState', T);
check('관리 화면: 두 계정과 로그인한 기기 수', st.users.length === 2 && st.users.every(u => u.sessions === 1 && u.lastLogin > 0 && !u.pwTemp) && st.users.map(u => u.handle).join() === 'lothar,elena', st.users);
check('관리 화면: 계정 수에 들지 않음(가입 한도 그대로)', /2개까지만/.test(await fails('apiSignup', Object.assign({ handle: 'third', invite: 'lychee-test-invite-2026' }, await rec('pw-third-1')))));
check('관리 화면: 비밀번호 계산 횟수', st.cfg.pwIt === 600000 && st.locked === 0 && st.counts.posts === 0);

// 2) 글 읽기(가져온 DM 포함)
const p1 = await call('apiCreatePost', tA, '로타르의 첫 글', 0, 0, '');
const p2 = await call('apiCreatePost', tB, '@lothar 엘레나의 답글', p1.id, 0, '');
const p3 = await call('apiCreatePost', tA, '로타르의 둘째 글', p2.id, 0, 'CW 문구');
const solo = await call('apiCreatePost', tB, '엘레나 혼잣말', 0, 0, '');
await call('apiImportMastodon', tA, { actorUri: 'https://rp.social/users/lothar' }, [
  { uri: 'https://rp.social/users/lothar/statuses/1', createdAt: Date.parse('2023-01-01T10:00:00Z'), content: '다른 사람에게 보낸 DM', replyUri: '', mentions: ['https://x.social/users/x'], visibility: 'direct' },
]);
await call('apiImportFinish', tA);
const all1 = await call('apiAdminPosts', T, 0, 0, false);
check('모든 글: 쓴 시각 순, 홈에 안 보이는 가져온 DM까지', all1.posts.map(p => p.content).join('|') === '엘레나 혼잣말|로타르의 둘째 글|@lothar 엘레나의 답글|로타르의 첫 글|다른 사람에게 보낸 DM', all1.posts.map(p => p.content));
check('가져온 글 표시와 공개 범위', all1.posts[4].imported && all1.posts[4].visibility === 'direct');
check('CW도 풀어서', all1.posts[1].cw === 'CW 문구');
const onlyB = await call('apiAdminPosts', T, 0, B.id, false);
check('쓴 사람으로 거르기', onlyB.posts.length === 2 && onlyB.posts.every(p => p.userId === B.id));
const th = await call('apiAdminThread', T, p2.id);
check('타래', th.rootId === p1.id && th.posts.map(p => p.id).join() === [p1.id, p2.id, p3.id].join());

// 3) 숨기기: 두 사람에게는 지운 글처럼, 관리 화면에는 내용 그대로
const before = await call('apiBootstrap', tA, {});
const h = await call('apiAdminHide', T, p2.id, true);
check('숨기기 결과', h.hidden === true && h.content === '@lothar 엘레나의 답글');
const tlA = await call('apiTimeline', tA, 0);
check('홈에서 빠짐', !tlA.posts.some(p => p.id === p2.id));
const thA = await call('apiThread', tA, p3.id);
const ph = thA.posts.find(p => p.id === p2.id);
check('타래에는 답글이 이어지도록 빈 자리만', ph && ph.deleted && ph.content === '' && thA.posts.some(p => p.id === p3.id));
check('알림에서도 빠짐', !(await call('apiNotifications', tA, 0)).posts.some(p => p.id === p2.id));
check('글쓴이도 수정 못함', /찾을 수 없습니다/.test(await fails('apiEditPost', tB, p2.id, '고침', '')));
check('숨긴 글에는 답글 불가', /없거나 삭제/.test(await fails('apiCreatePost', tA, '답글', p2.id, 0, '')));
const pollA = await call('apiPoll', tA, before.lastId, before.rev, false, before.themeV, true);
check('열어 둔 화면에도 지운 글로 전해짐', (pollA.updated || []).some(p => p.id === p2.id && p.deleted && p.content === ''), pollA);
const hid = await call('apiAdminPosts', T, 0, 0, true);
check('숨긴 글만 보기', hid.posts.length === 1 && hid.posts[0].id === p2.id && hid.posts[0].hidden);
check('글 수(보이는 글·숨긴 글)', (await call('apiAdminState', T)).counts.hidden === 1);
await call('apiAdminHide', T, p2.id, false);
check('다시 보이기', (await call('apiTimeline', tA, 0)).posts.some(p => p.id === p2.id && p.content === '@lothar 엘레나의 답글'));
check('다시 보인 글은 알림에도', (await call('apiNotifications', tA, 0)).posts.some(p => p.id === p2.id));

// 4) 삭제
await call('apiBookmark', tA, solo.id, true);
await call('apiAdminDelete', T, solo.id);
check('삭제: 홈·북마크에서 사라짐', !(await call('apiTimeline', tB, 0)).posts.some(p => p.id === solo.id) && !(await call('apiBookmarks', tA, '')).posts.some(p => p.id === solo.id));
check('삭제한 글은 관리 화면에도 없음', !(await call('apiAdminPosts', T, 0, 0, false)).posts.some(p => p.id === solo.id));
check('삭제한 글은 숨길 수 없음', /찾을 수 없습니다/.test(await fails('apiAdminHide', T, solo.id, true)));
await call('apiAdminHide', T, p3.id, true);
await call('apiAdminDelete', T, p3.id);
check('숨긴 글도 삭제', (await call('apiAdminThread', T, p1.id)).posts.every(p => p.id !== p3.id));

// 5) 사이트 잠금
const lk = await call('apiAdminLock', T, true);
check('잠그기', lk.locked > 0);
const LOCK = /잠가 두었습니다/;
check('잠김: 새 글 막힘', LOCK.test(await fails('apiCreatePost', tA, '잠긴 동안', 0, 0, '')));
check('잠김: 수정·삭제 막힘', LOCK.test(await fails('apiEditPost', tA, p1.id, '고침', '')) && LOCK.test(await fails('apiDeletePost', tA, p1.id)));
check('잠김: 프로필·구분 변경 막힘', LOCK.test(await fails('apiUpdateProfile', tA, { displayName: 'x', bio: '', avatarUrl: '', headerUrl: '', color: '' })) && LOCK.test(await fails('apiSaveAu', tA, { name: '새 구분' })));
check('잠김: 가져오기 막힘', LOCK.test(await fails('apiImportMastodon', tA, { actorUri: 'https://rp.social/users/lothar' }, [])));
check('잠김: 가입 막힘', LOCK.test(await fails('apiSignup', Object.assign({ handle: 'third', invite: 'lychee-test-invite-2026' }, await rec('pw-third-1')))));
check('잠김: 읽기는 됨', (await call('apiTimeline', tA, 0)).posts.length > 0 && (await call('apiThread', tB, p1.id)).posts.length > 0);
check('잠김: 북마크는 됨', (await call('apiBookmark', tA, p1.id, true)).on === true);
check('잠김: 내보내기(읽기)는 됨', !(await fails('apiExportPage', tA, null)));
const b1 = await call('apiBootstrap', tB, {});
check('잠김: 화면에 잠금 시각', b1.locked === lk.locked);
const pl = await call('apiPoll', tB, 0, b1.rev, false, b1.themeV, true);
check('잠김: 바뀐 것 받기에도', pl.locked === lk.locked);
check('잠근 동안 관리 계정은 조치 가능', (await call('apiAdminHide', T, p1.id, true)).hidden === true);
await call('apiAdminHide', T, p1.id, false);
const ul = await call('apiAdminLock', T, false);
check('잠금 풀기', ul.locked === 0 && (await call('apiCreatePost', tA, '풀린 뒤 글', 0, 0, '')).id > 0);
check('풀린 뒤 화면', (await call('apiBootstrap', tA, {})).locked === 0);

// 6) 계정: 모든 기기 로그아웃, 임시 비밀번호
const tA2 = (await login('lothar', 'pw-lothar-1')).value.token;
check('로그인한 기기 수', (await call('apiAdminState', T)).users.find(u => u.id === A.id).sessions === 2);
const out = await call('apiAdminLogoutUser', T, A.id);
check('모든 기기에서 로그아웃', out.ended === 2 && /로그인이 필요/.test(await fails('apiBootstrap', tA, {})) && /로그인이 필요/.test(await fails('apiBootstrap', tA2, {})));
check('다른 사람은 그대로', (await call('apiBootstrap', tB, {})).me.id === B.id);
// 틀린 비밀번호로 잠긴 상태에서도 임시 비밀번호로 바로
for (let i = 0; i < 10; i++) await login('elena', 'wrong-password');
check('틀린 시도로 잠김', /시도가 너무 많습니다/.test((await login('elena', 'pw-elena-1')).error || ''));
const r = await call('apiAdminResetPassword', T, B.id, await rec('temp-pass-1234'));
check('임시 비밀번호', r.handle === 'elena' && /로그인이 필요/.test(await fails('apiBootstrap', tB, {})));
check('예전 비밀번호는 안 됨', !(await login('elena', 'pw-elena-1')).ok);
const lt = await login('elena', 'temp-pass-1234');
check('임시 비밀번호로 로그인(시도 제한도 풀림)', lt.ok, lt);
const tB3 = lt.value.token;
check('임시 비밀번호 안내', (await call('apiBootstrap', tB3, {})).pwTemp === true && (await call('apiAdminState', T)).users.find(u => u.id === B.id).pwTemp === true);
check('임시 비밀번호가 약하면(반복 횟수) 거절', /처리에 실패/.test(await fails('apiAdminResetPassword', T, B.id, { salt: b64(new Uint8Array(16)), it: 1000, proof: b64(new Uint8Array(32)) })));
const s3 = await call('apiLoginSalt', { handle: 'elena' });
await call('apiChangePassword', tB3, await pbkdf2('temp-pass-1234', s3.salt, s3.it), await rec('pw-elena-2'));
check('새 비밀번호로 바꾸면 안내가 사라짐', (await call('apiBootstrap', tB3, {})).pwTemp === false && !(await call('apiAdminState', T)).users.find(u => u.id === B.id).pwTemp);
check('없는 계정', /찾을 수 없습니다/.test(await fails('apiAdminLogoutUser', T, 99)));

// 7) 관리 로그아웃
await call('apiAdminLogout', T);
check('관리 로그아웃', /로그인이 필요/.test(await fails('apiAdminState', T)));
// 시도 제한: 한 곳에서 15분에 5번
for (let i = 0; i < 5; i++) await fails('apiAdminLogin', 'wrong-key-' + i);
check('관리 키 시도 제한', /시도가 너무 많습니다/.test(await fails('apiAdminLogin', KEY)));

const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
