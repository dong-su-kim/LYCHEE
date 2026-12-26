// 홈의 타래는 늘 첫 글부터: 첫 쪽 경계에 걸린 타래, 옛 타래에 온 새 글, 구분 탭에서 고친 옛 글
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-feed-heads.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  const name = {};
  const post = async (t, label, reply) => { const p = await api('apiCreatePost', t, label, reply || 0, 0, ''); name[p.id] = label; return p.id; };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // 옛 타래 O(5개), 타래 T(8개 중 앞 5개는 첫 쪽 밖), 혼자 글 45개
  const O = [], T = [];
  for (let i = 1; i <= 5; i++) O.push(await post(tA, 'O' + i, O[O.length - 1]));
  for (let i = 1; i <= 5; i++) T.push(await post(tA, 'T' + i, T[T.length - 1]));
  for (let i = 0; i < 45; i++) await api('apiCreatePost', tA, '혼자 ' + i, 0, 0, '');
  for (let i = 6; i <= 8; i++) T.push(await post(tA, 'T' + i, T[T.length - 1]));
  await api('apiSaveAu', tA, { name: '구분 하나' });

  const tl = await api('apiTimeline', tA, 0);
  check('서버: 첫 글이 목록에 없는 타래의 첫 글과 글 수', tl.heads.length === 1 && tl.heads[0].post.id === T[0] && tl.heads[0].n === 8, tl.heads);

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const open = async au => {
    const ctx = await b.newContext({ viewport: { width: 1100, height: 900 } });
    await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
    const P = await ctx.newPage();
    P.on('pageerror', e => errors.push(String(e)));
    P.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
    await P.goto(BASE);
    await P.waitForSelector('#feed .post');
    if (au) await P.click(`[data-act="home-au"][data-au="${au}"]`);
    await P.waitForTimeout(700);
    return P;
  };
  // 이름 붙인 글과 접힌 줄(F + 글 수)이 보이는 차례
  const seen = P => P.$$eval('#feed > .post, #feed > .feed-fold', (els, name) => els.filter(el => el.offsetParent && (el.classList.contains('feed-fold') || name[el.dataset.id]))
    .map(el => (el.classList.contains('feed-fold') ? 'F' + el.textContent.match(/\d+/)[0] : name[el.dataset.id])), name);
  const total = P => P.$$eval('#feed > .post', els => els.length);
  const until = (P, id) => P.waitForFunction(id => !!document.querySelector(`#feed > .post[data-id="${id}"]`), id, { timeout: 10000 });
  const toEnd = async P => { for (let i = 0; i < 6; i++) { await P.evaluate(() => window.scrollTo(0, 1e6)); await P.waitForTimeout(500); } };

  const all = await open(), tab = await open('0');
  const want = ['T1', 'F5', 'T7', 'T8'];
  check('첫 쪽 경계에 걸린 타래도 첫 글부터(전체)', same(await seen(all), want), await seen(all));
  check('첫 쪽 경계에 걸린 타래도 첫 글부터(구분 탭)', same(await seen(tab), want), await seen(tab));

  // 받아 두지 않은 옛 글을 고치거나 마음을 찍어도 목록에 끼지 않음
  await api('apiEditPost', tA, T[2], 'T3 고침', '', null);
  await api('apiLike', tB, T[1], true);
  await api('apiEditPost', tA, O[2], 'O3 고침', '', null);
  await tab.waitForTimeout(3500);
  check('옛 글을 고치거나 마음을 찍어도 그대로(전체)', same(await seen(all), want), await seen(all));
  check('옛 글을 고치거나 마음을 찍어도 그대로(구분 탭)', same(await seen(tab), want) && (await total(tab)) === 41, [await seen(tab), await total(tab)]);

  // 옛 타래에 새 글이 오면 첫 글과 함께 맨 위로
  const o6 = await post(tB, 'O6', O[4]);
  await Promise.all([until(all, o6), until(tab, o6)]);
  await all.waitForTimeout(500);
  const want2 = ['O1', 'F4', 'O6', ...want];
  check('옛 타래에 새 글이 오면 첫 글부터(전체)', same(await seen(all), want2), await seen(all));
  check('옛 타래에 새 글이 오면 첫 글부터(구분 탭)', same(await seen(tab), want2), await seen(tab));

  // 받지 않은 가운데 펼치기
  await all.click('#feed > .feed-fold');
  await all.waitForFunction(id => !!document.querySelector(`#feed > .post[data-id="${id}"]`), O[1], { timeout: 10000 });
  await all.waitForTimeout(300);
  check('접힌 줄을 누르면 받지 않은 글까지 펼쳐짐', same((await seen(all)).slice(0, 7), ['O1', 'O2', 'O3', 'O4', 'O5', 'O6', 'T1']), await seen(all));
  check('초점은 처음 드러난 글로', await all.evaluate(() => { const p = document.activeElement && document.activeElement.closest('.post'); return p ? +p.dataset.id : 0; }) === O[1]);

  // 끝까지 받으면 빠진 글 없이, 타래마다 한 묶음
  await toEnd(tab);
  check('끝까지 받아도 타래는 한 묶음, 첫 글부터', same(await seen(tab), ['O1', 'F3', 'O5', 'O6', ...want]), await seen(tab));
  check('빠진 글 없음', (await total(tab)) === 59, await total(tab));
  await toEnd(all);
  check('전체 목록도 빠진 글 없음', (await total(all)) === 59, await total(all));

  // 다시 열면(저장해 둔 화면 포함) 같은 모습
  const again = await open();
  await again.reload();
  await again.waitForSelector('#feed .post');
  await again.waitForTimeout(800);
  check('다시 열어도 첫 글부터', same(await seen(again), want2), await seen(again));

  // 첫 글을 지우면 남은 글 중 먼저 쓴 글부터
  await api('apiDeletePost', tA, T[0]);
  await again.reload();
  await again.waitForSelector('#feed .post');
  await again.waitForTimeout(1200);
  check('첫 글을 지우면 그다음 글부터', same((await seen(again)).slice(-4), ['T2', 'F4', 'T7', 'T8']), await seen(again));

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
