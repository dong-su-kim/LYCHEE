// 브라우저로: 가져오기 화면의 [올릴 이름]에서 NPC를 골라 가져오기(GitHub판)
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-import-npc.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = process.env.SHOTS || '';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const U = 'https://rp.social/users/member';
const PUB = 'https://www.w3.org/ns/activitystreams#Public';
const outbox = { orderedItems: [1, 2, 3].map(n => ({ type: 'Create', actor: U, object: { id: U + '/statuses/' + n, type: 'Note', published: `2023-01-0${n}T10:00:00Z`, to: [PUB], cc: [], content: `<p>가져온 글 ${n}</p>`, inReplyTo: n > 1 ? U + '/statuses/' + (n - 1) : null } })) };
const actor = { id: U, preferredUsername: 'member', name: '계정 이름', summary: '' };
const files = [['outbox.json', outbox], ['actor.json', actor]].map(([name, o]) => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(o)) }));

(async () => {
  const tA = await signup('member1', 'pw-member-1'), tB = await signup('member2', 'pw-member-2');
  await api('apiSaveAu', tA, { name: '구분 1' });
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const open = async (vp, scale) => {
    const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: scale || 1 });
    await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
    const P = await ctx.newPage();
    P.on('pageerror', e => errors.push(String(e)));
    P.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await P.goto(BASE + '#/import');
    await P.waitForSelector('#imp-file', { state: 'attached' });
    await P.setInputFiles('#imp-file', files);
    await P.waitForSelector('#imp-form');
    return P;
  };
  const P = await open({ width: 1100, height: 1300 }, 2);
  check('처음에는 내 이름', await P.$eval('#imp-form [name=npc]', s => s.value === '0' && /@member1/.test(s.selectedOptions[0].textContent)) && await P.$eval('.imp-npc', e => e.hidden));
  // 1) 그 자리에서 구분 전용 NPC 만들기
  await P.click('[data-imp-npc-new]');
  await P.fill('#npc-form [name=name]', 'NPC 1');
  await P.selectOption('#npc-form [name=au]', { label: '구분 1' });
  await P.click('#npc-form [type=submit]');
  await P.waitForSelector('.imp-npc:not([hidden])');
  const st = () => P.evaluate(() => { const f = document.querySelector('#imp-form').elements; return { npc: f.npc.selectedOptions[0].textContent, au: f.au.selectedOptions[0].textContent, prof: f.profile.disabled, move: f.npcMove.checked, prev: document.querySelector('#imp-preview').textContent }; });
  let s = await st();
  check('만든 NPC가 골라지고 구분도 맞춰짐', /NPC 1/.test(s.npc) && s.au === '구분 1' && s.prof && !s.move, s);
  check('미리보기도 NPC 이름으로', /NPC 1/.test(s.prev) && !/member1/.test(s.prev), s.prev);
  if (SHOTS) await P.locator('#imp-form').screenshot({ path: SHOTS + '/가져오기-올릴-이름.png' });
  // 2) 구분을 바꾸면 내 이름으로
  await P.selectOption('#imp-form [name=au]', '0');
  s = await st();
  check('쓸 수 없는 구분이면 내 이름으로 되돌림', /내 이름/.test(s.npc) && !s.prof, s);
  // 3) 내 이름으로 먼저 가져온 뒤 NPC로 바꾸기
  const run = async () => { await P.click('#imp-go'); await P.waitForFunction(() => /가져왔습니다|오류|없습니다/.test(document.querySelector('#imp-result').textContent), null, { timeout: 20000 }); return P.textContent('#imp-result'); };
  let t = await run();
  check('내 이름으로 3개', /새로 3개/.test(t), t);
  await api('apiSaveNpc', tB, { name: 'NPC 2' });
  await P.close();
  const Q = await open({ width: 390, height: 844 });
  await Q.selectOption('#imp-form [name=npc]', { label: 'NPC 2 (NPC)' });
  check('휴대폰 너비에서 넘치지 않음', await Q.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await Q.check('#imp-form [name=npcMove]');
  if (SHOTS) await Q.locator('#imp-form').screenshot({ path: SHOTS + '/phone.png' });
  await Q.click('#imp-go');
  await Q.waitForFunction(() => /가져왔습니다/.test(document.querySelector('#imp-result').textContent), null, { timeout: 20000 });
  t = await Q.textContent('#imp-result');
  check('이미 가져온 글 3개를 NPC로', /이미 가져온 글 3개를 NPC로 변경/.test(t), t);
  await Q.click('#imp-result [data-nav=home]');
  await Q.waitForSelector('#feed .post');
  const home = await Q.textContent('#feed');
  check('홈에 NPC 이름으로 보임', /NPC 2/.test(home) && /가져온 글 1/.test(home), home.slice(0, 300));
  const tl = await api('apiTimeline', tB, 0);
  check('상대에게도 NPC 글', tl.posts.length === 3 && tl.posts.every(p => p.npc && !p.npc.mine && !p.sourceUri), tl.posts);
  check('화면 오류 없음', !errors.length, errors);
  await b.close();
  console.log(results.filter(Boolean).length + ' / ' + results.length);
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
