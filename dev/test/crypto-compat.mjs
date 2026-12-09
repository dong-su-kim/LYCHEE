// 시트 버전(Code.gs)과 새 서버(crypto.js)의 암호문·색인·공개 링크 열쇠·비밀번호가 서로 맞는지 확인
import fs from 'fs';
import vm from 'vm';
import path from 'path';
import { webcrypto } from 'crypto';
import * as W from '../worker/src/crypto.js';

const H = '/home/claude/rp-sns/harness';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 200) : '')); };

const ctx = vm.createContext({ console, TextEncoder, crypto: webcrypto, Buffer, setTimeout });
vm.runInContext(fs.readFileSync(path.join(H, 'mock-gas.js'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync('/home/claude/rp-sns/src/Code.gs', 'utf8'), ctx);
ctx.keys_(true);
const env = { ENC_KEY: ctx.PropertiesService.getScriptProperties().getProperty('ENC_KEY') };

const samples = ['성문 앞에 섰다.', '이모지 🌙✨ 그리고 줄바꿈\n두 번째 줄', 'a', 'x'.repeat(5000), '한'.repeat(4999) + '끝'];
for (const [i, s] of samples.entries()) {
  const ad = 'post:' + (i + 1);
  const g = ctx.enc_(s, ad);
  check('시트 암호문 → 새 서버에서 풀림 #' + i, (await W.dec(env, g, ad)) === s);
  const w = await W.enc(env, s, ad);
  check('새 서버 암호문 → 시트에서 풀림 #' + i, ctx.dec_(w, ad) === s);
  check('다른 자리 이름으로는 안 풀림 #' + i, (await W.decRaw(env, g, 'post:999')).ok === false);
}
check('빈 문자열', (await W.enc(env, '', 'x')) === '' && (await W.dec(env, '', 'x')) === '');
check('예전 평문은 그대로', (await W.dec(env, '평문', 'x')) === '평문');
for (const s of ['https://rp.social/users/lothar/statuses/1', 'https://a.b/c?d=1']) {
  check('HMAC 색인 같음: ' + s, (await W.idx(env, s)) === ctx.idx_(s));
}
for (const [id, v] of [[1, 1], [42, 3], [1000005, 2]]) {
  check('공개 링크 열쇠 같음 ' + id + '/' + v, (await W.pubKey(env, id, v)) === ctx.pubKey_(id, v));
}

// 비밀번호: 시트 형식 pbkdf2-sha256$반복$솔트$결과 = 브라우저가 WebCrypto로 계산한 증명값
const it = 600000;
const stored = ctx.hashPwV2_('비밀번호123');
const [, sit, ssalt, shash] = stored.split('$');
const key = await webcrypto.subtle.importKey('raw', new TextEncoder().encode('비밀번호123'), 'PBKDF2', false, ['deriveBits']);
const bits = new Uint8Array(await webcrypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: W.b64dec(ssalt), iterations: Number(sit) }, key, 256));
check('시트 비밀번호 = 브라우저 PBKDF2 증명값', W.b64enc(bits) === shash && Number(sit) === it);

// 예전(v1) 방식: sha256(솔트|비번) 후 sha256(h|솔트) 200번
const v1 = ctx.hashPwV1_('pw', 'salty');
let h = Buffer.from(await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode('salty|pw'))).toString('hex');
for (let i = 0; i < 200; i++) h = Buffer.from(await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(h + '|salty'))).toString('hex');
check('예전 v1 비밀번호도 브라우저에서 같게 계산', h === v1);

const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
