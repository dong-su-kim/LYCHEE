// 관리 계정 화면(사이트 주소/#/admin): 관리 키로 들어가 잠금·계정·글 조치, 두 사람의 화면에 잠금·임시 비밀번호 안내
// 빈 DB로 띄운 서버(./reset.sh, .dev.vars의 ADMIN_KEY)에 대고 돌립니다: node ui-admin.js  (SHOTS=폴더 로 화면 저장)
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = process.env.SHOTS || '';
const KEY = 'lychee-test-admin-key-2026';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const proofOf = (pw, salt, it) => nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), it, 32, 'sha256').toString('base64');
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: proofOf(pw, salt, 600000) })).token; };
const login = async (handle, pw) => { const s = await api('apiLoginSalt', { handle }); return (await api('apiLogin', { handle, proof: proofOf(pw, s.salt, s.it) })).token; };
const shot = async (P, name) => { if (SHOTS) await P.screenshot({ path: SHOTS + '/' + name + '.png' }); };

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#3b6ea5' });
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#a5662a' });
  const au = (await api('apiSaveAu', tA, { name: '현대 AU' })).id;
  await api('apiSaveAuProfile', tB, au, { name: '엘레나 (현대)', avatarUrl: '', color: '' });
  const root = await api('apiCreatePost', tA, '창문을 두드리는 소리에 고개를 들었다.', 0, 0, '');
  const reply = await api('apiCreatePost', tB, '@lothar 늦었지? 문 열어 줘.', root.id, 0, '');
  const third = await api('apiCreatePost', tA, '열쇠는 화분 밑에 있다고 했잖아.', reply.id, 0, '');
  const modern = await api('apiCreatePost', tB, '편의점 앞에서 기다리는 중.', 0, au, '늦은 밤');

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const watch = P => {
    P.on('pageerror', e => errors.push(String(e)));
    P.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
  };
  // 관리 화면(사람 로그인이 남아 있는 브라우저여도 따로)
  const actx = await b.newContext({ viewport: { width: 1100, height: 900 } });
  await actx.addInitScript(t => { localStorage.setItem('rp.token', t); }, tA);
  const A = await actx.newPage();
  watch(A);
  await A.goto(BASE + '#/admin');
  await A.waitForSelector('#adm-login');
  check('#/admin: 관리 키 입력 화면(사람 화면은 열지 않음)', await A.isVisible('#admin') && !(await A.isVisible('#shell')) && /관리 키\(ADMIN_KEY\)/.test(await A.textContent('#admin-body')));
  await shot(A, 'a1-login');
  await A.fill('#adm-login input[name=key]', 'not-the-key-123456');
  await A.click('#adm-login [type=submit]');
  await A.waitForFunction(() => /관리 키가 맞지 않습니다/.test(document.querySelector('#adm-login .form-err').textContent));
  check('틀린 관리 키 안내', true);
  await A.fill('#adm-login input[name=key]', KEY);
  await A.click('#adm-login [type=submit]');
  await A.waitForSelector('#adm-posts .adm-post');
  check('들어가면 잠금·계정·글', await A.isVisible('#adm-lock') && (await A.$$('.adm-user')).length === 2);
  check('토큰은 이 탭에만', await A.evaluate(() => !!sessionStorage.getItem('rp.admin') && !Object.keys(localStorage).some(k => /admin/.test(k))));
  const users = await A.$$eval('.adm-user', els => els.map(e => e.querySelector('.adm-u-name').textContent.replace(/\s+/g, ' ').trim() + ' / ' + e.querySelector('.adm-u-meta').textContent));
  check('계정: 이름·아이디·로그인한 기기', /로타르 @lothar/.test(users[0]) && /로그인한 기기 1곳/.test(users[0]) && /엘레나 @elena/.test(users[1]), users);
  const cards = await A.$$eval('#adm-posts .adm-post', els => els.map(e => ({ name: e.querySelector('.post-head strong').textContent, tags: Array.from(e.querySelectorAll('.adm-tag')).map(t => t.textContent), cw: !!e.querySelector('.cw-box') })));
  check('글 목록: 최근 글부터, 구분 프로필 이름과 구분·답글 표시', cards.length === 4 && cards[0].name === '엘레나 (현대)' && cards[0].tags.join() === '구분 현대 AU' && cards[0].cw && cards[1].tags.join() === '답글', cards);
  check('글 수', /보이는 글 4개/.test(await A.textContent('#adm-count')));
  await shot(A, 'a2-console');

  // 사람 화면(엘레나): 실시간으로 바뀌는지 봅니다
  const uctx = await b.newContext({ viewport: { width: 1000, height: 800 } });
  await uctx.addInitScript(t => { localStorage.setItem('rp.token', t); localStorage.setItem('rp.homeAu', 'all'); }, tB);
  const U = await uctx.newPage();
  watch(U);
  await U.goto(BASE);
  await U.waitForSelector(`#feed .post[data-id="${reply.id}"]`);
  check('사람 화면: 안내 없음', await U.isHidden('#site-notice'));

  // 1) 타래 보기
  await A.click(`#adm-posts .adm-post[data-pid="${reply.id}"] [data-adm="thread"]`);
  await A.waitForSelector('.adm-thread .adm-post.is-focus');
  const tids = await A.$$eval('.adm-thread .adm-post', els => els.map(e => +e.dataset.pid));
  check('타래 보기: 처음부터 순서대로, 고른 글 강조', tids.join() === [root.id, reply.id, third.id].join() && +(await A.getAttribute('.adm-post.is-focus', 'data-pid')) === reply.id, tids);
  // 2) 숨기기(타래에서) → 사람 화면에서 사라짐
  await A.click(`.adm-thread .adm-post[data-pid="${reply.id}"] [data-adm="hide"]`);
  await A.waitForSelector(`.adm-thread .adm-post.is-hidden[data-pid="${reply.id}"]`);
  check('숨기기: 숨김 표시와 다시 보이기 버튼', /숨김/.test(await A.textContent(`.adm-post[data-pid="${reply.id}"] .adm-tags`)) && (await A.textContent(`.adm-post[data-pid="${reply.id}"] [data-adm="hide"]`)) === '다시 보이기');
  check('숨긴 글도 관리 화면에서는 내용 그대로', /문 열어 줘/.test(await A.textContent(`.adm-post[data-pid="${reply.id}"]`)));
  await shot(A, 'a3-thread-hidden');
  await U.waitForSelector(`#feed .post[data-id="${reply.id}"]`, { state: 'detached', timeout: 15000 });
  check('사람 화면: 숨긴 글이 바로 사라짐', true);
  await A.click('[data-adm="back"]');
  await A.waitForSelector('#adm-posts [data-adm="thread"]');
  check('글 목록으로 돌아옴(숨김 반영)', await A.$(`#adm-posts .adm-post.is-hidden[data-pid="${reply.id}"]`) !== null && /숨긴 글 1개/.test(await A.textContent('#adm-count')));
  // 숨긴 글만
  await A.check('[data-adm-hidden]');
  await A.waitForFunction(() => document.querySelectorAll('#adm-posts .adm-post').length === 1);
  check('숨긴 글만 보기', +(await A.getAttribute('#adm-posts .adm-post', 'data-pid')) === reply.id);
  await A.click(`#adm-posts .adm-post[data-pid="${reply.id}"] [data-adm="hide"]`);
  await A.waitForFunction(() => !document.querySelector('#adm-posts .adm-post'));
  check('다시 보이게 하면 숨긴 글 목록에서 빠짐', /숨긴 글이 없습니다/.test(await A.textContent('#adm-posts')));
  await U.waitForSelector(`#feed .post[data-id="${reply.id}"]`, { timeout: 15000 });
  check('사람 화면: 다시 보이게 한 글이 제자리에', await U.evaluate(id => { const ids = Array.from(document.querySelectorAll('#feed > .post')).map(e => +e.dataset.id); return ids.indexOf(id) >= 0; }, reply.id));
  await A.uncheck('[data-adm-hidden]');
  await A.waitForFunction(() => document.querySelectorAll('#adm-posts .adm-post').length === 4);
  // 쓴 사람으로 거르기
  await A.selectOption('[data-adm-user]', '1');
  await A.waitForFunction(() => document.querySelectorAll('#adm-posts .adm-post').length === 2);
  check('쓴 사람으로 거르기', (await A.$$eval('#adm-posts .post-head .handle', els => els.map(e => e.textContent))).every(h => h === '@lothar'));
  await A.selectOption('[data-adm-user]', '0');
  await A.waitForFunction(() => document.querySelectorAll('#adm-posts .adm-post').length === 4);

  // 3) 사이트 잠금
  await A.click('[data-adm="lock"]');
  await A.waitForSelector('#modal .confirm');
  check('잠그기 전에 확인', /글을 읽을 수만/.test(await A.textContent('#modal .confirm')));
  await A.click('#modal [data-c="1"]');
  await A.waitForSelector('#adm-lock.is-locked');
  check('잠금 상태와 잠금 풀기 버튼', /잠겨 있습니다/.test(await A.textContent('#adm-lock')) && (await A.textContent('[data-adm="lock"]')) === '잠금 풀기');
  await shot(A, 'a4-locked');
  await U.waitForSelector('#site-notice:not([hidden])', { timeout: 15000 });
  check('사람 화면: 잠금 안내', /사이트가 잠겨 있습니다/.test(await U.textContent('#site-notice')));
  await U.fill('.composer[data-key="home"] textarea', '잠긴 동안 써 본 글');
  await U.click('.composer[data-key="home"] button[type=submit]');
  await U.waitForFunction(() => /읽을 수만/.test(document.querySelector('#toast').textContent));
  check('잠긴 동안 글을 올리면 안내하고 쓴 글은 남김', (await U.inputValue('.composer[data-key="home"] textarea')) === '잠긴 동안 써 본 글');
  await shot(U, 'u1-locked');
  await A.click('[data-adm="lock"]');
  await A.waitForSelector('#adm-lock:not(.is-locked)');
  await U.waitForSelector('#site-notice[hidden]', { state: 'attached', timeout: 15000 });
  check('잠금을 풀면 안내가 사라짐', await U.isHidden('#site-notice'));
  await U.fill('.composer[data-key="home"] textarea', '');

  // 4) 임시 비밀번호
  await A.click('.adm-user:nth-child(2) [data-adm="temp-pw"]');
  await A.waitForSelector('#modal .confirm');
  check('임시 비밀번호 전에 확인', /@elena 계정의 비밀번호를 임시 비밀번호로/.test(await A.textContent('#modal .confirm')));
  await A.click('#modal [data-c="1"]');
  await A.waitForSelector('#modal .adm-pw input', { timeout: 30000 });
  const temp = await A.inputValue('#modal .adm-pw input');
  check('임시 비밀번호 창: 4자씩 세 덩이', /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/.test(temp) && !/[01ilo]/.test(temp), temp);
  await shot(A, 'a5-temp');
  await A.click('#modal [data-act="close"]');
  await A.waitForFunction(() => /임시 비밀번호 사용 중/.test(document.querySelector('#adm-users').textContent) && /로그인한 기기 없음/.test(document.querySelectorAll('.adm-user')[1].textContent));
  check('계정: 임시 비밀번호 사용 중, 로그아웃됨', true);
  // 엘레나의 화면은 다음 요청에서 로그인 화면으로
  await U.reload();
  await U.waitForSelector('#auth:not([hidden])', { timeout: 15000 });
  check('엘레나: 로그인 화면으로', true);
  await U.fill('#login-form input[name=handle]', 'elena');
  await U.fill('#login-form input[name=password]', temp);
  await U.click('#login-form [type=submit]');
  await U.waitForSelector('#site-notice:not([hidden])', { timeout: 30000 });
  check('임시 비밀번호로 로그인하면 바꾸라는 안내', /임시 비밀번호로 로그인했습니다/.test(await U.textContent('#site-notice')));
  await shot(U, 'u2-temp');
  await U.click('#site-notice [data-set="account"]');
  await U.waitForSelector('#pw-form');
  check('설정 → 계정: 임시 비밀번호 안내와 관리 계정 안내', await U.isVisible('#pw-temp-note') && /긴급 조치용 관리 계정이 있습니다/.test(await U.textContent('#view')));
  await shot(U, 'u3-account');
  await U.fill('#pw-form input[name=old]', temp);
  await U.fill('#pw-form input[name=pw1]', 'pw-elena-new');
  await U.fill('#pw-form input[name=pw2]', 'pw-elena-new');
  await U.click('#pw-form [type=submit]');
  await U.waitForFunction(() => /비밀번호를 변경했습니다/.test(document.querySelector('#toast').textContent), null, { timeout: 30000 });
  check('새 비밀번호로 바꾸면 안내가 사라짐', await U.isHidden('#site-notice') && !(await U.$('#pw-temp-note')));
  await A.click('[data-adm="logout"]').catch(() => {});
  await A.waitForSelector('#adm-login');
  await A.fill('#adm-login input[name=key]', KEY);
  await A.click('#adm-login [type=submit]');
  await A.waitForSelector('#adm-posts .adm-post');
  check('관리 로그아웃 뒤 다시 들어가면 임시 비밀번호 표시가 없어짐', !/임시 비밀번호 사용 중/.test(await A.textContent('#adm-users')));

  // 5) 모든 기기에서 로그아웃
  await login('lothar', 'pw-lothar-1');
  await A.reload();
  await A.waitForSelector('#adm-posts .adm-post');
  check('새로고침해도 이 탭에서는 로그인 유지', /로그인한 기기 2곳/.test(await A.textContent('.adm-user:nth-child(1)')));
  await A.click('.adm-user:nth-child(1) [data-adm="logout-user"]');
  await A.waitForSelector('#modal .confirm');
  await A.click('#modal [data-c="1"]');
  await A.waitForFunction(() => /기기 2곳에서 로그아웃했습니다/.test(document.querySelector('#toast').textContent));
  await A.waitForFunction(() => /로그인한 기기 없음/.test(document.querySelector('.adm-user:nth-child(1)').textContent));
  check('모든 기기에서 로그아웃', await A.isDisabled('.adm-user:nth-child(1) [data-adm="logout-user"]'));

  // 6) 삭제
  await A.click(`#adm-posts .adm-post[data-pid="${modern.id}"] [data-adm="delete"]`);
  await A.waitForSelector('#modal .confirm');
  check('삭제 전에 확인', /되돌릴 수 없습니다/.test(await A.textContent('#modal .confirm')));
  await A.click('#modal [data-c="1"]');
  await A.waitForFunction(id => !document.querySelector(`#adm-posts .adm-post[data-pid="${id}"]`), modern.id);
  check('삭제하면 목록에서 빠지고 글 수가 줄어듦', /보이는 글 3개/.test(await A.textContent('#adm-count')));
  await U.waitForSelector(`#feed .post[data-id="${modern.id}"]`, { state: 'detached', timeout: 15000 });
  check('사람 화면에서도 사라짐', true);

  // 7) 휴대폰 폭
  await A.setViewportSize({ width: 390, height: 844 });
  await A.waitForTimeout(200);
  const over = await A.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('휴대폰 폭: 옆으로 넘치지 않음', over <= 0, over);
  await shot(A, 'a6-mobile');

  // 8) 관리 토큰이 없어지면(키 변경 등) 다시 키를 물음
  await A.evaluate(() => sessionStorage.setItem('rp.admin', 'f'.repeat(64)));
  await A.reload();
  await A.waitForSelector('#adm-login');
  check('관리 로그인이 끝나면 키 입력 화면', /관리 로그인이 끝났습니다/.test(await A.textContent('#adm-login .form-err')));
  // 9) 뒤로 가기로 사람 화면에 가면 새로 열림
  await A.goto(BASE + '#/');
  await A.waitForSelector('#shell:not([hidden]), #auth:not([hidden])');
  check('관리 화면을 떠나면 평소 화면', await A.isHidden('#admin'));

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
