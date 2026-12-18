// 좁은 휴대폰 여백(GitHub판): 글쓰기 도구를 더하는 플러그인(투표·팔레트·게임팩)을 넣고, 큰 글자·각진 모서리·어두운 꾸미기로
//  - 타래 아래 입력창(받침): 도구가 한 줄, [이어 쓰기]도 같은 줄, 받침이 화면을 너무 차지하지 않음, 마지막 글이 받침에 가리지 않음
//  - 새 글·답글 창, 홈 위 입력창(넓은 화면): 도구 줄이 넘치지 않음
// 플러그인을 plugins/에 넣어 묶고 빈 DB로 띄운 뒤 돌리고, 끝나면 다시 비웁니다: node ui-dock-fit.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execSync, spawnSync } = require('child_process');
const BASE = 'http://127.0.0.1:8787/';
const WORKER = '/home/claude/rp-cf/worker';
const PDIR = path.join(WORKER, 'plugins');
const SRC = '/home/claude/lychee-plugins/plugins';
const SHOTS = path.join(__dirname, 'shots', 'dock');
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(fn + ': ' + j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };

// 글쓰기 아래 줄: 도구 줄 수, 넘침, [보내기]가 같은 줄인지
const footInfo = sel => {
  const f = document.querySelector(sel + ' .composer-foot');
  if (!f) return null;
  const tools = f.querySelector('.foot-tools');
  const kids = [...tools.children].filter(e => getComputedStyle(e).display !== 'none' && e.offsetParent !== null);
  const tops = [...new Set(kids.map(e => Math.round(e.getBoundingClientRect().top)))];
  const btn = f.querySelector('[type=submit]').getBoundingClientRect();
  const fr = f.getBoundingClientRect(), tr = tools.getBoundingClientRect();
  const clipped = kids.filter(e => { const r = e.getBoundingClientRect(); return r.right > tr.right + 1 || r.left < tr.left - 1; }).length;
  return { rows: tops.length, sameLine: Math.abs((btn.top + btn.bottom) / 2 - (tr.top + tr.bottom) / 2) < 6, footH: Math.round(fr.height), over: f.scrollWidth - f.clientWidth, scrolls: tools.scrollWidth > tools.clientWidth + 1, clipped, right: Math.round(innerWidth - btn.right), n: kids.length };
};

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  for (const f of fs.readdirSync(SHOTS)) fs.rmSync(path.join(SHOTS, f));
  cleanPlugins();
  for (const p of ['poll', 'trpg-sheet', 'gp-example']) fs.cpSync(path.join(SRC, p), path.join(PDIR, p), { recursive: true });
  const bld = spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  if (bld.status !== 0) { console.log(bld.stderr); process.exit(1); }
  execSync('bash ' + __dirname + '/reset.sh', { stdio: 'ignore' });
  let code = 1;
  try {
    const tA = await signup('vit0', 'pw-vito-1'), tB = await signup('Aksil_', 'pw-aksil-1');
    await api('apiUpdateProfile', tA, { displayName: '비토 볼테라', bio: '', avatarUrl: '', headerUrl: '', color: '#d8343f' });
    await api('apiUpdateProfile', tB, { displayName: '아크실 메지아니', bio: '', avatarUrl: '', headerUrl: '', color: '#3a7bd5' });
    await api('apiSaveNpc', tA, { name: '집사 한스', handle: 'hans' });
    const lines = ['이거야 원… (한숨 푹 쉬며 큐브에 기대 둘러본다.)', '왜 전봇대처럼 서 계십니까. (앞에 손을 흔든다) 들어가서 쉬시지요.', '누운 놈들이 빽빽한데 자리 지키는 인간은 있어야 할 거 아니야. (앞의 상대 훑어본다.) 이번엔 걸어 돌아왔으니 다행이군.'];
    let last = await api('apiCreatePost', tA, '오늘도 긴 하루였다.', 0, 0, '');
    const root = last;
    for (let i = 0; i < 6; i++) last = await api('apiCreatePost', i % 2 ? tA : tB, lines[i % 3], last.id, 0, '');
    await api('apiSaveThread', tB, root.id, true);
    const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
    const errors = [];
    const looks = [
      { name: 'basic', type: null, round: 100, scheme: '' },
      { name: 'big', type: { body: { font: 'gowun-batang', size: 18, line: 1.9, track: 0 }, ui: { font: 'ibm-plex', size: 17, track: 0 }, display: { font: 'gowun-batang' } }, round: 0, scheme: 'dark' },
      { name: 'max', type: { body: { font: 'gowun-batang', size: 22, line: 2, track: 0.02 }, ui: { font: 'ibm-plex', size: 20, track: 0.03 }, display: { font: 'gowun-batang' } }, round: 0, scheme: 'dark' },
    ];
    for (const look of looks) {
      await api('apiSaveMyTheme', tB, { preset: 'forest', colors: null, colors2: null, scheme: look.scheme, bg: null, type: look.type, shape: { round: look.round } });
      for (const vp of [{ width: 360, height: 740 }, { width: 390, height: 844 }]) {
        const tag = `${look.name}-${vp.width}`;
        const c = await b.newContext({ viewport: vp, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
        await c.addInitScript(t => { try { localStorage.setItem('rp.token', t); } catch (e) { /* */ } }, tB);
        const P = await c.newPage();
        P.on('pageerror', e => errors.push(tag + ' ' + String(e)));
        await P.goto(BASE + '#/post/' + root.id);
        await P.waitForSelector('.thread-dock .composer-foot');
        await P.waitForTimeout(700);
        let f = await P.evaluate(footInfo, '.thread-dock');
        check(`${tag} 타래 받침: 도구가 한 줄, [이어 쓰기]도 같은 줄`, f.rows === 1 && f.sameLine, f);
        check(`${tag} 타래 받침: 넘치거나 잘린 도구 없음(넘치면 옆으로 밀어 봄)`, f.over <= 0 && (f.clipped === 0 || f.scrolls), f);
        check(`${tag} 타래 받침: [이어 쓰기]가 화면 끝에서 12px 이상`, f.right >= 12, f);
        const dock = await P.evaluate(() => { const d = document.querySelector('.thread-dock').getBoundingClientRect(); return { h: Math.round(d.height), ratio: d.height / innerHeight }; });
        check(`${tag} 타래 받침: 화면의 28% 이하(${dock.h}px)`, dock.ratio <= 0.28, dock);
        // 맨 아래까지 내리면 마지막 글이 받침 위에 다 보임
        await P.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await P.waitForTimeout(300);
        const lastVis = await P.evaluate(() => {
          const posts = document.querySelectorAll('#thread-list > .post');
          const lp = posts[posts.length - 1].getBoundingClientRect(), d = document.querySelector('.thread-dock').getBoundingClientRect();
          return { gap: Math.round(d.top - lp.bottom) };
        });
        check(`${tag} 타래: 마지막 글이 받침에 가리지 않음`, lastVis.gap >= 0, lastVis);
        await P.screenshot({ path: path.join(SHOTS, `${tag}-thread.png`) });
        // 도구 하나 누르기(투표 넣기)
        const poll = await P.$('.thread-dock .foot-tools [data-pl-tool], .thread-dock .foot-tools .pl-tool');
        if (poll) { await poll.scrollIntoViewIfNeeded(); await poll.click().catch(() => {}); }
        // 크게 보기
        await P.click('.thread-dock [data-grow]');
        await P.waitForTimeout(300);
        f = await P.evaluate(footInfo, '.thread-dock');
        check(`${tag} 크게 보기에서도 도구 한 줄`, f.rows === 1 && f.sameLine, f);
        await P.screenshot({ path: path.join(SHOTS, `${tag}-thread-big.png`) });
        await P.click('.thread-dock [data-grow]');
        // 새 글 창
        await P.evaluate(() => { location.hash = '#/'; });
        await P.waitForSelector('#feed .post');
        await P.click('.tabbar [data-act="compose"]');
        await P.waitForSelector('#modal .composer-foot');
        await P.waitForTimeout(300);
        f = await P.evaluate(footInfo, '#modal');
        check(`${tag} 새 글 창: 넘치거나 잘린 도구 없음, [게시]가 보임`, f.over <= 0 && (f.clipped === 0 || f.scrolls) && f.right >= 12, f);
        const card = await P.evaluate(() => { const m = document.querySelector('#modal .modal-card').getBoundingClientRect(); const ft = document.querySelector('#modal .composer-foot').getBoundingClientRect(); return { pad: Math.round(m.right - ft.right), padL: Math.round(ft.left - m.left) }; });
        check(`${tag} 새 글 창: 아래 줄 양옆 여백 12px 이상`, card.pad >= 12 && card.padL >= 12, card);
        await P.screenshot({ path: path.join(SHOTS, `${tag}-compose.png`) });
        await P.keyboard.press('Escape');
        await c.close();
      }
    }
    // 넓은 화면: 홈 위 입력창
    {
      const c = await b.newContext({ viewport: { width: 1100, height: 860 } });
      await c.addInitScript(t => { try { localStorage.setItem('rp.token', t); } catch (e) { /* */ } }, tB);
      const P = await c.newPage();
      P.on('pageerror', e => errors.push('1100 ' + String(e)));
      await P.goto(BASE);
      await P.waitForSelector('.home-composer .composer-foot');
      await P.waitForTimeout(500);
      const f = await P.evaluate(footInfo, '.home-composer');
      check('1100 홈 입력창: 넘치거나 잘린 도구 없음, [게시]가 같은 줄', f.over <= 0 && f.clipped === 0 && f.sameLine, f);
      await P.screenshot({ path: path.join(SHOTS, '1100-home.png'), clip: { x: 280, y: 0, width: 640, height: 300 } });
      await c.close();
    }
    await b.close();
    check('스크립트 오류 없음', errors.length === 0, errors);
    const ok = results.filter(Boolean).length;
    console.log(`${ok}/${results.length} 통과`);
    code = ok === results.length ? 0 : 1;
  } catch (e) { console.error(e); }
  cleanPlugins();
  spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  process.exit(code);
})();
