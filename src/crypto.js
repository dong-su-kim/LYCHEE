// 암호화: 시트 버전(Code.gs)과 같은 형식이라 기존 암호문을 그대로 옮겨 와 풀 수 있습니다.
// 형식: enc1:Base64( IV 16바이트 | AES-256-CTR 암호문 | HMAC-SHA256 앞 16바이트 )
// HMAC은 'enc1|<자리 이름>|' + IV + 암호문에 겁니다(다른 글·다른 칸으로 옮긴 암호문은 풀리지 않음).
// 키: ENC_KEY(32바이트, Base64)에서 HMAC으로 세 개(rp-enc-v1, rp-mac-v1, rp-idx-v1)를 나눠 씁니다.
import { secrets } from './vault.js';

const te = new TextEncoder();
const td = new TextDecoder();
export const ENC_PREFIX = 'enc1:';
export const LOCKED_TEXT = '(암호화 키가 맞지 않아 읽을 수 없는 내용)';

// Base64: 런타임 내장 atob/btoa로(빠름). url=true면 Base64url(패딩 없음)
export function b64enc(bytes, url) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  const out = btoa(s);
  return url ? out.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : out;
}
export function b64dec(s) {
  s = String(s).replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '');
  if (s.length % 4 === 1) s = s.slice(0, -1); // 잘못 잘린 꼬리는 버림(시트 버전과 같은 동작)
  while (s.length % 4) s += '=';
  let bin;
  try { bin = atob(s); } catch (e) { return new Uint8Array(0); }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export function utf8(s) { return te.encode(String(s)); }
export function concat(...parts) {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
export function randomBytes(n) { return crypto.getRandomValues(new Uint8Array(n)); }
export function hex(bytes) { return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(''); }
export async function sha256(bytes) { return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)); }
export async function sha256Hex(s) { return hex(await sha256(utf8(s))); }
export async function hmacKey(raw) { return crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); }
export async function hmac(key, bytes) { return new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes)); }
/** 길이가 같은지와 내용이 같은지를 시간 차 없이 비교 */
export function sameBytes(a, b) {
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a[i] || 0) ^ (b[i] || 0);
  return d === 0;
}

// 키는 isolate마다 한 번 만들어 둡니다(보관함의 키가 바뀌면 다시)
let KEYS = null;
export async function keys(env) {
  const src = (await secrets(env)).encKey;
  if (KEYS && KEYS.src === src) return KEYS;
  if (!src) throw new Error('서버의 암호화 키를 읽지 못했습니다.');
  KEYS = await deriveKeys(src);
  return KEYS;
}

/** Base64 32바이트 키 → 실제로 쓰는 세 키 */
export async function deriveKeys(src) {
  const master = b64dec(src);
  if (master.length !== 32) throw new Error('암호화 키 형식이 올바르지 않습니다(32바이트 Base64).');
  const mk = await hmacKey(master);
  const sub = label => hmac(mk, utf8(label));
  const [rk, mac, idx, sidx] = await Promise.all([sub('rp-enc-v1'), sub('rp-mac-v1'), sub('rp-idx-v1'), sub('rp-sidx-v1')]);
  return {
    src,
    sidx: sidx.slice(0, 16), // 검색 색인 조각용 SipHash 키(search.js)
    aes: await crypto.subtle.importKey('raw', rk, { name: 'AES-CTR' }, false, ['encrypt', 'decrypt']),
    mac: await hmacKey(mac),
    idx: await hmacKey(idx),
  };
}

export function isEnc(v) { return typeof v === 'string' && v.startsWith(ENC_PREFIX); }

export async function enc(env, text, ad) {
  text = text == null ? '' : String(text);
  if (text === '') return '';
  const K = await keys(env);
  const iv = randomBytes(16);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CTR', counter: iv, length: 128 }, K.aes, utf8(text)));
  const tag = (await hmac(K.mac, concat(utf8('enc1|' + ad + '|'), iv, ct))).subarray(0, 16);
  return ENC_PREFIX + b64enc(concat(iv, ct, tag));
}

/** 암호문이면 풀고, 예전 평문이면 그대로 */
export async function decRaw(env, v, ad) {
  if (v == null || v === '') return { text: '', ok: true };
  v = String(v);
  if (!isEnc(v)) return { text: v, ok: true };
  const raw = b64dec(v.slice(ENC_PREFIX.length));
  if (raw.length < 32) return { text: LOCKED_TEXT, ok: false };
  const K = await keys(env);
  const iv = raw.subarray(0, 16);
  const ct = raw.subarray(16, raw.length - 16);
  const tag = raw.subarray(raw.length - 16);
  const mac = (await hmac(K.mac, concat(utf8('enc1|' + ad + '|'), iv, ct))).subarray(0, 16);
  if (!sameBytes(mac, tag)) return { text: LOCKED_TEXT, ok: false };
  const pt = await crypto.subtle.decrypt({ name: 'AES-CTR', counter: iv, length: 128 }, K.aes, ct);
  return { text: td.decode(pt), ok: true };
}
export async function dec(env, v, ad) { return (await decRaw(env, v, ad)).text; }

/** 같은 값끼리만 맞춰 볼 수 있는 HMAC 색인(마스토돈 주소 연결용). 시트 버전과 같은 값 */
export async function idx(env, s) {
  s = String(s == null ? '' : s);
  if (!s || s.startsWith('h:')) return s;
  const K = await keys(env);
  return 'h:' + b64enc((await hmac(K.idx, utf8(s))).subarray(0, 18), true);
}

/** 공개 링크 열쇠(시트 버전과 같은 값이라 옮겨도 예전 공개 링크가 그대로 열림) */
export async function pubKey(env, id, v) {
  const K = await keys(env);
  return b64enc((await hmac(K.idx, utf8('pub|' + id + '|' + v))).subarray(0, 16), true);
}

/** 없는 아이디로 로그인을 시도해도 '없는 아이디'인지 알 수 없도록, 아이디마다 늘 같은 가짜 솔트 */
export async function fakeSalt(env, handleLc) {
  const K = await keys(env);
  return b64enc((await hmac(K.idx, utf8('salt|' + handleLc))).subarray(0, 16));
}
