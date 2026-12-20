// 웹 푸시(이 기기로 바로 알림): 표준(RFC 8291 aes128gcm 암호화 + RFC 8292 VAPID 서명)을 WebCrypto로.
// 서명 키(VAPID)는 시트 버전과 같은 형식으로 meta에 둡니다(공개키 Base64url, 개인키는 암호문). 옮겨 와도 기존 기기 구독이 그대로 됩니다.
import { b64enc, b64dec, utf8, concat, hmacKey, hmac, randomBytes, sha256, enc, decRaw } from './crypto.js';
import { all, batch, q } from './db.js';

export const PUSH_HOSTS = /^https:\/\/(?:fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|(?:[a-z0-9-]+\.)*notify\.windows\.com)\/[!-~]+$/;
export const PUSH_MAX = 8;
// 리치 안드로이드 앱의 알림 중계 서버(Cloudflare Worker). 주소 모양: https://이름.계정.workers.dev/push/v1/…
// 내 도메인에 둔 중계 서버는 환경 변수 PUSH_RELAY_HOSTS(쉼표로 구분한 호스트 이름)에 넣습니다
export const RELAY_PUSH = /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev\/push\/v1\/[!-~]+$/;
export function relayOk(env, url) {
  if (RELAY_PUSH.test(url)) return true;
  const m = String(url).match(/^https:\/\/([a-z0-9.-]+)\/push\/v1\/[!-~]+$/);
  if (!m) return false;
  const hosts = String((env && env.PUSH_RELAY_HOSTS) || '').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);
  return hosts.indexOf(m[1]) >= 0;
}

let VAPID = null;
const JWT_CACHE = new Map();

/** 서명 키(없으면 만듦). { pub(Base64url 65바이트), key(서명용 CryptoKey) } */
export async function vapid(env) {
  if (VAPID && VAPID.src === env.ENC_KEY) return VAPID;
  const read = async () => {
    const m = {};
    (await all(env, "SELECT k, v FROM meta WHERE k IN ('vapid_pub', 'vapid_priv')")).forEach(r => { m[r.k] = r.v; });
    if (!m.vapid_pub || !m.vapid_priv) return null;
    const r = await decRaw(env, m.vapid_priv, 'vapid');
    return r.ok ? { pub: m.vapid_pub, d: r.text } : null;
  };
  let got = await read();
  if (!got) {
    // 처음이거나(또는 암호화 키가 바뀌어 풀 수 없으면) 새로 만듭니다. 동시에 두 곳에서 만들면 먼저 저장된 것을 씁니다
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
    const pub = b64enc(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)), true);
    const priv = await enc(env, jwk.d, 'vapid');
    const old = await all(env, "SELECT v FROM meta WHERE k = 'vapid_pub'");
    const stmts = old.length
      ? [q(env, "UPDATE meta SET v = ? WHERE k = 'vapid_pub'", pub), q(env, "UPDATE meta SET v = ? WHERE k = 'vapid_priv'", priv)] // 풀 수 없는 옛 키를 바꿈
      : [q(env, "INSERT INTO meta (k, v) VALUES ('vapid_pub', ?) ON CONFLICT(k) DO NOTHING", pub), q(env, "INSERT INTO meta (k, v) VALUES ('vapid_priv', ?) ON CONFLICT(k) DO NOTHING", priv)];
    await batch(env, stmts);
    got = await read();
    if (!got) throw new Error('알림 서명 키를 만들지 못했습니다.');
  }
  const raw = b64dec(got.pub);
  if (raw.length !== 65 || raw[0] !== 4) throw new Error('알림 서명 키 형식이 올바르지 않습니다.');
  const key = await crypto.subtle.importKey('jwk', {
    kty: 'EC', crv: 'P-256', d: got.d, x: b64enc(raw.subarray(1, 33), true), y: b64enc(raw.subarray(33, 65), true), ext: true,
  }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  VAPID = { src: env.ENC_KEY, pub: got.pub, key };
  return VAPID;
}

/** 'vapid t=JWT, k=공개키' (푸시 서비스 주소마다 12시간짜리, 6시간 동안 다시 씀) */
async function vapidAuth(env, aud, sub) {
  const v = await vapid(env);
  const ck = v.pub.slice(0, 10) + '|' + aud;
  const hit = JWT_CACHE.get(ck);
  if (hit && hit.until > Date.now()) return hit.val;
  const head = b64enc(utf8(JSON.stringify({ typ: 'JWT', alg: 'ES256' })), true);
  const body = b64enc(utf8(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub })), true);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, v.key, utf8(head + '.' + body)));
  const val = 'vapid t=' + head + '.' + body + '.' + b64enc(sig, true) + ', k=' + v.pub;
  JWT_CACHE.set(ck, { val, until: Date.now() + 6 * 3600e3 });
  return val;
}

/** RFC 8291: 받는 기기만 풀 수 있게 암호화 */
export async function encryptPayload(p256dhB64, authB64, plaintext) {
  const uaPub = b64dec(p256dhB64);
  const secret = b64dec(authB64);
  if (uaPub.length !== 65 || secret.length !== 16) throw new Error('알림 구독 정보가 올바르지 않습니다.');
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));
  const prkKey = await hmac(await hmacKey(secret), shared);
  const ikm = await hmac(await hmacKey(prkKey), concat(utf8('WebPush: info\0'), uaPub, asPub, new Uint8Array([1])));
  const salt = randomBytes(16);
  const prk = await hmacKey(await hmac(await hmacKey(salt), ikm));
  const cek = (await hmac(prk, concat(utf8('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).subarray(0, 16);
  const nonce = (await hmac(prk, concat(utf8('Content-Encoding: nonce\0'), new Uint8Array([1])))).subarray(0, 12);
  const key = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(plaintext, new Uint8Array([2]))));
  const head = new Uint8Array(21);
  head.set(salt, 0);
  new DataView(head.buffer).setUint32(16, 4096);
  head[20] = 65;
  return concat(head, asPub, ct);
}

/** 구독 정보 검사: p256dh가 진짜 P-256 공개키인지 */
export async function validSub(p256dh, authKey) {
  try {
    await crypto.subtle.importKey('raw', b64dec(p256dh), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  } catch (e) { return false; }
  return b64dec(authKey).length === 16;
}

export async function pushId(endpoint) { return b64enc((await sha256(utf8(endpoint))).subarray(0, 9), true); }

/** 기기 한 대로 보내기 → { ok, status, gone } */
export async function sendPush(env, sub, data, subject) {
  const body = await encryptPayload(sub.p256dh, sub.auth, utf8(JSON.stringify(data)));
  const aud = sub.endpoint.match(/^https?:\/\/[^/]+/)[0];
  const r = await fetch(sub.endpoint, {
    method: 'POST',
    headers: { TTL: '86400', Urgency: 'high', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', Authorization: await vapidAuth(env, aud, subject) },
    body,
  });
  return { ok: r.status >= 200 && r.status < 300, status: r.status, gone: r.status === 404 || r.status === 410 };
}
