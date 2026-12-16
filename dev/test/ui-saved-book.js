// 보관한 타래의 제목·메모(나만 봄)와 책으로 읽기(GitHub판)
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-saved-book.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = '/home/claude/rp-cf/test/shots';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const fails = async (fn, ...args) => { try { await api(fn, ...args); return ''; } catch (e) { return e.message; } };
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' });
  const para = '북쪽 성문은 겨울마다 닫혔다. 로타르는 그 문 앞에서 열 번째 겨울을 맞았다. 바람이 성벽을 따라 낮게 울었고, 횃불은 몇 번이나 꺼질 뻔했다. ';
  const root = await api('apiCreatePost', tA, para.repeat(3), 0, 0, '');
  let last = root;
  for (let i = 0; i < 9; i++) last = await api('apiCreatePost', i % 2 ? tA : tB, (i % 2 ? '로타르: ' : '엘레나: ') + para.repeat(2) + ` (${i + 1})`, last.id, 0, i === 4 ? '부상 묘사' : '');
  const other = await api('apiCreatePost', tB, '다른 타래', 0, 0, '');

  // ── 1) 서버: 제목·메모 ──
  await api('apiSaveThread', tA, root.id, true);
  const n1 = await api('apiSaveThreadNote', tA, last.id, '북쪽 성문의 겨울', '첫 장면.\n다시 읽을 것');
  check('제목·메모 저장(타래의 아무 글로도)', n1.rootId === root.id && n1.title === '북쪽 성문의 겨울' && n1.memo === '첫 장면.\n다시 읽을 것');
  check('타래를 열면 내 제목·메모', (await api('apiThread', tA, root.id)).note.title === '북쪽 성문의 겨울');
  check('상대에게는 보이지 않음', !(await api('apiThread', tB, root.id)).note);
  const sv = await api('apiSavedThreads', tA, 0, 'saved', 'all');
  check('보관함 목록에 제목·메모', sv.threads[0].title === '북쪽 성문의 겨울' && sv.threads[0].memo === '첫 장면.\n다시 읽을 것');
  check('제목은 60자까지', /60자/.test(await fails('apiSaveThreadNote', tA, root.id, 'x'.repeat(61), '')));
  const n2 = await api('apiSaveThreadNote', tA, other.id, '다른 것', '');
  check('보관하지 않은 타래에 넣으면 함께 보관', n2.on && (await api('apiSavedThreads', tA, 0, 'saved', 'all')).saved === 2);
  await api('apiSaveThreadNote', tA, other.id, '', '');
  check('둘 다 비우면 지움(보관은 그대로)', !(await api('apiThread', tA, other.id)).note.title && (await api('apiSavedThreads', tA, 0, 'saved', 'all')).saved === 2);

  // ── 2) 화면 ──
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const open = async (vp, mobile) => {
    const ctx = await b.newContext({ viewport: vp, isMobile: !!mobile, hasTouch: !!mobile });
    await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
    const P = await ctx.newPage();
    P.on('pageerror', e => errors.push(String(e)));
    P.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await P.goto(BASE);
    await P.waitForSelector('#feed .post');
    return P;
  };
  const P = await open({ width: 1280, height: 860 });
  await P.evaluate(id => { location.hash = '#/post/' + id; }, root.id);
  await P.waitForSelector('.thread-note');
  check('타래 위에 내 제목·메모와 단추', /북쪽 성문의 겨울/.test(await P.textContent('.thread-note')) && /다시 읽을 것/.test(await P.textContent('.thread-note')) && !!(await P.$('.thread-note [data-act="read-book"]')));
  await P.click('.thread-note [data-act="thread-note"]');
  await P.waitForSelector('#note-form');
  check('제목·메모 창(나만 보인다는 안내)', (await P.inputValue('#note-form [name=title]')) === '북쪽 성문의 겨울' && /나에게만 보입니다/.test(await P.textContent('#note-form')));
  await P.fill('#note-form [name=title]', '북쪽 성문의 열 번째 겨울');
  await P.click('#note-form [type=submit]');
  await P.waitForFunction(() => /열 번째 겨울/.test((document.querySelector('.thread-note') || {}).textContent || ''));
  check('저장하면 바로 바뀜', (await api('apiThread', tA, root.id)).note.title === '북쪽 성문의 열 번째 겨울');
  // 보관함
  await P.evaluate(() => { location.hash = '#/archive'; });
  await P.waitForSelector(`#alist .sv-item [data-act="read-book"][data-id="${root.id}"]`);
  const item = `#alist .sv-item:has([data-act="read-book"][data-id="${root.id}"])`;
  const first = await P.textContent(item);
  check('보관함: 제목·메모와 [책으로 읽기]·[제목·메모 수정]', /북쪽 성문의 열 번째 겨울/.test(first) && /첫 장면/.test(first) && /책으로 읽기/.test(first) && /제목·메모 수정/.test(first));
  // 책으로 읽기
  await P.click(`${item} [data-act="read-book"]`);
  await P.waitForSelector('.reader .rd-cover h1');
  await P.waitForTimeout(500);
  const pageText = () => P.textContent('.rd-page');
  const pg = async () => (await pageText()).split('/').map(x => Number(x.trim()));
  let [p1, total] = await pg();
  check('책: 표지(제목·메모·쓴 사람·기간)', (await P.textContent('.rd-cover h1')) === '북쪽 성문의 열 번째 겨울' && /다시 읽을 것/.test(await P.textContent('.rd-cover')) && /로타르 · 엘레나/.test(await P.textContent('.rd-cover')) && /글 10개/.test(await P.textContent('.rd-cover')));
  check('책: 쪽으로 나눔(넓은 화면은 두 쪽씩)', p1 === 1 && total >= 2 && (await P.$eval('.rd-flow', e => parseFloat(e.style.columnWidth))) < 640, [p1, total]);
  check('책: 이름은 캐릭터 색, CW 글은 경고 표시', (await P.$$('.rd-post')).length === 10 && /CW · 부상 묘사/.test(await P.textContent('.rd-flow')) && (await P.$eval('.rd-who', e => getComputedStyle(e).color)) === 'rgb(132, 86, 194)');
  await P.keyboard.press('ArrowRight');
  check('→로 다음 쪽', (await pg())[0] === 2);
  const vb = await (await P.$('.rd-view')).boundingBox();
  await P.mouse.click(vb.x + vb.width * 0.9, vb.y + vb.height / 2);
  const afterTap = (await pg())[0];
  await P.mouse.click(vb.x + vb.width * 0.1, vb.y + vb.height / 2);
  check('오른쪽을 누르면 다음, 왼쪽은 앞', afterTap === Math.min(3, total) && (await pg())[0] === afterTap - 1);
  await P.screenshot({ path: SHOTS + '/book-1-wide.png' });
  const sw0 = await P.$eval('.rd-flow', f => [f.scrollWidth, getComputedStyle(f).fontSize]);
  await P.click('[data-rd="prefs"]');
  await P.click('[data-rd="bigger"]'); await P.click('[data-rd="bigger"]');
  await P.waitForTimeout(300);
  const bigger = (await pg())[1];
  const sw1 = await P.$eval('.rd-flow', f => [f.scrollWidth, getComputedStyle(f).fontSize]);
  check('글자를 키우면 글이 더 많은 단으로(쪽 수 다시 계산)', sw1[0] > sw0[0] && sw1[1] === '22.5px' && bigger >= total && bigger === Math.ceil((sw1[0] + 46) / ((await P.$eval('.rd-view', v => v.clientWidth)) + 48)), [total, bigger, sw0, sw1]);
  await P.click('.rd-theme[data-theme="night"]');
  check('밤 바탕', (await P.$eval('.reader', e => e.dataset.theme)) === 'night' && (await P.$eval('.reader', e => getComputedStyle(e).backgroundColor)) === 'rgb(26, 26, 31)');
  await P.keyboard.press('End');
  const endPage = (await pg())[0];
  check('End로 마지막 쪽(끝)', endPage === (await pg())[1]);
  await P.keyboard.press('Escape');
  await P.waitForFunction(() => !document.querySelector('.reader'));
  check('Esc로 닫음(뒤 화면 스크롤 잠금도 풀림)', !(await P.$eval('html', e => e.classList.contains('reading'))));
  await P.click(`${item} [data-act="read-book"]`);
  await P.waitForSelector('.reader .rd-cover h1');
  await P.waitForTimeout(400);
  check('다시 열면 읽던 곳과 글자·바탕을 기억', (await pg())[0] === (await pg())[1] && (await P.$eval('.reader', e => e.dataset.theme)) === 'night');
  await P.keyboard.press('Escape');
  // 보관 해제: 제목·메모가 있으면 확인
  await P.click(`${item} [data-act="unsave-thread"]`);
  await P.waitForSelector('.confirm');
  check('제목·메모가 있는 타래를 보관 해제하면 확인', /제목·메모도 지워집니다/.test(await P.textContent('.confirm')));
  await P.click('.confirm [data-c="0"]').catch(async () => { await P.keyboard.press('Escape'); });
  await P.waitForTimeout(300);
  check('취소하면 그대로', (await api('apiSavedThreads', tA, 0, 'saved', 'all')).saved === 2);
  // 휴대폰: 한 쪽씩, 밀어서 넘기기
  const M = await open({ width: 390, height: 844 }, true);
  await M.evaluate(id => { location.hash = '#/post/' + id; }, root.id);
  await M.waitForSelector('.thread-note [data-act="read-book"]');
  await M.click('.thread-note [data-act="read-book"]');
  await M.waitForSelector('.reader .rd-cover h1');
  await M.waitForTimeout(400);
  await M.keyboard.press('Home');
  const mcols = await M.$eval('.rd-flow', e => parseFloat(e.style.columnWidth));
  const mv = await (await M.$('.rd-view')).boundingBox();
  check('휴대폰: 한 쪽씩(화면 폭)', Math.abs(mcols - mv.width) < 2, [mcols, mv.width]);
  const before = Number((await M.textContent('.rd-page')).split('/')[0]);
  await M.touchscreen.tap(mv.x + mv.width * 0.85, mv.y + mv.height * 0.5);
  await M.waitForTimeout(300);
  check('휴대폰: 오른쪽을 눌러 다음 쪽', Number((await M.textContent('.rd-page')).split('/')[0]) === before + 1);
  await M.screenshot({ path: SHOTS + '/book-2-mobile.png' });
  check('스크립트 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
