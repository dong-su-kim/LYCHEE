(function () {
'use strict';

const CFG = Object.assign({
  title: '리치', maxPost: 5000, pageSize: 40, pollMs: 2000, pollHiddenMs: 0,
  needInvite: true, maxAccounts: 2, colors: ['#c8456b', '#2f78b7'], maxAus: 30, importMax: 10000,
}, window.APP_CONFIG || {});

// 화면이 열린 곳: 구글 주소(Apps Script가 화면까지 보여 줌) 또는 따로 올린 사이트(Cloudflare Pages 등, config.js)
const SITE = window.RP_SITE || null;
const GAS = !!(window.google && google.script && google.script.run);
const STATIC = !GAS && !!(SITE && SITE.api);
// 서버 종류: Cloudflare Worker(backend: 'cf') 또는 Apps Script(…/exec)
const CF = STATIC && (SITE.backend === 'cf' || (SITE.backend !== 'gas' && !/\/exec\/?$/.test(String(SITE.api)) && !/^https:\/\/script\.google\.com\//.test(String(SITE.api))));
// api: '/' 이면 화면과 서버가 같은 주소(Cloudflare Worker 하나로 설치한 경우)
const API_BASE = CF ? (SITE.api === '/' ? location.origin : String(SITE.api).replace(/\/+$/, '')) : '';
const API_OK = STATIC && !/여기에/.test(String(SITE.api)) && (CF ? /^(?:https:\/\/[^\s/?#]+|http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?)(?:\/[^\s?#]*)?$/.test(API_BASE)
  : (/^https:\/\/script\.google\.com\/(?:a\/[^/]+\/)?macros\/s\/[\w-]{20,}\/exec\/?$/.test(SITE.api) ||
  /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\//.test(SITE.api)));
const API_HINT = CF ? 'config.js의 서버 주소(api)와 Worker 배포를 확인하세요' : 'config.js의 Apps Script 주소와 배포 설정을 확인하세요';

const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));

// ───────────── 저장소(브라우저) ─────────────
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, String(v)); } catch (e) { /* 저장소 막힘 */ } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* noop */ } },
};
const K = {
  token: 'rp.token',
  pub: 'rp.pub',
  homeAu: 'rp.homeAu',
  lastAu: 'rp.lastAu',
  push: 'rp.push',
  cwOpenAll: 'rp.cwOpenAll',
  snap: 'rp.snap',
  fastStart: 'rp.fastStart',
  mine: 'rp.myTheme',
  notifRead: uid => 'rp.notifRead.' + uid,
  notifHide: uid => 'rp.notifHide.' + uid,
  draft: key => 'rp.draft.' + key,
};

// ───────────── 서버 호출 ─────────────
async function call(fn, ...args) {
  if (CF && CF_DO[fn]) return CF_DO[fn](...args);
  if (CF && PW_PREP[fn]) args = await PW_PREP[fn](...args);
  return rpc(fn, ...args);
}
function rpc(fn, ...args) {
  if (GAS) {
    return new Promise((resolve, reject) => {
      google.script.run.withSuccessHandler(resolve).withFailureHandler(reject)[fn](...args);
    });
  }
  if (!STATIC) return Promise.reject(new Error('config.js에 서버 주소(api)를 입력해 주세요.'));
  // text/plain으로 보내야 브라우저가 사전 확인(OPTIONS) 없이 바로 보냅니다(Apps Script는 OPTIONS에 답하지 않음)
  return fetch(CF ? API_BASE + '/api' : SITE.api, {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ fn, args }), redirect: 'follow', credentials: 'omit', cache: 'no-store',
  }).catch(() => { throw new Error('NetworkError: Failed to fetch'); })
    .then(r => {
      if (!r.ok) throw new Error('NetworkError: HTTP ' + r.status);
      return r.json().catch(() => { throw new Error(CF ? '서버 응답을 읽지 못했습니다. ' + API_HINT + '.' : '서버 응답을 읽지 못했습니다. Apps Script를 웹 앱(모든 사용자)으로 배포했는지 확인하세요.'); });
    })
    .then(r => {
      if (r && r.ok) return r.value;
      throw new Error((r && r.error) || '알 수 없는 오류가 발생했습니다.');
    });
}
function rawMsg(e) { return (e && e.message) || String(e || ''); }
function isAuthErr(e) { return rawMsg(e).indexOf('AUTH|') >= 0; }
function errMsg(e) {
  const m = rawMsg(e);
  if (/NetworkError|HTTP 0|Connection failure|Failed to fetch/i.test(m)) return '서버에 연결하지 못했습니다. 잠시 후 다시 시도하세요.';
  return m.replace(/^(?:(?:Exception|Error|ScriptError|TypeError)\s*:\s*)+/i, '').replace(/^AUTH\|/, '') || '알 수 없는 오류가 발생했습니다.';
}

// ───────────── 비밀번호(Cloudflare 서버) ─────────────
// 비밀번호는 서버로 보내지 않고, 이 브라우저가 PBKDF2-SHA256(비밀번호, 솔트, 60만 번)을 계산해 결과만 보냅니다.
// 솔트·반복 횟수는 apiLoginSalt로 받습니다(없는 아이디도 늘 같은 가짜 값이라 아이디가 있는지 알 수 없음).
const b64u8 = u => { let s = ''; u.forEach(b => { s += String.fromCharCode(b); }); return btoa(s); };
const u8b64 = s => Uint8Array.from(atob(s), ch => ch.charCodeAt(0));
async function pwProof(pw, saltB64, it) {
  if (!(window.crypto && crypto.subtle)) throw new Error('올바른 인증서가 확인되지 않습니다. https 주소인지 확인하세요.');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: u8b64(saltB64), iterations: it }, key, 256);
  return b64u8(new Uint8Array(bits));
}
async function pwNew(pw, it) {
  if (pw.length < 6 || pw.length > 100) throw new Error('비밀번호는 6자 이상 100자 이하만 가능합니다.');
  const salt = b64u8(crypto.getRandomValues(new Uint8Array(16)));
  return { salt, it, proof: await pwProof(pw, salt, it) };
}
/** 지금 비밀번호의 증명값(+ 서버의 반복 횟수 설정이 올라갔으면 새 횟수로 계산한 값) */
async function pwCurrent(handle, pw) {
  const s = await rpc('apiLoginSalt', { handle });
  const out = { proof: await pwProof(pw, s.salt, s.it) };
  if (s.upgrade) out.next = await pwNew(pw, s.nextIt || CFG.pwIt || s.it);
  return out;
}
const PW_PREP = {
  async apiLogin(form) {
    const handle = String(form.handle || '').trim().replace(/^@/, '');
    if (!handle || !form.password) throw new Error('아이디와 비밀번호를 입력해 주세요.');
    const cur = await pwCurrent(handle, String(form.password));
    return [Object.assign({ handle }, cur)];
  },
  async apiSignup(form) {
    return [Object.assign({ handle: String(form.handle || '').trim(), invite: form.invite || '' }, await pwNew(String(form.password || ''), CFG.pwIt || 600000))];
  },
  async apiChangePassword(token, oldPw, newPw) {
    const next = await pwNew(String(newPw || ''), CFG.pwIt || 600000);
    const cur = await pwCurrent(S.me.handle, String(oldPw || ''));
    return [token, cur.proof, next];
  },
  async apiShowKey(token, pw) {
    return [token, (await pwCurrent(S.me.handle, String(pw || ''))).proof];
  },
};

// ───────────── Cloudflare 서버에서 방식이 다른 호출 ─────────────
// 사진·백업 파일은 서버를 거치지 않고 구글 도우미로 바로(서버는 서명한 허가증만 줌), 내보내기는 나눠 받기
async function helperPost(t, extra) {
  const r = await fetch(t.url, {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow', credentials: 'omit', cache: 'no-store',
    body: JSON.stringify(Object.assign({ kind: t.kind, ts: t.ts, data: t.data, sig: t.sig }, extra)),
  }).catch(() => { throw new Error('구글 도우미에 연결하지 못했습니다. 잠시 후 다시 시도하세요.'); });
  const j = await r.json().catch(() => null);
  if (!j) throw new Error('구글 도우미의 응답을 읽지 못했습니다. 도우미를 웹 앱(모든 사용자)으로 배포했는지 확인하세요.');
  if (!j.ok) throw new Error(j.error || '구글 도우미에서 오류가 발생했습니다.');
  return j.value;
}
const CF_DO = {
  async apiUploadImage(token, dataUrl, kind) {
    const t = await rpc('apiHelperTicket', token, 'image', { kind });
    return helperPost(t, { image: dataUrl });
  },
  async apiSaveBackupFile(token, name, content, mime) {
    const t = await rpc('apiHelperTicket', token, 'file', {});
    return helperPost(t, { name, content, mime });
  },
  async apiExport(token) {
    let out = null, cursor = null;
    for (let i = 0; i < 1000; i++) {
      const pg = await rpc('apiExportPage', token, cursor);
      if (!out) out = { site: pg.site, exportedAt: pg.exportedAt, users: pg.users, aus: pg.aus, posts: [] };
      out.posts = out.posts.concat(pg.posts);
      cursor = pg.next;
      if (!cursor) break;
    }
    return out;
  },
};

// ───────────── 상태 ─────────────
const S = {
  token: store.get(K.token),
  me: null,
  users: new Map(),
  usersSig: '',
  posts: new Map(),
  kids: new Map(),
  home: { ids: [], hasMore: false, loading: false, loaded: true },
  lists: {},
  aus: new Map(),
  ausSig: '',
  homeAu: 'all',
  auNew: new Set(),
  cwOpen: new Set(),
  cwOpenAll: false,
  thread: null,
  prof: null,
  notif: null,
  lastId: 0,
  rev: -1,
  skew: 0,
  view: null,
  stack: [],
  scroll: {},
  notifRead: 0,
  unread: 0,
  newCount: 0,
  pollTimer: null,
  polling: false,
  pollFails: 0,
  onModalClose: null,
};

// ───────────── 작은 도우미 ─────────────
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ESC[c]);
/** ‘이름’ 뒤 조사 로/으로: 받침이 있으면 으로, 받침이 없거나 ㄹ 받침이면 로, 한글로 끝나지 않으면 (으)로 */
function ro(w) {
  const c = String(w || '').trim().slice(-1).charCodeAt(0);
  if (!(c >= 0xac00 && c <= 0xd7a3)) return '(으)로';
  const j = (c - 0xac00) % 28;
  return j === 0 || j === 8 ? '로' : '으로';
}
const pad = n => String(n).padStart(2, '0');
const now = () => Date.now() + S.skew;

// 자동봇: 로그인하는 계정이 아니라 글쓴이 번호 -1로 남는 목소리(Cloudflare 판에서만)
const BOT_ID = -1;
function botUser() {
  return S.bot || { id: BOT_ID, handle: 'bot', displayName: '봇', color: '#6f7486', avatarUrl: '', headerUrl: '', bio: '', bot: true };
}
function setBot(b) {
  if (!b) return false;
  const sig = JSON.stringify(b);
  if (sig === S.botSig) return false;
  S.botSig = sig;
  S.bot = b;
  return true;
}
function user(id) {
  if (id === BOT_ID) return botUser();
  return S.users.get(id) || { id, handle: 'unknown', displayName: '알 수 없음', color: '#8a879c', avatarUrl: '', bio: '' };
}
function byHandle(h) {
  h = h.toLowerCase();
  for (const u of S.users.values()) if (u.handle.toLowerCase() === h) return u;
  if (CFG.bot && S.bot && S.bot.handle.toLowerCase() === h) return S.bot;
  return null;
}
/** 내가 부른 봇의 답글(내가 지울 수 있음) */
function isMyBot(p) {
  if (p.userId !== BOT_ID || !S.me) return false;
  const parent = S.posts.get(p.replyToId);
  return !!parent && parent.userId === S.me.id;
}
function others() { return Array.from(S.users.values()).filter(u => S.me && u.id !== S.me.id); }

/** 세계관 안에서의 모습(이름·사진·색). 그 세계관에서 정해 두지 않은 칸은 기본 프로필 */
function persona(uid, au) {
  const u = user(uid);
  const a = au ? S.aus.get(au) : null;
  const p = a && a.profiles ? a.profiles[uid] : null;
  if (!p) return u;
  return Object.assign({}, u, {
    displayName: p.name || u.displayName, avatarUrl: p.avatarUrl || u.avatarUrl, color: p.color || u.color, inAu: au,
  });
}
function auName(au) { const a = au ? S.aus.get(au) : null; return a ? a.name : ''; }
function auList() { return Array.from(S.aus.values()); }
function setAus(list) {
  const sig = JSON.stringify(list || []);
  if (sig === S.ausSig) return false;
  S.ausSig = sig;
  S.aus = new Map((list || []).map(a => [a.id, a]));
  if (S.homeAu !== 'all' && S.homeAu !== '0' && !S.aus.has(+S.homeAu)) { S.homeAu = 'all'; store.set(K.homeAu, 'all'); }
  return true;
}
function auOptions(selected, withAll) {
  const sel = v => (String(v) === String(selected) ? ' selected' : '');
  return (withAll ? `<option value="all"${sel('all')}>모든 구분</option>` : '') +
    `<option value="0"${sel(0)}>기본</option>` +
    auList().map(a => `<option value="${a.id}"${sel(a.id)}>${esc(a.name)}${a.chat ? ' (채팅)' : ''}</option>`).join('');
}
/** 이 세계관을 채팅 형식(말풍선)으로 보기로 했는지. 두 사람 모두에게 같게 적용됩니다 */
function isChatAu(au) { const a = au ? S.aus.get(au) : null; return !!(a && a.chat); }

function relTime(ts) {
  const d = (now() - ts) / 1000;
  if (d < 45) return '방금';
  if (d < 3600) return Math.floor(d / 60) + '분 전';
  if (d < 86400) return Math.floor(d / 3600) + '시간 전';
  const t = new Date(ts), n = new Date(now());
  if (t.getFullYear() === n.getFullYear()) return `${t.getMonth() + 1}월 ${t.getDate()}일`;
  return `${t.getFullYear()}. ${t.getMonth() + 1}. ${t.getDate()}.`;
}
function fullTime(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fileStamp() {
  const d = new Date();
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}
function safeName(s) { return String(s || 'backup').replace(/[^\p{L}\p{N} ._-]+/gu, '_').trim() || 'backup'; }

function addSorted(arr, id, asc) {
  if (arr.indexOf(id) >= 0) return false;
  const i = arr.findIndex(x => (asc ? x > id : x < id));
  if (i < 0) arr.push(id); else arr.splice(i, 0, id);
  return true;
}
function removeId(arr, id) { const i = arr.indexOf(id); if (i >= 0) arr.splice(i, 1); return i >= 0; }

let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2800);
}
function handleErr(e, quiet) {
  if (isAuthErr(e)) return expired();
  console.error(e);
  if (!quiet) toast(errMsg(e));
}
function emptyHTML(title, sub) {
  return `<div class="empty">${logoSlot('empty')}<p>${esc(title)}</p>${sub ? `<p class="end">${esc(sub)}</p>` : ''}</div>`;
}
function submitForm(form) {
  if (form.requestSubmit) form.requestSubmit();
  else form.dispatchEvent(new Event('submit', { cancelable: true }));
}

// ───────────── 렌더링: 아바타·본문·글 ─────────────
function avatar(u, size) {
  const name = u.displayName || u.handle || '?';
  const initial = esc(Array.from(name)[0] || '?');
  const img = u.avatarUrl ? `<img src="${esc(u.avatarUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '';
  return `<span class="av${size ? ' av-' + size : ''}" style="--c:${esc(u.color)}" aria-hidden="true">${initial}${img}</span>`;
}

// 링크(** 앞에서 끊김, 표시 기호는 포함하지 않음)와 @멘션
const TOKEN_RE = /https?:\/\/(?:[^\s<>"'*\uE000-\uE003]|\*(?!\*))+|@[A-Za-z0-9_]{2,20}/g;

// ───── 굵게 **글자**, 기울임 __글자__ (그 밖의 마크다운은 쓰지 않습니다) ─────
// 표시할 자리를 먼저 글에 나올 일 없는 기호(사용자 영역 문자 E000~E003)로 바꿔 두고,
// 링크·멘션·이스케이프를 마친 뒤 <strong>·<em>으로 바꿉니다. 그래서 링크나 멘션을 감싸도 깨지지 않습니다.
// - 여는 기호 바로 뒤, 닫는 기호 바로 앞은 빈칸이 아니어야 합니다(** 이렇게 ** 는 그대로 보임)
// - 빈 줄을 넘어서지는 않습니다
// - __ 는 영문·숫자·_ / @ 등 바로 뒤에서는 열리지 않습니다(아이디 a__b__, 주소 /__init__ 보호).
//   닫는 __ 뒤에 한글 조사가 붙는 건 괜찮습니다: __정말__이야
const EM = { b1: '\uE000', b2: '\uE001', i1: '\uE002', i2: '\uE003' };
const BOLD_RE = /\*\*(?=\S)((?:[^\n*]|\*(?!\*)|\n(?![ \t]*\n))*?[^\s*])\*\*/g;
const ITAL_RE = /(^|[^A-Za-z0-9_/@.=?&#:%~-])__(?=\S)((?:[^\n_\uE000\uE001]|_(?!_)|\n(?![ \t]*\n)|\uE000[^\uE001]*\uE001)*?(?:[^\s_\uE000\uE001]|\uE000[^\uE001]*\uE001))__(?![A-Za-z0-9_])/g;
function markEmphasis(text) {
  return String(text || '').replace(/[\uE000-\uE003]/g, '')
    .replace(BOLD_RE, EM.b1 + '$1' + EM.b2)
    .replace(ITAL_RE, '$1' + EM.i1 + '$2' + EM.i2);
}
/** 링크·멘션 없이 굵게·기울임만 HTML로(내보내기 파일용) */
function emHTML(text) {
  return esc(markEmphasis(text)).replace(/\uE000/g, '<strong>').replace(/\uE001/g, '</strong>').replace(/\uE002/g, '<em>').replace(/\uE003/g, '</em>');
}
/** 미리보기·알림처럼 글자만 쓸 때: 굵게·기울임 기호를 뺀 글 */
function plainText(text) {
  return markEmphasis(text).replace(/[\uE000-\uE003]/g, '');
}
function renderText(text) {
  text = markEmphasis(text);
  let out = '', last = 0, m;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(text))) {
    const i = m.index;
    let tok = m[0];
    if (tok[0] === '@') {
      if (i > 0 && /[A-Za-z0-9_]/.test(text[i - 1])) continue;
      const u = byHandle(tok.slice(1));
      if (!u) continue;
      out += esc(text.slice(last, i)) +
        `<button type="button" class="mention" data-act="profile" data-uid="${u.id}" style="--mc:${esc(u.color)}">@${esc(u.handle)}</button>`;
      last = i + tok.length;
    } else {
      tok = tok.replace(/[.,!?;:)\]}'"」』>]+$/, '');
      const shown = tok.replace(/^https?:\/\//, '');
      out += esc(text.slice(last, i)) +
        `<a href="${esc(tok)}" target="_blank" rel="noopener noreferrer">${esc(shown.length > 42 ? shown.slice(0, 40) + '…' : shown)}</a>`;
      last = i + tok.length;
      TOKEN_RE.lastIndex = last;
    }
  }
  out += esc(text.slice(last));
  return out.replace(/\uE000/g, '<strong>').replace(/\uE001/g, '</strong>').replace(/\uE002/g, '<em>').replace(/\uE003/g, '</em>');
}

/** 내용 경고. 예전에 가져온 글은 본문 첫 줄의 '[CW] …'를 경고로 봅니다 */
function splitCw(p) {
  if (p.cw) return { cw: p.cw, body: p.content || '' };
  const m = p.imported && String(p.content || '').match(/^\[CW\] ([^\n]*)\n+([\s\S]*)$/);
  return m ? { cw: m[1], body: m[2] } : { cw: '', body: p.content || '' };
}
const LONG_CHARS = 700, LONG_LINES = 14;
function isLong(text) { return text.length > LONG_CHARS || text.split('\n').length > LONG_LINES; }
function textHTML(body, fold, hidden) {
  const long = fold && isLong(body);
  return `<div class="post-text${long ? ' is-long' : ''}"${hidden ? ' hidden' : ''}>${renderText(body)}</div>` +
    (long ? `<button type="button" class="more-text" data-act="more-text"${hidden ? ' hidden' : ''}>글 전체 보기 (${body.length.toLocaleString('ko-KR')}자)</button>` : '');
}
function postBodyHTML(p, ctx) {
  const sp = splitCw(p);
  const fold = !(ctx && ctx.inThread);
  const pics = p.media ? p.media.length : 0;
  // 이미지만 있는 글은 빈 글 칸을 그리지 않습니다
  const text = hidden => (pics && !sp.body.trim() ? '' : textHTML(sp.body, fold, hidden));
  if (!sp.cw) return text(false) + mediaHTML(p, false) + pluginExtrasHTML(p, false);
  const open = S.cwOpenAll || S.cwOpen.has(p.id);
  return `<div class="cw-box"><p class="cw-text"><span class="cw-label">CW</span>${esc(sp.cw)}${pics ? `<span class="cw-pics">이미지 ${pics}장</span>` : ''}</p>` +
    `<button type="button" class="cw-toggle" data-act="cw-toggle" data-id="${p.id}" aria-expanded="${open}">${open ? '접기' : '펼치기'}</button></div>` +
    text(!open) + mediaHTML(p, !open) + pluginExtrasHTML(p, !open);
}
function expandText(el) {
  const text = el.previousElementSibling;
  if (text && text.classList.contains('post-text')) text.classList.remove('is-long');
  el.remove();
}
function toggleCw(el) {
  const post = el.closest('.post, .msg');
  // 글·‘글 전체 보기’·이미지·플러그인 덧붙임을 함께 접고 펼칩니다(이미지만 있는 글도)
  const parts = post ? $$('.post-text, .more-text, .post-media, .pl-extras', post) : [];
  if (!parts.length) return;
  const open = parts[0].hidden;
  parts.forEach(x => { x.hidden = !open; });
  el.setAttribute('aria-expanded', String(open));
  el.textContent = open ? '접기' : '펼치기';
  const id = +el.dataset.id;
  if (id) { if (open) S.cwOpen.add(id); else S.cwOpen.delete(id); }
}

// ───────────── 글에 첨부한 이미지(글 하나에 4장까지) ─────────────
// 이미지 파일은 구글 드라이브(도우미) 또는 Cloudflare R2에 그대로 올리고, 글에는 주소 목록만 붙입니다.
// 주소 목록은 서버에서 글처럼 암호화하지만, 이미지 파일 자체는 암호화하지 않습니다.
const MEDIA_DIM = 2048;              // 긴 쪽 최대 픽셀
const MEDIA_BYTES = 3.9 * 1048576;   // 서버·도우미 한도(4MB)보다 조금 작게
const GIF_BYTES = 3.5 * 1048576;
let MEDIA_SEQ = 0;
function mediaOn() { return !!(S.media && S.media.max); }
function mediaMax() { return (S.media && S.media.max) || 4; }
/** 'r2:…'는 이 사이트 서버의 /media/ 주소로. 올리기 전 미리 보기는 preview */
function mediaSrc(m) {
  if (!m) return '';
  if (m.preview) return m.preview;
  const u = String(m.u || '');
  return u.indexOf('r2:') === 0 ? API_BASE + '/media/' + u.slice(3) : u;
}
/** 내보내기·링크용: 언제나 https 주소 */
function mediaUrl(m) {
  const u = String((m && m.u) || '');
  return u.indexOf('r2:') === 0 ? API_BASE + '/media/' + u.slice(3) : u;
}
function mediaHTML(p, hidden) {
  const list = (p.media || []).slice(0, 4);
  if (!list.length) return '';
  const n = list.length;
  const ar = n === 1 && list[0].w && list[0].h ? ` style="--ar:${Math.max(0.6, Math.min(2.2, list[0].w / list[0].h)).toFixed(3)}"` : '';
  return `<div class="post-media n${n}"${ar}${hidden ? ' hidden' : ''}>` + list.map((m, i) =>
    `<button type="button" class="pm-item" data-act="media" data-i="${i}" aria-label="${n > 1 ? `이미지 ${i + 1}/${n}` : '이미지'} 크게 보기${m.a ? ': ' + esc(m.a.slice(0, 80)) : ''}">` +
    `<img src="${esc(mediaSrc(m))}" alt="${esc(m.a || '')}" loading="lazy" decoding="async" referrerpolicy="no-referrer"${m.w && m.h ? ` width="${m.w}" height="${m.h}"` : ''}>` +
    (m.a ? '<span class="pm-alt" aria-hidden="true">ALT</span>' : '') + '</button>').join('') + '</div>';
}

/** 이미지 크게 보기: 누른 글의 이미지들을 화면 가득히, ←/→로 넘기고 Esc로 닫습니다 */
function openMedia(btn) {
  const box = btn.closest('.post-media');
  if (!box) return;
  const items = $$('.pm-item img', box).map(img => ({ src: img.currentSrc || img.src, alt: img.alt || '' }));
  if (!items.length) return;
  let i = Math.max(0, Math.min(items.length - 1, Number(btn.dataset.i) || 0));
  const back = document.activeElement;
  const lb = document.createElement('div');
  lb.className = 'lightbox';
  lb.setAttribute('role', 'dialog');
  lb.setAttribute('aria-modal', 'true');
  lb.setAttribute('aria-label', '이미지 보기');
  const many = items.length > 1;
  lb.innerHTML = `<button type="button" class="lb-close" aria-label="닫기">✕</button>
    ${many ? '<button type="button" class="lb-nav lb-prev" aria-label="이전 이미지">‹</button><button type="button" class="lb-nav lb-next" aria-label="다음 이미지">›</button>' : ''}
    <figure class="lb-fig"><img alt="" referrerpolicy="no-referrer"><figcaption hidden></figcaption></figure>
    ${many ? '<p class="lb-count" aria-live="polite"></p>' : ''}`;
  const img = $('img', lb), cap = $('figcaption', lb), cnt = $('.lb-count', lb);
  const show = () => {
    img.src = items[i].src;
    img.alt = items[i].alt;
    cap.textContent = items[i].alt;
    cap.hidden = !items[i].alt;
    if (cnt) cnt.textContent = `${i + 1} / ${items.length}`;
  };
  const step = d => { i = (i + d + items.length) % items.length; show(); };
  const close = () => {
    lb.remove();
    document.removeEventListener('keydown', onKey, true);
    document.body.style.overflow = $('#modal').hidden ? '' : 'hidden';
    if (back && back.focus) back.focus();
  };
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (many && e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
    else if (many && e.key === 'ArrowRight') { e.preventDefault(); step(1); }
    else if (e.key === 'Tab') { // 창 안에서만 돌게
      const f = $$('button', lb);
      const k = f.indexOf(document.activeElement);
      e.preventDefault();
      f[(k + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    }
  };
  lb.addEventListener('click', e => {
    if (e.target.closest('.lb-close')) return close();
    if (e.target.closest('.lb-prev')) return step(-1);
    if (e.target.closest('.lb-next')) return step(1);
    if (e.target === lb || e.target.classList.contains('lb-fig')) close(); // 바깥(어두운 곳)을 누르면 닫기
  });
  // 휴대폰: 옆으로 밀어 넘기기
  let sx = null;
  lb.addEventListener('touchstart', e => { sx = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  lb.addEventListener('touchend', e => {
    if (sx == null || !many) return;
    const dx = e.changedTouches[0].clientX - sx;
    if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1);
    sx = null;
  });
  document.addEventListener('keydown', onKey, true);
  document.body.appendChild(lb);
  document.body.style.overflow = 'hidden';
  show();
  $('.lb-close', lb).focus();
}

// 글쓰기 칸: 이미지 고르기·붙여넣기·끌어 놓기 → 줄여서 바로 올리고, 글을 올릴 때 주소만 함께 보냅니다
function mediaToolHTML() {
  if (!mediaOn()) return '';
  return `<button type="button" class="media-btn" data-media-pick aria-label="이미지 첨부" title="이미지 첨부 (최대 ${mediaMax()}장)"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4.5" width="18" height="15" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="8.5" cy="9.5" r="1.7" fill="currentColor"/><path d="M4.5 17.5l4.8-4.8 3.4 3.4 2.4-2.4 4.4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg></button>` +
    '<input type="file" accept="image/jpeg,image/png,image/gif,image/webp" multiple hidden data-media-file>';
}
function bindMedia(form, ctx) {
  ctx.media = [];
  const tray = $('.media-tray', form), pick = $('[data-media-pick]', form), file = $('[data-media-file]', form);
  if (!tray || !pick || !file) return;
  ctx.mediaTray = tray;
  const ta = form.elements.content;
  pick.addEventListener('click', () => {
    if (!S.media.store) { toast('이미지를 업로드하려면 설정에서 구글 도우미를 먼저 연결하세요.'); return; }
    if (ctx.media.length >= mediaMax()) { toast(`이미지는 글 하나에 ${mediaMax()}장까지 첨부할 수 있습니다.`); return; }
    file.click();
  });
  file.addEventListener('change', () => { addMediaFiles(ctx, Array.from(file.files || [])); file.value = ''; });
  ta.addEventListener('paste', e => {
    const files = Array.from((e.clipboardData && e.clipboardData.files) || []).filter(f => /^image\//.test(f.type));
    if (files.length) { e.preventDefault(); addMediaFiles(ctx, files); }
  });
  const hasFiles = e => e.dataTransfer && Array.from(e.dataTransfer.types || []).indexOf('Files') >= 0;
  form.addEventListener('dragover', e => { if (hasFiles(e)) { e.preventDefault(); form.classList.add('is-drop'); } });
  form.addEventListener('dragleave', e => { if (!form.contains(e.relatedTarget)) form.classList.remove('is-drop'); });
  form.addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    form.classList.remove('is-drop');
    addMediaFiles(ctx, Array.from(e.dataTransfer.files || []).filter(f => /^image\//.test(f.type)));
  });
  tray.addEventListener('click', e => {
    const b = e.target.closest('[data-media-del]');
    if (!b) return;
    const k = ctx.media.findIndex(x => x.id === b.dataset.mediaDel);
    if (k >= 0) ctx.media.splice(k, 1);
    renderTray(ctx);
    ta.focus();
  });
}
function renderTray(ctx) {
  const tray = ctx.mediaTray;
  if (!tray) return;
  tray.hidden = !ctx.media.length;
  tray.innerHTML = ctx.media.map((it, i) => `<div class="mt-item${it.state === 'ok' ? '' : ' is-busy'}">` +
    (it.preview ? `<img src="${esc(it.preview)}" alt="${esc(it.a || '')}" referrerpolicy="no-referrer">` : '') +
    (it.state === 'ok' ? '' : `<span class="mt-busy" role="status">${it.state === 'read' ? '준비 중…' : '업로드 중…'}</span>`) +
    `<button type="button" class="mt-del" data-media-del="${it.id}" aria-label="${i + 1}번째 이미지 제거">✕</button></div>`).join('');
  if (ctx.refresh) ctx.refresh();
}
/** 이미 올린 이미지(글 수정, 되돌린 글)를 입력칸에 다시 놓기 */
function mediaItemFrom(m) {
  const v = { u: m.u, w: m.w || 0, h: m.h || 0 };
  if (m.a) v.a = m.a;
  return { id: 'm' + (++MEDIA_SEQ), state: 'ok', preview: m.preview || mediaSrc(m), u: m.u, w: v.w, h: v.h, a: m.a || '', done: Promise.resolve(v) };
}
function addMediaFiles(ctx, files) {
  if (!files.length || !ctx.mediaTray) return;
  if (!S.media || !S.media.store) { toast('이미지를 업로드하려면 설정에서 구글 도우미를 먼저 연결하세요.'); return; }
  const room = mediaMax() - ctx.media.length;
  if (files.length > room) toast(`이미지는 글 하나에 ${mediaMax()}장까지 첨부할 수 있습니다.`);
  files.slice(0, Math.max(0, room)).forEach(f => {
    const it = { id: 'm' + (++MEDIA_SEQ), state: 'read', preview: '', u: '', w: 0, h: 0, a: '' };
    ctx.media.push(it);
    it.done = (async () => {
      const img = await readPostImage(f);
      Object.assign(it, { preview: URL.createObjectURL(img.blob), w: img.w, h: img.h, state: 'up' });
      renderTray(ctx);
      it.u = await uploadPostImage(img, 'post');
      it.state = 'ok';
      renderTray(ctx);
      return { u: it.u, w: it.w, h: it.h };
    })();
    it.done.catch(e => {
      const k = ctx.media.indexOf(it);
      if (k < 0) return; // 이미 글과 함께 보냈으면 글 쪽에서 알립니다
      ctx.media.splice(k, 1);
      renderTray(ctx);
      if (isAuthErr(e)) { expired(); return; }
      toast('이미지를 업로드하지 못했습니다. ' + errMsg(e));
    });
  });
  renderTray(ctx);
}

function loadImageEl(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('이미지를 읽지 못했습니다.')); };
    img.src = url;
  });
}
function canvasBlob(c, type, q) {
  return new Promise(resolve => c.toBlob(b => resolve(b), type, q));
}
/** 긴 쪽 2048px까지 줄이고 4MB 안으로. PNG·WEBP는 투명한 부분을 살리고, GIF는 움직임을 살려 그대로(GIF에는 위치 정보가 없음) */
async function readPostImage(file) {
  const type = String(file.type || '').toLowerCase();
  if (!/^image\/(jpeg|png|webp|gif)$/.test(type)) throw new Error('jpg, png, webp, gif 이미지만 업로드할 수 있습니다.');
  const img = await loadImageEl(file);
  const W = img.naturalWidth, H = img.naturalHeight;
  if (type === 'image/gif') {
    if (file.size > GIF_BYTES) throw new Error('GIF는 3.5MB 이하만 업로드할 수 있습니다.');
    return { blob: file, type, w: W, h: H };
  }
  // 언제나 새로 그려서 저장합니다: 사진에 든 촬영 위치(GPS) 같은 정보가 함께 올라가지 않게
  const alpha = type !== 'image/jpeg';
  let scale = Math.min(1, MEDIA_DIM / Math.max(W, H));
  let out = alpha ? 'image/png' : 'image/jpeg';
  for (let k = 0; k < 8; k++) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(W * scale));
    c.height = Math.max(1, Math.round(H * scale));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    let b = await canvasBlob(c, out, 0.88);
    // 투명한 이미지가 PNG로 너무 크면 WEBP로(지원하는 브라우저만)
    if (b && b.size > MEDIA_BYTES && out === 'image/png') {
      const w = await canvasBlob(c, 'image/webp', 0.9);
      if (w && w.type === 'image/webp' && w.size < b.size) { b = w; out = 'image/webp'; }
    }
    if (b && b.size <= MEDIA_BYTES) return { blob: b, type: b.type || out, w: c.width, h: c.height };
    scale *= 0.8;
  }
  throw new Error('이미지가 너무 커서 줄이지 못했습니다.');
}
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(new Error('파일을 읽지 못했습니다.'));
    fr.readAsDataURL(blob);
  });
}
// 드라이브 허가증은 한 번에 여러 장 받아 두고 하나씩 씁니다(10분 안에 써야 함)
const TICKETS = { post: [], import: [] };
async function nextTicket(purpose) {
  const box = TICKETS[purpose] || (TICKETS[purpose] = []);
  while (box.length && Date.now() - box[0].got > 8 * 60e3) box.shift();
  if (!box.length) {
    const r = await call('apiMediaTickets', S.token, purpose === 'import' ? 20 : mediaMax(), purpose);
    const got = Date.now();
    r.tickets.forEach(t => box.push(Object.assign({ got }, t)));
  }
  return box.shift();
}
/** 이미지 하나 올리기 → 글에 붙일 주소(드라이브: https://lh3…, R2: r2:m/…) */
async function uploadPostImage(img, purpose) {
  const store = S.media && S.media.store;
  if (store === 'r2') {
    const r = await fetch(API_BASE + '/media/upload?purpose=' + (purpose === 'import' ? 'import' : 'post'), {
      method: 'POST', headers: { 'X-Token': S.token, 'Content-Type': img.type }, body: img.blob, credentials: 'omit', cache: 'no-store',
    }).catch(() => { throw new Error('NetworkError: Failed to fetch'); });
    const j = await r.json().catch(() => null);
    if (!j) throw new Error('서버 응답을 읽지 못했습니다.');
    if (!j.ok) throw new Error(j.error || '이미지를 업로드하지 못했습니다.');
    return j.value.u;
  }
  if (store === 'drive') {
    const t = await nextTicket(purpose === 'import' ? 'import' : 'post');
    return helperPost(t, { image: await blobToDataUrl(img.blob) });
  }
  throw new Error('이미지를 업로드하려면 설정에서 구글 도우미를 먼저 연결하세요.');
}

function postHTML(p, ctx) {
  ctx = ctx || {};
  const u = ctx.user || persona(p.userId, p.au);
  const c = esc(u.color);
  if (p.deleted) {
    return `<article class="post is-deleted" data-id="${p.id}" style="--c:${c}">
      <div class="post-av">${avatar(u)}</div><div class="post-main"><p class="gone">삭제된 글입니다.</p></div></article>`;
  }
  const mine = S.me && p.userId === S.me.id;
  const toMe = S.me && !mine && p.mentions && p.mentions.indexOf(S.me.id) >= 0;
  let replyLine = '';
  if (p.replyToId && ctx.prevId !== p.replyToId) {
    // 바로 위 글이 아닌 글에 단 답글: 어느 글에 달았는지 앞부분을 보여 줍니다.
    // 타래 화면에서는 누르면 그 글로 옮겨 가 잠깐 강조하고, 다른 곳에서는 타래를 엽니다.
    const parent = S.posts.get(p.replyToId);
    const label = replyLabel(p, parent);
    replyLine = ctx.inThread && parent
      ? `<button type="button" class="reply-to" data-act="jump" data-id="${parent.id}" title="원래 글로 가기">${label}</button>`
      : `<button type="button" class="reply-to" data-act="thread" data-id="${p.id}">${label}</button>`;
  } else if (p.orphan) {
    replyLine = '<span class="reply-to">미확인 게시물의 답글</span>';
  }
  if (p.pending) return pendingPostHTML(p, u, replyLine, ctx);
  const kids = ctx.threadCount ? ctx.threadCount - 1 : (S.kids.get(p.id) || 0);
  const threaded = !ctx.inThread && (p.replyToId || kids > 0);
  const cls = ['post'];
  if (toMe && !ctx.inThread) cls.push('is-mention');
  if (ctx.focus) cls.push('is-focus');
  if (ctx.compact) cls.push('compact');
  const auAttr = p.au && S.aus.has(p.au) ? ` data-au="${p.au}"` : '';
  const auTag = p.au && !ctx.hideAu && auName(p.au) ? `<span class="au-tag">${esc(auName(p.au))}</span>` : '';
  return `<article class="${cls.join(' ')}" data-id="${p.id}" style="--c:${c}">
    <button type="button" class="post-av" data-act="profile" data-uid="${u.id}"${auAttr} aria-label="${esc(u.displayName)} 프로필">${avatar(u)}</button>
    <div class="post-main">
      <header class="post-head">
        <button type="button" class="name" data-act="profile" data-uid="${u.id}"${auAttr}><strong>${esc(u.displayName)}</strong><span class="handle">@${esc(u.handle)}</span></button>
        ${botTag(u)}${auTag}<time data-ts="${p.createdAt}" title="${fullTime(p.createdAt)}">${relTime(p.createdAt)}</time>
      </header>
      ${replyLine}
      ${postBodyHTML(p, ctx)}
      ${ctx.metaLine ? `<p class="post-meta">${esc(ctx.metaLine)}</p>` : ''}
      <footer class="post-actions">
        <button type="button" class="link-btn" data-act="reply" data-id="${p.id}">답글</button>
        ${threaded ? `<button type="button" class="link-btn" data-act="thread" data-id="${p.id}">타래 보기${kids ? ' ' + (ctx.threadCount || kids) : ''}</button>` : ''}
        ${p.editedAt ? `<span class="edited" title="${fullTime(p.editedAt)}">수정됨</span>` : ''}
        ${p.pub ? '<span class="pub-badge" title="로그인 없이 열람 가능한 게시물입니다.">공개</span>' : ''}
        ${p.imported ? `<span class="edited" title="${esc(p.sourceUri || '')}">마스토돈에서 가져옴</span>` : ''}
        <span class="spacer"></span>
        ${bookmarkBtnHTML(p)}
        ${p.id ? `<button type="button" class="link-btn" data-act="share" data-id="${p.id}">공유</button>` : ''}
        ${mine ? `<button type="button" class="link-btn" data-act="edit" data-id="${p.id}">수정</button><button type="button" class="link-btn" data-act="delete" data-id="${p.id}">삭제</button>` : ''}
        ${isMyBot(p) ? `<button type="button" class="link-btn" data-act="delete" data-id="${p.id}">삭제</button>` : ''}
        ${ctx.notif ? `<button type="button" class="link-btn" data-act="notif-hide" data-id="${p.id}">알림 삭제</button>` : ''}
      </footer>
    </div>
  </article>`;
}

function pendingPostHTML(p, u, replyLine, ctx) {
  const auTag = p.au && !ctx.hideAu && auName(p.au) ? `<span class="au-tag">${esc(auName(p.au))}</span>` : '';
  return `<article class="post is-pending" data-id="${p.id}" style="--c:${esc(u.color)}" aria-busy="true">
    <div class="post-av">${avatar(u)}</div>
    <div class="post-main">
      <header class="post-head"><span class="name"><strong>${esc(u.displayName)}</strong><span class="handle">@${esc(u.handle)}</span></span>
        ${auTag}<span class="sending">보내는 중…</span></header>
      ${replyLine}
      ${postBodyHTML(p, ctx)}
    </div>
  </article>`;
}

/** "‘원래 글 앞부분’에 단 답글". 상대 글에 달았으면 앞에 이름을 붙입니다 */
function replyLabel(p, parent) {
  if (!parent) return '답글';
  if (parent.deleted) return '삭제된 글에 단 답글';
  const who = parent.userId !== p.userId ? `<b>${esc(persona(parent.userId, parent.au).displayName)}</b>의 ` : '';
  const sp = splitCw(parent);
  let t = sp.cw ? 'CW: ' + sp.cw : plainText(sp.body).replace(/\s+/g, ' ').trim();
  if (!t && parent.media && parent.media.length) t = '이미지';
  if (t.length > 24) t = t.slice(0, 24) + '…';
  return `${who}‘<span class="reply-snip">${esc(t)}</span>’에 단 답글`;
}
/** 타래 안의 원래 글(또는 채팅 메시지)로 옮겨 가 잠깐 강조합니다 */
function jumpTo(id) {
  const el = $(`#thread-list .post[data-id="${id}"], #thread-list .msg[data-id="${id}"]`);
  if (!el) { toast('원래 글이 타래에 존재하지 않습니다.'); return; }
  el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 1700);
}

/** 서로 답글 관계인 글이 붙어 있으면 두 가닥 선으로 잇습니다 */
/** 홈 타임라인 순서: 같은 타래의 글은 한데 모아 오래된 글부터 보여 주고,
 *  타래끼리는 그 타래의 가장 최근 글 순서로 놓습니다. [이전 글 더 보기]로 받은 묶음은 따로 모읍니다(cuts: 묶음 경계 번호) */
function feedOrder(ids, cuts) {
  const groups = new Map();
  ids.slice().sort((a, b) => b - a).forEach(id => {
    const p = S.posts.get(id);
    const page = (cuts || []).filter(b => id < b).length;
    const key = page + ':' + (p ? (p.rootId || p.id) : id);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(id);
  });
  const out = [];
  groups.forEach(g => { for (let i = g.length - 1; i >= 0; i--) out.push(g[i]); });
  return out;
}
/** 홈 목록의 글 칸을 feedOrder 순서로 옮깁니다(다시 그리지 않고 자리만 바꿈) */
function arrangeFeed(list) {
  const els = $$(':scope > .post', list);
  if (els.length < 2) return;
  const byId = new Map(els.map(el => [+el.dataset.id, el]));
  const order = feedOrder(Array.from(byId.keys()), homeList().cuts);
  if (order.every((id, i) => +els[i].dataset.id === id)) return;
  const frag = document.createDocumentFragment();
  order.forEach(id => frag.appendChild(byId.get(id)));
  list.appendChild(frag);
}
function linkLines(list) {
  if (!list) return;
  if (list.id === 'feed') arrangeFeed(list);
  const els = $$(':scope > .post', list);
  els.forEach(el => el.classList.remove('ln-top', 'ln-bottom'));
  for (let i = 0; i < els.length - 1; i++) {
    const a = S.posts.get(+els[i].dataset.id);
    const b = S.posts.get(+els[i + 1].dataset.id);
    if (!a || !b) continue;
    if (a.replyToId === b.id || b.replyToId === a.id) {
      els[i].classList.add('ln-bottom');
      els[i + 1].classList.add('ln-top');
    }
  }
}

/** 목록에 글을 번호 순서대로 넣거나 바꿉니다 */
function placePost(list, p, order, allowInsert, ctx) {
  const html = postHTML(p, ctx || feedCtx(list));
  const existing = list.querySelector(`:scope > .post[data-id="${p.id}"]`);
  if (existing) { existing.outerHTML = html; return 'replaced'; }
  if (!allowInsert) return null;
  const empty = list.querySelector(':scope > .empty');
  if (empty) empty.remove();
  const kids = $$(':scope > .post', list);
  const before = kids.find(el => (order === 'asc' ? +el.dataset.id > p.id : +el.dataset.id < p.id));
  if (before) before.insertAdjacentHTML('beforebegin', html);
  else list.insertAdjacentHTML('beforeend', html);
  return 'inserted';
}

/** 이미 받아 둔 글 가운데 조건에 맞는 것(최신순). 서버 답을 기다리는 동안 먼저 보여 줄 때 씁니다 */
function cachedIds(test) {
  const ids = [];
  S.posts.forEach(p => { if (!p.deleted && !p.pending && test(p)) ids.push(p.id); });
  return ids.sort((a, b) => b - a).slice(0, CFG.pageSize || 40);
}
/** 목록 위의 '최신 글을 불러오는 중…' 한 줄 */
function listLoading(listSel, on) {
  const list = $(listSel);
  if (!list) return;
  const id = list.id + '-loading';
  let el = $('#' + id);
  if (on && !el) list.insertAdjacentHTML('beforebegin', `<p class="list-loading" id="${id}">최신 글을 불러오는 중…</p>`);
  else if (!on && el) el.remove();
}

function renderIdList(sel, ids, emptyTitle, emptySub) {
  const list = $(sel);
  if (!list) return;
  const posts = ids.map(id => S.posts.get(id)).filter(p => p && !p.deleted);
  const ctx = feedCtx(list);
  list.innerHTML = posts.length ? posts.map(p => postHTML(p, ctx)).join('') : emptyHTML(emptyTitle, emptySub);
  linkLines(list);
}
/** 목록마다 세계관 표시를 숨길지(한 세계관만 보고 있으면 숨김) */
function feedCtx(list) {
  if (!list) return {};
  if (list.id === 'thread-list') return { inThread: true, hideAu: true };
  if (list.id === 'feed') return { hideAu: S.homeAu !== 'all' };
  if (list.id === 'plist') return { hideAu: !!(S.prof && S.prof.au != null) };
  if (list.id === 'nlist') return { notif: true };
  return {};
}

function ingest(posts) {
  (posts || []).forEach(p => {
    const old = S.posts.get(p.id);
    S.posts.set(p.id, p);
    if (!old && p.replyToId && !p.deleted) S.kids.set(p.replyToId, (S.kids.get(p.replyToId) || 0) + 1);
    if (old && !old.deleted && p.deleted && p.replyToId) S.kids.set(p.replyToId, Math.max(0, (S.kids.get(p.replyToId) || 1) - 1));
  });
}

function setUsers(list) {
  const sig = JSON.stringify(list);
  if (sig === S.usersSig) return false;
  S.usersSig = sig;
  S.users = new Map(list.map(u => [u.id, u]));
  if (S.me) S.me = S.users.get(S.me.id) || S.me;
  setStrands();
  return true;
}

function setStrands() {
  const root = document.documentElement.style;
  const mine = S.me ? S.me.color : CFG.colors[0];
  const other = others()[0];
  root.setProperty('--s1', mine || CFG.colors[0]);
  root.setProperty('--s2', other ? other.color : (mine === CFG.colors[1] ? CFG.colors[0] : CFG.colors[1]));
}

// ───────────── 글쓰기 상자 ─────────────
function composerHTML(key, o) {
  o = o || {};
  const value = o.value != null ? o.value : (store.get(K.draft(key)) || '');
  const label = o.submitLabel || '게시';
  const cwVal = o.cw != null ? o.cw : (store.get(K.draft(key) + '.cw') || '');
  const cwOn = !!cwVal;
  const pick = o.auPick && S.aus.size
    ? `<label class="au-pick"><span>구분</span><select name="au" aria-label="이 타래의 구분">${auOptions(o.au || 0)}</select></label>`
    : '';
  return `<form class="composer" data-key="${esc(key)}" novalidate>
    <div class="composer-row">${avatar(persona(S.me.id, o.au || 0))}
      <div class="composer-field">
        ${o.replyHTML || ''}
        <div class="cw-field"${cwOn ? '' : ' hidden'}><input name="cw" maxlength="100" value="${esc(cwVal)}" placeholder="내용 경고 문구 (예: 유혈 묘사, 스포일러)" aria-label="내용 경고(CW) 문구" autocomplete="off"></div>
        <textarea name="content" rows="${o.rows || 2}" placeholder="${esc(o.placeholder || '')}" aria-label="${esc(o.placeholder || '글 내용')}">${esc(value)}</textarea>
        ${mediaOn() ? '<div class="media-tray" hidden></div>' : ''}
        <div class="ac" role="listbox" hidden></div>
      </div>
    </div>
    <div class="composer-foot">
      <button type="button" class="cw-btn" data-cw-toggle aria-pressed="${cwOn}" title="내용 경고(CW): 경고 문구만 보이고 본문은 접힙니다.(이미지 포함)">CW</button>
      ${mediaToolHTML()}
      ${pluginToolsHTML()}
      ${o.grow ? '<button type="button" class="grow-btn" data-grow aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg><span>크게 보기</span></button>' : ''}
      ${pick}<span class="foot-gap"></span>
      <span class="count" aria-live="polite"></span>
      <button class="btn btn-primary" type="submit" aria-keyshortcuts="Control+Enter Meta+Enter">${esc(label)}</button>
    </div>
  </form>`;
}

function bindComposer(form, ctx) {
  const ta = form.elements.content;
  const box = $('.ac', form);
  const count = $('.count', form);
  ctx.form = form;
  const autosize = () => {
    if (form.classList.contains('is-big')) { ta.style.height = ''; return; } // 크게 보기: 높이는 CSS가 정함
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight + 2, window.innerHeight * 0.6) + 'px';
  };
  form.addEventListener('click', e => {
    const b = e.target.closest('[data-plugin-tool]');
    if (b) runPluginTool(b, ta);
  });
  const growBtn = $('[data-grow]', form);
  ctx.setBig = on => {
    if (!growBtn) return;
    form.classList.toggle('is-big', on);
    growBtn.setAttribute('aria-pressed', String(on));
    $('span', growBtn).textContent = on ? '작게 보기' : '크게 보기';
    autosize();
  };
  if (growBtn) {
    growBtn.addEventListener('click', () => {
      ctx.setBig(!form.classList.contains('is-big'));
      ta.focus();
      // 커진 입력창의 끝(쓰던 자리)이 보이게
      if (form.classList.contains('is-big')) ta.scrollTop = ta.scrollHeight;
    });
  }
  const upd = () => {
    const max = ctx.max || CFG.maxPost;
    const n = ta.value.length, left = max - n;
    count.textContent = n ? `${n} / ${max}` : '';
    count.className = 'count' + (left < 0 ? ' over' : left < 50 ? ' warn' : '');
  };
  ctx.refresh = () => { autosize(); upd(); };
  // 답글은 원래 타래의 세계관, 새 타래는 고른 세계관
  const cwBtn = $('[data-cw-toggle]', form);
  const cwField = $('.cw-field', form);
  const cwIn = form.elements.cw;
  ctx.cwNow = () => (cwField.hidden ? '' : cwIn.value.trim());
  cwBtn.addEventListener('click', () => {
    cwField.hidden = !cwField.hidden;
    cwBtn.setAttribute('aria-pressed', String(!cwField.hidden));
    if (!cwField.hidden) cwIn.focus(); else ta.focus();
  });
  cwIn.addEventListener('input', () => {
    if (ctx.editId) return;
    if (cwIn.value) store.set(K.draft(ctx.key) + '.cw', cwIn.value); else store.del(K.draft(ctx.key) + '.cw');
  });
  cwIn.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (e.ctrlKey || e.metaKey) submitForm(form); else ta.focus(); }
  });
  ctx.auNow = () => {
    if (ctx.au != null) return ctx.au;
    const sel = form.elements.au;
    return sel ? Number(sel.value) || 0 : 0;
  };
  if (form.elements.au) {
    form.elements.au.addEventListener('change', () => {
      const au = ctx.auNow();
      store.set(K.lastAu, au);
      const av = $('.composer-row > .av', form);
      if (av) av.outerHTML = avatar(persona(S.me.id, au));
    });
  }
  ta.addEventListener('input', () => {
    autosize(); upd();
    if (!ctx.editId) {
      if (ta.value) store.set(K.draft(ctx.key), ta.value); else store.del(K.draft(ctx.key));
    }
    acUpdate(ta, box, ctx.auNow());
  });
  ta.addEventListener('keydown', e => {
    if (acKey(e, ta, box)) return;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); submitForm(form); }
  });
  ta.addEventListener('click', () => acUpdate(ta, box, ctx.auNow()));
  ta.addEventListener('blur', () => setTimeout(() => { box.hidden = true; }, 150));
  box.addEventListener('mousedown', e => {
    const b = e.target.closest('button[data-handle]');
    if (b) { e.preventDefault(); acPick(ta, box, b.dataset.handle); }
  });
  form.addEventListener('submit', e => { e.preventDefault(); submitComposer(form, ctx); });
  if (mediaOn()) bindMedia(form, ctx);
  ctx.refresh();
}

// ───────────── 글 올리기: 서버 답을 기다리지 않고 바로 보여 줍니다 ─────────────
// 새 글은 '보내는 중' 상태로 먼저 화면에 넣고, 서버가 받으면 진짜 글로 바꿉니다.
// 여러 개를 빠르게 보내도 쓴 순서대로 하나씩 보냅니다. 실패하면 빼고 쓴 글을 입력칸에 되돌립니다.
const TEMP_BASE = 2e9;
let TEMP_SEQ = 0;
function isTemp(id) { return id >= TEMP_BASE; }
const sendState = { chain: Promise.resolve(), pending: 0, real: new Map() };
window.addEventListener('beforeunload', e => {
  if (!sendState.pending) return;
  e.preventDefault();
  e.returnValue = ''; // 보내는 중인 글이 있으면 창을 닫기 전에 물어봅니다
});
function postNow(form, ctx, text, cw, items) {
  const replyTo = ctx.replyTo || 0;
  const parent = replyTo ? S.posts.get(replyTo) : null;
  const id = TEMP_BASE + (++TEMP_SEQ);
  const temp = {
    id, userId: S.me.id, content: text, cw, createdAt: now(), replyToId: replyTo,
    rootId: parent ? (parent.rootId || parent.id) : id, mentions: [], editedAt: 0, deleted: false,
    au: parent ? (parent.au || 0) : ctx.auNow(), pub: false, pubKey: '', pending: true,
  };
  if (items && items.length) {
    // 올리는 동안에도 미리 보기로 보여 주고, 다 올라가면 주소만 서버로 보냅니다
    temp.media = items.map(x => ({ preview: x.preview, w: x.w, h: x.h }));
    temp.mediaItems = items;
  }
  applyChanges([temp], []);
  sendState.pending++;
  sendState.chain = sendState.chain.then(() => sendTemp(temp, ctx));
  return temp;
}
async function sendTemp(temp, ctx) {
  let replyTo = temp.replyToId;
  if (isTemp(replyTo)) replyTo = sendState.real.get(replyTo) || 0; // 앞서 보낸 글에 이어 쓴 글
  try {
    let media;
    if (temp.mediaItems) {
      try { media = await Promise.all(temp.mediaItems.map(x => x.done)); } catch (e) { e.mediaFailed = true; throw e; }
    }
    const p = await call('apiCreatePost', S.token, temp.content, replyTo, replyTo ? 0 : temp.au, temp.cw, media);
    const bot = p.bot; // 봇을 불렀으면 서버가 뽑은 결과 답글
    delete p.bot;
    sendState.real.set(temp.id, p.id);
    dropTemp(temp);
    applyChanges(bot ? [p, bot] : [p], []);
    saveSnap();
  } catch (e) {
    // 이 글에 이어 쓴 글은 원래 글에 달리게 하고, 쓴 글은 입력칸으로 돌려놓습니다
    sendState.real.set(temp.id, replyTo || 0);
    dropTemp(temp);
    restoreDraft(ctx, temp.content, temp.cw, (temp.mediaItems || []).filter(x => x.state === 'ok'));
    if (isAuthErr(e)) { expired(); return; }
    if (e && e.mediaFailed) toast('이미지를 업로드하지 못해 글을 올리지 않았습니다. ' + errMsg(e) + ' 작성하던 글은 입력창에 남아있습니다.');
    else toast('글이 올라가지 않았습니다. ' + errMsg(e) + ' 작성하던 글은 입력창에 남아있습니다.');
  } finally {
    sendState.pending--;
  }
}
function dropTemp(temp) {
  S.posts.delete(temp.id);
  removeId(S.home.ids, temp.id);
  Object.keys(S.lists).forEach(k => removeId(S.lists[k].ids, temp.id));
  if (temp.replyToId) S.kids.set(temp.replyToId, Math.max(0, (S.kids.get(temp.replyToId) || 1) - 1));
  $$(`#view .post[data-id="${temp.id}"], #view .msg[data-id="${temp.id}"]`).forEach(el => el.remove());
  if (S.thread && removeId(S.thread.ids, temp.id)) { renderThreadList(); updateThreadTarget(); }
  if (S.prof && removeId(S.prof.ids, temp.id) && S.view && S.view.name === 'profile') renderProfList();
  $$('#view .feed').forEach(linkLines);
}
function restoreDraft(ctx, text, cw, items) {
  const key = K.draft(ctx.key);
  const form = $(`.composer[data-key="${ctx.key}"]`);
  const ta = form && form.elements.content;
  // 다 올라간 이미지는 입력칸이 열려 있고 비어 있으면 다시 놓습니다(창이 닫혔으면 이미지는 되돌릴 수 없음)
  if (form && items && items.length && ctx.media && !ctx.media.length && ctx.form === form) {
    ctx.media = items.map(x => mediaItemFrom(x));
    renderTray(ctx);
  }
  if (ta && !ta.value) {
    ta.value = text;
    ta.dispatchEvent(new Event('input'));
    if (cw && form.elements.cw && !form.elements.cw.value) {
      form.elements.cw.value = cw;
      $('.cw-field', form).hidden = false;
      $('[data-cw-toggle]', form).setAttribute('aria-pressed', 'true');
    }
    return;
  }
  // 입력칸이 닫혔으면(답글 창 등) 임시 저장해 두었다가 다시 열 때 채웁니다
  if (!store.get(key)) { store.set(key, text); if (cw) store.set(key + '.cw', cw); }
}

async function submitComposer(form, ctx) {
  const ta = form.elements.content;
  const btn = $('[type=submit]', form);
  const text = ta.value;
  const items = ctx.media ? ctx.media.slice() : [];
  if ((!text.trim() && !items.length) || btn.disabled) { ta.focus(); return; }
  const max = ctx.max || CFG.maxPost;
  if (text.length > max) { toast(`글은 ${max}자까지 작성 가능합니다.`); return; }
  if (!ctx.editId) {
    const cw = ctx.cwNow();
    ta.value = '';
    store.del(K.draft(ctx.key));
    store.del(K.draft(ctx.key) + '.cw');
    if (!ctx.keepCw) {
      form.elements.cw.value = '';
      $('.cw-field', form).hidden = true;
      $('[data-cw-toggle]', form).setAttribute('aria-pressed', 'false');
    }
    if (ctx.media) { ctx.media = []; renderTray(ctx); }
    ctx.refresh();
    const temp = postNow(form, ctx, text, cw, items);
    if (!ctx.replyTo && S.view && S.view.name === 'home' && !inHomeFilter(temp)) {
      toast(`‘${auName(temp.au) || '기본'}’에 올렸습니다. 지금 보고 있는 타임라인에는 보이지 않습니다.`);
    }
    if (ctx.onDone) ctx.onDone(temp);
    return;
  }
  btn.disabled = true;
  try {
    const cw = ctx.cwNow();
    // 수정: 이미지 목록도 함께(아직 올라가는 중이면 끝날 때까지 기다림). 이미지 기능이 없는 판에서는 보내지 않습니다
    const media = ctx.media ? await Promise.all(items.map(x => x.done)) : undefined;
    const p = ctx.editId
      ? await call('apiEditPost', S.token, ctx.editId, text, cw, media)
      : await call('apiCreatePost', S.token, text, ctx.replyTo || 0, ctx.replyTo ? 0 : ctx.auNow(), cw, media);
    ta.value = '';
    store.del(K.draft(ctx.key));
    store.del(K.draft(ctx.key) + '.cw');
    if (!ctx.keepCw) {
      form.elements.cw.value = '';
      $('.cw-field', form).hidden = true;
      $('[data-cw-toggle]', form).setAttribute('aria-pressed', 'false');
    }
    if (ctx.media) { ctx.media = []; renderTray(ctx); }
    ctx.refresh();
    if (ctx.editId) applyChanges([], [p]); else applyChanges([p], []);
    if (!ctx.editId && !ctx.replyTo && S.view && S.view.name === 'home' && !inHomeFilter(p)) {
      toast(`‘${auName(p.au) || '기본'}’에 올렸습니다. 지금 보고 있는 타임라인에는 보이지 않습니다.`);
    }
    if (ctx.onDone) ctx.onDone(p);
  } catch (e) {
    handleErr(e);
  } finally {
    btn.disabled = false;
  }
}

// 멘션 자동완성
function acUpdate(ta, box, au) {
  const before = ta.value.slice(0, ta.selectionStart);
  const m = before.match(/(?:^|[^A-Za-z0-9_])@([A-Za-z0-9_]{0,20})$/);
  if (!m) { box.hidden = true; return; }
  const q = m[1].toLowerCase();
  const list = Array.from(S.users.values()).map(u => persona(u.id, au || 0)).concat(CFG.bot && S.bot ? [S.bot] : [])
    .filter(u => !q || u.handle.toLowerCase().indexOf(q) === 0 || u.displayName.toLowerCase().indexOf(q) >= 0)
    .slice(0, 6);
  if (!list.length) { box.hidden = true; return; }
  box.dataset.q = m[1];
  box.innerHTML = list.map((u, i) =>
    `<button type="button" role="option" data-handle="${esc(u.handle)}" aria-selected="${i === 0}">${avatar(u, 'xs')}<span>${esc(u.displayName)} <small>@${esc(u.handle)}</small></span></button>`
  ).join('');
  box.hidden = false;
}
function acPick(ta, box, handle) {
  const pos = ta.selectionStart;
  const before = ta.value.slice(0, pos);
  const after = ta.value.slice(pos);
  const start = before.length - (box.dataset.q || '').length - 1;
  ta.value = before.slice(0, start) + '@' + handle + ' ' + after;
  const caret = start + handle.length + 2;
  ta.focus();
  ta.setSelectionRange(caret, caret);
  box.hidden = true;
  ta.dispatchEvent(new Event('input'));
}
function acKey(e, ta, box) {
  if (box.hidden || e.isComposing) return false;
  const opts = $$('button', box);
  let i = Math.max(0, opts.findIndex(b => b.getAttribute('aria-selected') === 'true'));
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    i = (i + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length;
    opts.forEach((b, j) => b.setAttribute('aria-selected', String(j === i)));
    return true;
  }
  if ((e.key === 'Enter' || e.key === 'Tab') && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    acPick(ta, box, opts[i].dataset.handle);
    return true;
  }
  if (e.key === 'Escape') { box.hidden = true; e.stopPropagation(); return true; }
  return false;
}

// ───────────── 모달 ─────────────
function openModal(html, onOpen, onClose) {
  const m = $('#modal');
  const card = $('.modal-card', m);
  card.innerHTML = html;
  m.hidden = false;
  document.body.style.overflow = 'hidden';
  S.onModalClose = onClose || null;
  if (onOpen) onOpen(card);
}
function closeModal() {
  const m = $('#modal');
  if (m.hidden) return;
  m.hidden = true;
  $('.modal-card', m).innerHTML = '';
  document.body.style.overflow = '';
  const cb = S.onModalClose;
  S.onModalClose = null;
  if (cb) cb();
}
function confirmBox(msg, okLabel) {
  return new Promise(resolve => {
    let done = false;
    const finish = v => { if (!done) { done = true; resolve(v); } };
    openModal(`<div class="confirm"><p>${esc(msg)}</p><div class="row">
        <button type="button" class="btn" data-c="0">취소</button>
        <button type="button" class="btn btn-primary" data-c="1">${esc(okLabel)}</button></div></div>`,
      card => {
        // 모달 카드는 계속 재사용되므로 카드가 아니라 이번 내용(.confirm)에 붙여야 확인 창이 쌓이지 않습니다
        $('.confirm', card).addEventListener('click', e => {
          const b = e.target.closest('[data-c]');
          if (b) { const v = b.dataset.c === '1'; finish(v); closeModal(); }
        });
        $('[data-c="1"]', card).focus();
      },
      () => finish(false));
  });
}
function modalHead(title) {
  return `<div class="modal-head"><h3>${esc(title)}</h3><button type="button" class="icon-btn" data-act="close" aria-label="닫기">✕</button></div>`;
}

function defaultAu() {
  if (S.homeAu !== 'all') return Number(S.homeAu) || 0;
  const last = Number(store.get(K.lastAu) || 0);
  return S.aus.has(last) ? last : 0;
}
// 휴대폰 폭: 홈 위의 작성창 대신 하단 메뉴의 작성 단추로 씁니다
const narrow = () => { try { return matchMedia('(max-width: 720px)').matches; } catch (e) { return false; } };
function openCompose() {
  // 휴대폰에서는 숨긴 홈 작성창과 같은 임시 저장을 이어 씁니다
  const key = narrow() ? 'home' : 'new';
  openModal(modalHead('새 글') + composerHTML(key, { placeholder: '무슨 일이 일어나고 있나요?', rows: 4, auPick: true, au: defaultAu() }), card => {
    const form = $('.composer', card);
    bindComposer(form, { key, replyTo: 0, onDone: () => { closeModal(); toast('게시했습니다.'); } });
    form.elements.content.focus();
  });
}

function openReply(id) {
  const p = S.posts.get(id);
  if (!p) return;
  const u = persona(p.userId, p.au);
  const key = 'reply.' + id;
  openModal(modalHead('답글 작성') +
    `<div class="parent">${postHTML(p, { compact: true })}</div>` +
    composerHTML(key, { placeholder: `${u.displayName} 님에게 답글`, submitLabel: '답글 달기', rows: 3, au: p.au || 0, cw: store.get(K.draft(key) + '.cw') || splitCw(p).cw }), card => {
    $('.parent .post', card).classList.add('ln-bottom');
    const form = $('.composer', card);
    bindComposer(form, { key, replyTo: id, rootId: p.rootId, au: p.au || 0, onDone: () => { closeModal(); toast('답글을 달았습니다.'); } });
    form.elements.content.focus();
  });
}

function openEdit(id) {
  const p = S.posts.get(id);
  if (!p) return;
  const sp = splitCw(p);
  openModal(modalHead('글 수정') + composerHTML('edit.' + id, { value: sp.body, cw: sp.cw, submitLabel: '수정', rows: 4, au: p.au || 0 }), card => {
    const form = $('.composer', card);
    const ctx = { key: 'edit.' + id, editId: id, rootId: p.rootId, au: p.au || 0, max: p.imported ? CFG.importMax : CFG.maxPost, onDone: () => { closeModal(); toast('수정했습니다.'); } };
    bindComposer(form, ctx);
    if (ctx.media && p.media && p.media.length) { ctx.media = p.media.map(mediaItemFrom); renderTray(ctx); }
    const ta = form.elements.content;
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  });
}

async function deletePost(id) {
  const tp = S.posts.get(id);
  const ok = await confirmBox(tp && tp.userId === BOT_ID ? '이 봇 답글을 삭제하시겠습니까? 결과는 다시 굴릴 수 없습니다.' : '이 글을 삭제하시겠습니까? 타임라인과 타래에서 사라집니다.', '삭제');
  if (!ok) return;
  try {
    const p = await call('apiDeletePost', S.token, id);
    applyChanges([], [p]);
    toast('글을 삭제했습니다.');
  } catch (e) { handleErr(e); }
}

function replyTo(id) {
  if (S.view && S.view.name === 'thread' && S.thread && S.thread.ids.indexOf(id) >= 0) {
    S.thread.replyTo = id;
    updateThreadTarget();
    const ta = $('#thread-tail textarea');
    if (ta) { ta.scrollIntoView({ block: 'center' }); ta.focus(); }
    return;
  }
  openReply(id);
}

// ───────────── 화면 이동 ─────────────
const VIEWS = {
  home: { title: () => '홈', nav: 'home', render: renderHome },
  notifs: { title: () => '알림', nav: 'notifs', render: renderNotifs },
  bookmarks: { title: () => '북마크', nav: 'bookmarks', render: renderBookmarks },
  profile: { title: p => persona(p.uid, p.au || 0).displayName, nav: p => (S.me && p.uid === S.me.id ? 'profile' : ''), render: renderProfile },
  thread: { title: () => '타래', nav: '', render: renderThread },
  backup: { title: () => '백업', nav: 'backup', render: renderBackup },
  settings: { title: p => (p.onboarding ? '프로필 만들기' : (settingsSec(p.section) || { title: '설정' }).title), nav: 'settings', render: renderSettings },
  more: { title: () => '더보기', nav: 'more', render: renderMore },
  archive: { title: () => '보관함', nav: 'archive', render: renderArchive },
  import: { title: () => '마스토돈에서 가져오기', nav: 'archive', render: renderImport },
  theme: { title: () => '꾸미기', nav: 'theme', render: renderTheme },
  siteadmin: { title: () => '사이트 관리', nav: 'siteadmin', render: renderSiteAdmin },
  aus: { title: () => '구분', nav: 'aus', render: renderAus },
  plugins: { title: () => '플러그인', nav: 'more', render: renderPlugins },
  // 코드 플러그인이 더한 메뉴 모음(설정 목록처럼)
  extras: { title: () => '기타 기능', nav: 'extras', render: renderExtras },
  // 코드 플러그인이 더한 화면(#/x/<플러그인>/<화면>/<구분>/<번호>)
  // 프로필에 딸린 화면(profile: true, 예: 소개)은 그 사람의 프로필 메뉴에, 나머지는 기타 기능에 불을 켭니다
  plugin: { title: p => pluginPageTitle(p), nav: p => { const f = pluginPage(p); return f && f.pg.profile ? (S.me && String(p.id) === String(S.me.id) ? 'profile' : '') : 'extras'; }, render: renderPluginPage },
};
const viewKey = v => v.name + ':' + JSON.stringify(v.params || {});
/** 지금 화면에서 불을 켤 메뉴 */
function navKeyOf(view) { const d = view && VIEWS[view.name]; return !d ? '' : typeof d.nav === 'function' ? d.nav(view.params || {}) : d.nav; }

function go(name, params, opts) {
  params = params || {};
  opts = opts || {};
  if (S.view && isThemeEditor(S.view.name) && name !== S.view.name && S.themeDirty) {
    S.themeDirty = false;
    S.followSite = false;
    applyTheme(shownTheme());
    toast('저장하지 않은 꾸미기는 되돌렸습니다.');
  } else if (S.view && isThemeEditor(S.view.name) && name !== S.view.name) {
    applyTheme(shownTheme()); // 사이트 관리에서는 기본 꾸미기를 보여 주므로 나가면 내 꾸미기로
  }
  const hadView = !!S.view;
  if (S.view) {
    S.scroll[viewKey(S.view)] = window.scrollY;
    if (opts.root) S.stack = [];
    else if (!opts.replace) S.stack.push(S.view);
  }
  S.view = { name, params };
  document.documentElement.dataset.view = name;
  if (STATIC && !opts.noHistory) {
    // 따로 올린 사이트에서는 주소 뒤에 #/post/123 같은 표시를 붙여 뒤로 가기·알림 열기에 씁니다
    try {
      const h = routeHash(name, params);
      if (opts.root || opts.replace || !hadView) history.replaceState({ rp: S.stack.length }, '', h);
      else history.pushState({ rp: S.stack.length }, '', h);
    } catch (e) { /* noop */ }
  }
  if (name !== 'thread') S.thread = null;
  const v = VIEWS[name];
  $('#view-title').textContent = v.title(params);
  $('.topbar .back').hidden = S.stack.length === 0;
  const navKey = typeof v.nav === 'function' ? v.nav(params) : v.nav;
  $$('[data-nav]').forEach(b => {
    const k = b.dataset.nav;
    const on = k === navKey || (k === 'more' && (['backup', 'settings', 'archive', 'theme', 'siteadmin', 'aus', 'bookmarks', 'extras'].indexOf(navKey) >= 0));
    if (b.classList.contains('nav')) { if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
  });
  const el = $('#view');
  el.innerHTML = '';
  v.render(el, params);
  window.scrollTo(0, opts.restore ? (S.scroll[viewKey(S.view)] || 0) : 0);
}
function back() {
  if (STATIC && S.stack.length && history.state && history.state.rp) { history.back(); return; } // popstate가 이어 받음
  doBack();
}
function doBack() {
  const prev = S.stack.pop();
  if (!prev) return go('home', {}, { root: true });
  go(prev.name, prev.params, { replace: true, restore: true, noHistory: true });
}
function routeHash(name, params) {
  if (name === 'thread') return '#/post/' + params.id;
  if (name === 'profile') return '#/user/' + params.uid;
  if (name === 'home' || (name === 'settings' && params.onboarding)) return '#/';
  if (name === 'settings' && params.section) return '#/settings/' + params.section;
  if (name === 'plugin') return '#/x/' + params.pl + '/' + params.page + (params.au != null ? '/' + params.au : (params.id ? '/0' : '')) + (params.id ? '/' + params.id : '');
  return '#/' + name;
}
function parseHash(h) {
  const x = String(h || '').match(/^#\/x\/([a-z0-9][a-z0-9-]{1,38}[a-z0-9])\/([a-z0-9][a-z0-9-]{0,29})(?:\/(\d{1,9}))?(?:\/([A-Za-z0-9_-]{1,40}))?\/?$/);
  if (x) { const prm = { pl: x[1], page: x[2] }; if (x[3] != null) prm.au = +x[3]; if (x[4]) prm.id = x[4]; return ['plugin', prm]; }
  const m = String(h || '').match(/^#\/(post|user|notifs|bookmarks|archive|import|backup|settings|theme|siteadmin|more|aus|plugins|extras)(?:\/(\d+|[a-z]+))?\/?$/);
  if (!m) return null;
  if (m[1] === 'post') return m[2] ? ['thread', { id: +m[2] }] : null;
  if (m[1] === 'user') return m[2] && S.users.has(+m[2]) ? ['profile', { uid: +m[2] }] : null;
  if (m[1] === 'settings' && m[2] && settingsSec(m[2])) return ['settings', { section: m[2] }];
  return [m[1], {}];
}
function openHash(h, opts) {
  const r = parseHash(h);
  if (!r) return false;
  // 설정의 한 분류를 주소로 바로 열면 뒤로 가기가 분류 목록으로 가도록 목록을 먼저 깝니다
  if (r[0] === 'settings' && r[1].section && !(S.view && S.view.name === 'settings' && !S.view.params.section)) {
    go('settings', {}, opts);
    go('settings', r[1]);
    return true;
  }
  go(r[0], r[1], opts);
  return true;
}
function navTo(key, au, id) {
  if (!S.me) return;
  // 플러그인 화면(x:<플러그인>:<화면>). 기타 기능 목록·구분 칸·프로필의 단추로 열면 뒤로 가기가 그 화면으로
  if (String(key).indexOf('x:') === 0) {
    const [, pl, page] = String(key).split(':');
    const prm = { pl, page };
    if (au != null && au !== '') prm.au = Number(au) || 0;
    if (id) prm.id = String(id);
    return go('plugin', prm);
  }
  if (key === 'profile') return go('profile', { uid: S.me.id }, { root: true });
  if (S.view && S.view.name === key && !S.stack.length) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  go(key, {}, { root: true });
}

// ───────────── 홈 ─────────────
function installTipHTML() {
  const pf = platform();
  if (isStandalone() || store.get('rp.installTipClosed') || !(pf.mobile || S.installEvt)) return '';
  return `<div class="install-tip"><span>${S.installEvt ? '앱으로 설치 시 아이콘을 눌러 바로 접속할 수 있습니다.' : '홈 화면에 추가하면 앱처럼 바로 열 수 있습니다.'}</span>
      ${S.installEvt ? '<button type="button" class="link-btn" data-act="install-now">설치</button>' : '<button type="button" class="link-btn" data-act="install-help">방법 보기</button>'}
      <button type="button" class="icon-btn" data-act="install-tip-close" aria-label="안내 닫기">✕</button></div>`;
}
function homeList() {
  if (S.homeAu === 'all') return S.home;
  return S.lists[S.homeAu] || (S.lists[S.homeAu] = { ids: [], hasMore: false, loading: false, loaded: false });
}
function inHomeFilter(p) { return S.homeAu === 'all' || (p.au || 0) === Number(S.homeAu); }
function auTabsHTML() {
  if (!S.aus.size) return '';
  const tab = (v, label, dot) => `<button type="button" role="tab" data-act="home-au" data-au="${v}" aria-selected="${String(S.homeAu) === String(v)}">${esc(label)}${dot ? '<i class="dot" aria-label="새 글"></i>' : ''}</button>`;
  return `<div class="au-tabs" role="tablist" aria-label="타임라인 구분">` +
    tab('all', '전체') + tab('0', '기본', S.auNew.has(0)) +
    auList().map(a => tab(a.id, a.name, S.auNew.has(a.id))).join('') +
    `<button type="button" class="au-add" data-nav="aus" aria-label="구분 관리">+</button></div>`;
}
function renderHome(el) {
  const L = homeList();
  el.innerHTML = installTipHTML() + auTabsHTML() +
    '<div class="home-composer">' + composerHTML('home', { placeholder: '무슨 일이 일어나고 있나요?', auPick: true, au: defaultAu() }) + '</div>' +
    '<div class="new-pill-wrap"><button type="button" class="new-pill" data-act="totop" hidden></button></div>' +
    '<div class="feed" id="feed"></div><div class="feed-more" id="feed-more"></div>';
  bindComposer($('.composer', el), { key: 'home', replyTo: 0 });
  S.newCount = 0;
  if (S.homeAu !== 'all') S.auNew.delete(Number(S.homeAu));
  if (!L.loaded) {
    // 받아 둔 글 중 이 세계관 글부터 보여 주고, 서버에서 받으면 바꿉니다
    const key = S.homeAu;
    const prov = key === 'all' ? [] : cachedIds(p => p.id < ARCH_BASE() && (p.au || 0) === Number(key));
    if (prov.length) { renderIdList('#feed', prov); listLoading('#feed', true); }
    else $('#feed').innerHTML = '<div class="loading">불러오는 중…</div>';
    loadHomeFilter();
    return;
  }
  renderHomeFeed();
}
function renderHomeFeed() {
  const L = homeList();
  const name = S.homeAu === 'all' ? '' : (S.homeAu === '0' ? '기본' : auName(+S.homeAu));
  renderIdList('#feed', L.ids, name ? `‘${name}’의 글이 없습니다.` : '아직 작성된 글이 없습니다.',
    name ? '글쓰기 칸에서 구분을 선택하여 글을 작성하세요.' : '글 작성 시 상대의 화면에도 바로 나타납니다.');
  renderFeedMore();
}
async function loadHomeFilter() {
  const key = S.homeAu;
  const L = homeList();
  if (L.loading) return;
  L.loading = true;
  try {
    const r = await call('apiTimeline', S.token, 0, Number(key));
    ingest(r.posts);
    L.ids = r.posts.map(p => p.id);
    L.cuts = [];
    L.hasMore = r.hasMore;
    L.loaded = true;
    if (S.view && S.view.name === 'home' && S.homeAu === key) { listLoading('#feed', false); renderHomeFeed(); }
  } catch (e) {
    handleErr(e);
    const feed = $('#feed');
    if (feed && S.homeAu === key) {
      if ($('#feed-loading')) listLoading('#feed', false); // 먼저 보여 준 글은 그대로 둡니다
      else feed.innerHTML = emptyHTML(errMsg(e));
    }
  } finally {
    L.loading = false;
  }
}
function setHomeAu(v) {
  S.homeAu = String(v);
  store.set(K.homeAu, S.homeAu);
  go('home', {}, { root: true });
}
function renderAuTabs() {
  const old = $('#view .au-tabs');
  const html = auTabsHTML();
  if (old) { if (html) old.outerHTML = html; else old.remove(); }
  else if (html && S.view && S.view.name === 'home') {
    const c = $('#view .composer');
    if (c) c.insertAdjacentHTML('beforebegin', html);
  }
}
function renderFeedMore() {
  const m = $('#feed-more');
  if (!m) return;
  const L = homeList();
  m.innerHTML = L.hasMore
    ? '<button type="button" class="btn" data-act="more-home">이전 글 더 보기</button>'
    : (L.ids.length > 5 ? '<p class="end">마지막 글입니다.</p>' : '');
}
async function loadMoreHome(btn) {
  const L = homeList();
  const key = S.homeAu;
  if (L.loading) return;
  L.loading = true;
  btn.disabled = true;
  btn.textContent = '불러오는 중…';
  const oldest = L.ids.length ? L.ids[L.ids.length - 1] : S.lastId + 1;
  try {
    const r = await call('apiTimeline', S.token, oldest, key === 'all' ? null : Number(key));
    ingest(r.posts);
    if (r.posts.length) (L.cuts || (L.cuts = [])).push(oldest);
    r.posts.forEach(p => addSorted(L.ids, p.id));
    L.hasMore = r.hasMore;
    const feed = $('#feed');
    if (feed && S.view.name === 'home' && S.homeAu === key) {
      r.posts.forEach(p => placePost(feed, p, 'desc', true));
      linkLines(feed);
    }
  } catch (e) {
    handleErr(e);
  } finally {
    L.loading = false;
    renderFeedMore();
  }
}
function showNewPill() {
  const pill = $('.new-pill');
  if (!pill) return;
  pill.textContent = `새 글 ${S.newCount}개`;
  pill.hidden = false;
}

// ───────────── 타래 ─────────────
// 타래를 열 때: 이미 받아 둔 글(타임라인 등)이 있으면 그것부터 바로 보여 주고, 서버에서 나머지를 받아 채웁니다
function renderThread(el, params) {
  const myView = S.view;
  const known = S.posts.get(params.id);
  let shown = false;
  const scrollToStart = () => {
    const t = S.thread;
    const f = $(`#thread-list .post[data-id="${t.focusId}"], #thread-list .msg[data-id="${t.focusId}"]`);
    if (f && t.focusId !== t.rootId) f.scrollIntoView({ block: 'center' });
    else if (t.chat) window.scrollTo(0, document.documentElement.scrollHeight); // 채팅은 최근 메시지부터
  };
  const mount = (rootId, focusId, ids, au) => {
    params.rootId = rootId;
    S.thread = { rootId, focusId, ids, replyTo: 0, ctx: null, au: au || 0 };
    el.innerHTML = '<div id="thread-au"></div><p class="thread-loading" id="thread-loading" hidden>나머지 글을 불러오는 중…</p><div class="feed" id="thread-list"></div><div class="thread-tail" id="thread-tail"></div>';
    renderThreadAu();
    renderThreadList();
    renderThreadComposer();
    // 화면 이동(go)이 맨 위로 올린 다음에 움직이도록 한 박자 늦춥니다
    requestAnimationFrame(scrollToStart);
  };
  if (known && !known.deleted && !isTemp(known.id)) {
    const rootId = known.rootId || known.id;
    const ids = [];
    S.posts.forEach(p => { if (p.rootId === rootId && !isTemp(p.id)) ids.push(p.id); });
    const root = S.posts.get(rootId);
    mount(rootId, params.id, ids, (root || known).au);
    $('#thread-loading').hidden = false;
    shown = true;
  } else {
    el.innerHTML = '<div class="loading">타래를 불러오는 중…</div>';
  }
  call('apiThread', S.token, params.id).then(r => {
    if (S.view !== myView) return;
    ingest(r.posts);
    if (!shown || !S.thread || S.thread.rootId !== r.rootId || !$('#thread-list')) {
      mount(r.rootId, r.focusId, r.posts.map(p => p.id), r.au);
      return;
    }
    // 먼저 보여 준 화면에 빠진 글만 채웁니다(입력하던 글·스크롤은 그대로)
    const before = S.thread.ids.length;
    const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 80;
    r.posts.forEach(p => { if (S.thread.ids.indexOf(p.id) < 0) S.thread.ids.push(p.id); });
    const auChanged = (S.thread.au || 0) !== (r.au || 0);
    S.thread.au = r.au || 0;
    $('#thread-loading').hidden = true;
    if (auChanged) { renderThreadAu(); renderThreadComposer(); }
    if (S.thread.ids.length !== before || auChanged) {
      const f = $(`#thread-list [data-id="${S.thread.focusId}"]`);
      const top0 = f ? f.getBoundingClientRect().top : null;
      renderThreadList();
      updateThreadTarget();
      // 위쪽에 글이 끼어들어도 보던 글이 제자리에 있게
      if (S.thread.chat && atBottom) window.scrollTo(0, document.documentElement.scrollHeight);
      else if (top0 != null) {
        const f2 = $(`#thread-list .post[data-id="${S.thread.focusId}"], #thread-list .msg[data-id="${S.thread.focusId}"]`);
        if (f2) window.scrollBy(0, f2.getBoundingClientRect().top - top0);
      }
    }
  }).catch(e => {
    if (S.view !== myView) return;
    if (shown) { const l = $('#thread-loading'); if (l) l.hidden = true; handleErr(e, true); return; }
    el.innerHTML = emptyHTML(errMsg(e));
    handleErr(e, true);
  });
}
function renderThreadAu() {
  const box = $('#thread-au');
  if (!box || !S.thread) return;
  if (!S.aus.size && !S.thread.au) { box.innerHTML = ''; return; }
  const name = auName(S.thread.au) || '기본';
  box.innerHTML = `<div class="thread-au"><span>구분</span><b>${esc(name)}</b>${isChatAu(S.thread.au) ? '<span class="au-mode">채팅 형식</span>' : ''}
    <button type="button" class="link-btn" data-act="thread-au">변경</button></div>`;
}
function openThreadAu() {
  if (!S.thread) return;
  const cur = S.thread.au || 0;
  const opts = [{ id: 0, name: '기본' }].concat(auList());
  openModal(modalHead('이 타래의 구분') + `<form class="stack au-choose" id="au-choose">
      <p class="lead">타래의 글 모두(가져온 글 포함)가 선택한 구분으로 옮겨 가고, 그 구분에서 정한 이름·이미지로 보입니다.</p>
      <div class="checks">${opts.map(a => `<label class="check"><input type="radio" name="au" value="${a.id}"${a.id === cur ? ' checked' : ''}><span>${esc(a.name)}${a.chat ? ' <small>채팅 형식</small>' : ''}</span></label>`).join('')}</div>
      <p class="form-err" role="alert"></p>
      <div class="row"><button type="submit" class="btn btn-primary">옮기기</button><button type="button" class="btn" data-act="close">취소</button></div>
    </form>`, card => {
    const form = $('#au-choose', card);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const v = Number((form.querySelector('input[name=au]:checked') || {}).value || 0);
      const btn = $('[type=submit]', form);
      if (v === cur) { closeModal(); return; }
      btn.disabled = true;
      try {
        const rootId = S.thread.rootId;
        await call('apiSetThreadAu', S.token, rootId, v);
        forgetArchive();
        S.thread.ids.forEach(id => { const p = S.posts.get(id); if (p) p.au = v; });
        S.thread.au = v;
        Object.keys(S.lists).forEach(k => { S.lists[k].loaded = false; });
        closeModal();
        renderThreadAu();
        renderThreadList();
        renderThreadComposer();
        const nm = auName(v) || '기본';
        toast(`‘${nm}’${ro(nm)} 이동했습니다.`);
      } catch (ex) {
        if (isAuthErr(ex)) return expired();
        $('.form-err', form).textContent = errMsg(ex);
      } finally { btn.disabled = false; }
    });
  });
}
function threadPosts() {
  const posts = S.thread.ids.map(id => S.posts.get(id))
    .filter(p => p && p.rootId === S.thread.rootId)
    .sort((a, b) => (a.createdAt - b.createdAt) || (a.id - b.id));
  const hasReply = new Set(posts.filter(p => !p.deleted).map(p => p.replyToId));
  return posts.filter(p => !p.deleted || hasReply.has(p.id));
}
function renderThreadList() {
  const list = $('#thread-list');
  if (!list) return;
  const posts = threadPosts();
  const chat = isChatAu(S.thread.au);
  const was = S.thread.chat;
  S.thread.chat = chat;
  list.classList.toggle('is-chat', chat);
  if (was !== undefined && was !== chat && $('#thread-tail .composer')) renderThreadComposer(); // 보기 방식이 바뀌면 입력칸 문구도
  if (!posts.length) { list.innerHTML = emptyHTML('이 타래의 글이 모두 지워졌습니다.'); return; }
  if (chat) { list.innerHTML = chatHTML(posts); return; }
  list.innerHTML = posts.map((p, i) => postHTML(p, {
    prevId: i ? posts[i - 1].id : 0, inThread: true, focus: p.id === S.thread.focusId && p.id !== S.thread.rootId,
  })).join('');
  linkLines(list);
}
// ───────────── 채팅 형식으로 보는 타래 ─────────────
// 같은 사람이 5분 안에 이어 보낸 메시지는 한 덩어리로 묶고, 날짜가 바뀌면 구분선을 넣습니다.
// 내 메시지는 오른쪽, 상대는 왼쪽. 바로 앞 메시지가 아닌 글에 단 답글은 원래 글을 짧게 인용합니다.
const CHAT_GROUP_MS = 5 * 60 * 1000;
function dayLabel(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 ${'일월화수목금토'[d.getDay()]}요일`;
}
function clockLabel(ts) {
  const d = new Date(ts);
  const h = d.getHours();
  return `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}:${pad(d.getMinutes())}`;
}
function quoteText(p) {
  if (!p) return '이 타래에 없는 글';
  if (p.deleted) return '삭제된 메시지';
  const sp = splitCw(p);
  if (sp.cw) return 'CW: ' + sp.cw;
  const t = plainText(sp.body).replace(/\s+/g, ' ').trim() || (p.media && p.media.length ? '이미지' : '');
  return t.length > 60 ? t.slice(0, 60) + '…' : t;
}
/** 봇 표시. 이름이 이미 '봇'이면 겹치니 붙이지 않습니다 */
function botTag(u) { return u && u.bot && String(u.displayName || '').trim() !== '봇' ? '<span class="bot-tag">봇</span>' : ''; }
function chatHTML(posts) {
  let out = '', lastDay = '', group = null;
  const flush = () => { if (group) out += chatGroupHTML(group); group = null; };
  posts.forEach((p, i) => {
    const day = new Date(p.createdAt).toDateString();
    if (day !== lastDay) { flush(); out += `<div class="chat-day"><span>${dayLabel(p.createdAt)}</span></div>`; lastDay = day; }
    if (!group || group.uid !== p.userId || p.createdAt - group.last > CHAT_GROUP_MS) { flush(); group = { uid: p.userId, items: [], last: 0 }; }
    group.items.push({ p, prevId: i ? posts[i - 1].id : 0 });
    group.last = p.createdAt;
  });
  flush();
  return out;
}
function chatGroupHTML(g) {
  const au = S.thread.au || 0;
  const u = persona(g.uid, au);
  const mine = !!(S.me && g.uid === S.me.id);
  const auAttr = au && S.aus.has(au) ? ` data-au="${au}"` : '';
  const msgs = g.items.map((it, i) => msgHTML(it.p, it.prevId, i === g.items.length - 1, mine)).join('');
  return `<div class="msg-group ${mine ? 'mine' : 'theirs'}" style="--c:${esc(u.color)}">
    ${mine ? '' : `<button type="button" class="msg-av" data-act="profile" data-uid="${u.id}"${auAttr} aria-label="${esc(u.displayName)} 프로필">${avatar(u, 'sm')}</button>`}
    <div class="msg-col">${mine ? '' : `<div class="msg-name">${esc(u.displayName)}${botTag(u) ? ' ' + botTag(u) : ''}</div>`}${msgs}</div>
  </div>`;
}
function msgHTML(p, prevId, last, mine) {
  const cls = ['msg'];
  if (p.id === S.thread.focusId && p.id !== S.thread.rootId) cls.push('is-focus');
  const time = `<time title="${fullTime(p.createdAt)}">${clockLabel(p.createdAt)}</time>`;
  if (p.deleted) {
    return `<div class="${cls.join(' ')} is-deleted" data-id="${p.id}"><div class="bubble"><p class="gone">삭제된 메시지입니다.</p></div>${last ? `<div class="msg-meta">${time}</div>` : ''}</div>`;
  }
  // 바로 앞 메시지가 아닌 글에 단 답장: 말풍선 위에 한 줄 글자로만 알려 줍니다(누르면 원래 메시지로)
  let quote = '';
  if (p.replyToId && p.replyToId !== prevId) {
    const parent = S.posts.get(p.replyToId);
    const who = parent && parent.rootId === p.rootId ? persona(parent.userId, parent.au).displayName : '';
    quote = `<button type="button" class="msg-reply" data-act="chat-jump" data-id="${p.replyToId}"><span class="msg-reply-who">${who ? `<b>${esc(who)}</b>에게 답장` : '답장'}</span><span class="msg-reply-text">${esc(quoteText(parent))}</span></button>`;
  } else if (p.orphan) {
    quote = '<span class="msg-reply">가져오지 않은 글에 단 답장</span>';
  }
  if (p.pending) {
    cls.push('is-pending');
    return `<div class="${cls.join(' ')}" data-id="${p.id}" aria-busy="true">${quote}<div class="bubble">${postBodyHTML(p, { inThread: true })}</div><div class="msg-meta"><span class="sending">보내는 중…</span></div></div>`;
  }
  const meta = [];
  if (p.editedAt) meta.push(`<span class="edited" title="${fullTime(p.editedAt)}">수정됨</span>`);
  if (p.pub) meta.push('<span class="pub-badge" title="로그인 없이 열람 가능한 게시물입니다.">공개</span>');
  if (p.imported) meta.push(`<span class="edited" title="${esc(p.sourceUri || '')}">마스토돈에서 가져옴</span>`);
  if (last) meta.push(time);
  return `<div class="${cls.join(' ')}" data-id="${p.id}">
    ${quote}
    <div class="bubble">${postBodyHTML(p, { inThread: true })}</div>
    ${meta.length ? `<div class="msg-meta">${meta.join('')}</div>` : ''}
    <div class="msg-acts">
      <button type="button" class="link-btn" data-act="reply" data-id="${p.id}">답글</button>
      ${bookmarkBtnHTML(p)}
      <button type="button" class="link-btn" data-act="share" data-id="${p.id}">공유</button>
      ${mine ? `<button type="button" class="link-btn" data-act="edit" data-id="${p.id}">수정</button><button type="button" class="link-btn" data-act="delete" data-id="${p.id}">삭제</button>` : ''}
      ${isMyBot(p) ? `<button type="button" class="link-btn" data-act="delete" data-id="${p.id}">삭제</button>` : ''}
    </div>
  </div>`;
}
/** 인용을 누르면 원래 메시지로 */
function chatJump(id) { jumpTo(id); }

function threadTarget() {
  const live = threadPosts().filter(p => !p.deleted);
  const chosen = S.thread.replyTo && S.posts.get(S.thread.replyTo);
  if (chosen && !chosen.deleted) return chosen;
  S.thread.replyTo = 0;
  return live[live.length - 1] || null;
}
function replyingHTML(target) {
  const tu = persona(target.userId, target.au);
  if (S.thread.chat) {
    return `<span><b>${esc(tu.displayName)}</b> 님의 메시지에 답장: ${esc(quoteText(target))}</span>` +
      '<button type="button" class="link-btn" data-act="reply-last">취소</button>';
  }
  return `<span><b>${esc(tu.displayName)}</b> 님의 ${S.thread.replyTo ? '선택한 글에 답글' : '마지막 글에 이어서'}</span>` +
    (S.thread.replyTo ? '<button type="button" class="link-btn" data-act="reply-last">마지막 글에 달기</button>' : '');
}
function renderThreadComposer() {
  const tail = $('#thread-tail');
  if (!tail) return;
  const target = threadTarget();
  if (!target) { tail.innerHTML = ''; return; }
  const key = 'thread.' + S.thread.rootId;
  const chat = !!S.thread.chat;
  tail.innerHTML = '<div class="thread-dock" id="thread-dock">' + composerHTML(key, {
    placeholder: chat ? '메시지 입력' : '이 타래에 이어 쓰기', submitLabel: chat ? '보내기' : '이어 쓰기', au: S.thread.au || 0, grow: true,
    cw: store.get(K.draft(key) + '.cw') || splitCw(target).cw,
    // 채팅에서는 마지막 메시지에 이어 쓰는 게 기본이라, 특정 메시지에 답장할 때만 줄을 보여 줍니다
    replyHTML: `<p class="replying" style="--c:${esc(persona(target.userId, target.au).color)}"${chat && !S.thread.replyTo ? ' hidden' : ''}>${replyingHTML(target)}</p>`,
  }) + `</div><div class="row thread-save">
      <button type="button" class="link-btn" data-act="thread-export" data-fmt="log">이 타래를 텍스트로 저장</button>
      <button type="button" class="link-btn" data-act="thread-export" data-fmt="html">웹 페이지로 저장</button></div>`;
  const ctx = {
    key, replyTo: target.id, rootId: S.thread.rootId, au: S.thread.au || 0, keepCw: true,
    onDone: () => {
      S.thread.replyTo = 0;
      if (ctx.setBig) ctx.setBig(false); // 보내면 다시 두 줄로
      updateThreadTarget();
      setTimeout(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' }), 30);
    },
  };
  S.thread.ctx = ctx;
  bindComposer($('.composer', tail), ctx);
  watchDock($('#thread-dock'));
}

// ───── 모바일 타래 입력창(받침) ─────
// 받침 높이를 --dock-h 로 알려 줘서 글 목록 끝이 받침에 가리지 않게 합니다
let dockObs = null;
function watchDock(dock) {
  if (dockObs) dockObs.disconnect();
  if (!dock || !window.ResizeObserver) return;
  dockObs = new ResizeObserver(() => {
    document.documentElement.style.setProperty('--dock-h', Math.ceil(dock.getBoundingClientRect().height) + 'px');
  });
  dockObs.observe(dock);
}
// 화면 키보드 높이(--kb)와 실제로 보이는 높이(--vvh). 아이폰·안드로이드 모두 키보드가 열려도
// 페이지 크기는 그대로라서, 보이는 영역(visualViewport) 기준으로 받침을 키보드 바로 위에 올립니다
(function trackViewport() {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement;
  const set = () => {
    const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    root.style.setProperty('--kb', (kb > 40 ? kb : 0) + 'px'); // 주소창이 접히고 펴지는 작은 차이는 무시
    root.style.setProperty('--vvh', Math.round(vv.height) + 'px');
    root.classList.toggle('kb-open', kb > 40);
  };
  vv.addEventListener('resize', set);
  vv.addEventListener('scroll', set);
  set();
})();
function updateThreadTarget() {
  if (!S.thread) return;
  const target = threadTarget();
  if (!target) { renderThreadComposer(); return; }
  if (!S.thread.ctx || !$('#thread-tail .composer')) { renderThreadComposer(); return; }
  S.thread.ctx.replyTo = target.id;
  const line = $('#thread-tail .replying');
  if (line) {
    line.style.setProperty('--c', persona(target.userId, target.au).color);
    line.innerHTML = replyingHTML(target);
    line.hidden = !!(S.thread.chat && !S.thread.replyTo);
  }
}

// ───────────── 프로필 ─────────────
const FIELDS_MAX = 3;
/** 자기소개 아래 프로필 항목(라벨·내용) */
function fieldsHTML(fields) {
  const list = (Array.isArray(fields) ? fields : []).filter(f => f && f.name && f.value).slice(0, FIELDS_MAX);
  if (!list.length) return '';
  return `<dl class="p-fields">${list.map(f => `<div><dt>${esc(f.name)}</dt><dd>${renderText(f.value)}</dd></div>`).join('')}</dl>`;
}
function joined(ts) { const d = new Date(ts); return `${d.getFullYear()}년 ${d.getMonth() + 1}월에 가입`; }
// 프로필 탭: 글 / 이미지(첨부가 있는 글, GitHub판) / 링크(본문에 주소가 있는 글)
const LINK_RE = /https?:\/\/[^\s<>"']/i;
function profTabs() {
  return [
    { id: '', label: '글', empty: '아직 작성한 글이 없습니다.' },
    CF ? { id: 'media', label: '이미지', empty: '이미지를 첨부한 글이 없습니다.' } : null,
    { id: 'links', label: '링크', empty: '링크가 있는 글이 없습니다.' },
  ].filter(Boolean).concat(pluginProfTabs());
}
function profTab(id) { return profTabs().find(t => t.id === (id || '')) || profTabs()[0]; }
function profMatch(p, tab) {
  if (tab === 'media') return !!(p.media && p.media.length);
  if (tab === 'links') return LINK_RE.test(p.content || '');
  return true;
}
function renderProfile(el, params) {
  const au = params.au != null && (params.au === 0 || S.aus.has(params.au)) ? params.au : null;
  const tab = profTab(params.tab);
  const base = user(params.uid);
  const u = persona(params.uid, au || 0);
  const mine = S.me && u.id === S.me.id;
  // 이 사람이 모습을 정해 둔 세계관들
  const worlds = auList().filter(a => a.profiles && a.profiles[u.id]);
  const chip = (v, label, on) => `<button type="button" class="au-chip" data-act="profile-au" data-uid="${u.id}" data-au="${v}" aria-pressed="${on}">${label}</button>`;
  const chips = S.aus.size
    ? `<div class="p-worlds" role="group" aria-label="구분별 프로필">${chip('', '모든 글', au == null)}${chip(0, '기본', au === 0)}` +
      worlds.map(a => chip(a.id, `${avatar(persona(u.id, a.id), 'xs')}${esc(a.name)}`, au === a.id)).join('') + '</div>'
    : '';
  const editBtn = mine
    ? (au ? `<button type="button" class="btn" data-act="au-persona" data-au="${au}">이 구분의 프로필 수정</button>` : '<button type="button" class="btn" data-set="profile">프로필 편집</button>')
    : '';
  el.innerHTML = `<div style="--c:${esc(u.color)}">
      <div class="p-header">${base.headerUrl ? `<img src="${esc(base.headerUrl)}" alt="" referrerpolicy="no-referrer">` : ''}</div>
      <div class="p-body">
        <div class="p-top">${avatar(u, 'lg')}${editBtn}</div>
        <h3 class="p-name">${esc(u.displayName)}</h3>
        <div class="p-handle">@${esc(u.handle)}${au ? ` <span class="au-tag">${esc(auName(au))}</span>` : ''}</div>
        ${!au && base.bio ? `<p class="p-bio">${renderText(base.bio)}</p>` : ''}
        ${!au ? fieldsHTML(base.fields) : ''}
        <div class="p-meta">${!au && u.createdAt ? joined(u.createdAt) : ''}</div>
        ${chips}
      </div>
      <div class="p-tabs"><div class="p-tablist" role="tablist" aria-label="${au ? esc(auName(au)) + '의 글' : au === 0 ? '기본 구분의 글' : '글'}">${profTabs().map(t =>
        `<button type="button" role="tab" data-act="profile-tab" data-tab="${t.id}" aria-selected="${t.id === tab.id}">${esc(t.label)}</button>`).join('')}</div>${pluginProfButtons().map(b =>
        `<button type="button" class="p-tab-go" data-nav="x:${esc(b.pl)}:${esc(b.page)}" data-au="${au || 0}" data-id="${u.id}">${esc(b.label)}<svg><use href="#i-back"/></svg></button>`).join('')}</div>
    </div>
    <div class="feed" id="plist"><div class="loading">불러오는 중…</div></div>
    <div class="feed-more" id="pmore"></div>`;
  const myView = S.view;
  if (tab.plugin) { // 플러그인이 더한 탭: 글 목록 대신 플러그인이 그림
    S.prof = { uid: u.id, au, tab: tab.id, ids: [], hasMore: false, cursor: 0, loaded: false, plugin: true };
    renderPluginProfTab();
    return;
  }
  S.prof = { uid: u.id, au, tab: tab.id, ids: [], hasMore: false, cursor: 0, loaded: false };
  const prov = cachedIds(p => p.userId === u.id && p.id < ARCH_BASE() && (au == null || (p.au || 0) === au) && profMatch(p, tab.id));
  if (prov.length) { S.prof.ids = prov; renderProfList(); listLoading('#plist', true); }
  fetchProf(true).then(() => {
    if (S.view !== myView) return;
    listLoading('#plist', false);
    renderProfList();
  }).catch(e => {
    if (S.view === myView) { if (prov.length) listLoading('#plist', false); else $('#plist').innerHTML = emptyHTML(errMsg(e)); }
    handleErr(e, true);
  });
}
/** 프로필 글 한 쪽. 링크 탭은 서버가 조금씩 찾아 주므로 한 쪽이 찰 때까지(최대 몇 번) 이어서 받습니다 */
async function fetchProf(first) {
  const st = S.prof;
  const myView = S.view;
  const want = 15;
  let found = [];
  let rounds = 0;
  let cursor = first ? 0 : st.cursor;
  let hasMore = true;
  do {
    const r = await call('apiUserPosts', S.token, st.uid, cursor, st.au, st.tab || '');
    if (S.view !== myView || S.prof !== st) return;
    ingest(r.posts);
    found = found.concat(r.posts.map(p => p.id));
    cursor = r.cursor;
    hasMore = r.hasMore;
    rounds++;
  } while (st.tab === 'links' && hasMore && found.length < want && rounds < 8);
  if (first) st.ids = [];
  found.forEach(id => addSorted(st.ids, id));
  Object.assign(st, { hasMore, cursor, loaded: true });
}
function renderProfList() {
  renderIdList('#plist', S.prof.ids, profTab(S.prof.tab).empty);
  const m = $('#pmore');
  if (m) m.innerHTML = S.prof.hasMore ? '<button type="button" class="btn" data-act="more-list" data-kind="prof">이전 글 더 보기</button>' : '';
}

// ───────────── 알림 ─────────────
function markNotifsRead(maxId) {
  S.notifRead = Math.max(S.notifRead, maxId || 0, S.lastId);
  store.set(K.notifRead(S.me.id), S.notifRead);
  S.unread = 0;
  updateBadges();
}
/** 알림창에서 삭제한 알림(서버가 기준, 여기 것은 서버 답을 받기 전 잠깐 보이지 않게 하는 용도) */
// 알림창에서 지운 알림: 이 기기에 적어 두어, 새로 열 때 서버 답이 오기 전에도 보이지 않게 합니다
// (저장소는 글자만 담으므로 JSON으로 넣고 꺼냅니다)
function notifHidden() {
  let h = null;
  try { h = JSON.parse(store.get(K.notifHide(S.me.id)) || 'null'); } catch (e) { h = null; }
  return h && typeof h === 'object' ? { before: Number(h.before) || 0, ids: Array.isArray(h.ids) ? h.ids.map(Number) : [] } : { before: 0, ids: [] };
}
function isNotifHidden(id) {
  const h = notifHidden();
  return id <= h.before || h.ids.indexOf(id) >= 0;
}
function saveNotifHidden(h) { h.ids = h.ids.slice(-300); store.set(K.notifHide(S.me.id), JSON.stringify(h)); }
async function hideNotif(id) {
  if (!S.notif) return;
  const h = notifHidden();
  if (h.ids.indexOf(id) < 0) h.ids.push(id);
  saveNotifHidden(h);
  removeId(S.notif.ids, id);
  renderNotifList();
  try {
    await call('apiHideNotification', S.token, id);
    toast('알림을 삭제했습니다.');
  } catch (e) {
    const h2 = notifHidden();
    h2.ids = h2.ids.filter(x => x !== id);
    saveNotifHidden(h2);
    if (S.notif && S.posts.has(id)) { addSorted(S.notif.ids, id); renderNotifList(); }
    handleErr(e);
  }
}
async function clearNotifs() {
  if (!S.notif || !S.notif.ids.length) return;
  if (!(await confirmBox('알림을 모두 삭제하시겠습니까? 글은 삭제되지 않습니다.', '모두 삭제'))) return;
  try {
    await call('apiClearNotifications', S.token);
    saveNotifHidden({ before: Math.max(S.lastId || 0, S.notif.ids[0] || 0), ids: [] });
    S.notif.ids = [];
    S.notif.hasMore = false;
    renderNotifList();
    toast('알림을 모두 삭제했습니다.');
  } catch (e) { handleErr(e); }
}
function renderNotifs(el) {
  el.innerHTML = '<div class="list-tools"><button type="button" class="btn btn-sm" data-act="notif-clear">알림 모두 삭제</button></div>' +
    '<div class="feed" id="nlist"><div class="loading">불러오는 중…</div></div><div class="feed-more" id="nmore"></div>';
  const myView = S.view;
  S.notif = { ids: [], hasMore: false, cursor: 0 };
  markNotifsRead(0);
  const meId = S.me.id;
  const prov = cachedIds(p => p.userId !== meId && p.id < ARCH_BASE() && (p.mentions || []).indexOf(meId) >= 0 && !isNotifHidden(p.id));
  if (prov.length) { S.notif.ids = prov; renderNotifList(); listLoading('#nlist', true); }
  call('apiNotifications', S.token, 0).then(r => {
    if (S.view !== myView) return;
    ingest(r.posts);
    Object.assign(S.notif, { ids: r.posts.map(p => p.id), hasMore: r.hasMore, cursor: r.cursor });
    listLoading('#nlist', false);
    renderNotifList();
    markNotifsRead(r.posts.length ? r.posts[0].id : 0);
  }).catch(e => {
    if (S.view === myView) { if (prov.length) listLoading('#nlist', false); else $('#nlist').innerHTML = emptyHTML(errMsg(e)); }
    handleErr(e, true);
  });
}
function renderNotifList() {
  renderIdList('#nlist', S.notif.ids, '아직 받은 멘션이 없습니다.', '누군가 나를 멘션하거나 내 글에 답글을 달면 이곳에 표시됩니다.');
  const m = $('#nmore');
  if (m) m.innerHTML = S.notif.hasMore ? '<button type="button" class="btn" data-act="more-list" data-kind="notif">이전 알림 더 보기</button>' : '';
  const t = $('.list-tools [data-act="notif-clear"]');
  if (t) t.hidden = !S.notif.ids.length;
}

// ───────────── 북마크 ─────────────
function bookmarkBtnHTML(p) {
  if (!S.me || !p.id || p.pending || p.deleted || p.id >= ARCH_BASE()) return '';
  const on = !!(S.bookmarks && S.bookmarks.has(p.id));
  return `<button type="button" class="link-btn bm-btn" data-act="bookmark" data-id="${p.id}" aria-pressed="${on}">${on ? '북마크 해제' : '북마크'}</button>`;
}
function paintBookmark(id) {
  const on = S.bookmarks.has(id);
  $$(`[data-act="bookmark"][data-id="${id}"]`).forEach(b => { b.setAttribute('aria-pressed', String(on)); b.textContent = on ? '북마크 해제' : '북마크'; });
}
async function toggleBookmark(id) {
  if (!S.bookmarks) S.bookmarks = new Set();
  const on = !S.bookmarks.has(id);
  if (on) S.bookmarks.add(id); else S.bookmarks.delete(id);
  paintBookmark(id);
  try {
    await call('apiBookmark', S.token, id, on);
    toast(on ? '북마크에 추가했습니다.' : '북마크에서 삭제했습니다.');
    if (!on && S.bm && S.view && S.view.name === 'bookmarks') { removeId(S.bm.ids, id); renderBmList(); }
  } catch (e) {
    if (on) S.bookmarks.delete(id); else S.bookmarks.add(id);
    paintBookmark(id);
    handleErr(e);
  }
}
function renderBookmarks(el) {
  el.innerHTML = '<div class="feed" id="blist"><div class="loading">불러오는 중…</div></div><div class="feed-more" id="bmore"></div>';
  const myView = S.view;
  S.bm = { ids: [], hasMore: false, cursor: '' };
  call('apiBookmarks', S.token, 0).then(r => {
    if (S.view !== myView) return;
    ingest(r.posts);
    Object.assign(S.bm, { ids: r.posts.map(p => p.id), hasMore: r.hasMore, cursor: r.cursor });
    renderBmList();
  }).catch(e => {
    if (S.view === myView) $('#blist').innerHTML = emptyHTML(errMsg(e));
    handleErr(e, true);
  });
}
function renderBmList() {
  // 북마크한 순서(최근에 북마크한 것부터) 그대로 보여 줍니다
  renderIdList('#blist', S.bm.ids, '북마크한 글이 없습니다.', '글 아래의 [북마크]를 누르면 이곳에 모입니다.');
  const m = $('#bmore');
  if (m) m.innerHTML = S.bm.hasMore ? '<button type="button" class="btn" data-act="more-list" data-kind="bm">이전 북마크 더 보기</button>' : '';
}
async function loadMoreList(kind, btn) {
  const st = kind === 'prof' ? S.prof : kind === 'bm' ? S.bm : S.notif;
  if (!st || st.loading) return;
  st.loading = true;
  btn.disabled = true;
  btn.textContent = '불러오는 중…';
  try {
    if (kind === 'prof') { await fetchProf(false); renderProfList(); return; }
    const r = kind === 'bm' ? await call('apiBookmarks', S.token, st.cursor)
      : await call('apiNotifications', S.token, st.cursor);
    ingest(r.posts);
    if (kind === 'bm') r.posts.forEach(p => { if (st.ids.indexOf(p.id) < 0) st.ids.push(p.id); });
    else r.posts.forEach(p => addSorted(st.ids, p.id));
    st.hasMore = r.hasMore;
    st.cursor = r.cursor;
    if (kind === 'bm') renderBmList(); else renderNotifList();
  } catch (e) {
    handleErr(e);
  } finally {
    st.loading = false;
  }
}

// ───────────── 설정·프로필 만들기 ─────────────
function profileFormUser(form) {
  return Object.assign({}, S.me, {
    displayName: form.elements.displayName.value.trim() || S.me.handle,
    color: form.dataset.color || S.me.color,
    avatarUrl: form.elements.avatarUrl.value.trim(),
  });
}
// 설정: 분류 목록 → 분류를 누르면 그 설정만. 구분·플러그인은 각자의 화면으로 바로 갑니다
const SETTINGS_SECS = [
  { id: 'profile', title: '프로필', icon: 'i-user', sub: () => '이름, 소개, 프로필 항목, 캐릭터 색, 이미지' },
  { id: 'notify', title: '알림', icon: 'i-bell', sub: () => (STATIC ? '앱 알림, 이메일, 알림 조건' : '이메일, 알림 조건') },
  { id: 'device', title: '이 기기', icon: 'i-device', sub: () => 'CW 펼치기, 빠른 시작, 홈 화면에 추가' },
  { id: 'site', title: '사이트', icon: 'i-link', sub: () => ['사이트 주소', CF ? '구글 도우미' : '', mediaOn() ? '이미지 저장 위치' : ''].filter(Boolean).join(', ') },
  { id: 'bot', title: '자동봇', icon: 'i-dice', show: () => !!CFG.bot, sub: () => '봇 아이디와 이름, 문구 목록' },
  { id: 'aus', title: '구분', icon: 'i-globe', nav: 'aus', sub: () => '구분별 이름·이미지·색' },
  { id: 'plugins', title: '플러그인', icon: 'i-puzzle', nav: 'plugins', show: () => !!CFG.plugins, sub: () => '자동봇 명령, 꾸미기 테마 추가' },
  { id: 'account', title: '계정', icon: 'i-key', sub: () => '비밀번호 변경, 로그아웃' },
];
function settingsSec(id) {
  const sec = SETTINGS_SECS.find(x => x.id === id && !x.nav);
  return sec && (!sec.show || sec.show()) ? sec : null;
}
function settingsListHTML() {
  return `<div class="set-list">${SETTINGS_SECS.filter(x => !x.show || x.show()).map(x =>
    `<button type="button" data-set="${x.id}"><svg><use href="#${x.icon}"/></svg>
      <span class="set-text"><b>${esc(x.title)}</b><small>${esc(x.sub())}</small></span><svg class="set-go"><use href="#i-back"/></svg></button>`).join('')}</div>`;
}
function settingsProfileHTML(u, ob) {
  const colors = CFG.colors.slice();
  const custom = colors.indexOf(u.color) < 0;
  return `    <form id="profile-form" class="stack" data-color="${esc(u.color)}" novalidate>
      <div class="compact" id="pf-preview"></div>
      <label>이름 <small>타임라인에 표시되는 이름, 30자까지</small>
        <input name="displayName" maxlength="30" value="${esc(u.displayName)}" required></label>
      <label>아이디 <small>변경할 수 없습니다</small><input value="@${esc(u.handle)}" disabled></label>
      <label>소개 <small>300자까지</small><textarea class="field" name="bio" rows="4" maxlength="300">${esc(u.bio)}</textarea></label>
      <fieldset class="fs"><legend>프로필 항목 <small>라벨과 내용, ${FIELDS_MAX}개까지</small></legend>
        <div class="pf-fields">
          ${Array.from({ length: FIELDS_MAX }, (_, i) => {
            const f = (u.fields || [])[i] || {};
            return `<div class="pf-field">
              <input name="fieldName${i}" maxlength="20" placeholder="라벨" aria-label="${i + 1}번째 항목의 라벨" value="${esc(f.name || '')}">
              <input name="fieldValue${i}" maxlength="100" placeholder="내용" aria-label="${i + 1}번째 항목의 내용" value="${esc(f.value || '')}">
            </div>`;
          }).join('')}
        </div>
      </fieldset>
      <fieldset class="fs"><legend>캐릭터 색 <small>이름과 타래 선에 사용됩니다</small></legend>
        <div class="swatches">
          ${colors.map(c => `<button type="button" class="swatch" style="--sw:${c}" data-color="${c}" aria-label="${c}" aria-pressed="${c === u.color}"></button>`).join('')}
          <label class="swatch swatch-custom" aria-label="직접 선택" ${custom ? `style="--sw:${esc(u.color)}"` : ''} aria-pressed="${custom}"><input type="color" value="${esc(u.color)}" data-custom-color></label>
        </div>
      </fieldset>
      <fieldset class="fs"><legend>프로필 이미지</legend>
        <div class="img-field">
          <span id="pf-av" class="pf-av">${avatar(u)}</span>
          <div class="controls">
            <div class="row"><span class="btn file-btn">이미지 업로드<input type="file" accept="image/*" data-upload="avatar"></span>
              <button type="button" class="link-btn" data-clear="avatarUrl">삭제</button></div>
            <input name="avatarUrl" placeholder="또는 이미지 주소 (https://…)" value="${esc(u.avatarUrl)}" spellcheck="false">
          </div>
        </div>
      </fieldset>
      <fieldset class="fs"><legend>헤더 이미지</legend>
        <div class="img-field">
          <span class="prev-header" id="pf-hd" style="${u.headerUrl ? `background-image:url('${esc(u.headerUrl)}')` : ''}"></span>
          <div class="controls">
            <div class="row"><span class="btn file-btn">이미지 업로드<input type="file" accept="image/*" data-upload="header"></span>
              <button type="button" class="link-btn" data-clear="headerUrl">삭제</button></div>
            <input name="headerUrl" placeholder="또는 이미지 주소 (https://…)" value="${esc(u.headerUrl)}" spellcheck="false">
          </div>
        </div>
      </fieldset>
      <p class="form-err" role="alert"></p>
      <div><button class="btn btn-primary" type="submit">${ob ? '시작하기' : '프로필 저장'}</button></div>
    </form>`;
}
function settingsBodyHTML(id) {
  if (id === 'notify') return `    <p class="lead">사이트를 닫아 두었을 때 앱 알림이나 이메일로 알려 드립니다. ${STATIC ? '앱 알림은 기기마다, 이메일은 계정마다 조건을 정하며' : '설정은 계정별로 적용되며'} 암호화하여 저장됩니다.</p>
    <form id="notify-form" class="stack" novalidate>
      ${STATIC ? `<div class="push-box" id="push-box">
        <p class="push-title"><b>이 기기로 바로 받기</b> <small>별도의 앱을 설치하지 않아도 이 사이트 이름으로 알림을 받습니다.</small></p>
        <p class="push-state" id="push-state">확인 중…</p>
        <div class="row"><button type="button" class="btn btn-primary" data-act="push-on" hidden>이 기기에서 켜기</button>
          <button type="button" class="btn" data-act="install-help" data-push-install hidden>홈 화면에 추가하는 방법</button>
          <button type="button" class="link-btn" data-act="push-off" hidden>이 기기에서 끄기</button></div>
        <fieldset class="fs push-prefs" id="push-prefs" hidden><legend>이 기기 알림 조건 <small>바꾸면 바로 저장됩니다</small></legend>
          <label class="check"><input type="radio" name="pEvents" value="mentions"><span>나를 멘션하거나 내 글에 답글이 달렸을 때</span></label>
          <label class="check"><input type="radio" name="pEvents" value="all"><span>상대가 글을 올릴 때마다</span></label>
          <label class="check"><input type="checkbox" name="pOnlyAway"><span>사이트 화면을 보고 있을 때는 이 기기로 보내지 않기 <small>어느 기기에서든 사이트를 보고 있으면 보내지 않습니다</small></span></label>
          <label class="check"><input type="checkbox" name="pPreview"><span>알림에 글 앞부분 표시 <small>이 기기에서만 해독되도록 암호화하여 전달됩니다</small></span></label>
          <p class="hint-line" id="push-prefs-state" role="status"></p>
        </fieldset>
        <p class="hint-line" id="push-devices"></p>
      </div>
      <h3>이메일 알림</h3>
      <p class="hint-line">앱 알림과 별도로 이메일로도 받을 수 있습니다.</p>` : ''}
      <label>이메일 <small>사이트 관리자의 Gmail 계정에서 발송됩니다. <span id="mail-quota"></span></small>
        <input name="email" type="email" autocomplete="email" spellcheck="false" placeholder="you@example.com"></label>
      <fieldset class="fs"><legend>${STATIC ? '이메일 알림 조건' : '알림 조건'}</legend>
        <label class="check"><input type="radio" name="events" value="mentions"><span>나를 멘션하거나 내 글에 답글이 달렸을 때</span></label>
        <label class="check"><input type="radio" name="events" value="all"><span>상대가 글을 올릴 때마다</span></label>
      </fieldset>
      <label class="check"><input type="checkbox" name="onlyAway"><span>사이트 화면을 보고 있을 때는 보내지 않기 <small>다른 탭이나 앱으로 이동하면 1분 이내에 다시 발송합니다</small></span></label>
      <label class="check"><input type="checkbox" name="preview"><span>알림에 글 앞부분 표시 <small>이메일은 내용이 메일 서버를 거쳐 전달됩니다</small></span></label>
      <p class="hint-line">같은 사람에게는 5분에 한 번만 발송하며, 그 사이 올라온 글 수는 다음 알림에 함께 표시됩니다.</p>
      <p class="form-err" role="alert"></p>
      <div class="row"><button type="submit" class="btn btn-primary">${STATIC ? '이메일 알림 저장' : '알림 설정 저장'}</button><button type="button" class="btn" data-act="notify-test">시험 알림 보내기</button></div>
      <p class="result" id="notify-result" role="status"></p>
    </form>`;
  if (id === 'device') return `    <h3>읽기</h3>
    <label class="check"><input type="checkbox" id="cw-open-all"${S.cwOpenAll ? ' checked' : ''}><span>CW(내용 경고) 글 항상 펼치기 <small>이 기기에만 적용됩니다</small></span></label>
    <label class="check"><input type="checkbox" id="fast-start"${fastStartOn() ? ' checked' : ''}><span>빠른 시작 <small>마지막으로 본 타임라인을 이 기기에 저장해 두었다가 사이트를 열면 바로 표시합니다. 글 내용이 이 기기의 브라우저에 암호화 없이 저장되며, 로그아웃하거나 기능을 끄면 삭제됩니다.</small></span></label>
    <h3>앱처럼 쓰기</h3>
    <p class="lead">휴대폰 홈 화면에 추가하면 아이콘을 눌러 주소창 없이 바로 열 수 있습니다.</p>
    <button type="button" class="btn" data-act="${S.installEvt ? 'install-now' : 'install-help'}">${S.installEvt ? '앱 설치' : '홈 화면에 추가하는 방법'}</button>`;
  if (id === 'site') return `    <h3>사이트 주소와 공유 링크</h3>
    <p class="lead">글의 ‘공유’ 링크와 알림이 이 주소로 열립니다. Cloudflare에 연결한 도메인을 입력하세요. 링크를 받은 사람도 로그인해야 글을 열람할 수 있습니다.</p>
    ${siteFormHTML()}
    ${CF ? `<h3>구글 도우미 <small>선택</small></h3>
    <p class="lead">이미지 업로드, 이메일 알림, 드라이브 백업은 구글 계정으로 처리합니다. 설치 안내의 ‘구글 도우미’에 따라 만든 뒤, 웹 앱 URL과 도우미 비밀값을 입력하고 연결하세요.</p>
    <form id="helper-form" class="stack" novalidate>
      <p class="hint-line" id="helper-state">연결 상태 확인 중…</p>
      <label>웹 앱 URL <small>…/exec 로 끝나는 주소</small><input name="url" inputmode="url" autocapitalize="off" spellcheck="false" placeholder="https://script.google.com/macros/s/…/exec"></label>
      <label>도우미 비밀값 <small>도우미의 setup 실행 기록에 나온 값</small><input name="secret" type="password" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
      <p class="form-err" role="alert"></p>
      <div class="row"><button type="submit" class="btn">연결</button><button type="button" class="btn" data-act="helper-off" hidden>연결 해제</button></div>
    </form>` : ''}
    ${mediaOn() ? `<h3>이미지 저장 위치</h3>
    <p class="lead">글에 첨부한 이미지를 저장할 곳입니다. 글은 암호화하지만 이미지 파일은 암호화하지 않으며, 이미지 주소를 아는 사람은 열람할 수 있습니다. 저장 위치를 변경해도 이미 업로드한 이미지는 이동하지 않습니다.</p>
    <form id="media-form" class="stack" novalidate>
      <label class="check"><input type="radio" name="store" value="drive"><span>구글 드라이브 <small>기본. 구글 도우미를 연결해야 사용할 수 있으며, 도우미를 만든 계정의 ‘역극 이미지’ 폴더에 저장됩니다</small></span></label>
      <label class="check"><input type="radio" name="store" value="r2"><span>Cloudflare R2 <small>설치 안내의 ‘이미지를 R2에 저장하기’대로 R2 버킷을 연결한 사이트에서만 선택할 수 있습니다</small></span></label>
      <p class="hint-line" id="media-state"></p>
    </form>` : ''}`;
  if (id === 'bot') return `    <p class="lead">글에서 봇을 호출하고 명령을 작성하면 봇이 결과를 답글로 답니다. 결과는 서버에서 정해지므로 누구도 미리 알거나 선택할 수 없으며, 글을 수정해도 다시 굴리지 않습니다.</p>
    <div class="bot-help" id="bot-help">${botHelpHTML(botUser().handle)}</div>
    <form id="bot-form" class="stack" novalidate>
      <label>봇 아이디 <small>영문·숫자·_ 2~20자. 글에서 @아이디로 호출합니다</small><input name="handle" maxlength="20" autocapitalize="off" spellcheck="false" value="${esc(botUser().handle)}"></label>
      <label>봇 이름 <small>답글에 표시되는 이름, 30자까지</small><input name="name" maxlength="30" value="${esc(botUser().displayName)}"></label>
      <label class="check"><input type="checkbox" name="auto"><span>호출하지 않아도 응답 <small>글에 [2d6] 같은 명령만 작성해도 봇이 응답합니다</small></span></label>
      <fieldset class="fs"><legend>문구 목록 <small>[목록 이름]으로 호출하면 그 목록에서 한 줄을 선택합니다</small></legend>
        <div class="bot-lists" id="bot-lists"></div>
        <button type="button" class="btn" data-bot-add>목록 추가</button>
      </fieldset>
      <p class="form-err" role="alert"></p>
      <div><button class="btn btn-primary" type="submit">자동봇 저장</button></div>
    </form>`;
  if (id === 'account') return `    <h3>비밀번호 변경</h3>
    <form id="pw-form" class="stack" novalidate>
      <label>현재 비밀번호<input name="old" type="password" autocomplete="current-password"></label>
      <label>새 비밀번호 <small>6자 이상</small><input name="pw1" type="password" autocomplete="new-password"></label>
      <label>새 비밀번호 확인<input name="pw2" type="password" autocomplete="new-password"></label>
      <p class="form-err" role="alert"></p>
      <div><button class="btn" type="submit">비밀번호 변경</button></div>
    </form>
    <h3>로그아웃</h3>
    <p class="lead">이 기기에서만 로그아웃합니다.</p>
    <button type="button" class="btn btn-danger" data-act="logout">로그아웃</button>`;
  return '';
}
function renderSettings(el, params) {
  const u = S.me;
  const ob = !!params.onboarding;
  const sec = ob ? null : settingsSec(params.section);
  if (!ob && !sec) {
    el.innerHTML = `<div class="page page-flush">${settingsListHTML()}</div>`;
    return;
  }
  el.innerHTML = `<div class="page">
    ${ob ? '<p class="lead">타임라인에 표시될 이름과 프로필을 설정해 주세요. 설정에서 언제든 변경할 수 있습니다.</p>' : ''}
    ${ob || sec.id === 'profile' ? settingsProfileHTML(u, ob) : settingsBodyHTML(sec.id)}
  </div>`;
  const pf = $('#profile-form', el);
  if (pf) bindProfileForm(pf, ob);
  const pw = $('#pw-form', el);
  if (pw) bindPasswordForm(pw);
  const notifyForm = $('#notify-form', el);
  if (notifyForm) bindNotifyForm(notifyForm);
  const siteForm = $('#site-form', el);
  if (siteForm) bindSiteForm(siteForm);
  const helperForm = $('#helper-form', el);
  if (helperForm) bindHelperForm(helperForm);
  const mediaForm = $('#media-form', el);
  if (mediaForm) bindMediaForm(mediaForm);
  const botForm = $('#bot-form', el);
  if (botForm) bindBotForm(botForm);
  const fast = $('#fast-start', el);
  if (fast) fast.addEventListener('change', () => {
    if (fast.checked) { store.del(K.fastStart); saveSnap(); toast('다음에 열 때 저장된 화면부터 바로 표시합니다.'); }
    else { store.set(K.fastStart, '0'); clearSnap(); toast('빠른 시작을 끄고 이 기기에 저장된 화면을 삭제했습니다.'); }
  });
  const cwAll = $('#cw-open-all', el);
  if (cwAll) cwAll.addEventListener('change', () => {
    S.cwOpenAll = cwAll.checked;
    if (S.cwOpenAll) store.set(K.cwOpenAll, '1'); else store.del(K.cwOpenAll);
    toast(S.cwOpenAll ? 'CW 글을 펼친 상태로 표시합니다.' : 'CW 글을 접힌 상태로 표시합니다.');
  });
}

// ───── 코드 플러그인(리치 GitHub판) ─────
// 배포할 때 묶인 public/plugins.js가 app.js보다 먼저 lychee.plugin(id, setup)으로 줄을 세워 두면, 여기서 하나씩 시작합니다.
// 훅마다 try/catch로 감싸서 한 플러그인이 오류를 내도 그 플러그인만 빠지고 사이트는 그대로 돕니다.
const PLUG = { list: [], off: new Set() };
function pluginApi(id) {
  return {
    id,
    call: (fn, ...args) => call('apiPluginCall', S.token, id, fn, args),
    esc, renderText,
    user: uid => user(Number(uid)),
    me: () => (S.me ? { id: S.me.id, handle: S.me.handle } : null),
    post: pid => S.posts.get(Number(pid)) || null,
    /** 글의 내용 경고와 본문 글자(굵게·기울임 기호 없이): { cw, text } */
    postText: p => { const sp = splitCw(p || {}); return { cw: sp.cw, text: plainText(sp.body) }; },
    /** 글에 붙은 사진의 주소(R2 사진도 바로 열 수 있는 https 주소로) */
    mediaUrl: m => mediaUrl(m),
    /** 서버가 돌려준 글(예: 투표 뒤 새 집계)을 바로 화면에 반영 */
    applyPost: p => {
      if (!p || !p.id || !S.posts.has(Number(p.id))) return;
      const old = S.posts.get(Number(p.id));
      // 플러그인 자료(ext)는 플러그인끼리 겹쳐 쓰지 않도록 합칩니다
      applyChanges([], [Object.assign({}, old, p, { ext: Object.assign({}, old.ext, p.ext) })]);
    },
    toast: msg => toast(String(msg)),
    confirm: (msg, ok) => confirmBox(String(msg), ok || '확인'),
    // ── 화면·구분·멤버 ──
    /** 구분 목록 [{ id, name, chat }]. 구분 번호 0은 '기본 구분'(구분을 고르지 않은 글) */
    aus: () => auList().map(a => ({ id: a.id, name: a.name, chat: !!a.chat })),
    auName: au => (Number(au) ? auName(Number(au)) : '기본 구분'),
    /** 사이트 멤버 [{ id, handle, displayName, avatarUrl, color }](봇 빼고) */
    members: () => Array.from(S.users.values()).filter(u => u.id > 0).map(u => ({ id: u.id, handle: u.handle, displayName: u.displayName, avatarUrl: u.avatarUrl || '', color: u.color })),
    /** 그 구분에서의 모습(구분 프로필이 없으면 기본 프로필) */
    persona: (uid, au) => { const p = persona(Number(uid), Number(au) || 0); return { id: p.id, handle: p.handle, displayName: p.displayName, avatarUrl: p.avatarUrl || '', color: p.color }; },
    avatarHTML: (uid, au, size) => avatar(persona(Number(uid), Number(au) || 0), ['xs', 'sm', 'lg'].indexOf(size) >= 0 ? size : 'sm'),
    /** 이 플러그인의 화면으로 이동. params: { au, id }, opts: { replace: true }(뒤로 가기 기록을 남기지 않고 바꿈) */
    go: (page, params, opts) => {
      const prm = { pl: id, page: String(page) };
      if (params && params.au != null) prm.au = Number(params.au) || 0;
      if (params && params.id) prm.id = String(params.id);
      go('plugin', prm, opts && opts.replace ? { replace: true } : {});
    },
    back: () => back(),
    /** 멤버 프로필 열기. tab을 주면 이 플러그인의 그 프로필 탭으로 */
    openProfile: (uid, au, tab) => {
      const prm = { uid: Number(uid) };
      if (au != null) prm.au = Number(au) || 0;
      if (tab) prm.tab = 'x:' + id + ':' + String(tab);
      go('profile', prm);
    },
    setTitle: t => { if (S.view && S.view.name === 'plugin' && S.view.params.pl === id) $('#view-title').textContent = String(t || ''); },
    /** 창 열기: html은 창 안 내용(api.modalHead(제목)로 머리를 붙일 수 있음). onOpen(상자)에서 이벤트를 연결 */
    openModal: (html, onOpen, onClose) => openModal(`<div class="pl-modal" data-plugin-page="${esc(id)}">${html}</div>`, card => { if (onOpen) onOpen($('.pl-modal', card)); }, onClose),
    closeModal: () => closeModal(),
    modalHead: t => modalHead(String(t || '')),
    emptyHTML: (t, sub) => emptyHTML(t, sub),
    errMsg: e => errMsg(e),
    // ── 이미지·파일 ──
    /** 이미지 파일을 올리고 https 주소를 돌려줍니다(구글 도우미). opt: { max: 긴 변 픽셀, kind: 'avatar'|'header'|'background' } */
    uploadImage: async (file, opt) => {
      opt = opt || {};
      const kind = ['avatar', 'header', 'background'].indexOf(opt.kind) >= 0 ? opt.kind : 'background';
      return call('apiUploadImage', S.token, await readImage(file, Math.min(Math.max(Number(opt.max) || 1600, 64), 2400)), kind);
    },
    /** 그림판(canvas)에 그릴 수 있게 이미지를 불러옵니다. 못 불러오면 null(다른 사이트가 막은 이미지 등) */
    loadImage: url => pluginLoadImage(url),
    /** 파일로 내려받기: data는 글자 또는 Blob */
    download: (name, data, mime) => {
      if (data instanceof Blob) downloadBlob(safeName(String(name || 'file')), data);
      else download(safeName(String(name || 'file.txt')), String(data == null ? '' : data), mime || 'text/plain');
    },
    // ── 확장 칸: 다른 플러그인(plugin.json의 requires에 이 플러그인을 적은 것)이 이 플러그인 화면에 더하는 칸 ──
    /** 이 플러그인의 name 칸을 채우는 켜진 확장 [{ id, hook }] */
    extensions: name => pluginExtensions(id, name),
    /** name 칸의 확장들을 box 안에 하나씩 그립니다. 돌려주는 것: [{ id, result }](각 render가 돌려준 값) */
    renderExtensions: (name, box, ctx) => renderPluginExtensions(id, name, box, ctx),
    /** 이 기기에만 두는 값(보기 방식 같은 것) */
    local: {
      get: k => { try { return JSON.parse(store.get('rp.pl.' + id + '.' + k)); } catch (e) { return null; } },
      set: (k, v) => store.set('rp.pl.' + id + '.' + k, JSON.stringify(v)),
    },
  };
}
// ── 플러그인 화면·메뉴·구분 단추·프로필 탭 ──
const PLUG_ICONS = { calendar: 'i-calendar', timeline: 'i-timeline', card: 'i-idcard', puzzle: 'i-puzzle', globe: 'i-globe', books: 'i-books', bookmark: 'i-bookmark' };
function pluginPage(p) {
  const pl = p && livePlugins().find(x => x.id === p.pl);
  const pages = pl && pl.hooks.pages;
  const pg = pages && Object.prototype.hasOwnProperty.call(pages, p.page) ? pages[p.page] : null;
  return pg && typeof pg.render === 'function' ? { pl, pg } : null;
}
function pluginPageParams(p) { return { au: p.au != null ? Number(p.au) : null, id: p.id || '' }; }
function pluginPageTitle(p) {
  const f = pluginPage(p);
  if (!f) return '플러그인';
  try { return String((typeof f.pg.title === 'function' ? f.pg.title(pluginPageParams(p)) : f.pg.title) || '플러그인').slice(0, 30); } catch (e) { return '플러그인'; }
}
function pluginFail(box, id, e) {
  // 다른 기기에서 막 끈 플러그인: 오류가 아니라 안내만
  if (/플러그인은 꺼져 있습니다|플러그인이 꺼져 있어|설치되지 않은 플러그인/.test(errMsg(e))) {
    if (box) box.innerHTML = emptyHTML('이 플러그인 화면을 열 수 없습니다.', errMsg(e));
    return;
  }
  console.error('플러그인 화면 오류: ' + id, e);
  if (box) box.innerHTML = emptyHTML('플러그인 화면을 표시하지 못했습니다.', errMsg(e));
}
function runPluginRender(box, id, fn, arg) {
  try {
    const r = fn(box, arg);
    if (r && typeof r.then === 'function') return r.catch(e => { if (isAuthErr(e)) return expired(); pluginFail(box, id, e); });
  } catch (e) { pluginFail(box, id, e); }
  return Promise.resolve();
}
function renderPluginPage(el, params) {
  const f = pluginPage(params);
  if (!f) {
    el.innerHTML = `<div class="page">${emptyHTML('이 플러그인 화면을 열 수 없습니다.', '플러그인이 꺼져 있거나 삭제되었습니다. [더보기] > [플러그인]에서 확인하세요.')}</div>`;
    return;
  }
  el.innerHTML = `<div class="pl-page" data-plugin-page="${esc(params.pl)}"></div>`;
  runPluginRender(el.firstChild, params.pl, f.pg.render, pluginPageParams(params));
}
function pluginMenus() {
  return livePlugins().flatMap(pl => (Array.isArray(pl.hooks.menu) ? pl.hooks.menu : [])
    .filter(m => m && m.label && pluginPage({ pl: pl.id, page: String(m.page) }))
    .map(m => ({ pl: pl.id, page: String(m.page), label: String(m.label).slice(0, 12), desc: String(m.desc || '').slice(0, 60), icon: PLUG_ICONS[m.icon] || 'i-puzzle' })));
}
function pluginAuLinks() {
  return livePlugins().flatMap(pl => (Array.isArray(pl.hooks.auLinks) ? pl.hooks.auLinks : [])
    .filter(l => l && l.label && pluginPage({ pl: pl.id, page: String(l.page) }))
    .map(l => ({ pl: pl.id, page: String(l.page), label: String(l.label).slice(0, 12) })));
}
/** base 플러그인의 name 칸을 채우는 켜진 확장 플러그인 */
function pluginExtensions(base, name) {
  return livePlugins().filter(pl => pl.id !== base).map(pl => {
    const ex = pl.hooks.extends && pl.hooks.extends[base];
    const hook = ex && Object.prototype.hasOwnProperty.call(ex, name) ? ex[name] : null;
    return hook ? { id: pl.id, hook } : null;
  }).filter(Boolean);
}
async function renderPluginExtensions(base, name, box, ctx) {
  const out = [];
  for (const ex of pluginExtensions(base, name)) {
    if (typeof ex.hook.render !== 'function') continue;
    const d = document.createElement('div');
    d.className = 'pl-ext';
    d.dataset.plugin = ex.id;
    box.appendChild(d);
    try { out.push({ id: ex.id, result: await ex.hook.render(d, ctx) }); } catch (e) { console.error('플러그인 확장 칸 오류: ' + ex.id, e); d.remove(); }
  }
  return out;
}
/** 프로필 탭 줄의 단추: 누르면 그 사람·그 구분으로 플러그인 화면을 엽니다(params: { au, id: 사람 번호 }) */
function pluginProfButtons() {
  return livePlugins().flatMap(pl => (Array.isArray(pl.hooks.profileButtons) ? pl.hooks.profileButtons : [])
    .filter(b => b && b.label && pluginPage({ pl: pl.id, page: String(b.page) }))
    .map(b => ({ pl: pl.id, page: String(b.page), label: String(b.label).slice(0, 10) })));
}
function pluginProfTabs() {
  // 단추(profileButtons)를 쓰는 플러그인은 탭을 넣지 않습니다(예전 리치와 함께 쓰려고 둘 다 적은 플러그인)
  return livePlugins().filter(pl => !Array.isArray(pl.hooks.profileButtons) || !pl.hooks.profileButtons.length).flatMap(pl => (Array.isArray(pl.hooks.profileTabs) ? pl.hooks.profileTabs : [])
    .filter(t => t && t.label && /^[a-z0-9-]{1,30}$/.test(String(t.id || '')) && typeof t.render === 'function')
    .map(t => ({ id: 'x:' + pl.id + ':' + t.id, label: String(t.label).slice(0, 10), plugin: pl, def: t, empty: '' })));
}
/** 왼쪽 메뉴의 '기타 기능'(플러그인이 더한 메뉴가 있을 때만) */
function renderPluginNav() {
  const box = $('#rail-plugins');
  if (!box) return;
  const html = pluginMenus().length ? `<button class="nav" data-nav="extras"${navKeyOf(S.view) === 'extras' ? ' aria-current="page"' : ''}><svg><use href="#i-grid"/></svg><span>기타 기능</span></button>` : '';
  if (box.innerHTML !== html) box.innerHTML = html;
}
/** 기타 기능: 플러그인이 더한 메뉴를 설정 목록처럼 */
function renderExtras(el) {
  const list = pluginMenus();
  el.innerHTML = list.length
    ? `<div class="page page-flush extras-page"><div class="set-list">${list.map(m => `<button type="button" data-nav="x:${esc(m.pl)}:${esc(m.page)}"><svg><use href="#${m.icon}"/></svg>
        <span class="set-text"><b>${esc(m.label)}</b>${m.desc ? `<small>${esc(m.desc)}</small>` : ''}</span><svg class="set-go"><use href="#i-back"/></svg></button>`).join('')}</div></div>`
    : emptyHTML('기타 기능이 없습니다.', CF ? '디데이·연표 같은 코드 플러그인을 설치하면 여기에 표시됩니다.' : '');
}
function renderPluginProfTab() {
  const st = S.prof;
  const box = $('#plist');
  const t = st && profTab(st.tab);
  if (!box || !t || !t.plugin) return;
  box.className = 'pl-tab';
  box.setAttribute('data-plugin-page', t.plugin.id);
  const more = $('#pmore');
  if (more) more.innerHTML = '';
  runPluginRender(box, t.plugin.id, t.def.render, { uid: st.uid, au: st.au });
}
/** 플러그인 자료가 바뀜(상대나 내 다른 기기가 저장): 그 플러그인 화면을 보고 있으면 다시 그림 */
function notePlugRev(map) {
  const prev = S.plugRev;
  S.plugRev = map || {};
  if (!prev) return;
  Object.keys(S.plugRev).filter(k => S.plugRev[k] !== prev[k]).forEach(pluginRemoteChange);
}
function pluginRemoteChange(id) {
  if (!$('#modal').hidden) return; // 창에서 고치는 중이면 건드리지 않음(저장하면 다시 그림)
  // 플러그인이 '방해하지 말 것'으로 표시한 것(재생 중인 플레이어 등)이 있으면 다시 그리지 않음
  if (document.querySelector('#view [data-pl-busy]')) return;
  const v = S.view;
  // 확장 플러그인의 자료가 바뀌면 그 확장이 붙은 플러그인의 화면도 다시 그림
  const src = PLUG.list.find(p => p.id === id);
  const ids = [id].concat(src && src.hooks.extends ? Object.keys(src.hooks.extends) : []);
  if (ids.length > 1) { ids.slice(1).forEach(b => { if (b !== id) pluginRemoteChange(b); }); }
  if (v && v.name === 'plugin' && v.params.pl === id) {
    const f = pluginPage(v.params);
    const box = $('.pl-page');
    if (!f || !box) return;
    const y = window.scrollY;
    runPluginRender(box, id, f.pg.refresh || f.pg.render, pluginPageParams(v.params)).then(() => window.scrollTo(0, y));
  } else if (v && v.name === 'profile' && S.prof && S.prof.plugin && String(S.prof.tab).indexOf('x:' + id + ':') === 0) {
    renderPluginProfTab();
  }
}
/** 그림판에 그릴 이미지: 구글 드라이브 이미지는 서버가 대신 받아 오고, 그 밖은 그 사이트가 허락할 때만 */
async function pluginLoadImage(url) {
  url = String(url || '');
  if (!SAFE_URL.test(url)) return null;
  const viaImg = src => new Promise(resolve => {
    const img = new Image();
    if (!/^blob:/.test(src)) img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
  if (CF && /^https:\/\/lh3\.googleusercontent\.com\/d\/[A-Za-z0-9_-]{2,200}$/.test(url)) {
    try {
      const r = await fetch(API_BASE + '/media/proxy', { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: S.token, url }) });
      if (r.ok) return viaImg(URL.createObjectURL(await r.blob()));
    } catch (e) { /* 아래에서 바로 시도 */ }
  }
  return viaImg(url);
}
function initPlugins() {
  const queue = (window.__lycheeQueue || []).splice(0);
  queue.forEach(({ id, setup }) => {
    if (typeof setup !== 'function' || PLUG.list.some(p => p.id === id)) return;
    try { PLUG.list.push({ id, hooks: setup(pluginApi(id)) || {} }); } catch (e) { console.error('플러그인 시작 오류: ' + id, e); }
  });
}
/** 코드 플러그인 켜짐·꺼짐을 받습니다. 바뀌었으면 true(보이는 글을 다시 그리게) */
function setCodeState(list) {
  const off = new Set((list || []).filter(x => x && !x.on).map(x => x.id));
  const same = off.size === PLUG.off.size && [...off].every(id => PLUG.off.has(id));
  PLUG.off = off;
  renderPluginNav();
  // 보고 있던 플러그인 화면·탭의 플러그인이 꺼지거나 켜지면 그 화면을 다시 그림
  if (!same && S.view && (S.view.name === 'plugin' || (S.view.name === 'profile' && S.prof && S.prof.plugin))) {
    go(S.view.name, S.view.params, { replace: true, noHistory: true, restore: true });
  }
  return !same && PLUG.list.length > 0;
}
function livePlugins() { return PLUG.list.filter(p => !PLUG.off.has(p.id)); }
function pluginExtrasHTML(p, hidden) {
  if (!PLUG.list.length || !p || p.deleted || p.pending) return '';
  const parts = livePlugins().map(pl => {
    if (typeof pl.hooks.postExtra !== 'function') return '';
    try {
      const h = pl.hooks.postExtra(p);
      return h ? `<div class="pl-extra" data-plugin="${esc(pl.id)}">${h}</div>` : '';
    } catch (e) { console.error('플러그인 postExtra 오류: ' + pl.id, e); return ''; }
  }).filter(Boolean);
  return parts.length ? `<div class="pl-extras"${hidden ? ' hidden' : ''}>${parts.join('')}</div>` : '';
}
function pluginToolsHTML() {
  return livePlugins().map(pl => (Array.isArray(pl.hooks.composerTools) ? pl.hooks.composerTools : []).map((t, i) => (t && t.label
    ? `<button type="button" class="pl-tool" data-plugin-tool="${esc(pl.id)}:${i}"${t.title ? ` title="${esc(t.title)}"` : ''}>${esc(String(t.label).slice(0, 12))}</button>` : '')).join('')).join('');
}
function runPluginTool(btn, ta) {
  const [id, i] = btn.dataset.pluginTool.split(':');
  const pl = livePlugins().find(p => p.id === id);
  const t = pl && pl.hooks.composerTools && pl.hooks.composerTools[Number(i)];
  if (!t) return;
  try {
    if (typeof t.insert === 'string') {
      const a = ta.selectionStart, b = ta.selectionEnd;
      const before = ta.value.slice(0, a);
      const text = (before && !/\s$/.test(before) ? ' ' : '') + t.insert;
      ta.setRangeText(text, a, b, 'end');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      ta.focus();
    } else if (typeof t.onClick === 'function') t.onClick(ta);
  } catch (e) { console.error('플러그인 버튼 오류: ' + id, e); }
}
async function runPluginAct(el) {
  const box = el.closest('[data-plugin]');
  const pl = livePlugins().find(p => p.id === box.dataset.plugin);
  const fn = pl && pl.hooks.actions && pl.hooks.actions[el.dataset.pluginAct];
  if (typeof fn !== 'function') return;
  const host = el.closest('[data-id]');
  const post = host ? S.posts.get(Number(host.dataset.id)) || null : null;
  if (el.disabled) return;
  el.disabled = true;
  try { await fn(el, post); } catch (e) {
    if (isAuthErr(e)) { expired(); return; }
    toast(errMsg(e));
  } finally { el.disabled = false; }
}
function renderPluginSettings(box) {
  const pl = livePlugins().find(p => p.id === box.dataset.pluginSettings);
  const st = pl && pl.hooks.settings;
  if (!st || typeof st.render !== 'function') { box.remove(); return; }
  try { st.render(box); } catch (e) { console.error('플러그인 설정 화면 오류: ' + pl.id, e); box.remove(); }
}

// ───── 플러그인 ─────
function setPlugins(list) {
  list = Array.isArray(list) ? list : [];
  const sig = JSON.stringify(list);
  if (sig === S.pluginsSig) return false;
  S.pluginsSig = sig;
  S.plugins = list;
  return true;
}
/** 새 판 안내 한 줄. 설정형은 [업데이트] 단추, 코드형은 Actions 안내 */
function pluginUpdateHTML(u, code) {
  if (!u) return '';
  return `<p class="pl-update"><b>새 버전 ${esc(u.latest)}</b>${u.installed ? ` <span>(지금 ${esc(u.installed)})</span>` : ''}${code
    ? ' <span class="pl-update-how">GitHub 저장소의 Actions → [플러그인 모두 업데이트]를 실행하면 바뀝니다.</span>'
    : ` <button type="button" class="btn" data-pl-update="${esc(u.id)}" data-url="${esc(u.url)}">업데이트</button>`}</p>`;
}
function pluginCardHTML(p, code, upd) {
  const parts = [];
  if (p.macros && p.macros.length) parts.push('봇 매크로: ' + p.macros.map(n => '[' + n + ']').join(' '));
  if (p.lists && p.lists.length) parts.push('봇 문구 목록: ' + p.lists.map(n => '[' + n + ']').join(' '));
  if (p.themes && p.themes.length) parts.push('테마: ' + p.themes.join(', '));
  if (code && p.permissions && p.permissions.length) parts.push('권한: ' + p.permissions.join(', '));
  if (code && p.requires && p.requires.length) parts.push('함께 필요: ' + p.requires.join(', ') + '(꺼 두면 이 플러그인도 멈춥니다)');
  return `<div class="pl-card${p.on ? '' : ' is-off'}" data-pl="${esc(p.id)}">
    <div class="pl-head"><strong>${esc(p.name)}</strong><span class="pl-ver">${esc(p.version || '')}</span><span class="pl-kind">${code ? '코드형' : '설정형'}</span></div>
    ${p.description ? `<p class="pl-desc">${esc(p.description)}</p>` : ''}
    ${parts.length ? `<p class="pl-meta">${parts.map(esc).join('<br>')}</p>` : ''}
    <p class="pl-meta">${p.author ? '만든 사람 ' + esc(p.author) + ' · ' : ''}<code>${esc(p.id)}</code>${p.homepage ? ` · <a href="${esc(p.homepage)}" target="_blank" rel="noopener noreferrer">설명 보기</a>` : ''}${code ? ' · 배포에 포함됨' : ''}</p>
    <div class="pl-acts">
      <label class="check"><input type="checkbox" data-pl-on${p.on ? ' checked' : ''}><span>켜기</span></label>
      ${!code && p.src ? '<button type="button" class="link-btn" data-pl-refresh>다시 받기</button>' : ''}
      ${code ? '' : '<button type="button" class="link-btn" data-pl-del>삭제</button>'}
    </div>
    ${pluginUpdateHTML(upd, code)}
    ${code ? `<div class="pl-settings" data-plugin-settings="${esc(p.id)}"></div>` : ''}
  </div>`;
}
function renderPlugins(el) {
  const myView = S.view;
  el.innerHTML = `<div class="page plugins-page">
    <p class="lead">플러그인으로 자동봇 명령과 꾸미기 테마를 추가할 수 있습니다. 설치하면 두 사람 모두에게 적용됩니다.
      ${CF ? '투표·링크 미리보기 같은 코드 플러그인은 GitHub 저장소의 Actions에서 설치합니다.' : '리치 lite에서는 설정형 플러그인(봇 명령·테마)만 사용할 수 있습니다.'}</p>
    <h3>설치한 플러그인</h3>
    <div class="pl-updates" id="pl-updates" role="status"></div>
    <div class="pl-list" id="pl-list"><p class="hint-line">불러오는 중…</p></div>
    <h3>새로 설치</h3>
    <form id="pl-url" class="pl-install" novalidate>
      <input name="url" inputmode="url" autocapitalize="off" spellcheck="false" placeholder="https://…/plugin.json" aria-label="플러그인 파일(plugin.json) 주소">
      <button class="btn btn-primary" type="submit">설치</button>
    </form>
    <div class="row"><span class="btn file-btn">파일로 설치<input type="file" accept=".json,application/json" id="pl-file"></span></div>
    <p class="form-err" role="alert" id="pl-err"></p>
    <h3>카탈로그</h3>
    <p class="hint-line">카탈로그는 플러그인 목록(index.json)을 올려 둔 곳입니다. GitHub 저장소 주소(https://github.com/계정/저장소)를 그대로 넣어도 됩니다. 10개까지 추가할 수 있습니다.</p>
    <div class="pl-cats" id="pl-cats"></div>
    <form id="pl-cat-form" class="pl-install" novalidate>
      <input name="url" inputmode="url" autocapitalize="off" spellcheck="false" placeholder="카탈로그 추가 (GitHub 저장소 또는 …/index.json 주소)" aria-label="추가할 카탈로그 주소">
      <button class="btn" type="submit">추가</button>
    </form>
    <p class="form-err" role="alert" id="pl-cat-err"></p>
    <div id="pl-cat"></div>
  </div>`;
  const err = $('#pl-err', el);
  let state = null;
  let updates = {}; // id → { latest, installed, url, kind }
  const show = r => {
    state = r;
    if (r.code) setCodeState(r.live || r.code);
    const upd = (p, code) => { const u = updates[p.id]; return u && u.kind === (code ? 'code' : 'data') && u.latest !== p.version ? u : null; };
    const all = (r.data || []).map(p => pluginCardHTML(p, false, upd(p, false))).concat((r.code || []).map(p => pluginCardHTML(p, true, upd(p, true))));
    const n = (r.data || []).filter(p => upd(p, false)).length + (r.code || []).filter(p => upd(p, true)).length;
    $('#pl-updates', el).innerHTML = n ? `<p class="pl-update-sum">새 버전이 있는 플러그인 ${n}개</p>` : '';
    $('#pl-list', el).innerHTML = all.length ? all.join('') : emptyHTML('아직 설치한 플러그인이 없습니다.', '카탈로그에서 선택하거나 plugin.json 주소·파일로 설치하세요.');
    $$('[data-plugin-settings]', el).forEach(box => renderPluginSettings(box));
    showCats();
    showCatalog();
  };
  // 카탈로그 목록(주소마다 삭제·순서 바꾸기). 이름은 목록을 한 번 받으면 표시
  let catNames = {};
  const catList = () => (state && (state.catalogs || (state.catalog ? [state.catalog] : []))) || [];
  const showCats = () => {
    const list = catList();
    const def = state && state.catalogDefault;
    $('#pl-cats', el).innerHTML = (list.length ? `<ol class="pl-cat-list">${list.map((u, i) => `<li data-cat-i="${i}">
        <span class="pl-cat-text">${catNames[u] ? `<b>${esc(catNames[u])}</b>` : ''}<span class="pl-cat-url">${esc(u)}</span>${u === def ? '<span class="pl-kind">기본</span>' : ''}</span>
        <span class="pl-cat-acts">${i ? `<button type="button" class="icon-btn" data-cat-up="${i}" aria-label="위로">↑</button>` : ''}<button type="button" class="link-btn" data-cat-del="${i}">삭제</button></span></li>`).join('')}</ol>` : '')
      + (state && state.catalogCustom && def && !(list.length === 1 && list[0] === def) ? '<button type="button" class="link-btn" data-cat-reset>기본 카탈로그로 되돌리기</button>' : '');
  };
  const saveCats = async (list, msg, btn) => {
    const ce = $('#pl-cat-err', el);
    ce.textContent = '';
    if (btn) btn.disabled = true;
    try { after(await call('apiPluginSetCatalogs', S.token, list), msg); return true; } catch (x) {
      if (isAuthErr(x)) { expired(); return false; }
      ce.textContent = errMsg(x);
      return false;
    } finally { if (btn) btn.disabled = false; }
  };
  const showCatalog = () => {
    const box = $('#pl-cat', el);
    box.innerHTML = catList().length
      ? '<button type="button" class="btn" data-pl-cat-load>카탈로그 목록 보기</button>'
      : '<p class="hint-line">카탈로그 주소가 없습니다. 위에 추가하면 목록에서 선택해 설치할 수 있습니다.</p>';
  };
  const catItemHTML = x => `<div class="pl-card" data-pl-cat="${esc(x.id)}">
        <div class="pl-head"><strong>${esc(x.name)}</strong><span class="pl-ver">${esc(x.version)}</span><span class="pl-kind">${x.kind === 'code' ? '코드형' : '설정형'}</span></div>
        ${x.description ? `<p class="pl-desc">${esc(x.description)}</p>` : ''}
        ${x.requires && x.requires.length ? `<p class="pl-meta">함께 필요: ${x.requires.map(r => esc(r.name) + (r.installed ? '(설치됨)' : '')).join(', ')}${x.installed || x.requires.every(r => r.installed) ? '' : ' · 먼저 설치해 주세요'}</p>` : ''}
        <div class="pl-acts">${x.installed && x.newer ? `<span class="pl-meta">설치됨(지금 ${esc(x.have)}) · 새 버전 있음${x.kind === 'code' ? ' · Actions의 [플러그인 모두 업데이트]로 바꿉니다' : ''}</span>${x.kind === 'code' ? '' : ` <button type="button" class="btn" data-pl-update="${esc(x.id)}" data-url="${esc(x.url)}">업데이트</button>`}`
          : x.installed ? '<span class="pl-meta">설치됨</span>'
          : x.kind === 'code' ? (CF
            ? (x.byId ? `<span class="pl-meta">GitHub 저장소의 Actions → [플러그인 설치]에 <code>${esc(x.id)}</code>를 입력해 설치합니다</span>`
              : `<span class="pl-meta">GitHub 저장소의 Actions → [플러그인 설치]에 아래 주소를 입력해 설치합니다</span><span class="pl-folder"><code>${esc(x.folder || x.url)}</code><button type="button" class="link-btn" data-copy="${esc(x.folder || x.url)}">복사</button></span>`)
            : '<span class="pl-meta">리치(GitHub판) 전용입니다</span>')
          : `<button type="button" class="btn" data-pl-cat-install="${esc(x.url)}">설치</button>`}</div>
      </div>`;
  const after = (r, msg) => { show(r); if (msg) toast(msg); schedulePoll(0); };
  const run = async (btn, fn) => {
    err.textContent = '';
    if (btn) btn.disabled = true;
    try { return await fn(); } catch (x) {
      if (isAuthErr(x)) { expired(); return null; }
      err.textContent = errMsg(x);
      return null;
    } finally { if (btn) btn.disabled = false; }
  };
  // 새 판 확인(카탈로그가 있을 때만, 실패해도 조용히)
  const checkUpdates = () => {
    if (!state || !state.catalog) return;
    call('apiPluginUpdates', S.token).then(u => {
      if (S.view !== myView) return;
      updates = {};
      (u.updates || []).forEach(x => { updates[x.id] = x; });
      show(state);
    }).catch(() => { /* 다음에 */ });
  };
  call('apiPlugins', S.token).then(r => { if (S.view === myView) { show(r); checkUpdates(); } }).catch(e => handleErr(e, true));
  $('#pl-url', el).addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target;
    const url = f.elements.url.value.trim();
    if (!url) { err.textContent = 'plugin.json 주소를 입력해 주세요.'; return; }
    const r = await run($('[type=submit]', f), () => call('apiPluginInstall', S.token, { url }));
    if (r) { f.reset(); after(r, '플러그인을 설치했습니다.'); }
  });
  $('#pl-file', el).addEventListener('change', e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 64 * 1024) { err.textContent = '플러그인 파일은 64KB까지 가능합니다.'; return; }
    const fr = new FileReader();
    fr.onload = async () => {
      const r = await run(null, () => call('apiPluginInstall', S.token, { text: String(fr.result || '') }));
      if (r) after(r, '플러그인을 설치했습니다.');
    };
    fr.readAsText(file);
  });
  el.addEventListener('change', async e => {
    const box = e.target.closest('[data-pl-on]');
    if (!box) return;
    const id = box.closest('[data-pl]').dataset.pl;
    box.disabled = true;
    const r = await run(null, () => call('apiPluginSet', S.token, id, box.checked));
    if (r) after(r, box.checked ? '플러그인을 켰습니다.' : '플러그인을 껐습니다.');
    else box.checked = !box.checked;
    box.disabled = false;
  });
  el.addEventListener('click', async e => {
    const card = e.target.closest('[data-pl]');
    const id = card && card.dataset.pl;
    if (e.target.closest('[data-pl-refresh]')) {
      const r = await run(e.target.closest('button'), () => call('apiPluginRefresh', S.token, id));
      if (r) { delete updates[id]; after(r, `새 버전(${r.version})으로 업데이트했습니다.`); }
    } else if (e.target.closest('[data-pl-update]')) {
      const b = e.target.closest('[data-pl-update]');
      const uid = b.dataset.plUpdate;
      const r = await run(b, () => call('apiPluginRefresh', S.token, uid, b.dataset.url));
      if (r) { delete updates[uid]; after(r, `새 버전(${r.version})으로 업데이트했습니다.`); }
    } else if (e.target.closest('[data-pl-del]')) {
      const name = card.querySelector('.pl-head strong').textContent;
      if (!(await confirmBox(`‘${name}’ 플러그인을 삭제하시겠습니까? 이미 작성한 글과 선택해 둔 테마 색은 그대로 남습니다.`, '삭제'))) return;
      const r = await run(null, () => call('apiPluginRemove', S.token, id));
      if (r) after(r, '플러그인을 삭제했습니다.');
    } else if (e.target.closest('[data-pl-cat-load]')) {
      const b = e.target.closest('button');
      const cat = await run(b, () => call('apiPluginCatalog', S.token));
      if (!cat || S.view !== myView) return;
      const groups = cat.catalogs || [{ url: cat.catalog, name: cat.name, plugins: cat.plugins }];
      groups.forEach(g => { if (g.name) catNames[g.url] = g.name; });
      showCats();
      $('#pl-cat', el).innerHTML = groups.map(g => `<section class="pl-cat-group"><h4>${esc(g.name || '이름 없는 카탈로그')}<small>${esc(g.url)}</small></h4>
        ${g.error ? `<p class="form-err">${esc(g.error)}</p>` : g.plugins.length ? `<div class="pl-list">${g.plugins.map(catItemHTML).join('')}</div>` : '<p class="hint-line">카탈로그가 비어 있습니다.</p>'}</section>`).join('');
    } else if (e.target.closest('[data-cat-del]')) {
      const i = Number(e.target.closest('[data-cat-del]').dataset.catDel);
      const list = catList().slice();
      if (!(await confirmBox(`이 카탈로그를 목록에서 삭제하시겠습니까? 이미 설치한 플러그인은 그대로 남습니다. (${list[i]})`, '삭제'))) return;
      list.splice(i, 1);
      await saveCats(list, '카탈로그를 삭제했습니다.');
    } else if (e.target.closest('[data-cat-up]')) {
      const i = Number(e.target.closest('[data-cat-up]').dataset.catUp);
      const list = catList().slice();
      [list[i - 1], list[i]] = [list[i], list[i - 1]];
      await saveCats(list, '');
    } else if (e.target.closest('[data-cat-reset]')) {
      await saveCats(null, '기본 카탈로그로 되돌렸습니다.', e.target.closest('button'));
    } else if (e.target.closest('[data-copy]')) {
      const v = e.target.closest('[data-copy]').dataset.copy;
      try { await navigator.clipboard.writeText(v); toast('주소를 복사했습니다. GitHub의 [플러그인 설치] 칸에 붙여 넣으세요.'); } catch (x) { toast(v); }
    } else if (e.target.closest('[data-pl-cat-install]')) {
      const b = e.target.closest('button');
      const r = await run(b, () => call('apiPluginInstall', S.token, { url: b.dataset.plCatInstall }));
      if (r) {
        after(r, '플러그인을 설치했습니다.');
      }
    }
  });
  $('#pl-cat-form', el).addEventListener('submit', async e => {
    e.preventDefault();
    const ce = $('#pl-cat-err', el);
    ce.textContent = '';
    const b = $('[type=submit]', e.target);
    const url = e.target.elements.url.value.trim();
    if (!url) { ce.textContent = '추가할 카탈로그 주소를 입력해 주세요.'; return; }
    if (await saveCats(catList().concat([url]), '카탈로그를 추가했습니다.', b)) e.target.reset();
  });
}

// ───── 자동봇 설정 ─────
function botHelpHTML(handle, where) {
  const h = '@' + esc(handle);
  return `<p><code>${h} [2d6]</code> 6면 주사위 2개. <code>[d20]</code> <code>[1d100+5]</code> <code>[3d6-2]</code>도 됩니다</p>
    <p><code>${h} [선택](사과, 배, 귤)</code> 쉼표로 나눈 항목 중 하나</p>
    <p><code>${h} [운세]</code> ${where === 'modal' ? '설정 → 자동봇에서' : '아래에서'} 만든 ‘운세’ 목록에서 한 줄</p>
    ${(S.plugins || []).filter(p => p.cmds && p.cmds.length).map(p => `<p>${esc(p.name)}: ${p.cmds.map(c => `<code>[${esc(c)}]</code>`).join(' ')}</p>`).join('')}
    <p class="hint-line">한 글에 명령을 10개까지 작성할 수 있습니다. 내가 호출한 봇 답글은 삭제할 수 있지만 수정할 수는 없습니다.</p>`;
}
function botListHTML(l) {
  return `<div class="bot-list">
    <div class="row"><input name="ln" maxlength="20" placeholder="목록 이름 (예: 운세)" value="${esc(l.name || '')}" aria-label="목록 이름">
      <button type="button" class="link-btn" data-bot-del>목록 삭제</button></div>
    <textarea class="field" rows="4" placeholder="한 줄에 하나씩 (예: 대길)" aria-label="문구, 한 줄에 하나씩">${esc((l.items || []).join('\n'))}</textarea>
  </div>`;
}
function bindBotForm(form) {
  const myView = S.view;
  const box = $('#bot-lists', form);
  let color = botUser().color;
  const show = b => {
    color = b.color;
    form.elements.handle.value = b.handle;
    form.elements.name.value = b.displayName;
    form.elements.auto.checked = !!b.auto;
    box.innerHTML = (b.lists || []).map(botListHTML).join('');
    const help = $('#bot-help');
    if (help) help.innerHTML = botHelpHTML(b.handle);
  };
  call('apiGetBot', S.token).then(b => { if (S.view === myView) show(b); }).catch(e => handleErr(e, true));
  $('[data-bot-add]', form).addEventListener('click', () => {
    box.insertAdjacentHTML('beforeend', botListHTML({}));
    const last = box.lastElementChild;
    if (last) $('input', last).focus();
  });
  box.addEventListener('click', e => {
    const b = e.target.closest('[data-bot-del]');
    if (b) b.closest('.bot-list').remove();
  });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('.form-err', form);
    const btn = $('[type=submit]', form);
    err.textContent = '';
    btn.disabled = true;
    const lists = $$('.bot-list', box).map(row => ({ name: $('input', row).value.trim(), items: $('textarea', row).value }));
    try {
      const b = await call('apiSaveBot', S.token, {
        handle: form.elements.handle.value.trim().replace(/^@/, ''), name: form.elements.name.value.trim(),
        color, auto: form.elements.auto.checked, lists,
      });
      setBot({ id: b.id, handle: b.handle, displayName: b.displayName, color: b.color, avatarUrl: '', headerUrl: '', bio: '', bot: true });
      show(b);
      toast('자동봇 설정을 저장했습니다. 이제 @' + b.handle + ' (으)로 호출합니다.');
    } catch (x) {
      if (isAuthErr(x)) return expired();
      err.textContent = errMsg(x);
    } finally { btn.disabled = false; }
  });
}
/** 봇 이름·사진을 눌렀을 때: 프로필 대신 사용법 */
function botInfo() {
  const b = botUser();
  openModal(modalHead(b.displayName + ' @' + b.handle) +
    `<div class="bot-info"><p class="lead">글에서 호출하면 서버에서 결과를 정해 답글로 달아 주는 자동봇입니다.</p>
    <div class="bot-help">${botHelpHTML(b.handle, 'modal')}</div>
    <div class="row"><button type="button" class="btn" data-act="bot-settings">봇 설정</button></div></div>`);
}

function bindHelperForm(form) {
  const myView = S.view;
  const show = h => {
    $('#helper-state', form).textContent = h.connected ? '연결됨: ' + h.url : '아직 연결되지 않았습니다.';
    form.elements.url.value = h.connected ? h.url : '';
    form.elements.secret.value = '';
    form.elements.secret.placeholder = h.connected ? '변경할 때만 입력하세요' : '';
    $('[data-act="helper-off"]', form).hidden = !h.connected || h.fixed;
    form.querySelectorAll('input, [type=submit]').forEach(x => { x.disabled = !!h.fixed; });
    if (h.fixed) $('#helper-state', form).textContent += ' (서버 설정으로 지정되어 있습니다)';
  };
  call('apiGetHelper', S.token).then(h => { if (S.view === myView) show(h); }).catch(e => handleErr(e, true));
  const save = async (url, secret, btn) => {
    const err = $('.form-err', form);
    err.textContent = '';
    btn.disabled = true;
    try {
      const h = await call('apiSetHelper', S.token, url, secret);
      show(h);
      toast(h.connected ? '구글 도우미를 연결했습니다.' : '구글 도우미 연결을 해제했습니다.');
      if (mediaOn()) refreshMediaInfo(); // 이미지 저장 위치가 바뀌었을 수 있음
    } catch (e) {
      if (isAuthErr(e)) return expired();
      err.textContent = errMsg(e);
    } finally { btn.disabled = false; }
  };
  form.addEventListener('submit', e => {
    e.preventDefault();
    save(form.elements.url.value.trim(), form.elements.secret.value.trim(), $('[type=submit]', form));
  });
  $('[data-act="helper-off"]', form).addEventListener('click', async e => {
    e.stopPropagation();
    if (await confirmBox('구글 도우미 연결을 해제하시겠습니까? 이미지 업로드·메일 알림·드라이브 백업이 중지됩니다.', '해제')) save('', '', e.target);
  });
}

/** 설정: 이미지 저장 위치(구글 드라이브 / Cloudflare R2) */
function showMediaInfo(form, m) {
  S.media = m;
  form.elements.store.forEach(r => {
    r.checked = r.value === m.pref;
    r.disabled = r.value === 'r2' && !m.r2;
  });
  const where = { drive: '구글 드라이브', r2: 'Cloudflare R2' };
  $('#media-state', form).textContent = m.store
    ? `현재 ${where[m.store]}에 저장합니다.` + (m.pref === 'drive' && m.store === 'r2' ? ' (구글 도우미가 연결되지 않아 R2를 사용합니다)' : '')
    : '지금은 이미지를 저장할 곳이 없습니다. 위의 구글 도우미를 먼저 연결하세요.';
}
function refreshMediaInfo() {
  return call('apiMediaInfo', S.token).then(m => {
    S.media = m;
    const f = $('#media-form');
    if (f) showMediaInfo(f, m);
    return m;
  }).catch(e => handleErr(e, true));
}
function bindMediaForm(form) {
  const myView = S.view;
  if (S.media) showMediaInfo(form, S.media);
  call('apiMediaInfo', S.token).then(m => { if (S.view === myView) showMediaInfo(form, m); else S.media = m; }).catch(e => handleErr(e, true));
  form.addEventListener('change', async e => {
    const r = e.target.closest('input[name=store]');
    if (!r) return;
    form.elements.store.forEach(x => { x.disabled = true; });
    try {
      showMediaInfo(form, await call('apiSetMediaStore', S.token, r.value));
      toast('이미지 저장 위치를 변경했습니다.');
    } catch (ex) {
      handleErr(ex);
      if (S.media) showMediaInfo(form, S.media);
    }
  });
}

function bindProfileForm(form, onboarding) {
  const prev = () => {
    const u = profileFormUser(form);
    form.style.setProperty('--c', u.color);
    $('#pf-preview').innerHTML = postHTML({
      id: 0, userId: u.id, content: '이렇게 표시됩니다. 타래 선도 이 색으로 이어집니다.',
      createdAt: now(), replyToId: 0, rootId: 0, mentions: [], editedAt: 0,
    }, { user: u, inThread: true });
    $('#pf-av').innerHTML = avatar(u);
    const hd = form.elements.headerUrl.value.trim();
    $('#pf-hd').style.backgroundImage = /^https:\/\//.test(hd) ? `url("${hd.replace(/["\\]/g, '')}")` : '';
  };
  form.addEventListener('input', e => {
    if (e.target.matches('[data-custom-color]')) {
      form.dataset.color = e.target.value;
      $$('.swatch', form).forEach(s => s.setAttribute('aria-pressed', 'false'));
      const lab = e.target.closest('.swatch');
      lab.setAttribute('aria-pressed', 'true');
      lab.style.setProperty('--sw', e.target.value);
    }
    prev();
  });
  form.addEventListener('click', e => {
    const sw = e.target.closest('button.swatch');
    if (sw) {
      form.dataset.color = sw.dataset.color;
      $$('.swatch', form).forEach(s => s.setAttribute('aria-pressed', String(s === sw)));
      prev();
    }
    const clr = e.target.closest('[data-clear]');
    if (clr) { form.elements[clr.dataset.clear].value = ''; prev(); }
  });
  form.addEventListener('change', async e => {
    const inp = e.target.closest('[data-upload]');
    if (!inp || !inp.files || !inp.files[0]) return;
    const kind = inp.dataset.upload;
    const holder = inp.closest('.file-btn');
    const label = holder.firstChild.textContent;
    holder.firstChild.textContent = '업로드 중…';
    try {
      const dataUrl = await readImage(inp.files[0], kind === 'header' ? 1600 : 480);
      const url = await call('apiUploadImage', S.token, dataUrl, kind);
      form.elements[kind === 'header' ? 'headerUrl' : 'avatarUrl'].value = url;
      prev();
    } catch (err) {
      handleErr(err);
    } finally {
      holder.firstChild.textContent = label;
      inp.value = '';
    }
  });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('.form-err', form);
    const btn = $('[type=submit]', form);
    err.textContent = '';
    btn.disabled = true;
    try {
      const me = await call('apiUpdateProfile', S.token, {
        displayName: form.elements.displayName.value,
        bio: form.elements.bio.value,
        fields: Array.from({ length: FIELDS_MAX }, (_, i) => ({ name: form.elements['fieldName' + i].value, value: form.elements['fieldValue' + i].value })),
        avatarUrl: form.elements.avatarUrl.value,
        headerUrl: form.elements.headerUrl.value,
        color: form.dataset.color,
      });
      S.me = me;
      S.users.set(me.id, me);
      S.usersSig = '';
      setStrands();
      renderPresence();
      if (onboarding) { go('home', {}, { root: true }); toast('준비가 완료되었습니다. 첫 글을 올려 보세요.'); }
      else toast('프로필을 저장했습니다.');
    } catch (ex) {
      if (isAuthErr(ex)) return expired();
      err.textContent = errMsg(ex);
    } finally {
      btn.disabled = false;
    }
  });
  prev();
}

function bindPasswordForm(form) {
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('.form-err', form);
    const f = form.elements;
    err.textContent = '';
    if (f.pw1.value !== f.pw2.value) { err.textContent = '새 비밀번호가 서로 일치하지 않습니다.'; return; }
    try {
      await call('apiChangePassword', S.token, f.old.value, f.pw1.value);
      form.reset();
      toast('비밀번호를 변경했습니다.');
    } catch (ex) {
      if (isAuthErr(ex)) return expired();
      err.textContent = errMsg(ex);
    }
  });
}

function readImage(file, maxDim) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) return reject(new Error('jpg, png, webp, gif 이미지만 업로드할 수 있습니다.'));
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('파일을 읽지 못했습니다.'));
    fr.onload = () => {
      if (file.type === 'image/gif') {
        if (file.size > 3.5e6) return reject(new Error('GIF는 3.5MB 이하만 업로드할 수 있습니다.'));
        return resolve(fr.result);
      }
      const img = new Image();
      img.onerror = () => reject(new Error('이미지를 읽지 못했습니다.'));
      img.onload = () => {
        const s = Math.min(1, maxDim / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * s));
        c.height = Math.max(1, Math.round(img.height * s));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(file.type === 'image/png' ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.88));
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

function renderMore(el) {
  el.innerHTML = `<div class="menu-list">
    <button type="button" data-nav="bookmarks"><svg><use href="#i-bookmark"/></svg>북마크</button>
    <button type="button" data-nav="aus"><svg><use href="#i-globe"/></svg>구분</button>
    ${pluginMenus().length ? '<button type="button" data-nav="extras"><svg><use href="#i-grid"/></svg>기타 기능</button>' : ''}
    <button type="button" data-nav="archive"><svg><use href="#i-books"/></svg>보관함</button>
    <button type="button" data-nav="backup"><svg><use href="#i-box"/></svg>백업</button>
    <button type="button" data-nav="theme"><svg><use href="#i-palette"/></svg>꾸미기</button>
    <button type="button" data-nav="siteadmin"><svg><use href="#i-sliders"/></svg>사이트 관리</button>
    ${CFG.plugins ? '<button type="button" data-nav="plugins"><svg><use href="#i-puzzle"/></svg>플러그인</button>' : ''}
    <button type="button" data-act="${S.installEvt ? 'install-now' : 'install-help'}"><svg><use href="#i-home"/></svg>${S.installEvt ? '앱 설치' : '홈 화면에 추가'}</button>
    <button type="button" data-nav="settings"><svg><use href="#i-gear"/></svg>설정</button>
    <button type="button" data-act="logout" class="btn-danger"><svg><use href="#i-back"/></svg>로그아웃</button>
  </div>`;
}

// ───────────── 세계관(AU) ─────────────
function renderAus(el) {
  const list = auList();
  el.innerHTML = `<div class="page">
    <p class="lead">구분마다 캐릭터의 이름·이미지·색을 따로 설정할 수 있습니다. 새 타래를 작성할 때 구분을 선택하면, 그 타래에 다는 답글은 모두 같은 구분으로 이어집니다.</p>
    <form id="au-new" class="au-new" novalidate>
      <input name="name" maxlength="20" placeholder="새 구분 이름 (예: 현대 AU)" aria-label="새 구분 이름" autocomplete="off">
      <button class="btn btn-primary" type="submit">만들기</button>
      <label class="check au-new-chat"><input type="checkbox" name="chat"><span>채팅 형식으로 보기 <small>타래를 메신저처럼 말풍선으로 표시합니다. 나중에 변경할 수 있습니다.</small></span></label>
    </form>
    <p class="form-err" role="alert" id="au-err"></p>
    <div class="au-list" id="au-list">${list.length ? list.map(auCardHTML).join('')
      : emptyHTML('아직 구분이 없습니다.', '구분을 만들면 홈에서 구분별로 타임라인을 나눠 볼 수 있습니다.')}</div>
  </div>`;
  const form = $('#au-new', el);
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('#au-err');
    const btn = $('[type=submit]', form);
    err.textContent = '';
    const name = form.elements.name.value.trim();
    if (!name) { err.textContent = '구분 이름을 입력해 주세요.'; form.elements.name.focus(); return; }
    btn.disabled = true;
    try {
      const r = await call('apiSaveAu', S.token, { name, chat: form.elements.chat.checked });
      setAus(r.aus);
      go('aus', {}, { replace: true, noHistory: true });
      toast(`‘${name}’ 구분을 만들었습니다. 이 구분에서 사용할 프로필을 설정해 보세요.`);
    } catch (ex) {
      if (isAuthErr(ex)) return expired();
      err.textContent = errMsg(ex);
    } finally { btn.disabled = false; }
  });
  $('#au-list', el).addEventListener('change', async e => {
    const box = e.target.closest('input[data-au-chat]');
    if (!box) return;
    const id = +box.dataset.auChat;
    const a = S.aus.get(id);
    if (!a) return;
    box.disabled = true;
    try {
      const r = await call('apiSaveAu', S.token, { id, name: a.name, chat: box.checked });
      setAus(r.aus);
      toast(box.checked ? `‘${a.name}’ 타래를 채팅 형식으로 표시합니다. 상대 화면에도 함께 적용됩니다.` : `‘${a.name}’ 타래를 원래 형식으로 표시합니다.`);
    } catch (ex) {
      box.checked = !box.checked;
      handleErr(ex);
    } finally { box.disabled = false; }
  });
}

function auCardHTML(a) {
  const people = Array.from(S.users.values()).sort((x, y) => (x.id === S.me.id ? -1 : y.id === S.me.id ? 1 : x.id - y.id));
  return `<section class="au-card" data-au="${a.id}">
    <header class="au-card-head"><h4>${esc(a.name)}</h4>
      <button type="button" class="link-btn" data-act="au-rename" data-au="${a.id}">이름 변경</button>
      <button type="button" class="link-btn danger" data-act="au-delete" data-au="${a.id}">삭제</button></header>
    <div class="au-people">${people.map(u => {
      const pr = persona(u.id, a.id);
      const set = !!(a.profiles && a.profiles[u.id]);
      const mine = u.id === S.me.id;
      return `<div class="au-person" style="--c:${esc(pr.color)}">${avatar(pr, 'sm')}
        <span class="au-person-name"><b>${esc(pr.displayName)}</b><small>@${esc(u.handle)}${set ? '' : ' — 기본 프로필 사용'}</small></span>
        ${mine ? `<button type="button" class="btn" data-act="au-persona" data-au="${a.id}">${set ? '수정' : '프로필 설정'}</button>` : ''}</div>`;
    }).join('')}</div>
    <label class="check au-chat"><input type="checkbox" data-au-chat="${a.id}"${a.chat ? ' checked' : ''}><span>채팅 형식으로 보기 <small>이 구분의 타래를 메신저처럼 말풍선으로 표시합니다. 두 사람 모두에게 적용됩니다.</small></span></label>
    <div class="row"><button type="button" class="link-btn" data-act="home-au-go" data-au="${a.id}">이 구분의 타임라인 보기</button>
      ${pluginAuLinks().map(l => `<button type="button" class="link-btn" data-nav="x:${esc(l.pl)}:${esc(l.page)}" data-au="${a.id}">${esc(l.label)}</button>`).join('')}</div>
  </section>`;
}

function openAuRename(id) {
  const a = S.aus.get(id);
  if (!a) return;
  openModal(modalHead('구분 이름 변경') + `<form class="stack" id="au-rename-form" novalidate>
      <label>이름<input name="name" maxlength="20" value="${esc(a.name)}" autocomplete="off"></label>
      <p class="form-err" role="alert"></p>
      <div class="row"><button type="submit" class="btn btn-primary">변경</button><button type="button" class="btn" data-act="close">취소</button></div>
    </form>`, card => {
    const form = $('form', card);
    form.elements.name.select();
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const btn = $('[type=submit]', form);
      btn.disabled = true;
      try {
        const r = await call('apiSaveAu', S.token, { id, name: form.elements.name.value });
        setAus(r.aus);
        closeModal();
        afterAusChanged();
        toast('이름을 변경했습니다.');
      } catch (ex) {
        if (isAuthErr(ex)) return expired();
        $('.form-err', form).textContent = errMsg(ex);
      } finally { btn.disabled = false; }
    });
  });
}

async function deleteAu(id) {
  const a = S.aus.get(id);
  if (!a) return;
  const ok = await confirmBox(`‘${a.name}’ 구분을 삭제하시겠습니까? 글이 남아 있는 구분은 삭제할 수 없습니다.`, '삭제');
  if (!ok) return;
  try {
    const list = await call('apiDeleteAu', S.token, id);
    setAus(list);
    afterAusChanged();
    toast('구분을 삭제했습니다.');
  } catch (e) { handleErr(e); }
}

/** 이 세계관에서의 내 모습: 이름·사진·색 */
function openPersona(auId) {
  const a = S.aus.get(auId);
  if (!a) return;
  const base = S.me;
  const cur = (a.profiles && a.profiles[base.id]) || { name: '', avatarUrl: '', color: '' };
  const colors = CFG.colors.slice();
  openModal(modalHead(`‘${a.name}’에서 사용할 프로필`) + `<form class="stack persona-form" id="persona-form" data-color="${esc(cur.color || '')}" novalidate>
      <div class="compact" id="ps-preview"></div>
      <label>이름 <small>비워 두면 기본 이름(${esc(base.displayName)})</small><input name="name" maxlength="30" value="${esc(cur.name)}" placeholder="${esc(base.displayName)}"></label>
      <fieldset class="fs"><legend>프로필 이미지 <small>비워 두면 기본 이미지</small></legend>
        <div class="img-field">
          <span class="pf-av" id="ps-av"></span>
          <div class="controls">
            <div class="row"><span class="btn file-btn">이미지 업로드<input type="file" accept="image/*" data-ps-upload></span>
              <button type="button" class="link-btn" data-ps-clear>삭제</button></div>
            <input name="avatarUrl" placeholder="또는 이미지 주소 (https://…)" value="${esc(cur.avatarUrl)}" spellcheck="false">
          </div>
        </div>
      </fieldset>
      <fieldset class="fs"><legend>캐릭터 색</legend>
        <div class="swatches">
          <button type="button" class="swatch swatch-base" data-color="" aria-pressed="${!cur.color}" style="--sw:${esc(base.color)}" title="기본 색 사용">기본</button>
          ${colors.map(c => `<button type="button" class="swatch" style="--sw:${c}" data-color="${c}" aria-label="${c}" aria-pressed="${c === cur.color}"></button>`).join('')}
          <label class="swatch swatch-custom" aria-label="직접 선택"><input type="color" value="${esc(cur.color || base.color)}" data-custom-color></label>
        </div>
      </fieldset>
      <p class="form-err" role="alert"></p>
      <div class="row"><button type="submit" class="btn btn-primary">저장</button>
        ${a.profiles && a.profiles[base.id] ? '<button type="button" class="link-btn" data-ps-reset>기본 프로필로 되돌리기</button>' : ''}</div>
    </form>`, card => {
    const form = $('#persona-form', card);
    const prev = () => {
      const pr = {
        id: base.id, handle: base.handle,
        displayName: form.elements.name.value.trim() || base.displayName,
        avatarUrl: form.elements.avatarUrl.value.trim() || base.avatarUrl,
        color: form.dataset.color || base.color,
      };
      $('#ps-preview', card).innerHTML = postHTML({ id: 0, userId: base.id, content: `${a.name}에서는 이렇게 표시됩니다.`, createdAt: now(), replyToId: 0, rootId: 0, mentions: [], editedAt: 0 }, { user: pr, inThread: true });
      $('#ps-av', card).innerHTML = avatar(pr);
    };
    form.addEventListener('input', e => {
      if (e.target.matches('[data-custom-color]')) {
        form.dataset.color = e.target.value;
        $$('.swatch', form).forEach(x => x.setAttribute('aria-pressed', 'false'));
        const lab = e.target.closest('.swatch');
        lab.setAttribute('aria-pressed', 'true');
        lab.style.setProperty('--sw', e.target.value);
      }
      prev();
    });
    form.addEventListener('click', e => {
      const sw = e.target.closest('button.swatch');
      if (sw) { form.dataset.color = sw.dataset.color; $$('.swatch', form).forEach(x => x.setAttribute('aria-pressed', String(x === sw))); prev(); }
      if (e.target.closest('[data-ps-clear]')) { form.elements.avatarUrl.value = ''; prev(); }
      if (e.target.closest('[data-ps-reset]')) {
        form.elements.name.value = ''; form.elements.avatarUrl.value = ''; form.dataset.color = '';
        submitForm(form);
      }
    });
    form.addEventListener('change', async e => {
      const inp = e.target.closest('[data-ps-upload]');
      if (!inp || !inp.files || !inp.files[0]) return;
      const holder = inp.closest('.file-btn');
      const label = holder.firstChild.textContent;
      holder.firstChild.textContent = '업로드 중…';
      try {
        form.elements.avatarUrl.value = await call('apiUploadImage', S.token, await readImage(inp.files[0], 480), 'avatar');
        prev();
      } catch (err) { handleErr(err); } finally { holder.firstChild.textContent = label; inp.value = ''; }
    });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const btn = $('[type=submit]', form);
      btn.disabled = true;
      try {
        const r = await call('apiSaveAuProfile', S.token, auId, {
          name: form.elements.name.value, avatarUrl: form.elements.avatarUrl.value, color: form.dataset.color || '',
        });
        S.aus.set(r.id, r);
        S.ausSig = '';
        closeModal();
        afterAusChanged();
        toast('이 구분의 프로필을 저장했습니다.');
      } catch (ex) {
        if (isAuthErr(ex)) return expired();
        $('.form-err', form).textContent = errMsg(ex);
      } finally { btn.disabled = false; }
    });
    prev();
  });
}

/** 세계관 목록이나 모습이 바뀌면 보이는 곳을 다시 그립니다 */
function afterAusChanged() {
  const v = S.view;
  if (!v) return;
  if (v.name === 'aus' || v.name === 'profile') { go(v.name, v.params, { replace: true, restore: true, noHistory: true }); return; }
  if (v.name === 'home') renderAuTabs();
  if (v.name === 'thread') { renderThreadAu(); renderThreadComposer(); }
  repaintUsers();
}

// ───────────── 백업 ─────────────
const FORMATS = [
  { key: 'log', label: '역극 로그 (텍스트)', desc: '타래별로 묶어 시간순으로 정리합니다', ext: 'txt', mime: 'text/plain' },
  { key: 'html', label: '역극 로그 (웹 페이지)', desc: '캐릭터 색을 살려 브라우저에서 읽기 좋게', ext: 'html', mime: 'text/html' },
  { key: 'csv', label: '표 (CSV)', desc: '엑셀이나 구글 시트에서 열 수 있습니다', ext: 'csv', mime: 'text/csv' },
  { key: 'json', label: '전체 데이터 (JSON)', desc: '프로필과 글 전체. 다른 곳으로 옮길 때', ext: 'json', mime: 'application/json' },
];
function renderBackup(el) {
  if (CF) return renderBackupCf(el);
  el.innerHTML = `<div class="page">
    <p class="lead">모든 글은 사이트 관리자의 구글 시트에 암호화하여 저장되어 있습니다. 이곳에서 따로 파일로 받아 두거나 드라이브에 사본을 만들 수 있습니다.</p>
    <h3>파일로 받기</h3>
    <table class="backup-table"><tbody>
      ${FORMATS.map(f => `<tr><td><b>${f.label}</b><small>${f.desc}</small></td>
        <td><button type="button" class="btn" data-act="export" data-fmt="${f.key}" data-to="download">내려받기</button>
            <button type="button" class="btn" data-act="export" data-fmt="${f.key}" data-to="drive">드라이브에 저장</button></td></tr>`).join('')}
    </tbody></table>
    <p class="result" id="export-result">이곳에서 받는 파일은 바로 읽을 수 있는 형태라 <b>암호화되어 있지 않습니다.</b> 보관할 곳에 주의하세요. 내려받기가 되지 않는 환경이면 ‘드라이브에 저장’을 이용하세요(사이트 관리자의 드라이브 ‘역극 백업’ 폴더).</p>
    <h3>시트 전체 복사</h3>
    <p class="lead">현재 상태의 시트를 ‘역극 백업’ 폴더에 복사합니다. 글은 암호문 그대로 복사되며 암호화 키는 포함되지 않습니다. 이 사본으로 복원할 때는 사이트 관리자가 따로 보관한 키(시트 메뉴 ‘역극 관리 → 암호화 키 보기’)가 필요합니다.</p>
    <button type="button" class="btn btn-primary" data-act="sheet-backup">사본 만들기</button>
    <p class="result" id="sheet-result"></p>
    <h3>마스토돈 기록 가져오기</h3>
    <p class="lead">마스토돈에서 받은 아카이브 파일로 각자의 지난 역극을 보관함으로 가져올 수 있습니다.</p>
    <button type="button" class="btn" data-act="open-import">가져오기 화면 열기</button>
    <h3>매일 자동 백업</h3>
    <p class="lead">사이트 관리자가 시트를 열고 상단 메뉴 ‘역극 관리 → 매일 자동 백업 켜기’를 한 번 누르면 매일 새벽 사본이 저장됩니다.</p>
  </div>`;
}

/** Cloudflare 서버: 데이터베이스 통째 백업·매일 자동 백업·암호화 키 보기 */
function renderBackupCf(el) {
  el.innerHTML = `<div class="page">
    <p class="lead">모든 글은 Cloudflare 데이터베이스에 암호화하여 저장되어 있습니다. 이곳에서 따로 파일로 받아 두거나 구글 드라이브에 백업할 수 있습니다(드라이브는 설정의 ‘구글 도우미’를 연결해야 사용할 수 있습니다).</p>
    <h3>파일로 받기</h3>
    <table class="backup-table"><tbody>
      ${FORMATS.map(f => `<tr><td><b>${f.label}</b><small>${f.desc}</small></td>
        <td><button type="button" class="btn" data-act="export" data-fmt="${f.key}" data-to="download">내려받기</button>
            <button type="button" class="btn" data-act="export" data-fmt="${f.key}" data-to="drive">드라이브에 저장</button></td></tr>`).join('')}
    </tbody></table>
    <p class="result" id="export-result">이곳에서 받는 파일은 바로 읽을 수 있는 형태라 <b>암호화되어 있지 않습니다.</b> 보관할 곳에 주의하세요.</p>
    <h3>데이터베이스 전체 백업</h3>
    <p class="lead">현재 상태 전체를 드라이브의 ‘역극 백업’ 폴더에 저장합니다. 글은 암호문 그대로이며 암호화 키는 포함되지 않습니다. 복원할 때는 아래 ‘암호화 키’가 필요하니 따로 기록해 두세요.</p>
    <button type="button" class="btn btn-primary" data-act="sheet-backup">지금 백업하기</button>
    <p class="result" id="sheet-result"></p>
    <label class="check"><input type="checkbox" id="auto-backup" disabled><span>매일 자동 백업 <small>매일 새벽 3시쯤 드라이브에 저장됩니다</small></span></label>
    <p class="hint-line" id="backup-last"></p>
    <h3>암호화 키</h3>
    <p class="lead">글을 해독할 수 있는 유일한 키입니다. 사이트를 다른 곳으로 옮기거나 백업에서 복원할 때 필요합니다. 비밀번호를 한 번 더 입력하면 표시합니다.</p>
    <form id="key-form" class="row nowrap" novalidate>
      <input name="pw" type="password" autocomplete="current-password" placeholder="내 비밀번호" aria-label="내 비밀번호">
      <button type="submit" class="btn">키 보기</button>
    </form>
    <p class="form-err" id="key-err" role="alert"></p>
    <div id="key-box" hidden><p class="key-text"><code id="key-text"></code></p>
      <button type="button" class="btn" data-act="key-copy">복사</button>
      <p class="hint-line">이 키를 아는 사람은 백업 파일을 읽을 수 있습니다. 비밀번호 관리 앱처럼 안전한 곳에 보관하세요.</p></div>
    <h3>마스토돈 기록 가져오기</h3>
    <p class="lead">마스토돈에서 받은 아카이브 파일로 각자의 지난 역극을 보관함으로 가져올 수 있습니다.</p>
    <button type="button" class="btn" data-act="open-import">가져오기 화면 열기</button>
  </div>`;
  const myView = S.view;
  const auto = $('#auto-backup', el);
  const showInfo = b => {
    auto.checked = !!b.auto;
    auto.disabled = !b.helper;
    const last = $('#backup-last', el);
    last.innerHTML = !b.helper ? '자동 백업은 구글 도우미를 연결한 뒤에 켤 수 있습니다.'
      : b.last ? `마지막 백업: ${esc(new Date(b.last.at).toLocaleString('ko-KR'))} — <a href="${esc(b.last.url)}" target="_blank" rel="noopener">${esc(b.last.name)}</a>` : '아직 드라이브에 백업한 적이 없습니다.';
  };
  call('apiBackupInfo', S.token).then(b => { if (S.view === myView) showInfo(b); }).catch(e => handleErr(e, true));
  auto.addEventListener('change', async () => {
    auto.disabled = true;
    try {
      showInfo(await call('apiSetAutoBackup', S.token, auto.checked));
      toast(auto.checked ? '매일 자동 백업을 켰습니다.' : '매일 자동 백업을 껐습니다.');
    } catch (e) { auto.checked = !auto.checked; auto.disabled = false; handleErr(e); }
  });
  $('#key-form', el).addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target.elements;
    const err = $('#key-err', el);
    err.textContent = '';
    try {
      const r = await call('apiShowKey', S.token, f.pw.value);
      f.pw.value = '';
      $('#key-text', el).textContent = r.key;
      $('#key-box', el).hidden = false;
    } catch (ex) {
      if (isAuthErr(ex)) return expired();
      err.textContent = errMsg(ex);
    }
  });
}


/**
 * CSV 칸 하나. 엑셀·구글 시트는 = + - @ (와 탭·줄바꿈)으로 시작하는 칸을 수식으로 읽기 때문에
 * 글 내용에 수식을 넣어 두면 파일을 연 사람 컴퓨터에서 실행될 수 있습니다. 그런 칸은 앞에 ' 를 붙여 글자로 둡니다.
 * (아이디 칸 '@lothar'가 #NAME? 으로 깨지던 것도 같이 고쳐집니다)
 */
function csvCell(v) {
  let t = String(v == null ? '' : v);
  if (/^[=+\-@\t\r\n]/.test(t)) t = "'" + t;
  return '"' + t.replace(/"/g, '""') + '"';
}
function buildExport(fmt, data, opts) {
  opts = opts || {};
  // 이미지 자리: 묶음(zip)으로 받으면 그 안의 images/… 경로, 아니면 원래 주소
  const ref = (p, i, m) => (opts.ref && opts.ref(p, i, m)) || mediaUrl(m);
  const pics = p => (p.media || []).map((m, i) => ({ m, r: ref(p, i, m) }));
  const users = new Map(data.users.map(u => [u.id, u]));
  const aus = new Map((data.aus || []).map(a => [a.id, a]));
  const U = (id, au) => {
    const u = users.get(id) || { displayName: '알 수 없음', handle: 'unknown', color: '#888' };
    const pr = au && aus.get(au) && aus.get(au).profiles ? aus.get(au).profiles[id] : null;
    return pr ? Object.assign({}, u, { displayName: pr.name || u.displayName, avatarUrl: pr.avatarUrl || u.avatarUrl, color: pr.color || u.color }) : u;
  };
  const W = au => (au && aus.get(au) ? aus.get(au).name : '');
  const posts = data.posts.filter(p => !p.deleted).sort((a, b) => (a.createdAt - b.createdAt) || (a.id - b.id));
  const base = safeName(siteTitle() + (opts.label ? ' ' + opts.label : '') + ' ' + fileStamp());
  const F = FORMATS.find(f => f.key === fmt);
  const name = base + '.' + F.ext;

  if (fmt === 'json') {
    const clean = posts.map(p => {
      const o = Object.assign({}, p);
      delete o.pubKey; // 공개 링크 열쇠는 빼고
      if (o.media) o.media = pics(p).map(x => Object.assign({}, x.m, { url: mediaUrl(x.m) }, x.r !== mediaUrl(x.m) ? { file: x.r } : {}));
      return o;
    });
    return { name, mime: F.mime, content: JSON.stringify({ format: 'rp-sns-backup', version: 2, site: siteTitle(), exportedAt: Date.now(), users: data.users, aus: data.aus || [], posts: clean }, null, 2) };
  }
  if (fmt === 'csv') {
    const q = csvCell;
    const rows = [['번호', '작성 시각', '아이디', '이름', '구분', 'CW', '내용', '답글 대상', '타래', '수정 시각', '마스토돈 원래 주소', '이미지']];
    posts.forEach(p => {
      const u = U(p.userId, p.au);
      const sp = splitCw(p);
      rows.push([p.id, fullTime(p.createdAt), '@' + u.handle, u.displayName, W(p.au), sp.cw, sp.body, p.replyToId || '', p.rootId, p.editedAt ? fullTime(p.editedAt) : '', p.sourceUri || '',
        pics(p).map(x => x.r).join('\n')]);
    });
    return { name, mime: F.mime, content: rows.map(r => r.map(q).join(',')).join('\r\n') };
  }

  // 타래별 묶기
  const groups = new Map();
  posts.forEach(p => { if (!groups.has(p.rootId)) groups.set(p.rootId, []); groups.get(p.rootId).push(p); });
  const threads = Array.from(groups.values()).sort((a, b) => (a[0].createdAt - b[0].createdAt) || (a[0].id - b[0].id));
  const people = data.users.map(u => `${u.displayName} (@${u.handle})`).join(', ');

  if (fmt === 'log') {
    const line = '━'.repeat(28);
    let out = `${siteTitle()}${opts.label ? ' — ' + opts.label : ''}\n내보낸 시각: ${fullTime(Date.now())}\n참여: ${people}\n`;
    threads.forEach(list => {
      out += `\n${line}\n타래 #${list[0].rootId}${W(list[0].au) ? '   [' + W(list[0].au) + ']' : ''}   ${fullTime(list[0].createdAt)} 시작, 글 ${list.length}개\n${line}\n`;
      list.forEach((p, i) => {
        const u = U(p.userId, p.au);
        const prev = list[i - 1];
        const note = p.replyToId && (!prev || prev.id !== p.replyToId) ? `   (#${p.replyToId}에 답글)` : '';
        const sp = splitCw(p);
        const im = pics(p).map(x => `[이미지] ${x.r}${x.m.a ? ' — ' + x.m.a : ''}`).join('\n');
        out += `\n[${fullTime(p.createdAt)}] ${u.displayName} (@${u.handle})${note}\n${sp.cw ? '[CW] ' + sp.cw + '\n' : ''}${sp.body}${im ? (sp.body ? '\n' : '') + im : ''}\n`;
      });
    });
    return { name, mime: F.mime, content: out };
  }

  // html
  const look = exportLook();
  const css = `:root{${look.vars}}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 var(--ui)}
main{max-width:660px;margin:0 auto;padding:44px 18px 80px}h1{font:700 28px/1.3 var(--display);margin:0 0 6px}
.meta{color:var(--muted);margin:0 0 32px}section{background:var(--surface);border:1px solid var(--rule);border-radius:14px;margin:0 0 28px;overflow:hidden}
section h2{font-size:13.5px;font-weight:500;color:var(--muted);margin:0;padding:12px 20px;border-bottom:1px solid var(--rule)}
.p{position:relative;display:grid;grid-template-columns:40px 1fr;gap:12px;padding:14px 20px}
.p+.p{border-top:1px solid var(--rule)}.p.lt{border-top-color:transparent}
.p.lt:before,.p.lb:after{content:'';position:absolute;left:38.5px;width:3px;background:var(--c);border-radius:2px}
.p.lt:before{top:-1px;height:10px}.p.lb:after{top:60px;bottom:-1px}
.av{position:relative;width:40px;height:40px;border-radius:50%;display:grid;place-items:center;overflow:hidden;font:700 17px var(--display);
color:var(--c);background:color-mix(in srgb,var(--c) 18%,var(--surface))}
.av img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.n{font-weight:600;color:color-mix(in srgb,var(--c) 72%,var(--ink))}.h,.t,.r{color:var(--muted);font-size:13px}.t{float:right}
.x{margin-top:3px;font:var(--size)/var(--line) var(--body);letter-spacing:var(--track);white-space:pre-wrap;word-break:keep-all;overflow-wrap:anywhere}
.w summary{margin-top:4px;cursor:pointer;color:var(--muted);font-size:13.5px}
.m{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.m a{display:block}.m img{display:block;max-width:100%;max-height:360px;border-radius:8px;border:1px solid var(--rule)}
${look.fontCss}`;
  let body = '';
  threads.forEach(list => {
    body += `<section><h2>타래 #${list[0].rootId}${W(list[0].au) ? ' [' + esc(W(list[0].au)) + ']' : ''} — ${esc(fullTime(list[0].createdAt))} 시작, 글 ${list.length}개</h2>`;
    list.forEach((p, i) => {
      const u = U(p.userId, p.au);
      const prev = list[i - 1], next = list[i + 1];
      const cls = ['p'];
      if (prev && p.replyToId === prev.id) cls.push('lt');
      if (next && next.replyToId === p.id) cls.push('lb');
      const ini = esc(Array.from(u.displayName || '?')[0]);
      const img = u.avatarUrl ? `<img src="${esc(u.avatarUrl)}" alt="">` : '';
      const note = p.replyToId && (!prev || prev.id !== p.replyToId) ? `<div class="r">#${p.replyToId}에 답글</div>` : '';
      body += `<div class="${cls.join(' ')}" style="--c:${esc(u.color)}"><div class="av">${ini}${img}</div><div>
        <span class="n">${esc(u.displayName)}</span> <span class="h">@${esc(u.handle)}</span><span class="t">${esc(fullTime(p.createdAt))}</span>
        ${note}${(() => {
          const sp = splitCw(p);
          const im = pics(p).length ? `<div class="m">${pics(p).map(x => `<a href="${esc(x.r)}"><img src="${esc(x.r)}" alt="${esc(x.m.a || '')}" loading="lazy"></a>`).join('')}</div>` : '';
          const inner = (sp.body ? `<div class="x">${emHTML(sp.body)}</div>` : '') + im;
          return sp.cw ? `<details class="w"><summary>CW: ${esc(sp.cw)}</summary>${inner}</details>` : inner;
        })()}</div></div>`;
    });
    body += '</section>';
  });
  const title = esc(siteTitle() + (opts.label ? ' — ' + opts.label : ''));
  const html = `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>${look.links}
<style>${css}</style></head><body><main><h1>${title}</h1><p class="meta">${esc(people)}<br>내보낸 시각 ${esc(fullTime(Date.now()))}</p>
${body || '<p>글이 없습니다.</p>'}</main></body></html>`;
  return { name, mime: F.mime, content: html };
}

function download(name, content, mime) {
  const bom = mime === 'text/csv' ? '\ufeff' : '';
  downloadBlob(name, new Blob([bom + content], { type: mime + ';charset=utf-8' }));
}
function downloadBlob(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.target = '_self';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000); // 큰 묶음도 내려받기가 시작될 때까지 넉넉히
}

// ───── 이미지까지 묶어 내려받기(zip, 압축 없이 담기만) ─────
const CRC_T = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(u8) {
  let c = 0xffffffff;
  for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
/** files: [{ name, data: Uint8Array }] → zip Blob. 파일 이름은 UTF-8(한글 그대로) */
function makeZip(files) {
  const te = new TextEncoder();
  const d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const parts = [], central = [];
  let off = 0;
  files.forEach(f => {
    const name = te.encode(f.name), n = f.data.length, crc = crc32(f.data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
    lh.setUint16(10, time, true); lh.setUint16(12, date, true); lh.setUint32(14, crc, true);
    lh.setUint32(18, n, true); lh.setUint32(22, n, true); lh.setUint16(26, name.length, true);
    parts.push(lh.buffer, name, f.data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
    ch.setUint16(12, time, true); ch.setUint16(14, date, true); ch.setUint32(16, crc, true);
    ch.setUint32(20, n, true); ch.setUint32(24, n, true); ch.setUint16(28, name.length, true); ch.setUint32(42, off, true);
    central.push(ch.buffer, name);
    off += 30 + name.length + n;
  });
  const cd = central.reduce((a, b) => a + b.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cd, true); end.setUint32(16, off, true);
  return new Blob(parts.concat(central, [end.buffer]), { type: 'application/zip' });
}
/** 이미지 파일 받기: R2는 이 사이트 서버에서 바로, 드라이브는 서버가 대신 받아 넘김(다른 사이트 화면이 바로 읽지 못하게 막혀 있을 수 있어서) */
async function fetchMediaBytes(m) {
  const u = String(m.u || '');
  const r = u.indexOf('r2:') === 0
    ? await fetch(mediaUrl(m), { credentials: 'omit' })
    : await fetch(API_BASE + '/media/proxy', { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: S.token, url: u }) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const type = (r.headers.get('content-type') || '').toLowerCase();
  const ext = /png/.test(type) ? 'png' : /gif/.test(type) ? 'gif' : /webp/.test(type) ? 'webp' : 'jpg';
  return { data: new Uint8Array(await r.arrayBuffer()), ext };
}
/** 일을 n개씩 나란히 */
async function pool(list, n, fn) {
  let i = 0;
  const run = async () => { while (i < list.length) { const x = list[i++]; await fn(x); } };
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, run));
}
/**
 * 내려받기: 이미지가 있으면 글 파일과 이미지를 zip 하나로(파일 안의 이미지 자리는 images/번호-순서.확장자).
 * 받지 못한 이미지는 원래 주소로 남깁니다. 돌려주는 값: { name, zip, got, failed }
 */
async function saveExport(fmt, data, opts, onProgress) {
  const list = [];
  data.posts.filter(p => !p.deleted).forEach(p => (p.media || []).forEach((m, i) => list.push({ p, i, m })));
  if (!list.length || !CF) {
    const f = buildExport(fmt, data, opts);
    download(f.name, f.content, f.mime);
    return { name: f.name, zip: false, got: 0, failed: 0 };
  }
  const got = new Map(), files = [];
  let k = 0, failed = 0;
  await pool(list, 4, async x => {
    try {
      const r = await fetchMediaBytes(x.m);
      const path = `images/${x.p.id}-${x.i + 1}.${r.ext}`;
      got.set(x.p.id + ':' + x.i, path);
      files.push({ name: path, data: r.data });
    } catch (e) { failed++; }
    if (onProgress) onProgress(++k, list.length);
  });
  const f = buildExport(fmt, data, Object.assign({}, opts, { ref: (p, i) => got.get(p.id + ':' + i) }));
  files.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  const text = new TextEncoder().encode((f.mime === 'text/csv' ? '\ufeff' : '') + f.content);
  const name = f.name.replace(/\.[^.]+$/, '') + '.zip';
  downloadBlob(name, makeZip([{ name: f.name, data: text }].concat(files)));
  return { name, zip: true, got: files.length, failed };
}
function exportNote(r, n) {
  if (!r.zip) return `${r.name} 내려받기를 시작했습니다. 글 ${n}개.`;
  return `${r.name} 내려받기를 시작했습니다. 글 ${n}개, 이미지 ${r.got}장.` + (r.failed ? ` 받지 못한 이미지 ${r.failed}장은 원래 주소로 남겼습니다.` : '');
}

async function doExport(fmt, to, btn) {
  const out = $('#export-result');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = '준비 중…';
  try {
    const data = await call('apiExport', S.token);
    const pics = data.posts.some(p => !p.deleted && p.media && p.media.length);
    if (to === 'drive') {
      const file = buildExport(fmt, data);
      const r = await call('apiSaveBackupFile', S.token, file.name, file.content, file.mime);
      out.innerHTML = `드라이브에 저장했습니다: <a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.name)}</a>` +
        (pics ? ' 이미지는 주소로 들어갑니다. 이미지 파일까지 받으려면 ‘내려받기’를 이용하세요.' : '');
    } else {
      const r = await saveExport(fmt, data, {}, (k, n) => { btn.textContent = `이미지 받는 중 ${k}/${n}`; });
      out.textContent = exportNote(r, data.posts.length);
    }
  } catch (e) {
    handleErr(e);
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

async function exportThread(fmt) {
  if (!S.thread) return;
  const posts = threadPosts().filter(p => !p.deleted);
  const data = { users: Array.from(S.users.values()), aus: auList(), posts };
  try {
    const r = await saveExport(fmt, data, { label: '타래 ' + S.thread.rootId }, (k, n) => { if (k === 1 || k === n) toast(`이미지 받는 중 ${k}/${n}`); });
    toast(r.zip ? exportNote(r, posts.length) : '내려받기를 시작했습니다.');
  } catch (e) { handleErr(e); }
}

async function sheetBackup(btn) {
  const out = $('#sheet-result');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = CF ? '백업 중…' : '복사 중…';
  try {
    const r = await call('apiDriveBackup', S.token);
    out.innerHTML = `${CF ? '드라이브에 백업했습니다' : '사본을 만들었습니다'}: <a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.name)}</a>`;
    if (CF) call('apiBackupInfo', S.token).then(b => { const l = $('#backup-last'); if (l && b.last) l.innerHTML = `마지막 백업: ${esc(new Date(b.last.at).toLocaleString('ko-KR'))} — <a href="${esc(b.last.url)}" target="_blank" rel="noopener">${esc(b.last.name)}</a>`; }).catch(() => {});
  } catch (e) {
    handleErr(e);
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

// ───────────── 보관함 ─────────────
function fmtDate(ts) { const d = new Date(ts); return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`; }
function dateRange(a, b) {
  if (fmtDate(a) === fmtDate(b)) return fmtDate(a);
  const x = new Date(a), y = new Date(b);
  if (x.getFullYear() === y.getFullYear()) return `${fmtDate(a)} – ${y.getMonth() + 1}. ${y.getDate()}.`;
  return `${fmtDate(a)} – ${fmtDate(b)}`;
}
const nf = n => Number(n || 0).toLocaleString('ko-KR');

function renderArchive(el) {
  S.arch = {
    order: (S.arch && S.arch.order) || 'desc', filter: S.archChoice || 'auto', au: S.archAu || 'all',
    threads: [], nextOffset: 0, total: 0, totalAll: 0, posts: 0, mine: 0, loaded: false,
  };
  el.innerHTML = `<div class="arch-tools">
      <p class="arch-sum" id="arch-sum">불러오는 중…</p>
      <div class="seg seg-sm" role="group" aria-label="보기">
        <button type="button" data-act="arch-filter" data-filter="shared">함께 쓴 타래</button>
        <button type="button" data-act="arch-filter" data-filter="all">모든 타래</button>
      </div>
      <div class="seg seg-sm" role="group" aria-label="정렬">
        <button type="button" data-act="arch-order" data-order="desc">최신순</button>
        <button type="button" data-act="arch-order" data-order="asc">오래된 순</button>
      </div>
      ${S.aus.size ? `<select id="arch-au" class="sel-sm" aria-label="구분">${auOptions(S.archAu || 'all', true)}</select>` : ''}
      <button type="button" class="btn" data-act="open-import">가져오기</button>
    </div>
    <div class="feed" id="alist"></div>
    <div class="feed-more" id="amore"></div>`;
  const hit = S.archCache && S.archCache.get(archKey());
  if (hit) {
    // 이번에 한 번 열어 본 목록이면 바로 보여 주고, 뒤에서 최신으로 바꿉니다
    hit.threads.forEach(t => ingest([t.post]));
    Object.assign(S.arch, { threads: hit.threads, nextOffset: hit.nextOffset, total: hit.total, totalAll: hit.totalAll, posts: hit.posts, mine: hit.mine, filter: hit.filter, loaded: true });
    renderArchiveList();
    listLoading('#alist', true);
  }
  loadArchive(true, null, !!hit);
}
/** 보관함 내용이 바뀌면(가져오기·지우기·세계관 옮기기·상대 쪽 변경) 기억해 둔 목록을 버립니다 */
function forgetArchive() { if (S.archCache) S.archCache.clear(); }
function archKey() { const st = S.arch; return [st.order, S.archChoice || 'auto', st.au].join('|'); }

async function loadArchive(reset, btn, quiet) {
  const st = S.arch;
  if (!st || st.loading) return;
  st.loading = true;
  if (btn) { btn.disabled = true; btn.textContent = '불러오는 중…'; }
  const myView = S.view;
  try {
    // 직접 고른 보기만 기억합니다. 안 골랐으면 서버가 정함(두 사람 모두 가져왔으면 '함께 쓴 타래')
    const r = await call('apiArchive', S.token, reset ? 0 : st.nextOffset, st.order, S.archChoice || 'auto', st.au === 'all' ? null : Number(st.au));
    if (S.view !== myView) return;
    r.threads.forEach(t => ingest([t.post]));
    st.threads = reset ? r.threads : st.threads.concat(r.threads);
    Object.assign(st, { nextOffset: r.nextOffset, total: r.total, totalAll: r.totalAll, posts: r.posts, mine: r.mine, filter: r.filter, loaded: true });
    if (reset) { S.archCache = S.archCache || new Map(); S.archCache.set(archKey(), r); }
    listLoading('#alist', false);
    const y = window.scrollY;
    renderArchiveList();
    if (reset) window.scrollTo(0, quiet ? y : 0);
  } catch (e) {
    handleErr(e);
  } finally {
    listLoading('#alist', false);
    st.loading = false;
  }
}

function renderArchiveList() {
  const st = S.arch;
  $$('[data-act="arch-order"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.order === st.order)));
  $$('[data-act="arch-filter"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.filter === st.filter)));
  const sum = $('#arch-sum');
  if (sum) sum.textContent = st.posts ? `가져온 글 ${nf(st.posts)}개, 타래 ${nf(st.totalAll)}개` : '';
  const list = $('#alist');
  if (!list) return;
  const sharedEmpty = !st.threads.length && st.filter === 'shared' && st.totalAll;
  list.innerHTML = !st.threads.length && st.au !== 'all' && st.totalAll
    ? emptyHTML(`‘${st.au === '0' ? '기본' : auName(+st.au)}’의 타래가 없습니다.`, '타래를 열어 ‘구분 변경’으로 이동할 수 있습니다.')
    : sharedEmpty
    ? emptyHTML('두 사람이 함께 작성한 타래가 아직 없습니다.', '상대도 자신의 마스토돈 아카이브를 가져오면 주고받은 답글이 이어져 이곳에 표시됩니다.')
    : st.threads.length
    ? st.threads.map(t => postHTML(S.posts.get(t.post.id) || t.post, {
      threadCount: t.count, metaLine: `글 ${nf(t.count)}개, ${dateRange(t.firstAt, t.lastAt)}`,
    })).join('')
    : emptyHTML('아직 가져온 기록이 없습니다.', '마스토돈 아카이브 파일을 업로드하면 지난 역극을 타래별로 모아 볼 수 있습니다.') +
      '<div class="empty-cta"><button type="button" class="btn btn-primary" data-act="open-import">마스토돈에서 가져오기</button></div>';
  const m = $('#amore');
  if (m) {
    m.innerHTML = (st.nextOffset ? '<button type="button" class="btn" data-act="more-arch">타래 더 보기</button>' : '') +
      (st.mine ? `<p class="end arch-clear"><button type="button" class="link-btn" data-act="clear-import">내가 가져온 글 ${nf(st.mine)}개 삭제</button></p>` : '');
  }
}

async function clearMyImport() {
  const n = (S.arch && S.arch.mine) || 0;
  const ok = await confirmBox(`내가 마스토돈에서 가져온 글 ${nf(n)}개를 보관함에서 삭제하시겠습니까? 상대가 가져온 글은 그대로 남으며, 같은 파일로 다시 가져올 수 있습니다.`, '삭제');
  if (!ok) return;
  try {
    const r = await call('apiClearMyImport', S.token);
    forgetArchive();
    toast(`${nf(r.cleared)}개를 삭제했습니다.`);
    if (S.view && S.view.name === 'archive') loadArchive(true);
  } catch (e) { handleErr(e); }
}

// ───────────── 마스토돈 아카이브 가져오기 ─────────────
// 아카이브는 브라우저 안에서만 읽습니다. 서버로는 고른 글의 본문·시각·답글 대상 주소만 보냅니다.
const IMP = { model: null, files: null, selected: null, opt: null };
const TD = new TextDecoder();
const VIS_LABEL = { public: '공개', unlisted: '조용한 공개', private: '팔로워 전용', direct: '멘션한 사람만' };
const AS_PUBLIC = /^(https:\/\/www\.w3\.org\/ns\/activitystreams#Public|as:Public|Public)$/;

function isoDay(ts) { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }

function renderImport(el) {
  el.innerHTML = `<div class="page">
    <p class="lead">마스토돈 아카이브 파일을 선택하면 <b>내 글</b>을 이 계정의 보관함으로 가져옵니다. 상대도 자신의 계정으로 로그인해 자신의 아카이브를 가져오면, 두 사람이 주고받은 답글이 하나의 타래로 이어집니다. 누가 먼저 가져와도 괜찮습니다.</p>
    <p class="lead">아카이브는 마스토돈 설정의 ‘가져오기 및 내보내기 → 데이터 내보내기’에서 요청해 받는 <b>.tar.gz</b> 파일입니다. 압축을 풀었다면 <b>outbox.json</b>과 <b>actor.json</b>을 함께 선택해도 됩니다. 파일은 이 브라우저 안에서만 읽고 선택한 글만 보내며, 사이트에는 암호화하여 저장합니다.</p>
    <label class="drop">
      <input type="file" id="imp-file" multiple accept=".gz,.tgz,.tar,.zip,.json,application/gzip,application/x-gzip,application/zip,application/json">
      <span class="btn btn-primary">아카이브 파일 선택</span>
      <span class="drop-hint" id="imp-file-name">tar.gz, zip 또는 outbox.json</span>
    </label>
    <p class="result" id="imp-status" role="status"></p>
    <div id="imp-options"></div>
  </div>`;
  $('#imp-file').addEventListener('change', e => onImportFiles(Array.from(e.target.files || [])));
  if (IMP.model) renderImportOptions();
}

async function onImportFiles(files) {
  if (!files.length) return;
  const status = $('#imp-status');
  $('#imp-options').innerHTML = '';
  IMP.model = null;
  $('#imp-file-name').textContent = files.map(f => f.name).join(', ');
  status.textContent = '파일을 읽는 중…';
  try {
    const found = await readArchiveFiles(files, bytes => {
      if ($('#imp-status')) $('#imp-status').textContent = `파일을 읽는 중… ${nf(Math.round(bytes / 1048576))}MB`;
    });
    if (!found.outbox) throw new Error('outbox.json을 찾지 못했습니다. 마스토돈에서 받은 아카이브 파일이 맞는지 확인해 주세요.');
    let outbox, actor = null;
    try { outbox = JSON.parse(TD.decode(found.outbox)); } catch (e) { throw new Error('outbox.json을 읽지 못했습니다. 파일이 손상되었을 수 있습니다.'); }
    try { if (found.actor) actor = JSON.parse(TD.decode(found.actor)); } catch (e) { actor = null; }
    const model = parseOutbox(outbox, actor);
    if (!model.actorUri) throw new Error('어느 계정의 아카이브인지 알 수 없습니다. actor.json도 함께 선택해 주세요.');
    if (!model.posts.length) throw new Error('가져올 글이 없습니다. 부스트만 있거나 빈 아카이브입니다.');
    IMP.model = model;
    IMP.files = found;
    IMP.src = files; // 이미지를 가져올 때 아카이브를 한 번 더 읽습니다
    status.textContent = '';
    renderImportOptions();
  } catch (e) {
    console.warn(e);
    status.textContent = errMsg(e);
  }
}

const ARCH_WANT = name => {
  const parts = String(name).replace(/^\.\//, '').split('/').filter(Boolean);
  if (!parts.length || parts.length > 2) return false;
  const base = parts[parts.length - 1];
  return /^(outbox|actor)\.json$/i.test(base) || /^(avatar|header)\.(png|jpe?g|gif|webp)$/i.test(base);
};

async function readArchiveFiles(files, onProgress) {
  const raw = {};
  for (const f of files) {
    if (/\.json$/i.test(f.name)) { raw[f.name] = new Uint8Array(await f.arrayBuffer()); continue; }
    const head = new Uint8Array(await f.slice(0, 4).arrayBuffer());
    if (head[0] === 0x50 && head[1] === 0x4b) {
      Object.assign(raw, await scanZip(f, ARCH_WANT));
    } else {
      let stream = f.stream();
      if (head[0] === 0x1f && head[1] === 0x8b) {
        if (typeof DecompressionStream === 'undefined') {
          throw new Error('이 브라우저는 압축 파일을 바로 읽을 수 없습니다. 압축을 풀고 outbox.json과 actor.json을 선택해 주세요.');
        }
        stream = stream.pipeThrough(new DecompressionStream('gzip'));
      }
      Object.assign(raw, await scanTar(stream, ARCH_WANT, onProgress));
    }
  }
  const pick = re => {
    const keys = Object.keys(raw).filter(k => re.test(k.split('/').pop())).sort((a, b) => a.length - b.length);
    return keys.length ? { name: keys[0], data: raw[keys[0]] } : null;
  };
  const o = pick(/^outbox\.json$/i), a = pick(/^actor\.json$/i);
  return { outbox: o && o.data, actor: a && a.data, avatar: pick(/^avatar\./i), header: pick(/^header\./i) };
}

function tarStr(h, a, n) {
  const s = TD.decode(h.subarray(a, a + n));
  const i = s.indexOf('\0');
  return i >= 0 ? s.slice(0, i) : s;
}

/**
 * tar를 앞에서부터 흘려 읽으며 필요한 파일만 메모리에 담습니다(첨부 미디어는 건너뜀).
 * onFile을 주면 담지 않고 파일마다 넘겨 줍니다(이미지 가져오기: 하나씩 올리고 다음 파일을 읽음)
 */
async function scanTar(stream, want, onProgress, onFile) {
  const reader = stream.getReader();
  const chunks = [];
  let avail = 0, total = 0, done = false, tick = 0;
  const fill = async n => {
    while (avail < n && !done) {
      const r = await reader.read();
      if (r.done) { done = true; break; }
      chunks.push(r.value);
      avail += r.value.length;
      total += r.value.length;
      if (onProgress && total - tick > 16 * 1048576) { tick = total; onProgress(total); }
    }
    return avail >= n;
  };
  const take = n => {
    const out = new Uint8Array(n);
    let o = 0;
    while (o < n) {
      const c = chunks[0];
      const k = Math.min(c.length, n - o);
      out.set(c.subarray(0, k), o);
      o += k;
      if (k === c.length) chunks.shift(); else chunks[0] = c.subarray(k);
    }
    avail -= n;
    return out;
  };
  const skip = async n => {
    while (n > 0) {
      if (!avail && !(await fill(1))) return;
      const c = chunks[0];
      const k = Math.min(c.length, n);
      if (k === c.length) chunks.shift(); else chunks[0] = c.subarray(k);
      avail -= k;
      n -= k;
    }
  };
  const files = {};
  let longName = null, paxName = null, first = true;
  while (await fill(512)) {
    const h = take(512);
    if (h.every(b => b === 0)) break;
    let uns = 0, sig = 0;
    for (let i = 0; i < 512; i++) {
      const b = i >= 148 && i < 156 ? 32 : h[i];
      uns += b;
      sig += b > 127 ? b - 256 : b;
    }
    const chk = parseInt(tarStr(h, 148, 8).trim(), 8);
    if (chk !== uns && chk !== sig) {
      if (first) throw new Error('아카이브 형식을 읽지 못했습니다. 마스토돈에서 받은 .tar.gz 파일인지 확인해 주세요.');
      break;
    }
    first = false;
    let name = tarStr(h, 0, 100);
    const size = parseInt(tarStr(h, 124, 12).trim() || '0', 8) || 0;
    const type = h[156] ? String.fromCharCode(h[156]) : '0';
    if (tarStr(h, 257, 5) === 'ustar') {
      const prefix = tarStr(h, 345, 155);
      if (prefix) name = prefix + '/' + name;
    }
    const padded = Math.ceil(size / 512) * 512;
    if (type === 'L' || type === 'x') {
      if (!(await fill(padded))) break;
      const meta = TD.decode(take(padded).subarray(0, size));
      if (type === 'L') longName = meta.replace(/\0[\s\S]*$/, '');
      else { const mm = meta.match(/(?:^|\n)\d+ path=([^\n]*)\n/); if (mm) paxName = mm[1]; }
      continue;
    }
    if (longName) { name = longName; longName = null; }
    if (paxName) { name = paxName; paxName = null; }
    if ((type === '0' || type === '7') && want(name, size)) {
      if (!(await fill(padded))) { if (!onFile) files[name] = take(Math.min(avail, size)); break; }
      const data = take(padded).subarray(0, size);
      if (onFile) { await onFile(name, data); continue; }
      files[name] = data;
      const got = Object.keys(files).map(k => k.split('/').pop().split('.')[0]);
      if (['outbox', 'actor', 'avatar', 'header'].every(k => got.indexOf(k) >= 0)) break;
    } else {
      await skip(padded);
    }
  }
  if (onProgress) onProgress(total);
  reader.cancel().catch(() => {});
  return files;
}

/** zip은 끝의 목차만 읽고 필요한 파일만 꺼냅니다(onFile을 주면 하나씩 넘겨 줌) */
async function scanZip(file, want, onFile) {
  const tailLen = Math.min(file.size, 65557);
  const tail = new Uint8Array(await file.slice(file.size - tailLen).arrayBuffer());
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 5 && tail[i + 3] === 6) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('zip 파일을 읽지 못했습니다.');
  const tv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  const count = tv.getUint16(eocd + 10, true);
  const cdSize = tv.getUint32(eocd + 12, true);
  const cdOff = tv.getUint32(eocd + 16, true);
  const cd = new Uint8Array(await file.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const cv = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
  const files = {};
  let p = 0;
  for (let i = 0; i < count && p + 46 <= cd.length; i++) {
    if (cv.getUint32(p, true) !== 0x02014b50) break;
    const method = cv.getUint16(p + 10, true);
    const csize = cv.getUint32(p + 20, true);
    const usize = cv.getUint32(p + 24, true);
    const nlen = cv.getUint16(p + 28, true), xlen = cv.getUint16(p + 30, true), clen = cv.getUint16(p + 32, true);
    const lho = cv.getUint32(p + 42, true);
    const name = TD.decode(cd.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/') || !want(name, usize)) continue;
    const lh = new DataView(await file.slice(lho, lho + 30).arrayBuffer());
    const start = lho + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
    const blob = file.slice(start, start + csize);
    let data = null;
    if (method === 0) data = new Uint8Array(await blob.arrayBuffer());
    else if (method === 8) {
      if (typeof DecompressionStream === 'undefined') throw new Error('이 브라우저는 zip을 바로 읽을 수 없습니다. 압축을 풀고 outbox.json을 선택해 주세요.');
      data = new Uint8Array(await new Response(blob.stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    }
    if (!data) continue;
    if (onFile) await onFile(name, data); else files[name] = data;
  }
  return files;
}

function htmlToText(html) {
  if (!html) return '';
  const prepped = String(html).replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p[^>]*>/gi, '\n\n');
  const doc = new DOMParser().parseFromString('<!DOCTYPE html><body>' + prepped, 'text/html');
  return (doc.body.textContent || '').replace(/ /g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
function mediaLabel(t) {
  return /^image\//.test(t) ? '이미지' : /^video\//.test(t) ? '영상' : /^audio\//.test(t) ? '오디오' : '첨부';
}
function hostOf(u) { try { return new URL(u).host; } catch (e) { return ''; } }
function acctOf(m) {
  const name = String(m.name || '').trim();
  if (/^@[^@\s]+@[^@\s]+$/.test(name)) return name;
  if (/^@[^@\s]+$/.test(name)) return name + '@' + hostOf(m.href);
  return m.href;
}

function parseOutbox(outbox, actor) {
  const items = Array.isArray(outbox && outbox.orderedItems) ? outbox.orderedItems : [];
  const firstWithActor = items.find(i => i && typeof i.actor === 'string');
  const actorUri = (actor && typeof actor.id === 'string' && actor.id) || (firstWithActor && firstWithActor.actor) || '';
  const posts = [];
  const tally = new Map();
  let boosts = 0;
  items.forEach(it => {
    if (!it) return;
    if (it.type === 'Announce') { boosts++; return; }
    const o = it.object;
    if (it.type !== 'Create' || !o || typeof o !== 'object' || !/^(Note|Question|Article|Page)$/.test(o.type)) return;
    const uri = typeof o.id === 'string' ? o.id : '';
    const createdAt = Date.parse(o.published || it.published || '');
    if (!uri || !(createdAt > 0)) return;
    const to = [].concat(o.to || it.to || []).map(String);
    const cc = [].concat(o.cc || it.cc || []).map(String);
    const vis = to.some(x => AS_PUBLIC.test(x)) ? 'public'
      : cc.some(x => AS_PUBLIC.test(x)) ? 'unlisted'
      : to.some(x => /\/followers$/.test(x)) ? 'private' : 'direct';
    const mentions = [].concat(o.tag || [])
      .filter(t => t && t.type === 'Mention' && typeof t.href === 'string')
      .map(t => ({ href: t.href, name: String(t.name || '') }));
    mentions.forEach(m => {
      if (m.href === actorUri) return;
      const c = tally.get(m.href) || { href: m.href, acct: acctOf(m), n: 0 };
      c.n++;
      tally.set(m.href, c);
    });
    let html = typeof o.content === 'string' ? o.content : '';
    if (!html && o.contentMap && typeof o.contentMap === 'object') html = String(Object.values(o.contentMap)[0] || '');
    const extra = [];
    if (o.type === 'Question') {
      const opts = [].concat(o.oneOf || o.anyOf || []).map(x => x && x.name).filter(Boolean);
      if (opts.length) extra.push('[투표] ' + opts.join(' / '));
    }
    const pics = [];
    [].concat(o.attachment || []).forEach(a => {
      if (!a || a.type === 'PropertyValue') return;
      const mt = String(a.mediaType || '');
      const altText = a.name ? String(a.name).replace(/\s+/g, ' ').slice(0, 300) : '';
      const label = '[' + mediaLabel(mt) + (altText ? ': ' + altText : '') + ']';
      const url = typeof a.url === 'string' ? a.url : (a.url && typeof a.url.href === 'string' ? a.url.href : '');
      // 이미지는 아카이브 안의 파일을 찾아 함께 가져올 수 있게 경로를 기억해 둡니다(못 가져오면 [이미지] 표시로 남김)
      if (/^image\/(jpeg|png|gif|webp)$/i.test(mt) && url && pics.length < 4) { pics.push({ key: mediaArchKey(url), alt: altText, label }); return; }
      extra.push(label);
    });
    const reply = typeof o.inReplyTo === 'string' ? o.inReplyTo : (o.inReplyTo && typeof o.inReplyTo.id === 'string' ? o.inReplyTo.id : '');
    posts.push({
      uri, createdAt, vis, mentions, replyUri: reply,
      body: htmlToText(html),
      cw: typeof o.summary === 'string' ? htmlToText(o.summary) : '',
      extra: extra.join('\n'), pics,
    });
  });
  posts.sort((a, b) => a.createdAt - b.createdAt);
  const prof = actor ? {
    name: String(actor.name || actor.preferredUsername || ''),
    handle: String(actor.preferredUsername || ''),
    bio: htmlToText(typeof actor.summary === 'string' ? actor.summary : ''),
    // 프로필 메타데이터(라벨·내용)는 앞에서 3개까지
    fields: (Array.isArray(actor.attachment) ? actor.attachment : [])
      .filter(a => a && a.type === 'PropertyValue' && typeof a.name === 'string')
      .map(a => ({
        name: htmlToText(a.name).replace(/\s+/g, ' ').trim().slice(0, 20),
        value: htmlToText(typeof a.value === 'string' ? a.value : '').replace(/\s+/g, ' ').trim().slice(0, 100),
      }))
      .filter(f => f.name && f.value).slice(0, FIELDS_MAX),
  } : null;
  return {
    actorUri, posts, boosts, prof, host: hostOf(actorUri),
    partners: Array.from(tally.values()).sort((a, b) => b.n - a.n).slice(0, 12),
  };
}

/**
 * 상대를 고르면: 다른 계정과만 나눈 대화(상대와는 상관없는 묶음)를 뺍니다.
 * 혼자 쓴 글, 상대와 주고받은 글은 남깁니다. 묶음 = 내 글끼리 답글로 이어진 덩어리
 */
function keepForPartner(m, href) {
  const own = new Map(m.posts.map(p => [p.uri, p]));
  const memo = new Map();
  const keyOf = p => {
    const path = [];
    const seen = new Set();
    let cur = p, k = null;
    for (;;) {
      if (memo.has(cur.uri)) { k = memo.get(cur.uri); break; }
      if (seen.has(cur.uri)) { k = cur.uri; break; }
      seen.add(cur.uri);
      path.push(cur);
      if (cur.replyUri && own.has(cur.replyUri)) cur = own.get(cur.replyUri);
      else { k = cur.replyUri || cur.uri; break; }
    }
    path.forEach(x => memo.set(x.uri, k));
    return k;
  };
  const partner = href.replace(/\/$/, '') + '/';
  const self = m.actorUri.replace(/\/$/, '') + '/';
  const withPartner = new Set(), withOthers = new Set();
  m.posts.forEach(p => {
    const k = keyOf(p);
    p.mentions.forEach(x => {
      if (x.href === href) withPartner.add(k);
      else if (x.href !== m.actorUri) withOthers.add(k);
    });
    if (p.replyUri && !own.has(p.replyUri)) {
      if (p.replyUri.indexOf(partner) === 0) withPartner.add(k);
      else if (p.replyUri.indexOf(self) !== 0) withOthers.add(k);
    }
  });
  const keep = new Set();
  m.posts.forEach(p => {
    const k = keyOf(p);
    if (withPartner.has(k) || !withOthers.has(k)) keep.add(p.uri);
  });
  return keep;
}

/** done: 가져온 이미지의 경로 모음. 가져온 이미지는 [이미지] 표시를 빼고, 못 가져온 것은 표시로 남깁니다 */
function composeImported(p, opt, done) {
  let body = p.body;
  const extra = [p.extra].concat((p.pics || []).filter(x => !(done && done.has(x.key))).map(x => x.label)).filter(Boolean).join('\n');
  const pics = (p.pics || []).filter(x => done && done.has(x.key)).length;
  if (opt.strip && p.replyUri) {
    const cut = body.replace(/^(?:@[\w.-]+(?:@[\w.-]+)?(?:[\s ]+|$))+/, '');
    if (cut.trim() || extra || pics) body = cut;
  }
  const parts = [];
  if (body.trim()) parts.push(body.trim());
  if (extra) parts.push(extra);
  return parts.join('\n\n').slice(0, CFG.importMax || 10000);
}
/** 아카이브 안 파일 경로와 outbox의 첨부 주소를 같은 모양으로: media_attachments/… 부터, 없으면 파일 이름 */
function mediaArchKey(u) {
  let path = String(u || '');
  try { path = new URL(path, 'https://x/').pathname; } catch (e) { /* 그대로 */ }
  try { path = decodeURIComponent(path); } catch (e) { /* 그대로 */ }
  path = path.replace(/^\.?\/+/, '');
  const i = path.indexOf('media_attachments/');
  return i >= 0 ? path.slice(i) : path.split('/').pop();
}

function importOptions() {
  const f = $('#imp-form').elements;
  return {
    vis: new Set($$('#imp-form input[name=vis]:checked').map(i => i.value)),
    from: f.from.value ? new Date(f.from.value + 'T00:00:00').getTime() : 0,
    to: f.to.value ? new Date(f.to.value + 'T23:59:59.999').getTime() : Infinity,
    partner: f.partner.value,
    strip: f.strip.checked,
    profile: !!(f.profile && f.profile.checked),
    images: !!(f.images && f.images.checked && !f.images.disabled),
    au: f.au ? Number(f.au.value) || 0 : 0,
  };
}

function selectImport(m, opt) {
  let list = m.posts.filter(p => opt.vis.has(p.vis) && p.createdAt >= opt.from && p.createdAt <= opt.to);
  if (opt.partner) {
    const keep = keepForPartner(m, opt.partner);
    list = list.filter(p => keep.has(p.uri));
  }
  return list.map(p => ({
    uri: p.uri, createdAt: p.createdAt, content: composeImported(p, opt), cw: String(p.cw || '').replace(/\s+/g, ' ').trim().slice(0, 500),
    replyUri: p.replyUri, mentions: p.mentions.map(x => x.href), visibility: p.vis, src: p,
  })).filter(x => x.content.trim());
}

function renderImportOptions() {
  const m = IMP.model;
  const box = $('#imp-options');
  if (!m || !box) return;
  const first = m.posts[0].createdAt;
  const last = m.posts[m.posts.length - 1].createdAt;
  const counts = { public: 0, unlisted: 0, private: 0, direct: 0 };
  m.posts.forEach(p => { counts[p.vis]++; });
  const acct = m.prof && m.prof.handle ? '@' + m.prof.handle + (m.host ? '@' + m.host : '') : m.actorUri;
  box.innerHTML = `
    <div class="imp-card">
      <p class="imp-who"><b>${esc((m.prof && m.prof.name) || acct)}</b> <span class="handle">${esc(acct)}</span></p>
      <p class="imp-facts">글 ${nf(m.posts.length)}개, ${esc(dateRange(first, last))}${m.boosts ? ` (부스트 ${nf(m.boosts)}개는 제외)` : ''}</p>
    </div>
    <form id="imp-form" class="stack" novalidate>
      <fieldset class="fs"><legend>기간</legend>
        <div class="row"><input type="date" name="from" value="${isoDay(first)}" min="${isoDay(first)}" max="${isoDay(last)}"><span>부터</span>
        <input type="date" name="to" value="${isoDay(last)}" min="${isoDay(first)}" max="${isoDay(last)}"><span>까지</span></div>
      </fieldset>
      <fieldset class="fs"><legend>공개 범위</legend>
        <div class="checks">${Object.keys(VIS_LABEL).map(v => `<label class="check"><input type="checkbox" name="vis" value="${v}"${counts[v] ? '' : ' disabled'}${counts[v] && v !== 'direct' ? ' checked' : ''}><span>${VIS_LABEL[v]} <small>${nf(counts[v])}</small></span></label>`).join('')}</div>
      </fieldset>
      <fieldset class="fs"><legend>함께 역극한 상대</legend>
        <select name="partner"><option value="">선택 안 함 (모두 가져오기)</option>${m.partners.map(pt => `<option value="${esc(pt.href)}">${esc(pt.acct)} (멘션 ${nf(pt.n)}번)</option>`).join('')}</select>
        <p class="hint-line">선택하면 그 계정과 관계없이 다른 계정과만 나눈 대화는 제외합니다. 혼자 작성한 글은 그대로 가져옵니다.</p>
      </fieldset>
      ${S.aus.size ? `<label>가져온 타래의 구분 <small>나중에 타래별로 변경할 수도 있습니다. 상대 기록과 이어진 타래는 첫 글의 구분을 따릅니다</small>
        <select name="au">${auOptions(0)}</select></label>` : ''}
      <label class="check"><input type="checkbox" name="strip" checked><span>답글 맨 앞에 자동으로 붙은 @멘션 삭제</span></label>
      ${m.prof ? '<label class="check"><input type="checkbox" name="profile"><span>마스토돈 프로필(이름, 소개, 프로필 항목, 이미지)로 내 프로필 변경</span></label>' : ''}
      ${importImagesHTML(m)}
      <div id="imp-preview"></div>
      <div class="row"><button type="button" class="btn btn-primary" data-act="run-import" id="imp-go">가져오기</button></div>
      <progress id="imp-progress" max="1" value="0" hidden></progress>
      <p class="result" id="imp-result" role="status"></p>
    </form>`;
  const form = $('#imp-form');
  form.addEventListener('input', updateImportPreview);
  form.addEventListener('change', updateImportPreview);
  updateImportPreview();
}

function updateImportPreview() {
  const m = IMP.model;
  if (!m || !$('#imp-form')) return;
  const opt = importOptions();
  const list = selectImport(m, opt);
  IMP.selected = list;
  IMP.opt = opt;
  const sample = list.slice(-3).reverse();
  $('#imp-preview').innerHTML = `<p class="imp-count">가져올 글 <b>${nf(list.length)}</b>개${sample.length ? ', 가장 최근 글 미리보기' : ''}</p>` +
    (sample.length ? `<div class="imp-sample compact">${sample.map(x => postHTML({
      id: 0, userId: S.me.id, content: x.content, cw: x.cw, createdAt: x.createdAt, replyToId: 0, rootId: 0, mentions: [], editedAt: 0,
    }, { inThread: true })).join('')}</div>` : '');
  const btn = $('#imp-go');
  btn.disabled = !list.length;
  btn.textContent = list.length ? `${nf(list.length)}개 가져오기` : '가져올 글이 없습니다';
}

async function importProfile(m) {
  const f = IMP.files || {};
  const types = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
  const up = async (entry, kind, max) => {
    if (!entry) return '';
    const ext = (entry.name.split('.').pop() || '').toLowerCase();
    if (!types[ext]) return '';
    const file = new File([entry.data], kind + '.' + ext, { type: types[ext] });
    return call('apiUploadImage', S.token, await readImage(file, max), kind);
  };
  let avatarUrl = S.me.avatarUrl, headerUrl = S.me.headerUrl;
  try {
    avatarUrl = (await up(f.avatar, 'avatar', 480)) || avatarUrl;
    headerUrl = (await up(f.header, 'header', 1600)) || headerUrl;
  } catch (e) {
    if (isAuthErr(e)) throw e;
    toast('이미지는 가져오지 못했습니다. ' + errMsg(e));
  }
  const me = await call('apiUpdateProfile', S.token, {
    displayName: (m.prof.name || S.me.displayName).replace(/\s+/g, ' ').trim().slice(0, 30) || S.me.displayName,
    bio: (m.prof.bio || '').slice(0, 300),
    // 마스토돈에 프로필 항목이 없으면 보내지 않아 지금 것을 그대로 둡니다
    fields: m.prof.fields && m.prof.fields.length ? m.prof.fields : undefined,
    avatarUrl, headerUrl, color: S.me.color,
  });
  S.me = me;
  S.users.set(me.id, me);
  S.usersSig = '';
  setStrands();
  renderPresence();
}

/** 가져오기 설정의 ‘이미지도 가져오기’ */
function importImagesHTML(m) {
  const n = m.posts.reduce((a, p) => a + (p.pics ? p.pics.length : 0), 0);
  if (!n || !mediaOn()) return '';
  const arch = (IMP.src || []).some(f => !/\.json$/i.test(f.name));
  const where = S.media.store === 'r2' ? 'Cloudflare R2' : '구글 드라이브';
  const note = !S.media.store ? '이미지를 업로드하려면 설정에서 구글 도우미를 먼저 연결하세요.'
    : !arch ? '압축을 푼 outbox.json으로는 이미지를 가져올 수 없습니다. 아카이브 파일(tar.gz·zip)을 선택하세요.'
    : `이미지 ${nf(n)}장을 ${where}에 업로드합니다. 이미 가져온 글의 이미지는 건너뛰며, 이미지가 많으면 시간이 걸립니다.`;
  const on = S.media.store && arch;
  return `<label class="check"><input type="checkbox" name="images"${on ? ' checked' : ' disabled'}><span>이미지도 가져오기 <small>${esc(note)}</small></span></label>`;
}
/**
 * 아카이브를 한 번 더 읽으며 필요한 이미지만 하나씩 꺼내 줄이고 올립니다(한 번에 3개까지 나란히).
 * need: 경로 → 첨부 정보. 돌려주는 값: { map: 경로 → { u, w, h }, failed }
 */
async function importImages(need, onProgress) {
  const map = new Map(), started = new Set(), inflight = new Set();
  const base = new Map();
  need.forEach((_, key) => base.set(key.split('/').pop(), key));
  const keyOf = name => { const k = mediaArchKey(name); return need.has(k) ? k : base.get(k.split('/').pop()) || ''; };
  const types = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };
  let done = 0, fatal = null;
  const handle = async (key, name, data) => {
    try {
      const ext = (name.split('.').pop() || '').toLowerCase();
      const img = await readPostImage(new File([data], name.split('/').pop(), { type: types[ext] || '' }));
      map.set(key, { u: await uploadPostImage(img, 'import'), w: img.w, h: img.h });
    } catch (e) {
      if (isAuthErr(e) || /너무 많습니다/.test(errMsg(e))) fatal = fatal || e; // 로그인이 풀렸거나 한도에 걸리면 멈춤
      console.warn('이미지 가져오기', name, e);
    }
    if (onProgress) onProgress(++done, need.size);
  };
  const onFile = async (name, data) => {
    if (fatal) throw fatal;
    const key = keyOf(name);
    if (!key || started.has(key)) return;
    started.add(key);
    const t = handle(key, name, data).finally(() => inflight.delete(t));
    inflight.add(t);
    if (inflight.size >= 3) await Promise.race(inflight);
  };
  const want = name => !!keyOf(name);
  for (const f of IMP.src || []) {
    if (/\.json$/i.test(f.name)) continue;
    const head = new Uint8Array(await f.slice(0, 4).arrayBuffer());
    if (head[0] === 0x50 && head[1] === 0x4b) await scanZip(f, want, onFile);
    else {
      let stream = f.stream();
      if (head[0] === 0x1f && head[1] === 0x8b) stream = stream.pipeThrough(new DecompressionStream('gzip'));
      await scanTar(stream, want, null, onFile);
    }
  }
  await Promise.all(inflight);
  if (fatal) throw fatal;
  return { map, failed: need.size - map.size };
}

async function runImport(btn) {
  const m = IMP.model, list = IMP.selected, opt = IMP.opt;
  if (!m || !list || !list.length) return;
  const prog = $('#imp-progress'), out = $('#imp-result');
  btn.disabled = true;
  prog.hidden = false;
  prog.max = list.length;
  prog.value = 0;
  out.textContent = '';
  let added = 0, skipped = 0, media = new Map(), missed = 0;
  const send = chunk => call('apiImportMastodon', S.token, { actorUri: m.actorUri, au: opt.au || 0 }, chunk).then(x => { forgetArchive(); return x; });
  // 서버로는 글에 필요한 값만(가져온 이미지는 주소 목록으로, 못 가져온 이미지는 [이미지] 표시로)
  const pack = x => {
    const done = new Set((x.src.pics || []).filter(pc => media.has(pc.key)).map(pc => pc.key));
    const o = { uri: x.uri, createdAt: x.createdAt, content: done.size ? composeImported(x.src, opt, done) : x.content, cw: x.cw, replyUri: x.replyUri, mentions: x.mentions, visibility: x.visibility };
    if (done.size) o.media = x.src.pics.filter(pc => done.has(pc.key)).map(pc => Object.assign({}, media.get(pc.key), pc.alt ? { a: pc.alt } : {}));
    return o;
  };
  try {
    if (opt.profile && m.prof) { out.textContent = '프로필 변경 중…'; await importProfile(m); }
    if (opt.images && list.some(x => x.src.pics && x.src.pics.length)) {
      // 이미 들어 있는 글의 이미지는 다시 올리지 않게, 실제로 들어갈 글만 골라서
      out.textContent = '가져올 이미지를 확인하는 중…';
      const pending = new Set();
      for (let i = 0; i < list.length; i += 1000) {
        (await call('apiImportPending', S.token, list.slice(i, i + 1000).map(x => x.uri))).pending.forEach(u => pending.add(u));
      }
      const need = new Map();
      list.forEach(x => { if (pending.has(x.uri)) (x.src.pics || []).forEach(pc => need.set(pc.key, pc)); });
      if (need.size) {
        prog.max = need.size;
        prog.value = 0;
        out.textContent = `이미지 업로드 중… 0 / ${nf(need.size)}`;
        const r = await importImages(need, (k, n) => { prog.value = k; out.textContent = `이미지 업로드 중… ${nf(k)} / ${nf(n)}`; });
        media = r.map;
        missed = r.failed;
        prog.max = list.length;
        prog.value = 0;
      }
    }
    for (let i = 0; i < list.length; i += 300) {
      const chunk = list.slice(i, i + 300).map(pack);
      let r;
      try { r = await send(chunk); } catch (e) { if (isAuthErr(e)) throw e; r = await send(chunk); }
      added += r.added;
      skipped += r.skipped;
      prog.value = Math.min(list.length, i + chunk.length);
      out.textContent = `보내는 중… ${nf(prog.value)} / ${nf(list.length)}`;
    }
    out.textContent = '타래 연결 중…';
    const fin = await call('apiImportFinish', S.token);
    out.innerHTML = `새로 ${nf(added)}개를 가져왔습니다${skipped ? `. 이미 있던 ${nf(skipped)}개는 건너뛰었습니다` : ''}. 보관함에는 이제 타래 ${nf(fin.threads)}개가 있습니다.` +
      (media.size ? ` 이미지 ${nf(media.size)}장을 함께 가져왔습니다.` : '') + (missed ? ` 이미지 ${nf(missed)}장은 가져오지 못해 [이미지] 표시로 남겼습니다.` : '') +
      '<br><button type="button" class="btn" data-nav="archive">보관함에서 보기</button>';
  } catch (e) {
    if (isAuthErr(e)) { expired(); return; }
    out.textContent = errMsg(e) + (added ? ` 그 전까지 ${nf(added)}개는 저장되었습니다. 같은 파일로 다시 가져오면 빠진 글만 이어서 저장합니다.` : '');
  } finally {
    btn.disabled = false;
    prog.hidden = true;
  }
}

// ───────────── 꾸미기(테마) ─────────────
// 사이트 전체에 하나. 서버가 값을 검사해 저장하고, 여기서는 CSS 변수로만 적용합니다.
const BUILTIN_FONTS = {
  'gowun-batang': { name: '고운바탕', stack: "'Gowun Batang'", gf: 'Gowun+Batang:wght@400;700', loaded: true, serif: true },
  'gowun-dodum': { name: '고운돋움', stack: "'Gowun Dodum'", gf: 'Gowun+Dodum' },
  'nanum-myeongjo': { name: '나눔명조', stack: "'Nanum Myeongjo'", gf: 'Nanum+Myeongjo:wght@400;700;800', serif: true },
  'nanum-gothic': { name: '나눔고딕', stack: "'Nanum Gothic'", gf: 'Nanum+Gothic:wght@400;700;800' },
  'noto-serif': { name: '본명조 (Noto Serif KR)', stack: "'Noto Serif KR'", gf: 'Noto+Serif+KR:wght@400;600;700', serif: true },
  'noto-sans': { name: '본고딕 (Noto Sans KR)', stack: "'Noto Sans KR'", gf: 'Noto+Sans+KR:wght@400;500;700' },
  'hahmlet': { name: '함렛', stack: "'Hahmlet'", gf: 'Hahmlet:wght@400;600;700', serif: true },
  'ibm-plex': { name: 'IBM Plex Sans KR', stack: "'IBM Plex Sans KR'", gf: 'IBM+Plex+Sans+KR:wght@400;500;600', loaded: true },
  'song-myung': { name: '송명', stack: "'Song Myung'", gf: 'Song+Myung', serif: true },
  'nanum-pen': { name: '나눔손글씨 펜', stack: "'Nanum Pen Script'", gf: 'Nanum+Pen+Script' },
  'system': { name: '기기 기본 글꼴', stack: 'system-ui, -apple-system' },
};
const SERIF_FALLBACK = "'Nanum Myeongjo', 'AppleMyungjo', 'Noto Serif CJK KR', serif";
const SANS_FALLBACK = "'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans CJK KR', sans-serif";
const PRESETS = {
  lilac: { name: '라일락', colors: { bg: '#f3f2f7', surface: '#ffffff', ink: '#24213a', muted: '#6d6987', accent: '#4a3f9c', rule: '#e3e1ec' } },
  night: { name: '밤', colors: { bg: '#15141c', surface: '#1c1b26', ink: '#ebe9f3', muted: '#a7a3be', accent: '#aa9dff', rule: '#2e2c3c' } },
  parchment: { name: '양피지', colors: { bg: '#ebe2cf', surface: '#f8f2e5', ink: '#3a2e22', muted: '#7a6a58', accent: '#6b4a2b', rule: '#ddd0b6' } },
  forest: { name: '숲', colors: { bg: '#e6eee8', surface: '#f8fbf8', ink: '#1f2d25', muted: '#5d7064', accent: '#2f6b4f', rule: '#d1dfd5' } },
  deepsea: { name: '심해', colors: { bg: '#0e1924', surface: '#142230', ink: '#e3edf5', muted: '#8fa6b8', accent: '#5fb3d9', rule: '#233547' } },
  rose: { name: '장미', colors: { bg: '#f6ecef', surface: '#fffafb', ink: '#3a2430', muted: '#84616f', accent: '#a83a63', rule: '#ebd8df' } },
  ink: { name: '먹', colors: { bg: '#e9e9e9', surface: '#ffffff', ink: '#141414', muted: '#626262', accent: '#1f1f1f', rule: '#d9d9d9' } },
  dusk: { name: '황혼', colors: { bg: '#1c161f', surface: '#251d29', ink: '#f1e6ef', muted: '#b3a1b0', accent: '#e58fb4', rule: '#3a2e3d' } },
};
// 플러그인 테마: 'pl:<플러그인 id>:<테마 id>'. 고르면 색을 내 테마에 복사하므로 플러그인을 지워도 색은 그대로예요
const PLUGIN_PRESET_RE = /^pl:[a-z0-9][a-z0-9-]{1,38}[a-z0-9]:[a-z0-9][a-z0-9-]{0,29}$/;
const HEX6 = /^#[0-9a-f]{6}$/i;
function pluginPresets() {
  const out = [];
  (S.plugins || []).forEach(p => (p.themes || []).forEach(t => {
    if (t && t.colors && COLOR_FIELDS.every(([k]) => HEX6.test(String(t.colors[k] || '')))) {
      out.push({ key: 'pl:' + p.id + ':' + t.id, name: String(t.name || t.id), plugin: String(p.name || p.id), colors: t.colors });
    }
  }));
  return out.filter(t => PLUGIN_PRESET_RE.test(t.key));
}
function presetColors(key) {
  if (PRESETS[key]) return PRESETS[key].colors;
  const t = pluginPresets().find(x => x.key === key);
  return t ? t.colors : null;
}
const COLOR_FIELDS = [['bg', '배경'], ['surface', '글 영역'], ['ink', '글자'], ['muted', '흐린 글자'], ['accent', '강조(버튼·링크)'], ['rule', '구분선']];
const THEME_DEFAULT = {
  v: 1, preset: 'auto', colors: null, siteTitle: '', showTitle: true, logoUrl: '',
  bg: { url: '', fit: 'cover', fixed: true, dim: 0, panel: 100 },
  fonts: [],
  type: { body: { font: 'gowun-batang', size: 16.5, line: 1.75, track: 0 }, ui: { font: 'ibm-plex', size: 15, track: 0 }, display: { font: 'gowun-batang' } },
};
// CSS 안에 들어가는 주소(배경·로고·글꼴 파일)는 따옴표·괄호·역슬래시 금지, 링크로만 쓰는 CSS 주소는 조금 느슨하게
const SAFE_URL = /^https:\/\/[^\s"'<>()\;{}`]+$/;
const SAFE_LINK = /^https:\/\/[^\s"'<>\\`]+$/;
const SAFE_FAMILY = /^[\p{L}\p{N} _-]{1,40}$/u;
const clone = o => JSON.parse(JSON.stringify(o));

function hexRgb(h) { const n = parseInt(String(h).slice(1), 16) || 0; return [n >> 16, (n >> 8) & 255, n & 255]; }
function rgbHex(c) { return '#' + c.map(x => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join(''); }
function mixHex(a, b, t) { const x = hexRgb(a), y = hexRgb(b); return rgbHex(x.map((v, i) => v + (y[i] - v) * t)); }
function luminance(h) {
  return hexRgb(h).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); })
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
}
function inkOn(h) { const L = luminance(h); return (L + 0.05) / 0.05 > 1.05 / (L + 0.05) ? '#15141c' : '#ffffff'; }
function normHex(v) {
  v = String(v || '').trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(v)) v = '#' + v.slice(1).split('').map(c => c + c).join('');
  return /^#[0-9a-f]{6}$/.test(v) ? v : '#888888';
}
/** 로그인 화면 제목: 기본 이름(리치)일 때만 영문 이름을 붙여요. 사이트 이름을 바꾸면 그 이름이 그대로 나와요 */
function authTitle(t) { return t === '리치' ? '리치-LYCHEE' : t; }
function siteTitle() { return (S.themeShown && S.themeShown.siteTitle) || CFG.title; }

function findFont(t, key) { return (t.fonts || []).find(f => 'u:' + f.id === key) || null; }
function fontStack(key, t, fallback) {
  if (String(key).indexOf('u:') === 0) {
    const f = findFont(t, key);
    return f && SAFE_FAMILY.test(f.family) ? `'${f.family}', ${fallback}` : fallback;
  }
  const b = BUILTIN_FONTS[key];
  return b ? `${b.stack}, ${fallback}` : fallback;
}
function fallbackFor(key, t, prefer) {
  const b = BUILTIN_FONTS[key];
  if (b) return b.serif ? SERIF_FALLBACK : SANS_FALLBACK;
  return prefer;
}
function fontFormat(u) {
  const m = String(u).toLowerCase().match(/\.(woff2|woff|ttf|otf)(?:[?#]|$)/);
  return m ? { woff2: 'woff2', woff: 'woff', ttf: 'truetype', otf: 'opentype' }[m[1]] : '';
}
function hashStr(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
function fontFaceCss(f) {
  return (f.files || []).filter(x => SAFE_URL.test(x.url)).map(x => {
    const fmt = fontFormat(x.url);
    return `@font-face{font-family:'${f.family}';src:url('${x.url}')${fmt ? ` format('${fmt}')` : ''};` +
      `font-weight:${Number(x.weight) || 400};font-style:${x.style === 'italic' ? 'italic' : 'normal'};font-display:swap}`;
  }).join('\n');
}
/** 고른 글꼴만 불러옵니다 */
function loadFont(key, t) {
  let el;
  let id;
  if (String(key).indexOf('u:') === 0) {
    const f = findFont(t, key);
    if (!f || !SAFE_FAMILY.test(f.family)) return;
    id = 'font-u-' + hashStr(JSON.stringify(f));
    if (document.getElementById(id)) return;
    if (f.kind === 'css') {
      if (!SAFE_LINK.test(f.url)) return;
      el = document.createElement('link');
      el.rel = 'stylesheet';
      el.href = f.url;
    } else {
      el = document.createElement('style');
      el.textContent = fontFaceCss(f);
    }
  } else {
    const b = BUILTIN_FONTS[key];
    if (!b || !b.gf || b.loaded) return;
    id = 'font-' + key;
    if (document.getElementById(id)) return;
    el = document.createElement('link');
    el.rel = 'stylesheet';
    el.href = 'https://fonts.googleapis.com/css2?family=' + b.gf + '&display=swap';
  }
  el.id = id;
  document.head.appendChild(el);
}

const COLOR_VARS = ['--bg', '--surface', '--sunk', '--ink', '--muted', '--faint', '--rule', '--accent', '--accent-ink', '--danger', 'color-scheme'];
function applyTheme(t) {
  t = t || THEME_DEFAULT;
  S.themeShown = t;
  const st = document.documentElement.style;
  if (t.preset === 'auto' || !t.colors) {
    COLOR_VARS.forEach(v => st.removeProperty(v));
  } else {
    const c = t.colors;
    const dark = luminance(c.bg) < 0.2;
    COLOR_FIELDS.forEach(([k]) => st.setProperty('--' + k, normHex(c[k])));
    st.setProperty('--sunk', mixHex(c.surface, c.ink, 0.045));
    st.setProperty('--faint', mixHex(c.muted, c.surface, 0.35));
    st.setProperty('--accent-ink', inkOn(c.accent));
    st.setProperty('--danger', dark ? '#ff7d93' : '#b4233c');
    st.setProperty('color-scheme', dark ? 'dark' : 'light');
  }
  const ty = t.type || THEME_DEFAULT.type;
  [ty.body.font, ty.ui.font, ty.display.font].forEach(k => loadFont(k, t));
  st.setProperty('--font-body', fontStack(ty.body.font, t, fallbackFor(ty.body.font, t, SANS_FALLBACK)));
  st.setProperty('--font-ui', fontStack(ty.ui.font, t, fallbackFor(ty.ui.font, t, SANS_FALLBACK)));
  st.setProperty('--font-display', fontStack(ty.display.font, t, fallbackFor(ty.display.font, t, SANS_FALLBACK)));
  st.setProperty('--body-size', ty.body.size + 'px');
  st.setProperty('--body-line', String(ty.body.line));
  st.setProperty('--body-track', ty.body.track + 'em');
  st.setProperty('--ui-size', ty.ui.size + 'px');
  st.setProperty('--ui-track', ty.ui.track + 'em');

  const bg = t.bg || THEME_DEFAULT.bg;
  const bs = document.body.style;
  if (bg.url && SAFE_URL.test(bg.url)) {
    const dim = `color-mix(in srgb, var(--bg) ${Number(bg.dim) || 0}%, transparent)`;
    bs.backgroundImage = `linear-gradient(${dim}, ${dim}), url("${bg.url}")`;
    bs.backgroundSize = bg.fit === 'repeat' ? 'auto' : bg.fit;
    bs.backgroundRepeat = bg.fit === 'repeat' ? 'repeat' : 'no-repeat';
    bs.backgroundPosition = 'center';
    bs.backgroundAttachment = bg.fixed ? 'fixed' : 'scroll';
    st.setProperty('--panel', (Number(bg.panel) || 100) + '%');
  } else {
    ['backgroundImage', 'backgroundSize', 'backgroundRepeat', 'backgroundPosition', 'backgroundAttachment'].forEach(k => { bs[k] = ''; });
    st.setProperty('--panel', '100%');
  }

  const title = t.siteTitle || CFG.title;
  if (STATIC) {
    document.title = title;
    const icon = t.logoUrl && SAFE_URL.test(t.logoUrl) ? t.logoUrl : '';
    $$('link[data-default-href]').forEach(l => { l.href = icon || l.dataset.defaultHref; });
  }
  $$('.brand-title').forEach(e => { e.textContent = title; });
  const at = $('.auth-title');
  if (at) at.textContent = authTitle(title);
  const brand = $('.brand');
  if (brand) brand.classList.toggle('no-title', t.showTitle === false && !!t.logoUrl);
  const logo = t.logoUrl && SAFE_URL.test(t.logoUrl) ? t.logoUrl : '';
  S.brand = { logo, title };
  $$('.logo-slot').forEach(slot => {
    const want = logo ? 'img:' + logo : 'mark';
    if (slot.dataset.cur === want) return;
    slot.dataset.cur = want;
    slot.innerHTML = logoInner(slot.dataset.logo, logo, title);
  });
  // 알림 아이콘에는 저장된 사이트 로고만(사이트 관리에서 고치는 중인 미리 보기는 빼고)
  if (S.theme) rememberBrand(S.theme.logoUrl && SAFE_URL.test(S.theme.logoUrl) ? S.theme.logoUrl : '', S.theme.siteTitle || CFG.title);
}

// ───────────── 로고: 기본 리치 그림이 보이는 곳마다 꾸미기의 로고로 ─────────────
// 로그인 화면·왼쪽 메뉴·공개 글 화면·시작 화면·빈 화면·멤버 목록(.logo-slot), 브라우저 탭 아이콘, 앱 알림 아이콘
function logoInner(kind, logo, title) {
  const auth = kind === 'auth';
  // 빈 화면·멤버 목록은 옆에 글이 있어서 그림 설명을 비움
  const alt = kind === 'empty' || kind === 'pp' ? '' : title;
  return logo
    ? `<img class="logo-img${auth ? ' auth-mark' : ''}" src="${esc(logo)}" alt="${esc(alt)}" referrerpolicy="no-referrer">`
    : `<svg${auth ? ' class="auth-mark"' : ''} aria-hidden="true"><use href="#mark"/></svg>`;
}
function logoSlot(kind) {
  const b = S.brand || { logo: '', title: CFG.title };
  return `<span class="logo-slot" data-logo="${kind}" data-cur="${b.logo ? 'img:' + esc(b.logo) : 'mark'}">${logoInner(kind, b.logo, b.title)}</span>`;
}
/** 앱 알림 아이콘에 쓰도록 서비스 워커 저장소에 로고를 적어 둡니다(바뀌었을 때만) */
function rememberBrand(logo, title) {
  if (!STATIC || !('caches' in window)) return;
  const key = logo + '\n' + title;
  if (S.brandSaved === key) return;
  S.brandSaved = key;
  caches.open('lychee-meta').then(c => c.put('brand', new Response(JSON.stringify({ logo, title })))).catch(() => {});
}

// ───────────── 사이트 꾸미기와 내 꾸미기 ─────────────
// S.theme: 사이트 꾸미기(사이트 이름·로고·추가한 글꼴 + 기본 꾸미기, 두 사람 공용). 로그인 화면도 이것으로 그립니다.
// S.mine: 내 꾸미기(색·배경·글꼴 고르기·글자 크기와 간격). 없으면(null) 사이트 기본 꾸미기를 씁니다.
const LOOK_KEYS = ['preset', 'colors', 'bg', 'type'];
function lookOf(t) { const o = {}; LOOK_KEYS.forEach(k => { o[k] = clone(t[k]); }); return o; }
/** 지금 화면에 입힐 꾸미기: 사이트 꾸미기 위에 내 꾸미기 */
function shownTheme() { return S.token && S.mine ? Object.assign(clone(S.theme), lookOf(S.mine)) : S.theme; }
function setMine(m) {
  S.mine = m || null;
  if (S.mine) store.set(K.mine, JSON.stringify(S.mine)); else store.del(K.mine);
}
function storedMine() {
  try { const m = JSON.parse(store.get(K.mine) || 'null'); return m && typeof m === 'object' && m.type ? m : null; } catch (e) { return null; }
}
const isThemeEditor = name => name === 'theme' || name === 'siteadmin';
/** 편집을 시작할 값: 사이트 관리는 사이트 꾸미기, 꾸미기는 지금 보이는 내 꾸미기 */
function editorBase() { return clone(S.themeMode === 'site' ? S.theme : shownTheme()); }
const SITE_KEYS = ['siteTitle', 'showTitle', 'logoUrl', 'fonts'];
function siteIdentity(t) { const o = {}; SITE_KEYS.forEach(k => { o[k] = clone(t[k]); }); return o; }

/** 꾸미기가 바뀌었을 때(상대가 사이트 관리를 저장, 내 다른 기기에서 내 꾸미기를 저장). mine이 undefined면 내 꾸미기는 그대로 */
function receiveTheme(theme, v, mine) {
  const vChanged = v != null && Number(v) !== S.themeV;
  if (vChanged) S.themeV = Number(v);
  const before = JSON.stringify([S.theme, S.mine]);
  const beforeMine = JSON.stringify(S.mine);
  if (vChanged && theme) S.theme = theme;
  if (mine !== undefined && S.token) setMine(mine); // 처음 열 때(서버 답)는 번호가 같아도 내 꾸미기를 맞춥니다
  if (JSON.stringify([S.theme, S.mine]) === before) return; // 상대가 자기 꾸미기만 바꿈
  const editing = S.view && isThemeEditor(S.view.name) && S.themeDraft;
  if (editing && S.themeDirty) {
    if (S.themeMode === 'site') { toast('사이트 관리가 다른 곳에서 변경되었습니다. 지금 저장하면 내 변경 사항으로 덮어씁니다.'); return; }
    // 내 꾸미기를 고치는 중: 사이트 이름·로고·글꼴은 새 값으로, 고치던 색·글자는 그대로
    Object.assign(S.themeDraft, siteIdentity(theme));
    applyTheme(S.themeDraft);
    renderThemeForm();
    if (JSON.stringify(S.mine) !== beforeMine) toast('다른 기기에서 내 꾸미기가 변경되었습니다. 지금 저장하면 내 변경 사항으로 덮어씁니다.');
    return;
  }
  if (editing) { S.themeDraft = editorBase(); applyTheme(S.themeDraft); renderThemeForm(); return; }
  applyTheme(shownTheme());
}

/** 내보내기(웹 페이지 로그)에 지금 꾸미기를 입힙니다 */
function exportLook() {
  const t = S.themeShown || THEME_DEFAULT;
  const c = t.preset !== 'auto' && t.colors ? t.colors : PRESETS.lilac.colors;
  const ty = t.type || THEME_DEFAULT.type;
  const links = [];
  const faces = [];
  [ty.body.font, ty.display.font, ty.ui.font].forEach(k => {
    if (String(k).indexOf('u:') === 0) {
      const f = findFont(t, k);
      if (f && f.kind === 'css' && SAFE_LINK.test(f.url)) links.push(`<link rel="stylesheet" href="${esc(f.url)}">`);
      else if (f) faces.push(fontFaceCss(f));
    } else if (BUILTIN_FONTS[k] && BUILTIN_FONTS[k].gf) {
      links.push(`<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${BUILTIN_FONTS[k].gf}&amp;display=swap">`);
    }
  });
  const vars = [
    `--bg:${c.bg}`, `--surface:${c.surface}`, `--ink:${c.ink}`, `--muted:${c.muted}`, `--rule:${c.rule}`,
    `--body:${fontStack(ty.body.font, t, fallbackFor(ty.body.font, t, SANS_FALLBACK))}`,
    `--display:${fontStack(ty.display.font, t, fallbackFor(ty.display.font, t, SANS_FALLBACK))}`,
    `--ui:${fontStack(ty.ui.font, t, fallbackFor(ty.ui.font, t, SANS_FALLBACK))}`,
    `--size:${ty.body.size}px`, `--line:${ty.body.line}`, `--track:${ty.body.track}em`,
  ].join(';');
  return { vars, links: Array.from(new Set(links)).join(''), fontCss: faces.join('\n') };
}

/** 눈누 @font-face 코드, <link>/@import, 글꼴 CSS·파일 주소를 읽습니다 */
function parseFontInput(text, fam) {
  text = String(text || '').trim();
  const out = { kind: 'file', family: String(fam || '').trim().replace(/^['"]|['"]$/g, ''), files: [] };
  const blocks = text.match(/@font-face\s*{[^}]*}/gi);
  if (blocks) {
    blocks.slice(0, 4).forEach(b => {
      const fm = b.match(/font-family\s*:\s*['"]?([^'";}]+?)['"]?\s*(?:;|})/i);
      // 따옴표 안은 통째로 읽고(괄호가 섞여 있으면 아래 검사에서 거절), 따옴표 없는 주소는 괄호 앞까지
      const qm = b.match(/url\(\s*(['"])(.*?)\1\s*\)/i);
      const um = qm ? qm[2] : ((b.match(/url\(\s*([^'")\s]+)\s*\)/i) || [])[1] || '');
      const wm = b.match(/font-weight\s*:\s*(\d{3}|normal|bold)/i);
      if (!out.family && fm) out.family = fm[1].trim();
      if (um) {
        out.files.push({
          url: um.trim(),
          weight: wm ? (wm[1] === 'bold' ? 700 : wm[1] === 'normal' ? 400 : Number(wm[1])) : 400,
          style: /font-style\s*:\s*italic/i.test(b) ? 'italic' : 'normal',
        });
      }
    });
  } else {
    const m = text.match(/href=["'](https:\/\/[^"']+)["']/i) ||
      text.match(/@import\s+url\(\s*['"]?(https:\/\/[^'")\s]+)/i) || text.match(/^(https:\/\/\S+)$/);
    if (!m) return { error: '@font-face 코드나 https://로 시작하는 주소를 입력해 주세요.' };
    const url = m[1].replace(/&amp;/g, '&');
    if (/\.(woff2?|ttf|otf)(?:[?#]|$)/i.test(url)) {
      out.files.push({ url, weight: 400, style: 'normal' });
    } else {
      out.kind = 'css';
      out.url = url;
      if (!out.family) {
        const g = url.match(/[?&]family=([^:&]+)/);
        if (g) out.family = decodeURIComponent(g[1].replace(/\+/g, ' '));
      }
    }
  }
  if (!out.family) return { error: '글꼴 이름(font-family)을 확인할 수 없습니다. 아래 칸에 입력해 주세요.' };
  if (!SAFE_FAMILY.test(out.family)) return { error: '글꼴 이름에는 글자·숫자·공백·_·-만 사용할 수 있습니다.' };
  if (out.kind === 'file' && !out.files.length) return { error: '글꼴 파일 주소(https://…)를 찾지 못했습니다.' };
  if (out.kind === 'css' ? !SAFE_LINK.test(out.url) : out.files.some(x => !SAFE_URL.test(x.url))) {
    return { error: '주소에 따옴표·괄호·공백이 들어 있으면 사용할 수 없습니다.' };
  }
  out.name = out.family;
  out.id = Math.random().toString(36).slice(2, 8);
  if (out.kind === 'css') delete out.files;
  return { font: out };
}

// 꾸미기 화면(내 꾸미기)과 사이트 관리(사이트 이름·로고·추가한 글꼴·기본 꾸미기): 같은 편집기를 씁니다
function renderTheme(el) { renderThemeEditor(el, 'me'); }
function renderSiteAdmin(el) { renderThemeEditor(el, 'site'); }
function renderThemeEditor(el, mode) {
  S.themeMode = mode;
  S.themeDraft = editorBase();
  S.themeDirty = false;
  S.followSite = false;
  if (mode === 'site') applyTheme(S.themeDraft); // 사이트 관리에서는 기본 꾸미기를 보여 줍니다
  const site = mode === 'site';
  el.innerHTML = `<div class="page theme-head">
      ${site
        ? `<p class="lead">사이트 이름·로고·추가한 글꼴은 두 사람 모두에게 적용됩니다. 아래 <b>기본 꾸미기</b>는 로그인 화면과, 꾸미기를 따로 정하지 않은 사람에게 보입니다. 두 사람 모두 변경할 수 있으며 <b>저장</b>해야 적용됩니다.</p>
      <p class="hint-line">${esc(settingsSec('site').sub())}는 <button type="button" class="link-btn" data-act="go-settings-site">설정 → 사이트</button>에서 변경합니다.</p>`
        : `<p class="lead">이곳의 꾸미기는 나에게만 적용됩니다. 변경 내용은 바로 표시되며, <b>저장</b>해야 내 다른 기기에도 적용됩니다.</p>
      <p class="hint-line">사이트 이름·로고·글꼴 추가와 처음 보이는 기본 꾸미기는 <button type="button" class="link-btn" data-nav="siteadmin">사이트 관리</button>에서 변경합니다.</p>`}
      <div class="theme-io">
        <button type="button" class="btn" data-act="theme-export">파일로 내보내기</button>
        <button type="button" class="btn" data-act="theme-export-drive">드라이브에 저장</button>
        <span class="btn file-btn">파일 불러오기<input type="file" accept=".json,application/json" id="theme-import"></span>
        <button type="button" class="link-btn" data-act="theme-code" aria-expanded="false">코드로 주고받기</button>
      </div>
      <div class="theme-code" id="theme-code-box" hidden>
        <textarea class="field" id="theme-code" rows="6" spellcheck="false" aria-label="테마 코드"></textarea>
        <div class="row"><button type="button" class="btn" data-act="theme-code-load">이 코드 불러오기</button>
          <span class="hint-line">현재 꾸미기가 코드로 담겨 있습니다. 전체를 복사해 보내거나, 받은 코드를 붙여넣고 불러오세요.</span></div>
      </div>
      <p class="hint-line">${site ? '불러온 테마는 미리 보기만 가능하며, 저장해야 적용됩니다. 업로드한 배경·로고 이미지는 주소로 저장되므로, 원래 드라이브 파일이 삭제되면 표시되지 않습니다.'
        : '불러온 테마는 미리 보기만 가능하며, 저장해야 적용됩니다. 테마의 색·배경·글자 설정만 불러오며, 로고·사이트 이름·추가 글꼴은 사이트 관리에서 불러옵니다.'}</p>
    </div>
    <div class="page theme-page" id="theme-page"></div>
    <div class="theme-bar">
      <span id="theme-state" class="theme-state"></span>
      <button type="button" class="link-btn" data-act="theme-default">${site ? '기본값으로' : '사이트 기본값으로'}</button>
      <button type="button" class="btn" data-act="theme-revert">되돌리기</button>
      <button type="button" class="btn btn-primary" data-act="theme-save">저장</button>
    </div>`;
  renderThemeForm();
  $('#theme-import').addEventListener('change', async e => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (f.size > 64 * 1024) { toast('테마 파일이 너무 큽니다.'); return; }
    loadThemeText(await f.text());
  });
}

function themeState() {
  const el = $('#theme-state');
  if (!el) return;
  el.textContent = S.themeDirty ? (S.followSite ? '저장하면 사이트 기본 꾸미기를 사용합니다' : '저장하지 않은 변경 사항이 있습니다')
    : S.themeMode === 'me' && !S.mine ? '사이트 기본 꾸미기를 사용하고 있습니다' : '저장된 꾸미기입니다';
  el.classList.toggle('dirty', !!S.themeDirty);
  const rv = $('[data-act="theme-revert"]');
  if (rv) rv.disabled = !S.themeDirty;
}

function fontOptions(selected, d) {
  const b = Object.keys(BUILTIN_FONTS).map(k => `<option value="${k}"${k === selected ? ' selected' : ''}>${esc(BUILTIN_FONTS[k].name)}</option>`).join('');
  const u = d.fonts.map(f => `<option value="u:${esc(f.id)}"${'u:' + f.id === selected ? ' selected' : ''}>${esc(f.name)}</option>`).join('');
  return `<optgroup label="기본 글꼴">${b}</optgroup>${u ? `<optgroup label="추가한 글꼴">${u}</optgroup>` : ''}`;
}
function fmtVal(v, unit) {
  v = Number(v);
  if (unit === 'em') return (v > 0 ? '+' : '') + v.toFixed(3).replace(/0+$/, '').replace(/\.$/, '') + 'em';
  if (unit === '%') return v + '%';
  if (unit === 'px') return v + 'px';
  return v.toFixed(2).replace(/0$/, '');
}
function slider(name, label, value, min, max, step, unit) {
  return `<label class="slider"><span class="slider-head"><span>${label}</span><output data-for="${name}" data-unit="${unit}">${fmtVal(value, unit)}</output></span>
    <input type="range" name="${name}" min="${min}" max="${max}" step="${step}" value="${value}"></label>`;
}
function imgField(name, kind, url, cls, hint) {
  return `<div class="img-field">
      <span class="${cls}" style="${url && SAFE_URL.test(url) ? `background-image:url('${esc(url)}')` : ''}"></span>
      <div class="controls">
        <div class="row"><span class="btn file-btn">이미지 업로드<input type="file" accept="image/*" data-theme-upload="${kind}" data-target="${name}"></span>
          <button type="button" class="link-btn" data-theme-clear="${name}">삭제</button></div>
        <input name="${name}" placeholder="${hint}" value="${esc(url)}" spellcheck="false">
      </div>
    </div>`;
}

function renderThemeForm() {
  const page = $('#theme-page');
  if (!page) return;
  const d = S.themeDraft;
  const pal = d.preset === 'auto' || !d.colors ? currentPalette() : d.colors;
  const sample = {
    id: 0, userId: S.me.id, createdAt: now(), replyToId: 0, rootId: 0, mentions: [], editedAt: 0,
    content: '성문 앞에서 그는 잠시 하늘을 올려다보았다.\n“늦었군. 해가 지기 전에 숲을 지나야 해.”\n글자 크기, 줄 간격, 자간을 변경하면 이 글에 바로 반영됩니다.',
  };
  const site = S.themeMode === 'site';
  page.innerHTML = `
    <form id="theme-form" class="stack" novalidate>
      ${site ? `<h3>로고와 사이트 이름</h3>
      ${imgField('logo-url', 'logo', d.logoUrl, 'logo-prev', '또는 로고 이미지 주소 (https://…)')}
      <label>사이트 이름 <small>비워 두면 ‘${esc(CFG.title)}’</small><input name="site-title" maxlength="30" value="${esc(d.siteTitle)}"></label>
      <label class="check"><input type="checkbox" name="show-title"${d.showTitle !== false ? ' checked' : ''}><span>로고를 넣었을 때 사이트 이름도 함께 표시</span></label>

      <h3>글꼴 추가</h3>
      <p class="hint-line">추가한 글꼴은 두 사람 모두 꾸미기에서 고를 수 있습니다.</p>
      ${d.fonts.length ? `<div class="font-list">${d.fonts.map(f => `<div class="font-row"><span class="font-name">${esc(f.name)}</span>
        <small>${esc(f.family)} (${f.kind === 'css' ? 'CSS 주소' : `파일 ${f.files.length}개`})</small>
        <button type="button" class="link-btn" data-font-del="${esc(f.id)}">제거</button></div>`).join('')}</div>` : ''}
      <div class="font-add">
        <label>글꼴 추가 <small>눈누 등에서 복사한 @font-face 코드를 그대로 붙여넣거나, 글꼴 CSS·파일 주소를 입력하세요. 8개까지</small>
          <textarea class="field" name="font-src" rows="4" spellcheck="false" placeholder="@font-face { font-family: '글꼴이름'; src: url('https://….woff2') format('woff2'); }"></textarea></label>
        <label>글꼴 이름 (font-family) <small>코드에 포함되어 있으면 비워 두어도 됩니다</small><input name="font-family" spellcheck="false"></label>
        <div class="row"><button type="button" class="btn" data-act="font-add"${d.fonts.length >= 8 ? ' disabled' : ''}>글꼴 추가</button><span class="form-err" id="font-err" role="alert"></span></div>
      </div>

      <h2 class="theme-sub">기본 꾸미기</h2>
      <p class="hint-line">로그인 화면과, 꾸미기를 따로 정하지 않은 사람에게 보입니다.</p>` : ''}
      <h3>색</h3>
      <div class="presets" role="group" aria-label="색 조합">
        <button type="button" class="preset" data-preset="auto" aria-pressed="${d.preset === 'auto'}"><span class="preset-sw auto"></span>기기 설정 따라가기</button>
        ${Object.keys(PRESETS).map(k => {
          const c = PRESETS[k].colors;
          return `<button type="button" class="preset" data-preset="${k}" aria-pressed="${d.preset === k}"><span class="preset-sw" style="--a:${c.bg};--b:${c.surface};--k:${c.accent}"></span>${PRESETS[k].name}</button>`;
        }).join('')}
        ${pluginPresets().map(t => `<button type="button" class="preset" data-preset="${esc(t.key)}" aria-pressed="${d.preset === t.key}" title="플러그인: ${esc(t.plugin)}"><span class="preset-sw" style="--a:${t.colors.bg};--b:${t.colors.surface};--k:${t.colors.accent}"></span>${esc(t.name)}</button>`).join('')}
      </div>
      <div class="color-grid">${COLOR_FIELDS.map(([k, label]) => `<label class="color-field"><input type="color" name="c-${k}" value="${normHex(pal[k])}"><span>${label}</span><code data-code="${k}">${normHex(pal[k])}</code></label>`).join('')}</div>
      <p class="hint-line">‘기기 설정 따라가기’는 휴대폰·컴퓨터가 어두운 모드이면 어둡게, 아니면 밝게 표시합니다. 색을 하나라도 변경하면 선택한 색으로 고정됩니다.</p>

      <h3>배경 이미지</h3>
      ${imgField('bg-url', 'background', d.bg.url, 'prev-header bg-prev', '또는 이미지 주소 (https://…)')}
      <div class="row">
        <label class="inline">채우는 방식
          <select name="bg-fit">
            <option value="cover"${d.bg.fit === 'cover' ? ' selected' : ''}>화면에 꽉 채우기</option>
            <option value="contain"${d.bg.fit === 'contain' ? ' selected' : ''}>전체가 보이게</option>
            <option value="repeat"${d.bg.fit === 'repeat' ? ' selected' : ''}>원래 크기로 반복</option>
          </select></label>
        <label class="check"><input type="checkbox" name="bg-fixed"${d.bg.fixed ? ' checked' : ''}><span>스크롤해도 배경 고정</span></label>
      </div>
      ${slider('bg-dim', '배경 흐리게', d.bg.dim, 0, 85, 1, '%')}
      ${slider('bg-panel', '글 영역 불투명도', d.bg.panel, 50, 100, 1, '%')}

      <h3>글꼴</h3>
      <div class="font-selects">
        <label>본문 <small>글, 소개, 글쓰기 칸</small><select name="f-body">${fontOptions(d.type.body.font, d)}</select></label>
        <label>화면 <small>메뉴, 버튼, 이름</small><select name="f-ui">${fontOptions(d.type.ui.font, d)}</select></label>
        <label>제목 <small>사이트 이름, 프로필 이름</small><select name="f-display">${fontOptions(d.type.display.font, d)}</select></label>
      </div>
      ${site ? '' : `<p class="hint-line">글꼴은 <button type="button" class="link-btn" data-nav="siteadmin">사이트 관리</button>에서 추가합니다.</p>`}

      <h3>글자 크기와 간격</h3>
      <div class="theme-sample compact">${postHTML(sample, { inThread: true })}</div>
      ${slider('b-size', '본문 글자 크기', d.type.body.size, 12, 26, 0.5, 'px')}
      ${slider('b-line', '본문 줄 간격', d.type.body.line, 1.1, 2.6, 0.05, '')}
      ${slider('b-track', '본문 자간', d.type.body.track, -0.1, 0.3, 0.005, 'em')}
      ${slider('u-size', '화면 글자 크기', d.type.ui.size, 12, 20, 0.5, 'px')}
      ${slider('u-track', '화면 자간', d.type.ui.track, -0.05, 0.15, 0.005, 'em')}
    </form>`;
  bindThemeForm($('#theme-form'));
  themeState();
  const code = $('#theme-code');
  if (code && document.activeElement !== code) code.value = themeCode(S.themeDraft);
}

function currentPalette() {
  const cs = getComputedStyle(document.documentElement);
  const o = {};
  COLOR_FIELDS.forEach(([k]) => { o[k] = normHex(cs.getPropertyValue('--' + k)); });
  return o;
}

function readThemeForm(form) {
  const f = form.elements;
  const d = S.themeDraft;
  d.bg = {
    url: f['bg-url'].value.trim(), fit: f['bg-fit'].value, fixed: f['bg-fixed'].checked,
    dim: Number(f['bg-dim'].value), panel: Number(f['bg-panel'].value),
  };
  if (f['logo-url']) {
    d.logoUrl = f['logo-url'].value.trim();
    d.siteTitle = f['site-title'].value.trim();
    d.showTitle = f['show-title'].checked;
  }
  d.type = {
    body: { font: f['f-body'].value, size: Number(f['b-size'].value), line: Number(f['b-line'].value), track: Number(f['b-track'].value) },
    ui: { font: f['f-ui'].value, size: Number(f['u-size'].value), track: Number(f['u-track'].value) },
    display: { font: f['f-display'].value },
  };
}

function themeChanged() {
  S.themeDirty = true;
  S.followSite = false;
  applyTheme(S.themeDraft);
  themeState();
}

function bindThemeForm(form) {
  const onInput = e => {
    const t = e.target;
    if (t.name === 'font-src' || t.name === 'font-family') return;
    if (/^c-/.test(t.name || '')) {
      const d = S.themeDraft;
      d.preset = 'custom';
      d.colors = {};
      COLOR_FIELDS.forEach(([k]) => { d.colors[k] = normHex(form.elements['c-' + k].value); });
      const code = form.querySelector(`[data-code="${t.name.slice(2)}"]`);
      if (code) code.textContent = normHex(t.value);
      $$('.preset', form).forEach(b => b.setAttribute('aria-pressed', 'false'));
    }
    if (t.type === 'range') {
      const out = form.querySelector(`output[data-for="${t.name}"]`);
      if (out) out.textContent = fmtVal(t.value, out.dataset.unit);
    }
    readThemeForm(form);
    if (t.name === 'bg-url' || t.name === 'logo-url') {
      const prev = t.closest('.img-field').querySelector('span[class]');
      const v = t.value.trim();
      prev.style.backgroundImage = v && SAFE_URL.test(v) ? `url('${v}')` : '';
    }
    themeChanged();
  };
  form.addEventListener('input', onInput);
  form.addEventListener('change', e => {
    if (e.target.matches('[data-theme-upload]')) return uploadThemeImage(e.target, form);
    onInput(e);
  });
  form.addEventListener('click', e => {
    const p = e.target.closest('[data-preset]');
    if (p) {
      const d = S.themeDraft;
      d.preset = p.dataset.preset;
      d.colors = d.preset === 'auto' ? null : clone(presetColors(d.preset) || PRESETS.lilac.colors);
      themeChanged();
      renderThemeForm();
      return;
    }
    const clr = e.target.closest('[data-theme-clear]');
    if (clr) {
      const inp = form.elements[clr.dataset.themeClear];
      inp.value = '';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    const del = e.target.closest('[data-font-del]');
    if (del) {
      const d = S.themeDraft;
      const key = 'u:' + del.dataset.fontDel;
      d.fonts = d.fonts.filter(f => f.id !== del.dataset.fontDel);
      if (d.type.body.font === key) d.type.body.font = THEME_DEFAULT.type.body.font;
      if (d.type.ui.font === key) d.type.ui.font = THEME_DEFAULT.type.ui.font;
      if (d.type.display.font === key) d.type.display.font = THEME_DEFAULT.type.display.font;
      themeChanged();
      renderThemeForm();
    }
  });
}

function addFont() {
  const form = $('#theme-form');
  const err = $('#font-err');
  err.textContent = '';
  const d = S.themeDraft;
  if (d.fonts.length >= 8) { err.textContent = '글꼴은 8개까지 추가할 수 있습니다.'; return; }
  const r = parseFontInput(form.elements['font-src'].value, form.elements['font-family'].value);
  if (r.error) { err.textContent = r.error; return; }
  if (d.fonts.some(f => f.family === r.font.family)) { err.textContent = '이미 추가한 글꼴입니다.'; return; }
  readThemeForm(form);
  d.fonts.push(r.font);
  themeChanged();
  renderThemeForm();
  toast(`‘${r.font.name}’을(를) 추가했습니다. 위의 본문·화면·제목 글꼴에서 선택해 사용하세요.`);
}

async function uploadThemeImage(inp, form) {
  if (!inp.files || !inp.files[0]) return;
  const kind = inp.dataset.themeUpload;
  const holder = inp.closest('.file-btn');
  const label = holder.firstChild.textContent;
  holder.firstChild.textContent = '업로드 중…';
  try {
    const dataUrl = await readImage(inp.files[0], kind === 'logo' ? 512 : 2400);
    const url = await call('apiUploadImage', S.token, dataUrl, kind);
    const target = form.elements[inp.dataset.target];
    target.value = url;
    target.dispatchEvent(new Event('input', { bubbles: true }));
  } catch (e) {
    handleErr(e);
  } finally {
    holder.firstChild.textContent = label;
    inp.value = '';
  }
}

function themeReset(next, markDirty) {
  S.themeDraft = next;
  S.themeDirty = !!markDirty;
  applyTheme(next);
  renderThemeForm();
}
/** 기본값 단추: 사이트 관리는 기본 꾸미기를 처음 상태로(사이트 이름·로고·글꼴은 그대로), 꾸미기는 사이트 기본 꾸미기 사용 */
function themeDefault() {
  if (S.themeMode === 'site') return themeReset(Object.assign(clone(THEME_DEFAULT), siteIdentity(S.themeDraft)), true);
  themeReset(clone(S.theme), true);
  S.followSite = true;
  themeState();
}

async function saveTheme(btn) {
  btn.disabled = true;
  try {
    if (S.themeMode === 'site') {
      const r = await call('apiSaveTheme', S.token, S.themeDraft);
      S.theme = r.theme;
      S.themeV = r.themeV;
      S.themeDraft = clone(r.theme);
      S.themeDirty = false;
      applyTheme(S.themeDraft);
      renderThemeForm();
      toast('사이트 관리를 저장했습니다. 상대 화면에도 곧 적용됩니다.');
      return;
    }
    const r = await call('apiSaveMyTheme', S.token, S.followSite ? null : lookOf(S.themeDraft));
    setMine(r.myTheme);
    S.themeV = r.themeV;
    S.themeDirty = false;
    S.followSite = false;
    S.themeDraft = editorBase();
    applyTheme(shownTheme());
    renderThemeForm();
    toast(S.mine ? '꾸미기를 저장했습니다.' : '사이트 기본 꾸미기를 사용합니다.');
  } catch (e) {
    handleErr(e);
  } finally {
    btn.disabled = false;
  }
}

// ───────────── 테마 파일 내보내기/불러오기 ─────────────
function themeCode(t) {
  return JSON.stringify({ format: 'rp-sns-theme', version: 1, name: (t && t.siteTitle) || CFG.title, exportedAt: new Date().toISOString(), theme: t }, null, 2);
}

async function exportThemeFile(toDrive, btn) {
  const name = safeName(((S.themeDraft && S.themeDraft.siteTitle) || CFG.title) + ' 테마 ' + fileStamp()) + '.json';
  const text = themeCode(S.themeDraft);
  if (!toDrive) { download(name, text, 'application/json'); toast('테마 파일 내려받기를 시작했습니다.'); return; }
  btn.disabled = true;
  try {
    const r = await call('apiSaveBackupFile', S.token, name, text, 'application/json');
    toast('드라이브 ‘역극 백업’ 폴더에 저장했습니다: ' + r.name);
  } catch (e) { handleErr(e); } finally { btn.disabled = false; }
}

/** 받은 테마를 서버와 같은 기준으로 먼저 걸러서, 미리보기에도 이상한 값이 들어가지 않게 합니다 */
function normalizeTheme(raw) {
  const t = raw && raw.format === 'rp-sns-theme' ? raw.theme : raw;
  if (!t || typeof t !== 'object' || !(t.type || t.preset || t.colors || t.bg)) throw new Error('테마 파일이 아닙니다.');
  const out = clone(THEME_DEFAULT);
  const num = (v, min, max, def) => { v = Number(v); return isFinite(v) ? Math.min(max, Math.max(min, v)) : def; };
  const hex = v => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v).toLowerCase() : null);
  const url = v => { v = String(v || '').trim(); return v && SAFE_URL.test(v) ? v : ''; };
  out.preset = ['auto', 'custom'].concat(Object.keys(PRESETS)).indexOf(t.preset) >= 0 || PLUGIN_PRESET_RE.test(String(t.preset || '')) ? t.preset : 'auto';
  if (out.preset !== 'auto') {
    const c = t.colors || {};
    if (COLOR_FIELDS.every(([k]) => hex(c[k]))) {
      out.colors = {};
      COLOR_FIELDS.forEach(([k]) => { out.colors[k] = hex(c[k]); });
    } else out.preset = 'auto';
  }
  out.siteTitle = String(t.siteTitle || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 30);
  out.showTitle = t.showTitle !== false;
  out.logoUrl = url(t.logoUrl);
  const bg = t.bg || {};
  out.bg = {
    url: url(bg.url), fit: ['cover', 'contain', 'repeat'].indexOf(bg.fit) >= 0 ? bg.fit : 'cover',
    fixed: bg.fixed !== false, dim: num(bg.dim, 0, 85, 0), panel: num(bg.panel, 50, 100, 100),
  };
  const remap = {};
  const used = {};
  out.fonts = (Array.isArray(t.fonts) ? t.fonts : []).slice(0, 8).map(f => {
    if (!f || !SAFE_FAMILY.test(String(f.family || ''))) return null;
    let id = String(f.id || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12);
    if (!id || used[id]) id = Math.random().toString(36).slice(2, 8);
    used[id] = true;
    remap['u:' + f.id] = 'u:' + id;
    const name = String(f.name || f.family).replace(/[\r\n\t]+/g, ' ').slice(0, 30);
    if (f.kind === 'css') return SAFE_LINK.test(String(f.url || '')) ? { id, name, family: f.family, kind: 'css', url: f.url } : null;
    const files = (Array.isArray(f.files) ? f.files : []).slice(0, 4).filter(x => x && SAFE_URL.test(String(x.url || ''))).map(x => {
      const w = Number(x.weight);
      return { url: x.url, weight: w >= 100 && w <= 900 && w % 100 === 0 ? w : 400, style: x.style === 'italic' ? 'italic' : 'normal' };
    });
    return files.length ? { id, name, family: f.family, kind: 'file', files } : null;
  }).filter(Boolean);
  const fontOk = k => {
    k = remap[k] || k;
    return BUILTIN_FONTS[k] || out.fonts.some(f => 'u:' + f.id === k) ? k : null;
  };
  const ty = t.type || {};
  const b = ty.body || {}, u = ty.ui || {}, d = ty.display || {};
  out.type = {
    body: { font: fontOk(b.font) || 'gowun-batang', size: num(b.size, 12, 26, 16.5), line: num(b.line, 1.1, 2.6, 1.75), track: num(b.track, -0.1, 0.3, 0) },
    ui: { font: fontOk(u.font) || 'ibm-plex', size: num(u.size, 12, 20, 15), track: num(u.track, -0.05, 0.15, 0) },
    display: { font: fontOk(d.font) || 'gowun-batang' },
  };
  return out;
}

function loadThemeText(text) {
  let theme;
  try {
    theme = normalizeTheme(JSON.parse(String(text || '').trim()));
  } catch (e) {
    toast(e instanceof SyntaxError ? '테마 코드를 읽지 못했습니다. 처음부터 끝까지 전체를 붙여넣었는지 확인해 주세요.' : errMsg(e));
    return;
  }
  S.themeDraft = S.themeMode === 'site' ? theme : Object.assign(clone(S.theme), lookOf(theme));
  themeChanged();
  renderThemeForm();
  $('#theme-code').value = themeCode(S.themeDraft);
  toast('테마를 불러왔습니다. 확인 후 저장하면 적용됩니다.');
}

// ───────────── 홈 화면에 추가 ─────────────
function platform() {
  const ua = navigator.userAgent || '';
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(ua);
  return {
    ios, android, mobile: ios || android,
    samsung: /SamsungBrowser/i.test(ua),
    inapp: /KAKAOTALK|Instagram|FBAN|FBAV|Line\/|NAVER\(inapp|DaumApps|everytimeApp|Twitter|Threads/i.test(ua),
  };
}
function isStandalone() {
  // navigator.standalone: 예전 아이폰 홈 화면 앱 표시(사파리 전용)
  try { return matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches || navigator.standalone === true; } catch (e) { return false; }
}

const INSTALL_STEPS = {
  ios: { name: '아이폰·아이패드 (Safari)', steps: [
    'Safari 아래쪽(아이패드는 위쪽)에 있는 공유 버튼을 누르세요. 네모에서 화살표가 위로 나온 모양입니다.',
    '목록을 내려 ‘홈 화면에 추가’를 누르세요.',
    '오른쪽 위 ‘추가’를 누르면 홈 화면에 아이콘이 생성됩니다.',
  ] },
  android: { name: '안드로이드 (Chrome)', steps: [
    'Chrome 오른쪽 위의 ⋮ 메뉴를 누르세요.',
    '‘홈 화면에 추가’를 누르세요. ‘앱 설치’로 표시될 수도 있습니다.',
    '‘추가’를 누르면 홈 화면에 아이콘이 생성됩니다.',
  ] },
  samsung: { name: '안드로이드 (삼성 인터넷)', steps: [
    '아래쪽의 ≡ 메뉴를 누르세요.',
    '‘현재 페이지 추가’(또는 ‘페이지 추가’)를 누르세요.',
    '‘홈 화면’을 선택하면 아이콘이 생성됩니다.',
  ] },
  pc: { name: '컴퓨터 (Chrome·Edge)', steps: [
    '브라우저 오른쪽 위 메뉴(⋮ 또는 …)를 여세요.',
    '‘저장 및 공유’ 등의 항목에서 ‘바로가기 만들기’를 누르세요. Edge는 ‘앱’ → ‘이 사이트를 앱으로 설치’입니다.',
    '‘창으로 열기’를 켜고 만들면 바탕화면·작업 표시줄에서 따로 열 수 있습니다.',
  ] },
};

function openInstallHelp() {
  const pf = platform();
  const mine = pf.ios ? 'ios' : pf.samsung ? 'samsung' : pf.android ? 'android' : 'pc';
  const stepsHTML = key => `<ol class="steps">${INSTALL_STEPS[key].steps.map(x => `<li>${esc(x)}</li>`).join('')}</ol>`;
  const others = Object.keys(INSTALL_STEPS).filter(k => k !== mine);
  const url = STATIC ? location.origin + '/' : CFG.appUrl;
  openModal(modalHead('홈 화면에 추가') + `<div class="install">
    ${S.installEvt ? '<div class="install-now"><p>이 브라우저에서는 바로 설치할 수 있습니다.</p><button type="button" class="btn btn-primary" data-act="install-now">앱 설치</button></div>' : ''}
    ${pf.inapp ? `<p class="install-warn">지금은 다른 앱(카카오톡 등) 안의 브라우저로 열려 있습니다. 화면 메뉴에서 ‘다른 브라우저로 열기’를 눌러 ${pf.ios ? 'Safari' : 'Chrome'}로 연 다음 아래 순서대로 진행하세요.</p>` : ''}
    <h4>${esc(INSTALL_STEPS[mine].name)}</h4>
    ${stepsHTML(mine)}
    ${url ? `<div class="url-row"><input id="install-url" readonly value="${esc(url)}" aria-label="사이트 주소"><button type="button" class="btn" data-act="copy-url">주소 복사</button></div>` : ''}
    <p class="hint-line">${STATIC ? '홈 화면 아이콘으로 열면 앱처럼 따로 열리며, 아이폰은 그 아이콘에서만 앱 알림을 켤 수 있습니다(iOS 16.4 이상). 처음 열 때 다시 로그인해야 할 수 있습니다.'
      : '홈 화면 아이콘으로 처음 열 때 다시 로그인해야 할 수 있습니다. 아이콘은 기기에 따라 로고 대신 화면 모습이나 글자로 표시될 수 있습니다.'}</p>
    <details class="install-more"><summary>다른 기기에서는</summary>
      ${others.map(k => `<h4>${esc(INSTALL_STEPS[k].name)}</h4>${stepsHTML(k)}`).join('')}
    </details>
  </div>`);
}

function copyText(text, input, msg) {
  const done = () => toast(msg || '주소를 복사했습니다.');
  const fallback = () => {
    if (!input) return;
    input.focus();
    input.select();
    try { if (document.execCommand('copy')) { done(); return; } } catch (e) { /* noop */ }
    toast('주소를 길게 눌러 복사해 주세요.');
  };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback);
  else fallback();
}

// ───────────── 글 링크 공유 ─────────────
// 링크는 저장해 둔 사이트 주소(내 도메인)로 만듭니다. 열면 로그인 화면이 먼저 나오고, 로그인하면 그 글로 갑니다.
function siteBase() { return CFG.siteUrl || (STATIC ? location.origin + '/' : ''); }
function shareLink(id) {
  const base = siteBase();
  if (base) return base + '#/post/' + id;
  return (CFG.gasUrl || CFG.appUrl || '') + '?post=' + id;
}
function publicLink(p) {
  const ref = p.id + '-' + p.pubKey;
  // GitHub판: 서버가 답하는 /p/ 주소(SNS·메신저가 미리보기를 만들 수 있음). 열면 사이트의 #/p/ 화면으로 넘어갑니다
  if (CF) return API_BASE + '/p/' + ref;
  const base = siteBase();
  return base ? base + '#/p/' + ref : (CFG.gasUrl || CFG.appUrl || '') + '?p=' + ref;
}
/** 공유 창의 공개 링크 칸에 플러그인이 더하는 것(SNS 미리보기 설정 등). change: 'on' | 'off' | '' */
function renderShareExtras(card, p, mine, change) {
  const host = $('#pub-plugins', card);
  if (!host) return;
  livePlugins().forEach(pl => {
    const sh = pl.hooks.share;
    if (!sh || typeof sh.render !== 'function') return;
    let box = host.querySelector(`[data-plugin-share="${pl.id}"]`);
    if (!box) {
      box = document.createElement('div');
      box.className = 'pl-share';
      box.dataset.pluginShare = pl.id;
      host.appendChild(box);
    }
    try {
      const r = sh.render(box, { post: p, mine, change: change || '' });
      if (r && typeof r.catch === 'function') r.catch(e => console.error('플러그인 공유 창 오류: ' + pl.id, e));
    } catch (e) { console.error('플러그인 공유 창 오류: ' + pl.id, e); }
  });
}
/** 공유 창: 로그인한 사람만 여는 링크 / 글마다 켜고 끄는 공개 링크 */
function openShare(id) {
  const p = S.posts.get(id);
  if (!p) return;
  const mine = S.me && p.userId === S.me.id;
  const send = navigator.share && platform().mobile ? '보내기' : '복사';
  openModal(modalHead('링크 공유') + `<div class="share">
      <section class="share-opt">
        <h4>로그인한 사람만</h4>
        <p class="hint-line">두 사람이 주고받을 때 사용하세요. 링크를 받아도 로그인해야 열립니다.</p>
        <div class="url-row"><input readonly id="share-login" value="${esc(shareLink(id))}" aria-label="로그인한 사람만 여는 링크"><button type="button" class="btn" data-share="share-login">${send}</button></div>
      </section>
      <section class="share-opt">
        <h4>공개 링크 <small>로그인 없이 이 글 하나만 열람</small></h4>
        ${mine ? `<label class="check"><input type="checkbox" id="pub-toggle"${p.pub ? ' checked' : ''}><span>공개 링크 켜기</span></label>`
          : (p.pub ? '' : '<p class="hint-line">공개 링크는 글쓴이만 켤 수 있습니다.</p>')}
        <div id="pub-row"${p.pub ? '' : ' hidden'}>
          <div class="url-row"><input readonly id="share-pub" value="${p.pub ? esc(publicLink(p)) : ''}" aria-label="공개 링크"><button type="button" class="btn" data-share="share-pub">${send}</button></div>
          <p class="hint-line">링크를 아는 누구나 로그인 없이 이 글 하나를 열람할 수 있습니다. 타래의 다른 글은 표시되지 않습니다. 끄면 링크가 바로 차단되며, 다시 켜면 새 링크가 만들어집니다.</p>
        </div>
        <div id="pub-plugins"></div>
      </section>
    </div>`, card => {
    renderShareExtras(card, p, mine, '');
    card.querySelector('.share').addEventListener('click', e => {
      const b = e.target.closest('[data-share]');
      if (b) sendLink($('#' + b.dataset.share, card).value, p);
    });
    const tg = $('#pub-toggle', card);
    if (tg) tg.addEventListener('change', async () => {
      tg.disabled = true;
      try {
        const np = await call('apiSetPublic', S.token, id, tg.checked);
        applyChanges([], [np]);
        $('#pub-row', card).hidden = !np.pub;
        $('#share-pub', card).value = np.pub ? publicLink(np) : '';
        renderShareExtras(card, np, mine, np.pub ? 'on' : 'off');
        toast(np.pub ? '공개 링크를 켰습니다. 링크를 아는 사람은 로그인 없이 이 글을 열람할 수 있습니다.' : '공개 링크를 껐습니다. 이전 링크는 더 이상 열리지 않습니다.');
      } catch (ex) {
        tg.checked = !tg.checked;
        handleErr(ex);
      } finally { tg.disabled = false; }
    });
  });
}
async function sendLink(url, p) {
  if (!url) return;
  const who = p ? persona(p.userId, p.au).displayName : '';
  if (navigator.share && platform().mobile) {
    try {
      await navigator.share({ title: siteTitle(), text: who ? `${who} 님의 글` : '', url });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return; // 공유 창을 닫음
    }
  }
  copyLink(url);
}
/** 예전 이름(다른 곳에서 부름) */
function sharePost(id) { openShare(id); }
async function copyLink(url) {
  const done = () => toast(/#\/p\/|\?p=|\/p\/\d/.test(url) ? '공개 링크를 복사했습니다. 링크를 아는 누구나 이 글을 열람할 수 있습니다.' : '링크를 복사했습니다. 로그인한 사람만 열람할 수 있습니다.');
  try { await navigator.clipboard.writeText(url); done(); return; } catch (e) { /* 아래 방법으로 */ }
  const ta = document.createElement('textarea');
  ta.value = url;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
  ta.remove();
  if (ok) { done(); return; }
  openModal(modalHead('링크 공유') + `<div class="install"><p class="lead">아래 링크를 길게 눌러 복사하세요. 로그인한 사람만 열람할 수 있습니다.</p>
      <div class="url-row"><input id="share-url" readonly value="${esc(url)}" aria-label="글 링크"></div></div>`, card => {
    const i = $('#share-url', card);
    i.focus();
    i.select();
  });
}
function siteFormHTML() {
  const fixedBy = CFG.siteFixed ? (CF ? '서버 설정(wrangler.toml)의 SITE_URL' : 'Code.gs의 CONFIG.SITE_URL') : (STATIC && SITE.siteUrl ? 'site/config.js의 siteUrl' : '');
  const off = fixedBy ? ' disabled' : '';
  const hint = fixedBy
    ? `${fixedBy}로 지정되어 있어 이곳에서는 변경할 수 없습니다.`
    : (CFG.siteUrl ? '' : '아직 저장된 주소가 없어 현재 열린 주소로 링크를 만듭니다. ') + '저장하면 그 주소에 이 사이트가 올라가 있는지 먼저 확인합니다. 비워 두고 저장하면 삭제됩니다.';
  return `<form id="site-form" class="row nowrap" novalidate>
      <input name="url" value="${esc(CFG.siteUrl || '')}" placeholder="https://rp.example.com" spellcheck="false" autocapitalize="off" inputmode="url" aria-label="사이트 주소"${off}>
      <button type="submit" class="btn"${off}>저장</button>
    </form>
    <p class="form-err" role="alert" id="site-err"></p>
    <p class="hint-line">${esc(hint)}</p>`;
}
function bindSiteForm(form) {
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('#site-err');
    const btn = $('[type=submit]', form);
    err.textContent = '';
    btn.disabled = true;
    btn.textContent = '확인 중…';
    try {
      const cfg = await call('apiSaveSiteUrl', S.token, form.elements.url.value);
      Object.assign(CFG, cfg);
      form.elements.url.value = CFG.siteUrl || '';
      toast(CFG.siteUrl ? '사이트 주소를 저장했습니다. 공유 링크와 알림이 이 주소로 열립니다.' : '사이트 주소를 삭제했습니다.');
    } catch (ex) {
      if (isAuthErr(ex)) return expired();
      err.textContent = errMsg(ex);
    } finally {
      btn.disabled = false;
      btn.textContent = '저장';
    }
  });
}

// ───────────── 공개 링크로 연 글(로그인 없이) ─────────────
function publicRef() {
  if (STATIC) { const m = location.hash.match(/^#\/p\/(\d{1,9}-[A-Za-z0-9_-]{16,40})$/); return m ? m[1] : ''; }
  return CFG.publicRef || '';
}
async function showPublic(ref) {
  $('#boot').hidden = true;
  $('#auth').hidden = true;
  $('#shell').hidden = true;
  $('#public').hidden = false;
  const body = $('#public-body');
  const foot = $('#public-foot');
  body.innerHTML = '<div class="loading">불러오는 중…</div>';
  foot.innerHTML = '';
  try {
    const r = await call('apiPublicPost', ref);
    if (r.cfg) Object.assign(CFG, r.cfg);
    receiveTheme(r.theme, r.themeV);
    const u = Object.assign({ id: -1 }, r.author);
    const p = Object.assign({ userId: -1, replyToId: 0, rootId: r.post.id, mentions: [], au: 0, deleted: false }, r.post);
    S.publicPost = p.id;
    body.innerHTML = `<div class="public-post">
        ${r.auName ? `<p class="public-au">구분 <b>${esc(r.auName)}</b></p>` : ''}
        <article class="post" data-id="${p.id}" style="--c:${esc(u.color)}">
          <div class="post-av">${avatar(u)}</div>
          <div class="post-main">
            <header class="post-head"><span class="name"><strong>${esc(u.displayName)}</strong><span class="handle">@${esc(u.handle)}</span></span>
              <time title="${fullTime(p.createdAt)}">${fullTime(p.createdAt)}</time></header>
            ${postBodyHTML(p)}
            ${p.editedAt ? `<footer class="post-actions"><span class="edited" title="${fullTime(p.editedAt)}">수정됨</span></footer>` : ''}
          </div>
        </article></div>`;
    foot.innerHTML = `<button type="button" class="btn" data-act="public-open">${S.token ? '타래에서 보기' : '로그인하고 타래 보기'}</button>`;
  } catch (e) {
    body.innerHTML = emptyHTML(errMsg(e), '링크가 꺼졌거나 글이 삭제되었을 수 있습니다.');
    foot.innerHTML = `<button type="button" class="btn" data-act="public-open">${S.token ? '사이트로 가기' : '로그인하기'}</button>`;
  }
}
function leavePublic() {
  const id = S.publicPost || 0;
  $('#public').hidden = true;
  CFG.publicRef = '';
  if (STATIC) { try { history.replaceState(null, '', id ? '#/post/' + id : location.pathname); } catch (e) { /* noop */ } }
  else if (id) CFG.openPost = id;
  if (S.token) { $('#boot').hidden = false; bootOrAuth(); } else showAuth();
}

// ───────────── 이 기기로 바로 받는 알림(웹 푸시) ─────────────
function pushSupported() {
  return STATIC && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !!window.crypto && !!crypto.subtle;
}
function b64uBytes(s) {
  s = String(s || '').replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}
async function endpointId(endpoint) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint)));
  return btoa(String.fromCharCode.apply(null, h.subarray(0, 9))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function sameKey(sub, key) {
  try {
    const a = new Uint8Array(sub.options.applicationServerKey);
    const b = b64uBytes(key);
    return a.length === b.length && a.every((x, i) => x === b[i]);
  } catch (e) { return true; } // 알 수 없으면 그대로 둡니다
}
function deviceLabel() {
  const ua = navigator.userAgent || '';
  const dev = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone'
    : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '기기';
  const br = /SamsungBrowser/.test(ua) ? '삼성 인터넷' : /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox'
    : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return (dev + (br ? ' ' + br : '') + (isStandalone() ? ' 앱' : '')).slice(0, 40);
}
async function currentSub() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}
async function renderPushBox(n) {
  const box = $('#push-box');
  if (!box) return;
  if (n && n.push) { S.pushKey = n.push.key; S.pushDevices = n.push.devices || []; }
  const st = $('#push-state'), on = $('[data-act="push-on"]', box), off = $('[data-act="push-off"]', box), inst = $('[data-push-install]', box);
  const devs = S.pushDevices || [];
  on.hidden = off.hidden = inst.hidden = true;
  $('#push-devices').textContent = devs.length
    ? '알림을 켠 기기: ' + devs.map(d => (d.label || '기기') + '(' + (d.events === 'all' ? '모든 글' : '멘션·답글') + ')').join(', ')
    : '';
  const prefs = $('#push-prefs');
  prefs.hidden = true;
  S.pushEndpoint = '';
  const pf = platform();
  if (pf.ios && !isStandalone()) {
    st.textContent = '아이폰·아이패드는 이 사이트를 홈 화면에 추가한 뒤 그 아이콘으로 열었을 때만 켤 수 있습니다(iOS 16.4 이상).';
    inst.hidden = false;
    return;
  }
  if (!pushSupported()) { st.textContent = '이 브라우저는 앱 알림을 지원하지 않습니다. 아래의 이메일 알림을 사용하세요.'; return; }
  if (Notification.permission === 'denied') {
    st.textContent = '이 기기에서 이 사이트의 알림이 차단되어 있습니다. 브라우저(또는 휴대폰) 설정에서 알림을 허용한 뒤 새로고침하세요.';
    return;
  }
  let sub = null;
  try { sub = await currentSub(); } catch (e) { /* noop */ }
  const id = sub ? await endpointId(sub.endpoint) : '';
  const here = sub ? devs.find(d => d.id === id) : null;
  const onHere = !!here;
  st.textContent = onHere ? '이 기기에서 켜져 있습니다.' : '이 기기에서는 꺼져 있습니다.';
  on.hidden = onHere;
  off.hidden = !onHere;
  S.pushEndpoint = onHere ? sub.endpoint : '';
  if (onHere) {
    $$('input[name=pEvents]', prefs).forEach(r => { r.checked = r.value === (here.events || 'mentions'); });
    $('input[name=pOnlyAway]', prefs).checked = here.onlyAway !== false;
    $('input[name=pPreview]', prefs).checked = !!here.preview;
    prefs.hidden = false;
  }
}
/** 이 기기의 앱 알림 조건: 바꾸면 바로 저장 */
async function savePushPrefs() {
  const box = $('#push-prefs');
  if (!box || !S.pushEndpoint) return;
  const out = $('#push-prefs-state');
  const inputs = $$('input', box);
  const prefs = {
    events: ($('input[name=pEvents]:checked', box) || {}).value || 'mentions',
    onlyAway: $('input[name=pOnlyAway]', box).checked,
    preview: $('input[name=pPreview]', box).checked,
  };
  inputs.forEach(i => { i.disabled = true; });
  out.textContent = '저장하는 중…';
  try {
    const n = await call('apiSavePushPrefs', S.token, S.pushEndpoint, prefs);
    await renderPushBox(n);
    out.textContent = '이 기기의 알림 조건을 저장했습니다.';
  } catch (e) {
    if (isAuthErr(e)) return expired();
    out.textContent = errMsg(e);
  } finally {
    inputs.forEach(i => { i.disabled = false; });
  }
}
async function enablePush(btn) {
  if (!pushSupported()) return;
  // 아이폰은 버튼을 누른 바로 그 순간에 권한을 물어야 합니다(앞에 다른 기다림을 두지 않음)
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { toast('알림을 허용해야 켤 수 있습니다.'); renderPushBox(); return; }
  btn.disabled = true;
  try {
    if (!S.pushKey) { const n0 = await call('apiGetNotify', S.token); S.pushKey = n0.push && n0.push.key; }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub && !sameKey(sub, S.pushKey)) { await sub.unsubscribe(); sub = null; }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(S.pushKey) });
    const n = await call('apiSavePush', S.token, sub.toJSON(), deviceLabel());
    store.set(K.push, '1');
    await renderPushBox(n);
    toast('이 기기에서 알림을 켰습니다. ‘시험 알림 보내기’로 확인해 보세요.');
  } catch (e) {
    if (isAuthErr(e)) return expired();
    toast(/permission|denied|NotAllowed/i.test(rawMsg(e)) ? '알림 권한을 얻지 못했습니다.' : errMsg(e));
  } finally {
    btn.disabled = false;
  }
}
async function disablePush(btn, quiet) {
  if (btn) btn.disabled = true;
  try {
    const sub = await currentSub();
    store.del(K.push);
    if (sub) {
      const endpoint = sub.endpoint;
      await sub.unsubscribe().catch(() => {});
      const n = await call('apiDeletePush', S.token, endpoint);
      if (!quiet) { await renderPushBox(n); toast('이 기기에서 알림을 껐습니다.'); }
    }
  } catch (e) {
    if (!quiet) handleErr(e);
  } finally {
    if (btn) btn.disabled = false;
  }
}
/** 켜 둔 기기는 열 때마다 구독을 서버에 다시 알려 줍니다(서명 키가 바뀌었으면 새로 구독) */
async function syncPush() {
  if (!pushSupported() || !store.get(K.push) || Notification.permission !== 'granted') return;
  try {
    const n = await call('apiGetNotify', S.token);
    S.pushKey = n.push && n.push.key;
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub && !sameKey(sub, S.pushKey)) { await sub.unsubscribe(); sub = null; }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(S.pushKey) });
    await call('apiSavePush', S.token, sub.toJSON(), deviceLabel());
  } catch (e) { console.warn('push sync', e); }
}

// ───────────── 따로 올린 사이트: 설치·서비스 워커 ─────────────
// 설치한 앱(홈 화면 앱)으로 연 창이면 서비스 워커에 알립니다. 알림을 누르면 서비스 워커가 브라우저 탭보다 이 창을 먼저 찾고,
// 이 창이 닫혀 있으면 앱으로 새로 엽니다
function markAppWindow() {
  if (!isStandalone()) return;
  navigator.serviceWorker.ready.then(r => { if (r.active) r.active.postMessage({ type: 'standalone' }); }).catch(() => {});
}
// 알림을 눌러 연 글(서비스 워커가 2분 동안 적어 둠). 아이폰 홈 화면 앱이 첫 화면으로만 열렸을 때 이어서 엽니다
const PENDING_MS = 120000;
async function takePendingOpen() {
  if (!STATIC || !S.me || !('caches' in window)) return;
  try {
    const c = await caches.open('lychee-meta');
    const r = await c.match('pending');
    if (!r) return;
    await c.delete('pending');
    const p = await r.json();
    if (!p || !p.hash || Date.now() - (Number(p.at) || 0) > PENDING_MS) return;
    if (location.hash === p.hash) return;
    openFromNotif(p.hash);
  } catch (e) { /* 못 읽어도 알림은 첫 화면으로 열림 */ }
}
// 알림 하나에 '열어라'가 두 번(서비스 워커 메시지 + 적어 둔 글) 와도 한 번만 엽니다
function openFromNotif(h) {
  const now = Date.now();
  if (S.notifOpen && S.notifOpen.hash === h && now - S.notifOpen.at < 5000) return;
  S.notifOpen = { hash: h, at: now };
  closeModal();
  openHash(h);
}
function dropPendingOpen() {
  if ('caches' in window) caches.open('lychee-meta').then(c => c.delete('pending')).catch(() => {});
}
function initPwa() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(e => console.warn('service worker', e));
    navigator.serviceWorker.addEventListener('message', e => {
      const d = e.data || {};
      if (d.type === 'open' && S.me) { dropPendingOpen(); openFromNotif(d.hash || '#/'); }
    });
    markAppWindow();
  }
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    S.installEvt = e;
    if (S.view && S.view.name === 'home') {
      const old = $('.install-tip');
      const html = installTipHTML();
      if (old) old.outerHTML = html;
      else if (html) $('#view').insertAdjacentHTML('afterbegin', html);
    }
  });
  window.addEventListener('appinstalled', () => {
    S.installEvt = null;
    store.set('rp.installTipClosed', '1');
    $$('.install-tip').forEach(x => x.remove());
    toast('설치했습니다. 홈 화면이나 앱 목록에서 열 수 있습니다.');
  });
  window.addEventListener('popstate', () => {
    const pub = publicRef();
    if (pub) { showPublic(pub); return; }
    if (!$('#public').hidden) return;
    if (!S.me) return;
    closeModal();
    if (S.stack.length) doBack();
    else if (!openHash(location.hash, { root: true, noHistory: true })) go('home', {}, { root: true, noHistory: true });
  });
}
async function installNow() {
  const e = S.installEvt;
  if (!e) return openInstallHelp();
  closeModal();
  S.installEvt = null;
  try {
    e.prompt();
    const r = await e.userChoice;
    if (r && r.outcome !== 'accepted') S.installEvt = null;
  } catch (x) { openInstallHelp(); }
}
/** 다음에 열 때 로그인 화면부터 꾸미기를 바로 입히려고 저장해 둡니다 */
function savePub(r) {
  if (!STATIC || !r) return;
  store.set(K.pub, JSON.stringify({ cfg: r.cfg || null, theme: r.theme || null, themeV: r.themeV || 0 }));
}
function readPub() { try { return JSON.parse(store.get(K.pub) || 'null'); } catch (e) { return null; } }
function canonicalRedirect() {
  try {
    if (!SITE || !SITE.siteUrl) return false;
    const want = new URL(SITE.siteUrl);
    if (want.protocol !== 'https:' || location.origin === want.origin) return false;
    if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return false;
    location.replace(want.origin + '/' + location.hash);
    return true;
  } catch (e) { return false; }
}
async function refreshPublic() {
  try {
    const r = await call('apiPublic');
    savePub(r);
    Object.assign(CFG, r.cfg || {});
    $('[data-invite]').hidden = !CFG.needInvite;
    receiveTheme(r.theme, r.themeV);
  } catch (e) {
    const err = $('#login-form .form-err');
    if (err) err.textContent = errMsg(e) + (STATIC ? ' (' + API_HINT + ')' : '');
  }
}

// ───────────── 알림 설정 ─────────────
function fillNotifyForm(form, n) {
  const f = form.elements;
  f.email.value = n.email || '';
  $$('input[name=events]', form).forEach(r => { r.checked = r.value === (n.events || 'mentions'); });
  f.onlyAway.checked = n.onlyAway !== false;
  f.preview.checked = !!n.preview;
  const q = $('#mail-quota');
  if (q) q.textContent = n.mailReady === false ? '(서버에 구글 도우미가 연결되지 않아 지금은 사용할 수 없습니다)'
    : n.mailQuota != null ? `오늘 남은 이메일 발송량: ${nf(n.mailQuota)}통` : '';
  f.email.disabled = n.mailReady === false && !n.email;
  if (n.push) renderPushBox(n);
}
function notifyFromForm(form) {
  const f = form.elements;
  return {
    email: f.email.value.trim(),
    events: (form.querySelector('input[name=events]:checked') || {}).value || 'mentions',
    onlyAway: f.onlyAway.checked, preview: f.preview.checked,
  };
}
function bindNotifyForm(form) {
  fillNotifyForm(form, { events: 'mentions', onlyAway: true });
  const pp = $('#push-prefs', form);
  if (pp) pp.addEventListener('change', () => savePushPrefs());
  const myView = S.view;
  call('apiGetNotify', S.token).then(n => { if (S.view === myView) fillNotifyForm(form, n); }).catch(e => handleErr(e, true));
  form.addEventListener('submit', async e => {
    e.preventDefault();
    await saveNotify(form);
  });
}
async function saveNotify(form) {
  const err = $('.form-err', form);
  const btn = $('[type=submit]', form);
  err.textContent = '';
  btn.disabled = true;
  try {
    const n = await call('apiSaveNotify', S.token, notifyFromForm(form));
    fillNotifyForm(form, n);
    // 따로 올린 사이트는 앱 알림 조건을 기기마다 바로 저장하므로 이 단추는 이메일만
    toast(STATIC ? (n.email ? '이메일 알림을 저장했습니다.' : '이메일 알림을 껐습니다.')
      : n.email || (n.push && n.push.devices.length) ? '알림 설정을 저장했습니다.' : '알림을 껐습니다.');
    return n;
  } catch (e) {
    if (isAuthErr(e)) { expired(); return null; }
    err.textContent = errMsg(e);
    return null;
  } finally {
    btn.disabled = false;
  }
}
const VIA = { email: '이메일', push: '앱 알림' };
async function testNotify(btn) {
  const form = $('#notify-form');
  const out = $('#notify-result');
  btn.disabled = true;
  out.textContent = '보내는 중…';
  try {
    const n = await saveNotify(form);
    if (!n) { out.textContent = ''; return; }
    const r = await call('apiTestNotify', S.token);
    out.innerHTML = r.map(x => `${VIA[x.via] || x.via}${x.label ? ' (' + esc(x.label) + ')' : ''}: ${x.ok ? '발송 완료' : '실패 (' + esc(x.error || '알 수 없음') + ')'}`).join('<br>');
  } catch (e) {
    out.textContent = errMsg(e);
  } finally {
    btn.disabled = false;
  }
}

// ───────────── 멤버 목록·입력 중 ─────────────
/** 오른쪽(태블릿은 위쪽)의 상대 바로가기. 접속 여부는 보여 주지 않습니다 */
function renderPresence() {
  const side = $('#presence');
  const top = $('#top-presence');
  if (!S.me) { side.innerHTML = ''; top.innerHTML = ''; return; }
  const list = others();
  side.innerHTML = `<div class="pp-mark">${logoSlot('pp')}${list.length ? '멤버 목록' : '아직 혼자입니다'}</div>` +
    list.map(u => `<button type="button" class="pp" data-act="profile" data-uid="${u.id}">
        <span class="av-wrap">${avatar(u, 'sm')}</span>
        <span><span class="pp-name">${esc(u.displayName)}</span><br><span class="pp-status">@${esc(u.handle)}</span></span></button>`).join('') +
    (list.length ? '' : `<p class="pp-status" style="padding:0 10px">가입 코드를 알려 주면 상대가 계정을 만들 수 있습니다.</p>`);
  // 좁은 화면 오른쪽 위: '멤버' 제목 + 나를 뺀 멤버 사진(누르면 그 사람 프로필)
  top.innerHTML = list.length ? `<span class="top-pp-label">멤버</span>` + list.map(u => `<button type="button" class="av-wrap" data-act="profile" data-uid="${u.id}" title="${esc(u.displayName)}" aria-label="멤버 ${esc(u.displayName)} 프로필">${avatar(u, 'xs')}</button>`).join('') : '';
}
function updateBadges() {
  $$('.nav[data-nav="notifs"] .badge').forEach(b => {
    b.hidden = !S.unread;
    b.textContent = S.unread > 99 ? '99+' : String(S.unread);
  });
}

// ───────────── 실시간 연결(Cloudflare 서버) ─────────────
// 서버의 실시간 방(Durable Object)에 연결해 두면, 글이 바뀌는 순간 신호(rev)가 오고 그때만 바뀐 것을 받아 옵니다.
// 연결이 끊기면 다시 이을 때까지 예전처럼 2초마다 확인합니다. 연결돼 있을 때도 30초마다 한 번은 확인합니다(혹시 놓친 신호 대비).
const LIVE = { ws: null, on: false, tries: 0, timer: 0, ping: 0 };
function liveStart() {
  if (!CF || !CFG.live || !S.token || !S.me || LIVE.ws || !('WebSocket' in window)) return;
  clearTimeout(LIVE.timer);
  LIVE.timer = 0;
  let ws;
  try { ws = new WebSocket(API_BASE.replace(/^http/i, 'ws') + '/ws'); } catch (e) { liveRetry(); return; }
  LIVE.ws = ws;
  ws.onopen = () => { try { ws.send(JSON.stringify({ t: 'auth', token: S.token, vis: !document.hidden })); } catch (e) { /* noop */ } };
  ws.onmessage = e => {
    if (LIVE.ws !== ws || e.data === 'pong') return;
    let m = null;
    try { m = JSON.parse(e.data); } catch (x) { return; }
    if (m.t === 'ok') {
      LIVE.on = true;
      LIVE.tries = 0;
      clearInterval(LIVE.ping);
      LIVE.ping = setInterval(() => { if (LIVE.on && !document.hidden) { try { ws.send('ping'); } catch (x) { /* noop */ } } }, 30000);
      schedulePoll(0); // 연결되는 사이에 바뀐 것
    } else if (m.t === 'rev' && m.rev !== S.rev) {
      if (!document.hidden) schedulePoll(0); // 안 보고 있으면 다시 볼 때 한 번에 받습니다
    }
  };
  ws.onclose = e => {
    if (LIVE.ws !== ws) return;
    LIVE.ws = null;
    LIVE.on = false;
    clearInterval(LIVE.ping);
    if (!S.token) return;
    schedulePoll(0); // 끊긴 동안은 주기적 확인으로(로그인이 풀렸으면 여기서 로그인 화면으로)
    if (e.code !== 4001) liveRetry();
  };
}
function liveRetry() {
  clearTimeout(LIVE.timer);
  if (!S.token || document.hidden) { LIVE.timer = 0; return; } // 안 보는 동안은 다시 볼 때 잇습니다
  LIVE.timer = setTimeout(liveStart, Math.min(30000, 1000 * Math.pow(2, LIVE.tries++)));
}
function liveStop() {
  clearTimeout(LIVE.timer);
  clearInterval(LIVE.ping);
  LIVE.timer = 0;
  const ws = LIVE.ws;
  LIVE.ws = null;
  LIVE.on = false;
  if (ws) { try { ws.close(1000); } catch (e) { /* noop */ } }
}
function liveVisible() {
  if (!CF) return;
  if (LIVE.ws && LIVE.on) { try { LIVE.ws.send(JSON.stringify({ t: 'vis', v: !document.hidden })); } catch (e) { /* noop */ } }
  else if (!document.hidden && !LIVE.ws) { LIVE.tries = 0; liveStart(); }
}

// ───────────── 실시간(주기적 확인) ─────────────
/** 안 보고 있을 때(다른 탭·화면 꺼짐)는 확인을 쉽니다. 다시 보면 visibilitychange에서 한 번 확인하고 이어 갑니다 */
function pollPaused() { return S.refreshing || (document.hidden && !(Number(CFG.pollHiddenMs) > 0)); }
function schedulePoll(delay) {
  clearTimeout(S.pollTimer);
  if (!S.token || !S.me || pollPaused()) return;
  S.pollTimer = setTimeout(poll, delay);
}
async function poll() {
  if (!S.token || !S.me || pollPaused()) return;
  // 받는 중에 또 바뀌었다는 신호가 오면, 지금 것이 끝난 뒤 곧바로 한 번 더 받습니다(그 사이 바뀐 것을 놓치지 않게)
  if (S.polling) { S.pollAgain = true; return; }
  S.polling = true;
  S.pollAgain = false;
  let more = false;
  try {
    const r = await call('apiPoll', S.token, S.lastId, S.rev, null, S.themeV, !document.hidden);
    more = await applyPoll(r);
    S.pollFails = 0;
  } catch (e) {
    S.polling = false;
    if (isAuthErr(e)) { expired(); return; }
    S.pollFails++;
    console.warn('poll', e);
  }
  S.polling = false;
  const again = S.pollAgain;
  S.pollAgain = false;
  const base = document.hidden ? CFG.pollHiddenMs : (LIVE.on ? (CFG.livePollMs || 30000) : CFG.pollMs);
  schedulePoll(more || (again && !S.pollFails) ? 250 : Math.min(base * Math.pow(2, S.pollFails), 60000));
}

async function applyPoll(r) {
  S.skew = r.now - Date.now();
  receiveTheme(r.theme, r.themeV, r.myTheme);
  if (r.plugRev) notePlugRev(r.plugRev);
  if (r.resync) { await resync(); return false; }
  let usersChanged = false;
  if (r.users) usersChanged = setUsers(r.users);
  if (r.bot && setBot(r.bot)) usersChanged = true;
  // 플러그인 테마가 바뀌면 꾸미기 화면의 프리셋도 다시 그립니다(고치던 내용은 S.themeDraft에 그대로)
  if (r.code && setCodeState(r.code)) usersChanged = true;
  if (r.plugins && setPlugins(r.plugins) && S.view && isThemeEditor(S.view.name) && S.themeDraft && $('#theme-form')) renderThemeForm();
  if (r.aus && setAus(r.aus)) {
    usersChanged = true;
    if (S.view && S.view.name === 'aus' && $('#modal').hidden) go('aus', {}, { replace: true, restore: true, noHistory: true });
    else if (S.view && S.view.name === 'home') renderAuTabs();
    else if (S.view && S.view.name === 'thread') renderThreadAu();
  }
  if (r.lastId != null) S.lastId = Math.max(S.lastId, r.lastId);
  if (r.rev != null) S.rev = r.rev;
  if ((r.posts && r.posts.length) || (r.updated && r.updated.length)) applyChanges(r.posts || [], r.updated || []);
  if (usersChanged) { repaintUsers(); renderPresence(); }
  if ((r.posts && r.posts.length) || (r.updated && r.updated.length) || usersChanged) saveSnap();
  return !!r.more;
}

function applyChanges(fresh, upd) {
  const brandNew = fresh.filter(p => !S.posts.has(p.id));
  ingest(fresh);
  ingest(upd);
  fresh.forEach(p => { if (!p.deleted) addSorted(S.home.ids, p.id); });
  upd.forEach(p => { if (p.deleted) removeId(S.home.ids, p.id); });
  // 세계관별 목록(불러온 것만): 새 글은 맞는 목록에, 세계관이 바뀐 글은 옮깁니다
  Object.keys(S.lists).forEach(k => {
    const L = S.lists[k];
    if (!L.loaded) return;
    fresh.concat(upd).forEach(p => {
      if (p.id > ARCH_BASE() && !p.pending) return;
      if (!p.deleted && (p.au || 0) === Number(k)) addSorted(L.ids, p.id);
      else removeId(L.ids, p.id);
    });
  });
  if (fresh.concat(upd).some(p => p.id > ARCH_BASE() || p.rootId > ARCH_BASE())) forgetArchive();
  const incoming = brandNew.filter(p => !p.deleted && p.userId !== S.me.id);
  incoming.forEach(p => { if (!inHomeFilter(p)) S.auNew.add(p.au || 0); });
  incoming.forEach(p => {
    if (p.mentions.indexOf(S.me.id) >= 0 && p.id > S.notifRead) S.unread++;
  });
  updateBadges();
  patchView(fresh, upd, incoming);
}

function ARCH_BASE() { return CFG.archiveBase || 1000000; }
function patchView(fresh, upd, incoming) {
  const v = S.view;
  if (!v) return;
  const freshIds = new Set(fresh.map(p => p.id));
  const all = fresh.concat(upd).sort((a, b) => a.id - b.id);
  if (!all.length) return;

  if (v.name === 'home') {
    const feed = $('#feed');
    if (!feed) return;
    const y0 = window.scrollY;
    const h0 = document.documentElement.scrollHeight;
    // 보고 있던 글(화면 맨 위에 걸친 글)의 자리를 기억해 두었다가, 타래 묶음이 자리를 바꿔도 그 글이 그대로 보이게 합니다
    const anchor = y0 > 120 ? $$(':scope > .post', feed).find(el => el.getBoundingClientRect().bottom > 0) : null;
    const anchorTop = anchor ? anchor.getBoundingClientRect().top : 0;
    const L = homeList();
    if (!L.loaded) return;
    const inList = new Set(L.ids);
    all.forEach(p => {
      if (p.deleted || !inList.has(p.id)) { const el = feed.querySelector(`:scope > .post[data-id="${p.id}"]`); if (el) el.remove(); }
      else placePost(feed, p, 'desc', freshIds.has(p.id));
    });
    incoming = incoming.filter(p => inList.has(p.id));
    renderAuTabs();
    // 답글이 달리면 부모 글의 '타래 보기' 숫자도 바뀝니다
    fresh.forEach(p => { if (p.replyToId && S.posts.has(p.replyToId)) placePost(feed, S.posts.get(p.replyToId), 'desc', false); });
    linkLines(feed);
    if (!feed.querySelector('.post')) feed.innerHTML = emptyHTML('아직 작성된 글이 없습니다.', '글 작성 시 상대의 화면에도 바로 나타납니다.');
    if (y0 > 120) {
      const kept = anchor ? feed.querySelector(`:scope > .post[data-id="${anchor.dataset.id}"]`) : null;
      if (kept) window.scrollTo(0, window.scrollY + (kept.getBoundingClientRect().top - anchorTop));
      else window.scrollTo(0, y0 + (document.documentElement.scrollHeight - h0));
      if (incoming.length) { S.newCount += incoming.length; showNewPill(); }
    }
    return;
  }
  if (v.name === 'thread' && S.thread) {
    const rootId = S.thread.rootId;
    let changed = false;
    all.forEach(p => {
      if (p.rootId === rootId) { if (S.thread.ids.indexOf(p.id) < 0) S.thread.ids.push(p.id); changed = true; }
    });
    if (!changed) return;
    const rootPost = S.posts.get(rootId);
    if (rootPost && (rootPost.au || 0) !== (S.thread.au || 0)) {
      S.thread.au = rootPost.au || 0;
      renderThreadAu();
      renderThreadComposer();
    }
    const nearBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 260;
    renderThreadList();
    updateThreadTarget();
    if (nearBottom && incoming.some(p => p.rootId === rootId)) {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
    }
    return;
  }
  if (v.name === 'profile' && S.prof && S.prof.loaded) {
    let changed = false;
    all.forEach(p => {
      if (p.userId !== S.prof.uid) return;
      if (S.prof.au != null && (p.au || 0) !== S.prof.au) { changed = removeId(S.prof.ids, p.id) || changed; return; }
      if (p.deleted || !profMatch(p, S.prof.tab)) changed = removeId(S.prof.ids, p.id) || changed;
      // 새 글이거나, 고쳐서 링크가 생긴 글(받아 둔 범위 안)이면 넣습니다
      else if (freshIds.has(p.id) || !S.prof.cursor || p.id > S.prof.cursor) changed = addSorted(S.prof.ids, p.id) || changed;
      else changed = S.prof.ids.indexOf(p.id) >= 0 || changed;
    });
    if (changed) renderProfList();
    return;
  }
  if (v.name === 'notifs' && S.notif) {
    let changed = false;
    all.forEach(p => {
      const forMe = !p.deleted && p.userId !== S.me.id && p.mentions.indexOf(S.me.id) >= 0 && !isNotifHidden(p.id);
      if (forMe && freshIds.has(p.id)) changed = addSorted(S.notif.ids, p.id) || changed;
      else if (S.notif.ids.indexOf(p.id) >= 0) { if (!forMe) removeId(S.notif.ids, p.id); changed = true; }
    });
    if (changed) { renderNotifList(); markNotifsRead(S.notif.ids[0] || 0); }
  }
  if (v.name === 'bookmarks' && S.bm) {
    if (all.some(p => S.bm.ids.indexOf(p.id) >= 0)) renderBmList();
  }
}

/** 프로필(이름·색·사진)이 바뀌면 보이는 글을 다시 그립니다. 쓰던 글은 그대로 둡니다 */
function repaintUsers() {
  const v = S.view;
  if (!v) return;
  if (v.name === 'profile') { go('profile', v.params, { replace: true, restore: true }); return; }
  $$('#view .post[data-id]').forEach(el => {
    if (el.closest('#pf-preview, .imp-sample')) return;
    const p = S.posts.get(+el.dataset.id);
    if (p) el.outerHTML = postHTML(p, feedCtx(el.parentElement));
  });
  if (v.name === 'thread') renderThreadList();
  else $$('#view .feed').forEach(linkLines);
}

async function resync() {
  try {
    const r = await call('apiBootstrap', S.token, STATIC ? { siteUrl: SITE.siteUrl || '', origin: location.origin + '/' } : null);
    loadBootstrap(r);
    if (S.view) go(S.view.name, S.view.params, { replace: true, restore: true, noHistory: true });
  } catch (e) { handleErr(e, true); }
}

// ───────────── 시작·로그인 ─────────────
function loadBootstrap(r, merge) {
  S.me = r.me;
  S.usersSig = '';
  setUsers(r.users);
  S.botSig = '';
  setBot(r.bot);
  setCodeState(r.code || []);
  S.plugRev = r.plugRev || {};
  S.media = r.media || null; // 글에 이미지 첨부(GitHub판): { max, store, pref, r2, drive }
  const hadThemes = JSON.stringify(S.plugins || []);
  S.pluginsSig = '';
  setPlugins(r.plugins || []);
  // 저장해 둔 화면으로 먼저 열었으면, 받은 플러그인 테마로 꾸미기 프리셋을 다시 그립니다
  if (hadThemes !== JSON.stringify(S.plugins) && S.view && isThemeEditor(S.view.name) && S.themeDraft && $('#theme-form')) renderThemeForm();
  S.ausSig = '';
  setAus(r.aus || []);
  if (!merge) { S.lists = {}; S.auNew = new Set(); }
  if (r.cfg) Object.assign(CFG, r.cfg);
  savePub(r);
  S.me = S.users.get(r.me.id) || r.me;
  S.rev = r.rev;
  S.lastId = r.lastId;
  S.skew = r.now - Date.now();
  if (!merge) { S.posts.clear(); S.kids.clear(); }
  ingest(r.posts);
  S.home = { ids: r.posts.map(p => p.id), hasMore: r.hasMore, loading: false, loaded: true };
  const saved = store.get(K.notifRead(S.me.id));
  S.notifRead = saved == null ? S.lastId : Number(saved);
  if (saved == null) store.set(K.notifRead(S.me.id), S.notifRead);
  S.unread = r.posts.filter(p => p.userId !== S.me.id && p.mentions.indexOf(S.me.id) >= 0 && p.id > S.notifRead).length;
  S.bookmarks = new Set(r.bookmarks || []);
}

async function boot(isNew, refresh) {
  const r = await call('apiBootstrap', S.token, STATIC ? { siteUrl: SITE.siteUrl || '', origin: location.origin + '/' } : null);
  if (refresh && S.me && S.me.id === r.me.id && !$('#shell').hidden) {
    // 저장해 둔 화면을 보여 주던 중: 화면을 새로 열지 않고 내용만 최신으로(스크롤·쓰던 글 그대로)
    const sigBefore = S.usersSig + '\n' + S.ausSig;
    loadBootstrap(r, true);
    const peopleChanged = S.usersSig + '\n' + S.ausSig !== sigBefore;
    receiveTheme(r.theme, r.themeV, r.myTheme);
    setRefreshing(false);
    updateBadges();
    renderPresence();
    const v = S.view;
    if (v && v.name === 'home') {
      const y = window.scrollY;
      renderAuTabs();
      if (!homeList().loaded) loadHomeFilter(); else renderHomeFeed();
      window.scrollTo(0, y);
    } else if (v && v.name === 'thread') { renderThreadList(); updateThreadTarget(); }
    // 프로필 화면 등: 저장해 둔 뒤 이름·소개·프로필 항목·구분이 바뀌었으면 다시 그립니다
    else if (peopleChanged) repaintUsers();
    schedulePoll(300);
    liveStart();
    if (STATIC) setTimeout(syncPush, 2500);
    saveSnap();
    return;
  }
  setRefreshing(false);
  loadBootstrap(r);
  receiveTheme(r.theme, r.themeV, r.myTheme);
  $('#auth').hidden = true;
  $('#shell').hidden = false;
  $('#boot').hidden = true;
  updateBadges();
  renderPresence();
  S.stack = [];
  S.view = null;
  const hash = STATIC ? location.hash : (CFG.openPost ? '#/post/' + CFG.openPost : '');
  CFG.openPost = 0;
  if (isNew) go('settings', { onboarding: true }, { root: true });
  else {
    go('home', {}, { root: true });
    if (hash && hash !== '#/') { openHash(hash); S.notifOpen = { hash, at: Date.now() }; } // 알림·주소로 바로 들어온 글
    takePendingOpen();
  }
  schedulePoll(500);
  liveStart();
  if (STATIC) setTimeout(syncPush, 2500);
  saveSnap();
}

// ───────────── 빠른 시작: 마지막으로 본 화면을 이 기기에 저장해 두고, 열자마자 보여 줍니다 ─────────────
// 서버 답(보통 1~3초)을 기다리지 않고 저장해 둔 타임라인부터 그리고, 서버에서 받은 최신 내용으로 바꿉니다.
// 글 내용이 이 기기 브라우저에 그대로 남으므로 설정에서 끌 수 있고, 로그아웃하면 지웁니다.
function fastStartOn() { return store.get(K.fastStart) !== '0'; }
function tokenTag(t) {
  let h = 2166136261;
  for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}
let snapTimer = 0;
function saveSnap() {
  if (!fastStartOn() || !S.token || !S.me || !S.home || !S.home.loaded || S.refreshing) return;
  clearTimeout(snapTimer);
  snapTimer = setTimeout(writeSnap, 1200);
}
// 저장을 기다리는 중에 페이지를 떠나면(새로고침·닫기·다른 앱으로) 바로 저장합니다
function flushSnap() {
  if (!snapTimer) return;
  clearTimeout(snapTimer);
  snapTimer = 0;
  writeSnap();
}
window.addEventListener('pagehide', flushSnap);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushSnap(); });
function writeSnap() {
  snapTimer = 0;
  if (!fastStartOn() || !S.token || !S.me || !S.home) return;
  const ids = S.home.ids.filter(id => !isTemp(id)).slice(0, CFG.pageSize || 40);
  const r = {
    me: S.me, users: Array.from(S.users.values()), aus: Array.from(S.aus.values()),
    cfg: (() => { const c = Object.assign({}, CFG); delete c.openPost; delete c.publicRef; return c; })(), theme: S.theme, themeV: S.themeV,
    code: PLUG.list.map(pl => ({ id: pl.id, on: !PLUG.off.has(pl.id) })),
    rev: S.rev, lastId: S.lastId, now: now(), hasMore: S.home.hasMore || S.home.ids.length > ids.length,
    posts: ids.map(id => S.posts.get(id)).filter(Boolean),
  };
  const json = JSON.stringify({ v: 1, tag: tokenTag(S.token), at: Date.now(), r });
  if (json.length > 2e6) { clearSnap(); return; }
  store.set(K.snap, json);
}
function readSnap() {
  if (!fastStartOn() || !S.token) return null;
  try {
    const s = JSON.parse(store.get(K.snap) || 'null');
    if (s && s.v === 1 && s.tag === tokenTag(S.token) && Date.now() - s.at < 30 * 864e5 && s.r && s.r.me && Array.isArray(s.r.posts)) return s;
  } catch (e) { /* 깨졌으면 무시 */ }
  return null;
}
function clearSnap() { clearTimeout(snapTimer); store.del(K.snap); }
function setRefreshing(on) {
  S.refreshing = !!on;
  const bar = $('#sync-bar');
  if (bar) bar.hidden = !on;
}
/** 저장해 둔 화면을 바로 그립니다. 서버 답이 오면 boot(false, true)가 최신으로 바꿉니다 */
function showFromSnap(s) {
  // 알림·주소로 바로 들어온 글은 저장해 둔 설정을 입히기 전에 먼저 챙깁니다
  const hash = STATIC ? location.hash : (CFG.openPost ? '#/post/' + CFG.openPost : '');
  CFG.openPost = 0;
  loadBootstrap(s.r);
  receiveTheme(s.r.theme, s.r.themeV); // 내 꾸미기는 저장해 둔 화면보다 따로 적어 둔 것(K.mine)이 최신
  $('#auth').hidden = true;
  $('#shell').hidden = false;
  $('#boot').hidden = true;
  setRefreshing(true);
  updateBadges();
  renderPresence();
  S.stack = [];
  S.view = null;
  go('home', {}, { root: true });
  if (hash && hash !== '#/') { openHash(hash); S.notifOpen = { hash, at: Date.now() }; }
  takePendingOpen();
}

function showAuth() {
  $('#boot').hidden = true;
  $('#shell').hidden = true;
  $('#auth').hidden = false;
  const note = $('#auth-note');
  if (note) note.hidden = !(STATIC ? /^#\/post\/\d+/.test(location.hash) : CFG.openPost);
  setStrands();
}

function logoutLocal() {
  clearTimeout(S.pollTimer);
  liveStop();
  clearSnap();
  setRefreshing(false);
  S.token = null;
  store.del(K.token);
  S.me = null;
  S.view = null;
  S.stack = [];
  S.thread = S.prof = S.notif = S.bm = null;
  setMine(null);
  applyTheme(S.theme); // 로그인 화면은 사이트 기본 꾸미기
  if (STATIC) { try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* noop */ } }
  closeModal();
  showAuth();
}
function expired() {
  if (!S.token) return;
  logoutLocal();
  toast('로그인이 만료되었습니다. 다시 로그인해 주세요.');
}
async function logout() {
  const ok = await confirmBox('이 기기에서 로그아웃하시겠습니까?', '로그아웃');
  if (!ok) return;
  const t = S.token;
  // 이 기기의 앱 알림도 끕니다(다른 사람이 이 기기로 로그인해도 내 알림이 오지 않게)
  if (pushSupported()) await disablePush(null, true);
  logoutLocal();
  try { await call('apiLogout', t); } catch (e) { /* 이미 끊김 */ }
}

function bindAuth() {
  if (!CFG.needInvite) $('[data-invite]').hidden = true;
  $$('[data-auth-tab]').forEach(b => b.addEventListener('click', () => {
    const tab = b.dataset.authTab;
    $$('[data-auth-tab]').forEach(x => x.setAttribute('aria-selected', String(x === b)));
    $('#login-form').hidden = tab !== 'login';
    $('#signup-form').hidden = tab !== 'signup';
    $(tab === 'login' ? '#login-form input' : '#signup-form input').focus();
  }));
  const run = async (form, fn, payload, isNew) => {
    const err = $('.form-err', form);
    const btn = $('[type=submit]', form);
    err.textContent = '';
    btn.disabled = true;
    try {
      const r = await call(fn, payload);
      S.token = r.token;
      store.set(K.token, r.token);
      form.reset();
      await boot(isNew);
    } catch (e) {
      err.textContent = errMsg(e);
    } finally {
      btn.disabled = false;
    }
  };
  $('#login-form').addEventListener('submit', e => {
    e.preventDefault();
    const f = e.target.elements;
    run(e.target, 'apiLogin', { handle: f.handle.value, password: f.password.value }, false);
  });
  $('#signup-form').addEventListener('submit', e => {
    e.preventDefault();
    const f = e.target.elements;
    if (!/^[A-Za-z0-9_]{2,20}$/.test(f.handle.value.trim())) {
      $('.form-err', e.target).textContent = '아이디는 영문, 숫자, _를 사용해 2~20자로 정해 주세요.';
      return;
    }
    if (f.password.value.length < 6) { $('.form-err', e.target).textContent = '비밀번호는 6자 이상으로 정해 주세요.'; return; }
    run(e.target, 'apiSignup', { handle: f.handle.value, password: f.password.value, invite: f.invite.value }, true);
  });
}

function bindGlobal() {
  document.addEventListener('click', e => {
    const t = e.target;
    const pact = t.closest('[data-plugin-act]');
    if (pact && pact.closest('[data-plugin]')) { runPluginAct(pact); return; }
    const nav = t.closest('[data-nav]');
    if (nav) { closeModal(); navTo(nav.dataset.nav, nav.dataset.au, nav.dataset.id); return; }
    // 설정 분류: 뒤로 가기가 분류 목록으로 오도록 쌓아서 엽니다
    const set = t.closest('[data-set]');
    if (set) {
      const sec = SETTINGS_SECS.find(x => x.id === set.dataset.set);
      if (sec) go(sec.nav || 'settings', sec.nav ? {} : { section: sec.id });
      return;
    }
    const act = t.closest('[data-act]');
    if (act) { onAct(act.dataset.act, act); return; }
    const msg = t.closest('#thread-list .msg[data-id]');
    if (msg && !t.closest('a, textarea, input')) {
      if (String(window.getSelection() || '').length) return;
      const was = msg.classList.contains('acts-on');
      $$('#thread-list .msg.acts-on').forEach(m => m.classList.remove('acts-on'));
      if (!was) msg.classList.add('acts-on');
      return;
    }
    const post = t.closest('.post[data-id]');
    if (post && !post.closest('.compact') && !post.classList.contains('is-deleted') && !t.closest('a, textarea, input')) {
      if (String(window.getSelection() || '').length) return;
      const id = +post.dataset.id;
      if (!id || isTemp(id)) return;
      if (S.view && S.view.name === 'thread' && S.thread && S.thread.ids.indexOf(id) >= 0) return;
      go('thread', { id });
    }
  });
  $('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
  document.addEventListener('error', e => {
    const img = e.target;
    if (img && img.tagName === 'IMG' && img.closest('.av, .p-header')) img.remove();
  }, true);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { schedulePoll(0); takePendingOpen(); } // 다시 보면 바로 한 번 확인(밀린 글·수정·삭제를 한꺼번에)
    else if (pollPaused()) clearTimeout(S.pollTimer); // 안 보는 동안은 쉼
    liveVisible();
  });
  setInterval(() => {
    $$('time[data-ts]').forEach(t => { t.textContent = relTime(+t.dataset.ts); });
  }, 30000);
}

function onAct(act, el) {
  const id = +el.dataset.id;
  switch (act) {
    case 'back': return back();
    case 'compose': return openCompose();
    case 'close': return closeModal();
    case 'reply': return replyTo(id);
    case 'thread': closeModal(); return go('thread', { id });
    case 'profile': {
      closeModal();
      if (+el.dataset.uid === BOT_ID) return botInfo();
      const prm = { uid: +el.dataset.uid };
      if (el.dataset.au) prm.au = +el.dataset.au;
      return go('profile', prm);
    }
    case 'profile-au': {
      const prm = { uid: +el.dataset.uid };
      if (el.dataset.au !== '') prm.au = +el.dataset.au;
      if (S.prof && S.prof.tab) prm.tab = S.prof.tab;
      return go('profile', prm, { replace: true, noHistory: false });
    }
    case 'profile-tab': {
      const cur = S.view && S.view.params || {};
      const prm = { uid: cur.uid };
      if (cur.au != null) prm.au = cur.au;
      if (el.dataset.tab) prm.tab = el.dataset.tab;
      const y = window.scrollY;
      go('profile', prm, { replace: true, noHistory: false });
      // 탭을 바꿔도 머리글 위치는 그대로
      window.scrollTo(0, Math.min(y, ($('.p-tabs') || {}).offsetTop || 0));
      return;
    }
    case 'home-au':
      S.auNew.delete(Number(el.dataset.au));
      return setHomeAu(el.dataset.au);
    case 'home-au-go': return setHomeAu(el.dataset.au);
    case 'thread-au': return openThreadAu();
    case 'au-rename': return openAuRename(+el.dataset.au);
    case 'au-delete': return deleteAu(+el.dataset.au);
    case 'au-persona': closeModal(); return openPersona(+el.dataset.au);
    case 'push-on': return enablePush(el);
    case 'push-off': return disablePush(el);
    case 'install-now': return installNow();
    case 'share': return openShare(id);
    case 'bookmark': return toggleBookmark(id);
    case 'notif-hide': return hideNotif(id);
    case 'notif-clear': return clearNotifs();
    case 'cw-toggle': return toggleCw(el);
    case 'media': return openMedia(el);
    case 'chat-jump': return chatJump(id);
    case 'jump': return jumpTo(id);
    case 'more-text': return expandText(el);
    case 'public-open': return leavePublic();
    case 'edit': return openEdit(id);
    case 'delete': return deletePost(id);
    case 'more-home': return loadMoreHome(el);
    case 'more-list': return loadMoreList(el.dataset.kind, el);
    case 'totop':
      S.newCount = 0;
      el.hidden = true;
      return window.scrollTo({ top: 0, behavior: 'smooth' });
    case 'reply-last':
      if (S.thread) { S.thread.replyTo = 0; updateThreadTarget(); }
      return;
    case 'logout': return logout();
    case 'bot-settings': closeModal(); return go('settings', { section: 'bot' });
    case 'export': return doExport(el.dataset.fmt, el.dataset.to, el);
    case 'thread-export': return exportThread(el.dataset.fmt);
    case 'sheet-backup': return sheetBackup(el);
    case 'retry': return location.reload();
    case 'open-import': return go('import');
    case 'key-copy': return copyText($('#key-text').textContent, null, '키를 복사했습니다.');
    case 'arch-order':
      if (S.arch) { S.arch.order = el.dataset.order; loadArchive(true); }
      return;
    case 'arch-filter':
      if (S.arch) { S.archChoice = el.dataset.filter; S.arch.filter = el.dataset.filter; loadArchive(true); }
      return;
    case 'more-arch': return loadArchive(false, el);
    case 'clear-import': return clearMyImport();
    case 'run-import': return runImport(el);
    case 'theme-save': return saveTheme(el);
    case 'theme-revert': S.followSite = false; return themeReset(editorBase(), false);
    case 'theme-default': return themeDefault();
    case 'go-settings-site': return go('settings', { section: 'site' });
    case 'font-add': return addFont();
    case 'theme-export': return exportThemeFile(false, el);
    case 'theme-export-drive': return exportThemeFile(true, el);
    case 'theme-code': {
      const box = $('#theme-code-box');
      box.hidden = !box.hidden;
      el.setAttribute('aria-expanded', String(!box.hidden));
      if (!box.hidden) { $('#theme-code').value = themeCode(S.themeDraft); $('#theme-code').select(); }
      return;
    }
    case 'theme-code-load': return loadThemeText($('#theme-code').value);
    case 'install-help': closeModal(); return openInstallHelp();
    case 'install-tip-close':
      store.set('rp.installTipClosed', '1');
      el.closest('.install-tip').remove();
      return;
    case 'copy-url': return copyText($('#install-url').value, $('#install-url'));
    case 'notify-test': return testNotify(el);
  }
}

window.addEventListener('scroll', () => {
  if (window.scrollY < 80 && S.newCount) {
    S.newCount = 0;
    const pill = $('.new-pill');
    if (pill) pill.hidden = true;
  }
}, { passive: true });

async function start() {
  if (STATIC && canonicalRedirect()) return;
  initPlugins();
  const cached = STATIC ? readPub() : null;
  if (cached && cached.cfg) Object.assign(CFG, cached.cfg);
  const injected = window.APP_THEME || (cached ? { theme: cached.theme, v: cached.themeV } : {});
  S.theme = injected.theme || clone(THEME_DEFAULT);
  S.themeV = Number(injected.v) || 0;
  S.mine = S.token ? storedMine() : null; // 내 꾸미기는 이 기기에 적어 둔 것부터(서버 답이 오면 맞춤)
  const savedAu = store.get(K.homeAu);
  S.homeAu = savedAu && /^(all|\d+)$/.test(savedAu) ? savedAu : 'all';
  applyTheme(shownTheme());
  bindGlobal();
  bindAuth();
  setStrands();
  if (STATIC) initPwa();
  if (!GAS && !API_OK) {
    $('#boot').innerHTML = '<div style="text-align:center;padding:24px;max-width:420px"><p><b>config.js</b>에 서버 주소(Cloudflare Worker 주소 또는 Apps Script 웹 앱 주소 …/exec)를 입력해 주세요.</p></div>';
    return;
  }
  S.cwOpenAll = !!store.get(K.cwOpenAll);
  const pub = publicRef();
  if (pub) { showPublic(pub); return; }
  await bootOrAuth();
}
async function bootOrAuth(retry) {
  if (!S.token) { showAuth(); if (STATIC) refreshPublic(); return; }
  let shown = !!retry;
  if (!retry) {
    const snap = readSnap();
    if (snap) {
      try { showFromSnap(snap); shown = true; } catch (e) { clearSnap(); console.warn('snap', e); }
    }
  }
  try {
    await boot(false, shown);
  } catch (e) {
    if (isAuthErr(e)) { logoutLocal(); if (STATIC) refreshPublic(); return; }
    if (shown) {
      // 서버에 닿지 않으면 저장해 둔 화면을 그대로 두고 조금 뒤 다시 시도합니다
      setRefreshing(false);
      S.bootRetry = (S.bootRetry || 0) + 1;
      if (S.bootRetry === 1) toast('서버에 연결하지 못해 저장된 화면을 표시하고 있습니다. 잠시 후 다시 시도합니다.');
      setTimeout(() => { if (S.token) { setRefreshing(true); bootOrAuth(true); } }, Math.min(60000, 5000 * S.bootRetry));
      return;
    }
    $('#boot').innerHTML = `<div style="text-align:center;padding:24px"><p>${esc(errMsg(e))}</p>` +
      (STATIC ? '<p class="hint-line">' + (CF ? '계속 연결되지 않으면 ' + API_HINT + '.' : '계속 연결되지 않으면 config.js의 Apps Script 주소와 배포의 ‘액세스 권한: 모든 사용자’를 확인하세요.') + '</p>' : '') +
      '<button type="button" class="btn" data-act="retry">다시 시도</button></div>';
  }
}

start();
})();
