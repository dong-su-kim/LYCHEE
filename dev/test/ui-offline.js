// 오프라인 저장: 보관한 타래를 기기에 받아 두었다가 끊긴 채 보관함·타래·타래 읽기를 열기, 바뀐 타래만 다시 받기,
// 신호가 약할 때, 끄기·로그아웃하면 지우기. 사용: ./reset.sh && node ui-offline.js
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

(async () => {
  const A = await signup('lothar'), B = await signup('elena');
  const roots = [];
  for (let i = 0; i < 25; i++) {
    const r = await api('apiCreatePost', A, `첫 글 ${i}.`, 0, 0, '');
    await api('apiCreatePost', B, `답글 ${i}.`, r.id, 0, '');
    if (i) await api('apiSaveThread', A, r.id, true);
    roots.push(r.id);
  }
  await api('apiSaveThreadNote', A, roots[3], '겨울 이야기', '메모');

  // 서버
  const index = async t => new Map((await api('apiSavedIndex', t)).threads.map(x => [x[0], x[1]]));
  const before = await index(A);
  check('보관한 타래만 목록에', before.size === 24 && !before.has(roots[0]) && (await index(B)).size === 0);
  const copy = await api('apiSavedCopy', A, roots);
  check('나눠서 받고 나머지를 알려 줌', copy.threads.length === 20 && copy.rest.length === 4 && copy.gone.length === 1, [copy.threads.length, copy.rest, copy.gone]);
  check('타래 화면과 같은 글', JSON.stringify(copy.threads.find(t => t.rootId === roots[3]).posts) === JSON.stringify((await api('apiThread', A, roots[3])).posts));
  check('남이 보관한 타래는 주지 않음', (await api('apiSavedCopy', B, roots)).threads.length === 0);
  await api('apiSaveThreadNote', A, roots[4], '새 제목', '');
  await api('apiCreatePost', B, '더 쓴 답글', roots[5], 0, '');
  const after = await index(A);
  check('바뀐 타래만 표가 바뀜', [...after].filter(([r, fp]) => before.get(r) !== fp).map(x => x[0]).sort().join() === [roots[4], roots[5]].sort().join());

  // 정렬: 최신순·오래된 순은 타래 첫 글의 날짜로(답글이 달려도 자리가 바뀌지 않음)
  const order = async o => (await api('apiSavedThreads', A, 0, o, null)).threads.map(t => t.firstAt);
  const desc = await order('desc'), asc = await order('asc');
  check('최신순은 첫 글 날짜로', desc.every((x, i) => !i || desc[i - 1] >= x) && (await api('apiSavedThreads', A, 0, 'desc', null)).threads[0].rootId === roots[24]);
  check('오래된 순도 첫 글 날짜로', asc.every((x, i) => !i || asc[i - 1] <= x));

  // 화면
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const cx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'allow' });
  await cx.addInitScript(t => { try { if (!localStorage.getItem('rp.token') && !localStorage.getItem('out')) localStorage.setItem('rp.token', t); } catch (e) { /* 빈 화면 */ } }, A);
  let page = await cx.newPage();
  const errors = [];
  const watch = () => page.on('pageerror', e => { if (!/localStorage/.test(e.message)) errors.push(e.message); });
  watch();
  const text = s => page.evaluate(q => { const e = document.querySelector(q); return e ? e.innerText : ''; }, s);
  const open = async (hash, ms) => { await page.evaluate(h => { location.hash = h; }, hash); await sleep(ms || 1000); };
  const kept = () => page.evaluate(() => new Promise(done => {
    const r = indexedDB.open('lychee-offline');
    r.onsuccess = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('posts')) { d.close(); done([]); return; }
      const q = d.transaction('posts').objectStore('posts').getAll();
      q.onsuccess = () => { d.close(); done(q.result.map(t => [t.rootId, t.posts.length])); };
    };
  }));
  await page.goto(BASE);
  await page.waitForSelector('#feed .post');
  await sleep(1500);
  await open('#/archive');
  check('브라우저에서는 꺼져 있고 켜는 단추가 있음', /오프라인 저장 켜기/.test(await text('#off-line')));
  await page.tap('[data-act="offline-on"]');
  await page.waitForFunction(() => /타래 24개를 저장했습니다/.test(document.querySelector('#off-line').innerText), null, { timeout: 15000 }).catch(() => {});
  check('모두 저장', (await kept()).length === 24 && /타래 24개를/.test(await text('#off-line')), await text('#off-line'));

  await page.close();
  await cx.setOffline(true);
  page = await cx.newPage();
  watch();
  await page.goto(BASE);
  await sleep(2500);
  await open('#/archive');
  check('끊긴 채 다시 열어도 보관함이 보임', /오프라인입니다/.test(await text('#off-line')) && /첫 글 24/.test(await text('#alist')), await text('#view'));
  await open('#/post/' + roots[3]);
  let v = await text('#view');
  check('끊긴 채 타래', /첫 글 3\./.test(v) && /답글 3\./.test(v) && /겨울 이야기/.test(v) && /저장해 둔 내용/.test(v), v);
  await page.evaluate(() => document.querySelector('#view [data-act="read-book"]').click());
  await sleep(1000);
  check('끊긴 채 타래 읽기', /답글 3\./.test(await page.evaluate(() => (document.querySelector('.reader') || {}).textContent || '')));
  await page.goBack();
  await open('#/post/' + roots[5]);
  await cx.setOffline(false);
  await sleep(2500);
  v = await text('#view');
  check('연결되면 새 내용으로', !/저장해 둔 내용/.test(v) && /더 쓴 답글/.test(v), v);

  // 보는 사이 바뀐 것
  await api('apiCreatePost', B, '나중에 온 답글', roots[7], 0, '');
  await open('#/post/' + roots[0]);
  await page.evaluate(() => document.querySelector('#view [data-act="thread-save"]').click());
  await sleep(19000);
  const now = new Map(await kept());
  check('새 답글과 새로 보관한 타래를 받음', now.get(roots[7]) === 3 && now.get(roots[0]) === 2, [now.get(roots[7]), now.get(roots[0])]);

  // 신호가 약해 답이 오지 않음
  await cx.route('**/api', async r => { if (/"apiThread"/.test(r.request().postData() || '')) { await sleep(14000); } await r.continue().catch(() => {}); });
  await page.evaluate(() => { location.hash = '#/archive'; });
  await sleep(800);
  await open('#/post/' + roots[9], 9500);
  v = await text('#view');
  check('오래 답이 없으면 저장해 둔 것을 먼저', /답글 9\./.test(v) && /연결이 원활하지 않습니다/.test(v), v);
  await cx.unroute('**/api');

  await open('#/settings/device');
  await page.tap('#offline-on');
  await sleep(1000);
  check('끄면 지움', (await kept()).length === 0);
  await page.tap('#offline-on');
  await sleep(4000);
  check('다시 켜면 다시 받음', (await kept()).length === 25, (await kept()).length);
  check('화면 오류 없음', !errors.length, errors);
  await browser.close();
  console.log(`${results.filter(Boolean).length}/${results.length}`);
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
