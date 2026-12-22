// 모바일 타래 화면: 글을 보면서 쓰는 입력창(받침) + 굵게·기울임 표시
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-mobile-dock.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = __dirname + '/shots';
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' });
  const lines = [
    [tA, '성문 앞에 섰다. 비가 그친 뒤의 돌길이 아직 **젖어 있었다.** @elena'],
    [tB, '그 앞에 엘레나가 서 있었다. 우산을 접으며 고개를 들었다. __설마 여기서 만날 줄은.__'],
    [tA, '“늦었군.” 로타르가 말했다. 목소리는 낮았지만 **분명히 화가 나 있었다.**'],
    [tB, '“길이 막혔어요.” 엘레나는 웃으며 대답했다. 거짓말이라는 건 둘 다 알고 있었다.'],
    [tA, '그는 대답 대신 성문 위를 올려다보았다. 깃발이 바람에 젖은 채로 늘어져 있었다. __오늘은 아무도 들어가지 못한다.__'],
    [tB, '“들어갈 생각이었어요?” 엘레나가 물었다. 손끝으로 우산 손잡이를 돌리면서.'],
    [tA, '“아니.” 로타르는 짧게 말했다. “기다릴 생각이었다. 너를.”'],
  ];
  let last = null, root = null;
  for (const [t, txt] of lines) { last = await api('apiCreatePost', t, txt, last ? last.id : 0, 0, ''); if (!root) root = last; }

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const m = await b.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, colorScheme: 'light' });
  await m.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  // 화면 키보드 흉내: 보이는 영역(visualViewport) 높이를 줄이고 브라우저처럼 resize 알림을 보냄
  await m.addInitScript(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const h = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(vv), 'height');
    let kb = 0;
    Object.defineProperty(vv, 'height', { configurable: true, get() { return h.get.call(this) - kb; } });
    window.__setKb = px => { kb = px; vv.dispatchEvent(new Event('resize')); };
  });
  const M = await m.newPage();
  M.on('pageerror', e => errors.push(String(e)));
  // 스크립트 오류와 보안 헤더(CSP) 위반은 잡고, 이 시험 환경에서 바깥 글꼴을 못 받는 네트워크 오류는 뺍니다
  M.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
  await M.goto(BASE + '#/post/' + root.id);
  await M.waitForSelector('#thread-list .post'); await M.waitForSelector('#thread-dock textarea'); await M.waitForTimeout(700);

  const geo = () => M.evaluate(() => {
    const dock = document.querySelector('#thread-dock'), ta = dock.querySelector('textarea'), tab = document.querySelector('.tabbar');
    const r = dock.getBoundingClientRect();
    const posts = [...document.querySelectorAll('#thread-list .post')];
    return {
      vh: window.innerHeight, dockTop: r.top, dockBottom: r.bottom, dockPos: getComputedStyle(dock).position,
      taH: ta.getBoundingClientRect().height, taScroll: ta.scrollHeight, tabShown: tab ? getComputedStyle(tab).display !== 'none' : false,
      lastPostBottom: posts.length ? posts[posts.length - 1].getBoundingClientRect().bottom : 0,
      grow: dock.querySelector('[data-grow]') ? { label: dock.querySelector('[data-grow]').getAttribute('aria-label'), pressed: dock.querySelector('[data-grow]').getAttribute('aria-pressed') } : null,
      lineH: parseFloat(getComputedStyle(ta).lineHeight),
    };
  });

  // 1) 처음 모습: 아래 탭 없이 입력창이 화면 맨 아래에, 두 줄 높이
  let g = await geo();
  check('모바일 타래 화면에서는 아래 탭을 숨김', !g.tabShown);
  check('입력창 받침이 화면 맨 아래에 붙어 있음', g.dockPos === 'fixed' && Math.abs(g.dockBottom - g.vh) <= 1, g);
  check('입력칸은 두 줄 높이', g.taH >= g.lineH * 1.8 && g.taH <= g.lineH * 2 + 14, g);
  check('[크게 보기] 단추가 보임', g.grow && g.grow.label === '크게 보기' && g.grow.pressed === 'false', g);
  await M.screenshot({ path: SHOTS + '/dock-1-thread.png' });

  // 2) 글이 받침에 가리지 않음(맨 아래로 내렸을 때 마지막 글이 받침 위에서 끝남)
  await M.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await M.waitForTimeout(200);
  g = await geo();
  check('맨 아래로 내리면 마지막 글이 입력창에 가리지 않음', g.lastPostBottom <= g.dockTop + 1, g);

  // 3) 여러 줄 써도 두 줄 높이를 지키고 안에서 넘겨 봄
  const ta = await M.$('#thread-dock textarea');
  await ta.click();
  await M.keyboard.type('“그럼 기다린 보람이 있네요.” 엘레나는 우산을 다시 폈다.');
  for (let i = 0; i < 4; i++) { await M.keyboard.press('Shift+Enter'); await M.keyboard.type('줄 ' + (i + 2) + ' — 빗소리가 다시 커지기 시작했다.'); }
  await M.waitForTimeout(150);
  g = await geo();
  check('여러 줄을 써도 입력칸은 두 줄 높이(안에서 넘겨 봄)', g.taH <= g.lineH * 2 + 14 && g.taScroll > g.taH + 10, g);
  await M.screenshot({ path: SHOTS + '/dock-2-typing.png' });

  // 4) 크게 보기 → 입력칸이 커지고, 위에 앞 글이 조금 보임
  await M.click('#thread-dock [data-grow]');
  await M.waitForTimeout(200);
  g = await geo();
  check('[크게 보기]를 누르면 입력칸이 화면의 절반 넘게 커짐', g.taH >= g.vh * 0.5, g);
  check('단추가 [작게 보기]로 바뀜', g.grow.label === '작게 보기' && g.grow.pressed === 'true', g.grow);
  check('커져도 위쪽에 앞 글이 보일 자리가 남음', g.dockTop >= 120, g);
  check('커진 뒤에도 입력칸에 그대로 쓰고 있음(포커스 유지)', await M.evaluate(() => document.activeElement && document.activeElement.name === 'content'));
  await M.screenshot({ path: SHOTS + '/dock-3-big.png' });

  // 5) 키보드가 열린 상황(보이는 영역이 줄어듦)을 흉내 내면 받침이 그 위로 올라감
  await M.focus('#thread-dock textarea');
  await M.evaluate(() => window.__setKb(300));
  await M.waitForTimeout(150);
  g = await geo();
  const vars = await M.evaluate(() => ({ root: document.documentElement.style.getPropertyValue('--kb'), tail: document.querySelector('#thread-tail').style.getPropertyValue('--kb'), vvh: document.querySelector('#thread-tail').style.getPropertyValue('--vvh'), cls: document.documentElement.classList.contains('kb-open') }));
  check('키보드 높이는 타래 끝에만(페이지 맨 위에는 두지 않음)', vars.root === '' && vars.tail === '300px' && vars.vvh === (780 - 300) + 'px' && vars.cls, vars);
  check('키보드가 열리면 받침이 키보드 바로 위로', Math.abs(g.dockBottom - (g.vh - 300)) <= 1, g);
  check('키보드가 열려 있을 때 크게 보기 높이는 보이는 영역 기준', g.taH <= 480 * 0.55 + 2 && g.taH >= 160, g);
  await M.screenshot({ path: SHOTS + '/dock-4-keyboard.png' });
  // 닫히는 도중의 값이 남아 있어도, 입력칸에서 나오면 바닥으로
  await M.evaluate(() => { window.__setKb(78); document.activeElement.blur(); });
  await M.waitForTimeout(600);
  g = await geo();
  check('입력 중이 아니면 보이는 높이가 달라도 받침은 화면 바닥에', Math.abs(g.dockBottom - g.vh) <= 1, g);
  await M.evaluate(() => window.__setKb(0));

  // 6) 보내면 다시 두 줄로, 새 글이 타래 끝에
  await M.click('#thread-dock button[type=submit]');
  await M.waitForFunction(() => [...document.querySelectorAll('#thread-list .post')].some(p => /기다린 보람/.test(p.textContent)), null, { timeout: 8000 });
  await M.waitForTimeout(600);
  g = await geo();
  check('보내면 입력칸이 다시 두 줄로', g.taH <= g.lineH * 2 + 14 && g.grow.label === '크게 보기', g);
  check('입력칸이 비워짐', (await M.$eval('#thread-dock textarea', el => el.value)) === '');

  // 7) 굵게·기울임
  const em = await M.evaluate(() => {
    const t = [...document.querySelectorAll('#thread-list .post-text')].map(e => e.innerHTML).join('\n');
    return { strong: (t.match(/<strong>[^<]*<\/strong>/g) || []), em: (t.match(/<em>[^<]*<\/em>/g) || []), raw: /\*\*|__/.test(document.querySelector('#thread-list').textContent) };
  });
  check('**굵게** 가 굵은 글씨로', em.strong.includes('<strong>젖어 있었다.</strong>') && em.strong.includes('<strong>분명히 화가 나 있었다.</strong>'), em);
  check('__기울임__ 이 기울임 글씨로', em.em.includes('<em>설마 여기서 만날 줄은.</em>') && em.em.length === 2, em);
  check('표시 기호(** __)는 화면에 남지 않음', !em.raw);
  await M.evaluate(() => window.scrollTo(0, 0));
  await M.waitForTimeout(200);
  await M.screenshot({ path: SHOTS + '/dock-5-markdown.png' });

  // 8) 다른 화면으로 가면 아래 탭이 다시 보임
  await M.click('.topbar .back');
  await M.waitForTimeout(500);
  check('타래에서 나가면 아래 탭이 다시 보임', await M.evaluate(() => getComputedStyle(document.querySelector('.tabbar')).display !== 'none'));
  check('모바일 화면 오류 없음', errors.length === 0, errors);
  await m.close();

  // 9) 어두운 화면 캡처
  const dk = await b.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });
  await dk.addInitScript(t => localStorage.setItem('rp.token', t), tB);
  const D = await dk.newPage();
  await D.goto(BASE + '#/post/' + root.id); await D.waitForSelector('#thread-dock textarea'); await D.waitForTimeout(700);
  await D.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await D.waitForTimeout(200);
  await D.click('#thread-dock [data-grow]'); await D.keyboard.type('“가요.” 엘레나가 먼저 걸음을 뗐다. **이번엔 제가 앞장설게요.**'); await D.waitForTimeout(200);
  await D.screenshot({ path: SHOTS + '/dock-6-dark-big.png' });
  await dk.close();

  // 10) PC 화면은 그대로(맨 끝에 입력창, 크게 보기 단추 없음)
  const pc = await b.newContext({ viewport: { width: 1100, height: 760 } });
  await pc.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const P = await pc.newPage();
  await P.goto(BASE + '#/post/' + root.id); await P.waitForSelector('#thread-dock textarea'); await P.waitForTimeout(500);
  const pcg = await P.evaluate(() => ({ pos: getComputedStyle(document.querySelector('#thread-dock')).position, grow: getComputedStyle(document.querySelector('#thread-dock [data-grow]')).display }));
  check('PC에서는 입력창이 지금처럼 타래 맨 끝(고정 아님), 크게 보기 단추 없음', pcg.pos === 'static' && pcg.grow === 'none', pcg);
  await pc.close();

  await b.close();
  const pass = results.filter(Boolean).length;
  console.log(`${pass}/${results.length} 통과`);
  process.exit(pass === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
