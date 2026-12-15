// 프로필 확장판(리치): 함께 필요한 플러그인(requires)의 설치·묶기·끄기 검사, 확장 칸(extends),
// 테마곡·글 칸·스테이터스의 서버 검사와 화면, 재생 중 다시 그리지 않기, 별도 페이지 삭제 때 정리, 휴대폰 창 여백
// node ui-profile-plus.js (예제 플러그인을 plugins/에 넣어 묶고 빈 DB로 띄운 뒤 돌리고, 끝나면 다시 비웁니다)
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { execSync, spawnSync, spawn } = require('child_process');
const BASE = 'http://127.0.0.1:8787/';
const WORKER = '/home/claude/rp-cf/worker';
const PDIR = path.join(WORKER, 'plugins');
const SRC = '/home/claude/lychee-plugins';
const SHOTS = __dirname + '/shots';
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const fails = async (fn, ...args) => { try { await api(fn, ...args); return ''; } catch (e) { return e.message; } };
const pcall = (tok, fn, ...args) => api('apiPluginCall', tok, 'char-profile-plus', fn, args);
const pfail = (tok, fn, ...args) => fails('apiPluginCall', tok, 'char-profile-plus', fn, args);
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };
const build = () => spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
const get = src => new Promise(res => {
  const p = spawn('node', ['tools/plugin-get.mjs', src], { cwd: WORKER, env: Object.assign({}, process.env, { LYCHEE_ALLOW_LOCAL: '1' }) });
  let out = '';
  p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
  p.on('close', status => res({ status, out }));
});
const SONG = { url: 'https://youtu.be/dQw4w9WgXcQ?t=42', title: '겨울의 성문', artist: '북부 합창단' };

(async () => {
  // ── 1. 받기·묶기: 간단 프로필이 있어야 설치 ──
  const srv = http.createServer((req, res) => {
    const f = path.join(SRC, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, ''));
    if (!f.startsWith(SRC) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200); res.end(fs.readFileSync(f));
  });
  await new Promise(r => srv.listen(8798, '127.0.0.1', r));
  cleanPlugins();
  let r = await get('http://127.0.0.1:8798/plugins/char-profile-plus/');
  check('받기: 간단 프로필이 없으면 설치를 멈추고 먼저 설치하라고 안내', r.status !== 0 && /'char-profile' 플러그인이 있어야 설치할 수 있습니다/.test(r.out) && !fs.existsSync(path.join(PDIR, 'char-profile-plus')), r.out);
  fs.cpSync(SRC + '/plugins/char-profile-plus', path.join(PDIR, 'char-profile-plus'), { recursive: true });
  r = build();
  check('묶기: 확장만 있으면 멈춤(확장을 먼저 지우라고)', r.status !== 0 && /'char-profile' 플러그인이 있어야 동작합니다/.test(r.stderr) && /'char-profile-plus'을\(를\) 먼저 지워/.test(r.stderr), r.stderr);
  fs.rmSync(path.join(PDIR, 'char-profile-plus'), { recursive: true });
  r = await get('http://127.0.0.1:8798/plugins/char-profile/');
  const r2 = await get('http://127.0.0.1:8798/plugins/char-profile-plus/');
  check('간단 프로필을 먼저 받으면 확장도 받음(함께 필요 표시)', r.status === 0 && r2.status === 0 && /함께 필요: char-profile/.test(r2.out), r2.out);
  srv.close();
  r = build();
  check('묶기 성공', r.status === 0, r.stderr);
  execSync('bash ' + __dirname + '/reset.sh', { stdio: 'ignore' });

  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' });
  const AU = (await api('apiSaveAu', tA, { name: '제국 AU', chat: false })).id;

  // ── 2. 서버 검사 ──
  check('유튜브가 아닌 주소 거절', /유튜브 영상 주소/.test(await pfail(tA, 'save', 0, 'member', '1', { song: { url: 'https://evil.example/watch?v=dQw4w9WgXcQ' } })));
  check('글 칸 제목 필수', /글 칸의 제목/.test(await pfail(tA, 'save', 0, 'member', '1', { sections: [{ t: ' ', b: '본문' }] })));
  check('스테이터스 값은 0~최댓값', /0~10 사이/.test(await pfail(tA, 'save', 0, 'member', '1', { stats: { max: 10, items: [{ k: '힘', v: 11 }] } })));
  check('스테이터스 이름 필수', /이름을 입력/.test(await pfail(tA, 'save', 0, 'member', '1', { stats: { max: 10, items: [{ k: '', v: 3 }] } })));
  check('최댓값은 1~9999 정수', /최댓값/.test(await pfail(tA, 'save', 0, 'member', '1', { stats: { max: 0, items: [{ k: '힘', v: 0 }] } })));
  check('남의 소개는 못 고침', /다른 사람의 소개/.test(await pfail(tB, 'save', 0, 'member', '1', { sections: [{ t: '가짜', b: 'x' }] })));
  check('없는 구분·멤버·페이지 거절', /없는 구분/.test(await pfail(tA, 'get', 99, 'member', '1')) && /없는 멤버/.test(await pfail(tA, 'get', 0, 'member', '9')) && /어느 소개/.test(await pfail(tA, 'get', 0, 'page', '../x')));
  const saved = await pcall(tA, 'save', AU, 'member', '1', { song: SONG, sections: [{ t: '성격', b: '무뚝뚝하지만 약속은 지킨다.' }, { t: '', b: '' }], stats: { style: 'radar', max: '100', items: [{ k: '힘', v: '80' }, { k: '민첩', v: 55.55 }, { k: '', v: '' }] } });
  check('저장: 시작 시각·빈 칸 정리·값 반올림', saved.song.id === 'dQw4w9WgXcQ' && saved.song.start === 42 && saved.sections.length === 1 && saved.stats.items.length === 2 && saved.stats.items[1].v === 55.6 && saved.stats.max === 100, saved);
  check('상대도 읽음(구분마다 따로)', (await pcall(tB, 'get', AU, 'member', '1')).song.title === '겨울의 성문' && (await pcall(tB, 'get', 0, 'member', '1')) === null);
  check('모두 비우면 지움', (await pcall(tA, 'save', 0, 'member', '1', { song: { url: SONG.url } })).song && (await pcall(tA, 'save', 0, 'member', '1', {})) === null && (await pcall(tA, 'get', 0, 'member', '1')) === null);
  const enc = execSync(`npx wrangler d1 execute DB --local --json --command "SELECT v FROM meta WHERE k LIKE 'pkv:char-profile-plus:%'"`, { cwd: WORKER, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  check('확장 자료도 암호화해 저장', !/겨울의 성문|무뚝뚝/.test(enc) && /"v"/.test(enc));
  // 간단 프로필을 끄면 확장도 멈춤
  await api('apiPluginSet', tA, 'char-profile', false);
  check('간단 프로필을 끄면 확장 서버 기능도 멈춤', /‘간단 프로필’ 플러그인이 꺼져 있어/.test(await pfail(tA, 'get', AU, 'member', '1')));
  const boot = await api('apiBootstrap', tA, {});
  check('화면에도 꺼진 것으로', boot.code.find(x => x.id === 'char-profile-plus').on === false && boot.code.find(x => x.id === 'char-profile').on === false, boot.code);
  const lst = await api('apiPlugins', tA);
  check('플러그인 목록: 확장의 켜기 칸은 그대로, 함께 필요 이름', lst.code.find(x => x.id === 'char-profile-plus').on === true && JSON.stringify(lst.code.find(x => x.id === 'char-profile-plus').requires) === '["간단 프로필"]' && lst.live.find(x => x.id === 'char-profile-plus').on === false);
  await api('apiPluginSet', tA, 'char-profile', true);
  check('다시 켜면 확장도 동작', (await pcall(tA, 'get', AU, 'member', '1')).song.start === 42);

  // ── 3. 화면 ──
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [], csp = [];
  const mk = async (tok, vp) => {
    const c = await b.newContext({ viewport: vp });
    await c.addInitScript(t => { try { localStorage.setItem('rp.token', t); } catch (e) { /* 유튜브 칸 */ } }, tok);
    const p = await c.newPage();
    p.on('pageerror', e => errors.push(String(e)));
    p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) { errors.push(m.text()); if (/Content Security Policy/.test(m.text())) csp.push(m.text()); } });
    return p;
  };
  const A = await mk(tA, { width: 1200, height: 900 });
  const B = await mk(tB, { width: 400, height: 860 });
  await A.goto(BASE + '#/x/char-profile/card/' + AU + '/1'); await A.reload();
  await A.waitForSelector('.cpp-song');
  check('소개 페이지: 테마곡(CD 썸네일·「곡명 - 아티스트」·재생·정지)', (await A.textContent('.cpp-song-text')) === '겨울의 성문 - 북부 합창단' && /i\.ytimg\.com\/vi\/dQw4w9WgXcQ\//.test(await A.$eval('.cpp-disc img', i => i.getAttribute('src'))) && !(await A.$('.cpp-player iframe'))
    && (await A.textContent('.cpp-btn[data-x="play"]')) === '재생' && (await A.textContent('.cpp-btn[data-x="stop"]')) === '정지' && await A.$eval('.cpp-btn[data-x="stop"]', b => b.disabled), await A.textContent('.cpp-song-text'));
  check('간단 프로필 내용이 없어도 확장이 있으면 빈 안내 없음', !(await A.$('.cp-main .empty')));
  await A.click('[data-x="edit"]');
  await A.waitForSelector('.cpp-fs');
  check('고치기 창에 확장 칸(저장된 값)', (await A.inputValue('[name="cpp-url"]')) === 'https://youtu.be/dQw4w9WgXcQ?t=42' && (await A.$$('.cpp-sec-row')).length === 1 && (await A.$$('.cpp-stat-row')).length === 2);
  await A.click('[data-x="addsec"]');
  await A.fill('.cpp-sec-row:last-child [name=t]', '과거사');
  await A.fill('.cpp-sec-row:last-child [name=b]', '북부 국경 수비대 출신.');
  await A.click('.cpp-sec-row:last-child [data-x="up"]');
  for (const [k, v] of [['지능', 62], ['매력', 40], ['체력', 90]]) { await A.click('[data-x="addstat"]'); await A.fill('.cpp-stat-row:last-child [name=k]', k); await A.fill('.cpp-stat-row:last-child [name=v]', String(v)); }
  await A.fill('.cpp-stat-row:last-child [name=v]', '120');
  await A.click('.cp-form [type=submit]');
  await A.waitForFunction(() => /0~100 사이/.test(document.querySelector('.cp-form .form-err').textContent));
  check('저장 전에 확장 칸 확인(틀리면 아무것도 저장 안 함)', !(await pcall(tA, 'get', AU, 'member', '1')).sections.some(s => s.t === '과거사'));
  await A.fill('.cpp-stat-row:last-child [name=v]', '90');
  await A.click('.cp-form [type=submit]');
  await A.waitForSelector('.cpp-radar');
  check('글 칸 순서 바꾸기·제목', JSON.stringify(await A.$$eval('.cpp-sec .cpp-h', e => e.map(x => x.textContent))) === '["과거사","성격"]');
  check('다각형 그래프(5각형, 값 표시)', (await A.$eval('.cpp-shape', p => p.getAttribute('points').split(' ').length)) === 5 && /체력90/.test((await A.textContent('.cpp-radar')).replace(/\s/g, '')));
  await A.screenshot({ path: SHOTS + '/pp-card.png', fullPage: true });
  // 재생: 플레이어는 화면 밖(200×200), 재생 중에는 상대가 고쳐도 다시 그리지 않음
  await A.click('.cpp-btn[data-x="play"]');
  await A.waitForSelector('.cpp-player iframe', { state: 'attached' });
  const src = await A.$eval('.cpp-player iframe', f => f.getAttribute('src'));
  const box = await A.$eval('.cpp-player iframe', e => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), Math.round(r.right)]; });
  check('재생: youtube-nocookie, 시작 시각, 플레이어는 화면 밖 200×200', /^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?autoplay=1/.test(src) && /start=42/.test(src) && /enablejsapi=1/.test(src) && box[0] === 200 && box[1] === 200 && box[2] < 0, [src, box]);
  check('재생 중: [재생] 눌림, [정지]를 누를 수 있음, 화면 읽기 안내', await A.$eval('.cpp-btn[data-x="play"]', b => b.getAttribute('aria-pressed') === 'true') && await A.$eval('.cpp-btn[data-x="stop"]', b => !b.disabled) && /재생 중: 겨울의 성문 - 북부 합창단/.test(await A.textContent('.cpp-live')));
  await pcall(tB, 'save', AU, 'member', '2', { sections: [{ t: '취미', b: '뜨개질' }] });
  await A.waitForTimeout(4500);
  check('재생 중에는 상대가 고쳐도 다시 그리지 않음', !!(await A.$('.cpp-player iframe')) && (await A.$eval('.cpp-song', e => e.classList.contains('is-playing'))));
  await A.click('.cpp-btn[data-x="stop"]');
  check('정지하면 플레이어가 사라짐', !(await A.$('.cpp-player iframe')) && await A.$eval('.cpp-btn[data-x="stop"]', b => b.disabled) && !(await A.$eval('.cpp-song', e => e.classList.contains('is-playing'))));
  // 막대그래프
  await A.click('[data-x="edit"]');
  await A.waitForSelector('.cpp-fs');
  await A.check('[name="cpp-style"][value="bar"]');
  await A.click('.cp-form [type=submit]');
  await A.waitForSelector('.cpp-bars');
  check('막대그래프로 바꾸기', (await A.$$('.cpp-bar')).length === 5 && parseFloat(await A.$eval('.cpp-bar:nth-child(5) .cpp-bar-track span', s => s.style.width)) === 90);
  await pcall(tA, 'save', 0, 'member', '1', { stats: { style: 'radar', max: 10, items: [{ k: '힘', v: 3 }, { k: '꾀', v: 7 }] } });
  await A.selectOption('.cp-au select', '0');
  await A.waitForSelector('.cpp-stats');
  check('다각형은 3개 이상일 때만(2개면 막대)', !(await A.$('.cpp-radar')) && (await A.$$('.cpp-bar')).length === 2);
  // 상대: 보기만
  await B.goto(BASE + '#/x/char-profile/card/' + AU + '/1'); await B.reload();
  await B.waitForSelector('.cpp-song');
  check('상대 화면: 테마곡·글 칸·그래프, 수정 단추 없음', !!(await B.$('.cpp-bars')) && (await B.$$('.cpp-sec')).length === 2 && !(await B.$('[data-x="edit"]')));
  await B.screenshot({ path: SHOTS + '/pp-card-mobile.png', fullPage: true });
  // 별도 페이지: 확장 칸과 삭제 때 정리
  await A.goto(BASE + '#/x/char-profile/list/' + AU); await A.reload();
  await A.waitForSelector('[data-x="add"]');
  await A.click('[data-x="add"]');
  await A.waitForSelector('.cpp-fs');
  await A.fill('.cp-form [name=title]', '대장장이 한스');
  await A.click('[data-x="addstat"]'); await A.fill('.cpp-stat-row:last-child [name=k]', '솜씨'); await A.fill('.cpp-stat-row:last-child [name=v]', '95');
  await A.click('.cp-form [type=submit]');
  await A.waitForSelector('.cpp-stats');
  const pageId = A.url().split('/').pop();
  check('새 별도 페이지에도 확장 칸(저장 때 정해진 id로)', (await pcall(tB, 'get', AU, 'page', pageId)).stats.items[0].k === '솜씨');
  await A.click('[data-x="del"]');
  await A.click('.confirm [data-c="1"]');
  await A.waitForSelector('.cp-grid');
  await A.waitForTimeout(500);
  check('별도 페이지를 지우면 확장 자료도 지움', (await pcall(tB, 'get', AU, 'page', pageId)) === null);
  // 휴대폰: 플러그인 창의 좌우 여백
  await B.goto(BASE + '#/x/char-profile/card/0/2'); await B.reload();
  await B.waitForSelector('.cp-page [data-x="edit"]');
  await B.click('.cp-page [data-x="edit"]');
  await B.waitForSelector('.cpp-fs');
  const pad = await B.$eval('.pl-modal form', f => { const r = f.getBoundingClientRect(); return [Math.round(r.left), Math.round(window.innerWidth - r.right)]; });
  check('휴대폰: 플러그인 창 좌우 여백 20px', pad[0] === 20 && pad[1] === 20, pad);
  await B.screenshot({ path: SHOTS + '/pp-edit-mobile.png' });
  // 간단 프로필을 끄면 확장 칸도 사라짐
  await api('apiPluginSet', tA, 'char-profile-plus', false);
  await A.goto(BASE + '#/x/char-profile/card/' + AU + '/1'); await A.reload();
  await A.waitForSelector('.cp-page');
  await A.waitForTimeout(500);
  check('확장을 끄면 소개 페이지에서 칸이 사라짐', !(await A.$('.cpp-song')) && !(await A.$('.cpp-stats')));
  await api('apiPluginSet', tA, 'char-profile-plus', true);

  check('CSP 위반 없음', csp.length === 0, csp);
  check('오류 없음', errors.length === 0, errors);
  await b.close();

  cleanPlugins();
  build();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); try { cleanPlugins(); build(); } catch (x) { /* noop */ } process.exit(1); });
