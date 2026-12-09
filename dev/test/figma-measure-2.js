// 리치 화면 치수 재기 + 참고 스크린샷(실제 글꼴) — Figma로 옮길 때 기준
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const fs = require('fs'), path = require('path'), nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8797/';
const OUT = '/tmp/figma2';
const FONTDIR = '/home/claude/rp-sns/harness/fonts';
const fontsCss = fs.readFileSync('/home/claude/rp-sns/harness/fonts.css', 'utf8').replace(/url\(\/fonts\//g, 'url(https://fonts.gstatic.com/local/');
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(fn + ': ' + j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
async function fonts(ctx) {
  await ctx.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: fontsCss }));
  await ctx.route('https://fonts.gstatic.com/local/**', r => { const f = path.join(FONTDIR, path.basename(new URL(r.request().url()).pathname)); r.fulfill(fs.existsSync(f) ? { contentType: 'font/woff2', body: fs.readFileSync(f) } : { status: 404 }); });
}
// 화면 요소를 한 줄씩: 태그·클래스, 위치·크기, 눈에 보이는 스타일
const DUMP = ({ root, maxLines }) => {
  const out = []; const px = v => Math.round(parseFloat(v) * 10) / 10;
  const walk = (el, d) => {
    if (out.length > maxLines) return;
    const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden') return;
    const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return;
    const bits = [];
    if (cs.backgroundColor !== 'rgba(0, 0, 0, 0)') bits.push('bg=' + cs.backgroundColor);
    if (parseFloat(cs.borderTopWidth) || parseFloat(cs.borderBottomWidth) || parseFloat(cs.borderLeftWidth)) bits.push('bd=' + [cs.borderTopWidth, cs.borderRightWidth, cs.borderBottomWidth, cs.borderLeftWidth].map(px).join('/') + ' ' + cs.borderTopColor + (cs.borderLeftColor !== cs.borderTopColor ? '|L ' + cs.borderLeftColor : ''));
    if (parseFloat(cs.borderTopLeftRadius)) bits.push('rad=' + px(cs.borderTopLeftRadius));
    const pad = [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].map(px); if (pad.some(x => x)) bits.push('pad=' + pad.join('/'));
    if (cs.display.includes('flex')) bits.push('flex ' + cs.flexDirection + ' gap=' + cs.gap + ' ai=' + cs.alignItems + ' jc=' + cs.justifyContent);
    if (cs.display.includes('grid')) bits.push('grid cols=' + cs.gridTemplateColumns + ' gap=' + cs.gap);
    if (cs.boxShadow !== 'none') bits.push('shadow=' + cs.boxShadow);
    if (cs.position !== 'static') bits.push('pos=' + cs.position);
    const own = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join(' ').trim();
    if (own || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') bits.push(`font=${cs.fontFamily.split(',')[0].replace(/'/g, '')} ${cs.fontSize}/${cs.fontWeight}/lh${cs.lineHeight} c=${cs.color}` + (own ? ' "' + own.slice(0, 40) + '"' : '') + (el.placeholder ? ' ph="' + el.placeholder.slice(0, 30) + '"' : ''));
    const name = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : '') + (el.tagName === 'svg' ? '' : '');
    out.push('  '.repeat(d) + name + ` [${px(r.x)},${px(r.y)} ${px(r.width)}x${px(r.height)}] ` + bits.join(' '));
    if (el.tagName !== 'svg') for (const c of el.children) walk(c, d + 1);
  };
  walk(document.querySelector(root), 0);
  return out.join('\n');
};

const http = require('http');
const { execSync, spawnSync } = require('child_process');
const WORKER = '/home/claude/rp-cf/worker', PDIR = WORKER + '/plugins';
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  cleanPlugins();
  for (const id of ['poll', 'link-preview']) fs.cpSync('/home/claude/lychee-plugins/plugins/' + id, path.join(PDIR, id), { recursive: true });
  spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER });
  execSync('bash ' + __dirname + '/reset.sh 8797', { stdio: 'ignore' });
  const CAT = '/home/claude/lychee-plugins';
  const srv = http.createServer((req, res) => { const f = path.join(CAT, decodeURIComponent(req.url.split('?')[0])); if (!f.startsWith(CAT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); } res.writeHead(200); res.end(fs.readFileSync(f)); });
  await new Promise(r => srv.listen(8799, '127.0.0.1', r));
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '성문을 지키는 기사. 말수가 적다.', avatarUrl: '', headerUrl: '', color: '#8456c2' });
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '비 오는 날을 좋아하는 마법사.', avatarUrl: '', headerUrl: '', color: '#2f78b7' });
  await api('apiPluginInstall', tA, { text: fs.readFileSync(CAT + '/plugins/trpg-dice/plugin.json', 'utf8') });
  await api('apiPluginInstall', tA, { text: fs.readFileSync(CAT + '/plugins/lychee-themes/plugin.json', 'utf8') });
  await api('apiPluginSetCatalog', tA, 'http://127.0.0.1:8799/index.json');
  // 자동봇 타래
  const root = await api('apiCreatePost', tB, '안개 낀 성문 앞. 누군가 다가오는 발소리가 들렸다.', 0, 0, '');
  const call = await api('apiCreatePost', tA, '“누구냐.” 로타르가 검을 반쯤 뽑았다. @bot [판정] [2d6] [선택](경계한다, 말을 건다)', root.id, 0, '');
  await api('apiCreatePost', tB, '엘레나가 **천천히** 두 손을 들었다. __적이 아니에요.__', call.bot.id, 0, '');
  // 홈: 링크·투표(투표가 맨 위)
  await api('apiCreatePost', tB, '길드 게시판에 소식이 올라왔어요 https://news.example/market?id=1', 0, 0, '');
  const poll = await api('apiCreatePost', tA, '오늘 밤 야영지는 어디로 할까? [투표](성문 아래, 숲 가장자리, 옛 탑)', 0, 0, '');
  await api('apiPluginCall', tB, 'poll', 'vote', [poll.id, 2]);
  await api('apiPluginCall', tA, 'poll', 'vote', [poll.id, 1]);
  fs.writeFileSync(OUT + '/seed.json', JSON.stringify({ tA, tB, root: root.id, call: call.id, bot: call.bot.id, poll: poll.id }));
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const shot = async (name, vp, scheme, token, url, ready, opts = {}) => {
    const ctx = await b.newContext({ viewport: vp, colorScheme: scheme, isMobile: vp.width < 500, hasTouch: vp.width < 500, deviceScaleFactor: 1 });
    await fonts(ctx);
    await ctx.route('**/api', async route => {
      let j = null; try { j = route.request().postDataJSON(); } catch (e) { /* */ }
      if (j && j.fn === 'apiPluginCall' && j.args[1] === 'link-preview') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, value: { url: j.args[3][0], title: '성문 앞 시장, 오늘부터 다시 열려요', desc: '닫혀 있던 동쪽 성문 앞 시장이 석 달 만에 다시 문을 엽니다. 첫날에는 상인 마흔여 곳이 자리를 폈습니다.', img: 'https://img.example/market.png', site: 'news.example' } }) });
      return route.continue();
    });
    await ctx.route('https://img.example/**', r => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
    if (token) await ctx.addInitScript(t => localStorage.setItem('rp.token', t), token);
    const pg = await ctx.newPage();
    await pg.goto(BASE + url); await pg.waitForSelector(ready); await pg.evaluate(() => document.fonts.ready); await pg.waitForTimeout(900);
    if (opts.act) { await opts.act(pg); await pg.waitForTimeout(600); }
    await pg.screenshot({ path: `${OUT}/${name}.png`, fullPage: !!opts.full });
    if (opts.dump) fs.writeFileSync(`${OUT}/${name}.txt`, await pg.evaluate(DUMP, { root: opts.dump, maxLines: opts.max || 500 }));
    await ctx.close();
  };
  const D = { width: 1280, height: 800 }, M = { width: 390, height: 844 };
  await shot('d-home-plugins', D, 'light', tA, '', '#feed .post .poll', { act: pg => pg.waitForSelector('#feed .lp-card'), dump: 'body' });
  await shot('d-thread-bot', D, 'light', tA, '#/post/' + root.id, '#thread-list .post .bot-tag', { dump: '.main' });
  await shot('d-botinfo', D, 'light', tA, '#/post/' + root.id, '#thread-list .post .bot-tag', { act: pg => pg.click('#thread-list .post [data-uid="-1"]'), dump: '#modal' });
  await shot('d-plugins', D, 'light', tA, '#/plugins', '[data-pl="poll"]', { full: true, act: async pg => { await pg.click('[data-pl-cat-load]'); await pg.waitForSelector('#pl-cat .pl-card'); }, dump: '.main', max: 700 });
  await shot('d-settings', D, 'light', tA, '#/settings/bot', '#bot-form', { full: true, dump: '.main', max: 1500 });
  await shot('m-thread-dock', M, 'light', tA, '#/post/' + root.id, '#thread-dock textarea', { dump: 'body' });
  await shot('m-thread-big', M, 'light', tA, '#/post/' + root.id, '#thread-dock textarea', { act: pg => pg.tap('[data-grow]'), dump: 'body' });
  await shot('m-plugins', M, 'light', tA, '#/plugins', '[data-pl="poll"]', { full: true, dump: 'body', max: 700 });
  await shot('m-home-plugins', M, 'light', tA, '', '#feed .post .poll', { act: pg => pg.waitForSelector('#feed .lp-card'), dump: 'body' });
  await b.close(); srv.close();
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => {
  cleanPlugins(); spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER });
  try { execSync('pkill -f "wrangler[ ]dev"'); } catch (e) { /* */ }
});
