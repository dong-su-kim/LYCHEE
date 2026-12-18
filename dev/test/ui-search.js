// 검색 화면(GitHub판): 메뉴·휴대폰 돋보기, 처음 안내, 찾기·표시, 한 글자 오류, 조건(구분·쓴 사람·기간·보관함)과 요약,
// 더 찾기, 타래에 다녀오면 그대로, 고친 글 표시 유지, 휴대폰
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-search.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const post = (t, txt, reply, au, cw) => api('apiCreatePost', t, txt, reply ? reply.id : 0, au || 0, cw || '');

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  const A = (await api('apiBootstrap', tA, {})).me.id, B = (await api('apiBootstrap', tB, {})).me.id;
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' });
  const auId = (await api('apiSaveAu', tA, { name: '황궁' })).id;
  const root = await post(tA, '라우에 저택의 응접실은 조용했다. 로타르는 찻잔을 내려놓았다.');
  const r1 = await post(tB, '엘레나가 창가에 서서 정원을 내려다보았다. “찻잔이 식었네요.”', root);
  const cwp = await post(tA, '로타르는 찻잔을 깨뜨렸다.', r1, 0, '유리 파편');
  const auP = await post(tB, '황궁의 찻잔은 금테를 둘렀다.', null, auId);
  const other = await post(tA, '아무 관계 없는 글');
  const many = [];
  for (let i = 0; i < 26; i++) many.push((await post(i % 2 ? tA : tB, `기록 ${i}: 오래된 편지를 정리했다.`)).id);

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 1200, height: 900 } });
  await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const P = await ctx.newPage();
  P.on('pageerror', e => errors.push(String(e)));
  P.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
  await P.goto(BASE);
  await P.waitForSelector('#feed .post');

  // 메뉴
  check('넓은 화면: 왼쪽 메뉴에 검색(알림 다음)', await P.isVisible('.rail .nav[data-nav="search"]') && await P.$eval('.rail .nav[data-nav="search"]', el => el.previousElementSibling.dataset.nav) === 'notifs');
  check('넓은 화면: 위쪽 돋보기는 숨김', !(await P.isVisible('.top-search')));
  await P.click('.rail .nav[data-nav="search"]');
  await P.waitForSelector('#search-form');
  check('검색 화면: 제목·주소·메뉴 불', (await P.textContent('#view-title')) === '검색' && (await P.evaluate(() => location.hash)) === '#/search' && await P.$eval('.rail .nav[data-nav="search"]', el => el.getAttribute('aria-current')) === 'page');
  check('처음: 안내와 입력 칸에 초점', /낱말을 넣고/.test(await P.textContent('#slist')) && await P.evaluate(() => document.activeElement.id) === 'search-q');
  await P.screenshot({ path: 'shots/search-0-empty.png', clip: { x: 300, y: 0, width: 620, height: 520 } });

  // 한 글자 낱말만
  await P.fill('#search-q', '잔');
  await P.press('#search-q', 'Enter');
  await P.waitForFunction(() => /두 글자/.test(document.querySelector('#search-err').textContent));
  check('한 글자만 넣으면 칸 아래 안내', /두 글자 이상/.test(await P.textContent('#search-err')));

  // 찾기
  await P.fill('#search-q', '찻잔');
  await P.click('#search-form [type=submit]');
  await P.waitForFunction(() => document.querySelectorAll('#slist .post').length >= 3);
  let ids = await P.$$eval('#slist > .post', els => els.map(el => +el.dataset.id));
  check('찾기: 최근 글부터 네 개', JSON.stringify(ids) === JSON.stringify([auP.id, cwp.id, r1.id, root.id]), ids);
  check('한 글자 오류 문구는 지워짐', (await P.textContent('#search-err')) === '');
  const marks = await P.$$eval('#slist mark.hit', els => els.map(e => e.textContent));
  check('찾은 낱말에 표시(본문)', marks.filter(t => t === '찻잔').length >= 4, marks);
  check('CW 글은 본문을 펼치지 않음', await P.$eval(`#slist .post[data-id="${cwp.id}"] .post-text`, el => el.hidden || getComputedStyle(el).display === 'none'));
  check('결과 줄: 개수', /4개/.test(await P.textContent('#search-note')));
  check('더 없으면 [더 찾기] 없음', !(await P.$('#smore button')));
  await P.screenshot({ path: 'shots/search-1-results.png', clip: { x: 300, y: 0, width: 620, height: 900 } });

  // CW 문구에서도
  await P.fill('#search-q', '파편');
  await P.press('#search-q', 'Enter');
  await P.waitForFunction(id => { const l = document.querySelectorAll('#slist > .post'); return l.length === 1 && +l[0].dataset.id === id; }, cwp.id);
  check('CW 문구에서 찾고 표시', (await P.$$eval('#slist .cw-text mark.hit', e => e.length)) === 1);

  // 조건
  await P.fill('#search-q', '찻잔');
  await P.press('#search-q', 'Enter');
  await P.waitForFunction(() => document.querySelectorAll('#slist > .post').length === 4);
  await P.click('[data-act="search-opts"]');
  check('조건 펼치기', await P.isVisible('#search-filters') && await P.$eval('[data-act="search-opts"]', el => el.getAttribute('aria-expanded')) === 'true');
  await P.selectOption('#search-filters select[name=au]', String(auId));
  await P.waitForFunction(id => { const l = document.querySelectorAll('#slist > .post'); return l.length === 1 && +l[0].dataset.id === id; }, auP.id);
  check('구분을 고르면 바로 다시 찾음', true);
  check('조건 수 표시', (await P.textContent('[data-act="search-opts"] b')) === '1');
  await P.selectOption('#search-filters select[name=au]', '');
  await P.selectOption('#search-filters select[name=who]', 'u:' + B);
  await P.waitForFunction(() => document.querySelectorAll('#slist > .post').length === 2);
  ids = await P.$$eval('#slist > .post', els => els.map(el => +el.dataset.id));
  check('쓴 사람으로 거르기', JSON.stringify(ids) === JSON.stringify([auP.id, r1.id]), ids);
  await P.screenshot({ path: 'shots/search-2-filters.png', clip: { x: 300, y: 0, width: 620, height: 700 } });
  await P.click('[data-act="search-opts"]');
  check('조건을 접으면 요약', (await P.textContent('#search-sum')) === '엘레나', await P.textContent('#search-sum'));
  await P.click('[data-act="search-opts"]');
  await P.click('[data-act="search-clear"]');
  await P.waitForFunction(() => document.querySelectorAll('#slist > .post').length === 4);
  check('조건 지우기', !(await P.$('[data-act="search-opts"] b')) && await P.$eval('#search-filters select[name=who]', el => el.value) === '' && await P.isHidden('[data-act="search-clear"]'));
  // 기간: 내일부터 → 없음
  const tomorrow = await P.evaluate(() => { const d = new Date(Date.now() + 86400000); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); });
  await P.fill('#search-filters input[name=from]', tomorrow);
  await P.dispatchEvent('#search-filters input[name=from]', 'change');
  await P.waitForFunction(() => /검색 결과가 없습니다/.test(document.querySelector('#slist').textContent));
  check('기간: 내일부터면 없음', true);
  await P.click('[data-act="search-clear"]');
  await P.waitForFunction(() => document.querySelectorAll('#slist > .post').length === 4);
  // 보관함 타래만
  await api('apiSaveThread', tA, root.id, true);
  await P.check('#search-filters input[name=saved]');
  await P.waitForFunction(() => document.querySelectorAll('#slist > .post').length === 3);
  ids = await P.$$eval('#slist > .post', els => els.map(el => +el.dataset.id));
  check('보관함에 담은 타래만', JSON.stringify(ids) === JSON.stringify([cwp.id, r1.id, root.id]), ids);
  await P.click('[data-act="search-clear"]');
  await P.click('[data-act="search-opts"]');

  // 더 찾기(26개 → 20 + 6)
  await P.fill('#search-q', '편지를 정리');
  await P.press('#search-q', 'Enter');
  await P.waitForFunction(() => document.querySelectorAll('#slist > .post').length === 20);
  check('첫 쪽 20개와 [더 찾기]', await P.isVisible('#smore [data-act="search-more"]') && /20개 찾음, 더 있을 수/.test(await P.textContent('#search-note')));
  await P.click('#smore [data-act="search-more"]');
  await P.waitForFunction(() => document.querySelectorAll('#slist > .post').length === 26);
  ids = await P.$$eval('#slist > .post', els => els.map(el => +el.dataset.id));
  check('더 찾기: 이어서 6개, 순서대로', JSON.stringify(ids) === JSON.stringify(many.slice().reverse()) && !(await P.$('#smore button')), ids.length);

  // 타래에 다녀오면 검색어·결과·스크롤 그대로
  await P.$eval(`#slist .post[data-id="${many[10]}"]`, el => el.scrollIntoView({ block: 'center' }));
  await P.waitForTimeout(200);
  const y0 = await P.evaluate(() => scrollY);
  await P.click(`#slist .post[data-id="${many[10]}"] .post-text`);
  await P.waitForSelector('#thread-list .post');
  await P.click('.topbar .back');
  await P.waitForSelector('#slist .post');
  await P.waitForTimeout(300);
  check('타래에서 돌아오면 그대로(검색어·결과·위치)', (await P.inputValue('#search-q')) === '편지를 정리' && (await P.$$('#slist > .post')).length === 26 && Math.abs((await P.evaluate(() => scrollY)) - y0) < 40, [await P.evaluate(() => scrollY), y0]);
  check('돌아와도 표시 그대로', (await P.$$('#slist mark.hit')).length >= 26);
  // 마음을 찍어 글이 다시 그려져도 표시 유지
  await P.click(`#slist .post[data-id="${many[25]}"] [data-act="like"]`).catch(() => {});
  await P.waitForTimeout(500);
  check('글을 다시 그려도 표시 유지', (await P.$$(`#slist .post[data-id="${many[25]}"] mark.hit`)).length >= 1);

  // 휴대폰: 위쪽 돋보기
  const M = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await M.addInitScript(t => localStorage.setItem('rp.token', t), tB);
  const PM = await M.newPage();
  PM.on('pageerror', e => errors.push(String(e)));
  await PM.goto(BASE);
  await PM.waitForSelector('#feed .post');
  check('휴대폰: 위쪽 돋보기', await PM.isVisible('.top-search'));
  await PM.click('.top-search');
  await PM.waitForSelector('#search-form');
  check('휴대폰: 검색 화면에서는 돋보기 숨김', !(await PM.isVisible('.top-search')));
  await PM.fill('#search-q', '찻잔');
  await PM.press('#search-q', 'Enter');
  await PM.waitForFunction(() => document.querySelectorAll('#slist > .post').length === 4);
  await PM.click('[data-act="search-opts"]');
  const over = await PM.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  check('휴대폰: 조건을 펼쳐도 가로로 넘치지 않음', !over);
  await PM.screenshot({ path: 'shots/search-3-mobile.png' });
  await PM.click('[data-act="search-opts"]');
  await PM.screenshot({ path: 'shots/search-4-mobile-results.png' });

  // 관리 계정: 검색 색인 상태와 다시 만들기
  const AD = await (await b.newContext({ viewport: { width: 1100, height: 900 } })).newPage();
  AD.on('pageerror', e => errors.push(String(e)));
  await AD.goto(BASE + '#/admin');
  await AD.waitForSelector('#adm-login');
  await AD.fill('#adm-login input[name=key]', 'lychee-test-admin-key-2026');
  await AD.click('#adm-login [type=submit]');
  await AD.waitForSelector('#adm-search');
  check('관리: 검색 색인 상태(다 넣음)', /모든 글을 색인했습니다/.test(await AD.textContent('#adm-search')) && /하루에 20,000개씩/.test(await AD.textContent('#adm-search')), await AD.textContent('#adm-search'));
  await AD.click('[data-adm="search-rebuild"]');
  await AD.waitForSelector('#modal .confirm');
  check('관리: 다시 만들기 전에 확인', /처음부터 다시/.test(await AD.textContent('#modal .confirm')));
  await AD.click('#modal [data-c="1"]');
  await AD.waitForFunction(() => /색인하는 중입니다/.test(document.querySelector('#adm-search').textContent));
  check('관리: 다시 만들기 시작(예전 글 남음)', /이전 글이 남았습니다/.test(await AD.textContent('#adm-search')));
  await AD.screenshot({ path: 'shots/search-5-admin.png', fullPage: false, clip: { x: 0, y: (await AD.$eval('#adm-search', el => el.getBoundingClientRect().top + scrollY)) - 10, width: 1100, height: 200 } }).catch(() => {});
  // 검색하면(알람이 이어서 넣음) 결과는 그대로
  await P.waitForTimeout(3000);
  await P.fill('#search-q', '찻잔');
  await P.press('#search-q', 'Enter');
  await P.waitForFunction(() => document.querySelectorAll('#slist > .post').length === 4);
  check('다시 만든 뒤에도 같은 결과', true);

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
