// 앱 연결: 리치 앱 같은 앱이 비밀번호 없이, 사용자가 허락한 권한만으로 이 사이트를 쓰게 합니다.
// 마스토돈 앱의 OAuth와 같은 흐름에 PKCE를 더했습니다.
//   1) 앱이 브라우저로 /app/authorize?client=…&scope=…&redirect_uri=…&state=…&code_challenge=… 를 엽니다
//   2) 로그인한 사람이 [허용]을 누르면(apiAppAuthorize) 5분짜리 일회용 코드를 붙여 redirect_uri로 돌려보냅니다
//   3) 앱이 코드와 검증값으로 앱 토큰을 받습니다(apiAppToken). 앱 토큰은 'la_'로 시작합니다
//   4) 앱은 지금 화면과 같은 {fn, args}로 부르되 첫 인자에 앱 토큰을 넣습니다. 허락한 권한 밖의 기능은 거절합니다(appGate)
// 앱 토큰은 sessions에 오래 가는 로그인으로 넣습니다. 그래서 비밀번호를 바꾸면(다른 기기 로그아웃) 앱 연결도 함께 끊깁니다.
import { q, first, all, batch, takeRate, clientIp } from './db.js';
import { b64enc, randomBytes, sha256, sha256Hex, hex, utf8 } from './crypto.js';
import { authErr } from './util.js';
import { publicUser } from './accounts.js';

export const APP_TOKEN_PREFIX = 'la_';
export const API_VERSION = 1;
const CODE_MS = 5 * 60e3;
const TOKEN_DAYS = 3650;

/** 권한 이름 → 연결 화면에 보일 설명 */
export const SCOPES = {
  read: '글, 타래, 알림, 프로필, 구분 읽기',
  'write:posts': '글 쓰기·고치기·지우기, 마음, 북마크, 타래 보관',
  'write:profile': '프로필, 구분별 프로필, 내 꾸미기 고치기',
  push: '이 기기로 알림 받기',
};

// 앱 토큰으로 부를 수 있는 기능과 필요한 권한. 여기 없는 기능(비밀번호, 사이트 관리, 플러그인 설치, 가져오기, 백업, 관리 계정 등)은 앱으로 할 수 없습니다
const FN_SCOPE = {
  apiBootstrap: 'read', apiTimeline: 'read', apiPoll: 'read', apiThread: 'read', apiNotifications: 'read',
  apiUserPosts: 'read', apiUnanswered: 'read', apiBookmarks: 'read', apiSavedThreads: 'read', apiSavedIndex: 'read', apiSavedCopy: 'read', apiGetBot: 'read',
  apiScheduled: 'read', apiSearch: 'read', apiGetNotify: 'read', apiMediaInfo: 'read', apiImportCount: 'read', apiPlugins: 'read',

  apiCreatePost: 'write:posts', apiEditPost: 'write:posts', apiDeletePost: 'write:posts', apiLike: 'write:posts',
  apiBookmark: 'write:posts', apiSaveThread: 'write:posts', apiSaveThreadNote: 'write:posts', apiPinPost: 'write:posts',
  apiHideNotification: 'write:posts', apiClearNotifications: 'write:posts', apiMentionDone: 'write:posts', apiMentionDoneAll: 'write:posts',
  apiSchedulePost: 'write:posts', apiEditScheduled: 'write:posts', apiCancelScheduled: 'write:posts', apiPublishScheduled: 'write:posts',
  apiMediaTickets: 'write:posts', apiMediaRegister: 'write:posts', apiHelperTicket: 'write:posts',
  apiSetThreadAu: 'write:posts', apiSetPostEvent: 'write:posts', apiPluginCall: 'write:posts',

  apiUpdateProfile: 'write:profile', apiSaveAuProfile: 'write:profile', apiSaveMyTheme: 'write:profile',

  apiSavePush: 'push', apiDeletePush: 'push', apiSavePushPrefs: 'push', apiTestNotify: 'push',

  apiAppRevoke: '', // 앱이 스스로 연결을 끊을 때(권한 없이도)
};

export const isAppToken = t => typeof t === 'string' && t.startsWith(APP_TOKEN_PREFIX);

function parseScopes(s) {
  const list = [...new Set(String(s || '').split(/[\s,+]+/).filter(Boolean))];
  if (!list.length) throw new Error('요청한 권한이 없습니다.');
  for (const x of list) if (!Object.prototype.hasOwnProperty.call(SCOPES, x)) throw new Error('알 수 없는 권한입니다: ' + x.slice(0, 30));
  return Object.keys(SCOPES).filter(k => list.includes(k)); // 순서를 고정
}

function cleanName(s, what) {
  const v = String(s || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!v) throw new Error(what + '이 없습니다.');
  return v;
}

/** 돌아갈 주소: 앱 주소(lychee://… 같은 것) 또는 https만. http·javascript·data 등은 거절 */
function cleanRedirect(s) {
  const v = String(s || '');
  if (v.length > 300 || !/^(?:[a-z][a-z0-9+.-]{1,30}):\/\/[!-~]+$/i.test(v)) throw new Error('돌아갈 주소가 올바르지 않습니다.');
  if (/^(?:http|javascript|data|file|vbscript|blob|about|intent):/i.test(v)) throw new Error('돌아갈 주소가 올바르지 않습니다.');
  return v;
}

/** rpc에서 기능을 부르기 전에: 첫 인자가 앱 토큰이면 그 앱에 허락한 권한 안의 기능인지 봅니다 */
export async function appGate(c, name, args) {
  const token = Array.isArray(args) ? args[0] : null;
  if (!isAppToken(token)) return;
  if (!Object.prototype.hasOwnProperty.call(FN_SCOPE, name)) throw new Error('앱에서는 쓸 수 없는 기능입니다. 사이트에서 해 주세요.');
  if (token.length > 200) throw authErr();
  const g = await first(c.env, 'SELECT id, scopes, last_used FROM app_grants WHERE token_hash = ?', await sha256Hex(token));
  if (!g) throw authErr();
  const need = FN_SCOPE[name];
  if (need && !String(g.scopes).split(' ').includes(need)) throw new Error('이 앱에 허락하지 않은 권한입니다(' + need + ').');
  c.appGrant = g.id;
  if (Date.now() - Number(g.last_used) > 3600e3) {
    const p = q(c.env, 'UPDATE app_grants SET last_used = ? WHERE id = ?', Date.now(), g.id).run().catch(() => {});
    if (c.ctx && c.ctx.waitUntil) c.ctx.waitUntil(p);
  }
}

/** 로그인 없이: 이 사이트가 앱 연결을 지원하는지 */
export async function apiAppInfo() {
  return { api: API_VERSION, scopes: SCOPES, authorize: '/app/authorize' };
}

function checkRequest(req) {
  req = req || {};
  const challenge = String(req.challenge || '');
  if (!/^[A-Za-z0-9_-]{43}$/.test(challenge)) throw new Error('연결 요청이 올바르지 않습니다(code_challenge).');
  return { name: cleanName(req.client, '앱 이름'), scopes: parseScopes(req.scope), redirect: cleanRedirect(req.redirect), challenge };
}

/** 연결 화면: 요청이 올바른지와 누가 로그인했는지(코드는 만들지 않음) */
export async function apiAppConsent(c, token, req) {
  if (isAppToken(token)) throw new Error('앱 연결은 사이트 화면에서만 할 수 있습니다.');
  const me = await c.auth(token);
  const r = checkRequest(req);
  const pub = await publicUser(c.env, me); // 이름은 암호화되어 있어 풀어서
  return { handle: me.handle, displayName: pub.displayName, client: r.name, scopes: r.scopes.map(k => ({ id: k, label: SCOPES[k] })), redirect: r.redirect };
}

/** 연결 화면에서 [허용]: 5분짜리 일회용 코드 */
export async function apiAppAuthorize(c, token, req) {
  if (isAppToken(token)) throw new Error('앱 연결은 사이트 화면에서만 할 수 있습니다.');
  const me = await c.auth(token);
  const r = checkRequest(req);
  await takeRate(c.env, 'appauth_' + me.id, 20, 3600);
  const code = b64enc(randomBytes(24), true);
  const now = Date.now();
  await batch(c.env, [
    q(c.env, 'DELETE FROM app_codes WHERE expires_at < ?', now),
    q(c.env, 'INSERT INTO app_codes (code_hash, user_id, name, scopes, challenge, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
      await sha256Hex(code), me.id, r.name, r.scopes.join(' '), r.challenge, now + CODE_MS),
  ]);
  return { code, redirect: r.redirect };
}

/** 앱이: 코드 + 검증값 → 앱 토큰. form: { code, verifier, device } */
export async function apiAppToken(c, form) {
  form = form || {};
  await takeRate(c.env, 'apptok:' + clientIp(c), 30, 600);
  const code = String(form.code || '');
  const verifier = String(form.verifier || '');
  const bad = () => new Error('연결 코드가 맞지 않거나 만료되었습니다. 앱에서 다시 연결해 주세요.');
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(code) || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) throw bad();
  const ch = await sha256Hex(code);
  const [rows] = await batch(c.env, [
    q(c.env, 'SELECT * FROM app_codes WHERE code_hash = ?', ch),
    q(c.env, 'DELETE FROM app_codes WHERE code_hash = ?', ch), // 한 번만 쓰도록 바로 지움
  ]);
  const row = rows[0];
  if (!row || Number(row.expires_at) < Date.now()) throw bad();
  if (b64enc(await sha256(utf8(verifier)), true) !== row.challenge) throw bad();
  const user = await first(c.env, 'SELECT id, handle FROM users WHERE id = ?', row.user_id);
  if (!user) throw bad();
  const device = String(form.device || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 40);
  const token = APP_TOKEN_PREFIX + b64enc(randomBytes(32), true);
  const th = await sha256Hex(token);
  const now = Date.now();
  await batch(c.env, [
    q(c.env, 'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)', th, user.id, now, now + TOKEN_DAYS * 864e5),
    q(c.env, 'INSERT INTO app_grants (id, token_hash, user_id, name, scopes, created_at, last_used) VALUES (?, ?, ?, ?, ?, ?, ?)',
      hex(randomBytes(8)), th, user.id, (row.name + (device ? ' · ' + device : '')).slice(0, 80), row.scopes, now, now),
  ]);
  return { token, scopes: String(row.scopes).split(' '), user: { id: Number(user.id), handle: user.handle }, api: API_VERSION };
}

/** 사이트 화면에서: 내 계정에 연결된 앱 목록 */
export async function apiApps(c, token) {
  if (isAppToken(token)) throw new Error('연결된 앱 목록은 사이트 화면에서만 볼 수 있습니다.');
  const me = await c.auth(token);
  const rows = await all(c.env,
    'SELECT g.id, g.name, g.scopes, g.created_at, g.last_used FROM app_grants g JOIN sessions s ON s.token_hash = g.token_hash WHERE g.user_id = ? ORDER BY g.created_at DESC', me.id);
  return rows.map(r => ({ id: r.id, name: r.name, scopes: String(r.scopes).split(' '), createdAt: Number(r.created_at), lastUsed: Number(r.last_used) }));
}

/** 연결 끊기. 사이트 화면에서는 id로, 앱은 'self'로 자기 자신을 */
export async function apiAppRevoke(c, token, id) {
  const me = await c.auth(token);
  const g = id === 'self' && isAppToken(token)
    ? await first(c.env, 'SELECT id, token_hash FROM app_grants WHERE token_hash = ?', me.tokenHash)
    : !isAppToken(token) ? await first(c.env, 'SELECT id, token_hash FROM app_grants WHERE id = ? AND user_id = ?', String(id || ''), me.id) : null;
  if (!g) throw new Error('이미 끊긴 연결입니다.');
  await batch(c.env, [
    q(c.env, 'DELETE FROM app_grants WHERE id = ?', g.id),
    q(c.env, 'DELETE FROM sessions WHERE token_hash = ?', g.token_hash),
  ]);
  return true;
}
