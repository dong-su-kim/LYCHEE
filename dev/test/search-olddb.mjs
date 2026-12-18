// 검색 표가 없던 예전 사이트(업데이트 받은 사이트 흉내): 글 고치기·검색이 그 자리에서 표를 만들고 동작
// OLDDB=1 ./reset.sh && node search-olddb.mjs
import { webcrypto as wc } from 'crypto';
import { execSync } from 'child_process';
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const b64 = u => Buffer.from(u).toString('base64');
async function call(fn, ...args) { const r = await fetch(BASE + '/api', { method: 'POST', body: JSON.stringify({ fn, args }) }); const j = await r.json(); if (!j.ok) throw new Error(j.error); return j.value; }
async function pbkdf2(pw, s, it) { const k = await wc.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']); return b64(new Uint8Array(await wc.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(s, 'base64'), iterations: it }, k, 256))); }
async function signup(h, pw) { const salt = b64(wc.getRandomValues(new Uint8Array(16))); return call('apiSignup', { handle: h, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: await pbkdf2(pw, salt, 600000) }); }
const tables = () => JSON.parse(execSync(`cd /home/claude/rp-cf/worker && npx wrangler d1 execute DB --local -c .wrangler-test.toml --json --command "SELECT name FROM sqlite_master WHERE name = 'post_search'"`, { encoding: 'utf8' }))[0].results.length;
check('처음에는 검색 표가 없음', tables() === 0);
const t = (await signup('lothar', 'pw-lothar-1')).token;
const p = await call('apiCreatePost', t, '예전 사이트의 첫 글', 0, 0, '');
await call('apiEditPost', t, p.id, '예전 사이트의 고친 글', '');
check('글을 고치면(색인에서 빼기) 표를 만들고 고치기는 그대로', tables() === 1 && (await call('apiThread', t, p.id)).posts[0].content === '예전 사이트의 고친 글');
const r = await call('apiSearch', t, '고친', {}, 0);
check('검색: 예전 글을 바로 찾음', r.posts.length === 1 && r.posts[0].id === p.id, r);
const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
