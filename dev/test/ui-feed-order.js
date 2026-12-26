// 홈 타임라인 순서: 같은 타래 글은 모아서 오래된 글부터, 타래끼리는 가장 최근 글 순서
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-feed-order.js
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
  // 두 타래를 번갈아 씁니다: x1, x2, y1, x3, y2
  const x1 = await post(tA, '타래 X 첫 글');
  const x2 = await post(tB, '타래 X 둘째 글', x1);
  const y1 = await post(tB, '타래 Y 첫 글');
  const x3 = await post(tA, '타래 X 셋째 글', x2);
  const y2 = await post(tA, '타래 Y 둘째 글', y1);

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 1100, height: 900 } });
  await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const P = await ctx.newPage();
  P.on('pageerror', e => errors.push(String(e)));
  P.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
  await P.goto(BASE);
  await P.waitForSelector('#feed .post');
  await P.waitForTimeout(500);
  const order = () => P.$$eval('#feed > .post', els => els.map(el => +el.dataset.id));
  const lines = () => P.$$eval('#feed > .post', els => els.map(el => (el.classList.contains('ln-top') ? 't' : '') + (el.classList.contains('ln-bottom') ? 'b' : '')));

  // 1) 처음 모습: 가장 최근 글이 있는 타래 Y가 위, 각 타래 안은 오래된 글부터
  let o = await order();
  check('타래끼리는 가장 최근 글 순서(Y 다음 X)', JSON.stringify(o) === JSON.stringify([y1.id, y2.id, x1.id, x2.id, x3.id]), o);
  const l = await lines();
  check('답글로 이어진 글끼리 선이 이어짐(위 글→아래 글)', JSON.stringify(l) === JSON.stringify(['b', 't', 'b', 'tb', 't']), l);

  // 2) 상대가 X에 새 글을 쓰면 X 묶음이 맨 위로 오고, 새 글은 그 묶음 맨 아래
  const x4 = await post(tB, '타래 X 넷째 글', x3);
  await P.waitForFunction(id => !!document.querySelector(`#feed > .post[data-id="${id}"]`), x4.id, { timeout: 10000 });
  await P.waitForTimeout(300);
  o = await order();
  check('새 글이 온 타래가 맨 위, 새 글은 그 타래의 맨 아래', JSON.stringify(o) === JSON.stringify([x1.id, x2.id, x3.id, x4.id, y1.id, y2.id]), o);

  // 3) 내가 화면에서 새 타래를 쓰면 그 글이 맨 위
  await P.fill('.composer textarea', '타래 Z 첫 글');
  await P.click('.composer [type=submit]');
  await P.waitForFunction(() => /타래 Z 첫 글/.test(document.querySelector('#feed > .post') ? document.querySelector('#feed > .post').textContent : ''), null, { timeout: 10000 });
  await P.waitForTimeout(800);
  o = await order();
  check('새 타래는 맨 위(나머지 순서는 그대로)', o.length === 7 && JSON.stringify(o.slice(1)) === JSON.stringify([x1.id, x2.id, x3.id, x4.id, y1.id, y2.id]), o);

  // 4) 아래로 내려 읽는 중에 다른 타래 묶음이 맨 위로 올라와도, 보고 있던 글은 화면에서 그대로
  const fill = [];
  for (let i = 0; i < 10; i++) fill.push(await post(tA, '채움 글 ' + i + '\n' + '긴 줄 '.repeat(40)));
  await P.reload();
  await P.waitForSelector('#feed .post');
  await P.waitForTimeout(600);
  // 채움 글 하나를 화면 위쪽에 두고 읽는 중이라고 칩니다. 그사이 Y에 새 글이 와서 Y 묶음이 맨 위로 올라갑니다
  const mark = fill[2].id;
  await P.evaluate(id => { const el = document.querySelector(`#feed > .post[data-id="${id}"]`); window.scrollTo(0, window.scrollY + el.getBoundingClientRect().top - 300); }, mark);
  await P.waitForTimeout(300);
  const top = id => P.evaluate(id => document.querySelector(`#feed > .post[data-id="${id}"]`).getBoundingClientRect().top, id);
  const before = await top(mark);
  const y3 = await post(tB, '타래 Y 셋째 글', y2);
  await P.waitForFunction(id => !!document.querySelector(`#feed > .post[data-id="${id}"]`), y3.id, { timeout: 10000 });
  await P.waitForTimeout(400);
  const after = await top(mark);
  o = await order();
  check('Y 묶음이 맨 위로 올라감', o[0] === y1.id && o[1] === y2.id && o[2] === y3.id, o.slice(0, 4));
  check('읽던 글은 화면에서 제자리', Math.abs(after - before) <= 2, { before, after });

  // 5) 첫 쪽 밖에 첫 글이 있는 타래도 첫 글부터. 이전 글을 더 받아도 먼저 받은 글의 순서는 그대로(한 쪽에 40개)
  const w1 = await post(tA, '타래 W 첫 글');
  for (let i = 0; i < 42; i++) await post(tB, '혼자 글 ' + i);
  const w2 = await post(tA, '타래 W 둘째 글', w1);
  await P.evaluate(() => window.scrollTo(0, 0));
  await P.waitForTimeout(500);
  await P.reload();
  await P.waitForSelector('#feed .post');
  await P.waitForTimeout(600);
  const page1 = await order();
  check('첫 쪽 밖의 W 첫 글이 맨 위에', page1[0] === w1.id && page1[1] === w2.id, page1.slice(0, 3));
  await P.evaluate(() => window.scrollTo(0, 1e6));
  await P.waitForFunction(n => document.querySelectorAll('#feed > .post').length > n, page1.length, { timeout: 10000 });
  await P.waitForTimeout(300);
  o = await order();
  check('먼저 받은 글의 순서는 그대로', JSON.stringify(o.slice(0, page1.length)) === JSON.stringify(page1), { page1: page1.slice(0, 5), now: o.slice(0, 5) });
  check('W 첫 글은 한 번만', o.filter(x => x === w1.id).length === 1);

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error('CRASH', e); process.exit(1); });
