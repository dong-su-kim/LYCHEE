// 비밀번호 찾기: 각자 등록해 둔 이메일로 임시 비밀번호를 보냅니다(구글 도우미가 메일을 보내므로, 연결한 사이트에서만).
//
// - 이메일은 [설정 → 계정]에서 현재 비밀번호를 확인하고 등록합니다. 알림 이메일은 비밀번호 없이 바꿀 수 있어 따로 둡니다
//   (열려 있는 화면이나 앱 연결만으로 메일 주소를 바꿔 계정을 가져가지 못하게).
// - 요청만으로는 비밀번호가 바뀌지 않습니다. 메일의 임시 비밀번호로 로그인한 때에 바뀝니다(accounts.js apiLogin).
//   그래서 아이디만 아는 사람이 요청해도 주인이 로그아웃되거나 잠기지 않습니다.
// - 아이디가 있는지, 이메일을 등록했는지는 답에 드러내지 않습니다. 메일을 보내는 일은 답한 뒤에 합니다.
import { q, first, batch, takeRate, clearRateStmt, clientIp, setMetaStmt, delMetaStmt } from './db.js';
import { HANDLE_RE } from './util.js';
import { enc, dec, b64enc, sha256, hex, randomBytes, utf8 } from './crypto.js';
import { auth, passwordOk } from './accounts.js';
import { helperReady, helperCall } from './helper.js';
import { cleanEmail, siteInfo } from './notify.js';

const TTL_MS = 3600e3;
const ABC = 'abcdefghjkmnpqrstuvwxyz23456789'; // 헷갈리는 글자(0·o·1·l·i) 제외

/** 임시 비밀번호: 16자(약 79비트), 4자씩 -로. 화면(JavaScript.html MAIL_PW_RE)과 apppage.js가 이 모양으로 알아봅니다 */
function mailPassword() {
  let out = '';
  while (out.length < 16) for (const b of randomBytes(32)) if (b < 248 && out.length < 16) out += ABC[b % ABC.length];
  return out.match(/.{4}/g).join('-');
}

/**
 * 저장할 값. 서버는 PBKDF2를 60만 번 돌릴 수 없으므로 임시 비밀번호는 SHA-256만 씁니다(무작위 16자라 짐작할 수 없음).
 * 브라우저가 보내는 증명값은 Base64(SHA-256('lychee-temp|아이디|임시 비밀번호'))
 */
async function resetRecord(handleLc, pw) {
  return JSON.stringify({ hash: hex(await sha256(await sha256(utf8('lychee-temp|' + handleLc + '|' + pw)))), exp: Date.now() + TTL_MS });
}

const emailSql = "SELECT v FROM settings WHERE user_id = ? AND k = 'recover'";
async function readEmail(env, uid) {
  const r = await first(env, emailSql, uid);
  if (!r) return '';
  try { return JSON.parse(await dec(env, r.v, 'recover:' + uid)).email || ''; } catch (e) { return ''; }
}

/** 설정 화면: 비밀번호 찾기 이메일 */
export async function apiGetRecover(c, token) {
  const me = await auth(c, token);
  const [ready, email] = await Promise.all([helperReady(c.env), readEmail(c.env, me.id)]);
  return { ready, email };
}

/** 비밀번호 찾기 이메일 등록·변경(빈 값이면 삭제). proof: 현재 비밀번호의 증명값 */
export async function apiSaveRecover(c, token, proof, email) {
  const me = await auth(c, token);
  const env = c.env;
  email = cleanEmail(email);
  if (email && !(await helperReady(env))) throw new Error('구글 도우미를 연결해야 등록할 수 있습니다(설정 → 구글 도우미).');
  const key = 'recover_' + me.id;
  await takeRate(env, key, 10, 900);
  if (!(await passwordOk(me, proof))) throw new Error('현재 비밀번호가 맞지 않습니다.');
  await batch(env, [
    email
      ? q(env, "INSERT INTO settings (user_id, k, v) VALUES (?, 'recover', ?) ON CONFLICT(user_id, k) DO UPDATE SET v = excluded.v", me.id, await enc(env, JSON.stringify({ email }), 'recover:' + me.id))
      : q(env, "DELETE FROM settings WHERE user_id = ? AND k = 'recover'", me.id),
    delMetaStmt(env, 'pw_reset:' + me.id), // 예전 주소로 보낸 임시 비밀번호는 더 쓸 수 없게
    clearRateStmt(env, key),
  ]);
  return { ready: await helperReady(env), email };
}

/** 로그인 화면의 비밀번호 찾기. 답은 언제나 같습니다 */
export async function apiForgotPassword(c, form) {
  const env = c.env;
  const handle = String((form && form.handle) || '').trim().replace(/^@/, '');
  if (!HANDLE_RE.test(handle)) throw new Error('아이디를 정확히 입력해 주세요.');
  if (!(await helperReady(env))) throw new Error('구글 도우미를 연결한 사이트에서만 사용할 수 있습니다.');
  const lc = handle.toLowerCase();
  await takeRate(env, 'forgot_ip:' + clientIp(c), 10, 3600);
  await takeRate(env, 'forgot:' + lc, 3, 3600);
  const job = sendReset(c, lc).catch(e => console.error('forgot', e));
  if (c.ctx && typeof c.ctx.waitUntil === 'function') c.ctx.waitUntil(job); else await job;
  return true;
}

async function sendReset(c, lc) {
  const env = c.env;
  const u = await first(env, 'SELECT id, handle FROM users WHERE handle_lc = ?', lc);
  const email = u ? await readEmail(env, u.id) : '';
  if (!email) return;
  const pw = mailPassword();
  const info = await siteInfo(c);
  await setMetaStmt(env, 'pw_reset:' + u.id, await resetRecord(lc, pw)).run();
  await helperCall(env, 'mail', {
    to: email, name: info.name, subject: info.name + ' 임시 비밀번호',
    body: [
      '아이디: ' + u.handle,
      '임시 비밀번호: ' + pw,
      '',
      '1시간 안에 이 임시 비밀번호로 로그인하세요. 로그인하면 이전 비밀번호는 사용할 수 없고, 다른 기기에서는 모두 로그아웃됩니다.',
      '로그인한 뒤 [설정] > [계정]에서 새 비밀번호로 변경하세요.',
      '',
      '비밀번호 찾기를 요청하지 않았다면 이 메일을 무시하세요. 기존 비밀번호는 바뀌지 않습니다.',
      ...(info.site ? ['', info.site] : []),
    ].join('\n'),
  });
}
