// 홈에서 긴 타래 접기: 한 타래의 글이 4개 이상 이어지면 첫 글과 마지막 두 글만 두고 가운데를 접습니다
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-feed-fold.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const post = (t, txt, reply) => api('apiCreatePost', t, txt, reply ? reply.id : 0, 0, '');

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  // 타래 U: 3개(접지 않음), 홀로 글 V, 타래 T: 6개(가운데 3개 접힘)
  const u1 = await post(tA, '타래 U 첫 글');
  const u2 = await post(tB, '타래 U 둘째 글', u1);
  const u3 = await post(tA, '타래 U 셋째 글', u2);
  const v1 = await post(tB, '홀로 쓴 글 V');
  const T = [await post(tA, '타래 T 1')];
  for (let i = 2; i <= 6; i++) T.push(await post(i % 2 ? tA : tB, '타래 T ' + i, T[T.length - 1]));

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 1100, height: 900 } });
  await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const P = await ctx.newPage();
  P.on('pageerror', e => errors.push(String(e)));
  P.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
  await P.goto(BASE);
  await P.waitForSelector('#feed .post');
  await P.waitForTimeout(600);

  // 화면에 보이는 차례(접힌 줄은 F, 숨은 글은 빠짐)
  const seen = () => P.$$eval('#feed > .post, #feed > .feed-fold', els => els.filter(el => el.offsetParent !== null).map(el => el.classList.contains('feed-fold') ? 'F' + el.textContent.match(/\d+/)[0] : +el.dataset.id));
  const ids = a => a.map(p => p.id);
  let s = await seen();
  check('긴 타래는 첫 글 · 접힌 줄 · 마지막 두 글', JSON.stringify(s) === JSON.stringify([T[0].id, 'F3', T[4].id, T[5].id, v1.id, ...ids([u1, u2, u3])]), s);
  const fold = await P.$eval('#feed > .feed-fold', el => ({ text: el.textContent.trim(), tag: el.tagName, prev: el.previousElementSibling.dataset.id, next: el.nextElementSibling.dataset.id }));
  check('접힌 줄 문구', fold.text === '이어진 글 3개 더 보기', fold);
  check('접힌 줄은 단추이고, 드러난 다음 글 바로 앞에 있음', fold.tag === 'BUTTON' && +fold.next === T[4].id && +fold.prev === T[3].id, fold);
  check('3개짜리 타래는 접지 않음', (await P.$$('#feed > .feed-fold')).length === 1);
  const ln = await P.$$eval('#feed > .post', els => Object.fromEntries(els.filter(el => el.offsetParent !== null).map(el => [el.dataset.id, (el.classList.contains('ln-top') ? 't' : '') + (el.classList.contains('ln-bottom') ? 'b' : '')])));
  check('접힌 줄 위아래로 타래 선이 이어짐', ln[T[0].id] === 'b' && ln[T[4].id] === 'tb' && ln[T[5].id] === 't', ln);
  const contTop = await P.$eval(`#feed > .post[data-id="${T[4].id}"]`, el => ({ cont: el.classList.contains('th-cont'), border: getComputedStyle(el).borderTopWidth }));
  check('접힌 줄 다음 글: 같은 타래로 이어짐(구분선 없음)', contTop.cont && contTop.border === '0px', contTop);

  // 줄 가운데가 프로필 사진 가운데와 맞는지(화면 폭마다)
  const align = () => P.evaluate(() => {
    const f = document.querySelector('#feed > .feed-fold');
    const av = document.querySelector('#feed > .post:not(.fold-hid) .post-av');
    const fr = f.getBoundingClientRect(), ar = av.getBoundingClientRect();
    const lineX = fr.left + parseFloat(getComputedStyle(f).paddingLeft) + parseFloat(getComputedStyle(f).gridTemplateColumns) / 2;
    return { lineX, avX: ar.left + ar.width / 2, h: fr.height };
  });
  let a = await align();
  check('점선이 프로필 사진 가운데 줄에 놓임(넓은 화면)', Math.abs(a.lineX - a.avX) < 1.5 && a.h >= 34, a);
  await P.screenshot({ path: 'shots/feed-fold-desktop.png', clip: { x: 275, y: 0, width: 620, height: 900 } });

  // 새 답글이 오면 접힌 수가 늘고 새 글이 맨 아래에
  T.push(await post(tB, '타래 T 7', T[5]));
  await P.waitForFunction(id => !!document.querySelector(`#feed > .post[data-id="${id}"]`), T[6].id, { timeout: 10000 });
  await P.waitForTimeout(400);
  s = await seen();
  check('새 답글: 접힌 수가 4개로, 마지막 두 글은 6·7', JSON.stringify(s.slice(0, 4)) === JSON.stringify([T[0].id, 'F4', T[5].id, T[6].id]), s);

  // 펼치기
  await P.click('#feed > .feed-fold');
  await P.waitForTimeout(200);
  s = await seen();
  check('누르면 가운데가 모두 펼쳐지고 접힌 줄이 사라짐', JSON.stringify(s.slice(0, 7)) === JSON.stringify(ids(T)) && !s.some(x => typeof x === 'string'), s);
  const focus = await P.evaluate(() => { const el = document.activeElement; const p = el && el.closest('.post'); return p ? +p.dataset.id : null; });
  check('초점은 처음 드러난 글로', focus === T[1].id, focus);
  const ln2 = await P.$$eval('#feed > .post', els => els.slice(0, 7).map(el => (el.classList.contains('ln-top') ? 't' : '') + (el.classList.contains('ln-bottom') ? 'b' : '')));
  check('펼친 뒤 타래 선은 글마다 이어짐', JSON.stringify(ln2) === JSON.stringify(['b', 'tb', 'tb', 'tb', 'tb', 'tb', 't']), ln2);

  // 펼친 타래는 새 글이 와도 펼친 채로
  T.push(await post(tA, '타래 T 8', T[6]));
  await P.waitForFunction(id => !!document.querySelector(`#feed > .post[data-id="${id}"]`), T[7].id, { timeout: 10000 });
  await P.waitForTimeout(400);
  s = await seen();
  check('펼친 타래는 새 글이 와도 펼친 채로', JSON.stringify(s.slice(0, 8)) === JSON.stringify(ids(T)) && !s.some(x => typeof x === 'string'), s);

  // 다른 화면을 다녀와도 펼친 채로, 새로 불러오면 다시 접힘
  await P.evaluate(() => { location.hash = '#/archive'; });
  await P.waitForTimeout(400);
  await P.evaluate(() => { location.hash = '#/'; });
  await P.waitForSelector('#feed .post');
  await P.waitForTimeout(500);
  check('다른 화면을 다녀와도 펼친 채로', (await P.$$('#feed > .feed-fold')).length === 0);
  await P.reload();
  await P.waitForSelector('#feed .post');
  await P.waitForTimeout(600);
  s = await seen();
  check('새로 불러오면 다시 접힘(첫 글 · 접힌 5개 · 7 · 8)', JSON.stringify(s.slice(0, 4)) === JSON.stringify([T[0].id, 'F5', T[6].id, T[7].id]), s);

  // 타래 화면·프로필에서는 접지 않음
  await P.evaluate(id => { location.hash = '#/post/' + id; }, T[0].id);
  await P.waitForFunction(n => document.querySelectorAll('#thread-list > .post').length >= n, T.length, { timeout: 10000 });
  check('타래 화면은 접지 않음', (await P.$$('.feed-fold')).length === 0 && (await P.$$('#thread-list > .post.fold-hid')).length === 0);
  const me = await P.evaluate(() => JSON.parse(localStorage.getItem('rp.snap') || 'null'));
  const uidA = (await api('apiBootstrap', tA, {})).me.id;
  await P.evaluate(id => { location.hash = '#/user/' + id; }, uidA);
  await P.waitForSelector('#plist .post');
  await P.waitForTimeout(400);
  check('프로필 글 목록은 접지 않음', (await P.$$('.feed-fold')).length === 0);

  // 휴대폰 폭
  const M = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await M.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const PM = await M.newPage();
  PM.on('pageerror', e => errors.push(String(e)));
  await PM.goto(BASE);
  await PM.waitForSelector('#feed .post');
  await PM.waitForTimeout(600);
  const am = await PM.evaluate(() => {
    const f = document.querySelector('#feed > .feed-fold');
    const av = document.querySelector('#feed > .post:not(.fold-hid) .post-av');
    const fr = f.getBoundingClientRect(), ar = av.getBoundingClientRect();
    const lineX = fr.left + parseFloat(getComputedStyle(f).paddingLeft) + parseFloat(getComputedStyle(f).gridTemplateColumns) / 2;
    return { lineX, avX: ar.left + ar.width / 2, over: document.documentElement.scrollWidth > innerWidth };
  });
  check('휴대폰: 점선이 프로필 사진 가운데 줄에 놓이고 가로로 넘치지 않음', Math.abs(am.lineX - am.avX) < 1.5 && !am.over, am);
  await PM.screenshot({ path: 'shots/feed-fold-mobile.png' });

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
