// 구글 도우미(앱스 스크립트 웹 앱): 메일 보내기, 사진을 구글 드라이브에 올리기.
// 서버와 도우미는 HELPER_SECRET을 나눠 갖고, 요청마다 HMAC 서명과 시각을 붙여 다른 곳에서 도우미를 쓰지 못하게 합니다.
import { b64enc, hmacKey, hmac, utf8, randomBytes } from './crypto.js';
import { takeRate } from './db.js';
import { secrets, setHelper } from './vault.js';

/** 연결돼 있으면 { url, secret }, 아니면 null */
export async function helperConf(env) {
  const s = await secrets(env);
  return s.helperUrl && s.helperSecret ? { url: s.helperUrl, secret: s.helperSecret, fromEnv: s.fromEnv.helper } : null;
}
export async function helperReady(env) { return !!(await helperConf(env)); }

async function signWith(secret, kind, ts, payload) {
  const k = await hmacKey(utf8(String(secret)));
  return b64enc(await hmac(k, utf8('rp-helper|' + kind + '|' + ts + '|' + payload)), true);
}
export async function sign(env, kind, ts, payload) {
  const h = await helperConf(env);
  return signWith(h ? h.secret : '', kind, ts, payload);
}

/** 도우미 부르기 → 도우미가 돌려준 value. 실패하면 오류 */
export async function helperCall(env, kind, data, conf) {
  const h = conf || await helperConf(env);
  if (!h) throw new Error('구글 도우미가 연결되지 않았습니다(설정 → 구글 도우미).');
  const ts = Date.now();
  const payload = JSON.stringify(data);
  const body = JSON.stringify({ kind, ts, data: payload, sig: await signWith(h.secret, kind, ts, payload) });
  // 도우미가 응답하지 않으면 기다리지 않습니다(백업 파일 저장은 오래 걸릴 수 있어 넉넉히)
  let r;
  try {
    r = await fetch(h.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body, redirect: 'follow', signal: AbortSignal.timeout(kind === 'file' ? 180000 : 30000) });
  } catch (e) {
    throw new Error('구글 도우미에 연결하지 못했습니다(응답이 없거나 너무 늦음). 잠시 후 다시 시도하세요.');
  }
  let j = null;
  try { j = await r.json(); } catch (e) { j = null; }
  if (!j) throw new Error('구글 도우미의 응답을 읽지 못했습니다(HTTP ' + r.status + '). 도우미를 웹 앱(모든 사용자)으로 배포했는지 확인하세요.');
  if (!j.ok) throw new Error(j.error || '구글 도우미에서 오류가 발생했습니다.');
  return j.value;
}

/**
 * 브라우저가 사진·백업 파일을 도우미에게 바로 보내도록 서명한 허가증을 줍니다(파일 내용은 이 서버를 거치지 않음).
 * kind: 'image'(opt.kind: avatar·header·logo·background) | 'file'(백업 파일을 드라이브에)
 */
export async function apiHelperTicket(c, token, kind, opt) {
  const me = await c.auth(token);
  const env = c.env;
  const h = await helperConf(env);
  if (!h) {
    throw new Error(kind === 'image' ? '서버에 구글 도우미가 연결되지 않아 이미지를 업로드할 수 없습니다. 이미지 주소를 직접 입력해 주세요.' : '서버에 구글 도우미가 연결되지 않아 드라이브에 저장할 수 없습니다. 내려받기를 이용하세요.');
  }
  const kinds = { avatar: 1, header: 1, logo: 1, background: 1 };
  let data;
  if (kind === 'image') {
    await takeRate(env, 'upload_' + me.id, 30, 3600);
    data = { t: 'ticket', uid: me.id, handle: me.handle, sub: kinds[opt && opt.kind] ? opt.kind : 'avatar' };
  } else if (kind === 'file') {
    await takeRate(env, 'file_' + me.id, 30, 3600);
    data = { t: 'ticket', uid: me.id, handle: me.handle, folder: 'backup' };
  } else {
    throw new Error('지원하지 않는 종류입니다.');
  }
  const ts = Date.now();
  const payload = JSON.stringify(data);
  return { url: h.url, kind, ts, data: payload, sig: await signWith(h.secret, kind, ts, payload) };
}

/**
 * 글에 붙일 사진 허가증 여러 장(한 장에 사진 하나, 한 번만 쓸 수 있음).
 * sub: 'post'(글쓰기) | 'import'(마스토돈 가져오기). 예전 도우미는 모르는 종류를 avatar로 이름 붙여 저장해도 동작은 같습니다
 */
export async function imageTickets(env, me, sub, n) {
  const h = await helperConf(env);
  if (!h) throw new Error('구글 도우미가 연결되지 않아 이미지를 업로드할 수 없습니다. 설정 → 구글 도우미를 먼저 연결하세요.');
  const out = [];
  for (let i = 0; i < n; i++) {
    const ts = Date.now();
    // 같은 순간에 만든 허가증도 서명이 겹치지 않게 순번과 무작위 값을 넣습니다(도우미는 같은 서명을 두 번 받지 않음)
    const payload = JSON.stringify({ t: 'ticket', uid: me.id, handle: me.handle, sub, i, r: b64enc(randomBytes(9), true) });
    out.push({ url: h.url, kind: 'image', ts, data: payload, sig: await signWith(h.secret, 'image', ts, payload) });
  }
  return out;
}

/** 설정 화면: 도우미 연결 상태 */
export async function apiGetHelper(c, token) {
  await c.auth(token);
  const h = await helperConf(c.env);
  return { connected: !!h, url: h ? h.url : '', fixed: !!(h && h.fromEnv) };
}

/** 설정 화면: 도우미 연결(주소·비밀값). 실제로 불러 봐서 맞을 때만 저장. 둘 다 비우면 연결 끊기 */
export async function apiSetHelper(c, token, url, secret) {
  const me = await c.auth(token);
  const env = c.env;
  const cur = await helperConf(env);
  if (cur && cur.fromEnv) throw new Error('도우미는 서버 설정(HELPER_URL·HELPER_SECRET)으로 지정되어 있습니다.');
  url = String(url || '').trim();
  secret = String(secret || '').trim();
  if (!url && !secret) { await setHelper(env, '', ''); return apiGetHelper(c, token); }
  const okUrl = /^https:\/\/script\.google\.com\/(?:a\/[^/]+\/)?macros\/s\/[\w-]{20,}\/exec$/.test(url) || (env.DEV_ALLOW_LOCAL && /^http:\/\/127\.0\.0\.1:\d+\//.test(url));
  if (!okUrl) throw new Error('도우미 주소는 https://script.google.com/macros/s/…/exec 형식이어야 합니다(앱스 스크립트 배포의 ‘웹 앱 URL’).');
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(secret)) throw new Error('도우미 비밀값이 올바르지 않습니다. 도우미의 setup 실행 기록에 나온 값을 그대로 붙여 넣으세요.');
  await takeRate(env, 'helper_' + me.id, 10, 600);
  try {
    await helperCall(env, 'ping', { at: Date.now() }, { url, secret });
  } catch (e) {
    throw new Error('도우미에 연결하지 못했습니다: ' + e.message);
  }
  await setHelper(env, url, secret);
  return apiGetHelper(c, token);
}
