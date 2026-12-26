// 계정: 가입·로그인·로그아웃·비밀번호·프로필, 로그인 확인
//
// 비밀번호는 서버로 보내지 않습니다. 브라우저가 PBKDF2-SHA256(비밀번호, 솔트, 60만 번)을 계산해 그 결과(증명값)만 보냅니다.
// (Cloudflare Worker는 한 번에 쓸 수 있는 계산 시간이 짧아, 시트 버전처럼 서버에서 60만 번을 돌릴 수 없습니다)
// 서버에는 증명값을 한 번 더 SHA-256으로 섞은 값만 저장합니다: pbkdf2c$반복$솔트$SHA256(증명값)
// 반복 횟수(PW_ITERATIONS)를 올리면, 각자 다음 로그인 때 브라우저가 새 횟수로 계산한 값으로 바뀝니다.
import { HANDLE_RE, BOT_HANDLE_DEFAULT, DEFAULT_COLORS, authErr, cleanLine, cleanText, cleanUrl, cleanColor, cleanFields, parseFields, inviteIssue } from './util.js';
import { q, first, all, batch, takeRate, clearRateStmt, clientIp, BUMP_REV, nextSeq, setMetaStmt, delMetaStmt } from './db.js';
import { enc, dec, decRaw, b64enc, b64dec, sha256, sha256Hex, hex, randomBytes, sameBytes, utf8, fakeSalt } from './crypto.js';
import { secrets } from './vault.js';

const LOGIN_FAIL = '아이디 또는 비밀번호가 맞지 않습니다.';

// ───── 로그인 확인 ─────
/**
 * 토큰 확인 + 계정 목록(두 명뿐이라 같이 읽음).
 * extra: 같은 왕복에 함께 읽을 문장(배열, 또는 토큰 해시를 받아 배열을 돌려주는 함수). 결과는 c.extra
 */
export async function auth(c, token, extra) {
  if (c.asAdmin) return adminActor(c, extra);
  if (typeof token !== 'string' || token.length < 32 || token.length > 200) throw authErr();
  const th = await sha256Hex(token);
  const more = typeof extra === 'function' ? extra(th) : (extra || []);
  const [sess, users, ...rest] = await batch(c.env, [
    q(c.env, 'SELECT user_id, expires_at FROM sessions WHERE token_hash = ?', th),
    q(c.env, 'SELECT * FROM users ORDER BY id'),
    ...more,
  ]);
  c.extra = rest;
  const s = sess[0];
  if (!s || Number(s.expires_at) < Date.now()) throw authErr();
  const list = users.map(rowToUser);
  const me = list.find(u => u.id === Number(s.user_id));
  if (!me) throw authErr();
  me.tokenHash = th;
  c.tokenHash = th;
  c.users = list;
  c.me = me;
  return me;
}

/**
 * 관리 계정이 사이트 설정을 바꿀 때(index.js의 apiAdminSite가 관리 토큰을 확인한 뒤에만 c.asAdmin을 켬).
 * 두 사람의 계정이 아니라 0번 '관리 계정'으로 부르고, 계정 목록은 그대로 읽습니다
 */
async function adminActor(c, extra) {
  const more = typeof extra === 'function' ? extra(c.adminHash || '') : (extra || []);
  const [users, ...rest] = await batch(c.env, [q(c.env, 'SELECT * FROM users ORDER BY id'), ...more]);
  c.extra = rest;
  c.users = users.map(rowToUser);
  c.tokenHash = c.adminHash || '';
  c.me = {
    id: 0, handle: 'admin', displayName: '관리 계정', bio: '', fields: '', avatarUrl: '', headerUrl: '', color: '#8a879c',
    pw: '', createdAt: 0, updatedAt: 0, admin: true, tokenHash: c.tokenHash,
  };
  return c.me;
}

/** 예약 글을 올릴 때(작업용 Durable Object): 로그인 없이 그 멤버로. 계정 목록과 extra를 함께 읽습니다 */
export async function authAs(c, uid, extra) {
  const [users, ...rest] = await batch(c.env, [q(c.env, 'SELECT * FROM users ORDER BY id'), ...(extra || [])]);
  c.extra = rest;
  c.users = users.map(rowToUser);
  const me = c.users.find(u => u.id === Number(uid));
  if (!me) throw new Error('글쓴이 계정을 찾을 수 없습니다.');
  me.tokenHash = '';
  c.tokenHash = '';
  c.me = me;
  return me;
}

/** 실시간 연결(Durable Object)에서 쓰는 가벼운 확인 */
export async function sessionUser(env, token) {
  if (typeof token !== 'string' || token.length < 32 || token.length > 200) return 0;
  const r = await first(env, 'SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?', await sha256Hex(token), Date.now());
  return r ? Number(r.user_id) : 0;
}

export function rowToUser(r) {
  return {
    id: Number(r.id), handle: String(r.handle), displayName: r.display_name || '', bio: r.bio || '', fields: r.fields || '',
    avatarUrl: r.avatar_url || '', headerUrl: r.header_url || '', color: r.color || DEFAULT_COLORS[0],
    pw: r.pw || '', createdAt: Number(r.created_at) || 0, updatedAt: Number(r.updated_at) || 0,
  };
}

export async function readUsers(env) { return (await all(env, 'SELECT * FROM users ORDER BY id')).map(rowToUser); }

/** 브라우저로 보낼 때만 풉니다 */
export async function publicUser(env, u) {
  const ad = 'user:' + u.id + ':';
  const url = v => /^https:\/\//.test(v) ? v : '';
  const [dn, bio, av, hd, fl] = await Promise.all([
    dec(env, u.displayName, ad + 'displayName'), dec(env, u.bio, ad + 'bio'),
    decRaw(env, u.avatarUrl, ad + 'avatarUrl'), decRaw(env, u.headerUrl, ad + 'headerUrl'),
    u.fields ? dec(env, u.fields, ad + 'fields') : '',
  ]);
  return {
    id: u.id, handle: u.handle, displayName: dn || u.handle, bio, fields: parseFields(fl),
    avatarUrl: url(av.text), headerUrl: url(hd.text),
    color: u.color, createdAt: u.createdAt, updatedAt: u.updatedAt,
  };
}
export function publicUsers(env, list) { return Promise.all(list.map(u => publicUser(env, u))); }

async function newSession(env, userId, sessionDays) {
  const token = hex(randomBytes(32));
  const now = Date.now();
  return { token, stmt: q(env, 'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)', await sha256Hex(token), userId, now, now + sessionDays * 864e5) };
}

// ───── 비밀번호 ─────
function parsePw(h) {
  const p = String(h || '').split('$');
  if (p[0] !== 'pbkdf2c' || p.length !== 4) return null;
  const it = Number(p[1]);
  return it >= 1000 && it <= 5000000 ? { it, salt: p[2], hash: p[3] } : null;
}

/** 새 비밀번호 증명값 검사: { salt(Base64 16바이트), it, proof(Base64 32바이트) } → 저장할 문자열 */
export async function pwRecord(c, next, label) {
  next = next || {};
  const salt = b64dec(next.salt || '');
  const proof = b64dec(next.proof || '');
  const it = Number(next.it);
  if (salt.length !== 16 || proof.length !== 32 || !(it >= c.conf.pwIterations && it <= 5000000)) {
    throw new Error((label || '비밀번호') + ' 처리에 실패했습니다. 화면을 새로고침한 뒤 다시 시도하세요.');
  }
  return 'pbkdf2c$' + it + '$' + b64enc(salt) + '$' + hex(await sha256(proof));
}

/** 저장된 값과 브라우저가 보낸 증명값 비교 */
async function checkProof(rec, proof) {
  if (!rec || typeof proof !== 'string' || proof.length > 200) return { ok: false };
  const got = hex(await sha256(b64dec(proof)));
  return { ok: sameBytes(utf8(got), utf8(rec.hash)) };
}

/** 이 계정의 비밀번호가 맞는지(증명값) */
export async function passwordOk(u, proof) { return (await checkProof(parsePw(u.pw), proof)).ok; }

/**
 * 로그인 전에 브라우저가 받아 가는 계산 재료(솔트·반복 횟수).
 * 없는 아이디도 아이디마다 늘 같은 가짜 값을 줘서 아이디가 있는지 알 수 없게 합니다.
 * upgrade: 저장된 값의 반복 횟수가 지금 설정보다 적으면, 브라우저가 새 횟수로 계산한 값도 함께 보냅니다.
 */
export async function apiLoginSalt(c, form) {
  const handle = String((form && form.handle) || '').trim().replace(/^@/, '');
  const lc = handle.toLowerCase();
  const it = c.conf.pwIterations;
  // 없는 아이디에도 같은 모양(같은 칸)으로 답해서 계정이 있는지 알 수 없게 합니다
  const fake = async () => ({ it, salt: await fakeSalt(c.env, lc), upgrade: false, nextIt: it });
  if (!HANDLE_RE.test(handle)) return fake();
  const u = await first(c.env, 'SELECT pw FROM users WHERE handle_lc = ?', lc);
  const rec = u && parsePw(u.pw);
  if (!rec) return fake();
  return { it: rec.it, salt: rec.salt, upgrade: rec.it < it, nextIt: it };
}

export async function apiSignup(c, form) {
  form = form || {};
  const handle = String(form.handle || '').trim();
  if (!HANDLE_RE.test(handle)) throw new Error('아이디는 영문, 숫자, _를 사용해 2~20자로 정해 주세요.');
  const issue = inviteIssue(c.conf.invite);
  if (issue) throw new Error(issue);
  await takeRate(c.env, 'invite_ip:' + clientIp(c), 10, 3600); // 한 곳에서 10번/시간
  await takeRate(c.env, 'invite', 50, 3600);                    // 전체 50번/시간
  if (!sameBytes(utf8(String(form.invite || '').trim()), utf8(c.conf.invite))) throw new Error('가입 코드가 맞지 않습니다.');
  const pw = await pwRecord(c, form);
  const env = c.env;
  const lc = handle.toLowerCase();
  const max = c.conf.maxAccounts;
  const n = await first(env, "SELECT COUNT(*) AS n, SUM(handle_lc = ?) AS dup, (SELECT v FROM meta WHERE k = 'bot_handle') AS bot, (SELECT COUNT(*) FROM npcs WHERE handle_lc = ?1 AND deleted = 0) AS npc FROM users", lc);
  if (max > 0 && Number(n.n) >= max) throw new Error('이 사이트는 계정을 ' + max + '개까지만 만들 수 있습니다.');
  if (Number(n.dup)) throw new Error('@' + handle + ' 은(는) 이미 사용 중인 아이디입니다.');
  if (lc === String(n.bot || BOT_HANDLE_DEFAULT).toLowerCase()) throw new Error('@' + handle + ' 은(는) 자동봇 아이디라서 사용할 수 없습니다. 다른 아이디를 정해 주세요.');
  if (Number(n.npc)) throw new Error('@' + handle + ' 은(는) NPC가 사용 중인 아이디입니다. 다른 아이디를 정해 주세요.');
  const id = await nextSeq(env, 'user_seq');
  const now = Date.now();
  const color = DEFAULT_COLORS[(id - 1) % DEFAULT_COLORS.length];
  const sess = await newSession(env, id, c.conf.sessionDays);
  let res;
  try {
    res = await batch(env, [
      // 계정 수 제한은 넣는 순간에 한 번 더 확인합니다(두 사람이 동시에 가입해도 넘지 않게)
      q(env, `INSERT INTO users (id, handle, handle_lc, display_name, color, pw, created_at, updated_at)
        SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ? <= 0 OR (SELECT COUNT(*) FROM users) < ? RETURNING id`,
      id, handle, lc, await enc(env, handle, 'user:' + id + ':displayName'), color, pw, now, now, max, max),
      sess.stmt,
      q(env, BUMP_REV),
    ]);
  } catch (e) {
    if (/UNIQUE/i.test(String(e && e.message))) throw new Error('@' + handle + ' 은(는) 이미 사용 중인 아이디입니다.');
    throw e;
  }
  if (!res[0].length) {
    await q(env, 'DELETE FROM sessions WHERE user_id = ?', id).run();
    throw new Error('이 사이트는 계정을 ' + max + '개까지만 만들 수 있습니다.');
  }
  c.changed(Number(res[2][0].n));
  return { token: sess.token, isNew: true };
}

export async function apiLogin(c, form) {
  form = form || {};
  const handle = String(form.handle || '').trim().replace(/^@/, '');
  if (!HANDLE_RE.test(handle)) throw new Error(LOGIN_FAIL);
  const lc = handle.toLowerCase();
  const byMail = await loginByMail(c, lc, form.temp);
  if (byMail) return byMail;
  // 시도 횟수는 '아이디 + 접속한 곳'마다 셉니다(15분에 10번). 그래서 다른 곳에서 일부러 틀려도 주인은 잠기지 않습니다.
  // 여러 곳에서 나눠 시도하는 것까지 막으려고 아이디 전체로도 셉니다(1시간에 100번)
  const ipKey = 'login:' + lc + '|' + clientIp(c);
  await takeRate(c.env, ipKey, 10, 900);
  await takeRate(c.env, 'login_all:' + lc, 100, 3600);
  const u = await first(c.env, 'SELECT id, pw FROM users WHERE handle_lc = ?', lc);
  const check = u ? await checkProof(parsePw(u.pw), form.proof) : { ok: false };
  if (!check.ok) throw new Error(LOGIN_FAIL);
  // 적은 반복 횟수로 저장된 값은 브라우저가 함께 보낸 새 증명값으로 바꿉니다
  const sess = await newSession(c.env, u.id, c.conf.sessionDays);
  const stmts = [sess.stmt, clearRateStmt(c.env, ipKey)];
  if (form.next) stmts.push(q(c.env, 'UPDATE users SET pw = ? WHERE id = ?', await pwRecord(c, form.next), u.id));
  await batch(c.env, stmts);
  return { token: sess.token };
}

/**
 * 메일로 받은 임시 비밀번호로 로그인(recover.js). temp: { proof, next }, next는 같은 비밀번호로 만든 저장용 값.
 * 이때 비로소 비밀번호가 임시 비밀번호로 바뀌고, 다른 기기는 모두 로그아웃됩니다. 맞지 않으면 null(보통 로그인으로 이어감).
 * 무작위 16자라 시도 횟수는 세지 않습니다. 틀리면 이어지는 보통 로그인에서 셉니다
 */
async function loginByMail(c, lc, temp) {
  if (!temp || typeof temp !== 'object') return null;
  const env = c.env;
  const r = await first(env, "SELECT u.id, m.k, m.v FROM users u JOIN meta m ON m.k = 'pw_reset:' || u.id WHERE u.handle_lc = ?", lc);
  if (!r) return null;
  const rec = JSON.parse(r.v);
  if (!(Number(rec.exp) > Date.now()) || !(await checkProof(rec, temp.proof)).ok) return null;
  const pw = await pwRecord(c, temp.next, '임시 비밀번호');
  const sess = await newSession(env, r.id, c.conf.sessionDays);
  await batch(env, [
    q(env, 'UPDATE users SET pw = ?, updated_at = ? WHERE id = ?', pw, Date.now(), r.id),
    q(env, 'DELETE FROM sessions WHERE user_id = ?', r.id),
    sess.stmt,
    delMetaStmt(env, r.k), // 한 번만 쓸 수 있게
    setMetaStmt(env, 'pw_temp:' + r.id, Date.now()), // 새 비밀번호로 바꾸라는 안내
    clearRateStmt(env, 'login:' + lc + '|' + clientIp(c)),
  ]);
  return { token: sess.token };
}

export async function apiLogout(c, token) {
  if (typeof token !== 'string' || token.length < 32 || token.length > 200) return true;
  await q(c.env, 'DELETE FROM sessions WHERE token_hash = ?', await sha256Hex(token)).run();
  return true;
}

/** oldProof: 지금 비밀번호의 증명값(apiLoginSalt로 받은 재료로 계산), next: 새 비밀번호 { salt, it, proof } */
export async function apiChangePassword(c, token, oldProof, next) {
  const me = await auth(c, token);
  const key = 'pw_' + me.id;
  await takeRate(c.env, key, 10, 900);
  const check = await checkProof(parsePw(me.pw), oldProof);
  if (!check.ok) throw new Error('현재 비밀번호가 맞지 않습니다.');
  const rec = await pwRecord(c, next, '새 비밀번호');
  // 다른 기기의 로그인은 끊고, 지금 기기는 그대로 둡니다
  await batch(c.env, [
    q(c.env, 'UPDATE users SET pw = ?, updated_at = ? WHERE id = ?', rec, Date.now(), me.id),
    q(c.env, 'DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', me.id, me.tokenHash),
    clearRateStmt(c.env, key),
    delMetaStmt(c.env, 'pw_temp:' + me.id), // 임시 비밀번호였으면 안내를 끕니다
    delMetaStmt(c.env, 'pw_reset:' + me.id), // 메일로 보낸 임시 비밀번호가 남아 있으면 못 쓰게
  ]);
  return true;
}

export async function apiUpdateProfile(c, token, form) {
  const me = await auth(c, token);
  form = form || {};
  const displayName = cleanLine(form.displayName, 30, '이름');
  if (!displayName) throw new Error('이름을 입력해 주세요.');
  const bio = cleanText(form.bio, 300, '소개');
  // 프로필 항목을 보내지 않으면(마스토돈 가져오기 등) 있던 것을 그대로 둡니다
  const fields = form.fields === undefined ? null : cleanFields(form.fields);
  const avatarUrl = cleanUrl(form.avatarUrl);
  const headerUrl = cleanUrl(form.headerUrl);
  const color = cleanColor(form.color) || me.color;
  const ad = 'user:' + me.id + ':';
  const env = c.env;
  const [dn, b, av, hd, fl] = await Promise.all([
    enc(env, displayName, ad + 'displayName'), enc(env, bio, ad + 'bio'),
    enc(env, avatarUrl, ad + 'avatarUrl'), enc(env, headerUrl, ad + 'headerUrl'),
    fields === null ? me.fields : fields.length ? enc(env, JSON.stringify(fields), ad + 'fields') : '',
  ]);
  const now = Date.now();
  const res = await batch(env, [
    fields === null
      ? q(env, 'UPDATE users SET display_name = ?, bio = ?, avatar_url = ?, header_url = ?, color = ?, updated_at = ? WHERE id = ?', dn, b, av, hd, color, now, me.id)
      : q(env, 'UPDATE users SET display_name = ?, bio = ?, avatar_url = ?, header_url = ?, color = ?, fields = ?, updated_at = ? WHERE id = ?', dn, b, av, hd, color, fl, now, me.id),
    q(env, BUMP_REV),
  ]);
  c.changed(Number(res[1][0].n));
  return publicUser(env, Object.assign({}, me, { displayName: dn, bio: b, avatarUrl: av, headerUrl: hd, color, fields: fl, updatedAt: now }));
}

/**
 * 암호화 키 보기(백업해 두라고): 비밀번호를 한 번 더 확인합니다.
 * 이 키가 있어야 드라이브 백업이나 데이터베이스를 다른 곳에서 되살릴 수 있어요.
 */
export async function apiShowKey(c, token, proof) {
  const me = await auth(c, token);
  const key = 'key_' + me.id;
  await takeRate(c.env, key, 10, 900);
  if (!(await checkProof(parsePw(me.pw), proof)).ok) throw new Error('비밀번호가 맞지 않습니다.');
  await clearRateStmt(c.env, key).run();
  const s = await secrets(c.env);
  return { key: s.encKey, fromEnv: s.fromEnv.encKey };
}
