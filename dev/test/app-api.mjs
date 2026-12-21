// 앱 연결(API 1판) 시험: 로컬 wrangler dev에 대고 돌립니다.
// 사용: node app-api.mjs [서버 주소]   (빈 DB, .dev.vars의 INVITE_CODE를 INVITE 환경 변수로)
import { webcrypto as wc, createHash, randomBytes } from 'crypto';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const INVITE = process.env.INVITE || 'testinvite-9431';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 300) : '')); };
const b64 = u => Buffer.from(u).toString('base64');
const b64u = u => Buffer.from(u).toString('base64url');

async function call(fn, ...args) {
  const r = await fetch(BASE + '/api', { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ fn, args }) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error);
  return j.value;
}
async function fails(fn, ...args) { try { await call(fn, ...args); return ''; } catch (e) { return e.message || 'error'; } }
async function pbkdf2(pw, saltB64, it) {
  const key = await wc.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return b64(new Uint8Array(await wc.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(saltB64, 'base64'), iterations: it }, key, 256)));
}
async function newPw(pw, it) { const salt = b64(wc.getRandomValues(new Uint8Array(16))); return { salt, it, proof: await pbkdf2(pw, salt, it) }; }
async function signup(handle, pw) { await call('apiSignup', Object.assign({ handle, invite: INVITE }, await newPw(pw, 600000))); }
async function login(handle, pw) { const s = await call('apiLoginSalt', { handle }); return (await call('apiLogin', { handle, proof: await pbkdf2(pw, s.salt, s.it) })).token; }
function pkce() { const verifier = b64u(randomBytes(32)); return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }; }

async function connect(session, scope, device) {
  const p = pkce();
  const req = { client: '리치 앱', scope, redirect: 'lychee://auth', challenge: p.challenge };
  const { code } = await call('apiAppAuthorize', session, req);
  return call('apiAppToken', { code, verifier: p.verifier, device });
}

(async () => {
  await signup('vito', 'password-vito');
  await signup('aksil', 'password-aksil');
  const s1 = await login('vito', 'password-vito');
  const s2 = await login('aksil', 'password-aksil');

  const info = await call('apiAppInfo');
  check('apiAppInfo: 판과 권한 목록', info.api === 1 && info.scopes.read && info.authorize === '/app/authorize', info);

  const page = await fetch(BASE + '/app/authorize?client=x');
  check('연결 화면: HTML과 프레임 막기', page.status === 200 && page.headers.get('x-frame-options') === 'DENY' && (await page.text()).includes('apiAppConsent'));
  check('연결된 앱 화면', (await fetch(BASE + '/app/connected')).status === 200);

  // 동의 화면용 확인
  const p0 = pkce();
  const consent = await call('apiAppConsent', s1, { client: '리치 앱', scope: 'read push', redirect: 'lychee://auth', challenge: p0.challenge });
  check('apiAppConsent: 누가(이름은 풀어서), 어떤 권한', consent.handle === 'vito' && !/^enc1:/.test(consent.displayName) && consent.scopes.map(s => s.id).join(' ') === 'read push', consent);
  check('http 돌아갈 주소 거절', /돌아갈 주소/.test(await fails('apiAppConsent', s1, { client: 'x', scope: 'read', redirect: 'http://evil.example/cb', challenge: p0.challenge })));
  check('javascript: 거절', /돌아갈 주소/.test(await fails('apiAppConsent', s1, { client: 'x', scope: 'read', redirect: 'javascript://alert(1)', challenge: p0.challenge })));
  check('모르는 권한 거절', /알 수 없는 권한/.test(await fails('apiAppConsent', s1, { client: 'x', scope: 'read admin', redirect: 'lychee://auth', challenge: p0.challenge })));
  check('PKCE 없으면 거절', /code_challenge/.test(await fails('apiAppConsent', s1, { client: 'x', scope: 'read', redirect: 'lychee://auth', challenge: '' })));
  check('로그인 안 하면 AUTH', /AUTH/.test(await fails('apiAppConsent', 'x'.repeat(64), { client: 'x', scope: 'read', redirect: 'lychee://auth', challenge: p0.challenge })));

  // 코드 교환
  const p1 = pkce();
  const a1 = await call('apiAppAuthorize', s1, { client: '리치 앱', scope: 'read', redirect: 'lychee://auth', challenge: p1.challenge });
  check('틀린 검증값 거절', /연결 코드/.test(await fails('apiAppToken', { code: a1.code, verifier: pkce().verifier })));
  check('한 번 시도한 코드는 다시 못 씀', /연결 코드/.test(await fails('apiAppToken', { code: a1.code, verifier: p1.verifier })));

  const ro = await connect(s1, 'read', 'Pixel 8');
  check('읽기 전용 토큰 발급', ro.token.startsWith('la_') && ro.user.handle === 'vito' && ro.scopes.join() === 'read', ro);
  const boot = await call('apiBootstrap', ro.token);
  check('앱 토큰으로 apiBootstrap', boot && Array.isArray(boot.users), Object.keys(boot || {}));
  check('읽기 토큰으로 글쓰기 거절', /허락하지 않은 권한/.test(await fails('apiCreatePost', ro.token, '안녕')));
  check('앱 토큰으로 비밀번호 변경 불가', /앱에서는 쓸 수 없는/.test(await fails('apiChangePassword', ro.token, 'x', {})));
  check('앱 토큰으로 사이트 관리 불가', /앱에서는 쓸 수 없는/.test(await fails('apiSaveTheme', ro.token, {})));
  check('앱 토큰으로 관리 경유 불가', /앱에서는 쓸 수 없는/.test(await fails('apiAdminSite', ro.token, 'apiSaveTheme', [{}])));
  check('앱 토큰으로 또 다른 앱 연결 불가', /사이트 화면에서만|앱에서는 쓸 수 없는/.test(await fails('apiAppAuthorize', ro.token, { client: 'x', scope: 'read', redirect: 'lychee://auth', challenge: pkce().challenge })));
  check('앱 토큰으로 연결 목록 불가', /사이트 화면에서만|앱에서는 쓸 수 없는/.test(await fails('apiApps', ro.token)));
  const srch = await fails('apiSearch', ro.token, { q: '안녕' });
  check('무거운 길(검색)도 권한 확인을 지남', !/앱에서는 쓸 수 없는|AUTH/.test(srch), srch);
  check('무거운 길: 가져오기는 앱 불가', /앱에서는 쓸 수 없는/.test(await fails('apiImportPending', ro.token)));

  const rw = await connect(s1, 'read write:posts push', 'Pixel 8');
  const post = await call('apiCreatePost', rw.token, '앱에서 쓴 글 @aksil');
  check('쓰기 토큰으로 글쓰기', post && (post.id || post.post), post);
  const tl = await call('apiTimeline', s2);
  check('상대 화면 타임라인에 보임', JSON.stringify(tl).includes('앱에서 쓴 글'));
  check('프로필 권한 없이는 프로필 수정 거절', /허락하지 않은 권한/.test(await fails('apiUpdateProfile', rw.token, { displayName: '비토' })));

  const list = await call('apiApps', s1);
  check('연결된 앱 목록: 두 개, 기기 이름', list.length === 2 && list.every(a => a.name === '리치 앱 · Pixel 8'), list);
  check('남의 앱은 못 끊음', /이미 끊긴/.test(await fails('apiAppRevoke', s2, list[0].id)));
  await call('apiAppRevoke', s1, list.find(a => a.scopes.join() === 'read').id);
  check('사이트에서 끊은 앱 토큰은 AUTH', /AUTH/.test(await fails('apiBootstrap', ro.token)));
  await call('apiAppRevoke', rw.token, 'self');
  check('앱이 스스로 끊기', /AUTH/.test(await fails('apiBootstrap', rw.token)) && (await call('apiApps', s1)).length === 0);
  check('사이트 로그인은 그대로', !!(await call('apiBootstrap', s1)));

  // 비밀번호를 바꾸면 앱도 끊김
  const pw = await connect(s2, 'read', '');
  const salt = await call('apiLoginSalt', { handle: 'aksil' });
  await call('apiChangePassword', s2, await pbkdf2('password-aksil', salt.salt, salt.it), await newPw('password-aksil2', 600000));
  check('비밀번호 바꾸면 앱 연결도 끊김', /AUTH/.test(await fails('apiBootstrap', pw.token)) && (await call('apiApps', s2)).length === 0);

  const n = results.filter(Boolean).length;
  console.log(`\n${n}/${results.length} 통과`);
  process.exit(n === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
