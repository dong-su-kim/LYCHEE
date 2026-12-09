/**
 * 리치(lychee) — 구글 도우미 (선택)
 * Cloudflare 서버 대신 구글 계정으로 하는 일: ① 사진(프로필·꾸미기·글에 붙인 사진)을 구글 드라이브에 올리기 ② 이메일 알림 보내기 ③ 드라이브에 백업 파일 저장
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
    out = { ok: true, value: handle_(j) };
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function handle_(j) {
  const d = verify_(j);
  switch (j.kind) {
    case 'ping':
      return { ok: true, quota: mailQuota_() };
    case 'mail':
      MailApp.sendEmail({ to: String(d.to), subject: String(d.subject).slice(0, 200), body: String(d.body).slice(0, 20000), name: String(d.name || '').slice(0, 60) });
      return true;
    case 'image':
      return saveImage_(d, String(j.image || ''));
    case 'file':
      // 서버가 보낸 통째 백업은 서명된 내용 안에, 브라우저가 보낸 파일은 허가증 밖에 들어 있어요
      return d.t === 'ticket' ? saveFile_(j.name, j.content, j.mime) : saveFile_(d.name, d.content, d.mime);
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
  return 'https://lh3.googleusercontent.com/d/' + file.getId();
}

function saveFile_(name, content, mime) {
  const allowed = { 'application/json': 1, 'text/csv': 1, 'text/plain': 1, 'text/html': 1 };
  if (!allowed[mime]) throw new Error('저장할 수 없는 형식입니다.');
  name = String(name || 'backup').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 150);
  const file = folder_('backup').createFile(Utilities.newBlob(String(content || ''), mime, name));
  return { name: file.getName(), url: file.getUrl() };
}
