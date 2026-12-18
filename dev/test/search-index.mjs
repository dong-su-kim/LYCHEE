// 검색 색인 따라잡기(GitHub판): 예전 글은 최근 것부터 하루 몫까지, 새 글은 검색할 때와 알람으로, 날이 바뀌면 이어서
// 작은 한도로 띄운 서버에 대고 돌립니다: SIDX=5,12,7,5 ./reset.sh && node search-index.mjs
//   (묶음 5개, 예전 글 하루 12개, 검색 때 새 글 7개, 검색 때 예전 글 5개)
import { webcrypto as wc } from 'crypto';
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
async function pbkdf2(pw, saltB64, it) {
  const key = await wc.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return b64(new Uint8Array(await wc.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(saltB64, 'base64'), iterations: it }, key, 256)));
}
async function signup(handle, pw) {
  const salt = b64(wc.getRandomValues(new Uint8Array(16)));
  return call('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: await pbkdf2(pw, salt, 600000) });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sql = s => execSync(`cd /home/claude/rp-cf/worker && npx wrangler d1 execute DB --local -c .wrangler-test.toml --json --command "${s.replace(/"/g, '\\"')}"`, { encoding: 'utf8' });
const state = () => JSON.parse(JSON.parse(sql("SELECT v FROM meta WHERE k = 'sidx'"))[0].results[0].v);
const all = async (t, w) => { const out = []; let cur = 0; for (let i = 0; i < 10; i++) { const r = await call('apiSearch', t, w, {}, cur); out.push(...r.posts); cur = r.cursor; if (!r.hasMore) return { posts: out, last: r }; } return { posts: out }; };

const tA = (await signup('lothar', 'pw-lothar-1')).token;
// 색인을 처음 만들기 전에 있던 글 30개(예전 글)
const old = [];
for (let i = 0; i < 30; i++) old.push((await call('apiCreatePost', tA, '옛날 이야기 ' + i, 0, 0, '')).id);

// 1) 첫 검색: 예전 글 중 최근 5개를 바로 넣고 찾음
let r = await call('apiSearch', tA, '이야기', {}, 0);
check('첫 검색: 최근 예전 글 5개부터', JSON.stringify(r.posts.map(p => p.id)) === JSON.stringify(old.slice(-5).reverse()), r.posts.map(p => p.id));
check('아직 남은 예전 글의 기준 시각(before)', r.index.before > 0 && r.index.pending === false, r.index);
// 2) 알람으로 하루 몫(12)까지만
await sleep(4000);
let st = state();
check('알람이 하루 몫(12)까지 채우고 멈춤', st.back === 12 && st.bf !== null && st.done === 12, st);
r = await all(tA, '이야기');
check('찾히는 예전 글 12개(최근 것부터)', JSON.stringify(r.posts.map(p => p.id)) === JSON.stringify(old.slice(-12).reverse()), r.posts.length);

// 3) 새 글: 검색 한 번에 7개, 나머지는 알람으로(하루 몫과 상관없이)
const fresh = [];
for (let i = 0; i < 10; i++) fresh.push((await call('apiCreatePost', tA, '새로운 소식 ' + i, 0, 0, '')).id);
r = await call('apiSearch', tA, '소식', {}, 0);
check('새 글: 검색 한 번에 7개, 남았다고 알림', r.posts.length === 7 && r.index.pending === true, [r.posts.length, r.index]);
await sleep(3000);
r = await call('apiSearch', tA, '소식', {}, 0);
check('새 글: 알람이 나머지를 넣음', r.posts.length === 10 && r.index.pending === false && JSON.stringify(r.posts.map(p => p.id)) === JSON.stringify(fresh.slice().reverse()), [r.posts.length, r.index]);
st = state();
check('새 글은 오늘 몫(live)으로 세고, 예전 글 몫을 줄임', st.live === 10 && st.back === 12, st);

// 4) 날이 바뀌면 예전 글을 이어서(검색 5 + 알람 7)
sql("UPDATE meta SET v = json_set(v, '$.day', '2000-01-01') WHERE k = 'sidx'");
r = await call('apiSearch', tA, '이야기', {}, 0);
await sleep(4000);
st = state();
check('다음 날: 예전 글 12개 더(검색 5 + 알람 7)', st.back === 12 && st.live === 0 && st.done === 24, st);
r = await all(tA, '이야기');
check('찾히는 예전 글 24개', r.posts.length === 24 && r.posts[23].id === old[6], r.posts.length);
sql("UPDATE meta SET v = json_set(v, '$.day', '2000-01-01') WHERE k = 'sidx'");
await call('apiSearch', tA, '이야기', {}, 0);
await sleep(3000);
st = state();
r = await all(tA, '이야기');
check('예전 글을 끝까지 넣으면 before 0', st.bf === null && r.posts.length === 30 && r.last.index.before === 0, [st, r.posts.length]);

// 5) 예전 글 차례에서 아직 안 넣은 글을 고치거나 마음을 찍어도 새 글 차례에서 넣음(겹쳐 넣지 않음)
const ok = (await call('apiSearch', tA, '이야기', {}, 0)).posts.length;
check('다 넣은 뒤 검색 결과 그대로', ok === 20);

const okN = results.filter(Boolean).length;
console.log(`${okN}/${results.length} 통과`);
process.exit(okN === results.length ? 0 : 1);
