/**
 * 리치(lychee) — 구글 도우미 (선택)
 * Cloudflare 서버 대신 구글 계정으로 하는 일: ① 사진(프로필·꾸미기·글에 붙인 사진)을 구글 드라이브에 올리기 ② 이메일 알림 보내기 ③ 드라이브에 백업 파일 저장
 * ④ 지운 글의 이미지와 오래된 자동 백업을 휴지통으로 보내기
 *
 * 설치(한 번만):
 *  1. script.google.com → 새 프로젝트 → 이 파일 내용을 붙여 넣고 저장(프로젝트 이름 예: 리치 도우미)
 *  2. 함수 고르는 칸에서 setup 을 고르고 ▶ 실행 → 권한 허용 → 실행 기록에 나온 '도우미 비밀값'을 복사
 *  3. 오른쪽 위 [배포 → 새 배포] → 종류: 웹 앱 → 실행: 나 / 액세스 권한: 모든 사용자 → 배포 → '웹 앱 URL' 복사
 *  4. 타래 사이트의 [설정 → 구글 도우미]에 웹 앱 URL과 도우미 비밀값을 붙여 넣고 [연결]
 *
 * 요청마다 사이트 서버가 비밀값으로 서명하므로, 주소를 알아도 다른 사람은 이 도우미를 쓸 수 없어요.
 */
const FOLDERS = { image: '역극 이미지', backup: '역극 백업' };
// 2: 글 이미지 영수증, 글 이미지 정리(trash), 압축한 백업(gzip)과 오래된 자동 백업 정리
const HELPER_VERSION = 2;

function setup() {
  const p = PropertiesService.getScriptProperties();
  let s = p.getProperty('HELPER_SECRET');
  if (!s) {
    s = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    p.setProperty('HELPER_SECRET', s);
  }
  folder_('image');
  folder_('backup');
  let quota = '';
  try { quota = ' (오늘 보낼 수 있는 메일: ' + MailApp.getRemainingDailyQuota() + '통)'; } catch (e) { /* 메일 권한 없음 */ }
  Logger.log('도우미 비밀값: ' + s + quota + '\n이 값을 타래 사이트의 [설정 → 구글 도우미]에 붙여 넣으세요.');
  return s;
}

function doGet() {
  return ContentService.createTextOutput('리치(lychee) 구글 도우미가 동작 중입니다.');
}

function doPost(e) {
  let out;
  try {
    const j = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const v = handle_(j);
    // 글 이미지는 주소와 함께 영수증(이 도우미가 방금 올렸다는 서명)을 돌려줍니다. 예전 화면은 value만 읽습니다
    out = v && v.withReceipt ? { ok: true, value: v.value, receipt: v.receipt } : { ok: true, value: v };
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function handle_(j) {
  const d = verify_(j);
  switch (j.kind) {
    case 'ping':
      return { ok: true, quota: mailQuota_(), v: HELPER_VERSION };
    case 'mail':
      MailApp.sendEmail({ to: String(d.to), subject: String(d.subject).slice(0, 200), body: String(d.body).slice(0, 20000), name: String(d.name || '').slice(0, 60) });
      return true;
    case 'image':
      return saveImage_(d, String(j.image || ''));
    case 'file': {
      // 서버가 보낸 통째 백업은 서명된 내용 안에, 브라우저가 보낸 파일은 허가증 밖에 들어 있어요
      if (d.t === 'ticket') return saveFile_(j.name, j.content, j.mime, '');
      const r = saveFile_(d.name, d.content, d.mime, d.encoding);
      if (d.prune) r.pruned = pruneBackups_(d.prune);
      return r;
    }
    case 'trash':
      // 사이트 서버만(브라우저 허가증으로는 안 됨): 지운 글·뺀 이미지·글에 붙이지 않은 이미지
      if (d.t === 'ticket') throw new Error('모르는 요청입니다.');
      return trashImages_(d.ids);
    default:
      throw new Error('모르는 요청입니다.');
  }
}

function verify_(j) {
  const secret = PropertiesService.getScriptProperties().getProperty('HELPER_SECRET');
  if (!secret) throw new Error('도우미의 setup을 먼저 실행하세요.');
  const ts = Number(j.ts);
  if (!(Math.abs(Date.now() - ts) < 10 * 60 * 1000)) throw new Error('요청 시각이 맞지 않습니다. 기기 시계를 확인하세요.');
  const data = String(j.data || '');
  const want = Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature('rp-helper|' + j.kind + '|' + ts + '|' + data, secret, Utilities.Charset.UTF_8)).replace(/=+$/, '');
  const got = String(j.sig || '');
  let diff = want.length ^ got.length;
  for (let i = 0; i < Math.min(want.length, got.length); i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
  if (diff) throw new Error('서명이 맞지 않습니다.');
  // 같은 요청을 두 번 쓰지 못하게(사진·파일 허가증은 한 번만)
  const c = CacheService.getScriptCache();
  const k = 'sig_' + want.slice(0, 60);
  if (c.get(k)) throw new Error('이미 쓴 요청입니다. 다시 시도하세요.');
  c.put(k, '1', 1200);
  return JSON.parse(data);
}

function mailQuota_() {
  try { return MailApp.getRemainingDailyQuota(); } catch (e) { return null; }
}

function folder_(kind) {
  const p = PropertiesService.getScriptProperties();
  const key = 'FOLDER_' + kind;
  const id = p.getProperty(key);
  if (id) {
    try {
      const f = DriveApp.getFolderById(id);
      if (!f.isTrashed()) return f;
    } catch (e) { /* 지워졌으면 새로 */ }
  }
  const f = DriveApp.createFolder(FOLDERS[kind]);
  p.setProperty(key, f.getId());
  return f;
}

function saveImage_(d, dataUrl) {
  const m = dataUrl.match(/^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw new Error('jpg, png, webp, gif 이미지만 올릴 수 있습니다.');
  const bytes = Utilities.base64Decode(m[2]);
  if (bytes.length > 4 * 1024 * 1024) throw new Error('이미지는 4MB 이하만 올릴 수 있습니다.');
  const kinds = { avatar: 1, header: 1, logo: 1, background: 1, post: 1, import: 1 }; // post: 글에 붙인 사진, import: 마스토돈에서 가져온 사진
  const ext = m[1].split('/')[1].replace('jpeg', 'jpg');
  const name = (kinds[d.sub] ? d.sub : 'avatar') + '_' + String(d.handle || 'user').replace(/[^A-Za-z0-9_]/g, '') + '_' + Date.now() + '.' + ext;
  const file = folder_('image').createFile(Utilities.newBlob(bytes, m[1], name));
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e) {
    file.setTrashed(true);
    throw new Error('이 구글 계정은 링크 공개 공유가 막혀 있어 이미지를 업로드할 수 없습니다. 이미지 주소를 직접 입력해 주세요.');
  }
  const url = 'https://lh3.googleusercontent.com/d/' + file.getId();
  if (d.sub !== 'post' && d.sub !== 'import') return url;
  // 글 이미지: 사이트 서버가 이 파일을 '내가 올린 글 이미지'로 기록할 수 있게 영수증을 붙입니다
  return { withReceipt: true, value: url, receipt: receipt_(file.getId(), d.uid, d.sub) };
}

/** 영수증: 이 도우미가 이 사람의 글 이미지로 올린 파일이라는 서명(사이트 서버만 확인할 수 있음) */
function receipt_(fileId, uid, sub) {
  const secret = PropertiesService.getScriptProperties().getProperty('HELPER_SECRET');
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature('rp-receipt|' + fileId + '|' + uid + '|' + sub, secret, Utilities.Charset.UTF_8)).replace(/=+$/, '');
}

/**
 * 글 이미지 정리: 링크 공개를 먼저 끄고 휴지통으로 보냅니다(휴지통에 있어도 링크로 열리지 않게).
 * 이 도우미의 이미지 폴더에 있고 이름이 post_·import_로 시작하는 파일(글 이미지)만 건드립니다.
 * done: 정리했거나 이미 없는 파일, skipped: 정리 대상이 아닌 파일(사이트는 둘 다 기록에서 뺍니다)
 */
function trashImages_(ids) {
  const folderId = PropertiesService.getScriptProperties().getProperty('FOLDER_image');
  const done = [], skipped = [];
  (Array.isArray(ids) ? ids : []).slice(0, 200).forEach(function (id) {
    id = String(id || '');
    if (!/^[A-Za-z0-9_-]{2,200}$/.test(id)) return;
    let f = null;
    try { f = DriveApp.getFileById(id); } catch (e) { done.push(id); return; }
    if (f.isTrashed()) { done.push(id); return; }
    if (!inFolder_(f, folderId) || !/^(post|import)_/.test(f.getName())) { skipped.push(id); return; }
    try { f.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE); } catch (e) { /* 공유 설정을 바꿀 수 없는 계정 */ }
    f.setTrashed(true);
    done.push(id);
  });
  return { done: done, skipped: skipped };
}

function inFolder_(f, folderId) {
  if (!folderId) return false;
  const it = f.getParents();
  while (it.hasNext()) if (it.next().getId() === folderId) return true;
  return false;
}

/** encoding: 'base64'이면 content를 바이트로 풀어 저장(서버가 보낸 압축 백업 .json.gz) */
function saveFile_(name, content, mime, encoding) {
  const allowed = { 'application/json': 1, 'text/csv': 1, 'text/plain': 1, 'text/html': 1 };
  const gz = encoding === 'base64' && mime === 'application/gzip';
  if (!allowed[mime] && !gz) throw new Error('저장할 수 없는 형식입니다.');
  name = String(name || 'backup').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 150);
  const blob = gz ? Utilities.newBlob(Utilities.base64Decode(String(content || '')), mime, name) : Utilities.newBlob(String(content || ''), mime, name);
  const file = folder_('backup').createFile(blob);
  return { name: file.getName(), url: file.getUrl() };
}

/**
 * 오래된 자동 백업 정리: 이름이 '{prefix}… 자동.json(.gz)' 또는 '… 자동 2.json.gz'(여러 파일로 나눈 백업)인 것을
 * 한 번 백업한 묶음끼리 모아, 최근 keep 묶음만 남기고 휴지통으로 보냅니다(휴지통은 30일 뒤 저절로 비워집니다).
 */
function pruneBackups_(p) {
  const keep = Math.max(1, Math.min(365, Number(p && p.keep) || 14));
  const prefix = String((p && p.prefix) || '');
  if (!prefix) return 0;
  const groups = {};
  const it = folder_('backup').getFiles();
  while (it.hasNext()) {
    const f = it.next();
    const name = f.getName();
    if (name.indexOf(prefix) !== 0) continue;
    const m = name.match(/^(.* 자동)(?: \d{1,3})?\.json(?:\.gz)?$/);
    if (!m) continue;
    (groups[m[1]] = groups[m[1]] || []).push(f);
  }
  const newest = function (list) { return Math.max.apply(null, list.map(function (f) { return f.getDateCreated().getTime(); })); };
  let n = 0;
  Object.keys(groups).sort(function (a, b) { return newest(groups[b]) - newest(groups[a]); }).slice(keep).forEach(function (k) {
    groups[k].forEach(function (f) { f.setTrashed(true); n++; });
  });
  return n;
}
