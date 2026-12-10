// 플러그인 모두 업데이트(리치): tools/plugin-update.mjs — 받은 곳 기록(source.json), 새 판만 바꾸기,
// 받은 곳이 없는(예전에 설치한) 플러그인은 카탈로그에서, 받지 못한 것은 그대로 두고 나머지 계속, 확장은 넓히는 플러그인 다음에
// node plugin-update.mjs (서버는 띄우지 않습니다)
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';

const WORKER = '/home/claude/rp-cf/worker';
const PDIR = path.join(WORKER, 'plugins');
const CAT_DIR = '/tmp/lychee-cat-update';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };
const run = (tool, ...a) => new Promise(res => {
  const p = spawn('node', ['tools/' + tool, ...a], { cwd: WORKER, env: Object.assign({}, process.env, { LYCHEE_ALLOW_LOCAL: '1', GITHUB_STEP_SUMMARY: '/tmp/lychee-summary.md', GITHUB_OUTPUT: '/tmp/lychee-output.txt' }) });
  let out = '';
  p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
  p.on('close', status => res({ status, out }));
});
const ver = id => JSON.parse(fs.readFileSync(path.join(PDIR, id, 'plugin.json'), 'utf8')).version;
const bump = (id, v, extra) => {
  const f = path.join(CAT_DIR, 'plugins', id, 'plugin.json');
  const m = JSON.parse(fs.readFileSync(f, 'utf8'));
  m.version = v;
  fs.writeFileSync(f, JSON.stringify(m, null, 2));
  if (extra) fs.appendFileSync(path.join(CAT_DIR, 'plugins', id, 'client.js'), extra);
  const idx = JSON.parse(fs.readFileSync(path.join(CAT_DIR, 'index.json'), 'utf8'));
  idx.plugins.find(x => x.id === id).version = v;
  fs.writeFileSync(path.join(CAT_DIR, 'index.json'), JSON.stringify(idx));
  rehash();
};
// 카탈로그 쪽 해시 다시 적기(플러그인 모음의 tools/hash-index.mjs)
const rehash = () => spawnSync('node', ['tools/hash-index.mjs'], { cwd: CAT_DIR });

fs.rmSync(CAT_DIR, { recursive: true, force: true });
fs.cpSync('/home/claude/lychee-plugins', CAT_DIR, { recursive: true });
const srv = http.createServer((req, res) => {
  const f = path.join(CAT_DIR, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, ''));
  if (!f.startsWith(CAT_DIR) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200); res.end(fs.readFileSync(f));
});
await new Promise(r => srv.listen(8796, '127.0.0.1', r));
const CAT = 'http://127.0.0.1:8796/index.json';

try {
  cleanPlugins();
  // 설치: 카탈로그 id로, 폴더 주소로
  let r = await run('plugin-get.mjs', 'char-profile', CAT);
  const src = JSON.parse(fs.readFileSync(path.join(PDIR, 'char-profile', 'source.json'), 'utf8'));
  check('받은 곳 기록(source.json)', r.status === 0 && src.from === 'char-profile' && src.base === 'http://127.0.0.1:8796/plugins/char-profile/', src);
  check('카탈로그로 받으면 해시 확인(파일별 sha256 기록)', src.catalog === CAT && src.id === 'char-profile' && src.verified === true &&
    Object.keys(src.sha256).sort().join() === 'client.js,plugin.json,server.js,style.css' && /무결성: 카탈로그에 적힌 해시\(sha256\)와 일치/.test(r.out), [src, r.out]);
  r = await run('plugin-get.mjs', 'http://127.0.0.1:8796/plugins/char-profile-plus/');
  const srcPlus = JSON.parse(fs.readFileSync(path.join(PDIR, 'char-profile-plus', 'source.json'), 'utf8'));
  check('폴더 주소로 받으면 확인하지 못했다고 알림', r.status === 0 && srcPlus.verified === false && !srcPlus.catalog && /무결성: 확인하지 못함/.test(r.out), r.out);
  r = await run('plugin-get.mjs', 'http://127.0.0.1:8796/plugins/dday/');
  r = await run('plugin-get.mjs', 'poll', CAT);
  fs.rmSync(path.join(PDIR, 'poll', 'source.json')); // 예전에 설치한 플러그인 흉내(받은 곳 기록 없음)
  check('묶기 성공', spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER }).status === 0);

  // 새 판이 없을 때
  r = await run('plugin-update.mjs', CAT);
  check('모두 같은 판이면 그대로', r.status === 0 && /새 판 0개, 같은 판 4개, 받지 못함 0개/.test(r.out), r.out);

  // 카탈로그에 새 판
  bump('dday', '9.0.0', '\n/* 새 판 */\n');
  bump('char-profile', '9.1.0');
  bump('char-profile-plus', '9.2.0');
  bump('poll', '9.3.0');
  fs.writeFileSync('/tmp/lychee-summary.md', ''); fs.writeFileSync('/tmp/lychee-output.txt', '');
  r = await run('plugin-update.mjs', CAT);
  check('모두 새 판으로', r.status === 0 && ver('dday') === '9.0.0' && ver('char-profile') === '9.1.0' && ver('char-profile-plus') === '9.2.0' && ver('poll') === '9.3.0' && /새 판 4개/.test(r.out), r.out);
  check('바뀐 내용도 받음', /\/\* 새 판 \*\//.test(fs.readFileSync(path.join(PDIR, 'dday', 'client.js'), 'utf8')));
  check('받은 곳이 없던 플러그인은 카탈로그에서(이제 기록됨)', fs.existsSync(path.join(PDIR, 'poll', 'source.json')));
  check('확장은 넓히는 플러그인 다음에', r.out.indexOf('간단 프로필') < r.out.indexOf('프로필 확장판'), r.out);
  const sum = fs.readFileSync('/tmp/lychee-summary.md', 'utf8');
  check('요약에 판 변화', /디데이\(`dday`\): [0-9.]+ → 9\.0\.0/.test(sum), sum);
  check('작업 출력(커밋 메시지용)', /^updated=char-profile, char-profile-plus, dday, poll$/m.test(fs.readFileSync('/tmp/lychee-output.txt', 'utf8')), fs.readFileSync('/tmp/lychee-output.txt', 'utf8'));

  // 하나를 받지 못해도 나머지는 계속, 받지 못한 것은 원래 판
  bump('dday', '9.9.9');
  fs.rmSync(path.join(CAT_DIR, 'plugins', 'poll'), { recursive: true });
  r = await run('plugin-update.mjs', CAT);
  check('받지 못한 플러그인은 그대로, 나머지는 계속', r.status === 0 && ver('poll') === '9.3.0' && fs.existsSync(path.join(PDIR, 'poll', 'server.js')) && ver('dday') === '9.9.9' && /받지 못함 1개/.test(r.out) && /× 투표: 받지 못했습니다/.test(r.out), r.out);
  check('묶기 성공(업데이트 뒤)', spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER }).status === 0);

  // 무결성: 카탈로그 해시와 다른 파일은 설치하지 않음(원래 판 그대로)
  { // 위에서 지운 투표는 카탈로그에서도 빼 둡니다(해시 도구는 없는 폴더가 있으면 멈춤)
    const idx = JSON.parse(fs.readFileSync(path.join(CAT_DIR, 'index.json'), 'utf8'));
    idx.plugins = idx.plugins.filter(x => x.id !== 'poll');
    fs.writeFileSync(path.join(CAT_DIR, 'index.json'), JSON.stringify(idx));
  }
  rehash();
  fs.appendFileSync(path.join(CAT_DIR, 'plugins', 'char-profile', 'client.js'), '\n/* 몰래 바꿈 */\n');
  const cpBefore = fs.readFileSync(path.join(PDIR, 'char-profile', 'client.js'), 'utf8');
  r = await run('plugin-get.mjs', 'char-profile', CAT);
  check('카탈로그 해시와 다르면 설치하지 않음', r.status !== 0 && /해시와 받은 파일이 다릅니다\(client\.js\)/.test(r.out) && fs.readFileSync(path.join(PDIR, 'char-profile', 'client.js'), 'utf8') === cpBefore, r.out);
  r = await run('plugin-update.mjs', CAT);
  check('모두 업데이트에서도 해시가 다르면 그 플러그인만 그대로', /× 간단 프로필: 받지 못했습니다\(원래 판 그대로\) — 카탈로그에 적힌 해시와/.test(r.out) && fs.readFileSync(path.join(PDIR, 'char-profile', 'client.js'), 'utf8') === cpBefore, r.out);
  // 판은 그대로인데 내용이 바뀜(카탈로그 해시도 고쳐 적음) → 받되 따로 알림
  rehash();
  r = await run('plugin-update.mjs', CAT);
  check('같은 판인데 내용이 바뀌면 알림', /! 간단 프로필: 9\.1\.0 같은 판인데 파일 내용이 바뀌었습니다/.test(r.out) && /몰래 바꿈/.test(fs.readFileSync(path.join(PDIR, 'char-profile', 'client.js'), 'utf8')), r.out);
  // 카탈로그 주소#id 로 받기(다른 카탈로그의 코드형)
  r = await run('plugin-get.mjs', CAT + '#timeline');
  const srcT = JSON.parse(fs.readFileSync(path.join(PDIR, 'timeline', 'source.json'), 'utf8'));
  check('카탈로그 주소#id 로 받으면 그 카탈로그의 해시로 확인', r.status === 0 && srcT.catalog === CAT && srcT.id === 'timeline' && srcT.verified === true, [r.out, srcT]);
  r = await run('plugin-get.mjs', CAT + '#poll-x');
  check('카탈로그에 없는 id', r.status !== 0 && /카탈로그에 'poll-x' 플러그인이 없습니다/.test(r.out), r.out);

  cleanPlugins();
  r = await run('plugin-update.mjs');
  check('설치한 코드 플러그인이 없으면 안내', r.status === 0 && /설치한 코드 플러그인이 없습니다/.test(r.out));
  const wf = fs.readFileSync(path.join(WORKER, '.github/workflows/plugin-update.yml'), 'utf8');
  check('작업 파일: 받기 → 묶기 → 바뀐 것만 올리기', /node tools\/plugin-update\.mjs/.test(wf) && /node tools\/build-plugins\.mjs/.test(wf) && /git diff --cached --quiet/.test(wf) && /steps\.get\.outputs\.updated/.test(wf));
} finally {
  srv.close();
  cleanPlugins();
  spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER });
  fs.rmSync(CAT_DIR, { recursive: true, force: true });
}
const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
