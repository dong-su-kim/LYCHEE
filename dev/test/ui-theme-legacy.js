// 예전 판에서 저장한 내 꾸미기(colors2·scheme 없음)가 이 기기나 서버에 남아 있어도 사이트가 열리는지
// (화면 밝기 기능 뒤로 JSON.parse("undefined") 오류로 첫 화면이 멈추던 것)
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-theme-legacy.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = 'http://127.0.0.1:8787/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const DARK = { bg: '#1d1b26', surface: '#26232f', ink: '#ece8f4', muted: '#a49fb4', accent: '#c9a2ff', rule: '#3a3646' };
const LIGHT = { bg: '#f6efe2', surface: '#fffaf1', ink: '#3b2f22', muted: '#7d6b57', accent: '#9c5b2e', rule: '#e6dac6' };
// 화면 밝기 기능 전에 저장되던 꼴: preset·colors·bg·type만
const OLD = c => ({ preset: 'custom', colors: c, bg: null, type: { body: { font: 'gowun-batang', size: 16.5, line: 1.75, track: 0 }, ui: { font: 'ibm-plex', size: 15, track: 0 }, display: { font: 'gowun-batang' } } });

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'); await signup('elena', 'pw-elena-1');
  await api('apiCreatePost', tA, '첫 글', 0, 0, '');
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const open = async (mine, scheme) => {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, colorScheme: scheme || 'light' });
    await ctx.addInitScript(([t, m]) => { try { localStorage.setItem('rp.token', t); if (m) localStorage.setItem('rp.myTheme', m); } catch (e) { /* */ } }, [tA, mine ? JSON.stringify(mine) : '']);
    const P = await ctx.newPage();
    const errors = [];
    P.on('pageerror', e => errors.push(String(e)));
    await P.goto(BASE);
    const ok = await P.waitForSelector('#feed .post', { timeout: 15000 }).then(() => true, () => false);
    const look = await P.evaluate(() => ({ scheme: document.documentElement.dataset.scheme, bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim().toLowerCase() }));
    return { P, ctx, errors, ok, look };
  };

  // 1) 예전 꼴의 어두운 내 꾸미기(이 기기와 서버 모두): 열리고, 그 색의 밝기(어두움) 그대로
  await api('apiSaveMyTheme', tA, OLD(DARK));
  let o = await open(OLD(DARK), 'light');
  await o.P.waitForTimeout(800);
  o.look = await o.P.evaluate(() => ({ scheme: document.documentElement.dataset.scheme, bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim().toLowerCase() }));
  check('예전 꼴(어두운 색) 내 꾸미기: 첫 화면이 열리고 오류 없음', o.ok && !o.errors.length, o.errors);
  check('예전 꼴(어두운 색): 기기가 밝은 모드여도 고른 색 그대로 어두운 화면', o.look.scheme === 'dark' && o.look.bg === DARK.bg, o.look);
  await o.P.evaluate(() => { location.hash = '#/theme'; });
  const form = await o.P.waitForSelector('#theme-form [data-set-scheme]', { timeout: 8000 }).then(() => true, () => false);
  check('꾸미기 화면도 열림(밝기: 늘 어둡게로 보임)', form && !!(await o.P.$('[data-set-scheme="dark"][aria-pressed="true"]')) && !o.errors.length, o.errors);
  await o.ctx.close();

  // 2) 밝은 색 + 기기가 어두운 모드: 사이트 꾸미기의 밝기·반대쪽 색이 섞여 들지 않음
  await api('apiSaveMyTheme', tA, OLD(LIGHT));
  o = await open(OLD(LIGHT), 'dark');
  await o.P.waitForTimeout(800);
  o.look = await o.P.evaluate(() => ({ scheme: document.documentElement.dataset.scheme, bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim().toLowerCase() }));
  check('예전 꼴(밝은 색): 열리고 고른 밝은 색 그대로(기기 어두운 모드여도)', o.ok && !o.errors.length && o.look.scheme === 'light' && o.look.bg === LIGHT.bg, [o.errors, o.look]);
  await o.ctx.close();

  // 3) 서버에 남은 예전 꼴: 이 기기에 저장해 둔 것 없이 열어도(서버 답으로 받음) 오류 없음
  await api('apiSaveMyTheme', tA, OLD(DARK));
  o = await open(null, 'light');
  await o.P.waitForTimeout(1200);
  check('서버에서 받은 내 꾸미기로도 오류 없이 열림', o.ok && !o.errors.length, o.errors);
  await o.ctx.close();

  // 4) 깨진 값(colors2가 문자열 등)도 첫 화면을 멈추지 않음
  o = await open(Object.assign(OLD(LIGHT), { colors2: 'x', scheme: 7 }), 'light');
  check('이상한 값이 섞인 내 꾸미기: 열리고 오류 없음', o.ok && !o.errors.length, o.errors);
  await o.ctx.close();

  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
