const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' });
  const p = await api('apiCreatePost', tA, '성문 앞에 섰다. 비가 그친 뒤의 돌길이 아직 젖어 있었다. @elena', 0, 0, '');
  const r = await api('apiCreatePost', tB, '그 앞에 엘레나가 서 있었다. 우산을 접으며 고개를 들었다.', p.id, 0, '');
  await api('apiCreatePost', tA, '“늦었군.” 로타르가 말했다.', r.id, 0, '');
  await api('apiCreatePost', tB, '세계관 밖 잡담: 다음 장면은 내일 이어 쓸게요!', 0, 0, '잡담');
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  for (const scheme of ['light', 'dark']) {
    const ctx = await b.newContext({ viewport: { width: 1100, height: 760 }, colorScheme: scheme });
    const L = await ctx.newPage();
    await L.goto(BASE); await L.waitForSelector('#auth:not([hidden])'); await L.waitForTimeout(600);
    await L.screenshot({ path: `shots/lychee-login-${scheme}.png` });
    await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
    const A = await ctx.newPage();
    await A.goto(BASE); await A.waitForSelector('#feed .post'); await A.waitForTimeout(800);
    await A.screenshot({ path: `shots/lychee-home-${scheme}.png` });
    await A.goto(BASE + '#/post/' + p.id); await A.waitForSelector('#thread-list .post'); await A.waitForTimeout(600);
    await A.screenshot({ path: `shots/lychee-thread-${scheme}.png` });
    await ctx.close();
  }
  const m = await b.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, colorScheme: 'light' });
  await m.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const M = await m.newPage(); await M.goto(BASE); await M.waitForSelector('#feed .post'); await M.waitForTimeout(800);
  await M.screenshot({ path: 'shots/lychee-mobile.png' });
  await M.goto(BASE + '#/settings/notify'); await M.waitForSelector('#notify-form'); await M.waitForTimeout(800);
  await (await M.$('#notify-form')).screenshot({ path: 'shots/lychee-notify.png' });
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
