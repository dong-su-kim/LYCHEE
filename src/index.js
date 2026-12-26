// 리치(lychee) — Cloudflare Worker
//   POST /api  {fn, args} → {ok:true, value} | {ok:false, error}   (시트 버전 Apps Script와 같은 약속)
//   GET  /ws   실시간 연결(WebSocket) → Durable Object 'Room'
import { Room, roomStub } from './room.js';
import { Job, HEAVY, SEARCH_FNS, jobStub, searchStub } from './job.js';
import { makeCtx, afterWrite } from './context.js';
import { q, batch } from './db.js';
import { publicError } from './util.js';
import { ensureSchema, isMissingTable, withSchema } from './schema.js';
import * as accounts from './accounts.js';
import * as posts from './posts.js';
import { apiSaveTheme, apiSaveMyTheme } from './theme.js';
import { appManifest, brandIconGet, apiLogoImage, apiSetBrandIcons } from './brand.js';
import * as aus from './aus.js';
import * as npcs from './npcs.js';
import * as sched from './sched.js';
import * as notify from './notify.js';
import * as jobs from './jobs.js';
import { apiHelperTicket, apiGetHelper, apiSetHelper } from './helper.js';
import { apiGetRecover, apiSaveRecover, apiForgotPassword } from './recover.js';
import { apiGetBot, apiSaveBot } from './bot.js';
import { apiSetGone } from './gone.js';
import { apiMediaInfo, apiSetMediaStore, apiMediaTickets, apiMediaRegister, mediaUpload, mediaGet, mediaProxy, cleanOrphans } from './media.js';
import { apiPlugins, apiPluginInstall, apiPluginRefresh, apiPluginSet, apiPluginRemove, apiPluginCatalog, apiPluginSetCatalog, apiPluginSetCatalogs, apiPluginCall, apiPluginUpdates, pluginFileGet, pluginsDaily } from './plugins.js';
import { sharePage, SHARE_PATH_RE } from './share.js';
import { ADMIN_API, adminAuth } from './admin.js';
import { assertOpen } from './db.js';
import * as apps from './apps.js';
import { appAuthorizePage, appConnectedPage } from './apppage.js';

export { Room, Job };

const API = {
  apiPublic: posts.apiPublic,
  apiLoginSalt: accounts.apiLoginSalt,
  apiSignup: accounts.apiSignup,
  apiLogin: accounts.apiLogin,
  apiLogout: accounts.apiLogout,
  apiChangePassword: accounts.apiChangePassword,
  apiShowKey: accounts.apiShowKey,
  apiGetRecover, apiSaveRecover, apiForgotPassword,
  apiUpdateProfile: accounts.apiUpdateProfile,
  apiBootstrap: posts.apiBootstrap,
  apiTimeline: posts.apiTimeline,
  apiPoll: posts.apiPoll,
  apiCreatePost: posts.apiCreatePost,
  apiEditPost: posts.apiEditPost,
  apiDeletePost: posts.apiDeletePost,
  apiThread: posts.apiThread,
  apiNotifications: posts.apiNotifications,
  apiUserPosts: posts.apiUserPosts,
  apiHideNotification: posts.apiHideNotification,
  apiUnanswered: posts.apiUnanswered,
  apiMentionDone: posts.apiMentionDone,
  apiMentionDoneAll: posts.apiMentionDoneAll,
  apiLike: posts.apiLike,
  apiClearNotifications: posts.apiClearNotifications,
  apiBookmark: posts.apiBookmark,
  apiBookmarks: posts.apiBookmarks,
  apiSaveThread: posts.apiSaveThread,
  apiSaveThreadNote: posts.apiSaveThreadNote,
  apiSavedThreads: posts.apiSavedThreads,
  apiSavedIndex: posts.apiSavedIndex,
  apiSavedCopy: posts.apiSavedCopy,
  apiSaveThreadsBulk: posts.apiSaveThreadsBulk,
  apiPinPost: posts.apiPinPost,
  apiUndoSaveThreadsBulk: posts.apiUndoSaveThreadsBulk,
  apiImportCount: posts.apiImportCount,
  apiSaveTheme,
  apiSaveMyTheme,
  apiLogoImage,
  apiSetBrandIcons,
  apiGetBot,
  apiSaveBot,
  apiSetGone,
  apiPlugins,
  apiPluginInstall,
  apiPluginRefresh,
  apiPluginSet,
  apiPluginRemove,
  apiPluginCatalog,
  apiPluginUpdates,
  apiPluginSetCatalog,
  apiPluginSetCatalogs,
  apiPluginCall,
  apiSaveAu: aus.apiSaveAu,
  apiSaveNpc: npcs.apiSaveNpc,
  apiDeleteNpc: npcs.apiDeleteNpc,
  apiSchedulePost: sched.apiSchedulePost,
  apiScheduled: sched.apiScheduled,
  apiEditScheduled: sched.apiEditScheduled,
  apiCancelScheduled: sched.apiCancelScheduled,
  apiPublishScheduled: sched.apiPublishScheduled,
  apiDeleteAu: aus.apiDeleteAu,
  apiSaveAuProfile: aus.apiSaveAuProfile,
  apiSetThreadAu: aus.apiSetThreadAu,
  apiSetPublic: posts.apiSetPublic,
  apiSetPostEvent: posts.apiSetPostEvent,
  apiPublicPost: posts.apiPublicPost,
  apiSaveSiteUrl: posts.apiSaveSiteUrl,
  apiGetNotify: notify.apiGetNotify,
  apiSaveNotify: notify.apiSaveNotify,
  apiTestNotify: notify.apiTestNotify,
  apiSavePush: notify.apiSavePush,
  apiDeletePush: notify.apiDeletePush,
  apiSavePushPrefs: notify.apiSavePushPrefs,
  apiHelperTicket,
  apiMediaInfo,
  apiSetMediaStore,
  apiMediaTickets, apiMediaRegister,
  apiGetHelper,
  apiSetHelper,
  apiBackupInfo: jobs.apiBackupInfo,
  apiSetAutoBackup: jobs.apiSetAutoBackup,
  apiAppInfo: apps.apiAppInfo,
  apiAppConsent: apps.apiAppConsent,
  apiAppAuthorize: apps.apiAppAuthorize,
  apiAppToken: apps.apiAppToken,
  apiApps: apps.apiApps,
  apiAppRevoke: apps.apiAppRevoke,
  ...ADMIN_API,
};

// 관리 계정의 [사이트 설정]: 관리 토큰을 확인한 뒤 두 사람의 사이트 설정 기능을 '관리 계정'(0번)으로 부릅니다.
// 사이트 전체에 걸리는 설정만(글·구분·프로필·각자의 설정은 안 됨). 이미지 올리기(apiHelperTicket)는 로고·배경·테마 파일용입니다
const ADMIN_SITE_FNS = new Set([
  'apiSaveTheme', 'apiLogoImage', 'apiSetBrandIcons', 'apiHelperTicket',
  'apiSaveSiteUrl', 'apiMediaInfo', 'apiSetMediaStore', 'apiBackupInfo', 'apiSetAutoBackup',
  'apiPlugins', 'apiPluginSet',
]);
API.apiAdminSite = async (c, token, name, args) => {
  await adminAuth(c, token);
  if (typeof name !== 'string' || !ADMIN_SITE_FNS.has(name)) throw new Error('관리 계정에서 바꿀 수 없는 설정입니다.');
  if (!Array.isArray(args) || args.length > 8) throw new Error('요청 형식이 올바르지 않습니다.');
  c.asAdmin = true;
  return API[name](c, token, ...args);
};

// 관리 계정이 사이트를 잠갔을 때도 되는 것: 읽기, 로그인·비밀번호, 각자의 북마크·보관함·알림·내 꾸미기, 관리 계정의 일.
// 나머지(글쓰기·수정·삭제·가입·구분·프로필·사이트 설정·플러그인 설정 등)는 막습니다. 플러그인 저장소에 쓰는 것도 막힘(plugins.js)
const LOCK_FREE = new Set([
  'apiPublic', 'apiPublicPost', 'apiLoginSalt', 'apiLogin', 'apiLogout', 'apiChangePassword', 'apiShowKey', 'apiGetRecover', 'apiSaveRecover', 'apiForgotPassword',
  'apiBootstrap', 'apiTimeline', 'apiPoll', 'apiThread', 'apiNotifications', 'apiUserPosts', 'apiImportCount',
  'apiHideNotification', 'apiClearNotifications', 'apiUnanswered', 'apiMentionDone', 'apiMentionDoneAll', 'apiBookmark', 'apiBookmarks', 'apiSaveThread', 'apiSaveThreadNote', 'apiSavedThreads', 'apiSavedIndex', 'apiSavedCopy', 'apiSaveThreadsBulk', 'apiUndoSaveThreadsBulk', 'apiSaveMyTheme',
  'apiGetNotify', 'apiSaveNotify', 'apiTestNotify', 'apiSavePush', 'apiDeletePush', 'apiSavePushPrefs',
  'apiGetBot', 'apiPlugins', 'apiPluginCatalog', 'apiPluginUpdates', 'apiPluginCall',
  'apiMediaInfo', 'apiGetHelper', 'apiHelperTicket', 'apiBackupInfo',
  ...Object.keys(ADMIN_API), 'apiAdminSite',
  'apiAppInfo', 'apiApps', 'apiAppRevoke',
]);

const MAX_BODY = 8 * 1024 * 1024;

/** 이 서버를 부를 수 있는 사이트인지. null이면 거절 */
function corsHeaders(req, env) {
  const origin = req.headers.get('Origin');
  // 주소 형식(http(s)://…)이 아닌 값은 무시합니다. 같은 주소에서 연 화면은 언제나 허용합니다
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim().replace(/\/+$/, '').toLowerCase()).filter(s => /^https?:\/\/[^\s/]+$/.test(s));
  if (!origin) return {};
  if (origin.toLowerCase() === new URL(req.url).origin.toLowerCase()) return {};
  if (allowed.length && !allowed.includes(origin.toLowerCase())) return null;
  return { 'Access-Control-Allow-Origin': allowed.length ? origin : '*', Vary: 'Origin' };
}

function json(obj, headers, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, headers || {}),
  });
}

async function rpc(req, env, ctx, cors) {
  let body;
  let text = '';
  try {
    const len = Number(req.headers.get('Content-Length') || 0);
    if (len > MAX_BODY) throw new Error('too big');
    text = await req.text();
    if (text.length > MAX_BODY) throw new Error('too big');
    // 무거운 일은 내용을 풀지 않고 그대로 작업용 Durable Object로 넘깁니다(이 Worker의 계산 시간 아끼기)
    const peek = text.slice(0, 80).match(/^\{\s*"fn"\s*:\s*"(\w+)"/);
    if (peek && Object.prototype.hasOwnProperty.call(HEAVY, peek[1])) {
      return json(await (SEARCH_FNS.has(peek[1]) ? searchStub(env) : jobStub(env)).rpc(text, req.url), cors);
    }
    body = JSON.parse(text);
  } catch (e) {
    return json({ ok: false, error: '요청 형식이 올바르지 않거나 너무 큽니다.' }, cors);
  }
  const name = body && body.fn;
  if (typeof name === 'string' && Object.prototype.hasOwnProperty.call(HEAVY, name)) return json(await (SEARCH_FNS.has(name) ? searchStub(env) : jobStub(env)).rpc(text, req.url), cors);
  const fn = typeof name === 'string' && Object.prototype.hasOwnProperty.call(API, name) ? API[name] : null;
  if (!fn || !Array.isArray(body.args) || body.args.length > 10) return json({ ok: false, error: '지원하지 않는 기능입니다: ' + String(name).slice(0, 40) }, cors);
  const c = makeCtx(req, env, ctx);
  try {
    let value;
    const run = async () => {
      if (!LOCK_FREE.has(name)) await assertOpen(env);
      await apps.appGate(c, name, body.args); // 앱 토큰이면 허락한 권한 안인지
      return fn(c, ...body.args);
    };
    try { value = await run(); } catch (e) {
      if (!isMissingTable(e)) throw e;
      await ensureSchema(env); // 설치 때 표 만들기가 빠졌으면 지금 만들고 한 번 더
      value = await run();
    }
    if (c.rev) ctx.waitUntil(afterWrite(c));
    return json({ ok: true, value: value === undefined ? null : value }, cors);
  } catch (e) {
    if (c.rev) ctx.waitUntil(afterWrite(c));
    return json({ ok: false, error: publicError(name, e) }, cors);
  }
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const cors = corsHeaders(req, env);
    if (cors === null) return new Response('이 사이트에서는 사용할 수 없습니다(ALLOWED_ORIGINS).', { status: 403 });
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: Object.assign({ 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-Token', 'Access-Control-Max-Age': '86400' }, cors) });
    }
    if (url.pathname === '/ws') {
      if ((req.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return new Response('websocket only', { status: 426 });
      return roomStub(env).fetch(req);
    }
    if (url.pathname === '/api' && req.method === 'POST') return rpc(req, env, ctx, cors);
    // 글에 붙인 사진(R2를 연결했을 때): 올리기·보기, 내보내기용 드라이브 사진 받아 오기
    if (url.pathname === '/media/upload' && req.method === 'POST') return mediaUpload(req, env, ctx, cors);
    if (url.pathname === '/media/proxy' && req.method === 'POST') return mediaProxy(req, env, ctx, cors);
    if (url.pathname.startsWith('/media/m/') && (req.method === 'GET' || req.method === 'HEAD')) return mediaGet(req, env, url.pathname.slice('/media/'.length));
    // 설치한 앱의 이름·아이콘(꾸미기의 사이트 이름·로고)
    if (url.pathname === '/app.webmanifest' && (req.method === 'GET' || req.method === 'HEAD')) return appManifest(env, ctx);
    const bi = url.pathname.match(/^\/brand-icon\/(any-192|any-512|maskable-512|apple-180|badge-96)\.png$/);
    if (bi && (req.method === 'GET' || req.method === 'HEAD')) return brandIconGet(req, env, bi[1]);
    if (req.method === 'GET' || req.method === 'HEAD') {
      // 공개 링크(SNS 미리보기를 위해 서버가 답하는 주소). 사람은 바로 사이트의 #/p/… 화면으로 넘어갑니다
      const sm = url.pathname.match(SHARE_PATH_RE);
      if (sm) return sharePage(req, env, ctx, sm[1]);
      // 코드 플러그인의 공개 파일(링크 미리보기 이미지 등)
      const fm = url.pathname.match(/^\/x\/([a-z0-9][a-z0-9-]{1,38}[a-z0-9])\/f\/([^/]{1,240})$/);
      if (fm) return pluginFileGet(req, env, fm[1], fm[2]);
    }
    if (req.method === 'POST' && url.pathname === '/share') return Response.redirect(new URL('/', url).toString(), 303); // 공유받기: 보통은 서비스 워커가 먼저 받음(아직 없으면 첫 화면으로)
    if (req.method === 'GET' && url.pathname === '/app/authorize') return appAuthorizePage();
    if (req.method === 'GET' && url.pathname === '/app/connected') return appConnectedPage();
    if (url.pathname === '/' && req.method === 'GET') return new Response('리치(lychee) 서버가 동작 중입니다.', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    return new Response('not found', { status: 404 });
  },

  /** 하루 한 번: 만료된 로그인·시도 기록 정리, 글에 붙지 않은 사진 정리(R2·기록된 드라이브 사진), (켜 두었으면) 드라이브에 통째 백업, 코드 플러그인의 정리(daily), 검색 색인 이어 넣기 */
  async scheduled(_event, env, ctx) {
    const now = Date.now();
    await batch(env, [
      q(env, 'DELETE FROM sessions WHERE expires_at < ?', now),
      q(env, 'DELETE FROM rate WHERE reset_at < ?', now),
      q(env, 'DELETE FROM app_codes WHERE expires_at < ?', now),
      q(env, 'DELETE FROM app_grants WHERE token_hash NOT IN (SELECT token_hash FROM sessions)'), // 비밀번호 변경 등으로 끊긴 앱
    ]);
    ctx.waitUntil(withSchema(env, () => q(env, 'DELETE FROM post_nonces WHERE created_at < ?', now - 60 * 86400e3).run()).catch(e => console.error('nonces', e)));
    ctx.waitUntil(cleanOrphans(env).catch(e => console.error('media cleanup', e)));
    ctx.waitUntil(jobStub(env).daily(String(env.SITE_URL || '')));
    ctx.waitUntil(searchStub(env).searchKick().catch(e => console.error('search kick', e))); // 검색 색인: 남은 예전 글을 오늘 몫만큼
    ctx.waitUntil(pluginsDaily(env).catch(e => console.error('plugins daily', e)));
  },
};
