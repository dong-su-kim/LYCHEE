// 리치 화면 치수 재기 + 참고 스크린샷(실제 글꼴) — Figma로 옮길 때 기준
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const fs = require('fs'), path = require('path'), nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8797/';
const OUT = '/tmp/figma';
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
(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '성문을 지키는 기사. 말수가 적다.', avatarUrl: '', headerUrl: '', color: '#8456c2' });
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '비 오는 날을 좋아하는 마법사.', avatarUrl: '', headerUrl: '', color: '#2f78b7' });
  const p = await api('apiCreatePost', tA, '성문 앞에 섰다. 비가 그친 뒤의 돌길이 아직 젖어 있었다. @elena', 0, 0, '');
  const r1 = await api('apiCreatePost', tB, '그 앞에 엘레나가 서 있었다. 우산을 접으며 고개를 들었다.', p.id, 0, '');
  await api('apiCreatePost', tA, '“늦었군.” 로타르가 말했다.', r1.id, 0, '');
  await api('apiCreatePost', tB, '세계관 밖 잡담: 다음 장면은 내일 이어 쓸게요!', 0, 0, '잡담');
  fs.writeFileSync(OUT + '/seed.json', JSON.stringify({ tA, tB, root: p.id }));
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const shot = async (name, vp, scheme, token, url, ready, opts = {}) => {
    const ctx = await b.newContext({ viewport: vp, colorScheme: scheme, isMobile: vp.width < 500, hasTouch: vp.width < 500, deviceScaleFactor: 1 });
    await fonts(ctx);
    if (token) await ctx.addInitScript(t => localStorage.setItem('rp.token', t), token);
    const pg = await ctx.newPage();
    await pg.goto(BASE + url); await pg.waitForSelector(ready); await pg.evaluate(() => document.fonts.ready); await pg.waitForTimeout(700);
    if (opts.act) { await opts.act(pg); await pg.waitForTimeout(500); }
    await pg.screenshot({ path: `${OUT}/${name}.png`, fullPage: !!opts.full });
    if (opts.dump) fs.writeFileSync(`${OUT}/${name}.txt`, await pg.evaluate(DUMP, { root: opts.dump, maxLines: 400 }));
    await ctx.close();
  };
  const D = { width: 1280, height: 800 }, M = { width: 390, height: 844 };
  await shot('d-login', D, 'light', null, '', '#auth:not([hidden])', { dump: '#auth' });
  await shot('d-home', D, 'light', tA, '', '#feed .post', { dump: 'body' });
  await shot('d-thread', D, 'light', tA, '#/post/' + p.id, '#thread-list .post', { dump: '.main' });
  await shot('d-notifs', D, 'light', tB, '#/notifs', '.main .post, .main .empty, #notif-list', { dump: '.main' });
  await shot('d-settings', D, 'light', tA, '#/settings/notify', '#notify-form', { full: true, dump: '.main' });
  await shot('d-reply', D, 'light', tA, '', '#feed .post', { act: pg => pg.click('#feed .post [data-act="reply"]'), dump: '#modal' });
  await shot('d-home-dark', D, 'dark', tA, '', '#feed .post');
  await shot('m-home', M, 'light', tA, '', '#feed .post', { dump: 'body' });
  await shot('m-thread', M, 'light', tA, '#/post/' + p.id, '#thread-list .post');
  await shot('m-more', M, 'light', tA, '', '#feed .post', { act: pg => pg.click('.tabbar [data-nav="more"]'), dump: '.menu-list' });
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
