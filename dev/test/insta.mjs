// 인스타그램 형식 플러그인(리치)과 구분 보기 방식(플러그인 스킨)
// - 구분의 view: 'skin:<플러그인>.<스킨>' 저장·검사, 예전 chat 그대로, bootstrap·poll에 view
// - 좋아요: 누르기·떼기(같은 사람은 한 번), 지운 글 거절, 글에 ext.insta로 붙음, 상대 poll에 바로
// - 좋아요 수: 글쓴이만, 형식 검사, 비우면 실제 수, 하트와 따로 남음
// 예제 플러그인을 plugins/에 넣어 묶고 빈 DB로 띄운 뒤 돌리고, 끝나면 다시 비웁니다: node insta.mjs
import fs from 'fs';
import path from 'path';
import { webcrypto as wc } from 'crypto';
import { execSync, spawnSync } from 'child_process';

const BASE = 'http://127.0.0.1:8787';
const WORKER = '/home/claude/rp-cf/worker';
const PDIR = path.join(WORKER, 'plugins');
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const b64 = u => Buffer.from(u).toString('base64');
async function call(fn, ...args) {
  const r = await fetch(BASE + '/api', { method: 'POST', body: JSON.stringify({ fn, args }) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error);
  return j.value;
}
async function fails(fn, ...args) { try { await call(fn, ...args); return ''; } catch (e) { return e.message; } }
const pcall = (tok, fn, ...args) => call('apiPluginCall', tok, 'insta', fn, args);
const pfail = (tok, fn, ...args) => fails('apiPluginCall', tok, 'insta', fn, args);
async function signup(handle, pw) {
  const salt = b64(wc.getRandomValues(new Uint8Array(16)));
  const key = await wc.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const proof = b64(new Uint8Array(await wc.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(salt, 'base64'), iterations: 600000 }, key, 256)));
  return (await call('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof })).token;
}
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };
const extOf = (posts, id) => { const p = (posts || []).find(x => x.id === id); return p && p.ext ? p.ext.insta : undefined; };

try {
  cleanPlugins();
  fs.cpSync('/home/claude/lychee-plugins/plugins/insta', path.join(PDIR, 'insta'), { recursive: true });
  const bld = spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  if (bld.status !== 0) { console.log(bld.stderr); process.exit(1); }
  execSync('./reset.sh', { cwd: '/home/claude/rp-cf/test', stdio: 'ignore' });

  const tA = await signup('lothar', 'pw-lothar-1');
  const tB = await signup('elena', 'pw-elena-1');

  // ── 1. 구분 보기 방식 ──
  const r1 = await call('apiSaveAu', tA, { name: '인스타 AU', view: 'skin:insta.feed' });
  const AU = r1.id;
  const a1 = r1.aus.find(a => a.id === AU);
  check('플러그인 형식으로 구분 만들기(view, chat은 false)', a1 && a1.view === 'skin:insta.feed' && a1.chat === false, a1);
  check('형식이 아닌 보기 방식은 거절', /보기 방식이 올바르지 않습니다/.test(await fails('apiSaveAu', tA, { name: '나쁜', view: 'skin:../x' })) &&
    /보기 방식이 올바르지 않습니다/.test(await fails('apiSaveAu', tA, { id: AU, name: '인스타 AU', view: 'html' })));
  const r2 = await call('apiSaveAu', tA, { id: AU, name: '인스타 AU 2' });
  check('이름만 바꾸면 보기 방식은 그대로', r2.aus.find(a => a.id === AU).view === 'skin:insta.feed');
  const r3 = await call('apiSaveAu', tA, { id: AU, name: '인스타 AU', chat: true });
  check('예전 방식(chat: true)도 그대로', r3.aus.find(a => a.id === AU).view === 'chat' && r3.aus.find(a => a.id === AU).chat === true);
  const r4 = await call('apiSaveAu', tA, { id: AU, name: '인스타 AU', view: '' });
  check('기본 형식으로', r4.aus.find(a => a.id === AU).view === '' && !r4.aus.find(a => a.id === AU).chat);
  await call('apiSaveAu', tA, { id: AU, name: '인스타 AU', view: 'skin:insta.feed' });
  const boot = await call('apiBootstrap', tB, {});
  check('상대 bootstrap에도 보기 방식', boot.aus.find(a => a.id === AU).view === 'skin:insta.feed');

  // ── 2. 좋아요 ──
  const p1 = (await call('apiCreatePost', tA, '바다 보러 왔다', 0, AU, '', [])).id;
  const c1 = (await call('apiCreatePost', tB, '예쁘다', p1, AU, '', [])).id;
  const bootB = await call('apiBootstrap', tB, {});
  const l1 = await pcall(tB, 'like', p1, true);
  check('하트 누르기', l1.id === p1 && JSON.stringify(l1.ext.insta) === JSON.stringify({ by: [2], n: '' }), l1);
  const l2 = await pcall(tB, 'like', p1, true);
  check('같은 사람은 한 번만', l2.ext.insta.by.length === 1);
  await pcall(tA, 'like', p1, true);
  const th = await call('apiThread', tA, p1);
  check('타래 글에 좋아요가 붙음(ext.insta)', JSON.stringify(extOf(th.posts, p1)) === JSON.stringify({ by: [1, 2], n: '' }) && extOf(th.posts, c1) === undefined, th.posts.map(p => p.ext));
  const tl = await call('apiTimeline', tB, 0);
  check('타임라인 글에도', JSON.stringify(extOf(tl.posts, p1)) === JSON.stringify({ by: [1, 2], n: '' }));
  const pl = await call('apiPoll', tB, bootB.lastId, bootB.rev, false, bootB.themeV, true);
  check('상대 poll에 바뀐 글로 바로', JSON.stringify(extOf((pl.updated || []).concat(pl.posts || []), p1)) === JSON.stringify({ by: [1, 2], n: '' }), pl.updated && pl.updated.map(p => p.id));
  const l3 = await pcall(tB, 'like', p1, false);
  check('하트 떼기', JSON.stringify(l3.ext.insta.by) === '[1]');
  await pcall(tA, 'like', p1, false);
  check('아무도 안 누르면 저장한 값을 지움(글에 붙지 않음)', extOf((await call('apiThread', tA, p1)).posts, p1) === undefined);
  check('댓글에도 하트', JSON.stringify((await pcall(tA, 'like', c1, true)).ext.insta.by) === '[1]');
  check('없는 글은 거절', /게시물을 찾을 수 없습니다/.test(await pfail(tA, 'like', 9999, true)));
  const gone = (await call('apiCreatePost', tA, '지울 글', 0, AU, '', [])).id;
  await call('apiDeletePost', tA, gone);
  check('지운 글은 거절', /게시물을 찾을 수 없습니다/.test(await pfail(tB, 'like', gone, true)));

  // ── 3. 좋아요 수 ──
  check('글쓴이가 아니면 못 정함', /글쓴이만/.test(await pfail(tB, 'setCount', p1, '100')));
  for (const bad of ['abc', '1만2', '-3', '12345678901234567', '1.2만개'])
    if (!/숫자로 적어 주세요/.test(await pfail(tA, 'setCount', p1, bad))) check('형식 검사: ' + bad, false);
  check('형식이 아닌 숫자는 거절', true);
  const s1 = await pcall(tA, 'setCount', p1, ' 1.2 만 ');
  check('좋아요 수 정하기(빈칸은 지움)', s1.ext.insta.n === '1.2만' && s1.ext.insta.by.length === 0, s1);
  check('여러 형식', (await pcall(tA, 'setCount', p1, '3.4K')).ext.insta.n === '3.4K' && (await pcall(tA, 'setCount', p1, '1,234')).ext.insta.n === '1,234');
  await pcall(tB, 'like', p1, true);
  const s2 = (await call('apiThread', tB, p1)).posts.find(p => p.id === p1).ext.insta;
  check('하트와 숫자가 함께 남음', s2.n === '1,234' && JSON.stringify(s2.by) === '[2]', s2);
  const s3 = await pcall(tA, 'setCount', p1, '');
  check('비우면 실제 수로(하트는 그대로)', s3.ext.insta.n === '' && JSON.stringify(s3.ext.insta.by) === '[2]');
  await pcall(tB, 'like', p1, false);
  check('숫자도 하트도 없으면 값이 지워짐', extOf((await call('apiThread', tB, p1)).posts, p1) === undefined);
  await pcall(tA, 'setCount', p1, '99');
  await pcall(tB, 'like', p1, false);
  check('하트가 없어도 정한 숫자는 남음', JSON.stringify(extOf((await call('apiThread', tB, p1)).posts, p1)) === JSON.stringify({ by: [], n: '99' }));

  // ── 3-1. 노래 ──
  check('노래: 글쓴이만', /글쓴이만/.test(await pfail(tB, 'setMusic', p1, { url: 'https://youtu.be/dQw4w9WgXcQ', title: '곡' })));
  check('노래: 댓글에는 못 넣음', /게시물\(타래의 첫 글\)에만/.test(await pfail(tB, 'setMusic', c1, { url: 'https://youtu.be/dQw4w9WgXcQ', title: '곡' })) || /게시물\(타래의 첫 글\)에만/.test(await pfail(tA, 'setMusic', c1, { url: 'https://youtu.be/dQw4w9WgXcQ', title: '곡' })));
  check('노래: 유튜브 주소·곡명·길이 검사', /유튜브 영상 주소/.test(await pfail(tA, 'setMusic', p1, { url: 'https://example.com/a', title: '곡' })) &&
    /곡명을 입력/.test(await pfail(tA, 'setMusic', p1, { url: 'https://youtu.be/dQw4w9WgXcQ', title: ' ' })) &&
    /5~90초/.test(await pfail(tA, 'setMusic', p1, { url: 'https://youtu.be/dQw4w9WgXcQ', title: '곡', len: 200 })));
  const mu = await pcall(tA, 'setMusic', p1, { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s', title: ' 겨울의 성문 ', artist: '북부 합창단' });
  check('노래 넣기: 주소의 시작 시각, 기본 길이 30초, 좋아요 수는 그대로', JSON.stringify(mu.ext.insta.music) === JSON.stringify({ yt: 'dQw4w9WgXcQ', title: '겨울의 성문', artist: '북부 합창단', start: 90, len: 30 }) && mu.ext.insta.n === '99', mu.ext.insta);
  await pcall(tB, 'like', p1, true);
  const m2 = extOf((await call('apiThread', tB, p1)).posts, p1);
  check('하트를 눌러도 노래는 그대로, 상대 화면에도 노래', m2.music && m2.music.title === '겨울의 성문' && JSON.stringify(m2.by) === '[2]', m2);
  await pcall(tB, 'like', p1, false);
  const m3 = await pcall(tA, 'setMusic', p1, null);
  check('노래 빼기', m3.ext.insta.music === undefined && m3.ext.insta.n === '99');

  // ── 4. 플러그인을 끄면 ──
  await call('apiPluginSet', tA, 'insta', false);
  check('플러그인을 끄면 좋아요를 붙이지 않음(보기 방식 값은 그대로)', extOf((await call('apiThread', tA, p1)).posts, p1) === undefined &&
    (await call('apiBootstrap', tA, {})).aus.find(a => a.id === AU).view === 'skin:insta.feed');
  check('꺼진 플러그인은 부를 수 없음', !!(await pfail(tA, 'like', p1, true)));
} catch (e) {
  console.log('실패 시험 도중 오류: ' + (e && e.stack || e));
  results.push(false);
} finally {
  cleanPlugins();
  spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
}
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
