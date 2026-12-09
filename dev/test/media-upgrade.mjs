// 업데이트 받은 사이트 흉내: 사진 칸(media)과 media_files 표가 없는 옛 DB에서 시작해도 저절로 칸을 더하고 동작하는지
// 사용: R2=1 OLDDB=1 ./reset.sh && node media-upgrade.mjs
import nodeCrypto, { webcrypto as wc } from 'crypto';
import { execSync } from 'child_process';
const BASE = 'http://127.0.0.1:8787';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 300) : '')); };
const b64 = u => Buffer.from(u).toString('base64');
async function call(fn, ...args) {
  const j = await (await fetch(BASE + '/api', { method: 'POST', body: JSON.stringify({ fn, args }) })).json();
  if (!j.ok) throw new Error(j.error);
  return j.value;
}
const pbkdf2 = (pw, salt, it) => nodeCrypto.pbkdf2Sync(Buffer.from(pw), Buffer.from(salt, 'base64'), it, 32, 'sha256').toString('base64');
const cols = () => execSync('npx wrangler d1 execute DB --local -c .wrangler-r2.toml --json --command "SELECT name FROM pragma_table_info(\'posts\') UNION ALL SELECT name FROM sqlite_master WHERE type=\'table\' AND name=\'media_files\'"', { cwd: '/home/claude/rp-cf/worker' }).toString();
(async () => {
  check('시작: 옛 표(사진 칸·표 없음)', !/"media"/.test(cols()) && !/media_files/.test(cols()));
  const salt = b64(wc.getRandomValues(new Uint8Array(16)));
  const A = await call('apiSignup', { handle: 'lothar', invite: 'lychee-test-invite-2026', salt, it: 600000, proof: pbkdf2('pw-lothar-1', salt, 600000) });
  const before = await call('apiCreatePost', A.token, '업데이트 전에 쓰던 대로', 0, 0, '');
  check('옛 DB에서도 글쓰기(칸을 그 자리에서 더하고 다시 시도)', before && before.id > 0 && before.content === '업데이트 전에 쓰던 대로', before);
  check('posts에 media 칸, media_files 표가 생김', /"media"/.test(cols()) && /media_files/.test(cols()));
  const up = await (await fetch(BASE + '/media/upload', { method: 'POST', headers: { 'X-Token': A.token }, body: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), nodeCrypto.randomBytes(64)]) })).json();
  const p = await call('apiCreatePost', A.token, '사진 글', 0, 0, '', [{ u: up.value.u }]);
  check('그 뒤 사진 글도', up.ok && p.media && p.media.length === 1, [up, p]);
  const tl = await call('apiTimeline', A.token, 0);
  check('타임라인: 옛 글은 사진 없음, 새 글은 사진', !tl.posts.find(x => x.id === before.id).media && tl.posts.find(x => x.id === p.id).media.length === 1);
  const fail = results.filter(x => !x).length;
  console.log(`\n${results.length - fail}/${results.length} 통과`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
