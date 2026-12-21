// [타래 읽기]: 보관하지 않은 타래도 타래 화면에서 바로 책처럼 읽기(GitHub판)
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-thread-read.js
const { chromium } = require(process.env.PW || '/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = process.env.SHOTS || '/home/claude/rp-cf/test/shots';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };

(async () => {
  const tA = await signup('reader_a', 'pw-reader-a1'), tB = await signup('reader_b', 'pw-reader-b1');
  await api('apiUpdateProfile', tA, { displayName: '하나', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
  await api('apiUpdateProfile', tB, { displayName: '두리', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' });
  const root = await api('apiCreatePost', tA, '보관하지 않은 타래의 첫 글', 0, 0, '');
  let last = root;
  for (let i = 0; i < 4; i++) last = await api('apiCreatePost', i % 2 ? tA : tB, `이어진 글 ${i + 1}`, last.id, 0, '');
  const single = await api('apiCreatePost', tB, '혼자인 글', 0, 0, '');
  check('보관하지 않은 상태', (await api('apiSavedThreads', tA, 0, 'saved', 'all')).saved === 0);

  const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const P = await ctx.newPage();
  P.on('pageerror', e => errors.push(String(e)));
  P.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await P.goto(BASE);
  await P.waitForSelector('#feed .post');
  await P.evaluate(id => { location.hash = '#/post/' + id; }, last.id);
  await P.waitForSelector('.thread-au [data-act="read-book"]');
  const bar = await P.textContent('.thread-au');
  check('보관하지 않은 타래에도 [타래 읽기]와 [타래 보관]', /타래 읽기/.test(bar) && /타래 보관/.test(bar), bar);
  check('보관하지 않았으니 제목·메모 칸은 없음', !(await P.$('.thread-note')));
  await P.evaluate(() => scrollTo(0, 0));
  await P.screenshot({ path: SHOTS + '/thread-read-bar.png' });
  await P.click('.thread-au [data-act="read-book"]');
  await P.waitForSelector('.reader .rd-cover h1');
  check('타래 읽기: 첫 글이 제목, 글 5개 모두', (await P.textContent('.rd-cover h1')) === '보관하지 않은 타래의 첫 글' && (await P.$$('.reader .rd-post')).length === 5 && /글 5개/.test(await P.textContent('.rd-cover')));
  check('창 이름', (await P.getAttribute('.reader', 'aria-label')) === '보관하지 않은 타래의 첫 글 타래 읽기');
  await P.waitForTimeout(400);
  await P.screenshot({ path: SHOTS + '/thread-read-open.png' });
  await P.click('[data-rd="close"]');
  await P.waitForSelector('.reader', { state: 'detached' });
  check('읽은 뒤에도 보관되지 않음', (await api('apiSavedThreads', tA, 0, 'saved', 'all')).saved === 0);
  // 혼자인 글(답글 없는 글)에도 열림
  await P.evaluate(id => { location.hash = '#/post/' + id; }, single.id);
  await P.waitForSelector(`.thread-au [data-act="read-book"][data-id="${single.id}"]`);
  check('답글 없는 글에도 [타래 읽기]', true);
  check('화면 오류 없음', !errors.length, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`\n${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
