// 리치 lite 화면: 마음 · 답하지 않은 멘션 · NPC · 장소·날짜 · 예약 글 · 보관함 글의 마음
// node server.js 를 띄운 뒤: MODE=gas node test-story-ui.js (또는 MODE=static)
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const BASE = 'http://localhost:8787/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'run/' + fn, { method: 'POST', body: JSON.stringify(args) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.message); return j.value; });
const signup = async (handle, pw) => (await api('apiSignup', { handle, password: pw, invite: 'lychee-test-invite-2026' })).token;

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  const meA = (await api('apiBootstrap', tA, {})).me.id;
  const root = await api('apiCreatePost', tB, '성문 앞에서 기다린다.', 0, 0, '');

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const open = async tok => {
    const ctx = await b.newContext({ viewport: { width: 1100, height: 900 } });
    await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tok);
    const P = await ctx.newPage();
    P.on('pageerror', e => errors.push(String(e)));
    P.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
    await P.goto(BASE);
    await P.waitForSelector('#feed .post');
    await P.waitForTimeout(400);
    return P;
  };
  const P = await open(tA);
  const Q = await open(tB);

  // 1) 마음
  const likeSel = id => `#feed .post[data-id="${id}"] [data-act="like"]`;
  check('글마다 마음 버튼', !!(await P.$(likeSel(root.id))));
  await P.click(likeSel(root.id));
  await P.waitForFunction(s => (document.querySelector(s) || {}).getAttribute && document.querySelector(s).getAttribute('aria-pressed') === 'true', likeSel(root.id));
  check('누르면 찍힘(수 1)', (await P.textContent(likeSel(root.id))).trim() === '1');
  await Q.waitForFunction(s => /1/.test((document.querySelector(s) || {}).textContent || ''), likeSel(root.id), { timeout: 15000 }).catch(() => {});
  check('상대 화면에도 마음 수', (await Q.textContent(likeSel(root.id))).trim() === '1' && /lothar/.test(await Q.getAttribute(likeSel(root.id), 'title') || ''));

  // 2) 답하지 않은 멘션
  const m1 = await api('apiCreatePost', tB, '@lothar 대답해 줘', 0, 0, '');
  const m2 = await api('apiCreatePost', tB, '@lothar 두 번째 부름', 0, 0, '');
  await P.waitForFunction(id => !!document.querySelector(`#feed .post[data-id="${id}"]`), m2.id, { timeout: 15000 });
  await P.click('.rail .nav[data-nav="notifs"]');
  await P.waitForSelector('.notif-tabs [data-tab="todo"]');
  await P.waitForFunction(() => document.querySelector('#todo-n').textContent === '2', null, { timeout: 10000 }).catch(() => {});
  check('알림창에 [답하지 않은 멘션 2] 탭', (await P.textContent('#todo-n')) === '2');
  await P.click('.notif-tabs [data-tab="todo"]');
  await P.waitForSelector('#qlist .post');
  await P.click(`#qlist .post[data-id="${m1.id}"] [data-act="todo-done"]`);
  await P.waitForTimeout(500);
  check('×: 대기열에서 빠지고 수 1', (await P.textContent('#todo-n')) === '1' && !(await P.$(`#qlist .post[data-id="${m1.id}"]`)));
  await P.click(`#qlist .post[data-id="${m2.id}"] [data-act="like"]`);
  await P.waitForTimeout(500);
  check('대기열에서 마음을 찍으면 빠짐', (await P.textContent('#todo-n')) === '' && (await api('apiUnanswered', tA, 0)).total === 0);
  await P.click('.notif-tabs [data-tab="all"]');
  await P.click('.rail .nav[data-nav="home"]');

  // 3) NPC
  await P.click('.rail .nav[data-nav="aus"]');
  await P.waitForSelector('#npc-sec');
  await P.click('#npc-sec [data-act="npc-new"]');
  await P.waitForSelector('#npc-form');
  await P.fill('#npc-form [name=name]', '집사 한스');
  await P.fill('#npc-form [name=handle]', 'hans');
  await P.fill('#npc-form [name=bio]', '라우에 가의 늙은 집사');
  await P.click('#npc-form [type=submit]');
  await P.waitForSelector('#npc-sec .npc-row');
  check('구분 화면에서 NPC 만들기', /집사 한스/.test(await P.textContent('#npc-sec .npc-list')) && /@hans/.test(await P.textContent('#npc-sec .npc-list')));
  await P.click('.rail .nav[data-nav="home"]');
  await P.waitForSelector('.home-composer [data-npc-toggle]');
  await P.click('.home-composer [data-npc-toggle]');
  await P.waitForSelector('.npc-menu');
  await P.click('.npc-menu [data-npc-opt]:not([data-npc-opt="me"])');
  await P.waitForSelector('.home-composer .npc-pick:not([hidden])');
  await P.fill('.home-composer textarea', '도련님, 손님이 오셨습니다.');
  await P.click('.home-composer [type=submit]');
  await P.waitForFunction(() => [...document.querySelectorAll('#feed > .post')].some(e => /손님이 오셨습니다/.test(e.textContent) && !e.classList.contains('pending')), null, { timeout: 10000 });
  await P.waitForTimeout(600);
  const mine = await P.$$eval('#feed > .post', els => { const e = els.find(x => /손님이 오셨습니다/.test(x.textContent)); return { name: e.querySelector('.post-head .name strong').textContent, tag: !!e.querySelector('.npc-tag'), edit: !!e.querySelector('[data-act="edit"]'), uid: +e.querySelector('.post-head .name').dataset.uid }; });
  check('내 화면: NPC 이름·표시, 수정 버튼', mine.name === '집사 한스' && mine.tag && mine.edit && mine.uid < -1000, mine);
  await Q.waitForFunction(() => [...document.querySelectorAll('#feed > .post')].some(e => /손님이 오셨습니다/.test(e.textContent)), null, { timeout: 15000 }).catch(() => {});
  const theirs = await Q.$$eval('#feed > .post', els => { const e = els.find(x => /손님이 오셨습니다/.test(x.textContent)); return e ? { name: e.querySelector('.post-head .name strong').textContent, edit: !!e.querySelector('[data-act="edit"]'), text: e.textContent } : null; });
  check('상대 화면: NPC 이름만(쓴 사람 안 보임), 수정 버튼 없음', theirs && theirs.name === '집사 한스' && !theirs.edit && !/lothar/.test(theirs.text), theirs);

  // 4) 장소·날짜
  await P.click('.home-composer [data-ev-toggle]');
  await P.waitForSelector('.home-composer .ev-field:not([hidden])');
  const evTitle = await P.getAttribute('.home-composer [data-ev-toggle]', 'title');
  const evHint = await P.textContent('.home-composer .ev-field');
  check('lite에는 연표 안내가 없음', !/연표/.test(evTitle + evHint), { evTitle, evHint });
  await P.fill('.home-composer [name=evPlace]', '왕궁 정원');
  await P.fill('.home-composer textarea', '장소가 있는 새 장면');
  await P.click('.home-composer [type=submit]');
  await P.waitForFunction(() => [...document.querySelectorAll('#feed > .post')].some(e => /장소가 있는 새 장면/.test(e.textContent) && e.querySelector('.post-event')), null, { timeout: 10000 }).catch(() => {});
  const evHead = await P.$$eval('#feed > .post', els => { const e = els.find(x => /장소가 있는 새 장면/.test(x.textContent)); return e && e.querySelector('.post-event') ? e.querySelector('.post-event').textContent : ''; });
  check('글 머리에 장소', /왕궁 정원/.test(evHead), evHead);

  // 5) 예약 글
  const railSched = () => P.$eval('.rail .nav[data-nav="scheduled"]', el => !el.hidden).catch(() => false);
  check('예약이 없으면 메뉴에 ‘예약된 글’ 안 보임', !(await railSched()));
  await P.click('.home-composer [data-sched-toggle]');
  check('[예약]을 누르면 시각 칸, 단추는 ‘예약’', !(await P.$eval('.home-composer .sched-field', el => el.hidden)) && (await P.textContent('.home-composer [type=submit]')).trim() === '예약');
  await P.fill('.home-composer textarea', '한 시간 뒤에 올라갈 글');
  await P.click('.home-composer [type=submit]');
  const toasted = await P.waitForFunction(() => [...document.querySelectorAll('.toast')].some(e => /올라갑니다/.test(e.textContent)), null, { timeout: 8000 }).then(() => true).catch(() => false);
  check('예약하면 안내', toasted, await P.$$eval('.toast', els => els.map(e => e.textContent)));
  await P.waitForFunction(() => { const el = document.querySelector('.rail .nav[data-nav="scheduled"]'); return el && !el.hidden; }, null, { timeout: 8000 }).catch(() => {});
  check('예약이 생기면 메뉴에 ‘예약된 글’', await railSched());
  await P.click('.rail .nav[data-nav="scheduled"]');
  await P.waitForSelector('.sched-item');
  check('예약 목록에 글', /한 시간 뒤에 올라갈 글/.test(await P.textContent('#sched-list')));
  await P.click('.sched-item [data-act="sched-now"]');
  await P.waitForFunction(() => /예약된 글이 없습니다/.test((document.querySelector('#sched-list') || {}).textContent || ''), null, { timeout: 10000 }).catch(() => {});
  check('지금 올리기', /예약된 글이 없습니다/.test(await P.textContent('#sched-list')) && (await api('apiTimeline', tB, 0)).posts.some(p => p.content === '한 시간 뒤에 올라갈 글'));
  await P.click('.rail .nav[data-nav="home"]');

  // 6) 보관함 글에도 마음
  const L = 'https://masto.example/users/lothar', E = 'https://masto.example/users/elena';
  await api('apiImportMastodon', tA, { actorUri: L }, [{ uri: L + '/s/1', createdAt: 1700000000000, content: '옛 장면', replyUri: '', mentions: [], visibility: 'public' }]);
  await api('apiImportMastodon', tB, { actorUri: E }, [{ uri: E + '/s/2', createdAt: 1700000100000, content: '엘레나의 옛 답', replyUri: L + '/s/1', mentions: [L], visibility: 'public' }]);
  await api('apiImportFinish', tA);
  const arch = await api('apiArchive', tA, 0, 'desc', 'all');
  await P.click('.rail .nav[data-nav="notifs"]');
  await P.waitForFunction(() => [...document.querySelectorAll('#nlist .post')].some(e => /엘레나의 옛 답/.test(e.textContent)), null, { timeout: 10000 }).catch(() => {});
  check('가져온 옛 멘션이 알림창에', /엘레나의 옛 답/.test(await P.textContent('#nlist')));
  const aid = (await api('apiThread', tA, arch.threads[0].rootId)).posts.find(p => /엘레나의 옛 답/.test(p.content)).id;
  check('보관함 글에도 마음 버튼', !!(await P.$(`#nlist .post[data-id="${aid}"] [data-act="like"]`)));
  await P.click(`#nlist .post[data-id="${aid}"] [data-act="like"]`);
  await P.waitForTimeout(800);
  check('보관함 글에 마음 찍기', ((await api('apiThread', tB, aid)).posts.find(p => p.id === aid).likes || []).includes(meA));

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const fails = results.filter(x => !x).length;
  console.log(`\n${results.length - fails}/${results.length} 통과`);
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(1); });
