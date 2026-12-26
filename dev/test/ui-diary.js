// 일기장 플러그인(GitHub판): 공개·비밀번호·비공개, 관련 글 아래 표시, 지도(장소 보기)에 함께, 쓰기·읽기·잠금 화면, 휴대폰
// 플러그인을 plugins/에 넣어 묶고 빈 DB로 띄운 뒤 돌리고, 끝나면 다시 비웁니다: node ui-diary.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const BASE = 'http://127.0.0.1:8787/';
const WORKER = '/home/claude/rp-cf/worker';
const PDIR = path.join(WORKER, 'plugins');
const SRC = '/home/claude/lychee-plugins/plugins';
const SHOTS = __dirname + '/shots';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const call = (tok, fn, ...args) => api('apiPluginCall', tok, 'diary', fn, args);
const fail = async (tok, fn, ...args) => { try { await call(tok, fn, ...args); return ''; } catch (e) { return e.message; } };
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };

(async () => {
  cleanPlugins();
  fs.mkdirSync(SHOTS, { recursive: true });
  for (const id of ['diary', 'places', 'timeline']) fs.cpSync(SRC + '/' + id, path.join(PDIR, id), { recursive: true });
  const bld = spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  if (bld.status !== 0) { console.log(bld.stderr); process.exit(1); }
  execFileSync('bash', [path.join(__dirname, 'reset.sh')], { stdio: 'ignore' });
  let code = 1;
  try {
    const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
    await api('apiUpdateProfile', tA, { displayName: '기본 이름', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
    const AU = (await api('apiSaveAu', tA, { name: '구분 1', chat: false })).id;
    await api('apiSaveAuProfile', tA, AU, { name: '구분 이름', avatarUrl: '', color: '#2a7f62' });
    const p1 = await api('apiCreatePost', tA, '첫 글입니다.', 0, AU, '', null, null, { place: 'Paris' });
    const r1 = await api('apiCreatePost', tB, '답글입니다.', p1.id, 0, '');
    const base = { title: '제목', body: '본문', mode: 'open' };

    // ── 1) 입력 검사 ──
    check('제목·본문·공개 범위 검사', /제목/.test(await fail(tA, 'save', AU, { ...base, title: ' ' })) && /본문/.test(await fail(tA, 'save', AU, { ...base, body: '' })) && /공개 범위/.test(await fail(tA, 'save', AU, { ...base, mode: 'x' })));
    check('비밀번호 없이 비밀번호 일기는 거절', /비밀번호를 입력/.test(await fail(tA, 'save', AU, { ...base, mode: 'pw', pw: ' ' })));
    check('날짜 검사', /연도/.test(await fail(tA, 'save', AU, { ...base, month: 3 })) && /월도/.test(await fail(tA, 'save', AU, { ...base, year: 10, day: 3 })));
    check('본문 10,000자까지', /10,000자/.test(await fail(tA, 'save', AU, { ...base, body: '가'.repeat(10001) })) && (await call(tA, 'save', 0, { ...base, title: '긴 일기', body: '"\n'.repeat(4999) + '가나' })).body.length === 10000);
    check('관련 글: 5개까지, 없는 글은 거절', /5개까지/.test(await fail(tA, 'save', AU, { ...base, posts: [1, 2, 3, 4, 5, 6] })) && /찾을 수 없습니다/.test(await fail(tA, 'save', AU, { ...base, posts: [9999] })));
    check('없는 구분', /없는 구분/.test(await fail(tA, 'list', 999)));

    // ── 2) 공개 범위 ──
    const open = await call(tA, 'save', AU, { ...base, title: '공개 일기', body: '공개 **본문**', era: '제국력', year: 1023, month: 4, day: 2, posts: [r1.id] });
    const pw = await call(tA, 'save', AU, { ...base, title: '잠긴 일기', body: '잠긴 본문', mode: 'pw', pw: '열쇠말', hint: '힌트 문구', place: 'London', posts: [p1.id] });
    const secret = await call(tA, 'save', AU, { ...base, title: '비공개 일기', body: '비공개 본문', mode: 'secret', place: 'Seoul', posts: [p1.id] });
    const LA = (await call(tA, 'list', AU)).items, LB = (await call(tB, 'list', AU)).items;
    check('쓴 사람에게는 셋 다', LA.length === 3 && !LA.some(d => d.locked), LA);
    check('상대에게는 비공개 일기가 없음', LB.length === 2 && !LB.some(d => d.id === secret.id) && !/비공개/.test(JSON.stringify(LB)), LB);
    const lk = LB.find(d => d.id === pw.id);
    check('잠긴 일기: 제목·힌트만, 본문·장소·비밀번호는 보내지 않음', lk.locked && lk.title === '잠긴 일기' && lk.hint === '힌트 문구' && !/잠긴 본문|London|열쇠말/.test(JSON.stringify(LB)) && !/잠긴 본문|London|열쇠말/.test(JSON.stringify(await call(tB, 'read', AU, pw.id))));
    check('비공개 일기는 번호를 알아도 없는 일기와 같은 답', (await fail(tB, 'read', AU, secret.id)) === (await fail(tB, 'read', AU, '1-abcdef')) && !!(await fail(tB, 'unlock', AU, secret.id, '')));
    const extOf = async (tok, id) => (((await api('apiThread', tok, p1.id)).posts.find(p => p.id === id).ext || {}).diary || []).map(d => d.title).sort().join();
    check('관련 글의 표시: 쓴 사람', (await extOf(tA, p1.id)) === '비공개 일기,잠긴 일기' && (await extOf(tA, r1.id)) === '공개 일기', await extOf(tA, p1.id));
    check('관련 글의 표시: 상대에게는 볼 수 있는 것만', (await extOf(tB, p1.id)) === '' && (await extOf(tB, r1.id)) === '공개 일기', await extOf(tB, p1.id));
    const placed = async (tok, au) => (await call(tok, 'placed', au)).map(d => d.title + '@' + d.place).sort().join();
    check('지도: 쓴 사람은 모두, 비운 장소는 타래의 장소', (await placed(tA, 'all')) === '공개 일기@Paris,비공개 일기@Seoul,잠긴 일기@London', await placed(tA, 'all'));
    check('지도: 상대는 볼 수 있는 것만', (await placed(tB, AU)) === '공개 일기@Paris', await placed(tB, AU));
    check('틀린 비밀번호', /맞지 않습니다/.test(await fail(tB, 'unlock', AU, pw.id, '아무거나')) && (await call(tB, 'read', AU, pw.id)).locked);
    const un = await call(tB, 'unlock', AU, pw.id, ' 열쇠말 ');
    check('맞는 비밀번호: 본문·장소·관련 글, 비밀번호는 빼고', un.body === '잠긴 본문' && un.place === 'London' && un.posts[0].id === p1.id && un.pw === undefined, un);
    check('한 번 열면 계속 열림(목록·글 표시·지도)', !(await call(tB, 'read', AU, pw.id)).locked && (await extOf(tB, p1.id)) === '잠긴 일기' && /London/.test(await placed(tB, 'all')));
    await call(tA, 'save', AU, { ...base, id: pw.id, title: '잠긴 일기', body: '잠긴 본문 2', mode: 'pw', pw: '열쇠말', hint: '', place: 'London', posts: [p1.id] });
    check('비밀번호가 그대로면 고쳐도 열려 있음', (await call(tB, 'read', AU, pw.id)).body === '잠긴 본문 2');
    await call(tA, 'save', AU, { ...base, id: pw.id, title: '잠긴 일기', body: '잠긴 본문 2', mode: 'pw', pw: '새 열쇠', hint: '힌트 문구', place: 'London', posts: [p1.id] });
    check('비밀번호를 바꾸면 다시 잠김', (await call(tB, 'read', AU, pw.id)).locked && (await extOf(tB, p1.id)) === '');
    check('쓴 사람은 비밀번호를 다시 볼 수 있음', (await call(tA, 'read', AU, pw.id)).pw === '새 열쇠');
    check('수정·삭제는 쓴 사람만', /쓴 사람만/.test(await fail(tB, 'save', AU, { ...base, id: open.id })) && /쓴 사람만/.test(await fail(tB, 'remove', AU, open.id)) && /없는|삭제되었거나/.test(await fail(tB, 'remove', AU, secret.id)));

    // ── 3) 화면 ──
    const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
    const errors = [];
    const page = async (tok, vp, mobile) => {
      const ctx = await b.newContext({ viewport: vp, isMobile: !!mobile, hasTouch: !!mobile, deviceScaleFactor: 2 });
      await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tok);
      const P = await ctx.newPage();
      P.on('pageerror', e => errors.push(String(e)));
      P.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
      await P.goto(BASE);
      await P.waitForSelector('#feed .post');
      return P;
    };
    const hash = (P, h) => P.evaluate(x => { location.hash = x; }, h);
    const A = await page(tA, { width: 1100, height: 900 }), B = await page(tB, { width: 1100, height: 900 });
    await hash(A, '#/extras');
    await A.waitForFunction(() => /일기장/.test(document.querySelector('#view').textContent));
    check('기타 기능에 ‘일기장’', true);
    await hash(A, '#/x/diary/list/' + AU);
    await A.waitForSelector('.diary-row');
    check('목록: 구분별 이름, 최신 순, 비밀번호·비공개 표시', (await A.$$eval('.diary-row .diary-title', e => e.map(x => x.textContent).join())) === '비공개 일기,잠긴 일기,공개 일기' && /구분 이름/.test(await A.textContent('.diary-row')) && /비밀번호/.test(await A.textContent('.diary-list')) && /비공개/.test(await A.textContent('.diary-row .diary-meta')));
    await A.selectOption('.diary-head [name=order]', 'story');
    check('작중 날짜 순: 날짜가 있는 일기 먼저', (await A.textContent('.diary-row .diary-title')) === '공개 일기' && /제국력 1023년/.test(await A.textContent('.diary-group')) && (await A.textContent('.diary-day')) === '4월 2일');
    await A.selectOption('.diary-head [name=order]', 'new');
    await A.screenshot({ path: SHOTS + '/diary-1-list.png' });
    // 쓰기: 이름은 고른 구분을 따라감, 쓰던 내용은 남음
    await A.click('.diary-add');
    await A.waitForSelector('.diary-form');
    const who = () => A.textContent('.diary-form [data-who-box] b');
    const w1 = await who();
    await A.selectOption('.diary-form [name=au]', '0');
    const w0 = await who();
    await A.selectOption('.diary-form [name=au]', String(AU));
    check('쓰기 창: 구분을 바꾸면 그 구분의 이름', w1 === '구분 이름' && w0 === '기본 이름', [w1, w0]);
    check('수식어: 처음에는 비어 있음, 비밀번호 칸은 고를 때만', (await A.inputValue('.diary-form [name=era]')) === '' && !(await A.isVisible('.diary-form [name=pw]')));
    await A.fill('.diary-form [name=title]', '화면에서 쓴 일기');
    await A.fill('.diary-form [name=body]', '첫 줄\n**굵은** 둘째 줄');
    const toastText = () => A.evaluate(() => (document.querySelector('#toast') || {}).textContent || '');
    await A.mouse.click(5, 5); // 창 바깥
    await A.waitForSelector('.diary-form', { state: 'detached' });
    check('쓰다가 창 바깥을 누르면 남겼다는 알림', /쓰던 일기를 이 기기에 저장했습니다/.test(await toastText()), await toastText());
    await A.click('.diary-add');
    check('닫았다 열면 쓰던 내용이 남음', (await A.inputValue('.diary-form [name=title]')) === '화면에서 쓴 일기' && /불러왔습니다/.test(await A.textContent('.diary-form')));
    await A.check('.diary-form [name=mode][value=secret]');
    check('비공개를 고르면 알림 칸이 사라짐', !(await A.isVisible('.diary-form [name=notify]')));
    await A.check('.diary-form [name=mode][value=pw]');
    await A.fill('.diary-form [name=year]', '1023');
    await A.selectOption('.diary-form [name=month]', '5');
    await A.fill('.diary-form [name=place]', 'Paris');
    await A.fill('.diary-form [name=posts]', '잘못된 주소');
    await A.click('.diary-form [type=submit]');
    check('비밀번호·관련 글을 확인하는 안내', /관련 글은/.test(await A.textContent('.diary-form .form-err')));
    await A.fill('.diary-form [name=posts]', BASE + '#/post/' + p1.id);
    await A.fill('.diary-form [name=pw]', 'abc');
    await A.fill('.diary-form [name=hint]', '알파벳 세 글자');
    await A.locator('.diary-form').screenshot({ path: SHOTS + '/diary-2-form.png' });
    await A.click('.diary-form [type=submit]');
    await A.waitForSelector('.diary-paper .diary-body');
    check('저장하면 그 알림은 없음', /일기를 저장했습니다/.test(await toastText()) && !/쓰던 일기/.test(await toastText()), await toastText());
    check('저장하면 읽기 화면(굵게, 장소, 관련 글)', !!(await A.$('.diary-body strong, .diary-body b')) && /Paris/.test(await A.textContent('.diary-paper')) && /첫 글입니다/.test(await A.textContent('.diary-posts')) && /1023년 5월/.test(await A.textContent('.diary-top')));
    await A.screenshot({ path: SHOTS + '/diary-3-read.png' });
    await A.click('.diary-foot [data-x="list"]');
    await A.waitForSelector('.diary-add');
    await A.click('.diary-add');
    check('저장한 뒤에는 새 창이 비어 있음', (await A.inputValue('.diary-form [name=title]')) === '' && !/불러왔습니다/.test(await A.textContent('.diary-form')));
    await A.evaluate(() => document.querySelector('#modal [data-act="close"]').click());

    // 상대 화면: 잠금 → 열기 → 글 아래 표시 → 지도
    await hash(B, '#/x/diary/list/' + AU);
    await B.waitForFunction(() => document.querySelectorAll('.diary-row').length === 3, null, { timeout: 8000 }).catch(() => {});
    check('상대 목록: 잠긴 일기는 안내만', (await B.$$('.diary-row')).length === 3 && /비밀번호로 잠김/.test(await B.textContent('.diary-row')) && !/비공개/.test(await B.textContent('.diary-list')));
    await B.click('.diary-row');
    await B.waitForSelector('.diary-lock');
    check('잠금 화면: 힌트', /힌트: 알파벳 세 글자/.test(await B.textContent('.diary-lock')));
    await B.screenshot({ path: SHOTS + '/diary-4-lock.png' });
    await B.fill('.diary-lock [name=pw]', 'abd');
    await call(tA, 'save', 0, { ...base, title: '다른 일기' }); // 다른 일기가 바뀌어도 입력하던 것이 남아야 함
    await B.waitForTimeout(1500);
    check('입력하는 동안 다시 그리지 않음', (await B.inputValue('.diary-lock [name=pw]')) === 'abd');
    await B.click('.diary-lock [type=submit]');
    await B.waitForFunction(() => /맞지 않습니다/.test(document.querySelector('.diary-lock .form-err').textContent));
    await B.fill('.diary-lock [name=pw]', 'abc');
    await B.click('.diary-lock [type=submit]');
    await B.waitForSelector('.diary-body');
    check('틀리면 안내, 맞으면 열림(수정 단추는 없음)', /둘째 줄/.test(await B.textContent('.diary-body')) && !(await B.$('[data-x="edit"]')));
    await B.click('.diary-posts [data-post]');
    await B.waitForSelector(`#thread-list .post[data-id="${p1.id}"] .diary-ref`, { timeout: 8000 }).catch(() => {});
    check('관련 글로 가면 글 아래에 연 일기의 표시', /일기 화면에서 쓴 일기 구분 이름, 비밀번호/.test(await B.textContent(`#thread-list .post[data-id="${p1.id}"]`)) && !/비공개 일기|잠긴 일기/.test(await B.textContent('#thread-list')));
    await B.screenshot({ path: SHOTS + '/diary-5-post.png' });
    await B.click(`#thread-list .post[data-id="${p1.id}"] .diary-ref`);
    await B.waitForSelector('.diary-body');
    check('표시를 누르면 그 일기로', /화면에서 쓴 일기/.test(await B.textContent('.diary-top')));
    await api('apiPluginCall', tA, 'places', 'pin', ['Paris', { lat: 48.8566, lon: 2.3522, label: 'Paris' }]);
    await hash(B, '#/x/places/map');
    await B.waitForSelector('.pm-pin');
    check('지도: 같은 장소의 타래와 일기가 한 핀에', (await B.getAttribute('.pm-pin', 'aria-label')) === 'Paris: 타래 1개 · 일기 2개', await B.getAttribute('.pm-pin', 'aria-label'));
    await B.click('.pm-pin');
    await B.waitForSelector('.pm-card [data-event]');
    check('지도 목록에 ‘일기’ 표시', (await B.$$eval('.pm-card .pm-kind', e => e.map(x => x.textContent).join())) === '일기,일기');
    await B.waitForTimeout(500);
    await B.screenshot({ path: SHOTS + '/diary-6-map.png' });
    await B.click('.pm-card [data-event]');
    await B.waitForSelector('.diary-body');
    check('지도의 일기를 누르면 그 일기로', true);

    // 수정·삭제
    await hash(A, `#/x/diary/read/${AU}/${open.id}`);
    await A.waitForFunction(() => /공개 일기/.test((document.querySelector('.diary-top') || {}).textContent || ''));
    await A.click('[data-x="edit"]');
    check('수정 창: 저장한 값, 알림 칸 없음', (await A.inputValue('.diary-form [name=year]')) === '1023' && (await A.inputValue('.diary-form [name=posts]')) === String(r1.id) && !(await A.isVisible('.diary-form [name=notify]')));
    await A.fill('.diary-form [name=title]', '고친 일기');
    await A.click('.diary-form [type=submit]');
    await A.waitForFunction(() => /고친 일기/.test((document.querySelector('.diary-top') || {}).textContent || ''));
    check('글 아래 표시의 제목도 바뀜', (await extOf(tB, r1.id)) === '고친 일기');
    await A.click('[data-x="del"]');
    await A.click('.confirm [data-c="1"]');
    await A.waitForSelector('.diary-list');
    check('삭제하면 목록과 글 아래에서 사라짐', !(await call(tB, 'list', AU)).items.some(d => d.id === open.id) && (await extOf(tB, r1.id)) === '');

    // 글꼴: 접어 둔 칸, 구분별 기본 글꼴, 일기마다 고른 글꼴, 글꼴 추가로 이동
    const paper = P => P.$eval('.diary-paper', e => e.style.getPropertyValue('--font-body'));
    const nowFont = () => A.textContent('.diary-font [data-font-now]');
    await A.click('.diary-add');
    await A.waitForSelector('.diary-form');
    check('글꼴: 처음에는 접혀 있고 지금 글꼴만 보임', !(await A.isVisible('.diary-form [name=font]')) && (await nowFont()) === '사이트의 본문 글꼴');
    await A.click('.diary-font summary');
    await A.selectOption('.diary-font [data-font-base]', 'nanum-myeongjo');
    await A.waitForFunction(() => /나눔명조/.test(document.querySelector('.diary-font [data-font-now]').textContent));
    check('기본 글꼴: 그 구분에만 저장', JSON.stringify(await call(tA, 'fonts')) === JSON.stringify({ [AU]: 'nanum-myeongjo' }) && /나눔명조/.test(await A.$eval('.diary-form [name=font]', e => e.options[0].textContent)));
    await A.selectOption('.diary-form [name=au]', '0');
    const f0 = await nowFont();
    await A.selectOption('.diary-form [name=au]', String(AU));
    check('구분을 바꾸면 그 구분의 기본 글꼴', f0 === '사이트의 본문 글꼴' && (await nowFont()) === '나눔명조', f0);
    await A.fill('.diary-form [name=title]', '기본 글꼴 일기');
    await A.fill('.diary-form [name=body]', '첫 줄입니다. 글꼴을 확인하는 본문입니다.\n둘째 줄 **굵게** 0123 ABC abc');
    await A.screenshot({ path: SHOTS + '/diary-8-font.png' });
    await A.click('.diary-form [type=submit]');
    await A.waitForSelector('.diary-paper .diary-body');
    check('읽기: 기본 글꼴로 보임', /Nanum Myeongjo/.test(await paper(A)));
    await A.click('[data-x="edit"]');
    await A.click('.diary-font summary');
    await A.selectOption('.diary-form [name=font]', 'nanum-pen');
    check('쓰기 칸에 바로 보임', /Nanum Pen/.test(await A.$eval('.diary-write', e => e.style.getPropertyValue('--font-body'))));
    await A.click('.diary-form [type=submit]');
    await A.waitForFunction(() => /Nanum Pen/.test((document.querySelector('.diary-paper') || document.body).style.getPropertyValue('--font-body')));
    const fid = (await call(tA, 'list', AU)).items.find(d => d.title === '기본 글꼴 일기').id;
    await hash(B, `#/x/diary/read/${AU}/${fid}`);
    await B.waitForFunction(() => /기본 글꼴 일기/.test((document.querySelector('.diary-top') || {}).textContent || ''));
    await B.waitForTimeout(800);
    await B.screenshot({ path: SHOTS + '/diary-9-font-read.png' });
    check('이 일기에만 고른 글꼴이 상대에게도 보임', /Nanum Pen/.test(await paper(B)));
    await call(tA, 'save', AU, { ...base, id: fid, title: '기본 글꼴 일기', font: '"><b>' });
    check('이상한 글꼴 값은 비움', (await call(tA, 'read', AU, fid)).font === '' && (await call(tB, 'read', AU, fid)).showFont === 'nanum-myeongjo' && (await call(tB, 'read', AU, fid)).font === undefined);
    await call(tA, 'save', AU, { ...base, id: fid, title: '기본 글꼴 일기', font: 'u:gone' });
    await B.waitForFunction(() => document.querySelector('.diary-paper') && !document.querySelector('.diary-paper').style.getPropertyValue('--font-body'), null, { timeout: 8000 }).catch(() => {});
    check('제거된 글꼴이면 사이트의 글꼴', (await paper(B)) === '');
    await hash(A, '#/x/diary/list/' + AU);
    await A.click('.diary-add');
    await A.fill('.diary-form [name=title]', '쓰던 일기');
    await A.click('.diary-font summary');
    await A.click('.diary-font [data-x="fonts"]');
    await A.waitForSelector('#theme-page [name="font-src"]');
    await A.waitForTimeout(600);
    check('글꼴 추가: 사이트 관리의 그 칸이 화면 안에', await A.$eval('[name="font-src"]', e => { const r = e.getBoundingClientRect(); return document.querySelector('#modal').hidden && r.top >= 0 && r.bottom <= innerHeight; }));
    await A.fill('[name="font-src"]', "@font-face { font-family: 'TestHand'; src: url('https://example.com/a.woff2') format('woff2'); }");
    await A.click('[data-act="font-add"]');
    await A.click('[data-act="theme-save"]');
    await A.waitForFunction(() => /저장된/.test(document.querySelector('#theme-state').textContent));
    await A.goBack();
    await A.click('.diary-add');
    check('돌아오면 쓰던 내용과 추가한 글꼴', (await A.inputValue('.diary-form [name=title]')) === '쓰던 일기' && (await A.$$eval('.diary-form [name=font] optgroup[label="추가한 글꼴"] option', e => e.map(x => x.textContent).join())) === 'TestHand');
    await A.click('.diary-font summary');
    await A.selectOption('.diary-form [name=font]', { label: 'TestHand' });
    check('추가한 글꼴이 입혀짐', /TestHand/.test(await A.$eval('.diary-write', e => e.style.getPropertyValue('--font-body'))));
    await A.evaluate(() => document.querySelector('#modal [data-act="close"]').click());

    // 휴대폰
    const M = await page(tB, { width: 360, height: 780 }, true);
    for (const [name, h, sel] of [['list', '#/x/diary/list/' + AU, '.diary-row'], ['lock', `#/x/diary/read/${AU}/${pw.id}`, '.diary-lock']]) {
      await hash(M, h);
      await M.waitForSelector(sel);
      check('휴대폰: 가로로 넘치지 않음(' + name + ')', !(await M.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
      await M.screenshot({ path: SHOTS + `/diary-7-mobile-${name}.png` });
    }
    await hash(M, '#/x/diary/list/' + AU);
    await M.waitForSelector('.diary-add');
    await M.click('.diary-add');
    await M.waitForSelector('.diary-form');
    check('휴대폰: 쓰기 창이 넘치지 않음', await M.$eval('.diary-form', f => f.scrollWidth <= f.clientWidth + 1));
    await M.click('.diary-font summary');
    await M.locator('.diary-font p').scrollIntoViewIfNeeded();
    await M.screenshot({ path: SHOTS + '/diary-7-mobile-form.png' });

    for (let i = 0; i < 110; i++) await call(i % 2 ? tA : tB, 'save', AU, { ...base, title: '일기 ' + i, mode: i % 3 ? 'open' : 'pw', pw: 'x', place: '장소 ' + i });
    check('일기가 100개를 넘어도 열림', (await call(tA, 'list', AU)).items.length >= 110 && (await call(tA, 'placed', 'all')).length > 60);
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
