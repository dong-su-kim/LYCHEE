// 웹 푸시 암호(P-256 ECDH·ECDSA, HKDF, AES-128-GCM, RFC 8291)를 Node.js crypto와 대조합니다
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const nodeCrypto = require('crypto');
const SRC = path.join(__dirname, '..', 'src');

const results = [];
const check = (name, cond, extra) => {
  results.push(!!cond);
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
};

const ctx = vm.createContext({ console, TextEncoder, crypto: globalThis.crypto, Buffer, setTimeout, BigInt });
vm.runInContext(fs.readFileSync(path.join(__dirname, 'mock-gas.js'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(SRC, 'Code.gs'), 'utf8').replace("INVITE_CODE: 'change-me'", "INVITE_CODE: 'lychee-test-invite-2026'"), ctx);
require('./exec-reset')(ctx);
const CU8 = vm.runInContext('Uint8Array', ctx);
const U8 = b => new CU8(b);
const hex = b => Buffer.from(b).toString('hex');
const big = h => vm.runInContext(`BigInt('0x${h}')`, ctx);

// 1. AES-256 블록 함수가 그대로인지 (기존 저장 암호화 호환)
{
  const key = nodeCrypto.randomBytes(32), iv = nodeCrypto.randomBytes(16), data = nodeCrypto.randomBytes(100);
  const mine = ctx.aesCtr_(ctx.aesExpandKey256_(U8(key)), U8(iv), U8(data));
  const c = nodeCrypto.createCipheriv('aes-256-ctr', key, iv);
  check('AES-256-CTR still matches Node', hex(mine) === hex(Buffer.concat([c.update(data), c.final()])));
}

// 2. AES-128-GCM
for (const len of [0, 1, 15, 16, 17, 100, 777]) {
  const key = nodeCrypto.randomBytes(16), iv = nodeCrypto.randomBytes(12), data = nodeCrypto.randomBytes(len);
  const mine = ctx.aesGcmEncrypt_(U8(key), U8(iv), U8(data));
  const c = nodeCrypto.createCipheriv('aes-128-gcm', key, iv);
  const ref = Buffer.concat([c.update(data), c.final(), c.getAuthTag()]);
  check('AES-128-GCM matches Node, ' + len + ' bytes', hex(mine) === hex(ref));
}

// 3. HKDF
{
  const salt = nodeCrypto.randomBytes(16), ikm = nodeCrypto.randomBytes(32), info = Buffer.from('Content-Encoding: aes128gcm\0');
  for (const L of [12, 16, 32, 45]) {
    const mine = ctx.hkdf_(U8(salt), U8(ikm), U8(info), L);
    const ref = Buffer.from(nodeCrypto.hkdfSync('sha256', ikm, salt, info, L));
    check('HKDF-SHA256 matches Node, L=' + L, hex(mine) === hex(ref));
  }
}

// 4. P-256 공개키·ECDH
for (let i = 0; i < 3; i++) {
  const a = nodeCrypto.createECDH('prime256v1'); a.generateKeys();
  const b = nodeCrypto.createECDH('prime256v1'); b.generateKeys();
  const dA = big(a.getPrivateKey('hex'));
  const pubMine = ctx.ecEncode_(ctx.ecMul_(dA, vm.runInContext('EC_.G', ctx)));
  check('P-256 public key matches Node #' + i, hex(pubMine) === a.getPublicKey('hex'));
  const shared = ctx.bigToBytes_(ctx.ecMul_(dA, ctx.ecDecode_(U8(b.getPublicKey())))[0], 32);
  check('ECDH shared secret matches Node #' + i, hex(shared) === a.computeSecret(b.getPublicKey('hex'), 'hex', 'hex'));
}
{
  let threw = false;
  const bad = Buffer.from(nodeCrypto.createECDH('prime256v1').generateKeys()); bad[40] ^= 1;
  try { ctx.ecDecode_(U8(bad)); } catch (e) { threw = true; }
  check('point not on curve is rejected', threw);
}

// 5. ECDSA: RFC 6979 A.2.5 시험값(P-256, SHA-256, "sample")
{
  const d = big('C9AFA9D845BA75166B5C215767B1D6934E50C3DB36E89B127B8A622B120F6721');
  const h = nodeCrypto.createHash('sha256').update('sample').digest();
  const sig = hex(ctx.ecdsaSign_(U8(h), d)).toUpperCase();
  check('ECDSA deterministic k = RFC 6979 test vector',
    sig === 'EFD48B2AACB6A8FD1140DD9CD45E81D69D2C877B56AAF991C34D0EA84EAF3716' +
            'F7CB1C942D657C41D436C7A1B6E29F65F3E900DBB9AFF4064DC4AB2F843ACDA8', sig);
}
for (let i = 0; i < 4; i++) {
  const { privateKey, publicKey } = nodeCrypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = privateKey.export({ format: 'jwk' });
  const d = big(Buffer.from(jwk.d, 'base64url').toString('hex'));
  const msg = Buffer.from('eyJ0eXAiOiJKV1QiLCJhbGciOiJFUzI1NiJ9.' + nodeCrypto.randomBytes(40).toString('base64url'));
  const sig = Buffer.from(ctx.ecdsaSign_(U8(nodeCrypto.createHash('sha256').update(msg).digest()), d));
  check('ECDSA signature verifies in Node #' + i, nodeCrypto.verify('sha256', msg, { key: publicKey, dsaEncoding: 'ieee-p1363' }, sig));
}

// 6. RFC 8291 웹 푸시 암호화 → Node로 독립 복호화
function nodeDecrypt(body, ua, auth) {
  const salt = body.subarray(0, 16);
  const rs = body.readUInt32BE(16);
  const idlen = body[20];
  const asPub = body.subarray(21, 21 + idlen);
  const ct = body.subarray(21 + idlen);
  const secret = ua.computeSecret(asPub);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPub]);
  const ikm = Buffer.from(nodeCrypto.hkdfSync('sha256', secret, auth, keyInfo, 32));
  const cek = Buffer.from(nodeCrypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(nodeCrypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = nodeCrypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  let end = plain.length - 1;
  while (end >= 0 && plain[end] === 0) end--;
  return { rs, idlen, delim: plain[end], text: plain.subarray(0, end).toString('utf8') };
}
for (const text of ['{"title":"두 사람의 타래","body":"로타르 님이 답글을 달았어요."}', 'x', '가'.repeat(900)]) {
  const ua = nodeCrypto.createECDH('prime256v1'); ua.generateKeys();
  const auth = nodeCrypto.randomBytes(16);
  const body = Buffer.from(ctx.webPushEncrypt_(U8(ua.getPublicKey()), U8(auth), ctx.utf8Encode_(text)));
  let out;
  try { out = nodeDecrypt(body, ua, auth); } catch (e) { out = { err: e.message }; }
  check('RFC 8291 payload decrypts in Node (' + text.length + ' chars)', out.text === text && out.delim === 2 && out.rs === 4096 && out.idlen === 65, out.err || { rs: out.rs, delim: out.delim });
}

// 7. 속도 (Apps Script는 Node보다 느리지만 감을 잡기 위해)
{
  const ua = nodeCrypto.createECDH('prime256v1'); ua.generateKeys();
  const t0 = Date.now();
  for (let i = 0; i < 5; i++) ctx.webPushEncrypt_(U8(ua.getPublicKey()), U8(nodeCrypto.randomBytes(16)), ctx.utf8Encode_('hi'));
  const ms = (Date.now() - t0) / 5;
  check('one push encryption is fast enough (' + ms.toFixed(1) + ' ms in Node)', ms < 500);
}

const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} passed`);
process.exit(ok === results.length ? 0 : 1);
