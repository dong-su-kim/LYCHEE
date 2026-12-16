// Mastodon archive import: two people, imported in reverse order, relinked into one thread.
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
// 글 올리기는 서버 답을 기다리지 않고 먼저 보여 주고, 타래는 받아 둔 글부터 보여 줍니다.
// 화면에서 글 번호·순서를 읽기 전에, 보내는 중인 글과 불러오는 중인 타래가 끝나기를 기다립니다.
const settle = pg => pg.waitForFunction(() => !document.querySelector('.is-pending') && !document.querySelector('.list-loading') && !(document.querySelector('#thread-loading') && !document.querySelector('#thread-loading').hidden) && !(document.querySelector('#sync-bar') && !document.querySelector('#sync-bar').hidden), null, { timeout: 15000 });
const fs = require('fs');

// 모바일 타래 화면에서는 아래 탭이 숨겨져 있어서(입력창 받침), 사람처럼 뒤로 가기로 나온 뒤 탭을 누릅니다
const tab = async (P, nav) => {
  for (let i = 0; i < 6 && !(await P.isVisible('.tabbar')); i++) { await P.click('.topbar .back'); await P.waitForTimeout(150); }
  await P.click(`.tabbar [data-nav="${nav}"]`);
};
const BASE = 'http://localhost:8787/';
const FX = __dirname + '/fixtures/';
const SHOTS = __dirname + '/shots';
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond });
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : ''));
}
const state = () => fetch(BASE + '__state').then(r => r.json());
const run = (fn, args) => fetch(BASE + 'run/' + fn, { method: 'POST', body: JSON.stringify(args || []) }).then(r => r.json());
const apiv = async (fn, args) => { const r = await run(fn, args); if (!r.ok) throw new Error(r.message); return r.value; };

async function signup(page, handle, pw) {
  await page.goto(BASE);
  await page.waitForSelector('#auth:not([hidden])');
  await page.click('[data-auth-tab="signup"]');
  await page.fill('#signup-form [name=handle]', handle);
  await page.fill('#signup-form [name=password]', pw);
  await page.fill('#signup-form [name=invite]', 'lychee-test-invite-2026');
  await page.click('#signup-form [type=submit]'); await settle(page);
  await page.waitForSelector('#profile-form');
  await page.click('#profile-form [type=submit]'); await settle(page);
  await page.waitForSelector('#feed');
}
async function openImport(page, mobile) {
  if (mobile) { await tab(page, 'more'); await page.click('.menu-list [data-nav="archive"]'); }
  else await page.click('.rail [data-nav="archive"]');
  await page.waitForFunction(() => S_loaded());
}

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const A = await (await browser.newContext({ viewport: { width: 1320, height: 900 }, acceptDownloads: true })).newPage();
  const B = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage();
  const errors = [];
  for (const [n, p] of [['A', A], ['B', B]]) {
    p.on('pageerror', e => errors.push(n + ': ' + e.message));
    p.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL_CONNECTION_FAILED/.test(m.text())) errors.push(n + ' console: ' + m.text()); }); // 하네스는 외부 이미지(lh3) 접속 불가
  }
  await signup(A, 'lothar', 'secret12');
  await signup(B, 'elena', 'secret34');
  // 상대 계정은 다음 실시간 확인(몇 초) 때 알게 됩니다. 이름 확인 전에 기다립니다
  await A.waitForFunction(() => document.querySelector('#presence').textContent.includes('elena'), null, { timeout: 15000 });

  // ── 1. 엘레나 먼저 (모바일, zip) ──
  await tab(B, 'more');
  await B.click('.menu-list [data-nav="archive"]');
  await B.waitForSelector('#alist .empty');
  check('empty archive shows import CTA', await B.$('#alist [data-act="open-import"]') !== null);
  await B.click('#alist [data-act="open-import"]');
  await B.waitForSelector('#imp-file');
  await B.setInputFiles('#imp-file', FX + 'elena-archive.zip');
  await B.waitForSelector('#imp-form');
  const bFacts = await B.textContent('.imp-facts');
  check('zip read: 5 posts found', bFacts.includes('글 5개'), bFacts);
  const visB = await B.$$eval('input[name=vis]', els => els.map(e => [e.value, e.checked, e.disabled]));
  check('visibility defaults (direct off, empty disabled)', JSON.stringify(visB) === JSON.stringify([['public', true, false], ['unlisted', true, false], ['private', true, false], ['direct', false, true]]), visB);
  check('poll rendered as text', (await B.textContent('#imp-preview')).includes('[투표] 숲 / 성'));
  await B.screenshot({ path: SHOTS + '/20-import-mobile.png', fullPage: true });
  await B.click('#imp-go');
  await B.waitForFunction(() => /새로/.test(document.querySelector('#imp-result').textContent), null, { timeout: 15000 });
  check('elena import result', (await B.textContent('#imp-result')).includes('새로 5개'), await B.textContent('#imp-result'));
  let arc = await apiv('apiArchive', [await B.evaluate(() => localStorage.getItem('rp.token')), 0, 'desc', 'all']);
  check('before partner import: 5 separate threads', arc.total === 5 && arc.importers === 1, { total: arc.total, importers: arc.importers });

  // ── 2. 로타르 (데스크톱, tar.gz) ──
  await A.click('.rail [data-nav="archive"]');
  await A.waitForSelector('.arch-tools');
  await A.waitForSelector('#alist .post, #alist .empty'); // 첫 응답을 다 받은 뒤 이동(예전 버그 재현 조건)
  await A.click('.arch-tools [data-act="open-import"]');
  await A.setInputFiles('#imp-file', FX + 'not-an-archive.gz');
  await A.waitForFunction(() => document.querySelector('#imp-status').textContent.length > 5 && !/읽는 중/.test(document.querySelector('#imp-status').textContent));
  check('non-archive file rejected with message', /형식|찾지/.test(await A.textContent('#imp-status')), await A.textContent('#imp-status'));
  await A.setInputFiles('#imp-file', FX + 'lothar-archive.tar.gz');
  await A.waitForSelector('#imp-form', { timeout: 20000 });
  const aFacts = await A.textContent('.imp-facts');
  check('tar.gz read past 5MB media + pax long name: 6 posts, boost skipped', aFacts.includes('글 6개') && aFacts.includes('부스트 1개'), aFacts);
  const opts = await A.$$eval('select[name=partner] option', o => o.map(x => x.textContent));
  check('partner choices from mentions', opts.some(t => t.includes('@elena@rp.social')) && opts.some(t => t.includes('@bob@other.town')), opts);
  const href = await A.$eval('select[name=partner] option:nth-child(2)', o => o.value);
  await A.selectOption('select[name=partner]', href);
  check('partner filter keeps own root, drops bob conversation (4)', (await A.textContent('.imp-count')).includes('4'), await A.textContent('.imp-count'));
  await A.check('input[name=profile]');
  await A.screenshot({ path: SHOTS + '/21-import-desktop.png', fullPage: true });
  await A.click('#imp-go');
  await A.waitForFunction(() => /새로/.test(document.querySelector('#imp-result').textContent), null, { timeout: 15000 });
  check('lothar import result', (await A.textContent('#imp-result')).includes('새로 4개'), await A.textContent('#imp-result'));
  const meAfter = (await run('apiBootstrap', [await A.evaluate(() => localStorage.getItem('rp.token'))])).value.me;
  check('profile taken from actor.json', meAfter.displayName === '로타르 폰 데어 라우에');
  check('profile fields taken from actor.json (first 3, HTML to text)', JSON.stringify(meAfter.fields) === JSON.stringify([
    { name: '소속', value: '제국 북부 기사단' }, { name: '나이', value: '32' }, { name: '테마곡', value: 'https://example.com/song' }]), meAfter.fields);

  // ── 3. 보관함에서 이어진 타래 ──
  await A.click('#imp-result [data-nav="archive"]');
  await A.waitForSelector('#alist .post');
  const pressed = await A.$eval('[data-act="arch-filter"][aria-pressed="true"]', b => b.dataset.filter);
  check('archive defaults to shared threads once both imported', pressed === 'shared', pressed);
  const items = await A.$$('#alist .post');
  check('one shared thread', items.length === 1);
  check('thread has 7 posts across both archives', (await A.textContent('#alist .post .post-meta')).includes('글 7개'), await A.textContent('#alist .post .post-meta'));
  check('no [타래 보기] button in archive list (clicking the post opens it)', !(await A.$('#alist [data-act="thread"].link-btn')));
  await A.click('#alist .post [data-act="read-book"]');
  await A.waitForSelector('.reader .rd-cover h1');
  await A.waitForTimeout(300);
  check('archive: [책으로 읽기] opens the book (cover, all 7 posts, page label)', (await A.$$('.reader .rd-post')).length === 7 && /글 7개/.test(await A.textContent('.rd-cover')) && /^1 \/ \d+$/.test((await A.textContent('.rd-page')).trim()), await A.textContent('.rd-page'));
  await A.keyboard.press('Escape');
  await A.waitForFunction(() => !document.querySelector('.reader'));
  check('summary counts all', (await A.textContent('#arch-sum')).includes('가져온 글 9개'), await A.textContent('#arch-sum'));
  await A.screenshot({ path: SHOTS + '/22-archive.png' });
  await A.click('[data-act="arch-filter"][data-filter="all"]');
  await A.waitForFunction(() => document.querySelectorAll('#alist .post').length === 3);
  check('all-threads view shows OOC + poll threads too', true);
  await A.click('[data-act="arch-filter"][data-filter="shared"]');
  await A.waitForFunction(() => document.querySelectorAll('#alist .post').length === 1);

  await A.click('#alist .post .post-text');
  await A.waitForSelector('#thread-list .post'); await settle(A);
  const texts = await A.$$eval('#thread-list .post-text', els => els.map(e => e.textContent));
  const authors = await A.$$eval('#thread-list .handle', els => els.map(e => e.textContent));
  check('thread order L E L L E L E', authors.join(',') === '@lothar,@elena,@lothar,@lothar,@elena,@lothar,@elena', authors);
  check('html → text with paragraphs', texts[0] === '성문 앞, 로타르는 말에서 내렸다.\n\n"늦었군."', texts[0]);
  check('reply mention stripped + image marker', texts[2] === '로타르는 대답 대신 고삐를 건넸다.\n“가지.”\n\n[이미지: 고삐를 건네는 그림]', texts[2]);
  const cwTexts = await A.$$eval('#thread-list .post', els => els.map(e => (e.querySelector('.cw-text') || {}).textContent || ''));
  check('CW kept as a real CW (collapsed, body separate)', cwTexts[4].includes('피 묘사') && texts[4] === '엘레나는 칼을 뽑았다.' &&
    await A.$eval('#thread-list .post:nth-child(5) .post-text', e => e.hidden), [cwTexts[4], texts[4]]);
  check('formula-looking text kept', texts[5] === '=1+1', texts[5]);
  const link = await A.$eval('#thread-list .post:nth-child(4) .post-text a', a => a.href);
  check('mastodon ellipsis link restored', link === 'https://example.com/very/long/path?q=1', link);
  check('strand lines connect all 7', (await A.$$('#thread-list .post.ln-top')).length === 6);
  check('imported marker shown', (await A.$$('#thread-list .post-actions .edited')).length === 7);
  await A.screenshot({ path: SHOTS + '/23-archive-thread.png', fullPage: true });

  // ── 4. 가져온 타래를 사이트에서 이어 쓰기 ──
  await A.fill('#thread-tail textarea', '몇 해가 지나, 로타르는 다시 성문 앞에 섰다.');
  await A.click('#thread-tail [type=submit]'); await settle(A);
  await A.waitForFunction(() => document.querySelectorAll('#thread-list .post').length === 8);
  check('continued archived thread', true);
  await tab(B, 'home');
  await B.waitForFunction(() => Array.from(document.querySelectorAll('#feed .post-text')).some(e => e.textContent.includes('몇 해가 지나')), null, { timeout: 12000 });
  check('continuation appears live on partner home', true);
  await B.click('#feed .post .post-text');
  await B.waitForSelector('#thread-list .post'); await settle(B);
  check('partner sees whole 8-post thread', (await B.$$('#thread-list .post')).length === 8);

  // 가져온 글 수정 → 상대 화면 반영
  const firstId = await A.$eval('#thread-list .post:first-child', el => el.dataset.id);
  await A.click(`#thread-list .post[data-id="${firstId}"] [data-act="edit"]`);
  await A.fill('#modal textarea', '성문 앞, 로타르는 말에서 내렸다. (고침)');
  await A.click('#modal [type=submit]'); await settle(A);
  await B.waitForFunction(id => (document.querySelector(`#thread-list .post[data-id="${id}"] .post-text`) || {}).textContent === '성문 앞, 로타르는 말에서 내렸다. (고침)', firstId, { timeout: 12000 });
  check('edit of imported post reaches partner live', Number(firstId) > 1000000, firstId);

  // ── 5. 다시 가져오기 = 중복 건너뜀 (json 두 파일) ──
  await A.click('.rail [data-nav="archive"]');
  await A.click('.arch-tools [data-act="open-import"]');
  await A.setInputFiles('#imp-file', [FX + 'outbox.json', FX + 'actor.json']);
  await A.waitForSelector('#imp-form');
  await A.selectOption('select[name=partner]', href);
  await A.click('#imp-go');
  await A.waitForFunction(() => /새로/.test(document.querySelector('#imp-result').textContent));
  check('re-import adds nothing, skips 4', (await A.textContent('#imp-result')).includes('새로 0개') && (await A.textContent('#imp-result')).includes('4개는 건너뛰'), await A.textContent('#imp-result'));

  // 남의 아카이브를 내 계정으로 가져오기 막기
  const tokB = await B.evaluate(() => localStorage.getItem('rp.token'));
  const steal = await run('apiImportMastodon', [tokB, { actorUri: 'https://rp.social/users/lothar' }, []]);
  check('cannot import partner archive into own account', !steal.ok && steal.message.includes('@lothar'), steal.message);

  // ── 6. 엘레나가 지웠다가 다시 가져오기 ──
  await tab(B, 'more');
  await B.click('.menu-list [data-nav="archive"]');
  await B.waitForSelector('#amore [data-act="clear-import"]');
  await B.click('#amore [data-act="clear-import"]');
  await B.click('#modal [data-c="1"]');
  await B.waitForFunction(() => !document.querySelector('#amore [data-act="clear-import"]'), null, { timeout: 10000 });
  arc = await apiv('apiArchive', [tokB, 0, 'desc', 'shared']);
  check('after clear: no shared thread', arc.total === 0, arc.total);
  arc = await apiv('apiArchive', [tokB, 0, 'desc', 'all']);
  check('after clear: thread structure kept, lothar 4 + live 1 remain', arc.threads.length === 1 && arc.threads[0].count === 5, arc.threads.map(t => t.count));
  await B.click('[data-act="arch-filter"][data-filter="shared"]');
  await B.waitForSelector('#alist .empty');
  check('shared-empty message explains', (await B.textContent('#alist')).includes('상대도 자신의'));
  await B.click('.arch-tools [data-act="open-import"]');
  await B.setInputFiles('#imp-file', FX + 'elena-archive.zip');
  await B.waitForSelector('#imp-form');
  await B.click('#imp-go');
  await B.waitForFunction(() => /새로/.test(document.querySelector('#imp-result').textContent), null, { timeout: 15000 });
  arc = await apiv('apiArchive', [tokB, 0, 'desc', 'shared']);
  check('re-import after clear relinks to 8 (7 imported + live)', arc.total === 1 && arc.threads[0].count === 8, arc.threads.map(t => t.count));

  // ── 7. 백업에 포함 ──
  await A.click('.rail [data-nav="backup"]');
  const [d] = await Promise.all([A.waitForEvent('download'), A.click('[data-act="export"][data-fmt="csv"][data-to="download"]')]);
  const csv = fs.readFileSync(await d.path(), 'utf8');
  check('CSV includes imported posts with source URL', csv.includes('"마스토돈 원래 주소"') && csv.includes('https://rp.social/users/elena/statuses/2002'));
  const [d2] = await Promise.all([A.waitForEvent('download'), A.click('[data-act="export"][data-fmt="log"][data-to="download"]')]);
  const log = fs.readFileSync(await d2.path(), 'utf8');
  fs.writeFileSync(SHOTS + '/import-log.txt', log);
  const idxL1 = log.indexOf('성문 앞'), idxCont = log.indexOf('몇 해가 지나');
  check('text log: imported thread in time order with continuation', idxL1 > 0 && idxCont > idxL1);

  // ── 8. 시트 상태 ──
  const st = await state();
  const arch = st.sheets.find(s => s.name === 'Archive');
  check('Archive sheet exists with header', arch && arch.rows[0][9] === 'sourceUri');
  check('no formula written', st.formulaWrites === 0, st.formulaWrites);
  const actorMap = JSON.parse(st.props.MASTO_ACTORS || '{}');
  check('actor map stored as HMAC index (no URLs)', Object.keys(actorMap).length === 2 && Object.keys(actorMap).every(k => k.startsWith('h:')));
  const all = JSON.stringify(st.sheets) + JSON.stringify(st.props);
  const leaks = ['rp.social', 'other.town', '성문 앞', '피 묘사', '고삐', '로타르 폰', '오늘은 역극', 'example.com'].filter(w => all.includes(w));
  check('no imported plaintext or Mastodon URLs in sheet/properties', leaks.length === 0, leaks);
  check('no page errors', errors.length === 0, errors);
  console.log(`\n${results.filter(r => r.ok).length}/${results.length} passed`);
  await browser.close();
  process.exit(results.every(r => r.ok) ? 0 : 1);
})().catch(e => { console.error('TEST CRASH', e); process.exit(2); });
