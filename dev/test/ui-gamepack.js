// 게임팩(표준 '북쪽 성문의 밤')을 사이트에 넣어: 봇으로 시작·고르기·판정, 장면 글 아래 선택 단추(답글 칸에 명령),
// 앞 장면 단추 거두기, 두 사람 모두 고르기, 게임 화면(소개·진행 중인 게임·장면 지도), 글쓰기 칸의 [성문] 명령, 그만두기
// node ui-gamepack.js  (플러그인을 plugins/에 넣어 묶고 빈 DB로 띄운 뒤 돌리고, 끝나면 다시 비웁니다)
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execSync, spawnSync } = require('child_process');
const BASE = 'http://127.0.0.1:8787/';
const WORKER = '/home/claude/rp-cf/worker';
const PDIR = path.join(WORKER, 'plugins');
const SHOTS = __dirname + '/shots';
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };
const txt = (p, sel) => p.evaluate(s => { const e = document.querySelector(s); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; }, sel);
const ID = 'gp-north-gate';

(async () => {
  cleanPlugins();
  fs.cpSync('/home/claude/lychee-plugins/plugins/' + ID, path.join(PDIR, ID), { recursive: true });
  const bld = spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  if (bld.status !== 0) { console.log(bld.stderr); process.exit(1); }
  execSync('bash ' + __dirname + '/reset.sh', { stdio: 'ignore' });
  let code = 1;
  try {
    const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
    await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
    await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' });
    // ── 봇으로 시작 ──
    const root = await api('apiCreatePost', tA, '@bot [성문 시작] 눈보라 속에 로타르가 성문 앞에 선다.', 0, 0, '');
    check('새 글로 시작: 봇이 첫 장면·선택지·값을 답글로', root.bot && /\*\*북쪽 성문의 밤\*\* 시작 — 로타르/.test(root.bot.content) && /\*\*닫힌 성문\*\*/.test(root.bot.content) && /\[성문 4\] 성벽 아래 배수로를 살핀다/.test(root.bot.content) && /〔체력 6\/6 · 남은 밤 12/.test(root.bot.content), root.bot && root.bot.content);
    const again = await api('apiCreatePost', tB, '@bot [성문 시작]', root.id, 0, '');
    check('같은 타래에서 또 시작하면 안내만', /이미 ‘북쪽 성문의 밤’을\(를\) 하고 있습니다/.test(again.bot.content));

    const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
    const errors = [];
    const mk = async (tok, vp, mobile) => {
      const c = await b.newContext({ viewport: vp, isMobile: !!mobile, hasTouch: !!mobile });
      await c.addInitScript(t => { try { localStorage.setItem('rp.token', t); } catch (e) { /* */ } }, tok);
      const p = await c.newPage();
      p.on('pageerror', e => errors.push(String(e)));
      p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
      return p;
    };
    const A = await mk(tA, { width: 1200, height: 900 });
    await A.goto(BASE + '#/post/' + root.id);
    await A.waitForSelector(`.post[data-id="${root.bot.id}"] .gp-card`);
    check('장면 글 아래 선택 단추(번호·판정 이름)', (await A.$$(`.post[data-id="${root.bot.id}"] .gp-choice`)).length === 4 && /닫힌 성문/.test(await txt(A, '.gp-card .gp-head')) && (await txt(A, '.gp-choice:nth-child(2) .gp-chk')) === '등반');
    check('선택 단추는 지금 장면 글에만(‘이미 하고 있습니다’ 답글에는 없음)', (await A.$$('.gp-card')).length === 1);
    await A.screenshot({ path: SHOTS + '/gamepack-1-thread.png' });
    await A.click('.gp-choice[data-n="1"]');
    await A.waitForTimeout(250);
    check('고르면 타래 입력칸에 @bot [성문 1]', (await A.$eval('#thread-tail textarea', t => t.value)) === '@bot [성문 1] ');
    await A.type('#thread-tail textarea', '로타르가 언 주먹으로 쪽창을 두드린다.');
    await A.click('#thread-tail [type=submit]');
    await A.waitForFunction(() => /쪽창/.test(Array.from(document.querySelectorAll('.gp-card .gp-head')).map(e => e.textContent).join(' ')), null, { timeout: 10000 });
    await A.waitForTimeout(600);
    check('다음 장면(쪽창)으로, 앞 장면 글의 단추는 거둠(카드 하나)', (await A.$$('.gp-card')).length === 1 && (await A.$$('.gp-choice')).length === 3 && /은화 한 닢/.test(await txt(A, '.gp-card')));
    const last = await A.$$eval('#thread-list .post', ps => ps.map(p => p.textContent).slice(-2).join(' '));
    check('내 글(역극 글 + 명령) 뒤에 봇 답글', /로타르가 언 주먹으로 쪽창을 두드린다/.test(last) && /\*\*로타르\*\*|로타르 · 성문의 쪽창을 두드린다/.test(last));

    // ── 엘레나(휴대폰)도 고름 ──
    const B = await mk(tB, { width: 390, height: 844 }, true);
    await B.goto(BASE + '#/post/' + root.id);
    await B.waitForSelector('.gp-card .gp-choice');
    check('상대 화면에도 지금 장면의 선택지', (await B.$$('.gp-choice')).length === 3);
    await B.screenshot({ path: SHOTS + '/gamepack-2-mobile.png' });
    await B.click('.gp-choice[data-n="2"]');
    await B.waitForTimeout(300);
    check('휴대폰: 고르면 입력칸에 명령', /^@bot \[성문 2\] $/.test(await B.$eval('#thread-tail textarea', t => t.value)));
    await B.type('#thread-tail textarea', '엘레나가 은화를 밀어 넣는다.');
    await B.click('#thread-tail [type=submit]');
    await B.waitForFunction(() => /안뜰/.test(Array.from(document.querySelectorAll('.gp-card .gp-head')).map(e => e.textContent).join(' ')), null, { timeout: 10000 });
    const botText = await B.$$eval('#thread-list .post', ps => ps[ps.length - 1].textContent);
    check('은화 → 열린 문 → 이어져 안뜰(장면 여러 개가 한 답글에)', /열린 문/.test(botText) && /안뜰/.test(botText) && /은화 1/.test(botText), botText.slice(0, 300));
    await A.waitForFunction(() => /안뜰/.test(Array.from(document.querySelectorAll('.gp-card .gp-head')).map(e => e.textContent).join(' ')), null, { timeout: 10000 }).catch(() => {});
    check('로타르 화면도 바로 새 장면으로(단추 하나)', (await A.$$('.gp-card')).length === 1 && /안뜰/.test(await txt(A, '.gp-card .gp-head')));

    // ── 게임 화면 ──
    await A.goto(BASE + '#/extras');
    await A.waitForSelector(`[data-nav="x:${ID}:play"]`);
    check('기타 기능에 게임팩 이름', /북쪽 성문의 밤/.test(await txt(A, `[data-nav="x:${ID}:play"]`)));
    await A.click(`[data-nav="x:${ID}:play"]`);
    await A.waitForSelector('.gp-page .gp-sess');
    check('게임 화면: 소개·인원·장면 수·처음 값', (await txt(A, '.gp-cover h2')) === '북쪽 성문의 밤' && /봉인된 편지/.test(await txt(A, '.gp-intro')) && /장면 20개 · 결말 5가지/.test(await txt(A, '.gp-cover')) && /체력 6\/6/.test(await txt(A, '.gp-cover')));
    check('하는 법에 이 사이트의 봇 아이디·명령', /@bot/.test(await txt(A, '.gp-how')) && /\[성문 시작\]/.test(await txt(A, '.gp-how')));
    const sess = await txt(A, '.gp-sess');
    check('진행 중인 게임: 타래 첫 줄(명령 뺌)·장면·선택 수·함께 한 멤버·값', /^눈보라 속에 로타르가/.test(sess) && /안뜰/.test(sess) && /선택 2번/.test(sess) && /로타르, 엘레나/.test(sess) && /은화 1/.test(sess), sess);
    await A.click('.gp-dev summary');
    await A.waitForSelector('.gp-map li');
    check('만든 사람용 장면 지도(20개, 검사 통과)', (await A.$$('.gp-map > li')).length === 20 && /검사에서 걸리는 것이 없습니다/.test(await txt(A, '.gp-dev-body')) && /대성공 → wall_top/.test(await txt(A, '#gp-s-gate')));
    await A.screenshot({ path: SHOTS + '/gamepack-3-page.png', fullPage: true });
    await A.click('.gp-sess [data-gp-open]');
    await A.waitForSelector('.gp-card');
    check('[타래 보기]로 그 타래', /#\/post\/\d+/.test(A.url()));

    // ── 글쓰기 칸의 [성문] ──
    await A.goto(BASE + '#/');
    await A.waitForSelector(`.composer[data-key="home"] [data-plugin-tool="${ID}:0"]`);
    check('글쓰기 칸에 [성문] 단추', (await txt(A, `.composer[data-key="home"] [data-plugin-tool="${ID}:0"]`)) === '성문');
    await A.click(`.composer[data-key="home"] [data-plugin-tool="${ID}:0"]`);
    await A.waitForSelector('.gp-pop');
    check('명령 고르기(시작·상태·다시·그만)', (await A.$$('.gp-pop [data-gp-w]')).length === 4);
    await A.click('.gp-pop [data-gp-w="시작"]');
    check('누르면 @bot을 붙여 넣고 닫힘', (await A.$eval('.composer[data-key="home"] textarea', t => t.value)) === '@bot [성문 시작] ' && !(await A.$('.gp-pop')));
    await A.fill('.composer[data-key="home"] textarea', '');

    // ── 끝까지: 상태·다시·결말 ──
    const st = await api('apiCreatePost', tA, '@bot [성문 상태]', root.id, 0, '');
    check('[성문 상태]: 바꾸지 않고 지금 장면·선택지', /\*\*북쪽 성문의 밤\*\* · 안뜰/.test(st.bot.content) && /\[성문 1\] 영주관으로 곧장 달려간다/.test(st.bot.content));
    const go1 = await api('apiCreatePost', tA, '@bot [성문 1]', root.id, 0, '');
    const end = await api('apiCreatePost', tA, '@bot [성문 1] 편지를 내민다', root.id, 0, '');
    check('영주관 → 편지 전달 → 좋은 결말', /영주관 앞/.test(go1.bot.content) && /— 좋은 결말 —/.test(end.bot.content) && /\[성문 다시\]/.test(end.bot.content), end.bot.content);
    await A.goto(BASE + '#/post/' + root.id);
    await A.waitForSelector('.gp-card.gp-ended');
    check('결말 글 아래 [처음부터 다시 하기]', /결말: 좋은 결말/.test(await txt(A, '.gp-card')) && !!(await A.$('.gp-again')));
    await A.click('.gp-again');
    await A.waitForTimeout(250);
    check('누르면 입력칸에 [성문 다시]', (await A.$eval('#thread-tail textarea', t => t.value)) === '@bot [성문 다시] ');
    await A.fill('#thread-tail textarea', '');

    // ── 그만두기 ──
    await A.goto(BASE + `#/x/${ID}/play`);
    await A.waitForSelector('.gp-sess [data-gp-stop]');
    check('끝난 게임은 ‘끝난 게임’에', /끝난 게임/.test(await txt(A, '.gp-page')) && /결말: 좋은 결말/.test(await txt(A, '.gp-sess')));
    await A.click('.gp-sess [data-gp-stop]');
    await A.waitForSelector('.confirm [data-c="1"]');
    check('그만두기 전에 확인', /지금까지의 진행이 지워지고/.test(await txt(A, '.confirm')));
    await A.click('.confirm [data-c="1"]');
    await A.waitForFunction(() => !document.querySelector('.gp-sess') && /진행 중인 게임이 없습니다/.test((document.querySelector('.gp-page') || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
    check('그만두면 목록에서 빠짐', /진행 중인 게임이 없습니다/.test(await txt(A, '.gp-page')) && !(await A.$('.gp-sess')), await txt(A, '#view'));
    await A.goto(BASE + '#/post/' + root.id);
    await A.waitForSelector('#thread-list .post');
    await A.waitForTimeout(500);
    check('그만둔 타래의 단추도 사라짐', !(await A.$('.gp-card')));
    const after = await api('apiCreatePost', tB, '@bot [성문 1]', root.id, 0, '');
    check('그만둔 뒤 고르면 시작 안내', /\[성문 시작\]으로 시작합니다/.test(after.bot.content));
    check('스크립트 오류 없음', errors.length === 0, errors);
    await b.close();
    const ok = results.filter(Boolean).length;
    console.log(`${ok}/${results.length} 통과`);
    code = ok === results.length ? 0 : 1;
  } catch (e) { console.error(e); }
  cleanPlugins();
  spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  process.exit(code);
})();
