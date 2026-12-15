// 코드 플러그인 화면(리치): 투표(두 사람 실시간)·링크 미리보기 카드·이미지 주소 보기·작성 단추·끄기·CSP 오류 없음
// 예제 플러그인(투표·링크 미리보기)을 plugins/에 넣어 묶고 빈 DB로 띄운 뒤 돌리고, 끝나면 다시 비웁니다: node ui-code-plugins.js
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
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

(async () => {
  cleanPlugins();
  for (const id of ['poll', 'link-preview', 'image-embed']) fs.cpSync('/home/claude/lychee-plugins/plugins/' + id, path.join(PDIR, id), { recursive: true });
  const bld = spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  if (bld.status !== 0) { console.log(bld.stderr); process.exit(1); }
  execSync('bash ' + __dirname + '/reset.sh', { stdio: 'ignore' });

  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' });

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const csp = [];
  const watch = (P, who) => {
    P.on('pageerror', e => errors.push(who + ': ' + e));
    P.on('console', m => {
      if (/Content Security Policy/i.test(m.text())) csp.push(who + ': ' + m.text());
      else if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(who + ': ' + m.text());
    });
  };
  // 링크 미리보기는 바깥 사이트에 닿아야 해서, 그 한 가지 부름만 가짜 답으로 바꿉니다(나머지는 진짜 서버로)
  const previews = { A: 0, B: 0 };
  const fake = async (ctx, who) => {
    await ctx.route('**/api', async route => {
      let j = null;
      try { j = route.request().postDataJSON(); } catch (e) { /* 본문 없음 */ }
      if (j && j.fn === 'apiPluginCall' && j.args[1] === 'link-preview' && j.args[2] === 'preview') {
        previews[who]++;
        const url = j.args[3][0];
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, value: { url, title: '성문 앞 시장, 오늘부터 다시 열려요', desc: '닫혀 있던 동쪽 성문 앞 시장이 석 달 만에 다시 문을 엽니다. <b>굵게</b>는 글자로만.', img: 'https://img.example/market.png', site: 'news.example' } }) });
        return;
      }
      await route.continue();
    });
    await ctx.route('https://img.example/**', route => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  };
  const ctxA = await b.newContext({ viewport: { width: 1100, height: 900 } });
  await ctxA.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  await fake(ctxA, 'A');
  const A = await ctxA.newPage(); watch(A, 'A');
  const ctxB = await b.newContext({ viewport: { width: 390, height: 820 }, isMobile: true, hasTouch: true });
  await ctxB.addInitScript(t => localStorage.setItem('rp.token', t), tB);
  await fake(ctxB, 'B');
  const B = await ctxB.newPage(); watch(B, 'B');

  const H = '.composer[data-key="home"]';
  await A.goto(BASE); await A.waitForSelector(`${H} textarea`);
  await B.goto(BASE); await B.waitForSelector('#feed');
  await A.waitForTimeout(800);

  // 1) 작성 단추
  const tool = await A.$(`${H} .pl-tool`);
  check('글쓰기 칸에 플러그인 단추(투표)', !!tool && (await tool.textContent()) === '투표');
  await A.fill(`${H} textarea`, '저녁 뭐 먹지?');
  await A.click(`${H} .pl-tool`);
  check('단추를 누르면 커서 자리에 [투표](…) 넣기', (await A.$eval(`${H} textarea`, t => t.value)) === '저녁 뭐 먹지? [투표](항목1, 항목2)');
  await A.fill(`${H} textarea`, '저녁 뭐 먹지? [투표](짜장, 짬뽕, 볶음밥)');
  await A.click(`${H} [type=submit]`);
  await A.waitForSelector('#feed .post .poll', { timeout: 8000 });
  check('올린 글 아래에 투표 칸(세 항목)', (await A.$$('#feed .post .poll-opt')).length === 3);

  // 2) 상대가 투표 → 내 화면에 바로
  await B.waitForSelector('#feed .post .poll', { timeout: 8000 });
  check('상대 화면에도 투표 칸이 바로 뜸', (await B.$$('#feed .post .poll-opt')).length === 3);
  await B.tap('#feed .post .poll-opt[data-choice="1"]');
  await B.waitForSelector('#feed .post .poll-opt.is-mine[data-choice="1"]', { timeout: 6000 });
  check('투표한 사람 화면: 내 표 표시·1명', /1명 투표/.test(await B.textContent('#feed .post .poll-foot')));
  await A.waitForFunction(() => /1명 투표/.test((document.querySelector('#feed .post .poll-foot') || {}).textContent || ''), null, { timeout: 6000 });
  check('상대 화면: 새로고침 없이 집계·이름', /엘레나/.test(await A.textContent('#feed .post .poll-opt[data-choice="1"] .poll-who')));
  await A.click('#feed .post .poll-opt[data-choice="0"]');
  await B.waitForFunction(() => /2명 투표/.test((document.querySelector('#feed .post .poll-foot') || {}).textContent || ''), null, { timeout: 6000 });
  check('두 사람 표가 모두 보임(50%씩)', /50%/.test(await B.textContent('#feed .post .poll-opt[data-choice="0"]')) && /50%/.test(await B.textContent('#feed .post .poll-opt[data-choice="1"]')));
  await A.screenshot({ path: SHOTS + '/code-poll.png', clip: { x: 0, y: 0, width: 1100, height: 520 } });
  await B.tap('#feed .post .poll-foot [data-plugin-act="unvote"]');
  await A.waitForFunction(() => /1명 투표/.test((document.querySelector('#feed .post .poll-foot') || {}).textContent || ''), null, { timeout: 6000 });
  check('내 표 취소가 상대 화면에도', !(await B.$('#feed .post .poll-opt.is-mine')));

  // 3) 링크 미리보기
  await A.fill(`${H} textarea`, '이거 봐요 https://news.example/market?id=1. 다시 연대요');
  await A.click(`${H} [type=submit]`);
  await A.waitForSelector('#feed .post .lp-card', { timeout: 8000 });
  const card = await A.$eval('#feed .post .lp-card', a => ({ href: a.getAttribute('href'), title: a.querySelector('.lp-title').textContent, desc: a.querySelector('.lp-desc').innerHTML, rel: a.rel, img: !!a.querySelector('img.lp-img') }));
  check('링크 카드: 마침표 뺀 주소·제목·그림', card.href === 'https://news.example/market?id=1' && /시장/.test(card.title) && card.img, card);
  check('링크 카드: 설명 속 태그는 글자로, 새 창(noopener)', /&lt;b&gt;/.test(card.desc) && /noopener/.test(card.rel), card);
  await B.waitForSelector('#feed .post .lp-card', { timeout: 8000 });
  check('상대 화면에도 카드', true);
  check('같은 주소는 한 화면에서 한 번만 받음', previews.A === 1 && previews.B === 1, previews);
  await B.screenshot({ path: SHOTS + '/code-link-mobile.png' });

  // 3-1) 이미지 주소 보기(화면만 있는 플러그인)
  await A.fill(`${H} textarea`, '그림 두 장 https://img.example/a.png 그리고 https://img.example/b.jpg?x=1. 끝, 링크는 https://news.example/x');
  await A.click(`${H} [type=submit]`);
  await A.waitForSelector('#feed .post .ie-media.n2 img', { timeout: 8000 }).catch(() => {});
  const ie = await A.$eval('#feed .post', el => Array.from(el.querySelectorAll('.ie-media img')).map(i => [i.getAttribute('src'), i.referrerPolicy]));
  check('이미지 주소 보기: 글 속 이미지 주소 두 개 → 이미지 두 장(물음표 붙은 주소, 마침표 뺌)', ie.length === 2 && ie[0][0] === 'https://img.example/a.png' && ie[1][0] === 'https://img.example/b.jpg?x=1' && ie.every(x => x[1] === 'no-referrer'), ie);
  await A.click('#feed .post .ie-media .pm-item[data-i="1"]');
  check('이미지를 누르면 크게 보기(2 / 2)', (await A.textContent('.lightbox .lb-count').catch(() => '')) === '2 / 2');
  await A.keyboard.press('Escape');
  await A.click(`${H} [data-cw-toggle]`);
  await A.fill(`${H} [name=cw]`, '깜짝 그림');
  await A.fill(`${H} textarea`, 'https://img.example/c.webp');
  await A.click(`${H} [type=submit]`);
  await A.waitForSelector('#feed .post .cw-box', { timeout: 8000 });
  await A.waitForTimeout(500);
  const cwst = await A.$eval('#feed .post', el => ({ ie: !!el.querySelector('.ie-media'), ex: el.querySelector('.pl-extras') ? el.querySelector('.pl-extras').hidden : 'none', txt: el.textContent.replace(/\s+/g, ' ').slice(0, 80) }));
  check('CW 글에서는 이미지 주소 그림도 함께 접힘', cwst.ie && cwst.ex === true, cwst);
  await A.click('#feed .post .cw-toggle');
  check('펼치면 함께 보임', await A.$eval('#feed .post', el => !el.querySelector('.pl-extras').hidden));
  await A.click(`${H} [data-cw-toggle]`);

  // 4) 끄기 → 상대 화면에서 바로 사라짐
  await A.goto(BASE + '#/more'); await A.waitForSelector('.menu-list [data-nav="plugins"]');
  await A.click('.menu-list [data-nav="plugins"]');
  await A.waitForSelector('[data-pl="poll"] [data-pl-on]', { timeout: 8000 });
  const codeCards = await A.$$eval('#pl-list .pl-card', els => els.map(e => e.dataset.pl + ':' + e.querySelector('.pl-kind').textContent));
  check('관리 화면에 코드형 세 개(배포에 포함됨, 지우기 단추 없음)', codeCards.join() === 'image-embed:코드형,link-preview:코드형,poll:코드형' && !(await A.$('[data-pl="poll"] [data-pl-del]')) && /권한: 외부 주소 접속\(network\)/.test(await A.textContent('[data-pl="link-preview"]')), codeCards);
  await A.uncheck('[data-pl="poll"] [data-pl-on]');
  await B.waitForFunction(() => !document.querySelector('#feed .post .poll'), null, { timeout: 8000 });
  check('끄면 상대 화면의 투표 칸이 바로 사라짐', !!(await B.$('#feed .post .lp-card')));
  await A.check('[data-pl="poll"] [data-pl-on]');
  await B.waitForSelector('#feed .post .poll', { timeout: 8000 });
  check('다시 켜면 돌아옴(표도 그대로)', /1명 투표/.test(await B.textContent('#feed .post .poll-foot')));

  check('CSP 위반 없음(묶음 스크립트·인라인 막대·그림)', csp.length === 0, csp);
  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
})().catch(e => { console.error(e); results.push(false); }).finally(() => {
  cleanPlugins();
  spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER });
  try { execSync('pkill -f "wrangler[ ]dev"'); } catch (e) { /* 이미 꺼짐 */ }
  const pass = results.filter(Boolean).length;
  console.log(`\n${pass}/${results.length} 통과`);
  process.exit(pass === results.length ? 0 : 1);
});
