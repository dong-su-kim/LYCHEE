// 관리 계정의 사이트 설정(사이트 주소/#/admin): 관리 토큰으로 사이트 이름·로고·기본 꾸미기, 사이트 주소, 이미지 저장 위치, 자동 백업, 플러그인 켜기·끄기
// 빈 DB로 띄운 서버(./reset.sh, .dev.vars의 ADMIN_KEY)에 대고 돌립니다: node ui-admin-site.js  (SHOTS=폴더 로 화면 저장)
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = process.env.SHOTS || '';
const KEY = 'lychee-test-admin-key-2026';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const fails = async (fn, ...args) => { try { await api(fn, ...args); return ''; } catch (e) { return e.message; } };
const proofOf = (pw, salt, it) => nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), it, 32, 'sha256').toString('base64');
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: proofOf(pw, salt, 600000) })).token; };
const shot = async (P, name) => { if (SHOTS) await P.screenshot({ path: SHOTS + '/' + name + '.png', fullPage: true }); };
const themes = JSON.stringify({ lychee: 1, id: 'lychee-themes', name: '리치 테마 모음', version: '1.0.0',
  themes: [{ id: 'sakura', name: '꽃잎', colors: { bg: '#F9EEF1', surface: '#ffffff', ink: '#3a2a30', muted: '#8a6f78', accent: '#c2577a', rule: '#eedbe1' } }] });

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#3b6ea5' });
  await api('apiPluginInstall', tA, { text: themes });

  // ── 1. 서버 ──
  const adm = (await api('apiAdminLogin', KEY)).token;
  const site = (fn, ...args) => api('apiAdminSite', adm, fn, args);
  check('관리 계정은 사이트 설정 기능만', /관리 계정에서 바꿀 수 없는 설정/.test(await fails('apiAdminSite', adm, 'apiCreatePost', ['글', 0, 0, ''])) && /관리 계정에서 바꿀 수 없는 설정/.test(await fails('apiAdminSite', adm, 'apiChangePassword', [])));
  check('관리 토큰이 아니면 로그인 필요(사람 토큰도)', /^AUTH/.test(await fails('apiAdminSite', tA, 'apiPlugins', [])) && /^AUTH/.test(await fails('apiAdminSite', 'f'.repeat(64), 'apiPlugins', [])));
  const pub0 = await api('apiPublic');
  const t1 = Object.assign({}, pub0.theme, { siteTitle: '북쪽 성문' });
  const sv = await site('apiSaveTheme', t1);
  check('관리 계정이 사이트 이름 저장', sv.theme.siteTitle === '북쪽 성문' && (await api('apiPublic')).theme.siteTitle === '북쪽 성문');
  let pl = await site('apiPlugins');
  check('플러그인 목록', pl.data.length === 1 && pl.data[0].id === 'lychee-themes' && pl.data[0].on);
  await api('apiAdminLock', adm, true);
  check('잠근 동안 사람은 사이트 설정을 못 바꿈', /잠가 두었습니다/.test(await fails('apiSaveTheme', tA, t1)));
  pl = await site('apiPluginSet', 'lychee-themes', false);
  check('잠근 동안에도 관리 계정은 바꿈(플러그인 끄기)', pl.data[0].on === false && (await api('apiBootstrap', tB, {})).plugins.length === 0);
  await site('apiPluginSet', 'lychee-themes', true);
  await api('apiAdminLock', adm, false);
  const bk = await site('apiBackupInfo');
  check('자동 백업 상태(도우미가 없으면 켤 수 없음)', bk.helper === false && bk.auto === false && /구글 도우미를 먼저/.test(await fails('apiAdminSite', adm, 'apiSetAutoBackup', [true])));
  check('사이트 주소: 형식 검사', /https:\/\/로 시작하는/.test(await fails('apiAdminSite', adm, 'apiSaveSiteUrl', ['http://'])));
  await api('apiAdminLogout', adm);
  check('관리 로그아웃 뒤에는 못 부름', /^AUTH/.test(await fails('apiAdminSite', adm, 'apiPlugins', [])));

  // ── 2. 화면 ──
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const watch = P => {
    P.on('pageerror', e => errors.push(String(e)));
    P.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
  };
  // 사람(로타르)이 로그인해 둔 브라우저에서 관리 화면을 엶: 사람 로그인은 그대로 두어야 함
  const actx = await b.newContext({ viewport: { width: 1100, height: 900 } });
  await actx.addInitScript(t => { localStorage.setItem('rp.token', t); }, tA);
  const A = await actx.newPage();
  watch(A);
  const calls = [];
  A.on('request', r => { if (r.method() === 'POST' && /\/api$/.test(r.url())) { try { calls.push(JSON.parse(r.postData()).fn); } catch (e) { /* noop */ } } });
  await A.goto(BASE + '#/admin');
  await A.waitForSelector('#adm-login');
  await A.fill('#adm-login input[name=key]', KEY);
  await A.click('#adm-login [type=submit]');
  await A.waitForSelector('#adm-site [data-adm="site-theme"]');
  const siteText = await A.textContent('#adm-site');
  check('관리 화면에 사이트 설정(이름·로고·꾸미기, 주소, 이미지 저장 위치, 자동 백업, 플러그인)', ['사이트 이름·로고·기본 꾸미기', '사이트 주소와 공유 링크', '이미지 저장 위치', '자동 백업', '플러그인'].every(t => siteText.includes(t)), siteText.slice(0, 300));
  check('지금 사이트 이름이 보임', /북쪽 성문/.test(await A.textContent('#adm-brand')));
  check('도우미가 없으면 자동 백업은 막혀 있고 안내', await A.$eval('#adm-auto-backup', e => e.disabled) && /구글 도우미를 연결한 뒤/.test(await A.textContent('#adm-backup-last')));
  check('플러그인 칸: 이름·종류·판', /리치 테마 모음 설정형 · 1\.0\.0/.test((await A.textContent('#adm-plugins')).replace(/\s+/g, ' ')) && await A.$eval('[data-adm-plugin="lychee-themes"]', e => e.checked));
  check('이미지 저장 위치: 지금 상태', /저장할 곳이 없습니다|저장합니다/.test(await A.textContent('#media-state')));
  await shot(A, 's1-site');

  // 플러그인 끄기·켜기
  await A.uncheck('[data-adm-plugin="lychee-themes"]');
  await A.waitForFunction(() => /플러그인을 껐습니다/.test((document.querySelector('.toast') || {}).textContent || ''));
  check('플러그인 끄기(두 사람에게서 멈춤)', (await api('apiBootstrap', tB, {})).plugins.length === 0 && /‘리치 테마 모음’ 플러그인을 껐습니다/.test(await A.textContent('.toast')));
  await A.check('[data-adm-plugin="lychee-themes"]');
  await A.waitForFunction(() => /플러그인을 켰습니다/.test((document.querySelector('.toast') || {}).textContent || ''));
  check('다시 켜기', (await api('apiBootstrap', tB, {})).plugins.length === 1);

  // 사이트 주소: 형식 오류는 칸 아래에
  await A.fill('#site-form input[name=url]', 'http://');
  await A.click('#site-form [type=submit]');
  await A.waitForFunction(() => /https:\/\/로 시작하는/.test(document.querySelector('#site-err').textContent));
  check('사이트 주소 오류는 칸 아래에(관리 로그인은 그대로)', await A.isVisible('#adm-site'));

  // 사이트 꾸미기: 두 사람의 [사이트 관리]와 같은 편집기
  await A.click('[data-adm="site-theme"]');
  await A.waitForSelector('#adm-theme-box #theme-form input[name="site-title"]');
  check('사이트 꾸미기 열기(같은 편집기, 미리 보기 글은 멤버 이름으로)', await A.$eval('#theme-form input[name="site-title"]', e => e.value === '북쪽 성문') && /관리 화면의 ‘사이트 설정’에서/.test(await A.textContent('#adm-theme-box')) && (await A.$$('[data-act="go-settings-site"]')).length === 0);
  await A.fill('#theme-form input[name="site-title"]', '남쪽 성문');
  await A.waitForFunction(() => /저장하지 않은 변경/.test(document.querySelector('#theme-state').textContent));
  await shot(A, 's2-theme');
  await A.click('[data-act="theme-save"]');
  await A.waitForFunction(() => /사이트 꾸미기를 저장했습니다/.test((document.querySelector('.toast') || {}).textContent || ''));
  check('저장하면 사이트 이름이 바뀜(관리 계정으로 저장)', (await api('apiPublic')).theme.siteTitle === '남쪽 성문' && calls.filter(f => f === 'apiAdminSite').length >= 4 && !calls.includes('apiSaveTheme'), calls);
  // 저장하지 않고 돌아가려면 확인
  await A.fill('#theme-form input[name="site-title"]', '동쪽 성문');
  await A.click('[data-adm="theme-back"]');
  await A.waitForSelector('#modal .confirm');
  check('저장하지 않은 변경이 있으면 돌아가기 전에 확인', /저장하지 않고 관리 화면으로/.test(await A.textContent('#modal .confirm')));
  await A.click('#modal [data-c="1"]');
  await A.waitForSelector('#adm-site [data-adm="site-theme"]');
  check('관리 화면으로 돌아옴(저장한 이름 그대로)', /남쪽 성문/.test(await A.textContent('#adm-brand')) && (await api('apiPublic')).theme.siteTitle === '남쪽 성문' && await A.isVisible('#adm-posts'));

  // 사람의 로그인은 그대로
  check('같은 브라우저의 사람 로그인은 건드리지 않음', await A.evaluate(t => localStorage.getItem('rp.token') === t, tA));
  // 관리 로그인이 끝나면 사이트 설정에서도 키 입력 화면으로(사람 로그인은 그대로)
  await api('apiAdminLogout', await A.evaluate(() => sessionStorage.getItem('rp.admin')));
  await A.uncheck('[data-adm-plugin="lychee-themes"]');
  await A.waitForSelector('#adm-login');
  check('관리 로그인이 끝나면 키 입력 화면, 사람 로그인은 그대로', /관리 로그인이 끝났습니다/.test(await A.textContent('#adm-login .form-err')) && await A.evaluate(t => localStorage.getItem('rp.token') === t, tA) && (await api('apiBootstrap', tB, {})).plugins.length === 1);

  // 휴대폰 폭
  await A.setViewportSize({ width: 390, height: 844 });
  await A.fill('#adm-login input[name=key]', KEY);
  await A.click('#adm-login [type=submit]');
  await A.waitForSelector('#adm-site [data-adm="site-theme"]');
  const over = await A.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('휴대폰 폭: 옆으로 넘치지 않음', over <= 0, over);
  await A.click('[data-adm="site-theme"]');
  await A.waitForSelector('#adm-theme-box .theme-bar');
  const bar = await A.$eval('#adm-theme-box .theme-bar', e => getComputedStyle(e).bottom);
  check('휴대폰 폭: 저장 줄은 화면 맨 아래(아래 메뉴가 없음)', bar === '0px', bar);
  await shot(A, 's3-mobile');

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
