// 휴대폰에서 키보드가 올라올 때의 일 양: 키보드 높이가 바뀔 때마다 화면 전체의 스타일을 다시 계산하지 않아야 함
// (페이지 맨 위에 변수를 두면 긴 타래에서 프레임마다 2천 개 넘는 요소를 다시 계산해 입력창이 버벅거림)
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-kb-cost.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = __dirname + '/shots';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(fn + ' ' + j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const LINE = '응접실 창가에 기대어 선 로타르는 한참 동안 말이 없었다. 빗줄기가 유리를 두드리는 소리만 방 안을 채웠다. ';

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#3b6ea5' });
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#a5662a' });
  const root = await api('apiCreatePost', tA, '타래 시작 ' + LINE, 0, 0, '');
  let last = root;
  for (let i = 0; i < 100; i++) last = await api('apiCreatePost', i % 2 ? tA : tB, `${i + 1}번째 ` + LINE.repeat(1 + (i % 3)), last.id, 0, '');
  for (let i = 0; i < 30; i++) await api('apiCreatePost', tA, `홈 글 ${i} ` + LINE, 0, 0, '');

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await b.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  // 화면 키보드 흉내: 보이는 영역 높이를 줄이고 브라우저처럼 resize·scroll 알림을 보냄
  await ctx.addInitScript(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const h = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(vv), 'height');
    let kb = 0;
    Object.defineProperty(vv, 'height', { configurable: true, get() { return h.get.call(this) - kb; } });
    window.__setKb = px => { kb = px; vv.dispatchEvent(new Event('resize')); };
    window.__vvScroll = () => vv.dispatchEvent(new Event('scroll'));
  });
  const P = await ctx.newPage();
  const errors = [];
  P.on('pageerror', e => errors.push(String(e)));
  await P.goto(BASE);
  await P.waitForSelector('#feed .post');
  const cdp = await ctx.newCDPSession(P);

  // 키보드가 0 → 300px로 올라오는 12단계(실제 키보드 애니메이션처럼)를 재현하고, 단계마다 다시 계산한 요소 수를 셈
  const sweep = async () => {
    await b.startTracing(P, { categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline'] });
    const ms = await P.evaluate(async () => {
      const t = [];
      for (let i = 1; i <= 12; i++) {
        await new Promise(r => requestAnimationFrame(r));
        const a = performance.now();
        window.__setKb(i * 25);
        void document.body.offsetHeight;
        t.push(performance.now() - a);
      }
      // 키보드가 열린 채로 화면을 스크롤하면 오는 같은 값 알림
      for (let i = 0; i < 5; i++) { window.__vvScroll(); void document.body.offsetHeight; }
      t.sort((x, y) => x - y);
      return { med: +t[6].toFixed(1), max: +t[11].toFixed(1) };
    });
    const tr = JSON.parse((await b.stopTracing()).toString());
    const counts = (tr.traceEvents || tr).filter(e => e.name === 'UpdateLayoutTree' && e.args && e.args.elementCount).map(e => e.args.elementCount);
    return { ms, maxEls: Math.max(0, ...counts), total: counts.reduce((a, x) => a + x, 0) };
  };

  // 1) 긴 타래
  await P.evaluate(id => { location.hash = '#/post/' + id; }, root.id);
  await P.waitForFunction(() => document.querySelectorAll('#thread-list .post').length >= 101 && document.querySelector('#thread-dock textarea'), null, { timeout: 20000 });
  await P.waitForTimeout(800);
  const nodes = await P.evaluate(() => document.getElementsByTagName('*').length);
  await P.focus('#thread-dock textarea');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const th = await sweep();
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  console.log(`  타래 요소 ${nodes}개, 키보드 한 단계: 가운데 ${th.ms.med}ms·가장 긴 ${th.ms.max}ms(CPU 4배 느리게), 다시 계산한 요소 최대 ${th.maxEls}개·모두 ${th.total}개`);
  check('긴 타래: 키보드 높이가 바뀌어도 화면 전체를 다시 계산하지 않음', nodes > 1500 && th.maxEls > 0 && th.maxEls < 300 && th.total < 12 * 300, { nodes, th });

  // 키보드가 열린 채로: 받침이 키보드 바로 위, 맨 아래로 내리면 마지막 글이 받침 위에 다 보임
  await P.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await P.waitForTimeout(300);
  const geo = await P.evaluate(() => {
    const dock = document.querySelector('#thread-dock').getBoundingClientRect();
    const posts = document.querySelectorAll('#thread-list .post'), lp = posts[posts.length - 1].getBoundingClientRect();
    return { dockTop: Math.round(dock.top), dockBottom: Math.round(dock.bottom), vh: window.innerHeight, lastBottom: Math.round(lp.bottom), rootKb: document.documentElement.style.getPropertyValue('--kb') };
  });
  check('키보드가 열리면 받침이 키보드 바로 위로', Math.abs(geo.dockBottom - (geo.vh - 300)) <= 1, geo);
  check('맨 아래로 내리면 마지막 글이 받침에 가리지 않음', geo.lastBottom <= geo.dockTop && geo.lastBottom > geo.dockTop - 120, geo);
  check('페이지 맨 위에는 키보드 변수를 두지 않음', geo.rootKb === '', geo);
  await P.screenshot({ path: SHOTS + '/kb-1-thread-open.png' });

  // 알림(토스트)도 받침·키보드 위에
  await P.evaluate(() => { const t = document.querySelector('#toast'); t.textContent = '시험 알림'; t.hidden = false; });
  const tg = await P.evaluate(() => ({ toast: Math.round(document.querySelector('#toast').getBoundingClientRect().bottom), dockTop: Math.round(document.querySelector('#thread-dock').getBoundingClientRect().top) }));
  check('키보드가 열려 있을 때 알림은 받침 위에', tg.toast <= tg.dockTop - 8 && tg.toast > tg.dockTop - 40, tg);
  await P.evaluate(() => { document.querySelector('#toast').hidden = true; });

  // 입력하다 줄이 늘어 받침이 커져도 화면 전체를 다시 계산하지 않음
  await P.evaluate(() => window.__setKb(0));
  await b.startTracing(P, { categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline'] });
  await P.fill('#thread-dock textarea', '첫 줄\n둘째 줄\n셋째 줄\n넷째 줄');
  await P.waitForTimeout(400);
  const tr2 = JSON.parse((await b.stopTracing()).toString());
  const grow = (tr2.traceEvents || tr2).filter(e => e.name === 'UpdateLayoutTree' && e.args && e.args.elementCount).map(e => e.args.elementCount);
  const dockVar = await P.evaluate(() => ({ tail: document.querySelector('#thread-tail').style.getPropertyValue('--dock-h'), dock: Math.ceil(document.querySelector('#thread-dock').getBoundingClientRect().height), root: document.documentElement.style.getPropertyValue('--dock-h') }));
  check('받침이 커지면 높이는 타래 끝에만 알림', dockVar.root === '' && dockVar.tail === dockVar.dock + 'px', dockVar);
  check('받침이 커져도 다시 계산하는 요소는 조금', grow.length > 0 && Math.max(...grow) < 300, grow);

  // 2) 홈의 새 글 창(키보드가 올라올 때)
  await P.fill('#thread-dock textarea', '');
  await P.evaluate(() => { location.hash = ''; });
  await P.goto(BASE);
  await P.waitForSelector('#feed .post');
  await P.waitForTimeout(500);
  await P.click('.tabbar [data-act="compose"]');
  await P.waitForSelector('#modal .composer textarea');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const hm = await sweep();
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  console.log(`  홈 새 글 창, 키보드 한 단계: 가운데 ${hm.ms.med}ms·가장 긴 ${hm.ms.max}ms, 다시 계산한 요소 최대 ${hm.maxEls}개`);
  check('홈 새 글 창: 키보드가 올라와도 화면 전체를 다시 계산하지 않음', hm.maxEls < 100, hm);
  await P.evaluate(() => window.__setKb(0));

  // 3) 다른 타래로 옮겨도 지금 받침 높이가 새 타래 끝에 들어감
  await P.keyboard.press('Escape');
  await P.evaluate(id => { location.hash = '#/post/' + id; }, root.id);
  await P.waitForSelector('#thread-dock textarea');
  await P.waitForTimeout(500);
  const again = await P.evaluate(() => ({ tail: document.querySelector('#thread-tail').style.getPropertyValue('--dock-h'), kb: document.querySelector('#thread-tail').style.getPropertyValue('--kb'), dock: Math.ceil(document.querySelector('#thread-dock').getBoundingClientRect().height) }));
  check('타래를 다시 열어도 받침 높이·키보드 값이 들어 있음', again.tail === again.dock + 'px' && again.kb === '0px', again);

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const pass = results.filter(Boolean).length;
  console.log(`${pass}/${results.length} 통과`);
  process.exit(pass === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
