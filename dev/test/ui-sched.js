// 브라우저로: 작성창 [예약], 예약된 글 화면(수정·지금 올리기·취소·못 올린 글), 메뉴 표시(GitHub판)
// 빈 DB로 띄운 서버(./reset.sh, .dev.vars의 DEV_SCHED_MIN_MS=3000)에 대고 돌립니다: node ui-sched.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = '/home/claude/rp-cf/test/shots';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiCreatePost', tB, '엘레나의 첫 글', 0, 0, '');
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const open = async (token, vp) => {
    const ctx = await b.newContext({ viewport: vp || { width: 1100, height: 900 }, timezoneId: 'Asia/Seoul' });
    await ctx.addInitScript(t => localStorage.setItem('rp.token', t), token);
    const P = await ctx.newPage();
    P.on('pageerror', e => errors.push(String(e)));
    P.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
    await P.goto(BASE);
    await P.waitForSelector('#feed .post');
    return { ctx, P };
  };
  const A = await open(tA);
  const railSched = () => A.P.$eval('.rail .nav[data-nav="scheduled"]', el => !el.hidden);
  check('예약이 없으면 메뉴에 ‘예약된 글’ 안 보임', !(await railSched()));

  // 1) 작성창 [예약]
  await A.P.click('.home-composer [data-sched-toggle]');
  check('[예약]을 누르면 시각 칸, 단추는 ‘예약’', !(await A.P.$eval('.home-composer .sched-field', el => el.hidden)) && (await A.P.textContent('.home-composer [type=submit]')).trim() === '예약');
  const def = await A.P.$eval('.home-composer [name=schedAt]', el => new Date(el.value).getTime() - Date.now());
  check('처음 시각은 1시간쯤 뒤', def > 55 * 60e3 && def < 66 * 60e3, def);
  await A.P.click('.home-composer [data-sched-q="t9"]');
  const t9 = await A.P.$eval('.home-composer [name=schedAt]', el => el.value);
  check('‘내일 오전 9시’', /T09:00$/.test(t9), t9);
  await A.P.fill('.home-composer textarea', '내일 아침에 올라갈 글');
  await A.P.screenshot({ path: SHOTS + '/sched-1-composer.png' });
  await A.P.click('.home-composer [type=submit]');
  await A.P.waitForSelector('.toast', { timeout: 5000 }).catch(() => {});
  check('예약하면 안내(시각과 함께)', /오전 9:00에 올라갑니다/.test(await A.P.textContent('.toast').catch(() => '')));
  check('작성창은 비고 다시 ‘게시’', (await A.P.inputValue('.home-composer textarea')) === '' && (await A.P.textContent('.home-composer [type=submit]')).trim() === '게시' && await A.P.$eval('.home-composer .sched-field', el => el.hidden));
  check('타임라인에는 아직 없음', !/내일 아침에 올라갈 글/.test(await A.P.textContent('#feed')));
  await A.P.waitForFunction(() => !document.querySelector('.rail .nav[data-nav="scheduled"]').hidden, null, { timeout: 3000 }).catch(() => {});
  check('예약이 생기면 메뉴에 ‘예약된 글’', await railSched());

  // 2) 예약된 글 화면
  await A.P.click('.rail .nav[data-nav="scheduled"]');
  await A.P.waitForSelector('.sched-item');
  const head = await A.P.textContent('.sched-item .sched-head');
  check('예약 목록: 시각(요일·오전/오후)과 남은 시간', /\(.\) 오전 9:00/.test(head) && /시간 뒤|일 뒤/.test(head), head);
  await A.P.screenshot({ path: SHOTS + '/sched-2-list.png' });
  // 수정
  await A.P.click('.sched-item [data-act="sched-edit"]');
  await A.P.waitForSelector('#sched-form');
  await A.P.fill('#sched-form [name=content]', '고친 예약 글');
  await A.P.fill('#sched-form [name=cw]', '스포일러');
  await A.P.click('#sched-form [type=submit]');
  await A.P.waitForFunction(() => /고친 예약 글/.test(document.querySelector('#sched-list').textContent));
  check('수정: 내용과 CW', /CW: 스포일러/.test(await A.P.textContent('#sched-list')));
  // 지금 올리기
  await A.P.click('.sched-item [data-act="sched-now"]');
  await A.P.waitForFunction(() => /예약된 글이 없습니다/.test(document.querySelector('#sched-list').textContent), null, { timeout: 8000 }).catch(() => {});
  check('지금 올리기: 목록이 비고 안내', /예약된 글이 없습니다/.test(await A.P.textContent('#sched-list')));
  const tl = await api('apiTimeline', tB, 0);
  check('지금 올린 글은 타임라인에(CW 포함)', tl.posts.some(p => p.content === '고친 예약 글' && p.cw === '스포일러'));

  // 3) 시각이 되면 올라가고, 화면의 표시도 사라짐
  const soon = await api('apiSchedulePost', tA, Date.now() + 4000, '알람으로 올라갈 글', 0, 0, '');
  await A.P.click('.rail .nav[data-nav="home"]');
  await A.P.waitForFunction(() => [...document.querySelectorAll('#feed > .post')].some(e => /알람으로 올라갈 글/.test(e.textContent)), null, { timeout: 25000 }).catch(() => {});
  check('정한 시각에 올라와 홈에 보임', /알람으로 올라갈 글/.test(await A.P.textContent('#feed')));
  await A.P.waitForFunction(() => document.querySelector('.rail .nav[data-nav="scheduled"]').hidden, null, { timeout: 8000 }).catch(() => {});
  check('다 올라가면 메뉴의 ‘예약된 글’ 숨김', !(await railSched()), soon.item.id);

  // 4) 못 올린 글: 빨간 표시, 새 글로 올리기
  const parent = await api('apiCreatePost', tB, '곧 지워질 원글', 0, 0, '');
  await api('apiSchedulePost', tA, Date.now() + 4000, '지워진 원글에 단 답글', parent.id, 0, '');
  await api('apiDeletePost', tB, parent.id);
  await A.P.waitForFunction(() => { const n = document.querySelector('.rail .nav[data-nav="scheduled"]'); const b = n && n.querySelector('.badge'); return n && !n.hidden && b && !b.hidden && b.textContent === '1'; }, null, { timeout: 30000 }).catch(() => {});
  check('못 올리면 메뉴에 빨간 수 1', (await A.P.$eval('.rail .nav[data-nav="scheduled"] .badge', el => el.hidden ? '' : el.textContent)) === '1');
  await A.P.click('.rail .nav[data-nav="scheduled"]');
  await A.P.waitForSelector('.sched-item.is-fail');
  const fail = await A.P.textContent('.sched-item.is-fail');
  check('못 올린 글: 까닭과 ‘새 글로 올리기’', /올리지 못함/.test(fail) && /삭제/.test(fail) && !!(await A.P.$('.sched-item.is-fail [data-act="sched-new"]')), fail);
  await A.P.screenshot({ path: SHOTS + '/sched-3-fail.png' });
  await A.P.click('.sched-item.is-fail [data-act="sched-new"]');
  await A.P.waitForFunction(() => /예약된 글이 없습니다/.test(document.querySelector('#sched-list').textContent), null, { timeout: 8000 }).catch(() => {});
  check('새 글로 올리기', (await api('apiTimeline', tB, 0)).posts.some(p => p.content === '지워진 원글에 단 답글' && !p.replyToId));

  // 5) 취소
  await api('apiSchedulePost', tA, Date.now() + 3600e3, '취소할 예약', 0, 0, '');
  await A.P.click('.rail .nav[data-nav="home"]');
  await A.P.click('.rail .nav[data-nav="scheduled"]');
  await A.P.waitForSelector('.sched-item [data-act="sched-cancel"]');
  await A.P.click('.sched-item [data-act="sched-cancel"]');
  await A.P.waitForSelector('[data-c="1"]');
  await A.P.click('[data-c="1"]');
  await A.P.waitForFunction(() => /예약된 글이 없습니다/.test(document.querySelector('#sched-list').textContent), null, { timeout: 8000 }).catch(() => {});
  check('예약 취소', (await api('apiScheduled', tA)).items.length === 0);

  // 6) 답글 창에서도 예약, 휴대폰 더보기 메뉴
  const M = await open(tA, { width: 390, height: 844 });
  await api('apiSchedulePost', tA, Date.now() + 3600e3, '휴대폰에서 볼 예약', 0, 0, '');
  await M.P.reload();
  await M.P.waitForSelector('#feed .post');
  await M.P.click('.tabbar .nav[data-nav="more"]');
  await M.P.waitForSelector('.menu-list [data-nav="scheduled"]');
  check('휴대폰: 더보기에 ‘예약된 글’', /예약된 글/.test(await M.P.textContent('.menu-list [data-nav="scheduled"]')));
  await M.P.click('.tab-write[data-act="compose"]');
  await M.P.waitForSelector('#modal .composer [data-sched-toggle]');
  await M.P.click('#modal .composer [data-sched-toggle]');
  const fieldBox = await M.P.$eval('#modal .sched-field', el => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), right: Math.round(r.right) }; });
  check('휴대폰: 시각 칸이 화면 안', fieldBox.right <= 390, fieldBox);
  await M.P.screenshot({ path: SHOTS + '/sched-4-mobile.png' });

  check('스크립트 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
