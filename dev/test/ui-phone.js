// 휴대폰 웹 앱: 글 아래 ⋯ 메뉴, 사진 손동작, 당겨서 새로 받기, 보던 자리, 타래 읽기에서 이미지로 공유,
// 끊긴 채 쓴 글(보관 → 다시 열기 → 한 번만 올라감), 공유받기. 사용: ./reset.sh && node ui-phone.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = 'http://127.0.0.1:8787';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 300) : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function api(fn, ...args) {
  const j = await (await fetch(BASE + '/api', { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ fn, args }) })).json();
  if (!j.ok) throw new Error(fn + ': ' + j.error);
  return j.value;
}
async function signup(handle) {
  const salt = nodeCrypto.randomBytes(16);
  const proof = nodeCrypto.pbkdf2Sync('pw-' + handle, salt, 600000, 32, 'sha256').toString('base64');
  return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt: salt.toString('base64'), it: 600000, proof })).token;
}
const timeline = async t => (await api('apiTimeline', t, null, null)).posts;

(async () => {
  const A = await signup('lothar'), B = await signup('elena');

  // 서버: 같은 표(nonce)로 다시 보낸 글
  const nonce = nodeCrypto.randomBytes(16).toString('hex');
  const send = (t, text) => api('apiCreatePost', t, text, 0, 0, '', null, null, null, nonce);
  const p1 = await send(A, '한 번만'), p2 = await send(A, '한 번만');
  check('같은 표로 다시 보내면 먼저 올라간 글', p1.id === p2.id && p2.content === '한 번만');
  const nonce2 = nodeCrypto.randomBytes(16).toString('hex');
  const many = await Promise.all([1, 2, 3, 4].map(() => api('apiCreatePost', A, '동시에', 0, 0, '', null, null, null, nonce2)));
  check('동시에 여러 번 와도 한 글', new Set(many.map(x => x.id)).size === 1 && (await timeline(A)).filter(x => x.content === '동시에').length === 1);
  check('다른 사람의 표와는 따로', (await send(B, '다른 사람')).id !== p1.id);

  for (let i = 0; i < 60; i++) await api('apiCreatePost', i % 2 ? A : B, `글 ${i}\n둘째 줄`, 0, 0, '');
  const root = await api('apiCreatePost', A, '“오늘은 여기까지 하죠.” 목소리가 낮게 깔렸다.\n**대답은 없었다.**', 0, 0, '');
  await api('apiCreatePost', B, '그는 찻잔을 내려놓았다.\n' + '창밖으로 비가 내리고 있었다.\n'.repeat(160), root.id, 0, '');

  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const cx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'allow' });
  await cx.addInitScript(t => { try { if (!localStorage.getItem('rp.token')) localStorage.setItem('rp.token', t); } catch (e) { /* 빈 화면 */ } navigator.canShare = () => true; window.shared = []; navigator.share = async d => { window.shared.push(d.files.map(f => [f.type, f.size])); }; }, A);
  let page = await cx.newPage();
  const errors = [];
  page.on('pageerror', e => { if (!/localStorage/.test(e.message)) errors.push(e.message); });
  await page.goto(BASE);
  await page.waitForSelector('#feed .post');
  await sleep(1500);
  const cdp = await cx.newCDPSession(page);
  const touch = (type, ...pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const drag = async (x, y, X, Y) => { await touch('touchStart', [x, y]); for (let i = 1; i <= 8; i++) { await touch('touchMove', [x + (X - x) * i / 8, y + (Y - y) * i / 8]); await sleep(16); } await touch('touchEnd'); };
  const tap = async (x, y) => { await touch('touchStart', [x, y]); await touch('touchEnd'); };

  // ⋯ 메뉴
  const sizes = await page.$$eval('#feed > .post:nth-child(-n+4) .post-actions button', a => a.filter(b => b.offsetHeight).map(b => b.offsetHeight));
  check('글 아래 단추 높이 44px 이상', sizes.length && sizes.every(h => h >= 44), sizes);
  await page.tap(`#feed > .post[data-id="${root.id}"] [data-act="post-menu"]`);
  await sleep(300);
  check('⋯에 글 복사·공유·수정·삭제', (await page.$$eval('.post-menu .au-menu-acts button', a => a.map(b => b.innerText.trim()))).join() === '글 복사,공유,수정,삭제');
  await page.goBack();
  await sleep(300);
  check('뒤로 가기로 메뉴만 닫힘', !await page.$('.au-menu') && !!await page.$('#feed'));

  // 당겨서 새로 받기, 보던 자리
  let polls = 0;
  page.on('request', r => { if (/apiPoll/.test(r.postData() || '')) polls++; });
  await drag(200, 200, 205, 430);
  await sleep(900);
  check('맨 위에서 당기면 새로 받음', polls >= 1, polls);
  const top = () => page.evaluate(() => { const y = document.querySelector('.topbar').getBoundingClientRect().bottom; const e = [...document.querySelectorAll('#feed > .post')].find(x => x.offsetHeight && x.getBoundingClientRect().bottom > y + 4); return e && [e.dataset.id, Math.round(e.getBoundingClientRect().top)]; });
  await page.evaluate(() => scrollTo(0, 2200));
  await sleep(700);
  const at = await top();
  await page.evaluate(() => document.querySelector('.tabbar [data-nav="notifs"]').click());
  await sleep(500);
  await page.evaluate(() => document.querySelector('.tabbar [data-nav="home"]').click());
  await sleep(500);
  const now = await top();
  check('다른 탭에 다녀와도 보던 자리', now[0] === at[0] && Math.abs(now[1] - at[1]) <= 3, [at, now]);

  // 타래 읽기: 고른 글을 이미지로
  await page.evaluate(id => { location.hash = '#/post/' + id; }, root.id);
  await sleep(1000);
  await page.evaluate(() => document.querySelector('[data-act="read-book"]').click());
  await page.waitForSelector('.reader .rd-post');
  await sleep(500);
  const pick = (a, z) => page.evaluate(([a, z]) => { const p = [...document.querySelectorAll('.rd-p:not(.rd-gap)')]; const r = document.createRange(); r.setStart(p[a], 0); const e = p[z < 0 ? p.length + z : z]; r.setEnd(e, e.childNodes.length); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }, [a, z]);
  const made = async () => { await page.waitForFunction(() => document.querySelector('.rd-shots img') && !document.querySelector('[data-rd="shot-save"]').disabled, null, { timeout: 15000 }); await sleep(200); return page.$$eval('.rd-shots img', a => a.map(i => [i.naturalWidth, i.naturalHeight])); };
  await pick(0, 1);
  await sleep(300);
  check('글자를 고르면 [이미지로 공유]', await page.$eval('.rd-pick', e => !e.hidden));
  await page.tap('[data-rd="pick-share"]');
  let shots = await made();
  check('짧은 글은 한 장(너비 1080)', shots.length === 1 && shots[0][0] === 1080, shots);
  await page.tap('[data-rd="shot-share"]');
  await sleep(200);
  const shared = await page.evaluate(() => window.shared);
  check('공유 창에 PNG', shared.length === 1 && shared[0][0][0] === 'image/png' && shared[0][0][1] > 3000, shared);
  await page.goBack();
  await sleep(300);
  await pick(0, -1);
  await sleep(300);
  await page.tap('[data-rd="pick-share"]');
  shots = await made();
  check('긴 글은 여러 장으로', shots.length > 1 && shots.every(x => x[1] <= 4320), shots);
  await page.goBack();
  await sleep(200);
  await page.goBack();
  await sleep(300);

  // 끊긴 채 쓴 글
  await page.evaluate(() => { location.hash = '#/'; });
  await sleep(500);
  const write = async text => {
    await page.evaluate(() => document.querySelector('.tabbar [data-act="compose"], [data-act="compose"]').click());
    await sleep(350);
    await page.fill('#modal textarea', text);
    await page.evaluate(() => document.querySelector('#modal .composer').requestSubmit());
    await sleep(500);
  };
  const waiting = () => page.$$eval('#feed .post.is-pending', a => a.map(e => e.innerText).filter(t => /연결되면 보냅니다/.test(t)).length);
  await cx.setOffline(true);
  await write('끊긴 글 하나');
  await write('끊긴 글 둘');
  check('끊기면 기다리는 글로 남음', await waiting() === 2);
  await page.close();
  page = await cx.newPage();
  await page.goto(BASE);
  await sleep(2000);
  check('껐다 켜도 남음', await waiting() === 2);
  await cx.setOffline(false);
  await sleep(5000);
  let tl = (await timeline(B)).filter(x => /^끊긴 글/.test(x.content)).map(x => x.content);
  check('연결되면 쓴 순서대로 한 번씩', tl.join() === '끊긴 글 둘,끊긴 글 하나', tl);
  let cut = true;
  await cx.route('**/api', async r => { if (cut && /apiCreatePost/.test(r.request().postData() || '')) { cut = false; await r.fetch(); await r.abort(); } else await r.continue(); });
  await write('답을 못 받은 글');
  await sleep(5000);
  tl = (await timeline(B)).filter(x => x.content === '답을 못 받은 글');
  check('답을 못 받아 다시 보내도 한 번만', !cut && tl.length === 1, tl.length);
  await cx.unroute('**/api');

  // 다른 앱에서 공유받기
  await page.evaluate(() => {
    const f = document.createElement('form');
    f.method = 'POST'; f.action = './share'; f.enctype = 'multipart/form-data';
    [['title', '기사'], ['text', 'https://example.com/a'], ['url', 'https://example.com/a']].forEach(([k, v]) => { const i = document.createElement('input'); i.name = k; i.value = v; f.append(i); });
    document.body.append(f);
    setTimeout(() => f.submit());
  });
  await sleep(3500);
  check('공유받은 내용으로 새 글 창', await page.evaluate(() => { const t = document.querySelector('#modal textarea'); return !!t && t.value === '기사\nhttps://example.com/a' && !/share/.test(location.href); }));

  // 단추가 많은 글도 화면보다 넓어지지 않음(넓어지면 맨 아래 탭 줄까지 따라 길어짐)
  await api('apiSaveThread', A, root.id, true);
  await api('apiSaveThreadNote', A, root.id, '긴 제목 ' + '가나다라'.repeat(12), '메모');
  await page.goto(BASE + '/#/archive');
  await page.reload();
  await page.waitForSelector('#alist .post');
  for (const w of [320, 360, 390]) {
    await page.setViewportSize({ width: w, height: 844 });
    await sleep(300);
    const r = await page.evaluate(() => [document.documentElement.scrollWidth, Math.round(document.querySelector('.tabbar').getBoundingClientRect().width), Math.max(...Array.from(document.querySelectorAll('#alist .post-actions button'), b => Math.round(b.getBoundingClientRect().right)))]);
    check(`보관함이 화면(${w})보다 넓지 않음`, r.every(x => x <= w), r);
  }

  check('화면 오류 없음', !errors.length, errors);
  await browser.close();
  console.log(`${results.filter(Boolean).length}/${results.length}`);
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
