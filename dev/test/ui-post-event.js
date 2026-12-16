// 타래 첫 글의 장소·날짜(GitHub판)와 연표 플러그인 1.1: 서버 검사, 글 머리 표시, 작성창 칸, 연표에 타래 참여자 기준으로, 연표에서 고치기·빼기, 관련 글 링크, 일(日)
// 연표 플러그인을 plugins/에 넣어 묶고 빈 DB로 띄운 뒤 돌리고, 끝나면 다시 비웁니다: node ui-post-event.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execSync, spawnSync } = require('child_process');
const BASE = 'http://127.0.0.1:8787/';
const WORKER = '/home/claude/rp-cf/worker';
const PDIR = path.join(WORKER, 'plugins');
const SHOTS = __dirname + '/shots';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const fails = async (fn, ...args) => { try { await api(fn, ...args); return ''; } catch (e) { return e.message; } };
const pcall = (tok, id, fn, ...args) => api('apiPluginCall', tok, id, fn, args);
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };

(async () => {
  cleanPlugins();
  fs.cpSync('/home/claude/lychee-plugins/plugins/timeline', path.join(PDIR, 'timeline'), { recursive: true });
  const bld = spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  if (bld.status !== 0) { console.log(bld.stderr); process.exit(1); }
  execSync('bash ' + __dirname + '/reset.sh', { stdio: 'ignore' });
  let code = 1;
  try {
    const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
    await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
    await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' });
    const AU = (await api('apiSaveAu', tA, { name: '제국 AU', chat: false })).id;
    const meA = (await api('apiBootstrap', tA, {})).me;
    const meB = (await api('apiBootstrap', tB, {})).me;

    // ── 1) 서버: 검사·저장 ──
    check('연도 없이 월만은 안 됨', /연도/.test(await fails('apiCreatePost', tA, '글', 0, AU, '', null, null, { month: 3 })));
    check('월 없이 일만은 안 됨', /월도/.test(await fails('apiCreatePost', tA, '글', 0, AU, '', null, null, { year: 1, day: 3 })));
    check('연도는 숫자', /연도/.test(await fails('apiCreatePost', tA, '글', 0, AU, '', null, null, { year: '천년' })));
    const p1 = await api('apiCreatePost', tA, '무도회가 열린 밤\n둘째 줄', 0, AU, '', null, null, { title: '', place: '황궁 연회장', era: '', year: 1023, month: 3, day: 5 });
    check('새 타래에 장소·날짜', p1.event && p1.event.place === '황궁 연회장' && p1.event.year === 1023 && p1.event.day === 5, p1);
    const r1 = await api('apiCreatePost', tB, '엘레나의 답글', p1.id, 0, '', null, null, { place: '무시됨', year: 1 });
    check('답글에는 장소·날짜가 붙지 않음', !r1.event);
    const th = await api('apiThread', tB, p1.id);
    check('다시 불러와도 그대로(첫 글만)', th.posts[0].event && th.posts[0].event.place === '황궁 연회장' && !th.posts[1].event, th.posts.map(p => p.event));
    // 장소만 있는 글(연표에는 안 올라감)
    const p2 = await api('apiCreatePost', tB, '장소만 적은 글', 0, AU, '', null, null, { place: '시장 골목' });
    check('장소만 적어도 됨(연도 없음)', p2.event && p2.event.place === '시장 골목' && p2.event.year === null, p2.event);
    // 수정: 쓴 사람이 고치기·지우기
    const e1 = await api('apiEditPost', tB, p2.id, '장소만 적은 글(고침)', '', null, { place: '시장 골목', year: 1023, month: 4 });
    check('글 수정에서 장소·날짜 넣기', e1.event && e1.event.year === 1023 && e1.event.month === 4, e1.event);
    const e2 = await api('apiEditPost', tB, p2.id, '장소만 적은 글(고침2)', '');
    check('수정에서 보내지 않으면 그대로', e2.event && e2.event.year === 1023, e2.event);
    // 연표에서 바꾸기(멤버 누구나)
    const s1 = await api('apiSetPostEvent', tA, p2.id, { title: '시장의 소문', place: '시장 골목', year: 1023, month: 4, day: 20 });
    check('다른 멤버도 장소·날짜를 바꿀 수 있음(연표용)', s1.event.title === '시장의 소문' && s1.event.day === 20 && !s1.editedAt === !e2.editedAt, s1);
    check('답글에는 장소·날짜를 못 넣음', /첫 글/.test(await fails('apiSetPostEvent', tA, r1.id, { year: 1 })));
    // 연표 플러그인: threads
    let tl = await pcall(tA, 'timeline', 'list', AU);
    const t1 = tl.threads.find(t => t.postId === p1.id);
    check('연표 목록에 타래(연도가 있는 것)', tl.threads.length === 2 && t1 && t1.place === '황궁 연회장', tl.threads);
    check('관련 멤버 = 타래에 글을 쓴 멤버', JSON.stringify(t1.members) === JSON.stringify([meA.id, meB.id]), t1.members);
    check('제목이 없으면 글 첫 줄(excerpt)', t1.excerpt === '무도회가 열린 밤', t1.excerpt);
    check('다른 구분의 연표에는 없음', (await pcall(tA, 'timeline', 'list', 0)).threads.length === 0);
    // CW 글은 앞부분 대신 경고 문구
    const p3 = await api('apiCreatePost', tA, '피가 튀는 장면', 0, AU, '유혈', null, null, { year: 1024 });
    tl = await pcall(tA, 'timeline', 'list', AU);
    check('CW 글은 경고 문구만', tl.threads.find(t => t.postId === p3.id).excerpt === '[CW] 유혈');
    // NPC 글은 참여자에서 빠짐(쓴 사람이 드러나지 않게)
    const hans = (await api('apiSaveNpc', tA, { name: '집사 한스', handle: 'hans' })).npc;
    const solo = await api('apiCreatePost', tB, '엘레나 혼자 연 타래', 0, AU, '', null, null, { year: 1025 });
    await api('apiCreatePost', tA, '한스가 끼어듦', solo.id, 0, '', null, { id: hans.id });
    tl = await pcall(tA, 'timeline', 'list', AU);
    check('NPC로 쓴 멤버는 참여자에 안 들어감', JSON.stringify(tl.threads.find(t => t.postId === solo.id).members) === JSON.stringify([meB.id]));
    // 지운 글은 빠짐
    await api('apiDeletePost', tA, p3.id);
    tl = await pcall(tA, 'timeline', 'list', AU);
    check('지운 타래는 연표에서 빠짐', !tl.threads.some(t => t.postId === p3.id));
    // 직접 추가한 사건: 일·관련 글
    const man = await pcall(tA, 'timeline', 'save', AU, { title: '조약 체결', year: 1023, month: 3, day: 1, postId: r1.id });
    check('직접 추가한 사건에 일·관련 글', man.day === 1 && man.postId === r1.id, man);
    check('일만은 안 됨', /월도/.test(await fails('apiPluginCall', tA, 'timeline', 'save', [AU, { title: 'x', year: 1, day: 3 }])));
    // 예약 글에도
    const sc = await api('apiSchedulePost', tA, Date.now() + 3500, '예약한 무도회 2부', 0, AU, '', null, null, { place: '황궁 정원', year: 1023, month: 3, day: 6 });
    check('예약 글에도 장소·날짜', sc.item.event && sc.item.event.place === '황궁 정원');

    // ── 2) 화면 ──
    const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
    const errors = [];
    const ctx = await b.newContext({ viewport: { width: 1100, height: 900 } });
    await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
    const P = await ctx.newPage();
    P.on('pageerror', e => errors.push(String(e)));
    P.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await P.goto(BASE);
    await P.waitForSelector('#feed .post');
    // 예약 글이 올라올 때까지
    await P.waitForFunction(() => /예약한 무도회 2부/.test(document.querySelector('#feed').textContent), null, { timeout: 25000 }).catch(() => {});
    const head = await P.$$eval('#feed > .post', els => { const e = els.find(x => /무도회가 열린 밤/.test(x.textContent)); return e ? (e.querySelector('.post-event') || {}).textContent : null; });
    check('글 머리에 장소·날짜', head && /황궁 연회장/.test(head) && /1023년 3월 5일/.test(head), head);
    check('예약해 둔 글도 장소·날짜와 함께 올라옴', /황궁 정원/.test(await P.textContent('#feed')));
    // 작성창
    await P.click('.home-composer [data-ev-toggle]');
    await P.waitForSelector('.home-composer .ev-field:not([hidden])');
    await P.fill('.home-composer [name=evPlace]', '북부 요새');
    await P.fill('.home-composer [name=evTitle]', '요새 함락');
    await P.fill('.home-composer [name=evEra]', '제국력');
    await P.fill('.home-composer [name=evYear]', '1026');
    await P.selectOption('.home-composer [name=evMonth]', '11');
    await P.selectOption('.home-composer [name=evDay]', '2');
    await P.fill('.home-composer textarea', '성문이 무너졌다.');
    await P.screenshot({ path: SHOTS + '/event-1-composer.png' });
    await P.click('.home-composer [type=submit]');
    await P.waitForFunction(() => [...document.querySelectorAll('#feed > .post')].some(e => /성문이 무너졌다/.test(e.textContent) && +e.dataset.id < 2e9), null, { timeout: 10000 });
    const ev2 = await P.$$eval('#feed > .post', els => { const e = els.find(x => /성문이 무너졌다/.test(x.textContent)); return (e.querySelector('.post-event') || {}).textContent; });
    check('작성창의 장소·날짜로 올라감', /요새 함락/.test(ev2) && /북부 요새 · 제국력 1026년 11월 2일/.test(ev2), ev2);
    check('올린 뒤 칸은 닫힘', await P.$eval('.home-composer .ev-field', el => el.hidden));
    // 월 없이 일만: 화면에서 막음
    await P.click('.home-composer [data-ev-toggle]');
    await P.fill('.home-composer [name=evYear]', '1');
    await P.selectOption('.home-composer [name=evDay]', '3');
    await P.fill('.home-composer textarea', '막혀야 하는 글');
    await P.click('.home-composer [type=submit]');
    await P.waitForSelector('.toast', { timeout: 3000 }).catch(() => {});
    check('월 없이 일만 적으면 화면에서 안내', /월도/.test(await P.textContent('.toast').catch(() => '')) && (await P.inputValue('.home-composer textarea')) === '막혀야 하는 글');
    await P.click('.home-composer [data-ev-toggle]');
    await P.fill('.home-composer textarea', '');
    // 연표 화면
    await P.evaluate(au => { location.hash = '#/x/timeline/list/' + au; }, AU);
    await P.waitForSelector('.tl-ev');
    await P.waitForTimeout(300);
    const titles = await P.$$eval('.tl-ev .tl-title', els => els.map(e => e.textContent));
    check('연표: 날짜(일까지) 순서로 타래와 직접 넣은 사건', JSON.stringify(titles) === JSON.stringify(['조약 체결', '무도회가 열린 밤', '예약한 무도회 2부', '시장의 소문', '엘레나 혼자 연 타래']), titles);
    const base = await pcall(tA, 'timeline', 'list', 0);
    check('홈 작성창(기본 구분)에서 쓴 타래는 기본 구분 연표에(수식어 포함)', base.threads.length === 1 && base.threads[0].title === '요새 함락' && base.threads[0].era === '제국력', base.threads);
    const ball = await P.$$eval('.tl-ev', els => { const e = els.find(x => /무도회가 열린 밤/.test(x.textContent)); return { when: e.querySelector('.tl-when').textContent, place: (e.querySelector('.tl-place') || {}).textContent, who: e.querySelector('.tl-who').textContent, open: !!e.querySelector('[data-open]'), kind: !!e.querySelector('.tl-kind') }; });
    check('타래 사건: 날짜·장소·타래 표시·참여자(공통)·타래 보기', /1023년 3월 5일/.test(ball.when) && ball.place === '황궁 연회장' && ball.kind && /공통/.test(ball.who) && ball.open, ball);
    const treaty = await P.$$eval('.tl-ev', els => { const e = els.find(x => /조약 체결/.test(x.textContent)); return { open: (e.querySelector('[data-open]') || {}).textContent, kind: !!e.querySelector('.tl-kind') }; });
    check('직접 넣은 사건: 관련 글이면 ‘글 보기’', treaty.open === '글 보기' && !treaty.kind, treaty);
    const soloWho = await P.$$eval('.tl-ev', els => els.find(x => /엘레나 혼자 연 타래/.test(x.textContent)).querySelector('.tl-who').textContent);
    check('엘레나만 쓴 타래는 엘레나만', /엘레나/.test(soloWho) && !/로타르/.test(soloWho) && !/공통/.test(soloWho), soloWho);
    await P.screenshot({ path: SHOTS + '/event-2-timeline.png', fullPage: true });
    // 연표에서 타래 사건 고치기
    await P.click('.tl-ev.is-thread:has(.tl-title:text("무도회가 열린 밤")) [data-edit]');
    await P.waitForSelector('.tl-form [name=place]');
    await P.fill('.tl-form [name=title]', '첫 무도회');
    await P.selectOption('.tl-form [name=day]', '7');
    await P.click('.tl-form [type=submit]');
    await P.waitForFunction(() => /첫 무도회/.test(document.querySelector('.tl-list').textContent), null, { timeout: 8000 }).catch(() => {});
    const th2 = await api('apiThread', tB, p1.id);
    check('연표에서 고치면 글의 장소·날짜도 바뀜', th2.posts[0].event.title === '첫 무도회' && th2.posts[0].event.day === 7, th2.posts[0].event);
    // 타래 보기
    await P.click('.tl-ev.is-thread:has(.tl-title:text("첫 무도회")) [data-open]');
    await P.waitForSelector('#thread-list .post');
    const inThread = await P.textContent('#thread-list .post .post-event');
    check('‘타래 보기’로 그 타래가 열리고 머리에 바뀐 장소·날짜', /첫 무도회/.test(inThread) && /3월 7일/.test(inThread), inThread);
    // 연표에서 빼기
    await P.evaluate(au => { location.hash = '#/x/timeline/list/' + au; }, AU);
    await P.waitForSelector('.tl-ev');
    await P.click('.tl-ev.is-thread:has(.tl-title:text("시장의 소문")) [data-edit]');
    await P.waitForSelector('.tl-form [data-x="del"]');
    await P.click('.tl-form [data-x="del"]');
    await P.waitForSelector('[data-c="1"]');
    await P.click('[data-c="1"]');
    await P.waitForFunction(() => !/시장의 소문/.test(document.querySelector('.tl-list').textContent), null, { timeout: 8000 }).catch(() => {});
    check('연표에서 빼면 글의 장소·날짜도 지워짐', !(await api('apiThread', tA, p2.id)).posts[0].event);
    // 내 첫 글 수정 창에 장소·날짜
    const mine = (await api('apiTimeline', tA, 0)).posts.find(p => p.content === '성문이 무너졌다.');
    await P.evaluate(id => { location.hash = '#/post/' + id; }, mine.id);
    await P.waitForSelector(`#thread-list .post[data-id="${mine.id}"] [data-act="edit"]`);
    await P.click(`#thread-list .post[data-id="${mine.id}"] [data-act="edit"]`);
    await P.waitForSelector('#modal .ev-field');
    check('첫 글 수정 창에 장소·날짜(열린 채로 채워짐)', !(await P.$eval('#modal .ev-field', el => el.hidden)) && (await P.inputValue('#modal [name=evPlace]')) === '북부 요새');
    await P.fill('#modal [name=evPlace]', '남부 요새');
    await P.click('#modal [type=submit]');
    await P.waitForFunction(() => /남부 요새/.test((document.querySelector('#thread-list .post .post-event') || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
    check('수정 창에서 장소를 바꿈', ((await api('apiThread', tA, mine.id)).posts[0].event || {}).place === '남부 요새');
    check('스크립트 오류 없음', errors.length === 0, errors);
    await b.close();
    code = results.every(Boolean) ? 0 : 1;
  } catch (e) {
    console.error(e);
  } finally {
    cleanPlugins();
    spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER });
  }
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(code);
})();
