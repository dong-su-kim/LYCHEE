/**
 * 두 사람의 역극 SNS — Google Apps Script 서버 코드
 *
 * 저장소: 이 스크립트가 붙어 있는 구글 시트 (Users / Posts / Sessions 시트)
 * 처음 한 번: 편집기에서 setup() 실행 → 배포 → 웹 앱
 * 자세한 순서는 README.md 참고
 */

// ───────────────────────────────── 설정 ─────────────────────────────────
// 여기 값을 바꾼 뒤에는 [배포 → 배포 관리 → 수정 → 새 버전]으로 다시 배포해야 반영됩니다.
const CONFIG = {
  SITE_TITLE: '리치 lite',
  INVITE_CODE: 'change-me',    // 가입 코드. 두 사람만 아는 값으로, 8자 이상 정하세요. 비우거나 'change-me' 그대로 두면 가입이 막혀요
  MAX_ACCOUNTS: 2,             // 만들 수 있는 계정 수 (0 = 제한 없음). 캐릭터 계정을 여럿 쓰려면 늘리세요
  MAX_POST_LENGTH: 5000,       // 글 한 개 최대 글자 수(10000까지). 암호화하면 길이가 늘어나서 시트 한 칸(5만 자)에 맞게 위에서 막습니다
  PAGE_SIZE: 40,               // 한 번에 불러오는 글 수
  POLL_MS: 2000,               // 새 글 확인 간격(창을 보고 있을 때). 2000 아래로는 줄이지 마세요
  POLL_HIDDEN_MS: 0,           // 다른 탭에 있거나 화면이 꺼졌을 때 간격. 0이면 확인을 멈췄다가 다시 볼 때 한 번만 확인
  SESSION_DAYS: 30,            // 로그인 유지 기간
  PW_ITERATIONS: 600000,       // 비밀번호 해시(PBKDF2-SHA256) 반복 횟수. 로그인이 너무 느리면 낮춰도 됩니다(최소 100000 권장)
  BACKUP_FOLDER_NAME: '역극 백업',
  IMAGE_FOLDER_NAME: '역극 이미지',
  AUTO_BACKUP_KEEP: 14,        // 자동 백업을 몇 개까지 남길지(넘는 것은 영구 삭제)
  MAX_AUS: 30,                 // 만들 수 있는 세계관(AU) 수
  PLUGIN_CATALOG: '',          // 플러그인 카탈로그(index.json) 주소. 비우면 설정 화면에서 넣을 수 있어요
  // Cloudflare Pages 같은 곳에 올린 사이트 주소(예: 'https://rp.example.com/').
  // 비워 두면 사이트의 config.js에 적은 주소를 씁니다. 주소가 정해지면 이 구글 주소는 새 주소로 안내만 합니다.
  SITE_URL: '',
};

const DEFAULT_COLORS = ['#c8456b', '#2f78b7', '#2b9468', '#b9800f', '#8456c2', '#1a8790', '#b4479a', '#5d6b7c'];

// ─────────────────────────────── 시트 구조 ───────────────────────────────
const SH = { USERS: 'Users', POSTS: 'Posts', SESSIONS: 'Sessions', ARCHIVE: 'Archive', AUS: 'Aus', MARKS: 'Marks', NPCS: 'Npcs', SCHED: 'Sched', ILIKES: 'ImportLikes', SEARCH: 'Search' };
const COLS = {
  Users: ['id', 'handle', 'displayName', 'bio', 'avatarUrl', 'headerUrl', 'color', 'pwHash', 'salt', 'createdAt', 'updatedAt', 'fields'],
  // au: 세계관 번호(비어 있으면 기본). 타래 안의 글은 모두 같은 값입니다
  // cw: 내용 경고 문구(암호문). pub: 공개 링크 상태(빈칸·0 = 없음, 양수 = 켜짐(링크 버전), 음수 = 꺼짐)
  // likes: 마음을 찍은 멤버(,1,2,). npc: NPC로 올린 글(함께 쓰는 NPC 번호, 이번 글만 쓴 이름이면 -1. userId는 쓴 멤버 그대로)
  // npcEnc: 이번 글만 쓴 NPC 이름·이미지·색(암호문). npcTo: NPC 때문에 알림을 받는 멤버(그 멤버에게만 보임). event: 타래 첫 글의 장소·날짜(암호문)
  Posts: ['id', 'userId', 'content', 'createdAt', 'replyToId', 'rootId', 'mentions', 'editedAt', 'deleted', 'au', 'cw', 'pub', 'likes', 'npc', 'npcEnc', 'npcTo', 'event'],
  Sessions: ['tokenHash', 'userId', 'createdAt', 'expiresAt'],
  // 마스토돈에서 가져온 글. 앞 9칸은 Posts와 같습니다.
  // sourceUri·sourceReplyUri·sourceMentions는 원래 주소 대신 키로 만든 HMAC 값(같은 주소끼리만 맞춰 볼 수 있음),
  // sourceEnc는 원래 주소를 암호화한 값입니다
  Archive: ['id', 'userId', 'content', 'createdAt', 'replyToId', 'rootId', 'mentions', 'editedAt', 'deleted',
    'sourceUri', 'sourceReplyUri', 'sourceMentions', 'visibility', 'sourceEnc', 'au', 'cw', 'pub', 'likes', 'event'],
  // 세계관(AU). 번호 = 행 번호 - 1. name·profiles(사람별 이름·사진·색 JSON)는 암호문
  Aus: ['id', 'name', 'profiles', 'createdBy', 'createdAt', 'updatedAt', 'deleted', 'view'],
  // 사람별 표시. kind: 'bm' = 북마크, 'hide' = 알림창에서 삭제한 알림(글은 그대로), 'done' = 답하지 않은 멘션에서 뺀 것,
  // 'ilike' = 마스토돈 좋아요 중 아직 가져오지 않은 글(postId 칸에 원래 주소의 HMAC)
  Marks: ['userId', 'postId', 'kind', 'createdAt'],
  // NPC 목록(멤버 모두가 함께 씀). data: 이름·이미지·색·소개(암호문). au가 0이 아니면 그 구분의 글에서만
  Npcs: ['id', 'au', 'handle', 'data', 'createdBy', 'createdAt', 'updatedAt', 'deleted'],
  // 예약 글. data: 본문·CW·NPC·장소·날짜(암호문). state: wait · busy · fail
  Sched: ['id', 'userId', 'at', 'replyTo', 'au', 'data', 'createdAt', 'updatedAt', 'state', 'error'],
  // 마스토돈 좋아요(likes.json) 중 아직 가져오지 않은 글(상대가 나중에 가져올 글). sourceUri는 원래 주소의 HMAC
  ImportLikes: ['userId', 'sourceUri'],
  // 글 검색 색인. 행 번호가 Posts·Archive의 행 번호와 같습니다(posts 칸은 Posts의 그 행, archive 칸은 Archive의 그 행).
  // 글 내용 대신 '두 글자 조각을 사이트 키로 바꾼 6글자 기호'를 공백으로 이어 둡니다(원문은 남지 않음)
  Search: ['posts', 'archive'],
};
const UI = colIndex_(COLS.Users);
const PI = colIndex_(COLS.Posts);
const AI = colIndex_(COLS.Archive);
const AUI = colIndex_(COLS.Aus);
const NI = colIndex_(COLS.Npcs);
const SI = colIndex_(COLS.Sched);
const SCHEMA_V = '8'; // 2: 세계관(au) 칸, 3: 내용 경고(cw)·공개 링크(pub) 칸, 4: 세계관 보기 방식(view: 'chat'이면 채팅 형식), 5: 예전에 지운 글의 내용 비우기, 6: 프로필 항목(Users의 fields) 칸, 7: 쓰지 않는 빈 열 정리, 8: 마음(likes)·NPC(npc·npcEnc·npcTo)·장소·날짜(event) 칸
const CW_MAX = 100;           // 사이트에서 쓰는 CW 문구 최대 글자 수
const CW_IMPORT_MAX = 500;    // 마스토돈에서 가져온 CW
// 가져온 글 번호는 1000001부터 (Archive 시트 행 번호 + 999999). 사이트 글 번호와 겹치지 않습니다
const ARCHIVE_BASE = 1000000;
const IMPORT_MAX_LENGTH = 10000;
const CELL_MAX = 49000; // 시트 한 칸 최대 5만 자 — 암호문이 이보다 길면 저장이 통째로 실패합니다

/** 암호문이 시트 한 칸에 들어가도록 글을 줄입니다(이모지가 많은 아주 긴 글만 해당) */
function fitEnc_(text, ad) {
  let t = String(text || '');
  let c = enc_(t, ad);
  while (c.length > CELL_MAX && t.length > 0) {
    t = t.slice(0, Math.floor(t.length * 0.9));
    c = enc_(t, ad);
  }
  return { text: t, enc: c };
}
const HANDLE_RE = /^[A-Za-z0-9_]{2,20}$/;
const MENTION_RE = /(^|[^A-Za-z0-9_])@([A-Za-z0-9_]{2,20})/g;

function colIndex_(cols) {
  const o = {};
  cols.forEach(function (c, i) { o[c] = i; });
  return o;
}

// ─────────────────────────────── 웹 앱 진입 ───────────────────────────────
function doGet(e) {
  // 공유 링크(…/exec?post=번호)로 들어오면 로그인 뒤 그 글을 엽니다
  const post = e && e.parameter ? Math.max(0, Math.floor(Number(e.parameter.post) || 0)) : 0;
  const pubRef = e && e.parameter && /^\d{1,9}-[A-Za-z0-9_-]{16,40}$/.test(String(e.parameter.p || '')) ? String(e.parameter.p) : '';
  const site = siteUrl_();
  if (site) return movedPage_(site, post, pubRef);
  const t = HtmlService.createTemplateFromFile('Index');
  const theme = readTheme_();
  const cfg = publicConfig_();
  if (post) cfg.openPost = post;
  if (pubRef) cfg.publicRef = pubRef;
  t.cfgJson = JSON.stringify(cfg).replace(/</g, '\\u003c');
  t.themeJson = JSON.stringify({ theme: theme, v: themeV_() }).replace(/</g, '\\u003c');
  t.siteTitle = theme.siteTitle || CONFIG.SITE_TITLE;
  const out = t.evaluate()
    .setTitle(theme.siteTitle || CONFIG.SITE_TITLE)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    // 홈 화면에 추가했을 때 주소창 없이 앱처럼 열리게
    .addMetaTag('apple-mobile-web-app-capable', 'yes')
    .addMetaTag('mobile-web-app-capable', 'yes');
  if (theme.logoUrl) {
    try { out.setFaviconUrl(theme.logoUrl); } catch (e) { /* 아이콘으로 쓸 수 없는 주소면 기본 아이콘 */ }
  }
  return out;
}

function appUrl_() {
  try { return ScriptApp.getService().getUrl() || ''; } catch (e) { return ''; }
}

/** 사이트 주소 형식 맞추기: https://도메인/ (경로 없이). 아니면 '' */
function normSite_(v) {
  v = String(v || '').trim();
  if (v.length > 200 || !/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?\/?$/i.test(v)) return '';
  return v.replace(/\/?$/, '/').toLowerCase();
}
/** 따로 올린 사이트 주소(https). 공유 링크·알림·예전 주소 안내에 씁니다. 없으면 '' */
function siteUrl_() {
  return normSite_(CONFIG.SITE_URL || props_().getProperty('SITE_URL'));
}
/** 알림에 넣을 주소: 따로 올린 사이트가 있으면 그 글로 바로 가는 주소 */
function linkUrl_(postId) {
  const site = siteUrl_();
  return site ? site + (postId ? '#/post/' + postId : '') : appUrl_();
}

/** 사이트를 옮긴 뒤 예전 구글 주소로 들어오면 새 주소를 알려 줍니다 */
function movedPage_(site, post, pubRef) {
  const target = site + (pubRef ? '#/p/' + pubRef : post ? '#/post/' + post : '');
  const e = function (v) { return String(v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  const title = siteName_();
  return HtmlService.createHtmlOutput('<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><base target="_top">' +
    '<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.6 system-ui,sans-serif;background:#f6f4fb;color:#22202b}' +
    'main{max-width:420px;padding:32px 24px;text-align:center}a{display:inline-block;margin-top:14px;padding:12px 20px;border-radius:10px;' +
    'background:#4b3f9c;color:#fff;text-decoration:none;font-weight:600}small{color:#6b6880}</style></head><body><main>' +
    '<h1 style="font-size:22px;margin:0 0 8px">' + e(title) + '</h1><p>사이트 주소가 변경되었습니다.</p>' +
    '<a href="' + e(target) + '" target="_top">' + e(site.replace(/^https:\/\//, '').replace(/\/$/, '')) + (post || pubRef ? '에서 그 글 열기' : ' 열기') + '</a>' +
    '<p><small>홈 화면에 추가했다면 새 주소로 다시 추가해 주세요.</small></p></main></body></html>')
    .setTitle(title)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/**
 * 따로 올린 사이트(Cloudflare Pages 등)가 부르는 창구. 본문: {"fn":"apiLogin","args":[...]}
 * text/plain으로 받아서 브라우저의 사전 확인(CORS preflight) 없이 다른 주소에서도 부를 수 있습니다.
 * 부를 수 있는 함수는 아래 목록뿐입니다.
 */
function apiTable_() {
  return {
    apiPublic: apiPublic, apiSignup: apiSignup, apiLogin: apiLogin, apiLogout: apiLogout,
    apiChangePassword: apiChangePassword, apiUpdateProfile: apiUpdateProfile, apiUploadImage: apiUploadImage,
    apiBootstrap: apiBootstrap, apiTimeline: apiTimeline, apiPoll: apiPoll, apiCreatePost: apiCreatePost,
    apiEditPost: apiEditPost, apiDeletePost: apiDeletePost, apiThread: apiThread, apiNotifications: apiNotifications,
    apiUserPosts: apiUserPosts, apiHideNotification: apiHideNotification, apiClearNotifications: apiClearNotifications, apiSearch: apiSearch,
    apiBookmark: apiBookmark, apiBookmarks: apiBookmarks, apiPinPost: apiPinPost, apiExport: apiExport, apiSaveBackupFile: apiSaveBackupFile, apiDriveBackup: apiDriveBackup,
    apiImportMastodon: apiImportMastodon, apiImportFinish: apiImportFinish, apiArchive: apiArchive,
    apiClearMyImport: apiClearMyImport, apiSaveTheme: apiSaveTheme, apiSaveMyTheme: apiSaveMyTheme, apiGetNotify: apiGetNotify,
    apiSaveNotify: apiSaveNotify, apiTestNotify: apiTestNotify, apiSavePush: apiSavePush, apiDeletePush: apiDeletePush, apiSavePushPrefs: apiSavePushPrefs,
    apiSaveAu: apiSaveAu, apiDeleteAu: apiDeleteAu, apiSaveAuProfile: apiSaveAuProfile, apiSetThreadAu: apiSetThreadAu,
    apiSaveSiteUrl: apiSaveSiteUrl, apiSetPublic: apiSetPublic, apiPublicPost: apiPublicPost,
    apiGetBot: apiGetBot, apiSaveBot: apiSaveBot, apiPlugins: apiPlugins, apiPluginInstall: apiPluginInstall,
    apiPluginRefresh: apiPluginRefresh, apiPluginSet: apiPluginSet, apiPluginRemove: apiPluginRemove,
    apiPluginCatalog: apiPluginCatalog, apiPluginSetCatalog: apiPluginSetCatalog, apiPluginSetCatalogs: apiPluginSetCatalogs, apiPluginUpdates: apiPluginUpdates,
    apiLogoImage: apiLogoImage, apiSetBrandIcons: apiSetBrandIcons,
    apiLike: apiLike, apiUnanswered: apiUnanswered, apiMentionDone: apiMentionDone, apiMentionDoneAll: apiMentionDoneAll,
    apiImportLikes: apiImportLikes, apiSaveNpc: apiSaveNpc, apiDeleteNpc: apiDeleteNpc,
    apiSchedulePost: apiSchedulePost, apiScheduled: apiScheduled, apiEditScheduled: apiEditScheduled,
    apiCancelScheduled: apiCancelScheduled, apiPublishScheduled: apiPublishScheduled,
  };
}
function doPost(e) {
  let out;
  try {
    const body = e && e.postData ? String(e.postData.contents || '') : '';
    if (!body || body.length > 30 * 1024 * 1024) throw new Error('요청이 비어 있거나 너무 큽니다.');
    let req;
    try { req = JSON.parse(body); } catch (x) { throw new Error('요청 형식이 맞지 않습니다.'); }
    const fn = apiTable_()[String(req && req.fn)];
    if (typeof fn !== 'function' || !Object.prototype.hasOwnProperty.call(apiTable_(), String(req.fn))) {
      throw new Error('알 수 없는 요청입니다.');
    }
    const value = fn.apply(null, Array.isArray(req.args) ? req.args.slice(0, 10) : []);
    out = { ok: true, value: value === undefined ? null : value };
  } catch (err) {
    const msg = String((err && err.message) || err || '');
    if (/[가-힣]/.test(msg)) out = { ok: false, error: msg };
    else {
      // 내부 오류 문구는 화면에 보내지 않고 Apps Script '실행' 기록에만 남깁니다
      console.error(err && err.stack ? err.stack : msg);
      out = { ok: false, error: '서버에서 문제가 발생했습니다. 잠시 후 다시 시도하고, 계속되면 사이트 관리자가 Apps Script의 실행 기록을 확인해 주세요.' };
    }
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/** 로그인 전 화면(따로 올린 사이트)에 필요한 설정과 꾸미기 */
function apiPublic() {
  return { cfg: publicConfig_(), theme: readTheme_(), themeV: themeV_() };
}
function siteName_() { return readTheme_().siteTitle || CONFIG.SITE_TITLE; }

function include(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

/** CONFIG.MAX_POST_LENGTH를 1만 자 안으로(암호문이 시트 한 칸에 들어가도록) */
function postMax_() { return Math.max(100, Math.min(10000, Number(CONFIG.MAX_POST_LENGTH) || 1000)); }

function publicConfig_() {
  return {
    title: CONFIG.SITE_TITLE,
    maxPost: postMax_(),
    pageSize: CONFIG.PAGE_SIZE,
    pollMs: CONFIG.POLL_MS,
    pollHiddenMs: CONFIG.POLL_HIDDEN_MS,
    needInvite: true, // 가입 코드는 늘 필요(없거나 약하면 가입이 막힘)
    maxAccounts: CONFIG.MAX_ACCOUNTS,
    colors: DEFAULT_COLORS,
    importMax: IMPORT_MAX_LENGTH,
    archiveBase: ARCHIVE_BASE,
    appUrl: siteUrl_() || appUrl_(),
    siteUrl: siteUrl_(),
    gasUrl: appUrl_(),
    siteFixed: !!CONFIG.SITE_URL,
    maxAus: CONFIG.MAX_AUS,
    bot: true,      // 자동봇 있음
    plugins: true,  // 설정형 플러그인 있음(코드 플러그인은 리치 GitHub판 전용)
    likes: true,      // 마음
    unanswered: true, // 답하지 않은 멘션(대기열)
    npc: true,        // NPC로 글 올리기
    postEvent: true,  // 타래 첫 글의 장소·날짜
    schedule: true,   // 예약 글
    search: true,     // 글 검색(검색 색인 시트)
    edition: 'lite',
  };
}

// ─────────────────────────────── 최초 설치 ───────────────────────────────
/**
 * 관리용 함수는 웹 앱 방문자가 google.script.run 으로 부를 수 없도록 막습니다.
 * 편집기·시트 메뉴에서 시트 주인이 실행할 때만 통과합니다.
 */
function assertOwner_() {
  let active = '';
  let owner = '';
  try { active = Session.getActiveUser().getEmail(); } catch (e) { /* noop */ }
  try { owner = Session.getEffectiveUser().getEmail(); } catch (e) { /* noop */ }
  if (!active || active !== owner) {
    throw new Error('관리 기능은 시트 주인이 편집기나 시트 메뉴에서만 실행할 수 있습니다.');
  }
}

/** 편집기에서 한 번 실행하세요. 시트를 만들고 권한을 승인받습니다. */
function setup() {
  assertOwner_();
  let ss = null;
  try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) { /* 단독 스크립트 */ }
  if (!ss) ss = SpreadsheetApp.create(CONFIG.SITE_TITLE + ' DB');
  PropertiesService.getScriptProperties().setProperty('SS_ID', ss.getId());

  Object.keys(COLS).forEach(function (name) {
    let sh = ss.getSheetByName(name);
    if (!sh && (name === SH.MARKS || name === SH.NPCS || name === SH.SCHED || name === SH.ILIKES || name === SH.SEARCH)) return; // 북마크·알림 삭제, NPC, 예약 글, 검색 색인은 처음 쓸 때 만듭니다
    if (!sh) sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, COLS[name].length).setValues([COLS[name]]).setFontWeight('bold');
    sh.setFrozenRows(1);
    trimColumns_(sh, COLS[name].length);
  });
  // 비어 있는 기본 시트(시트1 / Sheet1) 정리
  ss.getSheets().forEach(function (sh) {
    if (!COLS[sh.getName()] && sh.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(sh);
  });
  PropertiesService.getScriptProperties().setProperty('SCHEMA_V', SCHEMA_V);
  // 드라이브 권한도 지금 승인받아 둡니다
  DriveApp.getRootFolder();
  // 암호화 키를 만들고(이미 있으면 그대로), 평문으로 남은 내용이 있으면 암호화합니다
  ensureEncrypted_();

  Logger.log('준비 완료: ' + ss.getUrl());
  Logger.log(inviteIssue_(CONFIG.INVITE_CODE) || ('가입 코드: ' + CONFIG.INVITE_CODE));
  Logger.log('암호화 키는 시트 메뉴 [역극 관리 → 암호화 키 보기]에서 확인해 따로 보관하세요.');
}

// ─────────────────────────────── 공통 도우미 ───────────────────────────────
let SS_CACHE_ = null;
function ss_() {
  if (SS_CACHE_) return SS_CACHE_;
  let ss = null;
  try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) { /* noop */ }
  if (!ss) {
    const id = PropertiesService.getScriptProperties().getProperty('SS_ID');
    if (!id) throw new Error('시트가 준비되지 않았습니다. 편집기에서 setup()을 먼저 실행하세요.');
    ss = SpreadsheetApp.openById(id);
  }
  SS_CACHE_ = ss;
  return ss;
}

function sh_(name) {
  const sh = ss_().getSheetByName(name);
  if (!sh) throw new Error("'" + name + "' 시트가 없습니다. 편집기에서 setup()을 실행하세요.");
  return sh;
}

function ensureSheet_(name) {
  const ss = ss_();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, COLS[name].length).setValues([COLS[name]]).setFontWeight('bold');
    sh.setFrozenRows(1);
    trimColumns_(sh, COLS[name].length);
  }
  return sh;
}

/**
 * 새 시트는 26열로 만들어지지만 이 사이트는 12~17열만 씁니다. 빈 열도 스프레드시트 셀 한도에 들어가므로
 * 쓰는 열 뒤의 빈 열을 지웁니다(내용이 있는 열은 건드리지 않음). 백업 사본도 그만큼 작아집니다.
 */
function trimColumns_(sh, need) {
  const keep = Math.max(need, sh.getLastColumn());
  if (sh.getMaxColumns() > keep) sh.deleteColumns(keep + 1, sh.getMaxColumns() - keep);
}
function archiveSheet_() { return ss_().getSheetByName(SH.ARCHIVE); }

/** 이전 버전 시트에 새 칸(세계관)의 머리글을 붙이고 세계관 시트를 만듭니다. 한 번만 돕니다 */
function ensureSchema_() {
  if (props_().getProperty('SCHEMA_V') === SCHEMA_V) return;
  withLock_(function () {
    if (props_().getProperty('SCHEMA_V') === SCHEMA_V) return;
    [SH.USERS, SH.POSTS, SH.ARCHIVE, SH.AUS, SH.SESSIONS, SH.MARKS].forEach(function (name) {
      const sh = name === SH.AUS ? ensureSheet_(name) : ss_().getSheetByName(name);
      if (!sh) return;
      const need = COLS[name].length;
      if (sh.getMaxColumns() < need) sh.insertColumnsAfter(sh.getMaxColumns(), need - sh.getMaxColumns());
      sh.getRange(1, 1, 1, need).setValues([COLS[name]]).setFontWeight('bold');
      trimColumns_(sh, need);
    });
    scrubDeleted_(); // 이전 버전에서 지운 글은 내용이 남아 있었으므로 한 번 비웁니다
    props_().setProperty('SCHEMA_V', SCHEMA_V);
  });
}

/**
 * 업데이트 직후 열려 있던 화면이 첫 화면(apiBootstrap)을 거치지 않고 새 글 확인·글 올리기를 부를 때를 위해
 * 새 칸이 붙었는지 캐시로 가볍게 확인합니다(설정값은 읽지 않음)
 */
function schemaReady_() {
  const c = cache_();
  if (c.get('schema_v') === SCHEMA_V) return;
  ensureSchema_();
  c.put('schema_v', SCHEMA_V, 21600);
}
function cache_() { return CacheService.getScriptCache(); }
// ── 설정값(Script Properties) ──
// 한 번 실행하는 동안 설정값은 한꺼번에 읽어 두고 씁니다(하나씩 읽으면 그때마다 구글 서버를 다녀옵니다).
// 잠금을 잡는 순간 새로 읽으므로, 두 사람이 동시에 고치는 값(바뀐 글 번호 REV·CHANGELOG, 알림 구독 등)은
// 잠금 안에서는 언제나 그때의 값입니다. 이 실행에서 쓴 값은 읽어 둔 것에도 바로 반영합니다.
let PROPS_SNAP_ = null;
function prop_(key) {
  if (!PROPS_SNAP_) PROPS_SNAP_ = PropertiesService.getScriptProperties().getProperties() || {};
  const v = PROPS_SNAP_[key];
  return v == null ? null : String(v);
}
function props_() {
  const real = PropertiesService.getScriptProperties();
  const w = {
    getProperty: function (k) { return prop_(k); },
    getProperties: function () { return real.getProperties(); },
    setProperty: function (k, v) { real.setProperty(k, v); if (PROPS_SNAP_) PROPS_SNAP_[k] = String(v); return w; },
    setProperties: function (o) {
      real.setProperties(o);
      if (PROPS_SNAP_) Object.keys(o).forEach(function (k) { PROPS_SNAP_[k] = String(o[k]); });
      return w;
    },
    deleteProperty: function (k) { real.deleteProperty(k); if (PROPS_SNAP_) delete PROPS_SNAP_[k]; return w; },
  };
  return w;
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('다른 작업을 처리하는 중입니다. 잠시 후 다시 시도하세요.');
  PROPS_SNAP_ = null; // 잠금 안에서는 다른 실행이 고친 값까지 새로 읽습니다
  try {
    return fn();
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}

/** 시트에 문자열을 그대로 저장(=, +, 숫자, 날짜처럼 보이는 글도 해석하지 않음) */
function txt_(v) {
  v = v == null ? '' : String(v);
  return v === '' ? '' : "'" + v;
}
function str_(v) { return v == null ? '' : String(v); }

function ensureRows_(sh, row) {
  const max = sh.getMaxRows();
  if (row > max) sh.insertRowsAfter(max, Math.max(500, row - max));
}

function findRows_(sheetName, colName, text, entireCell) {
  const sh = ss_().getSheetByName(sheetName);
  if (!sh) return [];
  const last = sh.getLastRow();
  if (last < 2) return [];
  const col = COLS[sheetName].indexOf(colName) + 1;
  return sh.getRange(2, col, last - 1, 1)
    .createTextFinder(text)
    .matchEntireCell(!!entireCell)
    .findAll()
    .map(function (r) { return r.getRow(); })
    .sort(function (a, b) { return a - b; });
}

/**
 * 시도 한 번을 먼저 세고, 정해진 시간(windowSec) 안에 max번을 넘으면 막습니다.
 * 잠금 안에서 세기 때문에 동시에 여러 요청이 와도 정확히 셉니다. 시간 창은 첫 시도부터 고정이라
 * 계속 시도해도 막히는 시간이 늘어나지 않습니다.
 */
function takeRate_(key, max, windowSec) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('다른 작업을 처리하는 중입니다. 잠시 후 다시 시도하세요.');
  let n;
  try {
    const c = cache_();
    const now = Date.now();
    const cur = String(c.get('rl_' + key) || '').split(':');
    let reset = Number(cur[1]) || 0;
    n = reset > now ? (Number(cur[0]) || 0) + 1 : 1;
    if (reset <= now) reset = now + windowSec * 1000;
    c.put('rl_' + key, n + ':' + reset, Math.max(1, Math.ceil((reset - now) / 1000)));
  } finally {
    lock.releaseLock();
  }
  if (n > max) throw new Error('시도가 너무 많습니다. 잠시 후 다시 시도하세요.');
}
function clearRate_(key) { cache_().remove('rl_' + key); }

/** 가입 코드가 비었거나 예시값·너무 짧으면 가입을 막습니다(주소를 알게 된 모르는 사람이 먼저 가입하지 못하게). 문제 없으면 '' */
function inviteIssue_(code) {
  code = String(code == null ? '' : code).trim();
  const where = 'Apps Script의 Code.gs 맨 위 CONFIG에서 INVITE_CODE를 8자 이상, 두 사람만 아는 값으로 변경하고 새 버전으로 배포해 주세요.';
  if (!code) return '가입 코드(INVITE_CODE)가 비어 있어 가입을 막아 두었습니다. ' + where;
  const weak = ['change-me', 'changeme', 'change_me', 'invite', 'password', '12345678', 'qwerty12'];
  if (code.length < 8 || weak.indexOf(code.toLowerCase()) >= 0) return '가입 코드(INVITE_CODE)가 예시값(change-me)이거나 너무 짧아 가입을 막아 두었습니다. ' + where;
  return '';
}

/** 알림 미리보기용: 굵게(**글자**)·기울임(__글자__) 기호 빼기(화면 표시 규칙과 같은 조건) */
function plainEm_(t) {
  return String(t || '')
    .replace(/\*\*(?=\S)((?:[^\n*]|\*(?!\*)|\n(?![ \t]*\n))*?[^\s*])\*\*/g, '$1')
    .replace(/(^|[^A-Za-z0-9_/@.=?&#:%~-])__(?=\S)((?:[^\n_]|_(?!_)|\n(?![ \t]*\n))*?[^\s_])__(?![A-Za-z0-9_])/g, '$1$2');
}

// ─────────────────────────────── 문자열 검사 ───────────────────────────────
function cleanLine_(v, max, label) {
  v = String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim();
  if (v.length > max) throw new Error(label + '은(는) ' + max + '자까지 작성할 수 있습니다.');
  return v;
}

// 프로필 항목: 자기소개 아래 라벨·내용 칸(마스토돈의 프로필 메타데이터)
const FIELDS_MAX = 3, FIELD_NAME_MAX = 20, FIELD_VALUE_MAX = 100;
/** 화면에서 받은 프로필 항목을 다듬습니다. 둘 다 빈 줄은 버리고, 한쪽만 있으면 오류 */
function cleanFields_(list) {
  if (list == null || list === '') return [];
  if (!Array.isArray(list) || list.length > 10) throw new Error('프로필 항목 형식이 올바르지 않습니다.');
  const out = [];
  list.forEach(function (f) {
    f = f && typeof f === 'object' ? f : {};
    const name = cleanLine_(f.name, FIELD_NAME_MAX, '프로필 항목의 라벨');
    const value = cleanLine_(f.value, FIELD_VALUE_MAX, '프로필 항목의 내용');
    if (!name && !value) return;
    if (!name || !value) throw new Error('프로필 항목은 라벨과 내용을 모두 입력해 주세요.');
    out.push({ name: name, value: value });
  });
  if (out.length > FIELDS_MAX) throw new Error('프로필 항목은 ' + FIELDS_MAX + '개까지 추가할 수 있습니다.');
  return out;
}
/** 저장된 값(JSON)을 화면에 보낼 모양으로. 깨진 값은 빈 목록 */
function parseFields_(json) {
  try {
    const v = JSON.parse(json || '[]');
    if (!Array.isArray(v)) return [];
    return v.filter(function (f) { return f && typeof f.name === 'string' && typeof f.value === 'string' && f.name && f.value; })
      .slice(0, FIELDS_MAX)
      .map(function (f) { return { name: f.name.slice(0, FIELD_NAME_MAX), value: f.value.slice(0, FIELD_VALUE_MAX) }; });
  } catch (e) { return []; }
}

function cleanText_(v, max, label) {
  v = String(v == null ? '' : v)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/^\n+/, '')
    .replace(/\s+$/, '');
  if (v.length > max) throw new Error(label + '은(는) ' + max + '자까지 작성할 수 있습니다. (현재 ' + v.length + '자)');
  return v;
}

function cleanUrl_(v) {
  v = String(v == null ? '' : v).trim();
  if (!v) return '';
  const drive = v.match(/^https:\/\/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=)([\w-]{10,})/);
  if (drive) v = 'https://lh3.googleusercontent.com/d/' + drive[1];
  if (!/^https:\/\/[^\s"'<>]+$/i.test(v) || v.length > 600) {
    throw new Error('이미지 주소는 https://로 시작해야 합니다.');
  }
  return v;
}

function cleanColor_(v) {
  v = String(v == null ? '' : v).trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(v) ? v : '';
}

// ─────────────────────────────── 암호화 도구 ───────────────────────────────
// Apps Script에는 대칭키 암호가 없어 표준 알고리즘을 그대로 구현했습니다.
// SHA-256(FIPS 180-4), HMAC(RFC 2104), PBKDF2(RFC 8018), AES-256(FIPS 197) CTR 모드.
// Node의 crypto 모듈과 같은 결과가 나오는지 대조 검증했습니다.

const SHA256_K_ = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const SHA256_IV_ = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);

/** state(8워드)에 블록 W[0..15]를 압축해 out(8워드)에 씁니다. W는 64칸짜리 작업 배열 */
function sha256Compress_(state, W, out) {
  for (let i = 16; i < 64; i++) {
    const a = W[i - 15], b = W[i - 2];
    const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
    const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
    W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
  }
  let a = state[0], b = state[1], c = state[2], d = state[3], e = state[4], f = state[5], g = state[6], h = state[7];
  for (let i = 0; i < 64; i++) {
    const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const t1 = (h + S1 + ((e & f) ^ (~e & g)) + SHA256_K_[i] + W[i]) | 0;
    const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
  }
  out[0] = (state[0] + a) | 0; out[1] = (state[1] + b) | 0; out[2] = (state[2] + c) | 0; out[3] = (state[3] + d) | 0;
  out[4] = (state[4] + e) | 0; out[5] = (state[5] + f) | 0; out[6] = (state[6] + g) | 0; out[7] = (state[7] + h) | 0;
}

function wordsToBytes_(w) {
  const out = new Uint8Array(w.length * 4);
  for (let i = 0; i < w.length; i++) {
    out[i * 4] = w[i] >>> 24; out[i * 4 + 1] = w[i] >>> 16; out[i * 4 + 2] = w[i] >>> 8; out[i * 4 + 3] = w[i];
  }
  return out;
}

/** bytes를 이어 붙인 상태(prefix 블록 수 포함)에서 SHA-256. startState/prefixLen은 HMAC용 */
function sha256Bytes_(bytes, startState, prefixLen) {
  const state = new Int32Array(startState || SHA256_IV_);
  const W = new Int32Array(64);
  const total = (prefixLen || 0) + bytes.length;
  const padded = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(padded);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const bits = total * 8;
  buf[padded - 4] = bits >>> 24; buf[padded - 3] = bits >>> 16; buf[padded - 2] = bits >>> 8; buf[padded - 1] = bits;
  buf[padded - 5] = Math.floor(bits / 4294967296) & 0xff;
  for (let o = 0; o < padded; o += 64) {
    for (let i = 0; i < 16; i++) {
      const p = o + i * 4;
      W[i] = (buf[p] << 24) | (buf[p + 1] << 16) | (buf[p + 2] << 8) | buf[p + 3];
    }
    sha256Compress_(state, W, state);
  }
  return wordsToBytes_(state);
}

function hmacPads_(key) {
  if (key.length > 64) key = sha256Bytes_(key);
  const W = new Int32Array(64);
  const inner = new Int32Array(8), outer = new Int32Array(8);
  const block = new Uint8Array(64);
  [[0x36, inner], [0x5c, outer]].forEach(function (pair) {
    block.fill(pair[0]);
    for (let i = 0; i < key.length; i++) block[i] = key[i] ^ pair[0];
    for (let i = 0; i < 16; i++) W[i] = (block[i * 4] << 24) | (block[i * 4 + 1] << 16) | (block[i * 4 + 2] << 8) | block[i * 4 + 3];
    sha256Compress_(SHA256_IV_, W, pair[1]);
  });
  return { inner: inner, outer: outer };
}

function hmacSha256_(key, msg) {
  const pads = hmacPads_(key);
  const ih = sha256Bytes_(msg, pads.inner, 64);
  return sha256Bytes_(ih, pads.outer, 64);
}

/** PBKDF2-HMAC-SHA256, 32바이트. 반복 한 번에 압축 두 번만 하도록 최적화 */
function pbkdf2Sha256_(password, salt, iterations) {
  const pads = hmacPads_(password);
  const first = new Uint8Array(salt.length + 4);
  first.set(salt);
  first[salt.length + 3] = 1;
  let u = hmacSha256_(password, first);
  const U = new Int32Array(8), T = new Int32Array(8), tmp = new Int32Array(8);
  for (let i = 0; i < 8; i++) {
    U[i] = (u[i * 4] << 24) | (u[i * 4 + 1] << 16) | (u[i * 4 + 2] << 8) | u[i * 4 + 3];
    T[i] = U[i];
  }
  const W = new Int32Array(64);
  for (let n = 1; n < iterations; n++) {
    // 안쪽: 키 블록(64) + U(32) → 길이 96바이트
    for (let i = 0; i < 8; i++) W[i] = U[i];
    W[8] = 0x80000000; W[9] = 0; W[10] = 0; W[11] = 0; W[12] = 0; W[13] = 0; W[14] = 0; W[15] = 768;
    sha256Compress_(pads.inner, W, tmp);
    for (let i = 0; i < 8; i++) W[i] = tmp[i];
    W[8] = 0x80000000; W[9] = 0; W[10] = 0; W[11] = 0; W[12] = 0; W[13] = 0; W[14] = 0; W[15] = 768;
    sha256Compress_(pads.outer, W, U);
    for (let i = 0; i < 8; i++) T[i] ^= U[i];
  }
  return wordsToBytes_(T);
}

// AES-256 (암호화 방향만 씁니다: CTR 모드는 복호화에도 암호화 함수를 씁니다)
const AES_ = (function () {
  const S = new Uint8Array(256);
  const T0 = new Uint32Array(256), T1 = new Uint32Array(256), T2 = new Uint32Array(256), T3 = new Uint32Array(256);
  const rotl8 = function (x, s) { return ((x << s) | (x >>> (8 - s))) & 0xff; };
  let p = 1, q = 1;
  do {
    p = p ^ ((p << 1) & 0xff) ^ (p & 0x80 ? 0x1b : 0);
    q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 0xff;
    if (q & 0x80) q ^= 0x09;
    S[p] = (q ^ rotl8(q, 1) ^ rotl8(q, 2) ^ rotl8(q, 3) ^ rotl8(q, 4) ^ 0x63) & 0xff;
  } while (p !== 1);
  S[0] = 0x63;
  for (let x = 0; x < 256; x++) {
    const s = S[x];
    const s2 = ((s << 1) ^ (s & 0x80 ? 0x1b : 0)) & 0xff;
    const s3 = s2 ^ s;
    const t = ((s2 << 24) | (s << 16) | (s << 8) | s3) >>> 0;
    T0[x] = t;
    T1[x] = ((t >>> 8) | (t << 24)) >>> 0;
    T2[x] = ((t >>> 16) | (t << 16)) >>> 0;
    T3[x] = ((t >>> 24) | (t << 8)) >>> 0;
  }
  return { S: S, T0: T0, T1: T1, T2: T2, T3: T3 };
})();

function aesExpandKey256_(key) {
  const S = AES_.S;
  const w = new Uint32Array(60);
  for (let i = 0; i < 8; i++) w[i] = ((key[i * 4] << 24) | (key[i * 4 + 1] << 16) | (key[i * 4 + 2] << 8) | key[i * 4 + 3]) >>> 0;
  let rcon = 1;
  for (let i = 8; i < 60; i++) {
    let t = w[i - 1];
    if (i % 8 === 0) {
      t = ((t << 8) | (t >>> 24)) >>> 0;
      t = ((S[t >>> 24] << 24) | (S[(t >>> 16) & 255] << 16) | (S[(t >>> 8) & 255] << 8) | S[t & 255]) >>> 0;
      t = (t ^ (rcon << 24)) >>> 0;
      rcon = ((rcon << 1) ^ (rcon & 0x80 ? 0x1b : 0)) & 0xff;
    } else if (i % 8 === 4) {
      t = ((S[t >>> 24] << 24) | (S[(t >>> 16) & 255] << 16) | (S[(t >>> 8) & 255] << 8) | S[t & 255]) >>> 0;
    }
    w[i] = (w[i - 8] ^ t) >>> 0;
  }
  return w;
}

/** 16바이트 블록 하나를 암호화해 out(16바이트)에 씁니다. 키 길이(128/256비트)는 rk 길이로 정해집니다 */
function aesEncryptBlock_(rk, inp, out) {
  const T0 = AES_.T0, T1 = AES_.T1, T2 = AES_.T2, T3 = AES_.T3, S = AES_.S;
  const nr = (rk.length >>> 2) - 1; // AES-256: 14라운드, AES-128: 10라운드
  let s0 = ((inp[0] << 24) | (inp[1] << 16) | (inp[2] << 8) | inp[3]) ^ rk[0];
  let s1 = ((inp[4] << 24) | (inp[5] << 16) | (inp[6] << 8) | inp[7]) ^ rk[1];
  let s2 = ((inp[8] << 24) | (inp[9] << 16) | (inp[10] << 8) | inp[11]) ^ rk[2];
  let s3 = ((inp[12] << 24) | (inp[13] << 16) | (inp[14] << 8) | inp[15]) ^ rk[3];
  let k = 4;
  for (let r = 1; r < nr; r++) {
    const t0 = T0[s0 >>> 24] ^ T1[(s1 >>> 16) & 255] ^ T2[(s2 >>> 8) & 255] ^ T3[s3 & 255] ^ rk[k];
    const t1 = T0[s1 >>> 24] ^ T1[(s2 >>> 16) & 255] ^ T2[(s3 >>> 8) & 255] ^ T3[s0 & 255] ^ rk[k + 1];
    const t2 = T0[s2 >>> 24] ^ T1[(s3 >>> 16) & 255] ^ T2[(s0 >>> 8) & 255] ^ T3[s1 & 255] ^ rk[k + 2];
    const t3 = T0[s3 >>> 24] ^ T1[(s0 >>> 16) & 255] ^ T2[(s1 >>> 8) & 255] ^ T3[s2 & 255] ^ rk[k + 3];
    s0 = t0; s1 = t1; s2 = t2; s3 = t3;
    k += 4;
  }
  const o0 = ((S[s0 >>> 24] << 24) | (S[(s1 >>> 16) & 255] << 16) | (S[(s2 >>> 8) & 255] << 8) | S[s3 & 255]) ^ rk[k];
  const o1 = ((S[s1 >>> 24] << 24) | (S[(s2 >>> 16) & 255] << 16) | (S[(s3 >>> 8) & 255] << 8) | S[s0 & 255]) ^ rk[k + 1];
  const o2 = ((S[s2 >>> 24] << 24) | (S[(s3 >>> 16) & 255] << 16) | (S[(s0 >>> 8) & 255] << 8) | S[s1 & 255]) ^ rk[k + 2];
  const o3 = ((S[s3 >>> 24] << 24) | (S[(s0 >>> 16) & 255] << 16) | (S[(s1 >>> 8) & 255] << 8) | S[s2 & 255]) ^ rk[k + 3];
  out[0] = o0 >>> 24; out[1] = o0 >>> 16; out[2] = o0 >>> 8; out[3] = o0;
  out[4] = o1 >>> 24; out[5] = o1 >>> 16; out[6] = o1 >>> 8; out[7] = o1;
  out[8] = o2 >>> 24; out[9] = o2 >>> 16; out[10] = o2 >>> 8; out[11] = o2;
  out[12] = o3 >>> 24; out[13] = o3 >>> 16; out[14] = o3 >>> 8; out[15] = o3;
}

/** AES-256-CTR: 128비트 카운터(빅엔디언)를 1씩 올립니다. 암호화·복호화 같은 함수 */
function aesCtr_(rk, iv, data) {
  const ctr = new Uint8Array(iv);
  const ks = new Uint8Array(16);
  const out = new Uint8Array(data.length);
  for (let o = 0; o < data.length; o += 16) {
    aesEncryptBlock_(rk, ctr, ks);
    const n = Math.min(16, data.length - o);
    for (let i = 0; i < n; i++) out[o + i] = data[o + i] ^ ks[i];
    for (let i = 15; i >= 0; i--) { ctr[i] = (ctr[i] + 1) & 0xff; if (ctr[i] !== 0) break; }
  }
  return out;
}

function utf8Encode_(s) {
  s = String(s);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d < 0xe000) { c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); i++; }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return new Uint8Array(out);
}

function utf8Decode_(b) {
  const parts = [];
  let chunk = [];
  for (let i = 0; i < b.length;) {
    const c = b[i++];
    let cp;
    if (c < 0x80) cp = c;
    else if (c < 0xe0) cp = ((c & 31) << 6) | (b[i++] & 63);
    else if (c < 0xf0) cp = ((c & 15) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63);
    else cp = ((c & 7) << 18) | ((b[i++] & 63) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63);
    if (cp >= 0x10000) { cp -= 0x10000; chunk.push(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023)); }
    else chunk.push(cp);
    if (chunk.length > 4096) { parts.push(String.fromCharCode.apply(null, chunk)); chunk = []; }
  }
  parts.push(String.fromCharCode.apply(null, chunk));
  return parts.join('');
}

const B64_ = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function b64enc_(b, url) {
  let s = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] || 0) << 8) | (b[i + 2] || 0);
    s += B64_[n >>> 18] + B64_[(n >>> 12) & 63] +
      (i + 1 < b.length ? B64_[(n >>> 6) & 63] : '=') + (i + 2 < b.length ? B64_[n & 63] : '=');
  }
  return url ? s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : s;
}
function b64dec_(s) {
  s = String(s).replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor(s.length * 3 / 4));
  let o = 0;
  for (let i = 0; i < s.length; i += 4) {
    const n = (B64_.indexOf(s[i]) << 18) | (B64_.indexOf(s[i + 1]) << 12) |
      ((i + 2 < s.length ? B64_.indexOf(s[i + 2]) : 0) << 6) | (i + 3 < s.length ? B64_.indexOf(s[i + 3]) : 0);
    if (o < out.length) out[o++] = n >>> 16;
    if (o < out.length && i + 2 < s.length) out[o++] = (n >>> 8) & 255;
    if (o < out.length && i + 3 < s.length) out[o++] = n & 255;
  }
  return out.subarray(0, o);
}

function concatBytes_() {
  let n = 0;
  for (let i = 0; i < arguments.length; i++) n += arguments[i].length;
  const out = new Uint8Array(n);
  let o = 0;
  for (let i = 0; i < arguments.length; i++) { out.set(arguments[i], o); o += arguments[i].length; }
  return out;
}

/** 실행마다 UUID 세 개(각 122비트 난수)로 씨앗을 만들고, 그 뒤로는 HMAC으로 늘립니다 */
let RNG_ = null;
function randomBytes_(n) {
  if (!RNG_) {
    RNG_ = { seed: sha256Bytes_(utf8Encode_(Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid() + Date.now())), n: 0 };
  }
  const out = new Uint8Array(n);
  for (let o = 0; o < n; o += 32) {
    const block = hmacSha256_(RNG_.seed, utf8Encode_('rng|' + (RNG_.n++)));
    out.set(block.subarray(0, Math.min(32, n - o)), o);
  }
  return out;
}

// ─────────────────────────────── 웹 푸시용 암호 도구 ───────────────────────────────
// 표준 웹 푸시(RFC 8030)로 휴대폰에 바로 알림을 보내려면 P-256 타원곡선(ECDH·ECDSA)과 AES-128-GCM이 필요합니다.
// Apps Script에는 둘 다 없어 BigInt로 구현했습니다. 결과는 Node.js crypto 모듈과 대조해 검증했습니다.
//   VAPID 서명(RFC 8292): ECDSA P-256 + SHA-256, k는 RFC 6979 방식(HMAC으로 정함)
//   내용 암호화(RFC 8291, aes128gcm): ECDH P-256 → HKDF-SHA256 → AES-128-GCM
const EC_ = (function () {
  const B = function (h) { return BigInt('0x' + h); };
  return {
    p: B('ffffffff00000001000000000000000000000000ffffffffffffffffffffffff'),
    n: B('ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551'),
    b: B('5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b'),
    G: [B('6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296'),
      B('4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5')],
    Z: BigInt(0), O: BigInt(1), T: BigInt(2), H: BigInt(3), E: BigInt(8),
  };
})();

function ecMod_(a, m) { const r = a % m; return r < EC_.Z ? r + m : r; }
function ecPow_(b, e, m) {
  let r = EC_.O;
  b = ecMod_(b, m);
  while (e > EC_.Z) {
    if (e & EC_.O) r = (r * b) % m;
    b = (b * b) % m;
    e >>= EC_.O;
  }
  return r;
}
function ecInv_(a, m) { return ecPow_(a, m - EC_.T, m); } // p, n 모두 소수

/** 야코비 좌표 [X, Y, Z]. Z = 0이면 무한원점 */
function ecDouble_(P) {
  const p = EC_.p;
  const X = P[0], Y = P[1], Z = P[2];
  if (Z === EC_.Z || Y === EC_.Z) return [EC_.O, EC_.O, EC_.Z];
  const delta = (Z * Z) % p;
  const gamma = (Y * Y) % p;
  const beta = (X * gamma) % p;
  const alpha = (EC_.H * ecMod_(X - delta, p) * ((X + delta) % p)) % p;
  const X3 = ecMod_(alpha * alpha - EC_.E * beta, p);
  const Z3 = ecMod_((Y + Z) * (Y + Z) - gamma - delta, p);
  const Y3 = ecMod_(alpha * ecMod_(BigInt(4) * beta - X3, p) - EC_.E * ((gamma * gamma) % p), p);
  return [X3, Y3, Z3];
}
function ecAdd_(P, Q) {
  const p = EC_.p;
  if (P[2] === EC_.Z) return Q;
  if (Q[2] === EC_.Z) return P;
  const Z1Z1 = (P[2] * P[2]) % p, Z2Z2 = (Q[2] * Q[2]) % p;
  const U1 = (P[0] * Z2Z2) % p, U2 = (Q[0] * Z1Z1) % p;
  const S1 = (P[1] * Q[2] * Z2Z2) % p, S2 = (Q[1] * P[2] * Z1Z1) % p;
  if (U1 === U2) return S1 === S2 ? ecDouble_(P) : [EC_.O, EC_.O, EC_.Z];
  const Hh = ecMod_(U2 - U1, p);
  const I = (EC_.T * Hh * EC_.T * Hh) % p;
  const J = (Hh * I) % p;
  const r = ecMod_(EC_.T * (S2 - S1), p);
  const V = (U1 * I) % p;
  const X3 = ecMod_(r * r - J - EC_.T * V, p);
  const Y3 = ecMod_(r * ecMod_(V - X3, p) - EC_.T * S1 * J, p);
  const Z3 = ecMod_(((P[2] + Q[2]) * (P[2] + Q[2]) - Z1Z1 - Z2Z2) * Hh, p);
  return [X3, Y3, Z3];
}
/** k·P (P는 아핀 [x, y]) → 아핀 [x, y] */
function ecMul_(k, P) {
  let R = [EC_.O, EC_.O, EC_.Z];
  const A = [P[0], P[1], EC_.O];
  const bits = k.toString(2);
  for (let i = 0; i < bits.length; i++) {
    R = ecDouble_(R);
    if (bits[i] === '1') R = ecAdd_(R, A);
  }
  if (R[2] === EC_.Z) throw new Error('점 곱셈 결과가 무한원점입니다.');
  const zi = ecInv_(R[2], EC_.p);
  const zi2 = (zi * zi) % EC_.p;
  return [(R[0] * zi2) % EC_.p, (R[1] * zi2 * zi) % EC_.p];
}
function ecOnCurve_(P) {
  const p = EC_.p, x = P[0], y = P[1];
  if (x < EC_.Z || x >= p || y < EC_.Z || y >= p) return false;
  return ecMod_(y * y - (x * x * x - EC_.H * x + EC_.b), p) === EC_.Z;
}
function bytesToBig_(b) {
  let h = '';
  for (let i = 0; i < b.length; i++) h += (b[i] < 16 ? '0' : '') + b[i].toString(16);
  return h ? BigInt('0x' + h) : EC_.Z;
}
function bigToBytes_(v, len) {
  let h = v.toString(16);
  if (h.length > len * 2) throw new Error('숫자가 너무 큽니다.');
  while (h.length < len * 2) h = '0' + h;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
  return out;
}
/** 압축하지 않은 공개키(0x04 | X | Y, 65바이트) */
function ecEncode_(P) { return concatBytes_(new Uint8Array([4]), bigToBytes_(P[0], 32), bigToBytes_(P[1], 32)); }
function ecDecode_(b) {
  if (!b || b.length !== 65 || b[0] !== 4) throw new Error('공개키 형식이 맞지 않습니다.');
  const P = [bytesToBig_(b.subarray(1, 33)), bytesToBig_(b.subarray(33))];
  if (!ecOnCurve_(P)) throw new Error('공개키가 P-256 곡선 위의 점이 아닙니다.');
  return P;
}
/** 1 ≤ d < n 인 비밀키 */
function ecNewKey_() {
  for (;;) {
    const d = bytesToBig_(randomBytes_(32));
    if (d > EC_.Z && d < EC_.n) return d;
  }
}

/** ECDSA P-256 서명. hash는 SHA-256 결과 32바이트. 돌려주는 값은 r|s 64바이트(JWT ES256 형식) */
function ecdsaSign_(hash, d) {
  const n = EC_.n;
  const z = ecMod_(bytesToBig_(hash), n);
  const x = bigToBytes_(d, 32);
  const h1 = bigToBytes_(z, 32);
  // RFC 6979 3.2: 같은 키·같은 내용이면 같은 k (난수 품질에 기대지 않음)
  let V = new Uint8Array(32).fill(1);
  let K = new Uint8Array(32);
  K = hmacSha256_(K, concatBytes_(V, new Uint8Array([0]), x, h1));
  V = hmacSha256_(K, V);
  K = hmacSha256_(K, concatBytes_(V, new Uint8Array([1]), x, h1));
  V = hmacSha256_(K, V);
  for (;;) {
    V = hmacSha256_(K, V);
    const k = bytesToBig_(V);
    if (k > EC_.Z && k < n) {
      const R = ecMul_(k, EC_.G);
      const r = R[0] % n;
      if (r !== EC_.Z) {
        const s = (ecInv_(k, n) * ((z + r * d) % n)) % n;
        if (s !== EC_.Z) return concatBytes_(bigToBytes_(r, 32), bigToBytes_(s, 32));
      }
    }
    K = hmacSha256_(K, concatBytes_(V, new Uint8Array([0])));
    V = hmacSha256_(K, V);
  }
}

/** HKDF-SHA256 (RFC 5869) */
function hkdf_(salt, ikm, info, len) {
  const prk = hmacSha256_(salt, ikm);
  const out = new Uint8Array(len);
  let t = new Uint8Array(0);
  for (let i = 1, o = 0; o < len; i++) {
    t = hmacSha256_(prk, concatBytes_(t, info, new Uint8Array([i])));
    out.set(t.subarray(0, Math.min(32, len - o)), o);
    o += 32;
  }
  return out;
}

function aesExpandKey128_(key) {
  const S = AES_.S;
  const w = new Uint32Array(44);
  for (let i = 0; i < 4; i++) w[i] = ((key[i * 4] << 24) | (key[i * 4 + 1] << 16) | (key[i * 4 + 2] << 8) | key[i * 4 + 3]) >>> 0;
  let rcon = 1;
  for (let i = 4; i < 44; i++) {
    let t = w[i - 1];
    if (i % 4 === 0) {
      t = ((t << 8) | (t >>> 24)) >>> 0;
      t = ((S[t >>> 24] << 24) | (S[(t >>> 16) & 255] << 16) | (S[(t >>> 8) & 255] << 8) | S[t & 255]) >>> 0;
      t = (t ^ (rcon << 24)) >>> 0;
      rcon = ((rcon << 1) ^ (rcon & 0x80 ? 0x1b : 0)) & 0xff;
    }
    w[i] = (w[i - 4] ^ t) >>> 0;
  }
  return w;
}

/** GF(2^128) 곱셈 (GCM의 GHASH). x, h: 32비트 단어 4개 */
function gfMul_(x, h) {
  let z0 = 0, z1 = 0, z2 = 0, z3 = 0;
  let v0 = h[0], v1 = h[1], v2 = h[2], v3 = h[3];
  for (let i = 0; i < 128; i++) {
    if ((x[i >>> 5] >>> (31 - (i & 31))) & 1) { z0 ^= v0; z1 ^= v1; z2 ^= v2; z3 ^= v3; }
    const lsb = v3 & 1;
    v3 = (v3 >>> 1) | (v2 << 31);
    v2 = (v2 >>> 1) | (v1 << 31);
    v1 = (v1 >>> 1) | (v0 << 31);
    v0 = v0 >>> 1;
    if (lsb) v0 ^= 0xe1000000;
  }
  return [z0 >>> 0, z1 >>> 0, z2 >>> 0, z3 >>> 0];
}
function words_(b, o) {
  const w = [0, 0, 0, 0];
  for (let i = 0; i < 16; i++) w[i >>> 2] |= (o + i < b.length ? b[o + i] : 0) << (24 - 8 * (i & 3));
  return w.map(function (v) { return v >>> 0; });
}

/** AES-128-GCM 암호화(추가 인증 데이터 없음). 암호문 뒤에 16바이트 태그를 붙여 돌려줍니다 */
function aesGcmEncrypt_(key, iv12, plain) {
  const rk = aesExpandKey128_(key);
  const zero = new Uint8Array(16), hb = new Uint8Array(16);
  aesEncryptBlock_(rk, zero, hb);
  const H = words_(hb, 0);
  const j0 = new Uint8Array(16);
  j0.set(iv12);
  j0[15] = 1;
  const ctr = new Uint8Array(j0);
  const ks = new Uint8Array(16);
  const ct = new Uint8Array(plain.length);
  for (let o = 0; o < plain.length; o += 16) {
    for (let i = 15; i >= 12; i--) { ctr[i] = (ctr[i] + 1) & 0xff; if (ctr[i]) break; }
    aesEncryptBlock_(rk, ctr, ks);
    const m = Math.min(16, plain.length - o);
    for (let i = 0; i < m; i++) ct[o + i] = plain[o + i] ^ ks[i];
  }
  let y = [0, 0, 0, 0];
  for (let o = 0; o < ct.length; o += 16) {
    const w = words_(ct, o);
    y = gfMul_([y[0] ^ w[0], y[1] ^ w[1], y[2] ^ w[2], y[3] ^ w[3]], H);
  }
  const bits = ct.length * 8;
  y = gfMul_([y[0], y[1], y[2] ^ Math.floor(bits / 4294967296), y[3] ^ (bits >>> 0)], H);
  const ek = new Uint8Array(16);
  aesEncryptBlock_(rk, j0, ek);
  const tag = new Uint8Array(16);
  for (let i = 0; i < 16; i++) tag[i] = ek[i] ^ ((y[i >>> 2] >>> (24 - 8 * (i & 3))) & 255);
  return concatBytes_(ct, tag);
}

/**
 * 웹 푸시 내용 암호화 (RFC 8291 + RFC 8188 aes128gcm, 레코드 1개)
 * uaPublic: 구독의 p256dh(65바이트), authSecret: 구독의 auth(16바이트)
 * 돌려주는 값: salt(16) | rs(4) | idlen(1)=65 | 서버 임시 공개키(65) | 암호문+태그
 */
function webPushEncrypt_(uaPublic, authSecret, payload, opt) {
  opt = opt || {};
  const uaPoint = ecDecode_(uaPublic);
  if (!authSecret || authSecret.length !== 16) throw new Error('auth 값은 16바이트여야 합니다.');
  const asPriv = opt.asPriv || ecNewKey_();
  const asPublic = ecEncode_(ecMul_(asPriv, EC_.G));
  const ecdhSecret = bigToBytes_(ecMul_(asPriv, uaPoint)[0], 32);
  const keyInfo = concatBytes_(utf8Encode_('WebPush: info'), new Uint8Array([0]), uaPublic, asPublic);
  const ikm = hkdf_(authSecret, ecdhSecret, keyInfo, 32);
  const salt = opt.salt || randomBytes_(16);
  const cek = hkdf_(salt, ikm, concatBytes_(utf8Encode_('Content-Encoding: aes128gcm'), new Uint8Array([0])), 16);
  const nonce = hkdf_(salt, ikm, concatBytes_(utf8Encode_('Content-Encoding: nonce'), new Uint8Array([0])), 12);
  if (payload.length > 3000) throw new Error('알림 내용이 너무 깁니다.');
  const sealed = aesGcmEncrypt_(cek, nonce, concatBytes_(payload, new Uint8Array([2]))); // 0x02 = 마지막 레코드
  const header = new Uint8Array(21);
  header.set(salt, 0);
  header[16] = 0; header[17] = 0; header[18] = 0x10; header[19] = 0x00; // rs = 4096
  header[20] = 65;
  return concatBytes_(header, asPublic, sealed);
}

// ─────────────────────────────── 저장 암호화 ───────────────────────────────
// 글 본문, 이름·소개·사진 주소, 가져온 마스토돈 기록은 시트에 암호문으로 저장합니다.
// 키는 시트가 아니라 스크립트 속성(ENC_KEY)에 둡니다. 시트나 백업 사본만 새어 나가면 읽을 수 없습니다.
// 형식: enc1:Base64( IV 16바이트 | AES-256-CTR 암호문 | HMAC-SHA256 앞 16바이트 )
// HMAC은 'enc1|<자리 이름>|' + IV + 암호문에 겁니다. 다른 행·다른 칸으로 옮긴 암호문은 풀리지 않습니다.
const ENC_PREFIX = 'enc1:';
const LOCKED_TEXT = '(암호화 키가 맞지 않아 읽을 수 없는 내용)';
let KEYS_ = null;

/** create=true는 잠금을 잡은 상태에서만 씁니다(키가 두 번 만들어지지 않도록) */
function keys_(create) {
  if (KEYS_) return KEYS_;
  const props = props_();
  let b64 = props.getProperty('ENC_KEY');
  if (!b64) {
    if (!create) return null;
    b64 = b64enc_(randomBytes_(32));
    props.setProperty('ENC_KEY', b64);
  }
  const master = b64dec_(b64);
  if (master.length !== 32) throw new Error('암호화 키 형식이 올바르지 않습니다.');
  const sub = function (label) { return hmacSha256_(master, utf8Encode_(label)); };
  KEYS_ = { rk: aesExpandKey256_(sub('rp-enc-v1')), mac: sub('rp-mac-v1'), idx: sub('rp-idx-v1'), sidx: sipKey_(sub('rp-sidx-v1')) };
  return KEYS_;
}

function isEnc_(v) { return typeof v === 'string' && v.indexOf(ENC_PREFIX) === 0; }

function enc_(text, ad) {
  text = text == null ? '' : String(text);
  if (text === '') return '';
  const K = keys_(true);
  const iv = randomBytes_(16);
  const ct = aesCtr_(K.rk, iv, utf8Encode_(text));
  const tag = hmacSha256_(K.mac, concatBytes_(utf8Encode_('enc1|' + ad + '|'), iv, ct)).subarray(0, 16);
  return ENC_PREFIX + b64enc_(concatBytes_(iv, ct, tag));
}

/** 암호문이면 풀고, 예전 평문이면 그대로 돌려줍니다 */
function decRaw_(v, ad) {
  if (v == null || v === '') return { text: '', ok: true };
  v = String(v);
  if (!isEnc_(v)) return { text: v, ok: true };
  const raw = b64dec_(v.slice(ENC_PREFIX.length));
  const K = keys_(false);
  if (!K || raw.length < 32) return { text: LOCKED_TEXT, ok: false };
  const iv = raw.subarray(0, 16);
  const ct = raw.subarray(16, raw.length - 16);
  const tag = raw.subarray(raw.length - 16);
  const mac = hmacSha256_(K.mac, concatBytes_(utf8Encode_('enc1|' + ad + '|'), iv, ct));
  let diff = 0;
  for (let i = 0; i < 16; i++) diff |= mac[i] ^ tag[i];
  if (diff) return { text: LOCKED_TEXT, ok: false };
  return { text: utf8Decode_(aesCtr_(K.rk, iv, ct)), ok: true };
}
function dec_(v, ad) { return decRaw_(v, ad).text; }

/** 같은 값끼리만 맞춰 볼 수 있는 HMAC 색인(원래 값은 알 수 없음). 마스토돈 주소 연결용 */
function idx_(s) {
  s = String(s == null ? '' : s);
  if (!s || s.indexOf('h:') === 0) return s;
  return 'h:' + b64enc_(hmacSha256_(keys_(true).idx, utf8Encode_(s)).subarray(0, 18), true);
}
function normIdx_(v) {
  v = str_(v);
  return /^https?:\/\//.test(v) ? idx_(v) : v;
}

/**
 * 이전 버전에서 평문으로 저장된 내용을 한 번 암호화합니다. 끝나면 ENC_VERSION=1을 남깁니다.
 * 처음 웹 앱을 열 때(또는 setup) 저절로 돌고, 이미 암호문인 칸은 건드리지 않습니다.
 */
function ensureEncrypted_() {
  if (props_().getProperty('ENC_VERSION') === '1') return;
  withLock_(function () {
    const props = props_();
    if (props.getProperty('ENC_VERSION') === '1') return;
    keys_(true);
    const ush = sh_(SH.USERS);
    if (ush.getLastRow() > 1) {
      const n = ush.getLastRow() - 1;
      const ids = ush.getRange(2, 1, n, 1).getValues();
      const range = ush.getRange(2, UI.displayName + 1, n, 4);
      range.setValues(range.getValues().map(function (r, i) {
        return ['displayName', 'bio', 'avatarUrl', 'headerUrl'].map(function (f, j) {
          const v = str_(r[j]);
          return txt_(v === '' || isEnc_(v) ? v : enc_(v, 'user:' + ids[i][0] + ':' + f));
        });
      }));
    }
    const psh = sh_(SH.POSTS);
    if (psh.getLastRow() > 1) {
      const n = psh.getLastRow() - 1;
      const ids = psh.getRange(2, 1, n, 1).getValues();
      const range = psh.getRange(2, PI.content + 1, n, 1);
      range.setValues(range.getValues().map(function (r, i) {
        const v = str_(r[0]);
        return [txt_(v === '' || isEnc_(v) ? v : enc_(v, 'post:' + ids[i][0]))];
      }));
    }
    const ash = archiveSheet_();
    if (ash) {
      ash.getRange(1, 1, 1, COLS.Archive.length).setValues([COLS.Archive]).setFontWeight('bold');
      if (ash.getLastRow() > 1) {
        const range = ash.getRange(2, 1, ash.getLastRow() - 1, COLS.Archive.length);
        const vals = range.getValues();
        vals.forEach(function (r) {
          const id = r[AI.id];
          const c = str_(r[AI.content]);
          if (c && !isEnc_(c)) r[AI.content] = enc_(c, 'post:' + id);
          const u = str_(r[AI.sourceUri]);
          if (/^https?:\/\//.test(u)) {
            r[AI.sourceEnc] = enc_(u, 'post:' + id + ':uri');
            r[AI.sourceUri] = idx_(u);
          }
          r[AI.sourceReplyUri] = normIdx_(r[AI.sourceReplyUri]);
          r[AI.sourceMentions] = str_(r[AI.sourceMentions]).split('\n').filter(Boolean).map(normIdx_).join('\n');
        });
        range.setValues(vals.map(archiveRowOut_));
      }
    }
    const map = actorMap_();
    const out = {};
    Object.keys(map).forEach(function (k) { out[normIdx_(k)] = map[k]; });
    props.setProperty('MASTO_ACTORS', JSON.stringify(out));
    props.setProperty('ENC_VERSION', '1');
    clearUsersCache_();
  });
}

// ─────────────────────────────── 비밀번호·세션 ───────────────────────────────
function sha256_(s) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += ('0' + (bytes[i] & 0xff).toString(16)).slice(-2);
  return out;
}

/** 예전 방식(솔트 + SHA-256 200회). 기존 계정 확인용으로만 남겨 둡니다 */
function hashPwV1_(pw, salt) {
  let h = sha256_(salt + '|' + pw);
  for (let i = 0; i < 200; i++) h = sha256_(h + '|' + salt);
  return h;
}

/** PBKDF2-HMAC-SHA256. 형식: pbkdf2-sha256$반복$솔트$결과 */
function hashPwV2_(pw) {
  const salt = randomBytes_(16);
  const it = CONFIG.PW_ITERATIONS;
  return 'pbkdf2-sha256$' + it + '$' + b64enc_(salt) + '$' + b64enc_(pbkdf2Sha256_(utf8Encode_(pw), salt, it));
}

/** { ok, upgrade }: upgrade면 새 방식으로 다시 저장해야 함 */
function verifyPw_(pw, u) {
  const h = String(u.pwHash || '');
  if (h.indexOf('pbkdf2-sha256$') === 0) {
    const parts = h.split('$');
    const it = Number(parts[1]);
    if (!(it >= 1000 && it <= 5000000) || parts.length !== 4) return { ok: false };
    const got = b64enc_(pbkdf2Sha256_(utf8Encode_(pw), b64dec_(parts[2]), it));
    let diff = got.length ^ parts[3].length;
    for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ parts[3].charCodeAt(i % parts[3].length);
    const ok = diff === 0;
    return { ok: ok, upgrade: ok && it < CONFIG.PW_ITERATIONS };
  }
  const ok = !!h && hashPwV1_(pw, u.salt) === h;
  return { ok: ok, upgrade: ok };
}

function savePwHash_(userId, hash) {
  sh_(SH.USERS).getRange(userId + 1, UI.pwHash + 1, 1, 2).setValues([[txt_(hash), '']]);
  clearUsersCache_();
}

function authErr_() { return new Error('AUTH|로그인이 필요합니다.'); }

/** 잠금을 잡은 상태에서 호출 */
function insertSession_(userId) {
  const token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  const th = sha256_(token);
  const now = Date.now();
  const exp = now + CONFIG.SESSION_DAYS * 864e5;
  const sh = sh_(SH.SESSIONS);
  const row = sh.getLastRow() + 1;
  ensureRows_(sh, row);
  sh.getRange(row, 1, 1, 4).setValues([[txt_(th), userId, now, exp]]);
  cache_().put('sess_' + th, JSON.stringify({ userId: userId, exp: exp }), 21600);
  return token;
}

function auth_(token) {
  if (typeof token !== 'string' || token.length < 32) throw authErr_();
  const th = sha256_(token);
  const c = cache_();
  let sess = null;
  const hit = c.get('sess_' + th);
  if (hit) {
    sess = JSON.parse(hit);
  } else {
    const rows = findRows_(SH.SESSIONS, 'tokenHash', th, true);
    if (rows.length) {
      const r = sh_(SH.SESSIONS).getRange(rows[0], 1, 1, 4).getValues()[0];
      sess = { userId: Number(r[1]), exp: Number(r[3]) };
      c.put('sess_' + th, JSON.stringify(sess), 21600);
    }
  }
  if (!sess || sess.exp < Date.now()) throw authErr_();
  const me = readUsers_().filter(function (u) { return u.id === sess.userId; })[0];
  if (!me) throw authErr_();
  me.tokenHash = th;
  return me;
}

/** 만료된 세션을 지우고 빈 줄 없이 다시 씁니다(행 삭제 대신 덮어쓰기). 잠금을 잡은 상태에서 호출 */
function cleanupSessions_() {
  const sh = sh_(SH.SESSIONS);
  const last = sh.getLastRow();
  if (last < 2) return;
  const now = Date.now();
  const range = sh.getRange(2, 1, last - 1, 4);
  const vals = range.getValues();
  const keep = vals.filter(function (r) { return r[0] !== '' && Number(r[3]) >= now; });
  if (keep.length === vals.length) return;
  range.clearContent();
  if (keep.length) {
    sh.getRange(2, 1, keep.length, 4).setValues(keep.map(function (r) {
      return [txt_(r[0]), Number(r[1]), Number(r[2]), Number(r[3])];
    }));
  }
}

// ─────────────────────────────── 사용자 ───────────────────────────────
function readUsers_() {
  const c = cache_();
  const hit = c.get('users');
  if (hit) return JSON.parse(hit);
  const sh = sh_(SH.USERS);
  const n = sh.getLastRow() - 1;
  const rows = n > 0 ? sh.getRange(2, 1, n, COLS.Users.length).getValues() : [];
  const users = rows.filter(function (r) { return r[UI.id] !== ''; }).map(function (r) {
    return {
      id: Number(r[UI.id]),
      handle: str_(r[UI.handle]),
      displayName: str_(r[UI.displayName]),
      bio: str_(r[UI.bio]),
      fields: str_(r[UI.fields]),
      avatarUrl: str_(r[UI.avatarUrl]),
      headerUrl: str_(r[UI.headerUrl]),
      color: str_(r[UI.color]) || DEFAULT_COLORS[0],
      pwHash: str_(r[UI.pwHash]),
      salt: str_(r[UI.salt]),
      createdAt: Number(r[UI.createdAt]) || 0,
      updatedAt: Number(r[UI.updatedAt]) || 0,
    };
  });
  try { c.put('users', JSON.stringify(users), 21600); } catch (e) { /* 너무 크면 캐시 생략 */ }
  return users;
}

function clearUsersCache_() { cache_().remove('users'); }

/** 브라우저로 보낼 때만 풉니다(캐시·시트에는 암호문 그대로) */
function publicUser_(u) {
  const ad = 'user:' + u.id + ':';
  const url = function (v) { return /^https:\/\//.test(v) ? v : ''; };
  return {
    id: u.id, handle: u.handle,
    displayName: dec_(u.displayName, ad + 'displayName') || u.handle,
    bio: dec_(u.bio, ad + 'bio'),
    fields: parseFields_(u.fields ? dec_(u.fields, ad + 'fields') : ''),
    avatarUrl: url(decRaw_(u.avatarUrl, ad + 'avatarUrl').text),
    headerUrl: url(decRaw_(u.headerUrl, ad + 'headerUrl').text),
    color: u.color, createdAt: u.createdAt, updatedAt: u.updatedAt,
  };
}

// ─────────────────────────────── 변경 기록(실시간용) ───────────────────────────────
// REV: 무언가 바뀔 때마다 1씩 오르는 번호. 클라이언트는 이 번호만 보고 바뀐 게 없으면 바로 돌아갑니다.
// CHANGELOG: 수정·삭제된 글 번호 기록(최근 300건)
function getRev_() {
  const c = cache_();
  const v = c.get('rev');
  if (v !== null && v !== undefined) return Number(v);
  const p = Number(props_().getProperty('REV') || 0);
  c.put('rev', String(p), 21600);
  return p;
}

function getLog_() {
  const c = cache_();
  const v = c.get('changelog');
  if (v) return JSON.parse(v);
  const p = props_().getProperty('CHANGELOG');
  const log = p ? JSON.parse(p) : { floor: 0, items: [] };
  c.put('changelog', JSON.stringify(log), 21600);
  return log;
}

/** 잠금을 잡은 상태에서 호출 */
function bumpRev_(changedPostIds) {
  const props = props_();
  const rev = Number(props.getProperty('REV') || 0) + 1;
  const raw = props.getProperty('CHANGELOG');
  const log = raw ? JSON.parse(raw) : { floor: 0, items: [] };
  (changedPostIds || []).forEach(function (id) { log.items.push([rev, id]); });
  if (log.items.length > 300) {
    const cut = log.items.splice(0, log.items.length - 300);
    log.floor = cut[cut.length - 1][0];
  }
  const logJson = JSON.stringify(log);
  props.setProperties({ REV: String(rev), CHANGELOG: logJson });
  cache_().putAll({ rev: String(rev), changelog: logJson }, 21600);
  return rev;
}

// ─────────────────────────────── 글 읽기 ───────────────────────────────
function rowToPost_(r, archive) {
  const id = Number(r[PI.id]);
  const deleted = r[PI.deleted] === true || String(r[PI.deleted]).toUpperCase() === 'TRUE';
  const p = {
    id: id,
    userId: Number(r[PI.userId]),
    content: deleted ? '' : dec_(r[PI.content], 'post:' + id),
    createdAt: Number(r[PI.createdAt]) || 0,
    replyToId: Number(r[PI.replyToId]) || 0,
    rootId: Number(r[PI.rootId]) || id,
    mentions: str_(r[PI.mentions]).split(',').filter(Boolean).map(Number),
    editedAt: Number(r[PI.editedAt]) || 0,
    deleted: deleted,
    au: Number(r[PI.au]) || 0,
    cw: deleted ? '' : dec_(r[PI.cw], 'post:' + id + ':cw'),
  };
  setPub_(p, r[PI.pub]);
  if (archive) return p; // 가져온 글은 칸 위치가 달라 rowToArchivePost_가 채웁니다
  setLikes_(p, r[PI.likes]);
  const npc = Number(r[PI.npc]) || 0;
  if (npc) npcPost_(p, npc, r[PI.npcEnc], Number(r[PI.userId]));
  const to = str_(r[PI.npcTo]);
  if (to && !deleted) hide_(p, '_npcTo', to.split(',').filter(Boolean).map(Number));
  if (r[PI.event] && !deleted && p.rootId === id) { const ev = decEvent_(r[PI.event], id); if (ev) p.event = ev; }
  return p;
}
/** 마음을 찍은 멤버(있을 때만) */
function setLikes_(p, raw) {
  const lk = str_(raw).split(',').filter(Boolean).map(Number);
  if (lk.length && !p.deleted) p.likes = lk;
}
/** 글 객체에 숨겨 두는 값(화면에 보내지 않음). view_가 받는 사람에 맞춘 뒤 지웁니다 */
function hide_(p, k, v) { Object.defineProperty(p, k, { value: v, enumerable: false, configurable: true, writable: true }); }
/** 글을 쓴 멤버(NPC 글이면 숨긴 쓴 멤버) */
function ownerOf_(p) { return p && p._by !== undefined ? p._by : (p ? p.userId : 0); }

// ── 보는 사람에 맞추기 ──
/**
 * 가져온 DM('멘션한 사람만' 공개)은 당사자에게만 보냅니다: 가져온 사람과 그 글에서 멘션된 멤버.
 * 바깥 계정하고만 나눈 DM은 가져온 사람만 봅니다
 */
function hiddenFor_(p, uid) {
  return !!(p && p.imported && p._vis === 'direct' && p.userId !== uid && (p.mentions || []).indexOf(uid) < 0);
}
/**
 * 화면으로 보내기 직전에 부릅니다: 볼 수 없는 글은 빼고, 내가 쓴 NPC 글이면 npc.mine,
 * NPC 때문에 알림을 받는 글이면 mentions에 나를 넣고, 숨겨 둔 값(쓴 멤버 등)은 지웁니다
 */
function view_(posts, uid) {
  return (posts || []).filter(function (p) { return p && !hiddenFor_(p, uid); }).map(function (p) { return viewOne_(p, uid); });
}
function viewOne_(p, uid) {
  if (!p) return p;
  if (p.npc && p._by === uid) p.npc.mine = true;
  if (p._npcTo && p._npcTo.indexOf(uid) >= 0 && p.mentions && p.mentions.indexOf(uid) < 0) {
    p.mentions = p.mentions.concat(uid).sort(function (a, b) { return a - b; });
  }
  delete p._by;
  delete p._npcTo;
  delete p._vis;
  return p;
}

// ── 장소·날짜(타래 첫 글) ──
// 글 머리에 '장소 · 날짜'로 보입니다. 타래 첫 글의 event 칸에 암호화해 둡니다
const EVENT_YEAR_MAX = 999999;
function evLine_(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max); }
/** undefined·null: 그대로 둠(undefined), false: 지움(null), 객체: 검사한 값(칸이 모두 비면 null) */
function cleanEvent_(v) {
  if (v === undefined || v === null) return undefined;
  if (v === false || typeof v !== 'object') return null;
  const title = evLine_(v.title, 60);
  const place = evLine_(v.place, 40);
  const era = evLine_(v.era, 12);
  const hasYear = !(v.year === '' || v.year == null);
  const year = hasYear ? Number(v.year) : 0;
  if (hasYear && (Math.floor(year) !== year || !isFinite(year) || Math.abs(year) > EVENT_YEAR_MAX)) throw new Error('연도는 숫자로 입력해 주세요.');
  const month = Number(v.month) || 0;
  if (Math.floor(month) !== month || month < 0 || month > 12) throw new Error('월을 확인해 주세요.');
  const day = Number(v.day) || 0;
  if (Math.floor(day) !== day || day < 0 || day > 31) throw new Error('일을 확인해 주세요.');
  if ((month || day || era) && !hasYear) throw new Error('날짜를 적으려면 연도를 입력해 주세요.');
  if (day && !month) throw new Error('일을 적으려면 월도 골라 주세요.');
  if (!title && !place && !hasYear) return null;
  return { title: title, place: place, era: era, year: hasYear ? year : null, month: month, day: day };
}
function encEvent_(ev, postId) { return ev ? enc_(JSON.stringify(ev), 'post:' + postId + ':event') : ''; }
function decEvent_(raw, postId) {
  if (!raw) return null;
  try { return JSON.parse(dec_(raw, 'post:' + postId + ':event')) || null; } catch (e) { return null; }
}

// ── NPC ──
// 회원이 아닌 이름으로 올리는 글(스토리 진행용). 멤버 모두 쓸 수 있습니다.
// 글의 userId 칸에는 쓴 멤버가 그대로 남지만(수정·삭제는 쓴 사람만), 화면에는 NPC로만 보입니다.
// - 함께 쓰는 NPC: 'Npcs' 시트에 올려 두고 누구나 골라 씀. 구분을 정해 두면 그 구분의 글에서만
// - 이번 글만: 그 글에만 쓰는 이름·이미지·색(글의 npcEnc 칸에 암호화)
// NPC 글에 단 답글과 @NPC 멘션 알림은 그 NPC 글을 쓴 멤버에게만 갑니다(npcTo 칸, 그 멤버에게만 보임).
const NPC_BASE = -1000;          // 함께 쓰는 NPC n의 글쓴이 번호: -1000 - n
const ONEOFF_BASE = -1000000000; // 이번 글만 쓴 이름: -1000000000 - 글 번호
const NPC_MAX = 100;
const NPC_COLOR = '#7a7f8c';
function npcPost_(p, npc, raw, by) {
  hide_(p, '_by', by);
  if (npc > 0) {
    p.userId = NPC_BASE - npc;
    p.npc = { id: npc };
    return;
  }
  let d = {};
  try { d = JSON.parse(dec_(raw, 'post:' + p.id + ':npc') || '{}') || {}; } catch (e) { d = {}; }
  p.userId = ONEOFF_BASE - p.id;
  p.npc = { id: 0, name: String(d.name || 'NPC'), avatarUrl: String(d.avatarUrl || ''), color: String(d.color || NPC_COLOR) };
}
/** NPC 목록(지운 것 포함, 시트 그대로). 없으면 빈 목록 */
function readNpcs_() {
  const sh = ss_().getSheetByName(SH.NPCS);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, COLS.Npcs.length).getValues().map(function (r, i) {
    return { row: i + 2, id: Number(r[NI.id]), au: Number(r[NI.au]) || 0, handle: str_(r[NI.handle]), data: r[NI.data],
      createdBy: Number(r[NI.createdBy]) || 0, deleted: isTrue_(r[NI.deleted]) };
  }).filter(function (n) { return n.id > 0; });
}
function npcData_(n) {
  try { return JSON.parse(dec_(n.data, 'npc:' + n.id) || '{}') || {}; } catch (e) { return {}; }
}
/** 화면으로 보내는 NPC 목록(지운 NPC도 예전 글을 그리려고 이름만 함께). 전체 목록은 캐시에 두고 고칠 때 지웁니다 */
function publicNpcs_(rows) {
  if (!rows) {
    const hit = cache_().get('npcs_pub');
    if (hit) return JSON.parse(hit);
    const all = publicNpcs_(readNpcs_());
    const json = JSON.stringify(all);
    if (json.length < 90000) cache_().put('npcs_pub', json, 21600);
    return all;
  }
  return rows.map(function (n) {
    const d = npcData_(n);
    const out = { id: n.id, au: n.au, handle: n.handle, name: String(d.name || 'NPC'), avatarUrl: String(d.avatarUrl || ''), color: String(d.color || NPC_COLOR), bio: String(d.bio || '') };
    if (n.deleted) out.deleted = true;
    return out;
  });
}
/** 글을 쓸 때 고른 NPC: { id } 또는 이번 글만 { name, avatarUrl, color }. 없으면 null */
function cleanNpcPick_(v) {
  if (!v || typeof v !== 'object') return null;
  const id = Number(v.id) || 0;
  if (id > 0) return { id: id };
  const name = cleanLine_(v.name, 30, 'NPC 이름').trim();
  if (!name) throw new Error('NPC 이름을 입력해 주세요.');
  return { id: 0, name: name, avatarUrl: cleanUrl_(v.avatarUrl), color: cleanColor_(v.color) || NPC_COLOR };
}
/** 고른 NPC를 이 구분의 글에 쓸 수 있는지 */
function npcUseCheck_(pick, npcRows, au) {
  if (!pick || !pick.id) return;
  const n = npcRows.filter(function (x) { return x.id === pick.id; })[0];
  if (!n || n.deleted) throw new Error('고른 NPC가 없거나 삭제되었습니다. 다른 NPC를 골라 주세요.');
  if (n.au && n.au !== (Number(au) || 0)) {
    const a = liveAus_().filter(function (x) { return x.id === n.au; })[0];
    throw new Error('이 NPC는 ‘' + (a ? publicAu_(a).name : '다른 구분') + '’ 구분의 글에서만 쓸 수 있습니다.');
  }
}
/**
 * 글 속 @NPC(사람·봇 아이디와 겹치면 사람이 먼저) → 알림 받을 멤버:
 * 같은 타래에서 그 NPC로 가장 최근에 쓴 멤버, 없으면 NPC를 만든 멤버
 */
function npcMentionUids_(content, npcRows, rootId, users) {
  if (!npcRows.length || String(content || '').indexOf('@') < 0) return [];
  const taken = {};
  users.forEach(function (u) { taken[u.handle.toLowerCase()] = true; });
  taken[botHandle_().toLowerCase()] = true;
  const live = {};
  npcRows.forEach(function (n) { if (!n.deleted && n.handle) live[n.handle.toLowerCase()] = n; });
  const hit = {};
  let m;
  MENTION_RE.lastIndex = 0;
  while ((m = MENTION_RE.exec(content))) {
    const h = m[2].toLowerCase();
    if (!taken[h] && live[h]) hit[live[h].id] = live[h];
  }
  const ids = Object.keys(hit).map(Number);
  if (!ids.length) return [];
  const last = {}; // NPC 번호 → [시각, 쓴 멤버]
  if (rootId) {
    const rows = findRows_(SH.POSTS, 'rootId', String(rootId), true);
    const raw = rawRows_(SH.POSTS, rows);
    rows.forEach(function (r) {
      const v = raw[r];
      const npc = Number(v[PI.npc]) || 0;
      if (!hit[npc] || isTrue_(v[PI.deleted])) return;
      const t = Number(v[PI.createdAt]) || 0;
      if (!last[npc] || t >= last[npc][0]) last[npc] = [t, Number(v[PI.userId])];
    });
  }
  const out = {};
  ids.forEach(function (id) {
    const uid = last[id] ? last[id][1] : hit[id].createdBy;
    if (uid > 0) out[uid] = true;
  });
  return Object.keys(out).map(Number);
}
/** 멘션 목록에 @NPC로 알림 받을 멤버를 더함(나는 빼고, 번호 순) */
function withNpcMentions_(list, extra, selfId) {
  const set = {};
  list.concat(extra || []).forEach(function (u) { set[u] = true; });
  delete set[selfId];
  return Object.keys(set).map(Number).sort(function (a, b) { return a - b; });
}

/** 공개 링크: 켜져 있으면 로그인한 사람에게 링크 열쇠를 함께 보냅니다(시트에는 버전 숫자만) */
function setPub_(p, raw) {
  const v = Number(raw) || 0;
  p.pub = v > 0 && !p.deleted;
  p.pubKey = p.pub ? pubKey_(p.id, v) : '';
}
function pubKey_(id, v) {
  const K = keys_(false);
  if (!K) return '';
  return b64enc_(hmacSha256_(K.idx, utf8Encode_('pub|' + id + '|' + v)).subarray(0, 16), true);
}

function lastPostId_() { return Math.max(0, sh_(SH.POSTS).getLastRow() - 1); }

// 글 번호 = 행 번호 - 1 (Posts 시트의 행을 지우거나 끼워 넣지 마세요)
function readPostRange_(fromId, toId) {
  const sh = sh_(SH.POSTS);
  const last = sh.getLastRow() - 1;
  fromId = Math.max(1, fromId);
  toId = Math.min(toId, last);
  if (toId < fromId) return [];
  return sh.getRange(fromId + 1, 1, toId - fromId + 1, COLS.Posts.length).getValues().map(function (r) { return rowToPost_(r); });
}

function rowToArchivePost_(r) {
  const p = rowToPost_(r, true);
  p.imported = true;
  hide_(p, '_vis', str_(r[AI.visibility]));
  setLikes_(p, r[AI.likes]);
  p.au = Number(r[AI.au]) || 0; // 보관함 시트는 세계관·CW·공개 칸 위치가 다릅니다
  p.cw = p.deleted ? '' : dec_(r[AI.cw], 'post:' + p.id + ':cw');
  setPub_(p, r[AI.pub]);
  const legacy = str_(r[AI.sourceUri]);
  p.sourceUri = dec_(r[AI.sourceEnc], 'post:' + p.id + ':uri') || (/^https?:\/\//.test(legacy) ? legacy : '');
  if (!p.replyToId && str_(r[AI.sourceReplyUri])) p.orphan = true;
  if (r[AI.event] && !p.deleted && p.rootId === p.id) { const ev = decEvent_(r[AI.event], p.id); if (ev) p.event = ev; }
  return p;
}

/** 글 번호로 어느 시트 몇 번째 행인지 */
function locate_(id) {
  id = Number(id);
  if (id > ARCHIVE_BASE) {
    const sh = archiveSheet_();
    const row = id - ARCHIVE_BASE + 1;
    return sh && row <= sh.getLastRow() ? { sh: sh, row: row, archive: true } : null;
  }
  const sh = sh_(SH.POSTS);
  return id >= 1 && id + 1 <= sh.getLastRow() ? { sh: sh, row: id + 1, archive: false } : null;
}

function readPost_(id) {
  const loc = locate_(id);
  if (!loc) return null;
  if (loc.archive) return rowToArchivePost_(loc.sh.getRange(loc.row, 1, 1, COLS.Archive.length).getValues()[0]);
  return rowToPost_(loc.sh.getRange(loc.row, 1, 1, COLS.Posts.length).getValues()[0]);
}

/**
 * 여러 행을 읽습니다. 멀리 떨어진 행(몇 달에 걸친 타래, 세계관별 글)은 사이 행까지 통째로 읽지 않고
 * 가까운 것끼리 묶어 몇 번에 나눠 읽습니다. 글이 많아져도 읽는 양이 늘지 않게 합니다.
 */
function readRowsOf_(sheetName, rows) {
  if (!rows.length) return [];
  const archive = sheetName === SH.ARCHIVE;
  const byRow = rawRows_(sheetName, rows);
  return rows.map(function (r) { return archive ? rowToArchivePost_(byRow[r]) : rowToPost_(byRow[r]); });
}
/** 행 번호 → 풀지 않은 행 값 */
function rawRows_(sheetName, rows) {
  const byRow = {};
  if (!rows.length) return byRow;
  const sorted = rows.slice().sort(function (a, b) { return a - b; });
  const segs = rowSegments_(sorted, 40, 12);
  const sh = sh_(sheetName);
  const width = COLS[sheetName].length;
  segs.forEach(function (g) {
    const vals = sh.getRange(g[0], 1, g[1] - g[0] + 1, width).getValues();
    for (let i = 0; i < vals.length; i++) byRow[g[0] + i] = vals[i];
  });
  return byRow;
}
/** 정렬된 행 번호를 [시작, 끝] 구간으로 묶습니다. 틈이 gap 이하면 합치고, 구간이 max개를 넘으면 가장 좁은 틈부터 합칩니다 */
function rowSegments_(sorted, gap, max) {
  const segs = [];
  sorted.forEach(function (r) {
    const last = segs[segs.length - 1];
    if (last && r - last[1] <= gap) last[1] = Math.max(last[1], r);
    else segs.push([r, r]);
  });
  while (segs.length > max) {
    let best = 1;
    for (let i = 2; i < segs.length; i++) if (segs[i][0] - segs[i - 1][1] < segs[best][0] - segs[best - 1][1]) best = i;
    segs[best - 1][1] = segs[best][1];
    segs.splice(best, 1);
  }
  return segs;
}
function readPostRows_(rows) { return readRowsOf_(SH.POSTS, rows); }

function byTime_(a, b) { return (a.createdAt - b.createdAt) || (a.id - b.id); }

function timeline_(beforeId, au) {
  if (au !== undefined && au !== null && au !== '' && au !== 'all') return timelineAu_(beforeId, Number(au) || 0);
  const last = lastPostId_();
  let end = beforeId ? Math.min(Number(beforeId) - 1, last) : last;
  const size = CONFIG.PAGE_SIZE;
  let posts = [];
  let guard = 0;
  while (posts.length < size && end >= 1 && guard++ < 8) {
    const from = Math.max(1, end - size + 1);
    posts = readPostRange_(from, end).filter(function (p) { return !p.deleted; }).concat(posts);
    end = from - 1;
  }
  posts = posts.slice(-size).reverse(); // 최신순
  const oldest = posts.length ? posts[posts.length - 1].id : 0;
  return { posts: posts, lastId: last, hasMore: oldest > 1 || (posts.length === 0 && end >= 1) };
}

/** 한 세계관의 글만. 삭제·세계관 두 칸(바로 붙어 있음)만 먼저 읽고 고른 글만 풉니다 */
function timelineAu_(beforeId, au) {
  const last = lastPostId_();
  const end = beforeId ? Math.min(Number(beforeId) - 1, last) : last;
  if (end < 1) return { posts: [], lastId: last, hasMore: false, au: au };
  const vals = sh_(SH.POSTS).getRange(2, PI.deleted + 1, end, 2).getValues(); // [deleted, au]
  const ids = [];
  for (let i = 0; i < vals.length; i++) {
    if (!isTrue_(vals[i][0]) && (Number(vals[i][1]) || 0) === au) ids.push(i + 1);
  }
  const size = CONFIG.PAGE_SIZE;
  const pick = ids.slice(-size);
  const posts = readPostRows_(pick.map(function (id) { return id + 1; })).reverse();
  return { posts: posts, lastId: last, hasMore: ids.length > size, au: au };
}

/** 사이트 글(Posts)의 세계관 칸 전체 */
function auColumn_() { return postColumn_(PI.au); }
/** 사이트 글(Posts)의 숫자 칸 하나 전체 */
function postColumn_(i) {
  const sh = sh_(SH.POSTS);
  const n = sh.getLastRow() - 1;
  return n > 0 ? sh.getRange(2, i + 1, n, 1).getValues().map(function (r) { return Number(r[0]) || 0; }) : [];
}

function pageFromRows_(rows, beforeId, filterFn) {
  if (beforeId) rows = rows.filter(function (r) { return r - 1 < Number(beforeId); });
  const size = CONFIG.PAGE_SIZE;
  const pick = rows.slice(-size);
  const posts = readPostRows_(pick).filter(filterFn).reverse();
  return { posts: posts, hasMore: rows.length > size, cursor: pick.length ? pick[0] - 1 : 0 };
}

function mentionIds_(content, users, selfId, parent) {
  const set = {};
  let m;
  MENTION_RE.lastIndex = 0;
  while ((m = MENTION_RE.exec(content))) {
    const h = m[2].toLowerCase();
    const u = users.filter(function (x) { return x.handle.toLowerCase() === h; })[0];
    if (u) set[u.id] = true;
  }
  if (parent && parent.userId > 0) set[parent.userId] = true; // 0·음수(봇)는 사람이 아님
  delete set[selfId];
  return Object.keys(set).map(Number).sort(function (a, b) { return a - b; });
}

function mentionStr_(ids) { return ids.length ? ',' + ids.join(',') + ',' : ''; }

// ═══════════════════════════════ 클라이언트에서 부르는 함수 ═══════════════════════════════
// (이름 끝에 _ 가 붙은 함수는 브라우저에서 부를 수 없습니다)

// 1. 계정 ────────────────────────────────────────────────
function apiSignup(form) {
  form = form || {};
  const handle = String(form.handle || '').trim();
  const pw = String(form.password || '');
  if (!HANDLE_RE.test(handle)) throw new Error('아이디는 영문, 숫자, _를 사용해 2~20자로 정해 주세요.');
  if (pw.length < 6 || pw.length > 100) throw new Error('비밀번호는 6자 이상으로 정해 주세요.');
  const issue = inviteIssue_(CONFIG.INVITE_CODE);
  if (issue) throw new Error(issue);
  takeRate_('invite', 20, 3600);
  if (String(form.invite || '').trim() !== String(CONFIG.INVITE_CODE).trim()) throw new Error('가입 코드가 맞지 않습니다.');
  const pwHash = hashPwV2_(pw);

  return withLock_(function () {
    clearUsersCache_();
    const users = readUsers_();
    if (CONFIG.MAX_ACCOUNTS > 0 && users.length >= CONFIG.MAX_ACCOUNTS) {
      throw new Error('이 사이트는 계정을 ' + CONFIG.MAX_ACCOUNTS + '개까지만 만들 수 있습니다.');
    }
    if (users.some(function (u) { return u.handle.toLowerCase() === handle.toLowerCase(); })) {
      throw new Error('@' + handle + ' 은(는) 이미 사용 중인 아이디입니다.');
    }
    if (handle.toLowerCase() === botHandle_().toLowerCase()) throw new Error('@' + handle + ' 은(는) 자동봇 아이디라서 사용할 수 없습니다. 다른 아이디를 정해 주세요.');
    if (npcHandleTaken_(handle, 0)) throw new Error('@' + handle + ' 은(는) NPC가 사용 중인 아이디입니다. 다른 아이디를 정해 주세요.');
    const sh = sh_(SH.USERS);
    const id = sh.getLastRow(); // 1행은 머리글
    ensureRows_(sh, id + 1);
    const now = Date.now();
    const color = DEFAULT_COLORS[(id - 1) % DEFAULT_COLORS.length];
    sh.getRange(id + 1, 1, 1, COLS.Users.length).setValues([[
      id, txt_(handle), txt_(enc_(handle, 'user:' + id + ':displayName')), '', '', '', txt_(color), txt_(pwHash), '', now, now, '',
    ]]);
    clearUsersCache_();
    const token = insertSession_(id);
    bumpRev_([]);
    return { token: token, isNew: true };
  });
}

function apiLogin(form) {
  form = form || {};
  const handle = String(form.handle || '').trim().replace(/^@/, '');
  const pw = String(form.password || '');
  if (!HANDLE_RE.test(handle)) throw new Error('아이디 또는 비밀번호가 맞지 않습니다.');
  // 15분에 10번까지. 틀리면 그 아이디로는 잠시 로그인이 막힙니다(시트 메뉴 '로그인 잠금 풀기'로 바로 풀 수 있음)
  const key = 'login_' + handle.toLowerCase();
  takeRate_(key, 10, 900);
  const u = readUsers_().filter(function (x) { return x.handle.toLowerCase() === handle.toLowerCase(); })[0];
  const check = u ? verifyPw_(pw, u) : { ok: false };
  if (!check.ok) throw new Error('아이디 또는 비밀번호가 맞지 않습니다.');
  clearRate_(key);
  const newHash = check.upgrade ? hashPwV2_(pw) : '';
  const token = withLock_(function () {
    if (newHash) savePwHash_(u.id, newHash); // 예전 방식 해시를 새 방식으로 바꿔 저장
    cleanupSessions_();
    return insertSession_(u.id);
  });
  return { token: token };
}

function apiLogout(token) {
  let me;
  try { me = auth_(token); } catch (e) { return true; }
  withLock_(function () {
    const rows = findRows_(SH.SESSIONS, 'tokenHash', me.tokenHash, true);
    if (rows.length) sh_(SH.SESSIONS).getRange(rows[0], 1, 1, 4).clearContent();
  });
  cache_().remove('sess_' + me.tokenHash);
  return true;
}

function apiChangePassword(token, oldPw, newPw) {
  const me = auth_(token);
  newPw = String(newPw || '');
  takeRate_('pw_' + me.id, 10, 900);
  if (!verifyPw_(String(oldPw || ''), me).ok) throw new Error('현재 비밀번호가 맞지 않습니다.');
  clearRate_('pw_' + me.id);
  if (newPw.length < 6 || newPw.length > 100) throw new Error('새 비밀번호는 6자 이상으로 정해 주세요.');
  const h = hashPwV2_(newPw);
  withLock_(function () { savePwHash_(me.id, h); });
  return true;
}

// 2. 프로필 ────────────────────────────────────────────────
function apiUpdateProfile(token, form) {
  const me = auth_(token);
  form = form || {};
  const displayName = cleanLine_(form.displayName, 30, '이름');
  if (!displayName) throw new Error('이름을 입력해 주세요.');
  const bio = cleanText_(form.bio, 300, '소개');
  // 프로필 항목을 보내지 않으면(마스토돈 가져오기 등) 있던 것을 그대로 둡니다
  const fields = form.fields === undefined ? null : cleanFields_(form.fields);
  const avatarUrl = cleanUrl_(form.avatarUrl);
  const headerUrl = cleanUrl_(form.headerUrl);
  const color = cleanColor_(form.color) || me.color;
  withLock_(function () {
    const sh = sh_(SH.USERS);
    const ad = 'user:' + me.id + ':';
    sh.getRange(me.id + 1, UI.displayName + 1, 1, 5).setValues([[
      txt_(enc_(displayName, ad + 'displayName')), txt_(enc_(bio, ad + 'bio')),
      txt_(enc_(avatarUrl, ad + 'avatarUrl')), txt_(enc_(headerUrl, ad + 'headerUrl')), txt_(color),
    ]]);
    if (fields !== null) sh.getRange(me.id + 1, UI.fields + 1).setValue(fields.length ? txt_(enc_(JSON.stringify(fields), ad + 'fields')) : '');
    sh.getRange(me.id + 1, UI.updatedAt + 1).setValue(Date.now());
    clearUsersCache_();
    bumpRev_([]);
  });
  return publicUser_(readUsers_().filter(function (u) { return u.id === me.id; })[0]);
}

/** 프로필 이미지 올리기: 드라이브 '역극 이미지' 폴더에 저장하고 링크 공개로 바꿉니다 */
function apiUploadImage(token, dataUrl, kind) {
  const me = auth_(token);
  takeRate_('upload_' + me.id, 30, 3600);
  const m = String(dataUrl || '').match(/^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw new Error('jpg, png, webp, gif 이미지만 올릴 수 있습니다.');
  const bytes = Utilities.base64Decode(m[2]);
  if (bytes.length > 4 * 1024 * 1024) throw new Error('이미지는 4MB 이하만 올릴 수 있습니다.');
  const ext = m[1].split('/')[1].replace('jpeg', 'jpg');
  const kinds = { avatar: 1, header: 1, logo: 1, background: 1 };
  const blob = Utilities.newBlob(bytes, m[1], (kinds[kind] ? kind : 'avatar') + '_' + me.handle + '_' + Date.now() + '.' + ext);
  const file = folder_('IMAGE_FOLDER_ID', CONFIG.IMAGE_FOLDER_NAME).createFile(blob);
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e) {
    file.setTrashed(true);
    throw new Error('이 구글 계정은 링크 공개 공유가 막혀 있어 이미지를 업로드할 수 없습니다. 이미지 주소를 직접 입력해 주세요.');
  }
  return 'https://lh3.googleusercontent.com/d/' + file.getId();
}

// 3. 타임라인·실시간 ────────────────────────────────────────────────
/** client: { siteUrl, origin } 따로 올린 사이트가 자기 주소를 알려 줍니다(공유 링크·알림·예전 주소 안내에 씀) */
function apiBootstrap(token, client) {
  const me = auth_(token);
  ensureEncrypted_();
  ensureSchema_();
  rememberSite_(client);
  const rev = getRev_(); // 글보다 먼저 읽어야 놓치는 변경이 없습니다
  const tl = timeline_(0);
  const theme = readTheme_();
  return {
    me: publicUser_(me),
    users: readUsers_().map(publicUser_),
    aus: liveAus_().map(publicAu_),
    npcs: publicNpcs_(),
    sched: schedCounts_(me.id),
    bot: publicBot_(botConfig_()),
    plugins: publicPlugins_(installedPlugins_()),
    rev: rev,
    posts: view_(tl.posts, me.id),
    lastId: tl.lastId,
    hasMore: tl.hasMore,
    now: Date.now(),
    cfg: publicConfig_(),
    theme: theme,
    themeV: themeV_(),
    myTheme: readMyTheme_(me.id, theme.fonts),
    bookmarks: bookmarkIds_(me.id),
    pins: pinIds_(me.id),
  };
}

/**
 * config.js에 siteUrl을 적었으면 그 주소를 그대로 씁니다.
 * 안 적었으면: 아직 저장된 주소가 없을 때, 또는 저장된 게 xxx.pages.dev인데 내 도메인으로 들어왔을 때만 지금 주소를 저장합니다.
 * (설정 화면에서 직접 저장한 주소를 다른 주소로 들어온 접속이 덮어쓰지 않도록)
 */
function rememberSite_(client) {
  if (CONFIG.SITE_URL || !client) return;
  const props = props_();
  const cur = normSite_(props.getProperty('SITE_URL'));
  const explicit = normSite_(client.siteUrl);
  if (explicit) {
    if (cur !== explicit) props.setProperty('SITE_URL', explicit);
    return;
  }
  const origin = normSite_(client.origin);
  if (!origin || origin === cur) return;
  const pagesDev = function (u) { return /\.pages\.dev\/$/.test(u); };
  if (!cur || (pagesDev(cur) && !pagesDev(origin))) props.setProperty('SITE_URL', origin);
}

/** 설정 화면에서 사이트 주소(내 도메인) 저장. 그 주소에 이 사이트가 실제로 올라가 있는지 확인합니다 */
function apiSaveSiteUrl(token, url) {
  const me = auth_(token);
  if (CONFIG.SITE_URL) throw new Error('사이트 주소는 Code.gs의 CONFIG.SITE_URL로 지정되어 있습니다. 변경하려면 코드에서 수정한 뒤 새 버전으로 배포하세요.');
  url = String(url || '').trim();
  if (!url) {
    props_().deleteProperty('SITE_URL');
    return publicConfig_();
  }
  if (!/^[a-z]+:\/\//i.test(url)) url = 'https://' + url;
  url = url.replace(/^(https:\/\/[^/?#]+)[/?#].*$/i, '$1/');
  const v = normSite_(url);
  if (!v) throw new Error('https://로 시작하는 도메인 주소를 입력해 주세요. 예: https://rp.example.com');
  takeRate_('site_' + me.id, 10, 3600);
  let found = false;
  try {
    const r = UrlFetchApp.fetch(v, { muteHttpExceptions: true, followRedirects: true });
    const body = r.getContentText();
    found = r.getResponseCode() === 200 && /<script src="config\.js/.test(body) && /(?:app|manifest)\.webmanifest/.test(body);
  } catch (e) { found = false; }
  if (!found) {
    throw new Error('그 주소에서 이 사이트를 찾지 못했습니다. Cloudflare에서 도메인 연결이 완료되어 https로 열리는지 확인하세요. ' +
      '확인이 계속 되지 않으면 site/config.js의 siteUrl에 주소를 입력해 다시 올려도 됩니다.');
  }
  props_().setProperty('SITE_URL', v);
  return publicConfig_();
}

/** au: 생략하거나 'all'이면 전체, 0이면 기본, 숫자면 그 세계관만 */
function apiTimeline(token, beforeId, au) {
  const me = auth_(token);
  const r = timeline_(Number(beforeId) || 0, au);
  r.posts = view_(r.posts, me.id);
  return r;
}

/**
 * 몇 초마다 불리는 함수. 바뀐 게 없으면 시트를 읽지 않고 바로 돌아갑니다.
 * _typing: 예전 '쓰는 중' 표시용 자리(지금은 쓰지 않음. 예전 화면이 보내도 무시)
 * visible: 화면을 실제로 보고 있으면 true. 뒤에 열어 둔 탭은 false라서 알림을 막지 않습니다.
 */
function apiPoll(token, sinceId, sinceRev, _typing, themeV, visible) {
  const me = auth_(token);
  const c = cache_();
  const now = Date.now();
  if (visible !== false) c.put('look_' + me.id, String(now), 120); // 알림 건너뛰기용

  const rev = getRev_();
  const out = { rev: rev, now: now, themeV: themeV_() };
  schedKick_(now); // 때가 지난 예약 글이 있으면 지금 올립니다(구글 트리거가 늦을 때)
  if (Number(themeV) !== out.themeV) { // 꾸미기가 바뀌었으면(사이트 꾸미기 또는 내 다른 기기에서 바꾼 내 꾸미기) 함께 보냅니다
    out.theme = readTheme_();
    out.myTheme = readMyTheme_(me.id, out.theme.fonts);
  }
  sinceRev = Number(sinceRev);
  sinceId = Number(sinceId) || 0;
  if (rev === sinceRev) return out;

  schemaReady_();
  const log = getLog_();
  if (!(sinceRev >= log.floor)) {
    out.resync = true;
    return out;
  }
  const last = lastPostId_();
  const to = Math.min(last, sinceId + 100);
  out.posts = view_(readPostRange_(sinceId + 1, to), me.id);
  out.lastId = Math.max(sinceId, to);
  out.more = to < last;
  if (out.more) out.rev = sinceRev; // 나머지를 다음 호출에서 마저 받도록

  const seen = {};
  const changed = [];
  log.items.forEach(function (e) {
    if (e[0] > sinceRev && (e[1] <= sinceId || e[1] > ARCHIVE_BASE) && !seen[e[1]]) {
      seen[e[1]] = true;
      changed.push(e[1]);
    }
  });
  out.updated = view_(changed.map(readPost_).filter(Boolean), me.id);
  out.users = readUsers_().map(publicUser_);
  out.aus = liveAus_().map(publicAu_);
  out.npcs = publicNpcs_();
  out.sched = schedCounts_(me.id);
  out.bot = publicBot_(botConfig_());
  out.plugins = publicPlugins_(installedPlugins_());
  return out;
}

// 4. 글·멘션·타래 ────────────────────────────────────────────────
/**
 * auId: 새 타래의 세계관(0 = 기본). 답글은 이 값을 무시하고 원래 타래의 세계관을 따릅니다
 * cw: 내용 경고 문구(없으면 '')
 */
function apiCreatePost(token, content, replyToId, auId, cw, _media, npcArg, eventArg) {
  return createPost_(auth_(token), content, replyToId, auId, cw, npcArg, eventArg);
}
/**
 * 글 올리기(예약 글도 이 함수로). npcArg: NPC로 올리기({ id } 또는 이번 글만 { name, avatarUrl, color })
 * eventArg: 타래 첫 글의 장소·날짜
 */
function createPost_(me, content, replyToId, auId, cw, npcArg, eventArg) {
  schemaReady_();
  content = cleanText_(content, postMax_(), '글');
  if (!content.trim()) throw new Error('내용을 입력해 주세요.');
  cw = cleanLine_(cw, CW_MAX, 'CW 문구');
  replyToId = Number(replyToId) || 0;
  const event = replyToId ? null : (cleanEvent_(eventArg) || null); // 장소·날짜는 타래 첫 글에만
  const npcPick = cleanNpcPick_(npcArg);
  const users = readUsers_();
  const chosenAu = replyToId ? 0 : auId_(auId);
  const npcRows = (npcPick && npcPick.id) || content.indexOf('@') >= 0 ? readNpcs_() : [];
  // 자동봇: 이 글이 봇을 불렀고 명령이 있으면 결과를 먼저 뽑아 둡니다(같은 잠금 안에서 바로 아래 줄에 답글로 씀)
  let botLines = [];
  if (content.indexOf('[') >= 0) {
    const b = botConfig_();
    if (callsBot_(content, b, users)) botLines = botRun_(content, b, botExtras_(installedPlugins_()));
  }
  let botPost = null;
  let notifyAll = [];
  let npcName = '';

  const post = withLock_(function () {
    const sh = sh_(SH.POSTS);
    let parent = null;
    let rootId = 0;
    let au = chosenAu;
    if (replyToId) {
      parent = readPost_(replyToId);
      if (!parent || parent.deleted || hiddenFor_(parent, me.id)) throw new Error('답글을 달 글이 없거나 삭제되었습니다.');
      rootId = parent.rootId;
      au = parent.au || 0;
    }
    npcUseCheck_(npcPick, npcRows, au);
    const id = sh.getLastRow(); // 1행은 머리글
    const rows = 1 + (botLines.length ? 1 : 0);
    ensureRows_(sh, id + rows);
    if (!rootId) rootId = id;
    // 봇 답글에 이어 쓰면, 봇을 부른 사람에게 답글을 단 것으로 봅니다(알림이 그 사람에게 가도록)
    const mp = parent && parent.userId === BOT_ID ? (readPost_(parent.replyToId) || null) : parent;
    const mpNpc = !!(mp && mp.npc);
    // 알림 받는 멤버: mentions(모두에게 보임)와, NPC 때문에 받는 멤버(npcTo: 그 멤버에게만 보임)를 나눕니다.
    // NPC 글에 단 답글의 원글 쓴 멤버, @NPC로 부른 멤버가 npcTo라서 NPC를 쓴 사람이 드러나지 않습니다
    const mentions = mentionIds_(content, users, me.id, mp && !mpNpc ? mp : null);
    const npcTo = withNpcMentions_(mpNpc && ownerOf_(mp) > 0 ? [ownerOf_(mp)] : [], npcMentionUids_(content, npcRows, parent ? rootId : 0, users), me.id)
      .filter(function (uid) { return mentions.indexOf(uid) < 0; });
    notifyAll = mentions.concat(npcTo).sort(function (a, b) { return a - b; });
    const now = Date.now();
    const npcCol = npcPick ? (npcPick.id || -1) : '';
    const encNpc = npcPick && !npcPick.id ? enc_(JSON.stringify({ name: npcPick.name, avatarUrl: npcPick.avatarUrl, color: npcPick.color }), 'post:' + id + ':npc') : '';
    const values = [[
      id, me.id, txt_(enc_(content, 'post:' + id)), now, replyToId || '', rootId, txt_(mentionStr_(mentions)), '', false, au || '',
      txt_(enc_(cw, 'post:' + id + ':cw')), '', '', npcCol, txt_(encNpc), txt_(mentionStr_(npcTo)), txt_(encEvent_(event, id)),
    ]];
    if (botLines.length) {
      const bid = id + 1;
      const text = botLines.join('\n').slice(0, postMax_());
      // 봇의 답글은 봇을 부른 사람과 그 글에서 멘션된 사람의 알림창에 들어갑니다(앱 알림·이메일은 보내지 않음)
      // NPC로 부른 봇이면 부른 사람은 그 사람에게만 보이게(npcTo)
      const botPub = (npcPick ? [] : [me.id]).concat(mentions.filter(function (uid) { return uid !== me.id && uid > 0; })).sort(function (a, b) { return a - b; });
      const botHid = (npcPick ? [me.id] : []).concat(npcTo).filter(function (uid) { return botPub.indexOf(uid) < 0; }).sort(function (a, b) { return a - b; });
      values.push([bid, BOT_ID, txt_(enc_(text, 'post:' + bid)), now + 1, id, rootId, txt_(mentionStr_(botPub)), '', false, au || '',
        txt_(enc_(cw, 'post:' + bid + ':cw')), '', '', '', '', txt_(mentionStr_(botHid)), '']);
      botPost = { id: bid, userId: BOT_ID, content: text, createdAt: now + 1, replyToId: id, rootId: rootId, editedAt: 0, deleted: false, au: au, cw: cw, pub: false, pubKey: '',
        // 화면에는 보는 사람(나) 기준으로: 다른 사람에게만 보이는 받는 사람은 보내지 않음
        mentions: botPub.concat(npcPick ? [me.id] : []).sort(function (a, b) { return a - b; }) };
    }
    sh.getRange(id + 1, 1, rows, COLS.Posts.length).setValues(values);
    bumpRev_([]);
    const out = {
      id: id, userId: me.id, content: content, createdAt: now, replyToId: replyToId,
      rootId: rootId, mentions: mentions, editedAt: 0, deleted: false, au: au, cw: cw, pub: false, pubKey: '',
    };
    if (event) out.event = event;
    if (npcPick) {
      npcPost_(out, npcCol, encNpc, me.id);
      out.npc.mine = true;
      const nr = npcPick.id ? publicNpcs_(npcRows.filter(function (x) { return x.id === npcPick.id; }))[0] : null;
      npcName = npcPick.id ? (nr ? nr.name : 'NPC') : npcPick.name;
    }
    return out;
  });
  // 알림은 사람이 쓴 글로만. 앱 알림·이메일은 숨은 받는 사람(npcTo)까지, NPC 글이면 NPC 이름으로
  notifyNewPost_(Object.assign({}, post, { mentions: notifyAll, npcName: npcName }), me);
  viewOne_(post, me.id);
  if (botPost) post.bot = botPost;
  return post;
}

function apiEditPost(token, postId, content, cw, _media, eventArg) {
  const me = auth_(token);
  const archived = Number(postId) > ARCHIVE_BASE;
  const limit = archived ? IMPORT_MAX_LENGTH : postMax_();
  content = cleanText_(content, limit, '글');
  if (!content.trim()) throw new Error('내용을 입력해 주세요.');
  cw = cleanLine_(cw, archived ? CW_IMPORT_MAX : CW_MAX, 'CW 문구');
  const users = readUsers_();
  const npcRows = !archived && content.indexOf('@') >= 0 ? readNpcs_() : [];
  return withLock_(function () {
    const loc = locate_(postId);
    const p = readPost_(postId);
    if (!loc || !p || p.deleted) throw new Error('글을 찾을 수 없습니다.');
    if (ownerOf_(p) !== me.id) throw new Error('내 글만 수정할 수 있습니다.');
    let parent = p.replyToId ? readPost_(p.replyToId) : null;
    if (parent && parent.userId === BOT_ID) parent = readPost_(parent.replyToId) || null;
    const pNpc = !!(parent && parent.npc);
    const mentions = mentionIds_(content, users, me.id, parent && !pNpc ? parent : null);
    const npcTo = archived ? [] : withNpcMentions_(pNpc && ownerOf_(parent) > 0 ? [ownerOf_(parent)] : [], npcMentionUids_(content, npcRows, p.rootId, users), me.id)
      .filter(function (uid) { return mentions.indexOf(uid) < 0; });
    // 장소·날짜(타래 첫 글): 보내지 않으면 그대로, false면 지움
    const ev = p.rootId === p.id ? cleanEvent_(eventArg) : undefined;
    const now = Date.now();
    const fit = fitEnc_(content, 'post:' + p.id);
    if (fit.text.length < content.length) throw new Error('이모지가 많아 너무 깁니다. 조금 줄여 주세요.');
    const I = loc.archive ? AI : PI;
    loc.sh.getRange(loc.row, PI.content + 1).setValue(txt_(fit.enc));
    loc.sh.getRange(loc.row, PI.mentions + 1, 1, 2).setValues([[txt_(mentionStr_(mentions)), now]]);
    loc.sh.getRange(loc.row, I.cw + 1).setValue(txt_(enc_(cw, 'post:' + p.id + ':cw')));
    if (!archived) loc.sh.getRange(loc.row, PI.npcTo + 1).setValue(txt_(mentionStr_(npcTo)));
    if (ev !== undefined) loc.sh.getRange(loc.row, I.event + 1).setValue(txt_(encEvent_(ev, p.id)));
    sidxPut_(loc.archive, [[loc.row, content, cw]]); // 검색 색인도 고친 내용으로
    bumpRev_([p.id]);
    p.content = content;
    p.cw = cw;
    p.mentions = mentions;
    p.editedAt = now;
    if (!archived) hide_(p, '_npcTo', npcTo);
    if (ev !== undefined) { if (ev) p.event = ev; else delete p.event; }
    return viewOne_(p, me.id);
  });
}

function apiDeletePost(token, postId) {
  const me = auth_(token);
  return withLock_(function () {
    const loc = locate_(postId);
    const p = readPost_(postId);
    if (!loc || !p || p.deleted) return { id: Number(postId), deleted: true };
    const caller = p.userId === BOT_ID && p.replyToId ? readPost_(p.replyToId) : null;
    if (ownerOf_(p) !== me.id && !(caller && ownerOf_(caller) === me.id)) throw new Error('내 글만 삭제할 수 있습니다.');
    // 행(= 글 번호)은 남기고 내용·CW·멘션은 바로 비웁니다. 답글이 달린 글이면 타래에 '삭제된 글' 자리만 남습니다
    const width = COLS[loc.archive ? SH.ARCHIVE : SH.POSTS].length;
    const range = loc.sh.getRange(loc.row, 1, 1, width);
    range.setValues([rowOut_(tombstoneRow_(range.getValues()[0], loc.archive))]);
    dropPostMarks_(p.id);
    bumpRev_([p.id]);
    p.deleted = true;
    p.content = '';
    delete p.likes;
    delete p.event;
    return viewOne_(p, me.id);
  });
}

/** 타래 전체(첫 글부터 마지막 답글까지, 오래된 순) */
function apiThread(token, postId) {
  const me = auth_(token);
  const p = readPost_(postId);
  if (!p || hiddenFor_(p, me.id)) throw new Error('글을 찾을 수 없습니다.');
  const rootId = p.rootId;
  let posts = readRowsOf_(SH.ARCHIVE, findRows_(SH.ARCHIVE, 'rootId', String(rootId), true))
    .concat(readPostRows_(findRows_(SH.POSTS, 'rootId', String(rootId), true)))
    .filter(function (x) { return x.rootId === rootId; })
    .sort(byTime_);
  const hasReply = {};
  posts.forEach(function (x) { if (x.replyToId) hasReply[x.replyToId] = true; });
  posts = view_(posts.filter(function (x) { return !x.deleted || hasReply[x.id]; }), me.id);
  const root = posts.filter(function (x) { return x.id === rootId; })[0];
  return { rootId: rootId, focusId: p.id, posts: posts, au: root ? root.au : p.au };
}

// ── 알림·마음·답하지 않은 멘션 ──
// 알림창은 나를 멘션한 글(답글은 원글 쓴 사람을 멘션한 것으로 침, NPC 때문에 받는 것 포함)을 쓴 시각 순으로.
// 마스토돈에서 가져온 글(보관함)도 원래 날짜 자리에 들어갑니다.
/** 나를 부른 글의 목록 정보(지운 글·내가 쓴 글 빼고), 최근 것부터 */
function mentionMetas_(uid, metaP, metaA) {
  const tag = ',' + uid + ',';
  const want = { p: {}, a: {} };
  findRows_(SH.POSTS, 'mentions', tag, false).forEach(function (r) { want.p[r] = true; });
  findRows_(SH.POSTS, 'npcTo', tag, false).forEach(function (r) { want.p[r] = true; });
  if (archiveSheet_()) findRows_(SH.ARCHIVE, 'mentions', tag, false).forEach(function (r) { want.a[r] = true; });
  const out = [];
  [[SH.POSTS, 'p', metaP], [SH.ARCHIVE, 'a', metaA]].forEach(function (x) {
    if (!Object.keys(want[x[1]]).length) return;
    (x[2] || readMeta_(x[0])).forEach(function (m) {
      if (want[x[1]][m.rowNo] && !m.deleted && m.userId !== uid) out.push(m);
    });
  });
  return out.sort(function (a, b) { return (b.createdAt - a.createdAt) || (b.id - a.id); });
}
/** 쓴 시각 순 목록에서 한 쪽. cursor: '쓴 시각:글 번호'(그보다 앞의 것부터) */
function timePage_(list, before, uid) {
  const cur = String(before || '').split(':').map(Number);
  if (cur[0] > 0) list = list.filter(function (m) { return m.createdAt < cur[0] || (m.createdAt === cur[0] && m.id < (cur[1] || 0)); });
  const size = CONFIG.PAGE_SIZE;
  const pick = list.slice(0, size);
  const byId = {};
  [true, false].forEach(function (archive) {
    const rows = pick.filter(function (m) { return m.archive === archive; }).map(function (m) { return m.rowNo; });
    readRowsOf_(archive ? SH.ARCHIVE : SH.POSTS, rows).forEach(function (p) { byId[p.id] = p; });
  });
  const posts = view_(pick.map(function (m) { return byId[m.id]; }).filter(function (p) { return p && !p.deleted; }), uid);
  const last = pick[pick.length - 1];
  return { posts: posts, hasMore: list.length > size, cursor: last && list.length > size ? last.createdAt + ':' + last.id : 0 };
}
/** 나를 멘션했거나 내 글에 단 답글 */
function apiNotifications(token, beforeId) {
  const me = auth_(token);
  const hid = notifHidden_(me.id);
  const list = mentionMetas_(me.id).filter(function (m) {
    return !(m.archive ? m.id <= hid.beforeA : m.id <= hid.before) && !hid.ids[m.id];
  });
  return timePage_(list, beforeId, me.id);
}
/**
 * 답하지 않은 멘션(대기열): 자동봇 글이 아니고, 마음을 찍지 않았고, 직접 빼지 않았고,
 * 같은 타래에 그 뒤로 내가 쓴 글(NPC로 쓴 글 포함)이 없는 것. 알림창에서 지운 알림도 대기열에는 남습니다
 */
function unanswered_(uid) {
  const done = {};
  marks_(uid, 'done').forEach(function (m) { done[m.postId] = true; });
  const mine = {}; // 타래 → 내가 마지막으로 쓴 시각
  const metaP = readMeta_(SH.POSTS);
  const metaA = readMeta_(SH.ARCHIVE);
  metaP.concat(metaA).forEach(function (m) {
    if (m.userId === uid && !m.deleted && !(mine[m.rootId] >= m.createdAt)) mine[m.rootId] = m.createdAt;
  });
  const tag = ',' + uid + ',';
  return mentionMetas_(uid, metaP, metaA).filter(function (m) {
    return m.userId !== BOT_ID && m.likes.indexOf(tag) < 0 && !done[m.id] && !(mine[m.rootId] > m.createdAt);
  });
}
function apiUnanswered(token, before) {
  const me = auth_(token);
  const list = unanswered_(me.id);
  const r = timePage_(list, before, me.id);
  r.total = list.length;
  return r;
}
/** 대기열에서 하나 빼기(알림창의 알림과 글은 그대로) */
function apiMentionDone(token, postId) {
  const me = auth_(token);
  postId = Number(postId) || 0;
  withLock_(function () { addMark_(me.id, postId, 'done'); });
  return { id: postId };
}
/** 대기열 모두 비우기 */
function apiMentionDoneAll(token) {
  const me = auth_(token);
  return withLock_(function () {
    const list = unanswered_(me.id);
    if (list.length) {
      const sh = ensureSheet_(SH.MARKS);
      const row = sh.getLastRow() + 1;
      ensureRows_(sh, row + list.length - 1);
      const now = Date.now();
      sh.getRange(row, 1, list.length, COLS.Marks.length).setValues(list.map(function (m) { return [me.id, m.id, 'done', now]; }));
    }
    return { ok: true, n: list.length };
  });
}

/** 마음 찍기·취소. 멤버 모두에게 보입니다(글 아래 ♥ 수와 이름) */
function apiLike(token, postId, on) {
  const me = auth_(token);
  postId = Number(postId) || 0;
  return withLock_(function () {
    const loc = locate_(postId);
    const p = loc ? readPost_(postId) : null;
    if (!p || p.deleted || hiddenFor_(p, me.id)) throw new Error('글을 찾을 수 없습니다.');
    const cell = loc.sh.getRange(loc.row, (loc.archive ? AI : PI).likes + 1);
    const set = {};
    str_(cell.getValue()).split(',').filter(Boolean).forEach(function (u) { set[Number(u)] = true; });
    const had = !!set[me.id];
    if (on) set[me.id] = true; else delete set[me.id];
    const list = Object.keys(set).map(Number).sort(function (a, b) { return a - b; });
    if (had !== !!on) {
      cell.setValue(txt_(mentionStr_(list)));
      bumpRev_([postId]);
    }
    return { id: postId, likes: list };
  });
}

// ── 알림 삭제·북마크(Marks 시트) ──
function marks_(uid, kind) {
  // 읽기만 할 때는 탭을 만들지 않습니다(북마크·알림 삭제를 처음 쓸 때 생김)
  const sh = ss_().getSheetByName(SH.MARKS);
  const n = sh ? sh.getLastRow() : 0;
  if (n < 2) return [];
  return sh.getRange(2, 1, n - 1, COLS.Marks.length).getValues()
    .map(function (r, i) { return { row: i + 2, userId: Number(r[0]), postId: Number(r[1]), kind: String(r[2]), at: Number(r[3]) || 0 }; })
    .filter(function (m) { return m.userId === uid && m.kind === kind; });
}
function addMark_(uid, postId, kind) {
  if (marks_(uid, kind).some(function (m) { return m.postId === postId; })) return false;
  const sh = ensureSheet_(SH.MARKS);
  const row = sh.getLastRow() + 1;
  ensureRows_(sh, row);
  sh.getRange(row, 1, 1, COLS.Marks.length).setValues([[uid, postId, kind, Date.now()]]);
  return true;
}
function dropMarks_(list) {
  if (!list.length) return;
  const sh = ensureSheet_(SH.MARKS);
  list.map(function (m) { return m.row; }).sort(function (a, b) { return b - a; }).forEach(function (r) { sh.deleteRow(r); });
}
// 글을 삭제하면 그 글의 북마크·알림 삭제 표시도 지웁니다(모든 사람)
function dropPostMarks_(postId) {
  const sh = ss_().getSheetByName(SH.MARKS);
  const n = sh ? sh.getLastRow() : 0;
  if (n < 2) return;
  const rows = [];
  sh.getRange(2, 2, n - 1, 1).getValues().forEach(function (r, i) { if (Number(r[0]) === postId) rows.push({ row: i + 2 }); });
  dropMarks_(rows);
}
function notifHidden_(uid) {
  const ids = {};
  marks_(uid, 'hide').forEach(function (m) { ids[m.postId] = true; });
  return { before: Number(props_().getProperty('NOTIF_CLEAR_' + uid) || 0),
    beforeA: Number(props_().getProperty('NOTIF_CLEAR_A_' + uid) || 0), ids: ids };
}
/** 알림창에서 알림 하나 삭제(글은 그대로) */
function apiHideNotification(token, postId) {
  const me = auth_(token);
  postId = Number(postId) || 0;
  withLock_(function () { addMark_(me.id, postId, 'hide'); });
  return { id: postId };
}
/** 지금까지 받은 알림 모두 삭제(글은 그대로) */
function apiClearNotifications(token) {
  const me = auth_(token);
  withLock_(function () {
    const last = Math.max(0, sh_(SH.POSTS).getLastRow() - 1);
    const ash = archiveSheet_();
    const lastA = ash && ash.getLastRow() > 1 ? ARCHIVE_BASE + ash.getLastRow() - 1 : 0;
    props_().setProperties({ ['NOTIF_CLEAR_' + me.id]: String(last), ['NOTIF_CLEAR_A_' + me.id]: String(lastA) });
    dropMarks_(marks_(me.id, 'hide').filter(function (m) { return m.postId <= last || (m.postId > ARCHIVE_BASE && m.postId <= lastA); }));
  });
  return { ok: true };
}
const BOOKMARK_MAX = 5000;
/** on이면 북마크에 추가, 아니면 삭제 */
function apiBookmark(token, postId, on) {
  const me = auth_(token);
  postId = Number(postId) || 0;
  return withLock_(function () {
    const mine = marks_(me.id, 'bm');
    if (!on) {
      dropMarks_(mine.filter(function (m) { return m.postId === postId; }));
      return { id: postId, on: false };
    }
    const p = postId > 0 && postId < ARCHIVE_BASE ? readPost_(postId) : null;
    if (!p || p.deleted) throw new Error('글을 찾을 수 없습니다.');
    if (mine.length >= BOOKMARK_MAX) throw new Error('북마크는 ' + BOOKMARK_MAX.toLocaleString('ko-KR') + '개까지 가능합니다.');
    addMark_(me.id, postId, 'bm');
    return { id: postId, on: true };
  });
}
/** 북마크한 글: 최근에 북마크한 것부터. cursor는 '북마크한 시각:글 번호'(같은 때 북마크한 글이 쪽 경계에서 빠지지 않게) */
function apiBookmarks(token, before) {
  const me = auth_(token);
  const cur = String(before || '').split(':').map(Number);
  const bt = cur[0] > 0 ? cur[0] : Number.MAX_SAFE_INTEGER;
  const bid = cur[0] > 0 && cur[1] > 0 ? cur[1] : Number.MAX_SAFE_INTEGER;
  const list = marks_(me.id, 'bm')
    .filter(function (m) { return m.at < bt || (m.at === bt && m.postId < bid); })
    .sort(function (a, b) { return b.at - a.at || b.postId - a.postId; });
  const size = CONFIG.PAGE_SIZE;
  const pick = list.slice(0, size);
  const byId = {};
  readPostRows_(pick.map(function (m) { return m.postId + 1; })).forEach(function (p) { byId[p.id] = p; });
  const posts = view_(pick.map(function (m) { return byId[m.postId]; }).filter(function (p) { return p && !p.deleted; }), me.id);
  const last = pick[pick.length - 1];
  return { posts: posts, hasMore: list.length > size, cursor: last ? last.at + ':' + last.postId : '' };
}
function bookmarkIds_(uid) {
  try { return marks_(uid, 'bm').map(function (m) { return m.postId; }); } catch (e) { return []; }
}

// 글 안의 주소(화면에서 링크가 되는 것과 같은 기준)
const LINK_RE = /https?:\/\/[^\s<>"']/i;
const LINK_SCAN = 60; // 링크 탭: 한 번에 풀어 보는 글 수

/** 프로필의 글. kind: ''(전체) · 'first'(타래를 시작한 글) · 'reply'(답글) · 'links'(본문에 링크가 있는 글). lite에는 이미지 첨부가 없어 'media'는 빈 목록 */
function apiUserPosts(token, userId, beforeId, au, kind) {
  const me = auth_(token);
  const r = userPosts_(userId, beforeId, au, kind);
  r.posts = view_(r.posts, me.id);
  // 글 탭 첫 쪽이면 고정한 글도 같이
  if ((!kind || kind === 'first') && !Number(beforeId)) r.pinned = view_(pinnedPosts_(Number(userId), au), me.id);
  return r;
}

// ── 프로필에 고정한 글(메인트, Marks 시트의 'pin') ──
const PIN_MAX = 5;
/** 고정한 글(지운 글은 빼고), 최근에 고정한 것부터 */
function pinnedPosts_(uid, au) {
  let list;
  try { list = marks_(uid, 'pin'); } catch (e) { return []; }
  const pick = au !== undefined && au !== null && au !== '' && au !== 'all';
  return list.sort(function (a, b) { return b.at - a.at; })
    .map(function (m) { return m.postId < ARCHIVE_BASE ? readPost_(m.postId) : null; })
    .filter(function (p) { return p && !p.deleted && p.userId === uid && (!pick || (p.au || 0) === (Number(au) || 0)); })
    .slice(0, PIN_MAX);
}
function pinIds_(uid) { return pinnedPosts_(uid, null).map(function (p) { return p.id; }); }
/** 내 글을 프로필 맨 위에 고정(on) / 해제. 내가 쓴 사이트 글만(NPC로 쓴 글은 빼고), PIN_MAX개까지 */
function apiPinPost(token, postId, on) {
  const me = auth_(token);
  postId = Number(postId) || 0;
  return withLock_(function () {
    const mine = marks_(me.id, 'pin');
    if (!on) {
      dropMarks_(mine.filter(function (m) { return m.postId === postId; }));
      return { id: postId, on: false };
    }
    const p = postId > 0 && postId < ARCHIVE_BASE ? readPost_(postId) : null;
    if (!p || p.deleted) throw new Error('글을 찾을 수 없습니다.');
    if (p.npc) throw new Error('NPC로 쓴 글은 프로필에 고정할 수 없습니다.');
    if (p.userId !== me.id) throw new Error('내가 쓴 글만 프로필에 고정할 수 있습니다.');
    if (mine.some(function (m) { return m.postId === postId; })) return { id: postId, on: true };
    if (pinIds_(me.id).length >= PIN_MAX) throw new Error('프로필에는 글을 ' + PIN_MAX + '개까지 고정할 수 있습니다. 고정한 글 하나를 해제한 뒤 다시 시도해 주세요.');
    addMark_(me.id, postId, 'pin');
    return { id: postId, on: true };
  });
}
function userPosts_(userId, beforeId, au, kind) {
  userId = Number(userId);
  let rows = findRows_(SH.POSTS, 'userId', String(userId), true);
  if (au !== undefined && au !== null && au !== '' && au !== 'all') {
    const col = auColumn_();
    const want = Number(au) || 0;
    rows = rows.filter(function (r) { return col[r - 2] === want; });
  }
  if (kind === 'first' || kind === 'reply') {
    const parents = postColumn_(PI.replyToId);
    rows = rows.filter(function (r) { return !parents[r - 2] === (kind === 'first'); });
  }
  const mine = function (p) { return !p.deleted && p.userId === userId; };
  if (kind === 'media') return { posts: [], hasMore: false, cursor: 0 };
  if (kind === 'links') return linkPostsFromRows_(rows, beforeId, mine);
  return pageFromRows_(rows, beforeId, mine);
}
/** 본문은 암호문이라 최근 글부터 조금씩 풀어 보며 고릅니다. 다 못 채우면 어디까지 봤는지(cursor)와 함께 돌려줍니다 */
function linkPostsFromRows_(rows, beforeId, filterFn) {
  if (beforeId) rows = rows.filter(function (r) { return r - 1 < Number(beforeId); });
  const size = CONFIG.PAGE_SIZE;
  const scan = rows.slice(-LINK_SCAN);
  const all = readPostRows_(scan).filter(filterFn).sort(function (a, b) { return b.id - a.id; });
  const hits = [];
  let cursor = 0;
  for (let i = 0; i < all.length && hits.length < size; i++) {
    cursor = all[i].id;
    if (LINK_RE.test(all[i].content || '')) hits.push(all[i]);
  }
  if (!all.length && scan.length) cursor = scan[0] - 1;
  const left = rows.length > scan.length || all.some(function (p) { return p.id < cursor; });
  return { posts: hits, hasMore: left, cursor: left ? cursor : 0 };
}

// 4-1. NPC ────────────────────────────────────────────────
function npcHandleTaken_(handle, exceptId) {
  const lc = String(handle || '').toLowerCase();
  return !!lc && readNpcs_().some(function (n) { return !n.deleted && n.id !== exceptId && n.handle.toLowerCase() === lc; });
}
/** NPC 만들기·고치기(멤버 누구나). form: { id?, name, handle, avatarUrl, color, bio, au } */
function apiSaveNpc(token, form) {
  const me = auth_(token);
  form = form || {};
  takeRate_('npc_' + me.id, 60, 600);
  const id = Number(form.id) || 0;
  const name = cleanLine_(form.name, 30, 'NPC 이름').trim();
  if (!name) throw new Error('NPC 이름을 입력해 주세요.');
  const handle = String(form.handle == null ? '' : form.handle).trim().replace(/^@/, '');
  if (handle && !HANDLE_RE.test(handle)) throw new Error('NPC 아이디는 영문, 숫자, _를 사용해 2~20자로 정해 주세요. 비워 두면 멘션할 수 없는 NPC가 됩니다.');
  const lc = handle.toLowerCase();
  const au = Number(form.au) || 0;
  if (au && !liveAus_().some(function (a) { return a.id === au; })) throw new Error('존재하지 않는 구분입니다.');
  const data = { name: name, avatarUrl: cleanUrl_(form.avatarUrl), color: cleanColor_(form.color) || NPC_COLOR, bio: cleanText_(form.bio, 300, 'NPC 소개') };
  return withLock_(function () {
    const rows = readNpcs_();
    if (lc) {
      if (readUsers_().some(function (u) { return u.handle.toLowerCase() === lc; })) throw new Error('@' + handle + ' 은(는) 멤버가 사용 중인 아이디입니다.');
      if (lc === botHandle_().toLowerCase()) throw new Error('@' + handle + ' 은(는) 자동봇 아이디입니다.');
      if (rows.some(function (n) { return !n.deleted && n.id !== id && n.handle.toLowerCase() === lc; })) throw new Error('@' + handle + ' 은(는) 다른 NPC가 사용 중인 아이디입니다.');
    }
    const sh = ensureSheet_(SH.NPCS);
    const now = Date.now();
    let nid = id;
    if (id) {
      const n = rows.filter(function (x) { return x.id === id; })[0];
      if (!n || n.deleted) throw new Error('없거나 삭제된 NPC입니다.');
      sh.getRange(n.row, NI.au + 1, 1, 2).setValues([[au || '', txt_(handle)]]);
      sh.getRange(n.row, NI.data + 1).setValue(txt_(enc_(JSON.stringify(data), 'npc:' + id)));
      sh.getRange(n.row, NI.updatedAt + 1).setValue(now);
    } else {
      if (rows.filter(function (n) { return !n.deleted; }).length >= NPC_MAX) throw new Error('NPC는 ' + NPC_MAX + '명까지 만들 수 있습니다.');
      nid = rows.reduce(function (m, n) { return Math.max(m, n.id); }, 0) + 1;
      const row = sh.getLastRow() + 1;
      ensureRows_(sh, row);
      sh.getRange(row, 1, 1, COLS.Npcs.length).setValues([[nid, au || '', txt_(handle), txt_(enc_(JSON.stringify(data), 'npc:' + nid)), me.id, now, now, false]]);
    }
    cache_().remove('npcs_pub');
    bumpRev_([]);
    return { npc: Object.assign({ id: nid, au: au, handle: handle }, data), npcs: publicNpcs_() };
  });
}
/** NPC 지우기: 목록에서만 빠지고, 이미 올린 글은 그 이름 그대로 남습니다 */
function apiDeleteNpc(token, npcId) {
  auth_(token);
  npcId = Number(npcId) || 0;
  return withLock_(function () {
    const n = readNpcs_().filter(function (x) { return x.id === npcId; })[0];
    if (!n || n.deleted) throw new Error('없거나 이미 삭제된 NPC입니다.');
    const sh = sh_(SH.NPCS);
    sh.getRange(n.row, NI.updatedAt + 1, 1, 2).setValues([[Date.now(), true]]);
    cache_().remove('npcs_pub');
    bumpRev_([]);
    return { id: npcId, npcs: publicNpcs_() };
  });
}

// 4-2. 마스토돈 좋아요(likes.json) ────────────────────────────────────────────────
// 내가 좋아요를 누른 글의 원래 주소를 HMAC 색인으로만 받아 둡니다. 가져온 글과 이어지면 마음이 되고,
// 아직 가져오지 않은 글(상대가 나중에 가져올 글)의 좋아요는 남겨 두었다가 그때 붙입니다.
function apiImportLikes(token, uris) {
  const me = auth_(token);
  if (!Array.isArray(uris) || uris.length > 1000) throw new Error('좋아요 목록 형식이 올바르지 않습니다.');
  const keys = {};
  uris.forEach(function (u) { if (typeof u === 'string' && /^https?:\/\/\S{1,500}$/.test(u)) keys[idx_(u)] = true; });
  const list = Object.keys(keys);
  withLock_(function () {
    const sh = ensureSheet_(SH.ILIKES);
    const last = sh.getLastRow();
    const have = {};
    if (last > 1) sh.getRange(2, 1, last - 1, 2).getValues().forEach(function (r) { if (Number(r[0]) === me.id) have[str_(r[1])] = true; });
    const add = list.filter(function (k) { return !have[k]; });
    if (add.length) {
      ensureRows_(sh, last + add.length);
      sh.getRange(last + 1, 1, add.length, 2).setValues(add.map(function (k) { return [me.id, txt_(k)]; }));
    }
  });
  return { saved: list.length };
}
/**
 * 받아 둔 좋아요 → 가져온 글의 마음. 들어간 것은 지워서, 나중에 마음을 취소해도 다시 생기지 않게 합니다.
 * 잠금 안에서(relinkArchive_) 부릅니다. 돌려주는 것: 마음이 바뀐 글 번호
 */
function applyImportLikes_() {
  const lsh = ss_().getSheetByName(SH.ILIKES);
  const ash = archiveSheet_();
  if (!lsh || lsh.getLastRow() < 2 || !ash || ash.getLastRow() < 2) return [];
  const pending = lsh.getRange(2, 1, lsh.getLastRow() - 1, 2).getValues();
  const n = ash.getLastRow() - 1;
  const uriCol = ash.getRange(2, AI.sourceUri + 1, n, 1).getValues();
  const delCol = ash.getRange(2, AI.deleted + 1, n, 1).getValues();
  const likeRange = ash.getRange(2, AI.likes + 1, n, 1);
  const likes = likeRange.getValues();
  const byUri = {};
  uriCol.forEach(function (r, i) { const k = normIdx_(r[0]); if (k) byUri[k] = i; });
  const keep = [];
  const changed = [];
  pending.forEach(function (r) {
    const uid = Number(r[0]);
    const i = byUri[str_(r[1])];
    if (!(uid > 0)) return;
    if (i === undefined || isTrue_(delCol[i][0])) { keep.push([uid, txt_(str_(r[1]))]); return; }
    const set = {};
    str_(likes[i][0]).split(',').filter(Boolean).forEach(function (u) { set[Number(u)] = true; });
    if (set[uid]) return;
    set[uid] = true;
    likes[i][0] = mentionStr_(Object.keys(set).map(Number).sort(function (a, b) { return a - b; }));
    if (changed.indexOf(ARCHIVE_BASE + i + 1) < 0) changed.push(ARCHIVE_BASE + i + 1);
  });
  if (changed.length) likeRange.setValues(likes.map(function (r) { return [txt_(str_(r[0]))]; }));
  if (keep.length !== pending.length) {
    lsh.getRange(2, 1, pending.length, 2).clearContent();
    if (keep.length) lsh.getRange(2, 1, keep.length, 2).setValues(keep);
  }
  return changed;
}

// 4-3. 예약 글 ────────────────────────────────────────────────
// 정한 시각에 Apps Script의 시간 트리거(runScheduledPosts)가 올립니다. 구글 트리거는 몇 분 늦을 수 있어서,
// 누군가 사이트를 열어 두고 있으면 화면이 새 글을 확인할 때(apiPoll) 때가 지난 예약 글을 바로 올립니다.
// 올릴 때 답글을 달 글이 지워졌거나 NPC가 없어졌으면 올리지 않고 '못 올림'으로 남겨, 쓴 사람에게 알림을 보냅니다.
const SCHED_MAX = 100;            // 한 사람이 기다리게 둘 수 있는 예약 글
const SCHED_MIN_AHEAD = 60 * 1000; // 1분 뒤부터
const SCHED_MAX_AHEAD = 366 * 24 * 3600 * 1000;
const SCHED_PER_RUN = 10;
function schedAt_(at) {
  const t = Math.round(Number(at) || 0);
  const now = Date.now();
  if (!(t > now + SCHED_MIN_AHEAD - 5000)) throw new Error('예약 시각은 지금부터 1분 뒤 이후로 정해 주세요.');
  if (t > now + SCHED_MAX_AHEAD) throw new Error('예약은 1년 안으로만 할 수 있습니다.');
  return t;
}
/** 예약 글 시트 전체(행 번호와 함께) */
function readSched_() {
  const sh = ss_().getSheetByName(SH.SCHED);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, COLS.Sched.length).getValues().map(function (r, i) {
    return { row: i + 2, id: Number(r[SI.id]), userId: Number(r[SI.userId]), at: Number(r[SI.at]) || 0, replyTo: Number(r[SI.replyTo]) || 0,
      au: Number(r[SI.au]) || 0, data: r[SI.data], createdAt: Number(r[SI.createdAt]) || 0, state: str_(r[SI.state]) || 'wait', error: str_(r[SI.error]) };
  }).filter(function (x) { return x.id > 0; });
}
function schedData_(x) {
  try { return JSON.parse(dec_(x.data, 'sched:' + x.id) || '{}') || {}; } catch (e) { return {}; }
}
function publicSched_(x) {
  const d = schedData_(x);
  const out = { id: x.id, at: x.at, replyTo: x.replyTo, au: x.au, content: String(d.content || ''), cw: String(d.cw || ''), media: [],
    state: x.state === 'busy' ? 'busy' : x.state === 'fail' ? 'fail' : 'wait', createdAt: x.createdAt };
  if (d.npc) out.npc = d.npc;
  if (d.event) out.event = d.event;
  if (x.error) out.error = x.error;
  return out;
}
/** 내 예약 글 수 { wait, fail } */
function schedCounts_(uid, list) {
  const out = { wait: 0, fail: 0 };
  try {
    (list || readSched_()).forEach(function (x) {
      if (x.userId !== uid) return;
      if (x.state === 'fail') out.fail++; else out.wait++;
    });
  } catch (e) { /* 시트가 없거나 잠시 읽지 못하면 0 */ }
  return out;
}
/** 다음 예약 시각을 적어 두고, 시간 트리거를 그 시각으로 맞춥니다(잠금 안에서) */
function schedArm_(list) {
  let next = 0;
  (list || readSched_()).forEach(function (x) { if (x.state === 'wait' && (!next || x.at < next)) next = x.at; });
  // 다음 시각이 그대로이고 아직 오지 않았으면 걸어 둔 트리거를 그대로 둡니다
  if (String(next) === String(props_().getProperty('SCHED_NEXT') || '0') && (!next || next > Date.now())) return next;
  props_().setProperty('SCHED_NEXT', String(next));
  cache_().put('sched_next', String(next), 21600);
  try {
    ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'runScheduledPosts') ScriptApp.deleteTrigger(t); });
    if (next) ScriptApp.newTrigger('runScheduledPosts').timeBased().at(new Date(Math.max(next, Date.now() + 30 * 1000))).create();
  } catch (e) {
    console.warn('예약 글 트리거를 맞추지 못했습니다(사이트를 연 화면이 대신 올립니다)', e);
  }
  return next;
}
/** 화면이 새 글을 확인할 때: 때가 지난 예약 글이 있으면 올립니다 */
function schedKick_(now) {
  try {
    const c = cache_();
    let next = c.get('sched_next');
    if (next === null || next === undefined) {
      next = props_().getProperty('SCHED_NEXT') || '0';
      c.put('sched_next', next, 21600);
    }
    if (Number(next) > 0 && Number(next) <= now) runDueSched_();
  } catch (e) {
    console.warn('예약 글', e);
  }
}
/** 시간 트리거가 부릅니다(때가 된 예약 글만 올리므로 누가 불러도 안전) */
function runScheduledPosts() {
  runDueSched_();
}
function runDueSched_() {
  for (let round = 0; round < 5; round++) {
    // 잠금 안에서 때가 된 글을 '올리는 중'으로 잡아 두고, 잠금을 푼 뒤 하나씩 올립니다(글 올리기가 따로 잠금을 잡음)
    const claimed = withLock_(function () {
      const now = Date.now();
      const list = readSched_();
      const due = list.filter(function (x) { return x.state === 'wait' && x.at <= now; })
        .sort(function (a, b) { return a.at - b.at || a.id - b.id; }).slice(0, SCHED_PER_RUN);
      if (!due.length) { schedArm_(list); return []; }
      const sh = sh_(SH.SCHED);
      due.forEach(function (x) { sh.getRange(x.row, SI.updatedAt + 1, 1, 2).setValues([[now, 'busy']]); });
      return due;
    });
    if (!claimed.length) return;
    claimed.forEach(function (x) { publishSched_(x); });
  }
}
/** 예약 글 하나 올리기. asNew: 답글 대상이 지워졌을 때 새 타래로. 실패하면 '못 올림'으로 남기고 오류를 다시 던집니다(throwIt) */
function publishSched_(x, asNew, throwIt) {
  const d = schedData_(x);
  try {
    const me = readUsers_().filter(function (u) { return u.id === x.userId; })[0];
    if (!me) throw new Error('예약한 계정을 찾을 수 없습니다.');
    const post = createPost_(me, d.content, asNew ? 0 : x.replyTo, x.au, d.cw, d.npc || null, d.event || null);
    withLock_(function () { schedRemove_(x.id); });
    return post;
  } catch (e) {
    const msg = String((e && e.message) || e || '');
    const why = /[가-힣]/.test(msg) ? msg : '서버에서 문제가 발생했습니다.';
    if (!/[가-힣]/.test(msg)) console.error(e && e.stack ? e.stack : msg);
    withLock_(function () {
      const cur = readSched_().filter(function (y) { return y.id === x.id; })[0];
      if (cur) sh_(SH.SCHED).getRange(cur.row, SI.updatedAt + 1, 1, 3).setValues([[Date.now(), 'fail', txt_(why.slice(0, 300))]]);
      bumpRev_([]); // 화면의 '예약 글' 수를 고치도록
    });
    if (!throwIt) notifySched_(x.userId, '예약한 글을 올리지 못했습니다. ' + why);
    if (throwIt) throw e;
    return null;
  }
}
/** 예약 글 행 지우기(잠금 안에서) */
function schedRemove_(id) {
  const cur = readSched_().filter(function (y) { return y.id === id; })[0];
  if (cur) sh_(SH.SCHED).deleteRow(cur.row);
  schedArm_();
}
function notifySched_(uid, text) {
  try {
    const n = readNotify_(uid) || notifyDefault_();
    const to = { email: n.email || '', emailPreview: false, push: readPush_(uid).map(function (sub) { return { sub: sub, preview: false }; }) };
    if (!to.email && !to.push.length) return;
    const site = siteUrl_();
    sendNotify_(to, { title: siteName_(), text: text, more: '', url: site ? site + '#/scheduled' : appUrl_(), hash: '#/scheduled', tag: 'rp-sched' }, uid);
  } catch (e) {
    console.warn('예약 글 알림을 보내지 못했습니다', e);
  }
}

/** 예약하기. 올리는 글과 같은 칸(본문·답글 대상·구분·CW·NPC·장소·날짜). lite에는 사진 첨부가 없어 _media는 무시 */
function apiSchedulePost(token, at, content, replyToId, auId, cw, _media, npcArg, eventArg) {
  const me = auth_(token);
  at = schedAt_(at);
  content = cleanText_(content, postMax_(), '글');
  if (!content.trim()) throw new Error('내용을 입력해 주세요.');
  cw = cleanLine_(cw, CW_MAX, 'CW 문구');
  const npc = cleanNpcPick_(npcArg);
  replyToId = Number(replyToId) || 0;
  const event = replyToId ? null : (cleanEvent_(eventArg) || null);
  let au = replyToId ? 0 : auId_(auId);
  if (replyToId) {
    const parent = readPost_(replyToId);
    if (!parent || parent.deleted || hiddenFor_(parent, me.id)) throw new Error('답글을 달 글이 없거나 삭제되었습니다.');
    au = parent.au || 0;
  }
  if (npc && npc.id) npcUseCheck_(npc, readNpcs_(), au);
  return withLock_(function () {
    const list = readSched_();
    if (list.filter(function (x) { return x.userId === me.id; }).length >= SCHED_MAX) throw new Error('예약 글은 ' + SCHED_MAX + '개까지 둘 수 있습니다.');
    const id = Math.max(Number(props_().getProperty('SCHED_SEQ') || 0), list.reduce(function (m, x) { return Math.max(m, x.id); }, 0)) + 1;
    props_().setProperty('SCHED_SEQ', String(id));
    const now = Date.now();
    const data = enc_(JSON.stringify({ content: content, cw: cw, npc: npc, event: event }), 'sched:' + id);
    const sh = ensureSheet_(SH.SCHED);
    const row = sh.getLastRow() + 1;
    ensureRows_(sh, row);
    sh.getRange(row, 1, 1, COLS.Sched.length).setValues([[id, me.id, at, replyToId || '', au || '', txt_(data), now, now, 'wait', '']]);
    const x = { row: row, id: id, userId: me.id, at: at, replyTo: replyToId, au: au, data: data, createdAt: now, state: 'wait', error: '' };
    list.push(x);
    schedArm_(list);
    return { item: publicSched_(x), counts: schedCounts_(me.id, list) };
  });
}
/** 내 예약 글(기다리는 것·못 올린 것) */
function apiScheduled(token) {
  const me = auth_(token);
  if (readSched_().some(function (x) { return x.state === 'wait' && x.at < Date.now() - 60000; })) runDueSched_(); // 트리거가 늦었으면 지금
  const list = readSched_();
  return {
    items: list.filter(function (x) { return x.userId === me.id; }).sort(function (a, b) { return a.at - b.at || a.id - b.id; }).map(publicSched_),
    counts: schedCounts_(me.id, list),
  };
}
function mySched_(me, list, id) {
  const x = list.filter(function (y) { return y.id === (Number(id) || 0); })[0];
  if (!x || x.userId !== me.id) throw new Error('예약 글을 찾을 수 없습니다. 이미 올라갔거나 취소되었을 수 있습니다.');
  if (x.state === 'busy') throw new Error('지금 올리는 중인 예약 글입니다. 잠시 뒤 다시 확인해 주세요.');
  return x;
}
/** 예약 글 고치기(시각·본문·CW). 못 올린 글을 고치면 다시 기다림으로 */
function apiEditScheduled(token, id, at, content, cw) {
  const me = auth_(token);
  at = schedAt_(at);
  content = cleanText_(content, postMax_(), '글');
  if (!content.trim()) throw new Error('내용을 입력해 주세요.');
  cw = cleanLine_(cw, CW_MAX, 'CW 문구');
  return withLock_(function () {
    const list = readSched_();
    const x = mySched_(me, list, id);
    const d = schedData_(x);
    d.content = content;
    d.cw = cw;
    const data = enc_(JSON.stringify(d), 'sched:' + x.id);
    const now = Date.now();
    sh_(SH.SCHED).getRange(x.row, SI.at + 1).setValue(at);
    sh_(SH.SCHED).getRange(x.row, SI.data + 1).setValue(txt_(data));
    sh_(SH.SCHED).getRange(x.row, SI.updatedAt + 1, 1, 3).setValues([[now, 'wait', '']]);
    Object.assign(x, { at: at, data: data, state: 'wait', error: '' });
    schedArm_(list);
    return { item: publicSched_(x), counts: schedCounts_(me.id, list) };
  });
}
/** 예약 취소 */
function apiCancelScheduled(token, id) {
  const me = auth_(token);
  return withLock_(function () {
    const x = mySched_(me, readSched_(), id);
    schedRemove_(x.id);
    return { id: x.id, counts: schedCounts_(me.id) };
  });
}
/** 지금 올리기. asNew: 답글 대상이 지워졌을 때 새 타래로 */
function apiPublishScheduled(token, id, asNew) {
  const me = auth_(token);
  const x = withLock_(function () {
    const y = mySched_(me, readSched_(), id);
    sh_(SH.SCHED).getRange(y.row, SI.updatedAt + 1, 1, 2).setValues([[Date.now(), 'busy']]);
    return y;
  });
  const post = publishSched_(x, !!asNew, true);
  return { post: post, counts: schedCounts_(me.id) };
}

// 5. 백업 ────────────────────────────────────────────────
function apiExport(token) {
  const me = auth_(token);
  return {
    site: CONFIG.SITE_TITLE,
    exportedAt: Date.now(),
    users: readUsers_().map(publicUser_),
    aus: liveAus_().map(publicAu_),
    npcs: publicNpcs_(),
    posts: view_(readAllArchive_().concat(readPostRange_(1, lastPostId_()))
      .filter(function (p) { return !p.deleted; })
      .sort(byTime_), me.id),
  };
}

/** 풀지 않고 번호·작성자·시각·연결만 읽기 */
/** 목록 묶기용: 본문(긴 암호문) 칸을 건너뛰고 번호·시각·세계관만 읽습니다 */
function readMeta_(sheetName) {
  const sh = sheetName === SH.ARCHIVE ? archiveSheet_() : sh_(sheetName);
  if (!sh || sh.getLastRow() < 2) return [];
  const n = sh.getLastRow() - 1;
  const archive = sheetName === SH.ARCHIVE;
  const a = sh.getRange(2, PI.id + 1, n, 2).getValues();                          // id, userId
  const b = sh.getRange(2, PI.createdAt + 1, n, PI.deleted - PI.createdAt + 1).getValues(); // createdAt … deleted
  const c = sh.getRange(2, (archive ? AI.au : PI.au) + 1, n, 1).getValues();
  const lk = sh.getRange(2, (archive ? AI.likes : PI.likes) + 1, n, 1).getValues();
  // 사이트 글: NPC 번호 / 가져온 글: 공개 범위(DM은 당사자만)
  const x = sh.getRange(2, (archive ? AI.visibility : PI.npc) + 1, n, 1).getValues();
  const out = [];
  for (let i = 0; i < n; i++) {
    const id = Number(a[i][0]);
    if (!id) continue;
    const off = PI.createdAt;
    out.push({ id: id, userId: Number(a[i][1]), createdAt: Number(b[i][PI.createdAt - off]) || 0,
      replyToId: Number(b[i][PI.replyToId - off]) || 0, rootId: Number(b[i][PI.rootId - off]) || id,
      mentions: str_(b[i][PI.mentions - off]), likes: str_(lk[i][0]),
      npc: archive ? 0 : Number(x[i][0]) || 0, vis: archive ? str_(x[i][0]) : '',
      deleted: isTrue_(b[i][PI.deleted - off]), au: Number(c[i][0]) || 0, rowNo: i + 2, archive: archive });
  }
  return out;
}
/** 목록용 정보로 본 DM 숨김(hiddenFor_와 같은 규칙) */
function metaHidden_(m, uid) {
  return m.archive && m.vis === 'direct' && m.userId !== uid && m.mentions.indexOf(',' + uid + ',') < 0;
}

function readAllArchive_() {
  const sh = archiveSheet_();
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, COLS.Archive.length).getValues().map(function (r) { return rowToArchivePost_(r); });
}

/** 브라우저에서 만든 백업 파일을 드라이브 '역극 백업' 폴더에 저장 */
function apiSaveBackupFile(token, name, content, mime) {
  auth_(token);
  const allowed = { 'application/json': 1, 'text/csv': 1, 'text/plain': 1, 'text/html': 1 };
  if (!allowed[mime]) throw new Error('저장할 수 없는 형식입니다.');
  name = String(name || 'backup').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120);
  const file = folder_('BACKUP_FOLDER_ID', CONFIG.BACKUP_FOLDER_NAME)
    .createFile(Utilities.newBlob(String(content || ''), mime, name));
  return { name: file.getName(), url: file.getUrl() };
}

/** 시트 전체를 통째로 복사(가장 확실한 백업) */
function apiDriveBackup(token) {
  auth_(token);
  const c = cache_();
  if (c.get('backup_cooldown')) throw new Error('방금 백업했습니다. 1분 뒤에 다시 시도하세요.');
  c.put('backup_cooldown', '1', 60);
  return backupSheetCopy_('수동');
}

function folder_(propKey, name) {
  const props = props_();
  const id = props.getProperty(propKey);
  if (id) {
    try {
      const f = DriveApp.getFolderById(id);
      if (!f.isTrashed()) return f;
    } catch (e) { /* 폴더가 지워졌으면 새로 만듭니다 */ }
  }
  const folder = DriveApp.createFolder(name);
  props.setProperty(propKey, folder.getId());
  return folder;
}

function stamp_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Seoul', 'yyyy-MM-dd HHmm');
}

/**
 * 탭만 새 스프레드시트로 복사합니다. 파일째 복사(makeCopy)하면 스크립트까지 따라가므로,
 * 암호화 키가 백업에 묻어 나가지 않도록 이렇게 합니다. 로그인 정보(Sessions)와 검색 색인(Search, 되살린 뒤 다시 만듦)은 백업하지 않습니다.
 * 백업 안의 글은 암호문 그대로이며, 되살릴 때 '암호화 키 넣기'로 원래 키가 필요합니다.
 */
function backupSheetCopy_(label) {
  const folder = folder_('BACKUP_FOLDER_ID', CONFIG.BACKUP_FOLDER_NAME);
  const name = CONFIG.SITE_TITLE + ' 백업 ' + stamp_() + ' ' + label;
  const src = ss_();
  const dst = SpreadsheetApp.create(name);
  const blank = dst.getSheets()[0];
  src.getSheets().forEach(function (sh) {
    if (sh.getName() === SH.SESSIONS || sh.getName() === SH.SEARCH) return;
    sh.copyTo(dst).setName(sh.getName());
  });
  dst.deleteSheet(blank);
  DriveApp.getFileById(dst.getId()).moveTo(folder);
  return { name: name, url: dst.getUrl() };
}

// 6. 마스토돈 가져오기 ────────────────────────────────────────────────
// 브라우저가 아카이브(tar.gz/zip/outbox.json)를 읽어 글만 골라 보내면, 여기서는 저장·중복 건너뛰기·타래 잇기만 합니다.
const VISIBILITY = { public: 1, unlisted: 1, private: 1, direct: 1 };

function actorMap_() {
  try { return JSON.parse(props_().getProperty('MASTO_ACTORS') || '{}'); } catch (e) { return {}; }
}

/**
 * 가져온 글 묶음(최대 500개)을 보관함 시트에 추가합니다. 같은 글(원래 주소 기준)은 건너뜁니다.
 * meta: { actorUri }  chunk: [{ uri, createdAt, content, replyUri, mentions: [actorUri], visibility }]
 */
function apiImportMastodon(token, meta, chunk) {
  const me = auth_(token);
  const actorUri = String((meta && meta.actorUri) || '').trim();
  const importAu = auId_(meta && meta.au);
  if (!/^https?:\/\/\S+$/.test(actorUri) || actorUri.length > 300) throw new Error((meta && meta.src === 'x' ? '트위터' : '마스토돈') + ' 계정 주소를 읽지 못했습니다.');
  if (!Array.isArray(chunk) || chunk.length > 500) throw new Error('한 번에 500개까지 보낼 수 있습니다.');

  const rows = [];
  chunk.forEach(function (x) {
    x = x || {};
    const uri = String(x.uri || '').trim();
    const createdAt = Number(x.createdAt);
    if (!/^https?:\/\/\S+$/.test(uri) || uri.length > 500 || !(createdAt > 0)) return;
    const content = cleanText_(String(x.content || '').slice(0, IMPORT_MAX_LENGTH), IMPORT_MAX_LENGTH, '글');
    if (!content.trim()) return;
    const cw = cleanLine_(String(x.cw || '').slice(0, CW_IMPORT_MAX), CW_IMPORT_MAX, 'CW 문구');
    const replyUri = String(x.replyUri || '').trim();
    const mentions = (Array.isArray(x.mentions) ? x.mentions : [])
      .map(function (a) { return String(a || '').trim(); })
      .filter(function (a) { return /^https?:\/\/\S+$/.test(a) && a.length <= 300; })
      .slice(0, 50);
    rows.push({
      uri: uri, createdAt: createdAt, content: content,
      replyUri: /^https?:\/\/\S+$/.test(replyUri) && replyUri.length <= 500 ? replyUri : '',
      mentions: mentions.join('\n'),
      visibility: VISIBILITY[x.visibility] ? x.visibility : '',
      cw: cw,
    });
  });

  return withLock_(function () {
    const map = actorMap_();
    // 주소는 시트·속성에 원문 대신 HMAC 색인으로만 남깁니다
    const actorKey = idx_(actorUri);
    if (map[actorKey] && map[actorKey] !== me.id) {
      const other = readUsers_().filter(function (u) { return u.id === map[actorKey]; })[0];
      throw new Error('이 ' + (meta && meta.src === 'x' ? '트위터' : '마스토돈') + ' 계정은 이미 @' + (other ? other.handle : '다른 사람') + ' 계정으로 불러왔습니다. 각자 자신의 계정으로 로그인해 불러오세요.');
    }
    if (map[actorKey] !== me.id) {
      map[actorKey] = me.id;
      props_().setProperty('MASTO_ACTORS', JSON.stringify(map));
    }
    rows.forEach(function (r) {
      r.uriKey = idx_(r.uri);
      r.replyKey = idx_(r.replyUri);
      r.mentionKeys = r.mentions.split('\n').filter(Boolean).map(idx_).join('\n');
    });
    const sh = ensureSheet_(SH.ARCHIVE);
    const last = sh.getLastRow();
    const existing = last > 1 ? sh.getRange(2, 1, last - 1, COLS.Archive.length).getValues() : [];
    const known = {};
    existing.forEach(function (r, i) { if (r[AI.sourceUri] !== '') known[normIdx_(r[AI.sourceUri])] = i; });
    const out = [];
    const sidx = []; // 검색 색인: [행 번호, 본문, CW]
    let skipped = 0;
    let revived = 0;
    let id = ARCHIVE_BASE + last; // 다음 행(last+1)의 번호
    rows.forEach(function (r) {
      if (known[r.uriKey] !== undefined && known[r.uriKey] >= 0) {
        const old = existing[known[r.uriKey]];
        // '내가 가져온 글 지우기'로 비운 행이면 같은 번호로 되살립니다(사이트에서 이어 쓴 답글이 다시 붙도록)
        const cleared = Number(old[AI.userId]) === me.id && isTrue_(old[AI.deleted]) && old[AI.content] === '' && old[AI.visibility] !== REMOVED;
        if (!cleared) { skipped++; return; }
        const oid = Number(old[AI.id]);
        old[AI.content] = fitEnc_(r.content, 'post:' + oid).enc;
        old[AI.createdAt] = r.createdAt;
        old[AI.deleted] = false;
        old[AI.editedAt] = '';
        old[AI.sourceUri] = r.uriKey;
        old[AI.sourceReplyUri] = r.replyKey;
        old[AI.sourceMentions] = r.mentionKeys;
        old[AI.visibility] = r.visibility;
        old[AI.sourceEnc] = enc_(r.uri, 'post:' + oid + ':uri');
        old[AI.cw] = enc_(r.cw, 'post:' + oid + ':cw');
        if (importAu && !(Number(old[AI.au]) || 0)) old[AI.au] = importAu;
        sidx.push([known[r.uriKey] + 2, r.content, r.cw]);
        revived++;
        return;
      }
      if (known[r.uriKey] === -1) { skipped++; return; } // 같은 묶음 안의 중복
      known[r.uriKey] = -1;
      out.push([id, me.id, txt_(fitEnc_(r.content, 'post:' + id).enc), r.createdAt, '', id, '', '', false,
        txt_(r.uriKey), txt_(r.replyKey), txt_(r.mentionKeys), txt_(r.visibility), txt_(enc_(r.uri, 'post:' + id + ':uri')), importAu || '',
        txt_(enc_(r.cw, 'post:' + id + ':cw')), '', '', '']);
      sidx.push([id - ARCHIVE_BASE + 1, r.content, r.cw]);
      id++;
    });
    if (revived) sh.getRange(2, 1, existing.length, COLS.Archive.length).setValues(existing.map(archiveRowOut_));
    if (out.length) {
      ensureRows_(sh, last + out.length);
      sh.getRange(last + 1, 1, out.length, COLS.Archive.length).setValues(out);
    }
    sidxPut_(true, sidx);
    return { added: out.length + revived, skipped: skipped + (chunk.length - rows.length) };
  });
}

function isTrue_(v) { return v === true || String(v).toUpperCase() === 'TRUE'; }

/** 시트에서 읽은 행을 다시 쓸 때: 글자는 글자 그대로 저장되도록 */
function archiveRowOut_(r) {
  return r.map(function (v) { return typeof v === 'string' ? txt_(v) : v; });
}
function rowOut_(r) { return archiveRowOut_(r); }

// ── 지운 글 ──
// 글 번호가 '시트의 행 번호'라서 행 자체를 지우면 그 뒤 글들의 번호가 모두 밀립니다(답글·타래·링크·알림이 엉킴).
// 그래서 행은 남기고, 내용(본문·CW·멘션·원래 주소)만 비워 '빈 자리'로 둡니다.
// 남는 것: 글 번호, 쓴 사람, 쓴 시각, 답글 관계(타래 모양을 지키려고), 세계관 번호, 지움 표시.
const REMOVED = 'removed'; // 가져온 글을 하나씩 지운 표시(다시 가져와도 되살리지 않음)
function tombstoneRow_(r, archive) {
  const I = archive ? AI : PI;
  r[I.deleted] = true;
  r[I.content] = '';
  r[I.cw] = '';
  r[I.mentions] = '';
  r[I.likes] = '';
  r[I.event] = '';
  if ((Number(r[I.pub]) || 0) > 0) r[I.pub] = -Number(r[I.pub]); // 공개 링크도 끕니다(다시 켜면 새 링크)
  if (archive) { r[AI.sourceEnc] = ''; r[AI.visibility] = REMOVED; } else { r[PI.npcTo] = ''; r[PI.npcEnc] = ''; }
  return r;
}
/**
 * 지웠는데 내용이 남아 있는 행을 비웁니다(이전 버전에서 지운 글, 혹시 남은 것).
 * 업데이트 뒤 처음 열 때 한 번, 그리고 자동 백업이 켜져 있으면 하루 한 번 돕니다. 잠금 안에서 부릅니다.
 */
function scrubDeleted_() {
  let n = 0;
  [[SH.POSTS, PI, false], [SH.ARCHIVE, AI, true]].forEach(function (x) {
    const sh = ss_().getSheetByName(x[0]);
    if (!sh || sh.getLastRow() < 2) return;
    const I = x[1], rows = sh.getLastRow() - 1, width = COLS[x[0]].length;
    const del = sh.getRange(2, I.deleted + 1, rows, 1).getValues();
    const con = sh.getRange(2, I.content + 1, rows, 1).getValues();
    const cw = sh.getRange(2, I.cw + 1, rows, 1).getValues();
    const targets = [];
    for (let i = 0; i < rows; i++) {
      if (isTrue_(del[i][0]) && (con[i][0] !== '' || cw[i][0] !== '')) targets.push(i + 2);
    }
    rowSegments_(targets, 8, 30).forEach(function (g) {
      const range = sh.getRange(g[0], 1, g[1] - g[0] + 1, width);
      const vals = range.getValues();
      vals.forEach(function (r, i) { if (targets.indexOf(g[0] + i) >= 0) { tombstoneRow_(r, x[2]); n++; } });
      range.setValues(vals.map(rowOut_));
    });
  });
  return n;
}

/** 다 보낸 뒤 한 번 부릅니다. 두 사람 아카이브를 통틀어 답글·타래·멘션을 다시 잇습니다 */
function apiImportFinish(token) {
  auth_(token);
  return withLock_(relinkArchive_);
}

/** 잠금을 잡은 상태에서 호출. 몇 번을 돌려도 결과가 같습니다 */
function relinkArchive_() {
  const ash = archiveSheet_();
  if (!ash || ash.getLastRow() < 2) return { posts: 0, threads: 0, linked: 0 };
  const n = ash.getLastRow() - 1;
  const vals = ash.getRange(2, 1, n, COLS.Archive.length).getValues();
  const actors = {};
  const rawMap = actorMap_();
  Object.keys(rawMap).forEach(function (k) { actors[normIdx_(k)] = rawMap[k]; });
  const byUri = {};
  const byId = {};
  const recs = vals.map(function (r) {
    const x = {
      id: Number(r[AI.id]), userId: Number(r[AI.userId]), createdAt: Number(r[AI.createdAt]) || 0,
      reply: Number(r[AI.replyToId]) || 0, root: Number(r[AI.rootId]) || 0, mentions: str_(r[AI.mentions]),
      uri: normIdx_(r[AI.sourceUri]), replyUri: normIdx_(r[AI.sourceReplyUri]),
      actors: str_(r[AI.sourceMentions]).split('\n').filter(Boolean).map(normIdx_).join('\n'),
      au: Number(r[AI.au]) || 0,
      newRoot: 0,
    };
    if (x.uri) byUri[x.uri] = x;
    byId[x.id] = x;
    return x;
  });

  // 1) 답글 대상: 원래 주소로 찾되, 자기보다 늦게 쓴 글은 부모로 보지 않습니다
  recs.forEach(function (x) {
    const parent = x.replyUri ? byUri[x.replyUri] : null;
    x.newReply = parent && parent.id !== x.id && parent.createdAt <= x.createdAt ? parent.id : 0;
  });
  // 2) 타래 첫 글
  recs.forEach(function (x) {
    if (x.newRoot) return;
    const chain = [];
    const seen = {};
    let cur = x;
    while (!cur.newRoot && cur.newReply && !seen[cur.id]) {
      seen[cur.id] = true;
      chain.push(cur);
      cur = byId[cur.newReply];
    }
    const root = cur.newRoot || cur.id;
    if (!cur.newRoot) cur.newRoot = root;
    chain.forEach(function (c) { c.newRoot = root; });
  });
  // 3) 멘션: 가져온 계정끼리만 사이트 계정으로 바꿉니다
  recs.forEach(function (x) {
    const set = {};
    x.actors.split('\n').forEach(function (a) { if (actors[a]) set[actors[a]] = true; });
    if (x.newReply) set[byId[x.newReply].userId] = true;
    delete set[x.userId];
    x.newMentions = mentionStr_(Object.keys(set).map(Number).sort(function (a, b) { return a - b; }));
  });

  // 3-1) 세계관: 타래 첫 글의 세계관을 따릅니다(첫 글에 없으면 가장 먼저 쓴 글 중 세계관이 있는 글)
  const rootAu = {};
  recs.forEach(function (x) { if (x.id === x.newRoot && x.au) rootAu[x.newRoot] = x.au; });
  recs.slice().sort(function (a, b) { return a.createdAt - b.createdAt || a.id - b.id; }).forEach(function (x) {
    if (!(x.newRoot in rootAu) && x.au) rootAu[x.newRoot] = x.au;
  });

  const changed = [];
  let auTouched = false;
  const auCol = recs.map(function (x) {
    const want = rootAu[x.newRoot] || 0;
    if (want !== x.au) auTouched = true;
    return [want || ''];
  });
  const out = recs.map(function (x) {
    const want = rootAu[x.newRoot] || 0;
    if (x.newReply !== x.reply || x.newRoot !== x.root || x.newMentions !== x.mentions || want !== x.au) changed.push(x.id);
    return [x.newReply || '', x.newRoot, txt_(x.newMentions)];
  });
  if (changed.length) ash.getRange(2, AI.replyToId + 1, n, 3).setValues(out);
  if (auTouched) ash.getRange(2, AI.au + 1, n, 1).setValues(auCol);

  // 4) 보관함 타래에 사이트에서 이어 쓴 글도 같은 타래로 맞춥니다
  const psh = sh_(SH.POSTS);
  const pn = psh.getLastRow() - 1;
  if (pn > 0) {
    const pv = psh.getRange(2, 1, pn, COLS.Posts.length).getValues();
    const liveRoot = {};
    let touched = false;
    let auChanged = false;
    const pAu = [];
    const col = pv.map(function (r) {
      const id = Number(r[PI.id]);
      const rep = Number(r[PI.replyToId]) || 0;
      const oldRoot = Number(r[PI.rootId]) || id;
      let root = id;
      if (rep > ARCHIVE_BASE) root = byId[rep] ? byId[rep].newRoot : oldRoot;
      else if (rep) root = liveRoot[rep] || oldRoot;
      liveRoot[id] = root;
      const oldAu = Number(r[PI.au]) || 0;
      const au = root > ARCHIVE_BASE && byId[root] ? (rootAu[root] || 0) : oldAu;
      pAu.push([au || '']);
      if (au !== oldAu) auChanged = true;
      if (root !== oldRoot || au !== oldAu) { touched = true; changed.push(id); }
      return [root];
    });
    if (touched) psh.getRange(2, PI.rootId + 1, pn, 1).setValues(col);
    if (auChanged) psh.getRange(2, PI.au + 1, pn, 1).setValues(pAu);
  }
  // 5) 마스토돈 좋아요 → 마음
  applyImportLikes_().forEach(function (id) { if (changed.indexOf(id) < 0) changed.push(id); });
  bumpRev_(changed);

  const roots = {};
  recs.forEach(function (x) { roots[x.newRoot] = true; });
  return {
    posts: n,
    threads: Object.keys(roots).length,
    linked: recs.filter(function (x) { return x.newReply; }).length,
  };
}

/**
 * 보관함: 가져온 글을 타래별로 묶은 목록
 * filter: 'shared'(두 사람 이상이 쓴 타래) | 'all' | 'auto'(두 사람 모두 가져왔으면 shared)
 */
function apiArchive(token, offset, order, filter, au) {
  const me = auth_(token);
  const res = { threads: [], total: 0, totalAll: 0, posts: 0, mine: 0, nextOffset: 0, importers: 0, filter: 'all' };
  const ash = archiveSheet_();
  if (!ash || ash.getLastRow() < 2) return res;
  // 목록을 묶을 때는 본문을 읽지 않고(번호·시각만), 화면에 보낼 첫 글만 읽어서 풉니다
  const all = readMeta_(SH.ARCHIVE);
  const groups = {};
  const add = function (p) {
    if (p.deleted || metaHidden_(p, me.id)) return; // 남의 DM은 빼고
    let g = groups[p.rootId];
    if (!g) g = groups[p.rootId] = { rootId: p.rootId, count: 0, firstAt: Infinity, lastAt: 0, users: {}, root: null, first: null };
    g.count++;
    if (!p.npc && p.userId > 0) g.users[p.userId] = true; // NPC 글을 쓴 멤버·봇은 참여자로 세지 않음
    if (p.createdAt < g.firstAt) { g.firstAt = p.createdAt; g.first = p; }
    if (p.createdAt > g.lastAt) g.lastAt = p.createdAt;
    if (p.id === p.rootId) g.root = p;
  };
  all.forEach(function (p) {
    if (p.deleted) return;
    if (p.userId === me.id) res.mine++;
    if (metaHidden_(p, me.id)) return;
    res.posts++;
    add(p);
  });
  readMeta_(SH.POSTS).forEach(function (p) {
    if (p.rootId > ARCHIVE_BASE && groups[p.rootId]) add(p);
  });
  const importers = {};
  all.forEach(function (p) { if (!p.deleted) importers[p.userId] = true; });
  res.importers = Object.keys(importers).length;
  res.filter = filter === 'shared' || filter === 'all' ? filter : (res.importers >= 2 ? 'shared' : 'all');
  let list = Object.keys(groups).map(function (k) { return groups[k]; });
  res.totalAll = list.length;
  if (res.filter === 'shared') list = list.filter(function (g) { return Object.keys(g.users).length >= 2; });
  if (au !== undefined && au !== null && au !== '' && au !== 'all') {
    const want = Number(au) || 0;
    list = list.filter(function (g) { return ((g.root || g.first).au || 0) === want; });
  }
  list.sort(function (a, b) { return order === 'asc' ? a.firstAt - b.firstAt : b.firstAt - a.firstAt; });
  offset = Math.max(0, Number(offset) || 0);
  const size = 30;
  res.total = list.length;
  const page = list.slice(offset, offset + size);
  const heads = page.map(function (g) { return g.root || g.first; });
  const pick = function (archive) { return heads.filter(function (m) { return m.archive === archive; }).map(function (m) { return m.rowNo; }); };
  const full = {};
  [true, false].forEach(function (archive) {
    const rows = pick(archive);
    readRowsOf_(archive ? SH.ARCHIVE : SH.POSTS, rows).forEach(function (p, i) { full[(archive ? 'a' : 'p') + rows[i]] = p; });
  });
  res.threads = page.map(function (g, i) {
    const m = heads[i];
    return { rootId: g.rootId, post: viewOne_(full[(m.archive ? 'a' : 'p') + m.rowNo], me.id),
      count: g.count, firstAt: g.firstAt, lastAt: g.lastAt,
      userIds: Object.keys(g.users).map(Number) };
  });
  res.nextOffset = offset + size < list.length ? offset + size : 0;
  return res;
}

/**
 * 내가 가져온 글을 모두 지웁니다. 행과 번호·연결 정보는 남기고 내용만 비웁니다.
 * 같은 아카이브를 다시 가져오면 같은 번호로 되살아나 타래가 그대로 이어집니다.
 */
function apiClearMyImport(token) {
  const me = auth_(token);
  return withLock_(function () {
    const sh = archiveSheet_();
    let cleared = 0;
    if (sh && sh.getLastRow() > 1) {
      const range = sh.getRange(2, 1, sh.getLastRow() - 1, COLS.Archive.length);
      const vals = range.getValues();
      vals.forEach(function (r) {
        if (Number(r[AI.userId]) === me.id && !(isTrue_(r[AI.deleted]) && r[AI.content] === '') && r[AI.visibility] !== REMOVED) {
          cleared++;
          r[AI.content] = '';
          r[AI.cw] = '';
          r[AI.deleted] = true;
          if ((Number(r[AI.pub]) || 0) > 0) r[AI.pub] = -Number(r[AI.pub]); // 공개 링크도 끕니다
        }
      });
      if (cleared) range.setValues(vals.map(archiveRowOut_));
    }
    const map = actorMap_();
    Object.keys(map).forEach(function (a) { if (map[a] === me.id) delete map[a]; });
    props_().setProperty('MASTO_ACTORS', JSON.stringify(map));
    const linked = relinkArchive_();
    return { cleared: cleared, left: linked.posts };
  });
}

// 7. 꾸미기(테마) ────────────────────────────────────────────────
// 사이트 전체에 하나. 두 사람 모두 바꿀 수 있고, 로그인 화면에도 적용됩니다(그래서 암호화하지 않습니다).
// 저장 전에 모든 값을 검사하고, 글꼴은 이름·주소만 받아 CSS는 브라우저에서 다시 만듭니다(CSS 주입 차단).
const THEME_PRESETS = ['auto', 'custom', 'lilac', 'night', 'parchment', 'forest', 'deepsea', 'rose', 'ink', 'dusk'];
const THEME_FONTS = ['gowun-batang', 'gowun-dodum', 'nanum-myeongjo', 'nanum-gothic', 'noto-serif', 'noto-sans',
  'hahmlet', 'ibm-plex', 'song-myung', 'nanum-pen', 'system'];
const THEME_COLOR_KEYS = ['bg', 'surface', 'ink', 'muted', 'accent', 'rule'];

function themeDefault_() {
  return {
    v: 1, preset: 'auto', colors: null, colors2: null, scheme: '',
    siteTitle: '', showTitle: true, logoUrl: '', icons: null,
    bg: { url: '', urlDark: '', fit: 'cover', fixed: true, dim: 0, panel: 100 },
    fonts: [],
    type: {
      body: { font: 'gowun-batang', size: 16.5, line: 1.75, track: 0 },
      ui: { font: 'ibm-plex', size: 15, track: 0 },
      display: { font: 'gowun-batang' },
    },
    shape: { round: 100 }, // 모서리 둥글기(%): 0 각지게, 100 리치 기본, 200 두 배
  };
}

/** CSS url() 안에 들어가도 안전한 https 주소만 */
function cssUrl_(v, label) {
  v = String(v == null ? '' : v).trim();
  if (!v) return '';
  if (v.length > 400 || !/^https:\/\/[^\s"'<>()\;{}`]+$/.test(v)) {
    throw new Error((label || '주소') + '는 https://로 시작하고 따옴표·괄호·공백이 없어야 합니다.');
  }
  return v;
}

function themeNum_(v, min, max, def, step) {
  v = Number(v);
  if (!isFinite(v)) return def;
  v = Math.min(max, Math.max(min, v));
  return Number((Math.round(v / step) * step).toFixed(4));
}

function cleanFont_(f, used) {
  if (!f || typeof f !== 'object') return null;
  const family = String(f.family || '').trim();
  if (!/^[\p{L}\p{N} _-]{1,40}$/u.test(family)) throw new Error('글꼴 이름(font-family)은 글자·숫자·공백·_·-로 40자까지 사용할 수 있습니다.');
  let id = String(f.id || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12) || 'f';
  while (used[id]) id = (id + Math.floor(Math.random() * 10)).slice(-12);
  used[id] = true;
  const name = cleanLine_(f.name || family, 30, '글꼴 표시 이름') || family;
  if (f.kind === 'css') {
    const url = cssUrl_(f.url, '글꼴 CSS 주소');
    return url ? { id: id, name: name, family: family, kind: 'css', url: url } : null;
  }
  const files = (Array.isArray(f.files) ? f.files : []).slice(0, 4).map(function (x) {
    x = x || {};
    const w = Number(x.weight);
    return {
      url: cssUrl_(x.url, '글꼴 파일 주소'),
      weight: w >= 100 && w <= 900 && w % 100 === 0 ? w : 400,
      style: x.style === 'italic' ? 'italic' : 'normal',
    };
  }).filter(function (x) { return x.url; });
  return files.length ? { id: id, name: name, family: family, kind: 'file', files: files } : null;
}

function sanitizeTheme_(t) {
  t = t && typeof t === 'object' ? t : {};
  const D = themeDefault_();
  const out = themeDefault_();
  const hex = function (v) { v = String(v || '').toLowerCase(); return /^#[0-9a-f]{6}$/.test(v) ? v : null; };
  out.preset = THEME_PRESETS.indexOf(t.preset) >= 0 || /^pl:[a-z0-9][a-z0-9-]{1,38}[a-z0-9]:[a-z0-9][a-z0-9-]{0,29}$/.test(String(t.preset || '')) ? t.preset : 'auto';
  if (out.preset !== 'auto') {
    const c = t.colors || {};
    if (THEME_COLOR_KEYS.every(function (k) { return hex(c[k]); })) {
      out.colors = {};
      THEME_COLOR_KEYS.forEach(function (k) { out.colors[k] = hex(c[k]); });
    } else {
      out.preset = 'auto';
    }
  }
  // 다른 밝기(어두운 화면 ↔ 밝은 화면)용으로 따로 정한 색. 없으면 화면이 colors를 명도 반전해 만듭니다
  const c2 = t.colors2 || {};
  if (out.colors && THEME_COLOR_KEYS.every(function (k) { return hex(c2[k]); })) {
    out.colors2 = {};
    THEME_COLOR_KEYS.forEach(function (k) { out.colors2[k] = hex(c2[k]); });
  }
  // 화면 밝기: 기기 설정 따라가기·늘 밝게·늘 어둡게(비어 있으면 예전처럼 고른 색 그대로)
  out.scheme = ['system', 'light', 'dark'].indexOf(t.scheme) >= 0 ? t.scheme : '';
  out.siteTitle = cleanLine_(t.siteTitle, 30, '사이트 이름');
  out.showTitle = t.showTitle !== false;
  out.logoUrl = cssUrl_(t.logoUrl, '로고 주소');
  out.icons = cleanIcons_(t.icons, out.logoUrl);
  const bg = t.bg || {};
  out.bg = {
    url: cssUrl_(bg.url, '배경 이미지 주소'),
    urlDark: cssUrl_(bg.urlDark, '어두운 화면 배경 이미지 주소'), // 비우면 밝은 화면 이미지를 같이 씀
    fit: ['cover', 'contain', 'repeat'].indexOf(bg.fit) >= 0 ? bg.fit : 'cover',
    fixed: bg.fixed !== false,
    dim: themeNum_(bg.dim, 0, 85, 0, 1),
    panel: themeNum_(bg.panel, 50, 100, 100, 1),
  };
  const used = {};
  out.fonts = (Array.isArray(t.fonts) ? t.fonts : []).slice(0, 8)
    .map(function (f) { return cleanFont_(f, used); }).filter(Boolean);
  const fontOk = function (k) {
    return THEME_FONTS.indexOf(k) >= 0 || out.fonts.some(function (f) { return 'u:' + f.id === k; });
  };
  const ty = t.type || {};
  const b = ty.body || {}, u = ty.ui || {}, d = ty.display || {};
  out.type = {
    body: {
      font: fontOk(b.font) ? b.font : D.type.body.font,
      size: themeNum_(b.size, 12, 26, 16.5, 0.5),
      line: themeNum_(b.line, 1.1, 2.6, 1.75, 0.05),
      track: themeNum_(b.track, -0.1, 0.3, 0, 0.005),
    },
    ui: {
      font: fontOk(u.font) ? u.font : D.type.ui.font,
      size: themeNum_(u.size, 12, 20, 15, 0.5),
      track: themeNum_(u.track, -0.05, 0.15, 0, 0.005),
    },
    display: { font: fontOk(d.font) ? d.font : D.type.display.font },
  };
  const sh = t.shape || {};
  out.shape = { round: themeNum_(sh.round, 0, 200, 100, 10) };
  return out;
}

function readTheme_() {
  try {
    const raw = props_().getProperty('THEME');
    return raw ? sanitizeTheme_(JSON.parse(raw)) : themeDefault_();
  } catch (e) {
    return themeDefault_();
  }
}

function themeV_() {
  const c = cache_();
  const v = c.get('themeV');
  if (v !== null && v !== undefined) return Number(v);
  const p = Number(props_().getProperty('THEME_V') || 0);
  c.put('themeV', String(p), 21600);
  return p;
}

// 내 꾸미기: 색·배경·글꼴 고르기·글자 크기와 간격만, 사람마다 따로(속성 THEME_<번호>). 없으면 사이트 기본 꾸미기.
// 사이트 이름·로고·추가한 글꼴은 사이트 꾸미기(THEME)를 따르며, 글꼴은 사이트에 추가한 것만 고를 수 있습니다.
const LOOK_KEYS = ['preset', 'colors', 'colors2', 'scheme', 'bg', 'type', 'shape'];
function sanitizeLook_(t, fonts) {
  const src = {};
  Object.keys(t && typeof t === 'object' ? t : {}).forEach(function (k) { src[k] = t[k]; });
  src.fonts = fonts || []; src.siteTitle = ''; src.logoUrl = '';
  const clean = sanitizeTheme_(src);
  const out = { v: 1 };
  LOOK_KEYS.forEach(function (k) { out[k] = clean[k]; });
  // 모서리를 정하기 전에 저장한 내 꾸미기는 정하지 않음(null: 사이트 꾸미기를 따름)
  if (!t || typeof t !== 'object' || !t.shape || typeof t.shape !== 'object') out.shape = null;
  return out;
}
function readMyTheme_(uid, fonts) {
  const raw = props_().getProperty('THEME_' + uid);
  if (!raw) return null;
  try { return sanitizeLook_(JSON.parse(raw), fonts); } catch (e) { return null; }
}
/** 내 꾸미기 저장. look이 null이면 지우고 사이트 기본 꾸미기를 씁니다 */
function apiSaveMyTheme(token, look) {
  const me = auth_(token);
  const mine = look ? sanitizeLook_(look, readTheme_().fonts) : null;
  const json = mine ? JSON.stringify(mine) : '';
  if (json.length > 4000) throw new Error('꾸미기 설정이 너무 깁니다.');
  return withLock_(function () {
    const props = props_();
    const v = Number(props.getProperty('THEME_V') || 0) + 1;
    if (mine) props.setProperties({ ['THEME_' + me.id]: json, THEME_V: String(v) });
    else { props.deleteProperty('THEME_' + me.id); props.setProperty('THEME_V', String(v)); }
    cache_().put('themeV', String(v), 21600); // 내 다른 기기도 바로 받아 가게
    return { myTheme: mine, themeV: v };
  });
}

function apiSaveTheme(token, theme) {
  auth_(token);
  const clean = sanitizeTheme_(theme);
  let dropped = null;
  const out = withLock_(function () {
    // 로고로 만든 아이콘은 화면이 보낸 값이 아니라 저장된 값을 씁니다. 로고가 바뀌면 지우고, 화면이 새로 만들어 보냅니다
    const stored = readTheme_();
    clean.icons = stored.icons && stored.icons.for === clean.logoUrl ? stored.icons : null;
    if (stored.icons && !clean.icons) dropped = stored.icons;
    const json = JSON.stringify(clean);
    if (json.length > 8500) throw new Error('꾸미기 설정이 너무 깁니다. 추가한 글꼴 수나 주소 길이를 줄여 주세요.');
    const props = props_();
    const v = Number(props.getProperty('THEME_V') || 0) + 1;
    props.setProperties({ THEME: json, THEME_V: String(v) });
    cache_().put('themeV', String(v), 21600);
    return { theme: clean, themeV: v };
  });
  if (dropped) dropIconFiles_(dropped);
  return out;
}

// ───── 로고로 만든 아이콘 ─────
// 화면이 로고를 정사각형에 맞춰 그려 보냅니다: 탭·알림 아이콘(any-192, 투명 유지)과 아이폰 홈 화면 아이콘(apple-180, 사이트 배경색을 깔아 줌).
// 이미지 폴더에 icon_로 시작하는 파일로 저장하고, 새로 만들거나 로고가 바뀌면 예전 아이콘 파일은 영구 삭제합니다.
const ICON_KINDS = { 'any-192': 192, 'apple-180': 180 };

function cleanIcons_(ic, logoUrl) {
  if (!ic || typeof ic !== 'object' || !logoUrl || ic.for !== logoUrl || !/^#[0-9a-f]{6}$/.test(String(ic.bg || ''))) return null;
  try {
    const fav = cssUrl_(ic.fav, '아이콘 주소'), apple = cssUrl_(ic.apple, '아이콘 주소');
    if (!fav || !apple) return null;
    const out = { for: logoUrl, bg: String(ic.bg), fav: fav, apple: apple };
    // 알림 배지: 주소(만듦) 또는 false(로고로 윤곽을 뽑지 못해 기본 배지). 없으면 아직 만들어 보지 않음
    if (ic.badge === false) out.badge = false;
    else if (typeof ic.badge === 'string') { const b = cssUrl_(ic.badge, '아이콘 주소'); if (b) out.badge = b; }
    return out;
  } catch (e) {
    return null;
  }
}

/** 바이트 → 'image/png' 등(PNG·JPEG·GIF·WebP만). 모르면 '' */
function imageType_(b) {
  const u = function (i) { return b[i] & 0xff; };
  if (b.length >= 24 && u(0) === 0x89 && u(1) === 0x50 && u(2) === 0x4e && u(3) === 0x47) return 'image/png';
  if (b.length >= 4 && u(0) === 0xff && u(1) === 0xd8) return 'image/jpeg';
  if (b.length >= 10 && u(0) === 0x47 && u(1) === 0x49 && u(2) === 0x46) return 'image/gif';
  if (b.length >= 16 && u(0) === 0x52 && u(1) === 0x49 && u(2) === 0x46 && u(3) === 0x46 && u(8) === 0x57 && u(9) === 0x45 && u(10) === 0x42 && u(11) === 0x50) return 'image/webp';
  return '';
}
function pngSize_(b) {
  if (imageType_(b) !== 'image/png') return null;
  const u32 = function (i) { return (((b[i] & 0xff) << 24) >>> 0) + ((b[i + 1] & 0xff) << 16) + ((b[i + 2] & 0xff) << 8) + (b[i + 3] & 0xff); };
  return { w: u32(16), h: u32(20) };
}

/** 이 사이트가 이미지 폴더에 만든 파일(이름이 prefix로 시작)만. 아니면 null */
function ownImageFile_(url, prefix) {
  const m = /^https:\/\/lh3\.googleusercontent\.com\/d\/([A-Za-z0-9_-]+)$/.exec(String(url || ''));
  if (!m) return null;
  try {
    const f = DriveApp.getFileById(m[1]);
    if (prefix && String(f.getName()).indexOf(prefix) !== 0) return null;
    const folderId = props_().getProperty('IMAGE_FOLDER_ID');
    const ps = f.getParents();
    while (ps.hasNext()) if (ps.next().getId() === folderId) return f;
  } catch (e) { /* 없거나 볼 수 없는 파일 */ }
  return null;
}

function dropIconFiles_(ic) {
  [ic && ic.fav, ic && ic.apple, ic && typeof ic.badge === 'string' ? ic.badge : ''].forEach(function (u) {
    const f = ownImageFile_(u, 'icon_');
    if (f) { try { deleteForever_(f); } catch (e) { /* 그대로 둠 */ } }
  });
}

/** 아이콘을 그릴 로고 원본(화면은 다른 주소의 그림을 그림판에서 읽을 수 없어서 서버가 받아 줌). 지금 사이트 로고만 */
function apiLogoImage(token) {
  const me = auth_(token);
  takeRate_('logo_' + me.id, 20, 3600);
  const url = readTheme_().logoUrl;
  if (!url) throw new Error('사이트 로고가 없습니다.');
  let bytes = null;
  const own = ownImageFile_(url, ''); // 이 사이트에서 올린 로고는 드라이브에서 바로
  if (own) bytes = own.getBlob().getBytes();
  if (!bytes) {
    try {
      const r = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true });
      if (r.getResponseCode() === 200) bytes = r.getBlob().getBytes();
    } catch (e) { bytes = null; }
  }
  const type = bytes && bytes.length <= 4 * 1024 * 1024 ? imageType_(bytes) : '';
  if (!type) throw new Error('로고 이미지를 받지 못했습니다. 로고 주소를 확인하거나 사이트 관리에서 로고를 다시 올려 주세요.');
  return 'data:' + type + ';base64,' + Utilities.base64Encode(bytes);
}

/** 로고로 만든 아이콘 저장. p: { logo: 로고 주소, bg: '#rrggbb', icons: { 'any-192': 'data:image/png;base64,…', 'apple-180': … }, badge: 알림 배지(96px PNG) 또는 null } */
function apiSetBrandIcons(token, p) {
  const me = auth_(token);
  takeRate_('brand_' + me.id, 20, 3600);
  p = p && typeof p === 'object' ? p : {};
  const theme = readTheme_();
  if (!theme.logoUrl || String(p.logo || '') !== theme.logoUrl) throw new Error('그사이 로고가 바뀌어 아이콘을 저장하지 않았습니다.');
  const bg = String(p.bg || '').toLowerCase();
  if (!/^#[0-9a-f]{6}$/.test(bg)) throw new Error('아이콘 배경색이 올바르지 않습니다.');
  const src = p.icons && typeof p.icons === 'object' ? p.icons : {};
  const bytes = {};
  Object.keys(ICON_KINDS).forEach(function (kind) {
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(src[kind] || ''));
    const b = m && m[1].length < 1300000 ? Utilities.base64Decode(m[1]) : null;
    const size = b && b.length <= 900 * 1024 ? pngSize_(b) : null;
    if (!size || size.w !== ICON_KINDS[kind] || size.h !== ICON_KINDS[kind]) throw new Error('아이콘 이미지가 올바르지 않습니다.');
    bytes[kind] = b;
  });
  // 알림 배지: 화면이 로고 윤곽을 뽑았을 때만(없으면 기본 배지)
  if (p.badge != null && p.badge !== '') {
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(p.badge));
    const b = m && m[1].length < 280000 ? Utilities.base64Decode(m[1]) : null;
    const size = b ? pngSize_(b) : null;
    if (!size || size.w !== 96 || size.h !== 96) throw new Error('알림 배지 이미지가 올바르지 않습니다.');
    bytes['badge-96'] = b;
  }
  const folder = folder_('IMAGE_FOLDER_ID', CONFIG.IMAGE_FOLDER_NAME);
  const made = [];
  const urls = {};
  try {
    Object.keys(bytes).forEach(function (kind) {
      const f = folder.createFile(Utilities.newBlob(bytes[kind], 'image/png', 'icon_' + kind + '_' + Date.now() + '.png'));
      made.push(f);
      f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      urls[kind] = 'https://lh3.googleusercontent.com/d/' + f.getId();
    });
  } catch (e) {
    made.forEach(function (f) { try { deleteForever_(f); } catch (x) { /* 그대로 */ } });
    throw new Error('아이콘을 드라이브에 저장하지 못했습니다. 이 구글 계정은 링크 공개 공유가 막혀 있을 수 있습니다.');
  }
  const icons = { for: theme.logoUrl, bg: bg, fav: urls['any-192'], apple: urls['apple-180'] };
  // badge: 주소(만듦) · false(로고로 윤곽을 뽑지 못함). 배지를 모르는 예전 화면이 보낸 것이면 비워 두어 새 화면이 한 번 만들게 함
  if (p.badge !== undefined) icons.badge = urls['badge-96'] || false;
  let old = null, stale = false;
  const out = withLock_(function () {
    const props = props_();
    const cur = readTheme_();
    if (cur.logoUrl !== icons.for) { stale = true; return { theme: cur, themeV: Number(props.getProperty('THEME_V') || 0) }; }
    old = cur.icons;
    cur.icons = icons;
    const v = Number(props.getProperty('THEME_V') || 0) + 1;
    props.setProperties({ THEME: JSON.stringify(cur), THEME_V: String(v) });
    cache_().put('themeV', String(v), 21600);
    return { theme: cur, themeV: v };
  });
  if (stale) dropIconFiles_(icons);
  else if (old) dropIconFiles_(old);
  return out;
}

// 8. 알림 ────────────────────────────────────────────────
// 사이트를 닫아 두었을 때 이메일, 그리고 따로 올린 사이트에서 켠 기기(웹 푸시)로 알려 줍니다.
// 구글 주소(Apps Script 화면)는 iframe 안이라 웹 푸시를 켤 수 없습니다. 설정은 계정별로 암호화해 둡니다.
const NOTIFY_THROTTLE_SEC = 300;   // 같은 사람에게 5분에 한 번까지
const NOTIFY_AWAY_MS = 45000;      // 최근 45초 안에 사이트 화면을 보고 있었으면 알림을 건너뜀

function notifyDefault_() {
  return { email: '', events: 'mentions', onlyAway: true, preview: false };
}

// 앱 알림 조건은 기기마다(이메일은 계정마다). 기기 구독에 세 글자로 붙여 둡니다(속성 하나 9KB 안에 기기 8대가 들어가게):
// 알릴 글(m: 나를 부르거나 답글일 때, a: 모든 글), 보고 있을 때 보내지 않기(1/0), 글 앞부분 표시(1/0)
const PREFS_RE = /^[am][01][01]$/;
function prefsCode_(p) {
  p = p || {};
  return (p.events === 'all' ? 'a' : 'm') + (p.onlyAway === false ? '0' : '1') + (p.preview === true ? '1' : '0');
}
/** 기기의 조건(예전에 켠 기기처럼 없으면 계정 설정을 따름) */
function devicePrefs_(d, n) {
  n = n || notifyDefault_();
  const c = d && PREFS_RE.test(d.p || '') ? d.p : prefsCode_(n);
  return { events: c[0] === 'a' ? 'all' : 'mentions', onlyAway: c[1] === '1', preview: c[2] === '1' };
}

function readNotify_(uid) {
  const raw = props_().getProperty('NOTIFY_' + uid);
  if (!raw) return null;
  try {
    const v = JSON.parse(dec_(raw, 'notify:' + uid));
    const n = notifyDefault_();
    Object.keys(n).forEach(function (k) { if (k in v) n[k] = v[k]; });
    return n;
  } catch (e) {
    return null;
  }
}

function cleanNotify_(f) {
  f = f || {};
  const out = notifyDefault_();
  const email = String(f.email || '').trim();
  if (email && (email.length > 120 || !/^[^\s@<>()"',;:\\]+@[^\s@<>()"',;:\\]+\.[A-Za-z]{2,}$/.test(email))) {
    throw new Error('이메일 주소 형식이 맞지 않습니다.');
  }
  out.email = email;
  out.events = f.events === 'all' ? 'all' : 'mentions';
  out.onlyAway = f.onlyAway !== false;
  out.preview = f.preview === true;
  return out;
}

/** 잠금 밖에서 부릅니다(서명 키를 처음 만들 수 있어서) */
function notifyForClient_(n, uid) {
  n = n || notifyDefault_();
  let quota = null;
  try { quota = MailApp.getRemainingDailyQuota(); } catch (e) { /* 메일 권한 전 */ }
  let push = null;
  if (uid) {
    push = {
      key: vapid_().pub,
      devices: readPush_(uid).map(function (x) {
        const pr = devicePrefs_(x, n);
        return { id: pushId_(x.endpoint), label: x.label || '', at: x.at || 0, events: pr.events, onlyAway: pr.onlyAway, preview: pr.preview };
      }),
    };
  }
  return {
    email: n.email, events: n.events, onlyAway: n.onlyAway, preview: n.preview, mailQuota: quota, push: push,
  };
}

function apiGetNotify(token) {
  const me = auth_(token);
  return notifyForClient_(readNotify_(me.id), me.id);
}

function apiSaveNotify(token, form) {
  const me = auth_(token);
  const n = cleanNotify_(form);
  withLock_(function () {
    props_().setProperty('NOTIFY_' + me.id, enc_(JSON.stringify(n), 'notify:' + me.id));
  });
  return notifyForClient_(n, me.id);
}

function apiTestNotify(token) {
  const me = auth_(token);
  takeRate_('ntest_' + me.id, 5, 600);
  const n = readNotify_(me.id) || notifyDefault_();
  if (!(n.email || readPush_(me.id).length)) throw new Error('알림 받을 곳을 먼저 저장해 주세요.');
  return sendNotify_({ email: n.email, push: readPush_(me.id).map(function (sub) { return { sub: sub }; }) },
    { title: siteName_(), text: '시험 알림입니다. 이 알림이 보이면 알림 설정이 완료된 것입니다.', url: linkUrl_(0), tag: 'rp-test' }, me.id);
}

/** 정해 둔 곳들로 보냅니다. 받는 곳마다 성공 여부를 돌려줍니다.
 *  to: { email: 주소 또는 '', emailPreview, push: [{ sub, preview }] }, msg.more: 글 앞부분(받는 곳마다 표시 여부가 다름) */
function sendNotify_(to, msg, uid) {
  const results = [];
  const body = function (preview) { return msg.text + (preview && msg.more ? '\n\n' + msg.more : ''); };
  if (to.email) {
    try {
      MailApp.sendEmail({ to: to.email, subject: msg.title + ' 알림', body: body(to.emailPreview) + (msg.url ? '\n\n' + msg.url : ''), name: msg.title });
      results.push({ via: 'email', ok: true });
    } catch (e) {
      results.push({ via: 'email', ok: false, error: String((e && e.message) || e) });
    }
  }
  // 기기 알림을 하나씩 차례로 보내지 않고 한꺼번에 보냅니다(기기가 여럿이어도 한 번 기다리는 시간)
  const jobs = [];
  if (uid) {
    // 웹 푸시는 기기에서만 풀리게 암호화해 보냅니다. 누르면 그 글로 갑니다
    const hash = msg.hash || (msg.postId ? '#/post/' + msg.postId : '');
    pushJobs_(to.push || [], function (t) { return { title: msg.title, body: body(t.preview), hash: hash, tag: msg.tag || 'rp' }; }, results).forEach(function (j) { jobs.push(j); });
  }
  if (!jobs.length) return results;
  let resps;
  try {
    resps = UrlFetchApp.fetchAll(jobs.map(function (j) { return j.req; }));
  } catch (e) {
    // 한 곳이라도 주소를 찾지 못하면 묶음 전체가 실패하므로, 그때만 하나씩 다시 보냅니다
    resps = jobs.map(function (j) {
      try { return UrlFetchApp.fetch(j.req.url, j.req); } catch (x) { return { error: String((x && x.message) || x) }; }
    });
  }
  const gone = {};
  jobs.forEach(function (j, i) {
    const r = resps[i] || { error: '응답 없음' };
    if (r.error) { results.push({ via: j.via, label: j.label, ok: false, error: r.error }); return; }
    const code = r.getResponseCode();
    if (j.via === 'push' && (code === 404 || code === 410)) gone[j.endpoint] = true;
    const out = { via: j.via, ok: code >= 200 && code < 300, error: code >= 300 ? (gone[j.endpoint] ? '구독이 만료되어 삭제했습니다' : 'HTTP ' + code) : '' };
    if (j.via === 'push') out.label = j.label;
    results.push(out);
  });
  if (uid && Object.keys(gone).length) {
    withLock_(function () {
      writePush_(uid, readPush_(uid).filter(function (x) { return !gone[x.endpoint]; }));
    });
  }
  return results;
}

/** 새 글이 올라오면: 받을 사람이 알림을 켜 두었고, 지금 사이트에 없으면 보냅니다 */
function notifyNewPost_(post, author) {
  try {
    const c = cache_();
    let authorName = null;
    readUsers_().forEach(function (u) {
      if (u.id === author.id) return;
      const n = readNotify_(u.id) || notifyDefault_();
      if (!(n.email || props_().getProperty('PUSH_' + u.id))) return;
      const mentioned = post.mentions.indexOf(u.id) >= 0;
      const away = Date.now() - Number(c.get('look_' + u.id) || 0) >= NOTIFY_AWAY_MS;
      // 받는 곳(이메일, 기기마다)마다 자기 조건으로 거릅니다
      const wants = function (p) { return (p.events === 'all' || mentioned) && (!p.onlyAway || away); };
      const to = {
        email: n.email && wants(n) ? n.email : '', emailPreview: n.preview,
        push: readPush_(u.id).map(function (sub) { return { sub: sub, pr: devicePrefs_(sub, n) }; })
          .filter(function (x) { return wants(x.pr); }).map(function (x) { return { sub: x.sub, preview: x.pr.preview }; }),
      };
      if (!to.email && !to.push.length) return;
      if (c.get('ntf_' + u.id)) {
        c.put('ntfn_' + u.id, String(Number(c.get('ntfn_' + u.id) || 0) + 1), 21600);
        return;
      }
      c.put('ntf_' + u.id, '1', NOTIFY_THROTTLE_SEC);
      const missed = Number(c.get('ntfn_' + u.id) || 0);
      c.remove('ntfn_' + u.id);
      if (authorName === null) {
        authorName = personaName_(author, post.au);
        if (post.npcName) authorName = { name: post.npcName, au: authorName.au }; // NPC 글은 NPC 이름으로
      }
      const what = mentioned && post.replyToId ? '답글을 달았습니다' : mentioned ? '나를 멘션했습니다' : '새 글을 올렸습니다';
      let text = (authorName.au ? '[' + authorName.au + '] ' : '') + authorName.name + ' 님이 ' + what + '.';
      if (missed) text += ' (그 전에 놓친 글 ' + missed + '개)';
      let more = '';
      if (post.cw) more = '[CW] ' + post.cw; // 내용 경고 글은 본문 대신 경고 문구만
      else if (post.content) { const pt = plainEm_(post.content); more = pt.slice(0, 120) + (pt.length > 120 ? '…' : ''); }
      sendNotify_(to, { title: siteName_(), text: text, more: more, url: linkUrl_(post.id), postId: post.id, tag: 'rp-' + post.rootId }, u.id);
    });
  } catch (e) {
    console.warn('알림을 보내지 못했습니다', e);
  }
}

// 9. 세계관(AU) ────────────────────────────────────────────────
// 타래마다 세계관을 하나 정하고, 세계관마다 각자 다른 이름·사진·색을 씁니다.
// 새 타래를 쓸 때 고르고, 답글은 원래 타래의 세계관을 그대로 따라갑니다. 이름과 프로필은 암호화해 둡니다.
function readAus_() {
  const c = cache_();
  const hit = c.get('aus');
  if (hit) return JSON.parse(hit);
  const sh = ss_().getSheetByName(SH.AUS);
  const n = sh ? sh.getLastRow() - 1 : 0;
  const rows = n > 0 ? sh.getRange(2, 1, n, COLS.Aus.length).getValues() : [];
  const list = rows.filter(function (r) { return r[AUI.id] !== ''; }).map(function (r) {
    return {
      id: Number(r[AUI.id]), name: str_(r[AUI.name]), profiles: str_(r[AUI.profiles]),
      createdBy: Number(r[AUI.createdBy]) || 0, createdAt: Number(r[AUI.createdAt]) || 0,
      updatedAt: Number(r[AUI.updatedAt]) || 0, deleted: isTrue_(r[AUI.deleted]),
      view: str_(r[AUI.view]) === 'chat' ? 'chat' : '',
    };
  });
  try { c.put('aus', JSON.stringify(list), 21600); } catch (e) { /* 너무 크면 캐시 생략 */ }
  return list;
}
function clearAusCache_() { cache_().remove('aus'); }
function liveAus_() { return readAus_().filter(function (a) { return !a.deleted; }); }

function auProfiles_(a) {
  try {
    const v = JSON.parse(dec_(a.profiles, 'au:' + a.id + ':profiles') || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch (e) { return {}; }
}
function publicAu_(a) {
  const prof = auProfiles_(a);
  const out = {};
  Object.keys(prof).forEach(function (k) {
    const p = prof[k] || {};
    out[k] = { name: str_(p.name), avatarUrl: /^https:\/\//.test(str_(p.avatarUrl)) ? str_(p.avatarUrl) : '', color: cleanColor_(p.color) };
  });
  return { id: a.id, name: dec_(a.name, 'au:' + a.id + ':name'), profiles: out, createdBy: a.createdBy, createdAt: a.createdAt, chat: a.view === 'chat' };
}

/** 고른 세계관 번호 확인(0 = 기본) */
function auId_(v) {
  v = Number(v) || 0;
  if (!v) return 0;
  const a = readAus_().filter(function (x) { return x.id === v; })[0];
  if (!a || a.deleted) throw new Error('존재하지 않는 구분입니다. 새로고침한 뒤 다시 선택해 주세요.');
  return v;
}

/**
 * 세계관 만들기(id 없음) 또는 이름 바꾸기.
 * form.chat: true면 이 세계관의 타래를 채팅 형식(말풍선)으로 보여 줍니다. 두 사람 모두에게 적용. 빼면 그대로 둡니다.
 */
function apiSaveAu(token, form) {
  const me = auth_(token);
  form = form || {};
  const name = cleanLine_(form.name, 20, '구분 이름');
  if (!name) throw new Error('구분 이름을 입력해 주세요.');
  const id = Number(form.id) || 0;
  ensureSchema_();
  return withLock_(function () {
    clearAusCache_();
    const all = readAus_();
    const live = all.filter(function (a) { return !a.deleted; });
    if (live.some(function (a) { return a.id !== id && publicAu_(a).name.toLowerCase() === name.toLowerCase(); })) {
      throw new Error('같은 이름의 구분이 이미 있습니다.');
    }
    const sh = ensureSheet_(SH.AUS);
    const now = Date.now();
    let newId = id;
    if (id) {
      const a = all.filter(function (x) { return x.id === id; })[0];
      if (!a || a.deleted) throw new Error('존재하지 않는 구분입니다.');
      sh.getRange(id + 1, AUI.name + 1).setValue(txt_(enc_(name, 'au:' + id + ':name')));
      sh.getRange(id + 1, AUI.updatedAt + 1).setValue(now);
      if (form.chat !== undefined) sh.getRange(id + 1, AUI.view + 1).setValue(form.chat ? 'chat' : '');
    } else {
      if (live.length >= CONFIG.MAX_AUS) throw new Error('구분은 ' + CONFIG.MAX_AUS + '개까지 만들 수 있습니다.');
      newId = sh.getLastRow(); // 번호 = 행 번호 - 1 (지운 세계관 행도 남겨 두어 번호가 겹치지 않습니다)
      ensureRows_(sh, newId + 1);
      sh.getRange(newId + 1, 1, 1, COLS.Aus.length).setValues([[
        newId, txt_(enc_(name, 'au:' + newId + ':name')), '', me.id, now, now, false, form.chat ? 'chat' : '',
      ]]);
    }
    clearAusCache_();
    bumpRev_([]);
    return { id: newId, aus: liveAus_().map(publicAu_) };
  });
}

/** 글이 하나도 없는 세계관만 지울 수 있습니다 */
function apiDeleteAu(token, id) {
  auth_(token);
  id = Number(id) || 0;
  return withLock_(function () {
    clearAusCache_();
    const a = readAus_().filter(function (x) { return x.id === id; })[0];
    if (a && !a.deleted) {
      const used = countAu_(id);
      if (used) throw new Error('이 구분에 글이 ' + used + '개 있어 삭제할 수 없습니다. 타래의 구분을 먼저 변경해 주세요.');
      const sh = sh_(SH.AUS);
      sh.getRange(id + 1, AUI.updatedAt + 1, 1, 2).setValues([[Date.now(), true]]);
      clearAusCache_();
      bumpRev_([]);
    }
    return liveAus_().map(publicAu_);
  });
}

function countAu_(id) {
  let n = 0;
  [[SH.POSTS, PI], [SH.ARCHIVE, AI]].forEach(function (pair) {
    const sh = ss_().getSheetByName(pair[0]);
    if (!sh || sh.getLastRow() < 2) return;
    const rows = sh.getLastRow() - 1;
    const del = sh.getRange(2, pair[1].deleted + 1, rows, 1).getValues();
    const au = sh.getRange(2, pair[1].au + 1, rows, 1).getValues();
    for (let i = 0; i < rows; i++) if ((Number(au[i][0]) || 0) === id && !isTrue_(del[i][0])) n++;
  });
  return n;
}

/** 이 세계관에서 내 캐릭터의 이름·사진·색. 모두 비우면 기본 프로필을 씁니다 */
function apiSaveAuProfile(token, auId, form) {
  const me = auth_(token);
  auId = Number(auId) || 0;
  form = form || {};
  const name = cleanLine_(form.name, 30, '이름');
  const avatarUrl = cleanUrl_(form.avatarUrl);
  const color = cleanColor_(form.color);
  return withLock_(function () {
    clearAusCache_();
    const a = readAus_().filter(function (x) { return x.id === auId; })[0];
    if (!a || a.deleted) throw new Error('존재하지 않는 구분입니다.');
    const prof = auProfiles_(a);
    if (name || avatarUrl || color) prof[me.id] = { name: name, avatarUrl: avatarUrl, color: color };
    else delete prof[me.id];
    const sh = sh_(SH.AUS);
    sh.getRange(auId + 1, AUI.profiles + 1).setValue(txt_(enc_(JSON.stringify(prof), 'au:' + auId + ':profiles')));
    sh.getRange(auId + 1, AUI.updatedAt + 1).setValue(Date.now());
    clearAusCache_();
    bumpRev_([]);
    return publicAu_(readAus_().filter(function (x) { return x.id === auId; })[0]);
  });
}

/** 타래 전체(가져온 글 포함)의 세계관을 바꿉니다. 둘 중 누구나 바꿀 수 있습니다 */
function apiSetThreadAu(token, postId, auId) {
  const me = auth_(token);
  const au = auId_(auId);
  const p = readPost_(postId);
  if (!p || hiddenFor_(p, me.id)) throw new Error('글을 찾을 수 없습니다.');
  const rootId = p.rootId;
  return withLock_(function () {
    const changed = [];
    [[SH.POSTS, PI], [SH.ARCHIVE, AI]].forEach(function (pair) {
      const sh = ss_().getSheetByName(pair[0]);
      if (!sh || sh.getLastRow() < 2) return;
      const n = sh.getLastRow() - 1;
      const ids = sh.getRange(2, 1, n, 1).getValues();
      const roots = sh.getRange(2, pair[1].rootId + 1, n, 1).getValues();
      const range = sh.getRange(2, pair[1].au + 1, n, 1);
      const vals = range.getValues();
      let touched = false;
      for (let i = 0; i < n; i++) {
        const id = Number(ids[i][0]);
        if ((Number(roots[i][0]) || id) !== rootId || (Number(vals[i][0]) || 0) === au) continue;
        vals[i][0] = au || '';
        touched = true;
        changed.push(id);
      }
      if (touched) range.setValues(vals);
    });
    if (changed.length) bumpRev_(changed);
    return { rootId: rootId, au: au, changed: changed.length };
  });
}

/** 세계관 안에서 보이는 이름(알림용) */
function personaName_(user, au) {
  const base = publicUser_(user).displayName;
  if (!au) return { name: base, au: '' };
  const a = liveAus_().filter(function (x) { return x.id === au; })[0];
  if (!a) return { name: base, au: '' };
  const pa = publicAu_(a);
  const p = pa.profiles[user.id];
  return { name: (p && p.name) || base, au: pa.name };
}

// 10. 웹 푸시(이 기기로 바로 알림) ────────────────────────────────────────────────
// 따로 올린 사이트(Cloudflare Pages 등)에서만 켤 수 있습니다. 서버가 휴대폰의 푸시 서비스로 직접 보냅니다.
// 구독 정보는 사람별로 암호화해 스크립트 속성에 두고, 서명 키(VAPID)는 처음 쓸 때 만듭니다.
const PUSH_HOSTS = /^https:\/\/(?:fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|(?:[a-z0-9-]+\.)*notify\.windows\.com)\/[!-~]+$/;
// 리치 안드로이드 앱의 알림 중계 서버(Cloudflare Worker). 주소 모양: https://이름.계정.workers.dev/push/v1/…
// 내 도메인에 둔 중계 서버는 CONFIG.pushRelayHosts(호스트 이름 배열)에 넣습니다
const RELAY_PUSH = /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev\/push\/v1\/[!-~]+$/;
function relayOk_(url) {
  if (RELAY_PUSH.test(url)) return true;
  const m = String(url).match(/^https:\/\/([a-z0-9.-]+)\/push\/v1\/[!-~]+$/);
  const hosts = (typeof CONFIG !== 'undefined' && CONFIG && CONFIG.pushRelayHosts) || [];
  return !!m && hosts.map(function (h) { return String(h).toLowerCase(); }).indexOf(m[1]) >= 0;
}
const PUSH_MAX = 8;
let VAPID_ = null;

function readPush_(uid) {
  const raw = props_().getProperty('PUSH_' + uid);
  if (!raw) return [];
  try {
    const v = JSON.parse(dec_(raw, 'push:' + uid));
    return Array.isArray(v) ? v : [];
  } catch (e) { return []; }
}
function writePush_(uid, list) {
  if (list.length) props_().setProperty('PUSH_' + uid, enc_(JSON.stringify(list), 'push:' + uid));
  else props_().deleteProperty('PUSH_' + uid);
}
function pushId_(endpoint) { return b64enc_(sha256Bytes_(utf8Encode_(endpoint)).subarray(0, 9), true); }

/** 서명 키. 잠금 밖에서 부릅니다 */
function vapid_() {
  if (VAPID_) return VAPID_;
  const props = props_();
  let pub = props.getProperty('VAPID_PUB');
  let priv = props.getProperty('VAPID_PRIV');
  let d = null;
  if (pub && priv) {
    const r = decRaw_(priv, 'vapid');
    if (r.ok) d = bytesToBig_(b64dec_(r.text));
  }
  if (d === null) {
    withLock_(function () {
      // 키가 없거나(처음) 암호화 키가 바뀌어 풀 수 없으면 새로 만듭니다. 예전 구독은 사이트를 열 때 다시 등록됩니다
      const p2 = props.getProperty('VAPID_PUB'), v2 = props.getProperty('VAPID_PRIV');
      if (p2 && v2 && p2 !== pub) {
        const r = decRaw_(v2, 'vapid');
        if (r.ok) { pub = p2; d = bytesToBig_(b64dec_(r.text)); return; }
      }
      d = ecNewKey_();
      pub = b64enc_(ecEncode_(ecMul_(d, EC_.G)), true);
      props.setProperties({ VAPID_PUB: pub, VAPID_PRIV: enc_(b64enc_(bigToBytes_(d, 32), true), 'vapid') });
    });
  }
  VAPID_ = { d: d, pub: pub };
  return VAPID_;
}

function vapidAuth_(aud) {
  const v = vapid_();
  const c = cache_();
  const key = ('vp_' + v.pub.slice(0, 10) + '_' + aud.replace(/[^A-Za-z0-9.]/g, '_')).slice(0, 240);
  const hit = c.get(key);
  if (hit) return hit;
  const head = b64enc_(utf8Encode_(JSON.stringify({ typ: 'JWT', alg: 'ES256' })), true);
  const body = b64enc_(utf8Encode_(JSON.stringify({
    aud: aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: siteUrl_() || 'https://script.google.com/',
  })), true);
  const sig = ecdsaSign_(sha256Bytes_(utf8Encode_(head + '.' + body)), v.d);
  const val = 'vapid t=' + head + '.' + body + '.' + b64enc_(sig, true) + ', k=' + v.pub;
  c.put(key, val, 6 * 3600);
  return val;
}

function gasBytes_(u8) {
  const out = new Array(u8.length);
  for (let i = 0; i < u8.length; i++) out[i] = u8[i] > 127 ? u8[i] - 256 : u8[i];
  return out;
}

/** 기기 한 대로 보낼 요청(암호화까지 끝낸 것) */
function webPushReq_(sub, data) {
  const body = webPushEncrypt_(b64dec_(sub.p256dh), b64dec_(sub.auth), utf8Encode_(JSON.stringify(data)));
  const aud = sub.endpoint.match(/^https:\/\/[^/]+/)[0];
  return {
    url: sub.endpoint, method: 'post', contentType: 'application/octet-stream', payload: gasBytes_(body), muteHttpExceptions: true,
    headers: { TTL: '86400', Urgency: 'high', 'Content-Encoding': 'aes128gcm', Authorization: vapidAuth_(aud) },
  };
}

/** 보낼 기기마다 요청(targets: [{ sub, preview }], dataFor(target) → 보낼 내용). 암호화에 실패한 기기는 results에 바로 적습니다 */
function pushJobs_(targets, dataFor, results) {
  const jobs = [];
  targets.forEach(function (t) {
    const sub = t.sub;
    try {
      jobs.push({ via: 'push', label: sub.label || '', endpoint: sub.endpoint, req: webPushReq_(sub, dataFor(t)) });
    } catch (e) {
      results.push({ via: 'push', label: sub.label || '', ok: false, error: String((e && e.message) || e) });
    }
  });
  return jobs;
}

/** 이 기기에서 알림 켜기. sub: PushSubscription.toJSON() */
function apiSavePush(token, sub, label) {
  const me = auth_(token);
  sub = sub || {};
  const endpoint = String(sub.endpoint || '').trim();
  const keys = sub.keys || {};
  if (endpoint.length > 800 || !(PUSH_HOSTS.test(endpoint) || relayOk_(endpoint))) throw new Error('지원하지 않는 알림 서비스 주소입니다.');
  const p256dh = String(keys.p256dh || '').trim();
  const authKey = String(keys.auth || '').trim();
  try { ecDecode_(b64dec_(p256dh)); } catch (e) { throw new Error('알림 구독 정보가 올바르지 않습니다.'); }
  if (b64dec_(authKey).length !== 16) throw new Error('알림 구독 정보가 올바르지 않습니다.');
  label = String(label || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 40);
  takeRate_('push_' + me.id, 40, 3600);
  vapid_();
  withLock_(function () {
    const all = readPush_(me.id);
    const old = all.filter(function (x) { return x.endpoint === endpoint; })[0];
    const list = all.filter(function (x) { return x.endpoint !== endpoint; });
    // 다시 등록(사이트를 열 때마다)해도 이 기기의 조건은 그대로. 처음 켜는 기기는 지금 계정 설정으로 시작
    const p = old && PREFS_RE.test(old.p || '') ? old.p : prefsCode_(readNotify_(me.id) || notifyDefault_());
    list.push({ endpoint: endpoint, p256dh: p256dh, auth: authKey, label: label, at: Date.now(), p: p });
    writePush_(me.id, list.slice(-PUSH_MAX));
  });
  return notifyForClient_(readNotify_(me.id), me.id);
}

/** 이 기기의 앱 알림 조건 저장. prefs: { events, onlyAway, preview } */
function apiSavePushPrefs(token, endpoint, prefs) {
  const me = auth_(token);
  endpoint = String(endpoint || '');
  prefs = prefs || {};
  withLock_(function () {
    const list = readPush_(me.id);
    const d = list.filter(function (x) { return x.endpoint === endpoint; })[0];
    if (!d) throw new Error('이 기기의 앱 알림이 꺼져 있습니다. 먼저 이 기기에서 켜 주세요.');
    d.p = prefsCode_({ events: prefs.events, onlyAway: !!prefs.onlyAway, preview: !!prefs.preview });
    writePush_(me.id, list);
  });
  return notifyForClient_(readNotify_(me.id), me.id);
}

/** 이 기기 알림 끄기(endpoint) 또는 모든 기기 끄기('all') */
function apiDeletePush(token, endpoint) {
  const me = auth_(token);
  endpoint = String(endpoint || '');
  withLock_(function () {
    writePush_(me.id, endpoint === 'all' ? [] : readPush_(me.id).filter(function (x) { return x.endpoint !== endpoint; }));
  });
  return notifyForClient_(readNotify_(me.id), me.id);
}

// 11. 공개 링크 ────────────────────────────────────────────────
// 글쓴이가 글마다 켜고 끕니다. 켜면 '번호-열쇠' 링크로 로그인 없이 그 글 하나만 볼 수 있습니다.
// 열쇠는 HMAC(번호, 버전)이라 시트에는 버전 숫자만 남고, 끄면 바로 막히며, 다시 켜면 새 열쇠가 됩니다.
function apiSetPublic(token, postId, on) {
  const me = auth_(token);
  return withLock_(function () {
    const loc = locate_(postId);
    const p = readPost_(postId);
    if (!loc || !p || p.deleted) throw new Error('글을 찾을 수 없습니다.');
    if (ownerOf_(p) !== me.id) throw new Error('공개 링크는 글쓴이만 켜고 끌 수 있습니다.');
    const cell = loc.sh.getRange(loc.row, (loc.archive ? AI : PI).pub + 1);
    const v = Number(cell.getValue()) || 0;
    const nv = on ? (v > 0 ? v : Math.abs(v) + 1) : (v > 0 ? -v : v);
    if (nv !== v) {
      cell.setValue(nv);
      bumpRev_([p.id]);
    }
    return viewOne_(readPost_(postId), me.id);
  });
}

/** 로그인 없이: 공개된 글 하나. ref = '번호-열쇠'. 없거나 꺼졌거나 열쇠가 틀리면 모두 같은 오류 */
function apiPublicPost(ref) {
  const nope = function () { return new Error('존재하지 않는 글이거나 공개가 꺼진 글입니다.'); };
  const m = String(ref || '').match(/^(\d{1,9})-([A-Za-z0-9_-]{16,40})$/);
  if (!m) throw nope();
  const id = Number(m[1]);
  const loc = locate_(id);
  if (!loc) throw nope();
  const row = loc.sh.getRange(loc.row, 1, 1, (loc.archive ? COLS.Archive : COLS.Posts).length).getValues()[0];
  const v = Number(row[(loc.archive ? AI : PI).pub]) || 0;
  if (!(v > 0)) throw nope();
  const want = pubKey_(id, v);
  let diff = want.length ^ m[2].length;
  for (let i = 0; i < Math.min(want.length, m[2].length); i++) diff |= want.charCodeAt(i) ^ m[2].charCodeAt(i);
  if (diff) throw nope();
  const p = loc.archive ? rowToArchivePost_(row) : rowToPost_(row);
  if (p.deleted) throw nope();
  const u = readUsers_().filter(function (x) { return x.id === p.userId; })[0];
  const base = u ? publicUser_(u) : { handle: 'unknown', displayName: '알 수 없음', avatarUrl: '', color: '#8a879c' };
  let author = { handle: base.handle, displayName: base.displayName, avatarUrl: base.avatarUrl, color: base.color };
  if (p.npc) { // NPC 글: 쓴 멤버는 드러내지 않음
    const n = p.npc.id ? publicNpcs_(readNpcs_().filter(function (x) { return x.id === p.npc.id; }))[0] : null;
    author = p.npc.id ? (n ? { handle: n.handle, displayName: n.name, avatarUrl: n.avatarUrl, color: n.color } : { handle: '', displayName: 'NPC', avatarUrl: '', color: NPC_COLOR })
      : { handle: '', displayName: p.npc.name, avatarUrl: p.npc.avatarUrl, color: p.npc.color };
  }
  let auName = '';
  if (p.au) {
    const a = liveAus_().filter(function (x) { return x.id === p.au; })[0];
    if (a) {
      const pa = publicAu_(a);
      auName = pa.name;
      const pr = p.npc ? null : pa.profiles[p.userId];
      if (pr) {
        if (pr.name) author.displayName = pr.name;
        if (pr.avatarUrl) author.avatarUrl = pr.avatarUrl;
        if (pr.color) author.color = pr.color;
      }
    }
  }
  return {
    post: { id: p.id, content: p.content, cw: p.cw, createdAt: p.createdAt, editedAt: p.editedAt, imported: !!p.imported },
    author: author, auName: auName,
    cfg: publicConfig_(), theme: readTheme_(), themeV: themeV_(),
  };
}

// ─────────────────────── 자동 백업 (편집기 또는 시트 메뉴에서 실행) ───────────────────────
function dailyBackup() {
  // 트리거용이라 공개 함수지만, 하루 한 번 넘게는 돌지 않습니다(방문자가 불러도 드라이브가 차지 않도록)
  const props = props_();
  if (Date.now() - Number(props.getProperty('LAST_AUTO_BACKUP') || 0) < 20 * 3600e3) return;
  props.setProperty('LAST_AUTO_BACKUP', String(Date.now()));
  withLock_(scrubDeleted_); // 혹시 내용이 남은 지운 글이 있으면 비웁니다
  backupSheetCopy_('자동');
  // 오래된 자동 백업 정리
  const files = [];
  const it = folder_('BACKUP_FOLDER_ID', CONFIG.BACKUP_FOLDER_NAME).getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (/ 자동$/.test(f.getName())) files.push(f);
  }
  files.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  // 휴지통에 보내면 30일 동안 용량을 그대로 차지하므로 바로 영구 삭제합니다(안 되면 휴지통으로)
  files.slice(CONFIG.AUTO_BACKUP_KEEP).forEach(deleteForever_);
}

/** 드라이브 파일 영구 삭제(Drive API). 이미 없으면 그대로 두고, 삭제하지 못하면 휴지통으로 보냅니다 */
function deleteForever_(file) {
  try {
    const r = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(file.getId()), {
      method: 'delete', headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true,
    });
    const code = r.getResponseCode();
    if (code === 204 || code === 200 || code === 404) return true;
  } catch (e) { /* 아래에서 휴지통으로 */ }
  file.setTrashed(true);
  return false;
}

function installDailyBackup() {
  assertOwner_();
  uninstallDailyBackup();
  ScriptApp.newTrigger('dailyBackup').timeBased().everyDays(1).atHour(4).create();
  Logger.log('매일 새벽 4시쯤 자동 백업을 합니다.');
}

function uninstallDailyBackup() {
  assertOwner_();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'dailyBackup') ScriptApp.deleteTrigger(t);
  });
}

// ─────────────────────── 시트 메뉴 (시트를 열면 상단에 '역극 관리'가 생깁니다) ───────────────────────
function menuSiteUrl() {
  assertOwner_();
  const ui = SpreadsheetApp.getUi();
  const cur = siteUrl_();
  if (CONFIG.SITE_URL) {
    ui.alert('사이트 주소', '코드의 CONFIG.SITE_URL로 지정되어 있습니다:\n' + cur + '\n\n변경하려면 Code.gs에서 수정한 뒤 새 버전으로 배포하세요.', ui.ButtonSet.OK);
    return;
  }
  const r = ui.prompt('사이트 주소',
    '지금: ' + (cur || '(없음 — 구글 주소로 화면을 보여 줌)') + '\n\n별도로 배포한 사이트 주소(https://…)를 입력하거나, 비워 두고 확인을 누르면 삭제합니다.\n' +
    '삭제하면 예전 구글 주소에서 다시 화면이 열립니다.', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const v = r.getResponseText().trim();
  if (!v) { props_().deleteProperty('SITE_URL'); ui.alert('사이트 주소를 지웠습니다.'); return; }
  if (!/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?\/?$/.test(v)) { ui.alert('https://로 시작하는 주소(경로 없이)를 입력해 주세요.'); return; }
  props_().setProperty('SITE_URL', v.replace(/\/?$/, '/'));
  ui.alert('저장했습니다: ' + siteUrl_());
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('역극 관리')
    .addItem('지금 백업하기', 'menuBackupNow')
    .addItem('매일 자동 백업 켜기', 'menuInstallBackup')
    .addItem('매일 자동 백업 끄기', 'menuUninstallBackup')
    .addSeparator()
    .addItem('비밀번호 초기화', 'menuResetPassword')
    .addItem('로그인 모두 끊기', 'menuClearSessions')
    .addItem('로그인 잠금 풀기', 'menuClearLoginLocks')
    .addSeparator()
    .addItem('암호화 키 보기 (따로 보관용)', 'menuShowKey')
    .addItem('암호화 키 넣기 (백업 되살릴 때)', 'menuSetKey')
    .addSeparator()
    .addItem('사이트 주소 보기·변경', 'menuSiteUrl')
    .addToUi();
}

function menuBackupNow() {
  assertOwner_();
  const r = backupSheetCopy_('수동');
  SpreadsheetApp.getUi().alert('백업했습니다.\n\n' + r.name + '\n' + r.url);
}
function menuInstallBackup() {
  installDailyBackup();
  SpreadsheetApp.getUi().alert('매일 새벽 4시쯤 "' + CONFIG.BACKUP_FOLDER_NAME + '" 폴더에 시트 사본을 만듭니다.\n최근 ' + CONFIG.AUTO_BACKUP_KEEP + '개만 남기고 오래된 것은 휴지통으로 옮깁니다.');
}
function menuUninstallBackup() {
  uninstallDailyBackup();
  SpreadsheetApp.getUi().alert('자동 백업을 껐습니다.');
}

function menuResetPassword() {
  assertOwner_();
  const ui = SpreadsheetApp.getUi();
  const a = ui.prompt('비밀번호 초기화', '아이디를 입력하세요 (@ 없이)', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  const handle = a.getResponseText().trim().replace(/^@/, '').toLowerCase();
  clearUsersCache_();
  const u = readUsers_().filter(function (x) { return x.handle.toLowerCase() === handle; })[0];
  if (!u) { ui.alert('그런 아이디가 없습니다.'); return; }
  const pw = b64enc_(randomBytes_(9), true);
  savePwHash_(u.id, hashPwV2_(pw));
  ui.alert('@' + u.handle + ' 의 임시 비밀번호: ' + pw + '\n로그인한 뒤 설정에서 변경하세요.');
}

function menuClearSessions() {
  assertOwner_();
  const sh = sh_(SH.SESSIONS);
  const last = sh.getLastRow();
  if (last > 1) {
    const range = sh.getRange(2, 1, last - 1, 4);
    const ths = range.getValues().filter(function (r) { return r[0] !== ''; }).map(function (r) { return 'sess_' + r[0]; });
    cache_().removeAll(ths);
    range.clearContent();
  }
  SpreadsheetApp.getUi().alert('모든 기기에서 로그아웃했습니다.');
}

/** 비밀번호를 여러 번 틀려(또는 누가 일부러 틀려서) 막힌 로그인·가입·비밀번호 바꾸기를 바로 풉니다 */
function menuClearLoginLocks() {
  assertOwner_();
  const keys = ['rl_invite'];
  readUsers_().forEach(function (u) { keys.push('rl_login_' + u.handle.toLowerCase(), 'rl_pw_' + u.id); });
  cache_().removeAll(keys);
  SpreadsheetApp.getUi().alert('로그인 잠금을 해제했습니다. 바로 다시 로그인할 수 있습니다.');
}

function menuShowKey() {
  assertOwner_();
  ensureEncrypted_();
  const ui = SpreadsheetApp.getUi();
  ui.alert('암호화 키',
    '비밀번호 관리자처럼 안전한 곳에 따로 보관하세요. 백업 사본을 되살릴 때 필요합니다.\n' +
    '이 키와 시트가 함께 새면 글을 읽을 수 있으니, 시트와 같은 곳에 두거나 다른 사람에게 보여 주지 마세요.\n\n' +
    props_().getProperty('ENC_KEY'), ui.ButtonSet.OK);
}

/** 백업 사본에 새로 붙인 스크립트에서, 원래 사이트의 키를 넣습니다 */
function menuSetKey() {
  assertOwner_();
  const ui = SpreadsheetApp.getUi();
  const a = ui.prompt('암호화 키 넣기', '원래 사이트에서 [암호화 키 보기]로 보관해 둔 키를 입력하세요.', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  const v = a.getResponseText().trim();
  if (b64dec_(v).length !== 32) { ui.alert('키 형식이 맞지 않습니다.'); return; }
  const props = props_();
  const prev = props.getProperty('ENC_KEY');
  const sample = sampleCipher_();
  props.setProperty('ENC_KEY', v);
  KEYS_ = null;
  if (sample && !decRaw_(sample.v, sample.ad).ok) {
    if (prev) props.setProperty('ENC_KEY', prev); else props.deleteProperty('ENC_KEY');
    KEYS_ = null;
    ui.alert('이 키로는 시트의 글이 풀리지 않습니다. 키를 다시 확인하세요. (변경하지 않았습니다)');
    return;
  }
  props.setProperty('ENC_VERSION', '1');
  clearUsersCache_();
  ui.alert('키를 넣었습니다. 이제 이 시트의 글을 읽을 수 있습니다.');
}

/** 시트에서 암호문 하나를 찾아 키가 맞는지 확인하는 데 씁니다 */
function sampleCipher_() {
  const pick = function (name, col, adOf) {
    const sh = ss_().getSheetByName(name);
    if (!sh || sh.getLastRow() < 2) return null;
    const vals = sh.getRange(2, 1, Math.min(sh.getLastRow() - 1, 500), col + 1).getValues();
    for (let i = 0; i < vals.length; i++) {
      if (isEnc_(vals[i][col])) return { v: vals[i][col], ad: adOf(vals[i][0]) };
    }
    return null;
  };
  return pick(SH.POSTS, PI.content, function (id) { return 'post:' + id; }) ||
    pick(SH.ARCHIVE, AI.content, function (id) { return 'post:' + id; }) ||
    pick(SH.USERS, UI.displayName, function (id) { return 'user:' + id + ':displayName'; });
}

// ═══════════════════════════════ 자동봇·플러그인(리치 lite) ═══════════════════════════════
// 리치(GitHub판)의 src/bot.js·src/plugins.js와 같은 규칙입니다. 다른 점:
// - 설정은 Extras 시트(한 줄에 이름 k·값 v)에 둡니다. 시트 한 칸이 5만 자까지라 자동봇 설정·플러그인 하나가 그 안에 들어가야 합니다.
// - 코드 플러그인은 리치(GitHub판) 전용이라 받지 않습니다.
const EXTRAS_SHEET = 'Extras';
COLS[EXTRAS_SHEET] = ['k', 'v', 'updatedAt'];
let EXTRAS_SNAP_ = null;
function readExtras_() {
  if (EXTRAS_SNAP_) return EXTRAS_SNAP_;
  const c = cache_();
  const hit = c.get('extras');
  if (hit) { EXTRAS_SNAP_ = JSON.parse(hit); return EXTRAS_SNAP_; }
  const out = {};
  const sh = ss_().getSheetByName(EXTRAS_SHEET);
  if (sh && sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(function (r) { if (str_(r[0])) out[str_(r[0])] = str_(r[1]); });
  }
  EXTRAS_SNAP_ = out;
  const json = JSON.stringify(out);
  if (json.length < 90000) c.put('extras', json, 21600);
  return out;
}
/** 잠금 안에서 부릅니다. changes: { 이름: 값 | null(지우기) } */
function writeExtras_(changes) {
  const sh = ensureSheet_(EXTRAS_SHEET);
  const keys = Object.keys(changes);
  keys.forEach(function (k) {
    const v = changes[k];
    if (v != null && String(v).length > CELL_MAX) throw new Error('리치 lite는 시트 한 칸(약 4만 9천 자)에 담을 수 있는 만큼만 저장할 수 있습니다. 문구 목록이나 플러그인을 줄여 주세요.');
  });
  keys.forEach(function (k) {
    const v = changes[k];
    const last = sh.getLastRow();
    const names = last > 1 ? sh.getRange(2, 1, last - 1, 1).getValues().map(function (r) { return str_(r[0]); }) : [];
    const i = names.indexOf(k);
    if (v == null) { if (i >= 0) sh.deleteRow(i + 2); return; }
    if (i >= 0) sh.getRange(i + 2, 2, 1, 2).setValues([[txt_(v), Date.now()]]);
    else { ensureRows_(sh, last + 1); sh.getRange(last + 1, 1, 1, 3).setValues([[txt_(k), txt_(v), Date.now()]]); }
  });
  EXTRAS_SNAP_ = null;
  cache_().remove('extras');
}

// ───── 자동봇 ─────
const BOT_ID = -1;
const BOT_DEFAULT = { handle: 'bot', name: '봇', color: '#6f7486', auto: false, lists: [] };
const BOT_LIM = { lists: 30, items: 200, itemLen: 300, nameLen: 20, cmds: 10, dice: 100, faces: 10000, mod: 100000, choices: 50 };
function botHandle_() {
  const h = props_().getProperty('BOT_HANDLE');
  return h && HANDLE_RE.test(h) ? h : BOT_DEFAULT.handle;
}
function botConfig_() {
  const out = { handle: botHandle_(), name: BOT_DEFAULT.name, color: BOT_DEFAULT.color, auto: false, lists: [] };
  const raw = readExtras_().bot;
  if (raw) {
    try {
      const j = JSON.parse(dec_(raw, 'meta:bot') || '{}');
      if (typeof j.name === 'string' && j.name.trim()) out.name = j.name;
      if (typeof j.color === 'string' && /^#[0-9a-f]{6}$/i.test(j.color)) out.color = j.color;
      out.auto = j.auto === true;
      if (Array.isArray(j.lists)) out.lists = j.lists.filter(function (l) { return l && typeof l.name === 'string' && Array.isArray(l.items); });
    } catch (e) { /* 망가진 값이면 기본값 */ }
  }
  return out;
}
function publicBot_(b) {
  return { id: BOT_ID, handle: b.handle, displayName: b.name, color: b.color, avatarUrl: '', headerUrl: '', bio: '', bot: true };
}
/** 0 ≤ 결과 < n, 고르게(암호용 난수) */
function randInt_(n) {
  const max = Math.floor(0x100000000 / n) * n;
  for (;;) {
    const b = randomBytes_(4);
    const v = ((b[0] << 24) >>> 0) + (b[1] << 16) + (b[2] << 8) + b[3];
    if (v < max) return v % n;
  }
}
const BOT_CMD_RE = /\[\s*(\d{1,4})?\s*[dD]\s*(\d{1,6})\s*(?:([+-])\s*(\d{1,7})\s*)?\]|\[\s*선택\s*\]\s*\(([^()\n]{0,600})\)|\[([^[\]\n]{1,20})\]/g;
const DICE_EXPR_RE = /^\s*(\d{1,4})?\s*[dD]\s*(\d{1,6})\s*(?:([+-])\s*(\d{1,7})\s*)?$/;
function nf_(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
function rollDiceRaw_(nStr, fStr, sign, modStr) {
  const n = nStr ? Number(nStr) : 1;
  const f = Number(fStr);
  const mod = modStr ? (sign === '-' ? -1 : 1) * Number(modStr) : 0;
  const label = n + 'd' + f + (mod ? (mod > 0 ? '+' : '-') + Math.abs(mod) : '');
  if (n < 1 || n > BOT_LIM.dice) return label + ' → 주사위는 한 번에 1~' + BOT_LIM.dice + '개까지 굴릴 수 있습니다';
  if (f < 2 || f > BOT_LIM.faces) return label + ' → 주사위 면 수는 2~' + nf_(BOT_LIM.faces) + '입니다';
  if (Math.abs(mod) > BOT_LIM.mod) return label + ' → 더하거나 빼는 수는 ' + nf_(BOT_LIM.mod) + '까지입니다';
  const rolls = [];
  for (let i = 0; i < n; i++) rolls.push(randInt_(f) + 1);
  const sum = rolls.reduce(function (a, b) { return a + b; }, 0);
  const total = sum + mod;
  const modTxt = mod ? ' ' + (mod > 0 ? '+' : '-') + ' ' + nf_(Math.abs(mod)) : '';
  if (n === 1) return mod ? label + ' → ' + nf_(rolls[0]) + modTxt + ' = **' + nf_(total) + '**' : label + ' → **' + nf_(rolls[0]) + '**';
  if (n > 20) return label + ' → 합계 ' + (mod ? nf_(sum) + modTxt + ' = ' : '') + '**' + nf_(total) + '**';
  const list = rolls.map(nf_).join(' + ');
  return label + ' → ' + (mod ? '(' + list + ')' + modTxt : list) + ' = **' + nf_(total) + '**';
}
function rollDice_(nStr, fStr, sign, modStr, name) {
  const s = rollDiceRaw_(nStr, fStr, sign, modStr);
  if (!name) return s;
  const i = s.indexOf(' → ');
  return name + '(' + s.slice(0, i) + ')' + s.slice(i);
}
function botChoose_(raw) {
  const opts = String(raw).split(/[,，、]/).map(function (s) { return s.trim(); }).filter(Boolean).slice(0, BOT_LIM.choices);
  if (!opts.length) return '';
  return '선택(' + opts.join(', ') + ') → **' + opts[randInt_(opts.length)] + '**';
}
/** 리치 src/bot.js의 runCommands와 같은 규칙(코드 플러그인 명령은 없음) */
function botRun_(text, b, ex) {
  text = String(text || '');
  ex = ex || {};
  const lists = {};
  (b.lists || []).forEach(function (l) { lists[l.name.trim().toLowerCase()] = l; });
  const out = [];
  BOT_CMD_RE.lastIndex = 0;
  let m;
  while ((m = BOT_CMD_RE.exec(text)) && out.length < BOT_LIM.cmds) {
    let line = '';
    if (m[2] !== undefined) line = rollDice_(m[1], m[2], m[3], m[4]);
    else if (m[5] !== undefined) line = botChoose_(m[5]);
    else {
      const key = m[6].trim().toLowerCase();
      const own = lists[key];
      const mac = !own && ex.macros ? ex.macros[key] : null;
      const pl = !own && !mac && ex.lists ? ex.lists[key] : null;
      if (mac) { const d = DICE_EXPR_RE.exec(mac.roll); if (d) line = rollDice_(d[1], d[2], d[3], d[4], mac.name); }
      else if (own || pl) { const l = own || pl; if (l.items.length) line = l.name + ' → ' + l.items[randInt_(l.items.length)]; }
    }
    if (line) out.push(line);
  }
  return out;
}
function callsBot_(text, b, users) {
  const lc = b.handle.toLowerCase();
  if (users.some(function (u) { return String(u.handle).toLowerCase() === lc; })) return false;
  if (b.auto) return true;
  return new RegExp('(^|[^A-Za-z0-9_])@' + b.handle + '(?![A-Za-z0-9_])', 'i').test(String(text || ''));
}
function badCommandName_(name) {
  return /^\s*\d*\s*[dD]\s*\d+/.test(name) || /^\s*선택\s*$/.test(name) || /[[\]()]/.test(name);
}
function apiGetBot(token) {
  auth_(token);
  const b = botConfig_();
  return Object.assign(publicBot_(b), { auto: b.auto, lists: b.lists, defaultHandle: BOT_DEFAULT.handle });
}
function apiSaveBot(token, form) {
  form = form || {};
  const me = auth_(token);
  takeRate_('bot_' + me.id, 30, 600);
  const handle = String(form.handle || '').trim();
  if (!HANDLE_RE.test(handle)) throw new Error('봇 아이디는 영문, 숫자, _를 사용해 2~20자로 정해 주세요.');
  if (readUsers_().some(function (u) { return u.handle.toLowerCase() === handle.toLowerCase(); })) throw new Error('@' + handle + ' 은(는) 사람 계정이 사용 중인 아이디입니다.');
  if (npcHandleTaken_(handle, 0)) throw new Error('@' + handle + ' 은(는) NPC가 사용 중인 아이디입니다.');
  const name = cleanLine_(form.name, 30, '봇 이름').trim() || BOT_DEFAULT.name;
  const color = /^#[0-9a-f]{6}$/i.test(String(form.color || '')) ? String(form.color).toLowerCase() : BOT_DEFAULT.color;
  const raw = Array.isArray(form.lists) ? form.lists : [];
  if (raw.length > BOT_LIM.lists) throw new Error('문구 목록은 ' + BOT_LIM.lists + '개까지 만들 수 있습니다.');
  const seen = {};
  const lists = [];
  raw.forEach(function (l) {
    const ln = cleanLine_(l && l.name, BOT_LIM.nameLen, '목록 이름').trim().replace(/^\[|\]$/g, '').trim();
    const items = (Array.isArray(l && l.items) ? l.items : String((l && l.items) || '').split('\n'))
      .map(function (s) { return String(s).replace(/[\r\n\t]+/g, ' ').trim(); }).filter(Boolean);
    if (!ln && !items.length) return;
    if (!ln) throw new Error('이름이 없는 문구 목록이 있습니다. 이름을 입력하거나 목록을 삭제해 주세요.');
    if (/[[\]()]/.test(ln)) throw new Error('목록 이름에는 [ ] ( )를 사용할 수 없습니다: ' + ln);
    if (badCommandName_(ln)) throw new Error("'" + ln + "'은(는) 주사위·선택 명령과 겹쳐 목록 이름으로 사용할 수 없습니다.");
    if (seen[ln.toLowerCase()]) throw new Error('같은 이름의 문구 목록이 두 개 있습니다: ' + ln);
    if (!items.length) throw new Error("'" + ln + "' 목록에 문구를 한 줄 이상 입력해 주세요.");
    if (items.length > BOT_LIM.items) throw new Error("'" + ln + "' 목록의 문구는 " + BOT_LIM.items + '줄까지 가능합니다.');
    const long = items.filter(function (s) { return s.length > BOT_LIM.itemLen; })[0];
    if (long) throw new Error('문구는 한 줄에 ' + BOT_LIM.itemLen + '자까지 가능합니다: ' + long.slice(0, 20) + '…');
    seen[ln.toLowerCase()] = true;
    lists.push({ name: ln, items: items });
  });
  const b = { handle: handle, name: name, color: color, auto: form.auto === true, lists: lists };
  withLock_(function () {
    writeExtras_({ bot: enc_(JSON.stringify({ name: name, color: color, auto: b.auto, lists: lists }), 'meta:bot') });
    props_().setProperty('BOT_HANDLE', handle);
    bumpRev_([]); // 상대 화면에도 새 이름·아이디가 가도록
  });
  return Object.assign(publicBot_(b), { auto: b.auto, lists: lists, defaultHandle: BOT_DEFAULT.handle });
}

// ───── 설정형 플러그인 ─────
const PLUGIN_FORMAT = 1;
const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const PLUGIN_LIM = { bytes: 64 * 1024, macros: 50, lists: 30, items: 200, itemLen: 300, nameLen: 20, themes: 20, installed: 30 };
const PLUGIN_COLOR_KEYS = ['bg', 'surface', 'ink', 'muted', 'accent', 'rule'];
function plStr_(v, max, label, need) {
  const s = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (need && !s) throw new Error('플러그인 설명서에 ' + label + '이(가) 없습니다.');
  if (s.length > max) throw new Error('플러그인 ' + label + '은(는) ' + max + '자까지 가능합니다.');
  return s;
}
/** 리치 src/plugins.js의 validateManifest와 같은 검사 */
function validatePlugin_(raw) {
  let j = raw;
  if (typeof raw === 'string') {
    if (raw.length > PLUGIN_LIM.bytes) throw new Error('플러그인 파일은 64KB까지 가능합니다.');
    try { j = JSON.parse(raw); } catch (e) { throw new Error('플러그인 파일이 올바른 JSON이 아닙니다.'); }
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('플러그인 파일의 형식이 맞지 않습니다.');
  if (Number(j.lychee) !== PLUGIN_FORMAT) throw new Error('이 리치가 지원하지 않는 플러그인 형식입니다(lychee: ' + j.lychee + ').');
  const id = String(j.id || '');
  if (!PLUGIN_ID_RE.test(id)) throw new Error('플러그인 id는 영문 소문자·숫자·-로 3~40자여야 합니다.');
  const kind = j.kind === 'code' ? 'code' : j.kind === 'data' || j.kind == null ? 'data' : '';
  if (!kind) throw new Error("플러그인 kind는 'data' 또는 'code'여야 합니다.");
  const name = plStr_(j.name, 40, '이름', true);
  if (kind === 'code') throw new Error("'" + name + "'은(는) 코드 플러그인이라 리치(GitHub판)에서만 사용할 수 있습니다. 리치 lite는 설정형(봇 명령·테마)만 설치할 수 있습니다.");
  const out = {
    lychee: PLUGIN_FORMAT, id: id, kind: kind, name: name,
    version: plStr_(j.version, 20, '버전') || '0', author: plStr_(j.author, 40, '만든 사람'), description: plStr_(j.description, 200, '설명'),
    homepage: /^https:\/\/[^\s"'<>]{1,300}$/.test(String(j.homepage || '')) ? String(j.homepage) : '',
    bot: { macros: [], lists: [] }, themes: [],
  };
  const names = {};
  const useName = function (n, what) {
    const nm = plStr_(n, PLUGIN_LIM.nameLen, what + ' 이름', true);
    if (badCommandName_(nm)) throw new Error("'" + nm + "'은(는) 주사위·선택 명령과 겹치거나 [ ] ( )가 있어 " + what + ' 이름으로 사용할 수 없습니다.');
    if (names[nm.toLowerCase()]) throw new Error('플러그인 안에 같은 이름의 명령이 두 개 있습니다: ' + nm);
    names[nm.toLowerCase()] = true;
    return nm;
  };
  const bot = j.bot && typeof j.bot === 'object' ? j.bot : {};
  const macros = Array.isArray(bot.macros) ? bot.macros : [];
  if (macros.length > PLUGIN_LIM.macros) throw new Error('봇 매크로는 ' + PLUGIN_LIM.macros + '개까지 가능합니다.');
  macros.forEach(function (m) {
    const nm = useName(m && m.name, '매크로');
    const roll = String((m && m.roll) || '').trim();
    if (!DICE_EXPR_RE.test(roll)) throw new Error("'" + nm + "' 매크로의 주사위 식이 맞지 않습니다: " + roll.slice(0, 30) + ' (예: 2d6, 1d100+5, d20)');
    out.bot.macros.push({ name: nm, roll: roll.replace(/\s+/g, '') });
  });
  const lists = Array.isArray(bot.lists) ? bot.lists : [];
  if (lists.length > PLUGIN_LIM.lists) throw new Error('봇 문구 목록은 ' + PLUGIN_LIM.lists + '개까지 가능합니다.');
  lists.forEach(function (l) {
    const nm = useName(l && l.name, '문구 목록');
    const items = (Array.isArray(l && l.items) ? l.items : []).map(function (s) { return String(s == null ? '' : s).replace(/[\r\n\t]+/g, ' ').trim(); }).filter(Boolean);
    if (!items.length) throw new Error("'" + nm + "' 목록에 문구가 없습니다.");
    if (items.length > PLUGIN_LIM.items) throw new Error("'" + nm + "' 목록의 문구는 " + PLUGIN_LIM.items + '줄까지 가능합니다.');
    if (items.some(function (s) { return s.length > PLUGIN_LIM.itemLen; })) throw new Error("'" + nm + "' 목록에 " + PLUGIN_LIM.itemLen + '자가 넘는 문구가 있습니다.');
    out.bot.lists.push({ name: nm, items: items });
  });
  const themes = Array.isArray(j.themes) ? j.themes : [];
  if (themes.length > PLUGIN_LIM.themes) throw new Error('테마는 ' + PLUGIN_LIM.themes + '개까지 가능합니다.');
  const tids = {};
  themes.forEach(function (t) {
    const tid = String((t && t.id) || '');
    if (!/^[a-z0-9][a-z0-9-]{0,29}$/.test(tid)) throw new Error('테마 id는 영문 소문자·숫자·-로 1~30자여야 합니다.');
    if (tids[tid]) throw new Error('같은 id의 테마가 두 개 있습니다: ' + tid);
    tids[tid] = true;
    const c = (t && t.colors) || {};
    const colors = {};
    PLUGIN_COLOR_KEYS.forEach(function (k) {
      if (!/^#[0-9a-f]{6}$/i.test(String(c[k] || ''))) throw new Error("'" + tid + "' 테마의 " + k + ' 색이 #rrggbb 형식이 아닙니다.');
      colors[k] = String(c[k]).toLowerCase();
    });
    out.themes.push({ id: tid, name: plStr_(t.name, 20, '테마 이름', true), colors: colors });
  });
  if (!out.bot.macros.length && !out.bot.lists.length && !out.themes.length) throw new Error('이 플러그인에는 사용할 수 있는 내용(봇 명령·테마)이 없습니다.');
  return out;
}
function installedPlugins_() {
  const ex = readExtras_();
  const out = [];
  Object.keys(ex).forEach(function (k) {
    if (k.indexOf('plug:') !== 0) return;
    try { const p = JSON.parse(ex[k]); if (p && p.m && p.m.id) out.push(p); } catch (e) { /* 망가진 값 */ }
  });
  return out.sort(function (a, b) { return (a.at || 0) - (b.at || 0); });
}
function botExtras_(list) {
  const macros = {};
  const lists = {};
  list.filter(function (p) { return p.on; }).forEach(function (p) {
    p.m.bot.macros.forEach(function (m) { const k = m.name.toLowerCase(); if (!macros[k] && !lists[k]) macros[k] = m; });
    p.m.bot.lists.forEach(function (l) { const k = l.name.toLowerCase(); if (!macros[k] && !lists[k]) lists[k] = l; });
  });
  return { macros: macros, lists: lists };
}
function publicPlugins_(list) {
  // 테마(꾸미기 프리셋)와 봇 명령 이름(자동봇 설명에 표시)만 화면으로 보냅니다
  return list.filter(function (p) { return p.on && (p.m.themes.length || p.m.bot.macros.length || p.m.bot.lists.length); }).map(function (p) {
    return { id: p.m.id, name: p.m.name, themes: p.m.themes, cmds: p.m.bot.macros.map(function (m) { return m.name; }).concat(p.m.bot.lists.map(function (l) { return l.name; })) };
  });
}
const PLUGIN_CATALOG_MAX = 10;
/** 카탈로그 목록: 화면에서 정한 목록(plugin_catalogs) → 예전의 한 개(plugin_catalog) → CONFIG.PLUGIN_CATALOG */
function pluginCatalogs_() {
  const ex = readExtras_();
  const def = /^https:\/\//.test(String(CONFIG.PLUGIN_CATALOG || '')) ? String(CONFIG.PLUGIN_CATALOG) : '';
  if (ex.plugin_catalogs != null) {
    let a = [];
    try { a = JSON.parse(ex.plugin_catalogs); } catch (e) { a = []; }
    return { list: (Array.isArray(a) ? a : []).map(String).filter(function (u) { return /^https:\/\/[^\s"'<>]{1,500}$/.test(u); }).slice(0, PLUGIN_CATALOG_MAX), custom: true, def: def };
  }
  if (ex.plugin_catalog != null) return { list: ex.plugin_catalog ? [String(ex.plugin_catalog)] : [], custom: true, def: def };
  return { list: def ? [def] : [], custom: false, def: def };
}
function pluginCatalogUrl_() { return pluginCatalogs_().list[0] || ''; }
/** GitHub 저장소·폴더·파일 주소도 카탈로그(index.json) 주소로 */
function normCatalog_(u) {
  u = String(u == null ? '' : u).trim();
  let m = /^https:\/\/github\.com\/([^/?#]+)\/([^/?#]+?)(?:\.git)?\/?$/.exec(u);
  if (m) return 'https://raw.githubusercontent.com/' + m[1] + '/' + m[2] + '/HEAD/index.json';
  m = /^https:\/\/github\.com\/([^/?#]+)\/([^/?#]+)\/(tree|blob)\/([^/?#]+)(\/[^?#]*)?$/.exec(u);
  if (m) {
    let p = String(m[5] || '').replace(/\/+$/, '');
    if (!/\.json$/.test(p)) p += '/index.json';
    return 'https://raw.githubusercontent.com/' + m[1] + '/' + m[2] + '/' + m[4] + (p.charAt(0) === '/' ? p : '/' + p);
  }
  if (/\/$/.test(u)) return u + 'index.json';
  return u;
}
function plFetch_(url, max, what) {
  if (!/^https:\/\/[^\s"'<>]{1,500}$/.test(String(url || ''))) throw new Error(what + ' 주소는 https://로 시작해야 합니다.');
  let r;
  try { r = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true }); } catch (e) {
    throw new Error(what + '을(를) 받지 못했습니다. 주소가 맞는지, 그 사이트가 열려 있는지 확인해 주세요.');
  }
  if (r.getResponseCode() !== 200) throw new Error(what + '을(를) 받지 못했습니다(응답 ' + r.getResponseCode() + '). 주소를 확인해 주세요.');
  const text = r.getContentText();
  if (text.length > max) throw new Error(what + '이(가) 너무 커요(' + Math.round(max / 1024) + 'KB까지).');
  return text;
}
function pluginListOut_(list) {
  return {
    catalog: pluginCatalogUrl_(), lite: true, code: [],
    catalogs: pluginCatalogs_().list, catalogCustom: pluginCatalogs_().custom, catalogDefault: pluginCatalogs_().def,
    data: list.map(function (p) {
      return {
        id: p.m.id, name: p.m.name, version: p.m.version, author: p.m.author, description: p.m.description, homepage: p.m.homepage,
        on: !!p.on, src: p.src || '', at: p.at || 0,
        macros: p.m.bot.macros.map(function (m) { return m.name; }), lists: p.m.bot.lists.map(function (l) { return l.name; }),
        themes: p.m.themes.map(function (t) { return t.name; }),
      };
    }),
  };
}
function apiPlugins(token) {
  auth_(token);
  return pluginListOut_(installedPlugins_());
}
function apiPluginInstall(token, form) {
  form = form || {};
  const me = auth_(token);
  takeRate_('plugin_' + me.id, 30, 600);
  const url = String(form.url || '').trim();
  const text = url ? plFetch_(url, PLUGIN_LIM.bytes, '플러그인 파일') : String(form.text || '');
  if (!text.trim()) throw new Error('플러그인 파일 주소를 입력하거나 파일을 선택해 주세요.');
  const m = validatePlugin_(text);
  return withLock_(function () {
    const list = installedPlugins_();
    if (list.some(function (p) { return p.m.id === m.id; })) throw new Error("'" + m.id + "' 플러그인은 이미 설치되어 있습니다. 새 버전으로 업데이트하려면 [다시 받기]를 눌러 주세요.");
    if (list.length >= PLUGIN_LIM.installed) throw new Error('플러그인은 ' + PLUGIN_LIM.installed + '개까지 설치할 수 있습니다.');
    const rec = { m: m, on: true, src: url, at: Date.now() };
    const ch = {};
    ch['plug:' + m.id] = JSON.stringify(rec);
    writeExtras_(ch);
    bumpRev_([]);
    list.push(rec);
    return Object.assign(pluginListOut_(list), { installed: m.id });
  });
}
function apiPluginRefresh(token, id, url) {
  const me = auth_(token);
  takeRate_('plugin_' + me.id, 30, 600);
  const cur = installedPlugins_().filter(function (p) { return p.m.id === id; })[0];
  if (!cur) throw new Error('설치되지 않은 플러그인입니다.');
  // url: 카탈로그의 새 판 주소(파일로 올린 플러그인도 카탈로그에 있으면 그 주소로 업데이트)
  url = String(url || '').trim();
  if (url && !/^https:\/\/[^\s"'<>]{1,500}$/.test(url)) throw new Error('플러그인 파일 주소는 https://로 시작해야 합니다.');
  const src = url || cur.src;
  if (!src) throw new Error('파일로 업로드한 플러그인은 다시 받을 주소가 없습니다. 새 파일을 업로드하려면 삭제한 뒤 다시 설치해 주세요.');
  const m = validatePlugin_(plFetch_(src, PLUGIN_LIM.bytes, '플러그인 파일'));
  if (m.id !== id) throw new Error('받은 파일의 id(' + m.id + ')가 설치된 플러그인(' + id + ')과 다릅니다.');
  return withLock_(function () {
    const list = installedPlugins_();
    const p = list.filter(function (x) { return x.m.id === id; })[0];
    if (!p) throw new Error('설치되지 않은 플러그인입니다.');
    p.m = m;
    p.src = src;
    const ch = {};
    ch['plug:' + id] = JSON.stringify(p);
    writeExtras_(ch);
    bumpRev_([]);
    return Object.assign(pluginListOut_(list), { refreshed: id, version: m.version });
  });
}
function apiPluginSet(token, id, on) {
  auth_(token);
  return withLock_(function () {
    const list = installedPlugins_();
    const p = list.filter(function (x) { return x.m.id === id; })[0];
    if (!p) throw new Error('설치되지 않은 플러그인입니다.');
    p.on = !!on;
    const ch = {};
    ch['plug:' + id] = JSON.stringify(p);
    writeExtras_(ch);
    bumpRev_([]);
    return pluginListOut_(list);
  });
}
function apiPluginRemove(token, id) {
  auth_(token);
  return withLock_(function () {
    const list = installedPlugins_();
    if (!list.some(function (x) { return x.m.id === id; })) throw new Error('설치되지 않은 플러그인입니다.');
    const ch = {};
    ch['plug:' + id] = null;
    writeExtras_(ch);
    bumpRev_([]);
    return pluginListOut_(list.filter(function (x) { return x.m.id !== id; }));
  });
}
function apiPluginCatalog(token) {
  const me = auth_(token);
  const cats = pluginCatalogs_();
  if (!cats.list.length) return { catalog: '', name: '', plugins: [], catalogs: [] };
  takeRate_('plugin_' + me.id, 30, 600);
  const catalogs = readCatalogs_(cats);
  return { catalog: catalogs[0].url, name: catalogs[0].name, plugins: [].concat.apply([], catalogs.map(function (x) { return x.plugins; })), catalogs: catalogs };
}
function readCatalogs_(cats) {
  return cats.list.map(function (url) {
    try {
      const r = readCatalog_(url);
      r.plugins.forEach(function (x) { x.from = url; x.byId = false; });
      return { url: url, name: r.name, plugins: r.plugins, byId: false };
    } catch (e) { return { url: url, name: '', plugins: [], error: String((e && e.message) || e) }; }
  });
}
/** 판 비교: '1.10.0' > '1.9.2'. 숫자가 아닌 판은 글자가 다르면 새 판으로 봅니다 */
function newerVersion_(latest, have) {
  const a = String(latest || '').trim(), b = String(have || '').trim();
  if (!a || a === b) return false;
  const num = function (v) { return /^v?\d+(\.\d+)*$/.test(v) ? v.replace(/^v/, '').split('.').map(Number) : null; };
  const x = num(a), y = num(b);
  if (!x || !y) return true;
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0; }
  return false;
}
/** 새 판 확인: 설치한 플러그인 중 카탈로그에 더 새 판이 있는 것 */
function apiPluginUpdates(token) {
  const me = auth_(token);
  const cats = pluginCatalogs_();
  if (!cats.list.length) return { catalog: '', updates: [] };
  takeRate_('plugup_' + me.id, 60, 600);
  const catalogs = readCatalogs_(cats);
  const all = [].concat.apply([], catalogs.map(function (x) { return x.plugins; }));
  const updates = installedPlugins_().map(function (p) {
    const same = all.filter(function (y) { return y.id === p.m.id && y.kind === 'data'; });
    const e = same.filter(function (y) { return p.src && y.url === p.src; })[0] || same[0];
    return e && newerVersion_(e.version, p.m.version) ? { id: p.m.id, kind: 'data', name: e.name, installed: p.m.version || '', latest: e.version, url: e.url } : null;
  }).filter(Boolean);
  return { catalog: cats.list[0], updates: updates, error: catalogs.filter(function (x) { return x.error; }).map(function (x) { return x.url + ': ' + x.error; }).join(' / ') };
}
function readCatalog_(catalog) {
  let j;
  try { j = JSON.parse(plFetch_(catalog, 512 * 1024, '카탈로그')); } catch (e) {
    throw new Error(/[가-힣]/.test(e.message) ? e.message : '카탈로그가 올바른 JSON이 아닙니다.');
  }
  if (!j || Number(j.lychee) !== PLUGIN_FORMAT || !Array.isArray(j.plugins)) throw new Error('카탈로그 형식이 맞지 않습니다(index.json의 lychee: 1, plugins 목록).');
  const base = catalog.replace(/[^/]*$/, '');
  const have = {};
  installedPlugins_().forEach(function (p) { have[p.m.id] = true; });
  const plugins = j.plugins.slice(0, 200).filter(function (x) {
    return x && PLUGIN_ID_RE.test(String(x.id || '')) && /^[A-Za-z0-9._/-]{1,200}$/.test(String(x.path || '')) && !/\.\./.test(String(x.path));
  }).map(function (x) {
    return {
      id: String(x.id), name: String(x.name || x.id).slice(0, 40), version: String(x.version || '').slice(0, 20),
      kind: x.kind === 'code' ? 'code' : 'data', description: String(x.description || '').slice(0, 200), author: String(x.author || '').slice(0, 40),
      url: base + String(x.path).replace(/^\/+|\/+$/g, '') + '/plugin.json', installed: !!have[String(x.id)],
      requires: (Array.isArray(x.requires) ? x.requires : []).map(String).filter(function (r) { return PLUGIN_ID_RE.test(r); }).slice(0, 5),
    };
  });
  const ver = {};
  installedPlugins_().forEach(function (p) { ver[p.m.id] = p.m.version; });
  plugins.forEach(function (x) {
    x.requires = x.requires.map(function (r) { const y = plugins.filter(function (z) { return z.id === r; })[0]; return { id: r, name: y ? y.name : r, installed: !!have[r] }; });
    if (x.installed) { x.have = String(ver[x.id] || ''); x.newer = newerVersion_(x.version, x.have); }
    x.folder = x.url.replace(/plugin\.json$/, '');
  });
  return { catalog: catalog, name: String(j.name || '').slice(0, 60), plugins: plugins };
}
function apiPluginSetCatalog(token, url) {
  url = String(url || '').trim();
  return apiPluginSetCatalogs(token, url ? [url] : null);
}
/** 카탈로그 목록 바꾸기(추가·삭제). urls가 null이면 CONFIG.PLUGIN_CATALOG로 되돌림 */
function apiPluginSetCatalogs(token, urls) {
  auth_(token);
  let list = null;
  if (urls != null) {
    if (!Array.isArray(urls)) throw new Error('카탈로그 목록을 읽지 못했습니다.');
    list = [];
    urls.slice(0, 50).forEach(function (raw) {
      const u = normCatalog_(raw);
      if (!u) return;
      if (!/^https:\/\/[^\s"'<>]{1,500}$/.test(u)) throw new Error('카탈로그 주소는 https://로 시작해야 합니다.');
      if (list.indexOf(u) < 0) list.push(u);
    });
    if (list.length > PLUGIN_CATALOG_MAX) throw new Error('카탈로그는 ' + PLUGIN_CATALOG_MAX + '개까지 추가할 수 있습니다.');
  }
  return withLock_(function () {
    writeExtras_({ plugin_catalogs: list ? JSON.stringify(list) : null, plugin_catalog: null });
    bumpRev_([]);
    return pluginListOut_(installedPlugins_());
  });
}

// ─────────────────────────────── 글 검색 ───────────────────────────────
// 글마다 본문·CW를 낱말로 나눠 낱말 안의 두 글자 조각을 사이트 키로 SipHash-2-4를 계산한 6글자 기호로 바꿔
// Search 시트(행 번호가 Posts·Archive와 같음)에 공백으로 이어 둡니다. 원문은 색인에 남지 않습니다(같은 조각은 같은 기호라 빈도는 드러남).
// 찾을 때는 검색어도 같은 기호로 바꿔 시트의 찾기(TextFinder)로 후보 행을 고른 뒤, 그 행만 풀어 낱말이 정말 있는지 확인합니다.
// 리치 GitHub판(stoken.js)과 같은 조각·기호입니다.
//
// 색인 넣기: 마스토돈 가져오기·글 고치기는 그 자리에서 넣고(원문이 있으므로), 나머지(새 글 등)는 검색할 때 따라잡습니다.
// 처음 색인을 만들 때 있던 글은 최근 것부터 검색할 때마다 조금씩(SEARCH_BUDGET_MS 동안) 넣습니다.
const SEARCH_ALGO = 1;
const SEARCH_PAGE = 20;
const SEARCH_B32 = 'abcdefghijklmnopqrstuvwxyz234567';
const SEARCH_TOKENS_MAX = 6000;     // 글 하나의 조각 수(시트 한 칸 5만 자 안)
const SEARCH_CHUNK = 200;           // 한 번에 풀어 색인하는 행
const SEARCH_BUDGET_MS = 8000;      // 검색 한 번에 색인에 쓰는 시간
const SEARCH_FIND_MAX = 6;          // 시트 찾기에 쓰는 기호 수(나머지는 풀어서 확인)

/** 글을 검색용 낱말로: 호환 문자 정리(NFKC)·소문자, 글자·숫자가 아닌 것으로 나눔 */
function searchWords_(text) {
  return String(text == null ? '' : text).normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) || [];
}
/** 키(16바이트) → SipHash가 쓰는 32비트 낱개 넷(작은 쪽부터) */
function sipKey_(bytes) {
  const w = [];
  for (let i = 0; i < 4; i++) w.push(((bytes[i * 4] & 255) | (bytes[i * 4 + 1] & 255) << 8 | (bytes[i * 4 + 2] & 255) << 16 | (bytes[i * 4 + 3] & 255) << 24) >>> 0);
  return w;
}
/** SipHash-2-4(64비트 값을 32비트 둘로). 돌려주는 값: [위 32비트, 아래 32비트] */
function sip24_(k, m) {
  let v0h = (k[1] ^ 0x736f6d65) >>> 0, v0l = (k[0] ^ 0x70736575) >>> 0;
  let v1h = (k[3] ^ 0x646f7261) >>> 0, v1l = (k[2] ^ 0x6e646f6d) >>> 0;
  let v2h = (k[1] ^ 0x6c796765) >>> 0, v2l = (k[0] ^ 0x6e657261) >>> 0;
  let v3h = (k[3] ^ 0x74656462) >>> 0, v3l = (k[2] ^ 0x79746573) >>> 0;
  let t, h, l;
  const round = function () {
    t = (v0l + v1l) >>> 0; v0h = (v0h + v1h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    h = v1h; l = v1l; v1h = ((h << 13) | (l >>> 19)) >>> 0; v1l = ((l << 13) | (h >>> 19)) >>> 0;
    v1h = (v1h ^ v0h) >>> 0; v1l = (v1l ^ v0l) >>> 0;
    t = v0h; v0h = v0l; v0l = t;
    t = (v2l + v3l) >>> 0; v2h = (v2h + v3h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    h = v3h; l = v3l; v3h = ((h << 16) | (l >>> 16)) >>> 0; v3l = ((l << 16) | (h >>> 16)) >>> 0;
    v3h = (v3h ^ v2h) >>> 0; v3l = (v3l ^ v2l) >>> 0;
    t = (v0l + v3l) >>> 0; v0h = (v0h + v3h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    h = v3h; l = v3l; v3h = ((h << 21) | (l >>> 11)) >>> 0; v3l = ((l << 21) | (h >>> 11)) >>> 0;
    v3h = (v3h ^ v0h) >>> 0; v3l = (v3l ^ v0l) >>> 0;
    t = (v2l + v1l) >>> 0; v2h = (v2h + v1h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    h = v1h; l = v1l; v1h = ((h << 17) | (l >>> 15)) >>> 0; v1l = ((l << 17) | (h >>> 15)) >>> 0;
    v1h = (v1h ^ v2h) >>> 0; v1l = (v1l ^ v2l) >>> 0;
    t = v2h; v2h = v2l; v2l = t;
  };
  const n = m.length, end = n - (n % 8);
  const block = function (mh, ml) {
    v3h = (v3h ^ mh) >>> 0; v3l = (v3l ^ ml) >>> 0;
    round(); round();
    v0h = (v0h ^ mh) >>> 0; v0l = (v0l ^ ml) >>> 0;
  };
  for (let i = 0; i < end; i += 8) {
    block((m[i + 4] | m[i + 5] << 8 | m[i + 6] << 16 | m[i + 7] << 24) >>> 0, (m[i] | m[i + 1] << 8 | m[i + 2] << 16 | m[i + 3] << 24) >>> 0);
  }
  let lh = (n & 0xff) << 24, ll = 0;
  for (let i = end, j = 0; i < n; i++, j++) {
    if (j < 4) ll |= m[i] << (8 * j); else lh |= m[i] << (8 * (j - 4));
  }
  block(lh >>> 0, ll >>> 0);
  v2l = (v2l ^ 0xff) >>> 0;
  round(); round(); round(); round();
  return [(v0h ^ v1h ^ v2h ^ v3h) >>> 0, (v0l ^ v1l ^ v2l ^ v3l) >>> 0];
}
/** 조각 하나 → 6글자 기호(아래 30비트) */
function sipToken_(k, piece) {
  const lo = sip24_(k, utf8Encode_('b' + piece))[1];
  let s = '';
  for (let i = 0; i < 6; i++) s += SEARCH_B32[(lo >>> (i * 5)) & 31];
  return s;
}
/** 낱말 안의 두 글자 조각들. 한 글자 낱말은 조각이 없습니다 */
function wordPieces_(w, out) {
  const cps = Array.from(w);
  for (let i = 0; i + 1 < cps.length; i++) out.add(cps[i] + cps[i + 1]);
  return out;
}
/** 글(본문·CW 등)의 색인 기호들을 공백으로 이은 문자열 */
function textTokens_(k, texts) {
  const pieces = new Set();
  for (let t = 0; t < texts.length; t++) {
    const ws = searchWords_(texts[t]);
    for (let i = 0; i < ws.length && pieces.size < SEARCH_TOKENS_MAX; i++) wordPieces_(ws[i], pieces);
  }
  const toks = new Set();
  pieces.forEach(function (p) { toks.add(sipToken_(k, p)); });
  return Array.from(toks).join(' ');
}
/** 검색어 → { words: 맞춰 볼 낱말, tokens: 시트에서 찾을 기호(낱말마다 앞·뒤 조각) } */
function queryTerms_(k, q) {
  const words = [];
  searchWords_(String(q || '').slice(0, 400)).forEach(function (w) {
    const cut = Array.from(w).slice(0, 40).join('');
    if (words.length < 8 && words.indexOf(cut) < 0) words.push(cut);
  });
  const picks = [];
  words.forEach(function (w) {
    const cps = Array.from(w);
    if (cps.length < 2) return;
    [cps[0] + cps[1], cps[cps.length - 2] + cps[cps.length - 1]].forEach(function (p) { if (picks.indexOf(p) < 0) picks.push(p); });
  });
  return { words: words, tokens: picks.slice(0, SEARCH_FIND_MAX).map(function (p) { return sipToken_(k, p); }) };
}
/** 풀어 본 글이 낱말을 모두 담고 있는지 */
function textHasAll_(words, texts) {
  const s = texts.map(function (t) { return t == null ? '' : String(t); }).join('\n').normalize('NFKC').toLowerCase();
  return words.every(function (w) { return s.indexOf(w) >= 0; });
}

function searchSheet_() { return ensureSheet_(SH.SEARCH); }
function searchFp_() { return sipToken_(keys_(true).sidx, '\u0000fp'); }
/**
 * 색인 상태(스크립트 속성 SIDX): 시트마다 색인한 행 구간 [lo, hi]. 없거나 키·방식이 바뀌었으면 비우고 새로 시작합니다.
 * 처음에는 지금 있는 행이 모두 '예전 글'(lo 아래), 앞으로 늘어나는 행은 '새 글'(hi 위)입니다. 잠금 안에서 부릅니다
 */
function sidxState_() {
  const props = props_();
  let st = null;
  try { st = JSON.parse(props.getProperty('SIDX') || 'null'); } catch (e) { st = null; }
  const fp = searchFp_();
  const ix = ss_().getSheetByName(SH.SEARCH);
  if (st && st.v === SEARCH_ALGO && st.fp === fp && ix) return st;
  const sheet = searchSheet_();
  if (sheet.getLastRow() > 1) sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).clearContent();
  const lastOf = function (name) { const sh = ss_().getSheetByName(name); return sh ? Math.max(1, sh.getLastRow()) : 1; };
  const lp = lastOf(SH.POSTS), la = lastOf(SH.ARCHIVE);
  st = { v: SEARCH_ALGO, fp: fp, at: Date.now(), P: [lp + 1, lp], A: [la + 1, la] };
  props.setProperty('SIDX', JSON.stringify(st));
  return st;
}
function sidxSave_(st) { props_().setProperty('SIDX', JSON.stringify(st)); }

/** 행 구간의 색인: 이미 들어 있는 칸은 그대로, 빈 칸만 풀어서 넣습니다 */
function sidxRows_(name, col, from, to) {
  const sh = ss_().getSheetByName(name);
  const archive = name === SH.ARCHIVE;
  const I = archive ? AI : PI;
  const ix = searchSheet_();
  ensureRows_(ix, to);
  const n = to - from + 1;
  const cur = ix.getRange(from, col, n, 1).getValues();
  if (cur.every(function (c) { return c[0] !== ''; })) return;
  const raw = sh.getRange(from, 1, n, COLS[name].length).getValues();
  const K = keys_(true).sidx;
  const out = cur.map(function (c, i) {
    if (c[0] !== '') return [txt_(c[0])];
    const r = raw[i];
    if (isTrue_(r[I.deleted])) return [''];
    const id = Number(r[I.id]);
    return [txt_(textTokens_(K, [dec_(r[I.content], 'post:' + id), dec_(r[I.cw], 'post:' + id + ':cw')]))];
  });
  ix.getRange(from, col, n, 1).setValues(out);
}

/** 색인 따라잡기: 새 행 먼저, 남은 시간에 예전 행(최근 것부터). 잠금 안에서 부릅니다 */
function sidxCatchUp_(deadline) {
  const st = sidxState_();
  [['P', SH.POSTS, 1], ['A', SH.ARCHIVE, 2]].forEach(function (x) {
    const sh = ss_().getSheetByName(x[1]);
    if (!sh) return;
    const last = sh.getLastRow();
    const g = st[x[0]];
    while (g[1] < last && Date.now() < deadline) {
      const from = g[1] + 1, to = Math.min(last, from + SEARCH_CHUNK - 1);
      sidxRows_(x[1], x[2], from, to);
      g[1] = to;
      sidxSave_(st);
    }
    while (g[0] > 2 && Date.now() < deadline) {
      const to = g[0] - 1, from = Math.max(2, to - SEARCH_CHUNK + 1);
      sidxRows_(x[1], x[2], from, to);
      g[0] = from;
      sidxSave_(st);
    }
  });
  return st;
}

/** 원문이 있는 자리(가져오기·고치기)에서 바로 색인. rows: [[행 번호, 본문, CW], …]. 잠금 안에서 부릅니다 */
function sidxPut_(archive, rows) {
  if (!rows.length) return;
  sidxState_(); // 색인을 아직 만들지 않았으면 지금(지금 있는 행은 예전 글 차례로)
  const ix = searchSheet_();
  const K = keys_(true).sidx;
  const col = archive ? 2 : 1;
  const sorted = rows.slice().sort(function (a, b) { return a[0] - b[0]; });
  ensureRows_(ix, sorted[sorted.length - 1][0]);
  // 이어진 행은 한 번에
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1][0] === sorted[j][0] + 1) j++;
    const block = sorted.slice(i, j + 1).map(function (r) { return [txt_(textTokens_(K, [r[1], r[2]]))]; });
    ix.getRange(sorted[i][0], col, block.length, 1).setValues(block);
    i = j + 1;
  }
}

/** 시트 찾기로 후보 행: 기호가 모두 있는 행 */
function sidxFind_(col, tokens) {
  const ix = ss_().getSheetByName(SH.SEARCH);
  if (!ix || ix.getLastRow() < 2) return [];
  const range = ix.getRange(2, col, ix.getLastRow() - 1, 1);
  let rows = null;
  for (let i = 0; i < tokens.length; i++) {
    const hit = {};
    range.createTextFinder(tokens[i]).matchEntireCell(false).findAll().forEach(function (r) { hit[r.getRow()] = true; });
    rows = rows === null ? Object.keys(hit).map(Number) : rows.filter(function (r) { return hit[r]; });
    if (!rows.length) break;
  }
  return rows || [];
}

function cleanSearchOpts_(o) {
  o = o && typeof o === 'object' ? o : {};
  const out = {};
  if (o.au !== undefined && o.au !== null && o.au !== '' && o.au !== 'all') out.au = Math.max(0, Number(o.au) || 0);
  const who = /^(u|n):(-?\d{1,9})$/.exec(String(o.who || ''));
  if (who) out.who = { kind: who[1], id: Number(who[2]) };
  if (Number(o.from) > 0) out.from = Number(o.from);
  if (Number(o.to) > 0) out.to = Number(o.to);
  return out;
}

/**
 * 글 검색. query: 검색어(두 글자 이상 낱말이 하나는 있어야 함), opts: { au, who: 'u:멤버' | 'n:NPC', from, to(밀리초) },
 * cursor: 이어 찾을 자리('쓴 시각:번호', 처음은 0). 돌려주는 값: { posts, cursor, hasMore, words, index: { pending, before } }
 */
function apiSearch(token, query, opts, cursor) {
  const me = auth_(token);
  const o = cleanSearchOpts_(opts);
  const terms = queryTerms_(keys_(true).sidx, query);
  if (!terms.tokens.length) throw new Error(terms.words.length ? '두 글자 이상인 낱말을 하나 이상 넣어 주세요.' : '찾을 낱말을 입력해 주세요.');
  // 색인 따라잡기(가져오기처럼 다른 작업이 잠금을 잡고 있으면 이번에는 건너뜀)
  let st = null;
  const lock = LockService.getScriptLock();
  if (lock.tryLock(3000)) {
    try { PROPS_SNAP_ = null; st = sidxCatchUp_(Date.now() + SEARCH_BUDGET_MS); } finally { SpreadsheetApp.flush(); lock.releaseLock(); }
  } else {
    try { st = JSON.parse(props_().getProperty('SIDX') || 'null'); } catch (e) { st = null; }
  }
  // 후보: 시트마다 기호가 모두 있는 행 → 거르기 → 쓴 시각 순
  const items = [];
  [[SH.POSTS, 1, PI, false], [SH.ARCHIVE, 2, AI, true]].forEach(function (x) {
    const sh = ss_().getSheetByName(x[0]);
    if (!sh || sh.getLastRow() < 2) return;
    if (x[3] && o.who && o.who.kind === 'n') return; // 가져온 글에는 NPC가 없음
    const rows = sidxFind_(x[1], terms.tokens).filter(function (r) { return r <= sh.getLastRow(); });
    const raw = rawRows_(x[0], rows);
    const I = x[2];
    rows.forEach(function (r) {
      const v = raw[r];
      if (!v || isTrue_(v[I.deleted])) return;
      const t = Number(v[I.createdAt]) || 0;
      if (o.au !== undefined && (Number(v[I.au]) || 0) !== o.au) return;
      if (o.who && o.who.kind === 'u' && (Number(v[I.userId]) !== o.who.id || (!x[3] && (Number(v[PI.npc]) || 0)))) return; // NPC 글은 쓴 멤버를 드러내지 않음
      if (o.who && o.who.kind === 'n' && (Number(v[PI.npc]) || 0) !== o.who.id) return;
      if (o.from && t < o.from) return;
      if (o.to && t > o.to) return;
      items.push({ t: t, id: Number(v[I.id]), raw: v, archive: x[3] });
    });
  });
  items.sort(function (a, b) { return b.t - a.t || b.id - a.id; });
  const cur = /^(\d+):(\d+)$/.exec(String(cursor || ''));
  const after = cur ? { t: Number(cur[1]), id: Number(cur[2]) } : null;
  const list = after ? items.filter(function (x) { return x.t < after.t || (x.t === after.t && x.id < after.id); }) : items;
  const found = [];
  let i = 0;
  for (; i < list.length && found.length < SEARCH_PAGE; i++) {
    const x = list[i];
    const p = x.archive ? rowToArchivePost_(x.raw) : rowToPost_(x.raw);
    if (hiddenFor_(p, me.id) || !textHasAll_(terms.words, [p.content, p.cw])) continue;
    found.push(p);
  }
  const hasMore = i < list.length;
  const last = list[i - 1];
  // 아직 색인하지 않은 글: 새 행이 남았는지, 예전 행이 남았으면 그 행의 쓴 시각
  let pending = false, before = 0;
  if (st) {
    [['P', SH.POSTS, PI], ['A', SH.ARCHIVE, AI]].forEach(function (x) {
      const sh = ss_().getSheetByName(x[1]);
      if (!sh) return;
      if (st[x[0]][1] < sh.getLastRow()) pending = true;
      if (st[x[0]][0] > 2) before = Math.max(before, Number(sh.getRange(st[x[0]][0], x[2].createdAt + 1).getValue()) || Date.now());
    });
  }
  return { posts: view_(found, me.id), words: terms.words, cursor: hasMore && last ? last.t + ':' + last.id : 0, hasMore: hasMore, index: { pending: pending, before: before } };
}
