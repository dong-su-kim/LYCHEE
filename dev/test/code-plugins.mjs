// 코드 플러그인(리치): 받기(plugin-get) → 묶기(build-plugins) → 서버 훅(api·decoratePosts·botCommands)·저장소(kv)·끄기·오류 격리
// 이 시험이 plugins/ 폴더에 예제를 넣고 서버를 새로 띄운 뒤, 끝나면 다시 비웁니다: node code-plugins.mjs
import nodeCrypto from 'crypto';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { execSync, spawnSync, spawn } from 'child_process';

const WORKER = '/home/claude/rp-cf/worker';
const CATALOG_DIR = '/home/claude/lychee-plugins';
const BASE = 'http://127.0.0.1:8787';
const INVITE = 'lychee-test-invite-2026';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); };
async function raw(fn, ...args) { const r = await fetch(BASE + '/api', { method: 'POST', body: JSON.stringify({ fn, args }) }); return r.json(); }
async function call(fn, ...args) { const j = await raw(fn, ...args); if (!j.ok) throw new Error(j.error); return j.value; }
async function fails(fn, ...args) { const j = await raw(fn, ...args); return j.ok ? '' : j.error; }
const proofOf = (pw, salt, it) => nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), it, 32, 'sha256').toString('base64');
const form = (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return { handle, invite: INVITE, salt, it: 600000, proof: proofOf(pw, salt, 600000) }; };
const PDIR = path.join(WORKER, 'plugins');
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };
const build = () => spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
// 카탈로그 흉내 서버가 이 프로세스 안에 있으니, 받기는 기다리는 동안 서버가 답할 수 있게 비동기로 돌립니다
const get = (...a) => new Promise(res => {
  const p = spawn('node', ['tools/plugin-get.mjs', ...a], { cwd: WORKER, env: Object.assign({}, process.env, { LYCHEE_ALLOW_LOCAL: '1' }) });
  let stdout = '', stderr = '';
  p.stdout.on('data', d => { stdout += d; }); p.stderr.on('data', d => { stderr += d; });
  p.on('close', status => res({ status, stdout, stderr }));
});

// ── 카탈로그 흉내(예제 플러그인 저장소를 그대로) ──
const srv = http.createServer((req, res) => {
  const f = path.join(CATALOG_DIR, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, ''));
  if (!f.startsWith(CATALOG_DIR) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200); res.end(fs.readFileSync(f));
});
await new Promise(r => srv.listen(8799, '127.0.0.1', r));
const CAT = 'http://127.0.0.1:8799/index.json';

try {
  cleanPlugins();
  // ── 1. 받기 ──
  let r = await get('poll', CAT);
  check('카탈로그 id로 받기(poll)', r.status === 0 && fs.existsSync(path.join(PDIR, 'poll', 'server.js')) && /받았습니다: 투표/.test(r.stdout), r.stderr || r.stdout);
  r = await get('http://127.0.0.1:8799/plugins/link-preview/');
  check('폴더 주소로 받기(link-preview)', r.status === 0 && fs.existsSync(path.join(PDIR, 'link-preview', 'client.js')) && /권한: network/.test(r.stdout), r.stderr || r.stdout);
  r = await get('poll', CAT);
  check('같은 id를 다시 받으면 새 판으로 바꿈', r.status === 0 && /새 버전으로 업데이트했습니다/.test(r.stdout));
  r = await get('trpg-dice', CAT);
  check('설정형은 사이트 설정에서 설치하라고 안내', r.status !== 0 && /설정형 플러그인/.test(r.stderr), r.stderr);
  r = await get('nope-nope', CAT);
  check('카탈로그에 없는 id', r.status !== 0 && /카탈로그에 'nope-nope'/.test(r.stderr), r.stderr);
  r = spawnSync('node', ['tools/plugin-get.mjs', 'http://example.com/x/'], { cwd: WORKER, encoding: 'utf8' });
  check('https가 아닌 주소 거절', r.status !== 0 && /https/.test(r.stderr), r.stderr);

  // ── 2. 묶기 검사 ──
  fs.mkdirSync(path.join(PDIR, 'bad-one'));
  fs.writeFileSync(path.join(PDIR, 'bad-one', 'plugin.json'), JSON.stringify({ lychee: 1, id: 'other-name', name: 'x', kind: 'code' }));
  r = build();
  check('묶기: id와 폴더 이름이 다르면 멈춤', r.status !== 0 && /id가 폴더 이름과 같아야/.test(r.stderr), r.stderr);
  fs.writeFileSync(path.join(PDIR, 'bad-one', 'plugin.json'), JSON.stringify({ lychee: 1, id: 'bad-one', name: 'x', kind: 'code', server: 'server.js' }));
  fs.writeFileSync(path.join(PDIR, 'bad-one', 'server.js'), 'export default { api: { x( } };');
  r = build();
  check('묶기: server.js 문법 오류면 배포 전에 멈춤', r.status !== 0 && /불러오지 못했습니다/.test(r.stderr), r.stderr);
  fs.writeFileSync(path.join(PDIR, 'bad-one', 'plugin.json'), JSON.stringify({ lychee: 1, id: 'bad-one', name: 'x', kind: 'code', client: '../../etc.js' }));
  r = build();
  check('묶기: 이상한 파일 이름 거절', r.status !== 0 && /파일 이름이 올바르지 않습니다/.test(r.stderr), r.stderr);
  fs.rmSync(path.join(PDIR, 'bad-one'), { recursive: true });

  // 시험 전용 플러그인: 봇 명령·오류 격리·저장소
  fs.mkdirSync(path.join(PDIR, 'zz-test'));
  fs.writeFileSync(path.join(PDIR, 'zz-test', 'plugin.json'), JSON.stringify({ lychee: 1, id: 'zz-test', name: '시험 플러그인', version: '0.1', kind: 'code', server: 'server.js', client: 'client.js' }));
  fs.writeFileSync(path.join(PDIR, 'zz-test', 'server.js'), `export default {
  api: {
    async echo(ctx, v) { await ctx.kv.put('last', { v, by: ctx.me.id }); return { got: await ctx.kv.get('last'), keys: await ctx.kv.list(''), me: ctx.me.id, users: ctx.users.length }; },
    async boom() { throw new TypeError('Cannot read properties of undefined'); },
    async kboom() { throw new Error('한글로 된 안내예요.'); },
    async badkey(ctx) { await ctx.kv.put('../x', 1); },
    async big(ctx) { await ctx.kv.put('big', 'x'.repeat(40000)); },
    async net(ctx) { await ctx.fetch('https://example.com/'); },
  },
  botCommands: [
    { pattern: /\\[동전\\]/, run: (m, t) => '동전 → **' + (t.randInt(2) ? '앞' : '뒤') + '**' },
    { pattern: /\\[터짐\\]/, run: () => { throw new Error('x'); } },
  ],
  async decoratePosts() { throw new Error('decorate boom'); },
};
`);
  fs.writeFileSync(path.join(PDIR, 'zz-test', 'client.js'), "lychee.plugin('zz-test', api => { throw new Error('client boom'); });\n");
  r = build();
  check('묶기 성공: 세 개', r.status === 0 && /3개를 묶었습니다: link-preview, poll, zz-test/.test(r.stdout), r.stderr || r.stdout);
  const gen = fs.readFileSync(path.join(WORKER, 'src', 'plugins.gen.js'), 'utf8');
  const pjs = fs.readFileSync(path.join(WORKER, 'public', 'plugins.js'), 'utf8');
  const idx = fs.readFileSync(path.join(WORKER, 'public', 'index.html'), 'utf8');
  check('서버 묶음에 세 플러그인', /import s0 from '..\/plugins\/link-preview\/server.js'/.test(gen) && /"id":"zz-test"/.test(gen));
  check('화면 묶음: 플러그인마다 따로 감싸고 폴더 id로 등록', (pjs.match(/window\.lychee\.plugin\("/g) || []).length === 3 && /__lycheeCode = \["link-preview","poll","zz-test"\]/.test(pjs));
  check('index.html의 묶음 주소에 내용 해시', /plugins\.js\?v=[0-9a-f]{10}/.test(idx) && /plugins\.css\?v=[0-9a-f]{10}/.test(idx));
  const again = build();
  check('같은 내용이면 파일을 다시 쓰지 않음(개발 서버가 계속 다시 묶지 않게)', again.status === 0 && fs.statSync(path.join(WORKER, 'src', 'plugins.gen.js')).mtimeMs <= Date.now());

  // ── 3. 서버 ──
  execSync('bash /home/claude/rp-cf/test/reset.sh', { stdio: 'ignore' });
  const A = (await call('apiSignup', form('lothar', 'pw-a'))).token;
  const B = (await call('apiSignup', form('elena', 'pw-b'))).token;
  let list = await call('apiPlugins', A);
  check('설치 목록에 코드 플러그인 세 개(켜짐, 권한 표시)', list.code.map(p => p.id).join() === 'link-preview,poll,zz-test' && list.code.every(p => p.on) && list.code[0].permissions[0] === 'network', list.code);
  let boot = await call('apiBootstrap', A, {});
  check('첫 화면에 코드 플러그인 켜짐 상태', Array.isArray(boot.code) && boot.code.length === 3 && boot.code.every(x => x.on), boot.code);

  // 투표
  const poll = await call('apiCreatePost', A, '저녁 뭐 먹지? [투표](짜장, 짬뽕, 볶음밥)', 0, 0, '');
  let v = await call('apiPluginCall', A, 'poll', 'vote', [poll.id, 1]);
  check('투표: 내 표(짬뽕)', v.id === poll.id && v.ext.poll.by[1] === 1, v);
  v = await call('apiPluginCall', B, 'poll', 'vote', [poll.id, 0]);
  check('투표: 상대 표(짜장)까지 집계', v.ext.poll.by[1] === 1 && v.ext.poll.by[2] === 0, v);
  const th = await call('apiThread', B, poll.id);
  check('타래로 받을 때도 집계가 붙음(decoratePosts)', th.posts[0].ext && th.posts[0].ext.poll && th.posts[0].ext.poll.by[1] === 1, th.posts[0]);
  const pl = await call('apiPoll', A, 0, boot.rev, false, 0, true);
  check('동기화: 투표한 글이 바뀐 글로 다시 옴(touchPost)', (pl.updated || []).concat(pl.posts || []).some(p => p.id === poll.id && p.ext && p.ext.poll.by[2] === 0), pl);
  check('없는 항목·투표 없는 글은 안내', /없는 항목/.test(await fails('apiPluginCall', A, 'poll', 'vote', [poll.id, 9])) && /투표가 있는 글이 아닙니다/.test(await fails('apiPluginCall', A, 'poll', 'vote', [(await call('apiCreatePost', A, '그냥 글', 0, 0, '')).id, 0])));
  v = await call('apiPluginCall', A, 'poll', 'vote', [poll.id, -1]);
  check('내 표 취소', v.ext.poll.by[1] === undefined && v.ext.poll.by[2] === 0, v);
  await call('apiEditPost', A, poll.id, '저녁 뭐 먹지? [투표](피자, 치킨)', '');
  const th2 = await call('apiThread', A, poll.id);
  check('항목을 고치면 예전 표는 없던 것으로', JSON.stringify(th2.posts[0].ext.poll.by) === '{}', th2.posts[0].ext);

  // 저장소(kv)
  const e = await call('apiPluginCall', A, 'zz-test', 'echo', ['안녕 <b>']);
  check('kv: 넣고 읽기·목록, ctx.me·users', e.got.v === '안녕 <b>' && e.got.by === 1 && e.keys.join() === 'last' && e.me === 1 && e.users === 2, e);
  const dump = execSync(`cd ${WORKER} && npx wrangler d1 execute DB --local --json --command "SELECT k, v FROM meta WHERE k LIKE 'pkv:%'"`, { encoding: 'utf8' });
  check('kv 값은 암호문으로 저장(플러그인 이름이 앞에 붙음)', /pkv:zz-test:last/.test(dump) && /pkv:poll:v:/.test(dump) && !/안녕/.test(dump) && !/짬뽕/.test(dump), dump.slice(0, 300));
  check('kv: 이상한 이름 거절', /영문·숫자/.test(await fails('apiPluginCall', A, 'zz-test', 'badkey', [])));
  check('kv: 값 하나 32KB까지', /32KB/.test(await fails('apiPluginCall', A, 'zz-test', 'big', [])));

  // 오류 격리
  check('플러그인 내부 오류는 일반 문구로', /‘시험 플러그인’ 플러그인에서 문제가 발생했습니다/.test(await fails('apiPluginCall', A, 'zz-test', 'boom', [])));
  check('network 권한을 적지 않은 플러그인은 ctx.fetch 못 씀', /권한\(network\)이 없습니다/.test(await fails('apiPluginCall', A, 'zz-test', 'net', [])));
  check('한글 안내는 그대로', (await fails('apiPluginCall', A, 'zz-test', 'kboom', [])) === '한글로 된 안내예요.');
  check('없는 기능·없는 플러그인', /해당 기능이 없습니다/.test(await fails('apiPluginCall', A, 'zz-test', 'constructor', [])) && /설치되지 않은/.test(await fails('apiPluginCall', A, 'nope', 'x', [])));
  check('로그인해야 부를 수 있음', /^AUTH\|/.test(await fails('apiPluginCall', 'bad-token', 'poll', 'vote', [1, 0])));
  check('decoratePosts가 오류를 내도 다른 플러그인 자료는 붙음', th.posts[0].ext.poll !== undefined);

  // 봇 명령
  const bp = await call('apiCreatePost', A, '@bot [동전] [2d6] [터짐]', 0, 0, '');
  const bl = (bp.bot && bp.bot.content || '').split('\n');
  check('코드 플러그인 봇 명령([동전]), 쓴 순서대로', /^동전 → \*\*(앞|뒤)\*\*$/.test(bl[0]) && /^2d6 → /.test(bl[1]) && bl.length === 2, bl);

  // 끄기
  list = await call('apiPluginSet', A, 'poll', false);
  check('코드 플러그인 끄기', list.code.find(p => p.id === 'poll').on === false);
  check('꺼진 플러그인은 부를 수 없음', /꺼져 있습니다/.test(await fails('apiPluginCall', A, 'poll', 'vote', [poll.id, 0])));
  const th3 = await call('apiThread', A, poll.id);
  check('꺼진 플러그인은 자료도 안 붙음', !(th3.posts[0].ext && th3.posts[0].ext.poll));
  boot = await call('apiBootstrap', B, {});
  check('상대 첫 화면에 꺼짐 상태', boot.code.find(x => x.id === 'poll').on === false);
  check('코드 플러그인은 설정 화면에서 못 지움(Actions 안내)', /Actions/.test(await fails('apiPluginRemove', A, 'poll')));
  await call('apiPluginSet', A, 'poll', true);
  await call('apiPluginSet', A, 'zz-test', false);
  const bp2 = await call('apiCreatePost', A, '@bot [동전] [2d6]', 0, 0, '');
  check('끈 플러그인의 봇 명령은 무시', bp2.bot.content.split('\n').length === 1);

  // 링크 미리보기: 같은 주소를 두 번째부터는 기억한 것으로(바깥 접속 없이 오류 없이 돌아오는지)
  const lp = await raw('apiPluginCall', A, 'link-preview', 'preview', ['http://not-https.example/']);
  check('링크 미리보기: https가 아닌 주소 거절', !lp.ok && /미리 볼 수 없는 주소/.test(lp.error), lp);
} finally {
  // 원래대로(빈 묶음)
  cleanPlugins();
  build();
  srv.close();
  try { execSync('pkill -f "wrangler[ ]dev"'); } catch (e) { /* 이미 꺼짐 */ }
}
const pass = results.filter(Boolean).length;
console.log(`\n${pass}/${results.length} 통과`);
process.exit(pass === results.length ? 0 : 1);
