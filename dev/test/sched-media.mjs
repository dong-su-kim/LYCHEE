// 예약 글의 사진(R2): 하루 정리에서 지워지지 않고, 올릴 때 글에 붙고, 취소하면 정리됨
// R2=1 ./reset.sh 로 띄운 뒤: node sched-media.mjs
import { webcrypto as wc } from 'crypto';
import nodeCrypto from 'crypto';
import { execSync } from 'child_process';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); };
const b64 = u => Buffer.from(u).toString('base64');
async function call(fn, ...args) {
  const r = await fetch(BASE + '/api', { method: 'POST', body: JSON.stringify({ fn, args }) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error);
  return j.value;
}
const pbkdf2 = (pw, salt, it) => nodeCrypto.pbkdf2Sync(Buffer.from(pw), Buffer.from(salt, 'base64'), it, 32, 'sha256').toString('base64');
async function signup(handle, pw) {
  const salt = b64(wc.getRandomValues(new Uint8Array(16)));
  return call('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: pbkdf2(pw, salt, 600000) });
}
async function upload(token, bytes) {
  const r = await fetch(BASE + '/media/upload', { method: 'POST', headers: { 'X-Token': token, 'Content-Type': 'image/png' }, body: bytes });
  return (await r.json()).value;
}
const PNG = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), nodeCrypto.randomBytes(200)]);
const status = async u => (await fetch(BASE + '/media/' + u.slice(3))).status;

const t = (await signup('lothar', 'pw-lothar-1')).token;
const img = await upload(t, PNG());
const r = await call('apiSchedulePost', t, Date.now() + 3600e3, '사진 예약', 0, 0, '', [{ u: img.u, w: 3, h: 4, a: '설명' }]);
check('사진 붙은 예약', r.item.media.length === 1 && r.item.media[0].u === img.u, r.item);
// 하루 지난 것처럼 만들고 정리를 돌려도 예약 글의 사진은 남음
execSync('npx wrangler d1 execute DB --local -c .wrangler-r2.toml --command "UPDATE media_files SET created_at = 1000"', { cwd: '/home/claude/rp-cf/worker', stdio: 'ignore' });
await fetch(BASE + '/__scheduled?cron=23+18+*+*+*');
await new Promise(res => setTimeout(res, 1500));
check('하루 정리에서 예약 글의 사진은 남음', (await status(img.u)) === 200);
const pub = await call('apiPublishScheduled', t, r.item.id, false);
check('올리면 사진이 글에 붙음(설명 포함)', pub.post.media && pub.post.media[0].u === img.u && pub.post.media[0].a === '설명', pub.post);
await fetch(BASE + '/__scheduled?cron=23+18+*+*+*');
await new Promise(res => setTimeout(res, 1500));
check('올린 뒤 정리에서도 남음', (await status(img.u)) === 200);
// 취소하면 사진 정리
const img2 = await upload(t, PNG());
const r2 = await call('apiSchedulePost', t, Date.now() + 3600e3, '취소할 사진 예약', 0, 0, '', [{ u: img2.u }]);
await call('apiCancelScheduled', t, r2.item.id);
await new Promise(res => setTimeout(res, 800));
check('취소하면 사진도 지워짐', (await status(img2.u)) === 404);
// 남의 사진은 못 붙임
const t2 = (await signup('elena', 'pw-elena-1')).token;
const img3 = await upload(t2, PNG());
const e = await call('apiSchedulePost', t, Date.now() + 3600e3, '남의 사진', 0, 0, '', [{ u: img3.u }]).then(() => '', x => x.message);
check('남의 사진은 예약 글에 못 붙임', /이미지를 찾지 못/.test(e), e);

const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} passed`);
process.exit(ok === results.length ? 0 : 1);
