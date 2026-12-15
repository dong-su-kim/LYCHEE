// 코드 플러그인 화면 넓히기(리치): 플러그인 화면·메뉴·구분 칸 단추·프로필 탭·실시간 다시 그리기·끄기
// 그리고 예제 플러그인 디데이·연표·간단 프로필의 서버 검사(권한·잘못된 값·구분 확인)와 화면 흐름
// 예제 플러그인을 plugins/에 넣어 묶고 빈 DB로 띄운 뒤 돌리고, 끝나면 다시 비웁니다: node ui-plugin-pages.js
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
const fails = async (fn, ...args) => { try { await api(fn, ...args); return ''; } catch (e) { return e.message; } };
const pcall = (tok, id, fn, ...args) => api('apiPluginCall', tok, id, fn, args);
const pfail = (tok, id, fn, ...args) => fails('apiPluginCall', tok, id, fn, args);
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };
const IDS = ['dday', 'timeline', 'char-profile'];

(async () => {
  cleanPlugins();
  for (const id of IDS) fs.cpSync('/home/claude/lychee-plugins/plugins/' + id, path.join(PDIR, id), { recursive: true });
  const bld = spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  if (bld.status !== 0) { console.log(bld.stderr); process.exit(1); }
  execSync('bash ' + __dirname + '/reset.sh', { stdio: 'ignore' });

  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' });
  const AU = (await api('apiSaveAu', tA, { name: '제국 AU', chat: false })).id;

  // ── 1. 서버: 구분 확인·검사·권한 ──
  check('없는 구분은 거절', /없는 구분/.test(await pfail(tA, 'dday', 'list', 99)) && /없는 구분/.test(await pfail(tA, 'timeline', 'list', 99)) && /없는 구분/.test(await pfail(tA, 'char-profile', 'list', 99)));
  check('로그인 없이 거절', !!(await pfail('bad-token', 'dday', 'list', 0)));
  check('디데이: 없는 날짜 거절', /날짜/.test(await pfail(tA, 'dday', 'save', 0, { title: 'x', date: '2027-02-29' })));
  check('디데이: 이름 필수', /이름/.test(await pfail(tA, 'dday', 'save', 0, { title: ' ', date: '2026-01-01' })));
  check('디데이: 배경 주소는 https만', /https/.test(await pfail(tA, 'dday', 'save', 0, { title: 'x', date: '2026-01-01', style: { image: "javascript:alert(1)" } })));
  check('디데이: 배경 주소에 CSS를 깨는 글자(역슬래시·따옴표·괄호) 거절', /https/.test(await pfail(tA, 'dday', 'save', 0, { title: 'x', date: '2026-01-01', style: { image: 'https://x.example/a\\27);b.png' } })) && /https/.test(await pfail(tA, 'dday', 'save', 0, { title: 'x', date: '2026-01-01', style: { image: "https://x.example/a').png" } })));
  const d1 = await pcall(tA, 'dday', 'save', AU, { title: '처음 만난 날', date: '2026-03-14', fromOne: true, style: { bg: 'red;x', ink: '#FFFFFF', dim: 999 } });
  check('디데이: 틀린 색은 기본값, 어둡게는 80까지', d1.style.bg === '#f2e9e4' && d1.style.ink === '#ffffff' && d1.style.dim === 80 && d1.fromOne === true, d1);
  check('디데이: 구분마다 따로', (await pcall(tB, 'dday', 'list', AU)).items.length === 1 && (await pcall(tB, 'dday', 'list', 0)).items.length === 0);
  check('연표: 연도는 숫자', /연도/.test(await pfail(tA, 'timeline', 'save', AU, { title: '사건', year: '' })) && /연도/.test(await pfail(tA, 'timeline', 'save', AU, { title: '사건', year: '천년' })));
  const e1 = await pcall(tA, 'timeline', 'save', AU, { title: '첫 만남', year: 1024, month: 3, members: [1, 2, 77], content: '본문' });
  check('연표: 없는 멤버는 빠짐', JSON.stringify(e1.members) === '[1,2]' && e1.month === 3, e1);
  check('연표: 기본 수식어', (await pcall(tB, 'timeline', 'saveEra', AU, '제국력')).era === '제국력' && (await pcall(tA, 'timeline', 'list', AU)).era === '제국력');
  check('간단 프로필: 표 항목 이름 필수', /항목/.test(await pfail(tA, 'char-profile', 'saveMine', AU, { rows: [{ k: '', v: '27' }] })));
  const mine = await pcall(tA, 'char-profile', 'saveMine', AU, { text: '북부의 기사', rows: [{ k: '나이', v: '27' }] });
  check('간단 프로필: 내 카드는 내 번호로', mine.uid === 1 && (await pcall(tB, 'char-profile', 'get', AU, 1)).text === '북부의 기사' && (await pcall(tB, 'char-profile', 'get', AU, 2)) === null);
  check('간단 프로필: 다른 사람 카드는 못 고침(saveMine은 언제나 내 것)', (await pcall(tB, 'char-profile', 'saveMine', AU, { text: '엘레나' })).uid === 2 && (await pcall(tA, 'char-profile', 'get', AU, 1)).text === '북부의 기사');
  const pg = await pcall(tB, 'char-profile', 'savePage', AU, { title: '대장장이 한스', text: '대장간 주인' });
  check('간단 프로필: 별도 페이지는 누구나 고침', (await pcall(tA, 'char-profile', 'savePage', AU, Object.assign({}, pg, { text: '성문 앞 대장간' }))).text === '성문 앞 대장간');
  check('간단 프로필: 없는 멤버 거절', /멤버/.test(await pfail(tA, 'char-profile', 'get', AU, 9)));
  const enc = execSync(`npx wrangler d1 execute DB --local --json --command "SELECT v FROM meta WHERE k LIKE 'pkv:%'"`, { cwd: WORKER, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  check('플러그인 자료는 암호화해 저장', !/처음 만난 날|첫 만남|북부의 기사|대장장이/.test(enc) && /enc|"v"/.test(enc));
  const b0 = await api('apiBootstrap', tA, {});
  check('첫 화면에 플러그인 자료 변경 번호', b0.plugRev && b0.plugRev.dday >= 1 && b0.plugRev.timeline >= 2 && b0.plugRev['char-profile'] >= 3, b0.plugRev);

  // ── 2. 화면 ──
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const csp = [];
  const mk = async (tok, vp) => {
    const c = await b.newContext({ viewport: vp, acceptDownloads: true });
    await c.addInitScript(t => localStorage.setItem('rp.token', t), tok);
    const p = await c.newPage();
    p.on('pageerror', e => errors.push(String(e)));
    p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) { errors.push(m.text()); if (/Content Security Policy/.test(m.text())) csp.push(m.text()); } });
    return p;
  };
  const A = await mk(tA, { width: 1200, height: 900 });
  const B = await mk(tB, { width: 400, height: 860 });
  await A.goto(BASE); await A.waitForSelector('#feed');
  await B.goto(BASE); await B.waitForSelector('#feed');

  const rail = await A.$$eval('#rail-plugins .nav', els => els.map(e => e.textContent.trim()));
  check('왼쪽 메뉴에는 [기타 기능] 하나', JSON.stringify(rail) === '["기타 기능"]', rail);
  await A.click('#rail-plugins [data-nav="extras"]');
  await A.waitForSelector('.extras-page');
  const extras = await A.$$eval('.extras-page [data-nav^="x:"] b', els => els.map(e => e.textContent.trim()));
  check('기타 기능: 설정처럼 목록(설명 포함)', ['디데이', '연표', '프로필 모음'].every(x => extras.includes(x)) && (await A.$$('.extras-page .set-text small')).length === 3 && (await A.textContent('#view-title')) === '기타 기능', extras);
  check('기타 기능에 메뉴 불', !!(await A.$('#rail-plugins [data-nav="extras"][aria-current="page"]')));
  await A.click('.extras-page [data-nav="x:timeline:list"]');
  await A.waitForSelector('.tl-add');
  check('목록에서 연 화면: 기타 기능에 불, 뒤로 가기 단추', !!(await A.$('#rail-plugins [data-nav="extras"][aria-current="page"]')) && !(await A.$eval('.topbar .back', b => b.hidden)));
  await A.click('.topbar .back');
  await A.waitForSelector('.extras-page');
  check('뒤로 가면 기타 기능 목록', /#\/extras$/.test(A.url()));
  await B.click('.tabbar [data-nav="more"]');
  await B.waitForSelector('.menu-list');
  check('휴대폰 더보기에는 [기타 기능] 하나', (await B.$$('.menu-list [data-nav^="x:"]')).length === 0 && !!(await B.$('.menu-list [data-nav="extras"]')));
  await B.click('.menu-list [data-nav="extras"]');
  await B.waitForSelector('.extras-page');
  check('휴대폰: 더보기 → 기타 기능 목록', (await B.$$('.extras-page [data-nav^="x:"]')).length === 3);

  // 디데이: 구분 칸 단추로 열면 그 구분, 뒤로 가기는 구분 화면
  await A.click('.rail [data-nav="aus"]');
  await A.waitForSelector('.au-card');
  const links = await A.$$eval('.au-card [data-nav^="x:"]', els => els.map(e => e.textContent.trim()));
  check('구분 칸에 플러그인 단추', ['디데이', '연표', '프로필 모음'].every(x => links.includes(x)), links);
  await A.click('.au-card [data-nav="x:dday:list"]');
  await A.waitForSelector('.dd-page .dd-card');
  check('구분 칸에서 열면 그 구분의 디데이·주소', (await A.$eval('.dd-au select', s => s.value)) === String(AU) && /#\/x\/dday\/list\/\d+$/.test(A.url()) && (await A.textContent('#view-title')) === '디데이', A.url());
  check('디데이 계산(1일째부터)', /D\+\d+/.test(await A.textContent('.dd-card .dd-big')) && /일째/.test(await A.textContent('.dd-card .dd-date')));
  await A.click('.dd-add');
  await A.fill('.dd-form [name=title]', '엘레나 생일');
  await A.fill('.dd-form [name=date]', '2001-12-25');
  await A.check('.dd-form [name=repeat]');
  await A.click('.dd-form [type=submit]');
  await A.waitForFunction(() => document.querySelectorAll('.dd-v-card .dd-card').length === 2);
  check('매년 반복은 남은 날(D-)과 주년', /D-(\d+|DAY)/.test(await A.$$eval('.dd-card .dd-big', els => els[1].textContent)) && /주년/.test(await A.$$eval('.dd-card .dd-date', els => els[1].textContent)));
  await A.click('[data-view="icon"]');
  check('아이콘 보기', (await A.$$('.dd-v-icon .dd-icon .dd-circle')).length === 2);
  await A.click('[data-view="list"]');
  check('목록 보기, 보기 방식은 기기에 기억', (await A.$$('.dd-v-list .dd-row')).length === 2 && (await A.evaluate(() => localStorage.getItem('rp.pl.dday.view'))) === '"list"');
  await A.click('.dd-row');
  await A.waitForSelector('.dd-detail');
  const [dl] = await Promise.all([A.waitForEvent('download'), A.click('[data-x="export"]')]);
  const png = fs.readFileSync(await dl.path());
  check('이미지로 저장(PNG, 1920×1080 16:9)', png.slice(1, 4).toString() === 'PNG' && png.length > 2000 && png.readUInt32BE(16) === 1920 && png.readUInt32BE(20) === 1080, [png.length, png.readUInt32BE(16), png.readUInt32BE(20)]);
  fs.writeFileSync(SHOTS + '/pl-dday-export.png', png);
  await A.keyboard.press('Escape');
  await A.goBack();
  await A.waitForSelector('.au-card');
  check('뒤로 가기는 구분 화면', (await A.textContent('#view-title')) === '구분');

  // 상대가 바꾸면 내 화면이 다시 그려짐(실시간)
  await B.goto(BASE + '#/x/dday/list/' + AU); await B.reload();
  await B.waitForSelector('.dd-page');
  const nB = (await B.$$('.dd-card, .dd-icon, .dd-row')).length;
  await pcall(tA, 'dday', 'save', AU, { title: '전쟁 끝난 날', date: '2025-05-01' });
  await B.waitForFunction(n => document.querySelectorAll('.dd-card, .dd-icon, .dd-row').length === n + 1, nB, { timeout: 15000 }).catch(() => {});
  check('상대가 추가하면 내 화면에 바로', (await B.$$('.dd-card, .dd-icon, .dd-row')).length === nB + 1);
  await B.screenshot({ path: SHOTS + '/pl-dday-mobile.png' });

  // 연표
  await A.goto(BASE + '#/x/timeline/list/' + AU); await A.reload();
  await A.waitForSelector('.tl-page .tl-ev');
  await A.click('.tl-add');
  await A.fill('.tl-form [name=year]', '1019');
  await A.fill('.tl-form [name=title]', '제국 건국');
  await A.click('.tl-form [type=submit]');
  await A.waitForFunction(() => document.querySelectorAll('.tl-ev').length === 2);
  const order = await A.$$eval('.tl-ev .tl-when', els => els.map(e => e.textContent));
  check('연표: 연도 순, 수식어 붙음', JSON.stringify(order) === JSON.stringify(['제국력 1019년', '제국력 1024년 3월']), order);
  check('연표: 관련 멤버 모두면 공통', (await A.$$eval('.tl-who', els => els.map(e => e.textContent.trim()))).every(t => t === '공통'));
  await A.click('[data-order="desc"]');
  check('연표: 최신 순', (await A.$$eval('.tl-ev .tl-title', els => els.map(e => e.textContent)))[0] === '첫 만남');
  await A.click('[data-edit]');
  await A.uncheck('.tl-form input[name=m][value="2"]');
  await A.click('.tl-form [type=submit]');
  await A.waitForFunction(() => /로타르/.test(document.querySelector('.tl-who').textContent));
  await A.click('[data-filter="2"]');
  check('연표: 엘레나로 거르면 공통 사건만', JSON.stringify(await A.$$eval('.tl-ev .tl-title', els => els.map(e => e.textContent))) === JSON.stringify(['제국 건국']));
  await A.screenshot({ path: SHOTS + '/pl-timeline.png', fullPage: true });

  // 간단 프로필: 프로필 탭 줄의 [프로필] 단추 → 프로필 페이지
  await A.goto(BASE + '#/user/1'); await A.reload();
  await A.waitForSelector('.p-tabs');
  check('프로필 탭은 그대로, 탭 줄에 [프로필] 단추', !(await A.$$eval('.p-tablist button', els => els.map(e => e.textContent))).includes('프로필') && /프로필/.test(await A.textContent('.p-tabs .p-tab-go')));
  await A.click('.au-chip[data-au=""]').catch(() => {});
  await A.click('.p-tabs .p-tab-go');
  await A.waitForSelector('.cp-page [data-x="edit"]');
  check('소개 페이지: 주소·제목, 모든 글이면 기본 구분(비어 있음, 작성 단추)', /#\/x\/char-profile\/card\/0\/1$/.test(A.url()) && (await A.textContent('#view-title')) === '로타르 프로필' && /아직 프로필이 없습니다/.test(await A.textContent('.cp-page')) && /프로필 작성/.test(await A.textContent('.cp-page [data-x="edit"]')), A.url());
  check('내 소개 페이지는 내 프로필에 불', !!(await A.$('.rail [data-nav="profile"][aria-current="page"]')));
  await A.click('.topbar .back');
  await A.waitForSelector('.p-tabs .p-tab-go');
  check('뒤로 가면 프로필', /#\/user\/1$/.test(A.url()));
  // 프로필 모음 → 멤버 칸 → 그 구분의 소개 페이지
  await A.goto(BASE + '#/x/char-profile/list'); await A.reload();
  await A.waitForSelector('.cp-page');
  await A.selectOption('.cp-au select', String(AU));
  await A.waitForFunction(au => location.hash === '#/x/char-profile/list/' + au && document.querySelector('.cp-tile[data-page]'), AU);
  check('프로필 모음: 멤버와 별도 페이지', (await A.$$eval('.cp-tile b', els => els.map(e => e.textContent))).join() === '로타르,엘레나,대장장이 한스');
  await A.click('.cp-tile[data-uid="1"]');
  await A.waitForSelector('.cp-page .cp-table');
  check('멤버 칸 → 그 구분의 소개 페이지', A.url().endsWith('#/x/char-profile/card/' + AU + '/1') && /나이/.test(await A.textContent('.cp-page .cp-table')) && /북부의 기사/.test(await A.textContent('.cp-page')) && (await A.$eval('.cp-au select', s => s.value)) === String(AU), A.url());
  await A.click('.cp-page [data-x="edit"]');
  await A.waitForSelector('.cp-form');
  await A.click('[data-x="addrow"]');
  await A.fill('.cp-row:last-child [name=k]', '직업');
  await A.fill('.cp-row:last-child [name=v]', '기사');
  await A.click('.cp-form [type=submit]');
  await A.waitForFunction(() => /직업/.test(document.querySelector('.cp-page').textContent));
  check('내 소개 고치기(표 줄 추가)', (await A.$$('.cp-page .cp-table tr')).length === 2);
  await A.screenshot({ path: SHOTS + '/pl-profile-card.png' });
  // 소개 페이지 안에서 구분 바꾸기
  await A.selectOption('.cp-au select', '0');
  await A.waitForFunction(() => /\/card\/0\/1$/.test(location.hash) && /아직 프로필이 없습니다/.test((document.querySelector('.cp-page') || {}).textContent || ''));
  check('소개 페이지에서 구분 바꾸기', true);
  // 상대 화면: 수정 단추 없음
  await B.goto(BASE + '#/user/1'); await B.reload();
  await B.waitForSelector('.p-tabs .p-tab-go');
  await B.click('.p-tabs .p-tab-go');
  await B.waitForSelector('.cp-page');
  check('남의 소개에는 수정 단추 없음, 메뉴 불 없음', !(await B.$('.cp-page [data-x="edit"]')) && !(await B.$('.tabbar [data-nav="profile"][aria-current="page"]')));
  // 별도 페이지 추가 → 그 페이지로
  await A.goto(BASE + '#/x/char-profile/list/' + AU); await A.reload();
  await A.waitForSelector('.cp-page');
  await A.click('[data-x="add"]');
  await A.fill('.cp-form [name=title]', '수비대장 브루노');
  await A.fill('.cp-form [name=text]', '로타르의 상관.');
  await A.click('.cp-form [type=submit]');
  await A.waitForSelector('.cp-title');
  check('별도 페이지 추가 → 그 페이지', (await A.textContent('#view-title')) === '수비대장 브루노' && /#\/x\/char-profile\/view\/\d+\/[a-z0-9]+$/.test(A.url()), A.url());
  await A.click('[data-x="del"]');
  await A.click('.confirm [data-c="1"]');
  await A.waitForSelector('.cp-grid');
  check('별도 페이지 삭제 → 모음으로', !(await A.$$eval('.cp-tile b', els => els.map(e => e.textContent))).includes('수비대장 브루노'));

  // ── 3. 끄면 메뉴·단추·탭이 사라지고 주소로 열어도 안내 ──
  // 코드 플러그인 켜고 끄기는 [더보기] > [플러그인]의 칸으로
  await A.goto(BASE + '#/plugins'); await A.reload();
  await A.waitForSelector('[data-pl="dday"] [data-pl-on]');
  await A.uncheck('[data-pl="dday"] [data-pl-on]');
  await A.waitForTimeout(800);
  await A.goto(BASE + '#/extras'); await A.reload();
  await A.waitForSelector('.extras-page');
  check('끄면 기타 기능 목록에서 사라짐', !(await A.$('.extras-page [data-nav="x:dday:list"]')) && !!(await A.$('.extras-page [data-nav="x:timeline:list"]')));
  await A.goto(BASE + '#/x/dday/list/0'); await A.reload();
  await A.waitForFunction(() => /열 수 없습니다/.test((document.querySelector('#view .empty') || {}).textContent || ''), null, { timeout: 10000 }).catch(() => {});
  check('끈 플러그인 주소는 안내만', /열 수 없습니다/.test(await A.textContent('#view .empty')));
  check('끈 플러그인 서버 기능도 멈춤', /꺼져 있습니다/.test(await pfail(tA, 'dday', 'list', 0)));
  await A.goto(BASE + '#/plugins'); await A.reload();
  await A.waitForSelector('[data-pl="dday"] [data-pl-on]');
  await A.check('[data-pl="dday"] [data-pl-on]');

  check('CSP 위반 없음', csp.length === 0, csp);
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
