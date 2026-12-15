// 공통: 상수, 입력 검사, 설정값
export const ARCHIVE_BASE = 1000000; // 가져온 글 번호는 1000001부터
export const IMPORT_MAX_LENGTH = 10000;
export const CW_MAX = 100;
export const CW_IMPORT_MAX = 500;
export const HANDLE_RE = /^[A-Za-z0-9_]{2,20}$/;
export const MENTION_RE = /(^|[^A-Za-z0-9_])@([A-Za-z0-9_]{2,20})/g;
export const BOT_HANDLE_DEFAULT = 'bot'; // 자동봇의 처음 아이디(설정에서 바꿀 수 있음)
export const DEFAULT_COLORS = ['#c8456b', '#2f78b7', '#2b9468', '#b9800f', '#8456c2', '#1a8790', '#b4479a', '#5d6b7c'];

export function authErr() { return new Error('AUTH|로그인이 필요합니다.'); }

/** 가입 코드가 비었거나 예시값·너무 짧은 값이면 가입을 막습니다(설치 직후 남이 먼저 가입하지 못하게). 문제 없으면 '' */
const WEAK_INVITES = ['change-me', 'changeme', 'change_me', 'invite', 'password', '12345678', 'qwerty12', 'lychee12'];
export function inviteIssue(code) {
  code = String(code == null ? '' : code).trim();
  const where = 'Cloudflare 대시보드의 Worker 설정(Settings → Variables and Secrets)에서 INVITE_CODE를 8자 이상, 두 사람만 아는 값으로 입력해 주세요.';
  if (!code) return '서버에 가입 코드(INVITE_CODE)가 없어 가입을 막아 두었습니다. ' + where;
  if (code.length < 8 || WEAK_INVITES.includes(code.toLowerCase())) return '가입 코드(INVITE_CODE)가 예시값(change-me)이거나 너무 짧아 가입을 막아 두었습니다. ' + where;
  return '';
}

/** wrangler.toml [vars]의 값(문자열)을 숫자로 */
export function conf(env) {
  const n = (v, d) => { const x = Number(v); return Number.isFinite(x) && v !== '' && v != null ? x : d; };
  return {
    title: String(env.SITE_TITLE || '리치'),
    maxAccounts: n(env.MAX_ACCOUNTS, 2),
    maxPost: Math.max(100, Math.min(10000, n(env.MAX_POST_LENGTH, 5000))),
    pageSize: Math.max(10, Math.min(100, n(env.PAGE_SIZE, 40))),
    sessionDays: Math.max(1, n(env.SESSION_DAYS, 30)),
    maxAus: Math.max(1, n(env.MAX_AUS, 30)),
    pwIterations: Math.max(100000, Math.min(5000000, n(env.PW_ITERATIONS, 600000))),
    invite: String(env.INVITE_CODE || '').trim(),
    pluginCatalog: /^https:\/\//.test(String(env.PLUGIN_CATALOG || '').trim()) ? String(env.PLUGIN_CATALOG).trim() : '', // 플러그인 카탈로그(index.json) 주소
    siteUrl: normSite(env.SITE_URL),
    backupKeep: Math.max(1, Math.min(365, n(env.AUTO_BACKUP_KEEP, 14))), // 드라이브에 남길 자동 백업 수
  };
}

/** 사이트 주소 형식 맞추기: https://도메인/ (경로 없이). 아니면 ''. 시험용으로 http://localhost 도 받습니다 */
export function normSite(v) {
  v = String(v == null ? '' : v).trim();
  if (v.length > 200) return '';
  if (!/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?\/?$/i.test(v) && !/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/?$/i.test(v)) return '';
  return v.replace(/\/?$/, '/').toLowerCase();
}

/**
 * 사이트 주소 확인: 그 주소의 첫 화면이 이 사이트인지(설정 파일과 앱 정보 파일을 부르는지).
 * GitHub판 화면은 app.webmanifest, 따로 올린 화면(Pages 등)은 manifest.webmanifest를 부릅니다
 */
export function looksLikeSite(status, body) {
  body = String(body || '');
  return Number(status) === 200 && /<script src="config\.js/.test(body) && /(?:app|manifest)\.webmanifest/.test(body);
}

export function cleanLine(v, max, label) {
  v = String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim();
  if (v.length > max) throw new Error(label + '은(는) ' + max + '자까지 작성할 수 있습니다.');
  return v;
}

// 프로필 항목: 자기소개 아래 라벨·내용 칸(마스토돈의 프로필 메타데이터)
export const FIELDS_MAX = 3, FIELD_NAME_MAX = 20, FIELD_VALUE_MAX = 100;
/** 화면에서 받은 프로필 항목을 다듬습니다. 둘 다 빈 줄은 버리고, 한쪽만 있으면 오류 */
export function cleanFields(list) {
  if (list == null || list === '') return [];
  if (!Array.isArray(list) || list.length > 10) throw new Error('프로필 항목 형식이 올바르지 않습니다.');
  const out = [];
  list.forEach(f => {
    f = f && typeof f === 'object' ? f : {};
    const name = cleanLine(f.name, FIELD_NAME_MAX, '프로필 항목의 라벨');
    const value = cleanLine(f.value, FIELD_VALUE_MAX, '프로필 항목의 내용');
    if (!name && !value) return;
    if (!name || !value) throw new Error('프로필 항목은 라벨과 내용을 모두 입력해 주세요.');
    out.push({ name, value });
  });
  if (out.length > FIELDS_MAX) throw new Error('프로필 항목은 ' + FIELDS_MAX + '개까지 추가할 수 있습니다.');
  return out;
}
/** 저장된 값(JSON)을 화면에 보낼 모양으로. 깨진 값은 빈 목록 */
export function parseFields(json) {
  try {
    const v = JSON.parse(json || '[]');
    if (!Array.isArray(v)) return [];
    return v.filter(f => f && typeof f.name === 'string' && typeof f.value === 'string' && f.name && f.value)
      .slice(0, FIELDS_MAX)
      .map(f => ({ name: f.name.slice(0, FIELD_NAME_MAX), value: f.value.slice(0, FIELD_VALUE_MAX) }));
  } catch (e) { return []; }
}

export function cleanText(v, max, label) {
  v = String(v == null ? '' : v)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/^\n+/, '')
    .replace(/\s+$/, '');
  if (v.length > max) throw new Error(label + '은(는) ' + max + '자까지 작성할 수 있습니다. (현재 ' + v.length + '자)');
  return v;
}

export function cleanUrl(v) {
  v = String(v == null ? '' : v).trim();
  if (!v) return '';
  const drive = v.match(/^https:\/\/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=)([\w-]{10,})/);
  if (drive) v = 'https://lh3.googleusercontent.com/d/' + drive[1];
  if (!/^https:\/\/[^\s"'<>]+$/i.test(v) || v.length > 600) throw new Error('이미지 주소는 https://로 시작해야 합니다.');
  return v;
}

export function cleanColor(v) {
  v = String(v == null ? '' : v).trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(v) ? v : '';
}

export function mentionStr(ids) { return ids.length ? ',' + ids.join(',') + ',' : ''; }
export function parseMentions(s) { return String(s || '').split(',').filter(Boolean).map(Number); }

/** 글에서 @아이디를 찾아 계정 번호로. 답글이면 원글 쓴 사람도. 나 자신은 빼기 */
export function mentionIds(content, users, selfId, parent) {
  const set = {};
  let m;
  MENTION_RE.lastIndex = 0;
  while ((m = MENTION_RE.exec(content))) {
    const h = m[2].toLowerCase();
    const u = users.find(x => x.handle.toLowerCase() === h);
    if (u) set[u.id] = true;
  }
  if (parent && parent.userId > 0) set[parent.userId] = true; // 0·음수(봇)는 사람이 아님
  delete set[selfId];
  return Object.keys(set).map(Number).sort((a, b) => a - b);
}

export const INTERNAL_ERROR = '서버에서 문제가 발생했습니다. 잠시 후 다시 시도하고, 계속되면 사이트 관리자에게 알려 주세요.';

/** 화면에 보낼 오류 문구: 사람이 읽는 안내(한글)만 그대로, 내부 오류는 기록(wrangler tail / 대시보드 로그)만 하고 일반 문구로 */
export function publicError(name, e) {
  const msg = String((e && e.message) || e || '');
  if (/[가-힣]/.test(msg)) return msg;
  console.error(name, e && e.stack ? e.stack : e);
  return INTERNAL_ERROR;
}
