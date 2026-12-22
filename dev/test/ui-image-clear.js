// 화면: 프로필·헤더·구분별 프로필 이미지의 [삭제]는 저장 단추 없이 바로 반영
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-image-clear.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const AV = 'https://img.test/av.png', HD = 'https://img.test/hd.png';

(async () => {
  const t = await signup('lothar', 'pw-lothar-1');
  const fields = [{ name: '소속', value: '북부' }];
  const me = await api('apiUpdateProfile', t, { displayName: '로타르', bio: '소개', fields, avatarUrl: AV, headerUrl: HD, color: '#3b6ea5' });
  const au = await api('apiSaveAu', t, { name: '현대' });
  await api('apiSaveAuProfile', t, au.id, { name: '로 대리', avatarUrl: AV, color: '#a5662a' });
  await api('apiCreatePost', t, '글', 0, 0, '');
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await ctx.route('https://img.test/**', r => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>' }));
  await ctx.addInitScript(x => localStorage.setItem('rp.token', x), t);
  const P = await ctx.newPage();
  P.on('pageerror', e => errors.push(String(e)));
  const open = async hash => { await P.goto(BASE + hash); await P.reload(); };
  const vals = () => P.evaluate(() => { const f = document.querySelector('#profile-form').elements; return [f.avatarUrl.value, f.headerUrl.value]; });
  const saved = () => P.evaluate(([x, id]) => fetch('/api', { method: 'POST', body: JSON.stringify({ fn: 'apiBootstrap', args: [x] }) }).then(r => r.json()).then(j => j.value.users.find(u => u.id === id)), [t, me.id]);
  const toast = s => P.waitForFunction(x => { const el = document.querySelector('#toast'); return !el.hidden && el.textContent.includes(x); }, s);

  await open('#/settings/profile');
  await P.waitForSelector('#profile-form');
  // 1) 실패하면 되돌림
  await P.route('**/api', r => /apiUpdateProfile/.test(r.request().postData() || '') ? r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":false,"error":"시험 오류"}' }) : r.continue());
  await P.tap('[data-clear=avatarUrl]');
  await toast('시험 오류');
  check('저장에 실패하면 칸을 되돌림', (await vals())[0] === AV, await vals());
  await P.unroute('**/api');
  // 2) 프로필 이미지만 지우고, 아직 저장하지 않은 이름은 보내지 않음
  await P.fill('#profile-form [name=displayName]', '바꾸는 중');
  await P.tap('[data-clear=avatarUrl]');
  await toast('삭제했습니다');
  let u = await saved();
  check('프로필 이미지 삭제가 바로 저장됨', u.avatarUrl === '', u);
  check('헤더·이름·소개·항목은 그대로', u.headerUrl === HD && u.displayName === '로타르' && u.bio === '소개' && JSON.stringify(u.fields) === JSON.stringify(fields), u);
  check('입력하던 이름은 칸에 남음', await P.inputValue('#profile-form [name=displayName]') === '바꾸는 중');
  // 3) 헤더
  await P.waitForSelector('#toast', { state: 'hidden' });
  await P.tap('[data-clear=headerUrl]');
  await toast('삭제했습니다');
  u = await saved();
  check('헤더 이미지 삭제가 바로 저장됨', u.headerUrl === '' && u.displayName === '로타르', u);
  await open('#/settings/profile');
  await P.waitForSelector('#profile-form');
  check('다시 열어도 비어 있음', (await vals()).join('') === '', await vals());
  // 4) 구분별 프로필
  await open('#/aus');
  await P.tap('[data-act=au-persona]');
  await P.waitForSelector('#persona-form');
  await P.fill('#persona-form [name=name]', '고치는 중');
  await P.tap('[data-ps-clear]');
  await toast('삭제했습니다');
  const a = (await P.evaluate(x => fetch('/api', { method: 'POST', body: JSON.stringify({ fn: 'apiBootstrap', args: [x] }) }).then(r => r.json()).then(j => j.value.aus), t)).find(x => x.id === au.id);
  const p = a.profiles[me.id];
  check('구분별 프로필 이미지 삭제, 이름·색은 그대로', p && p.avatarUrl === '' && p.name === '로 대리' && p.color === '#a5662a', a);
  check('창과 입력하던 이름은 그대로', await P.isVisible('#persona-form') && await P.inputValue('#persona-form [name=name]') === '고치는 중');
  check('화면 오류 없음', !errors.length, errors);
  await b.close();
  console.log(`${results.filter(Boolean).length}/${results.length} 통과`);
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
