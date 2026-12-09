// 자동봇 화면 시험: 멘션 자동 완성 → 주사위·선택 → 상대 화면에 실시간, 봇 안내 창, 설정에서 아이디·문구 목록 바꾸기
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-bot.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = __dirname + '/shots';
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };

(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' });
  const root = await api('apiCreatePost', tB, '안개 낀 숲길. 갈림길 앞에서 엘레나가 멈춰 섰다.', 0, 0, '');

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const watch = (P, who) => {
    P.on('pageerror', e => errors.push(who + ': ' + e));
    P.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(who + ': ' + m.text()); });
  };
  const ctxA = await b.newContext({ viewport: { width: 1100, height: 820 } });
  await ctxA.addInitScript(t => localStorage.setItem('rp.token', t), tA);
  const A = await ctxA.newPage(); watch(A, 'A');
  const ctxB = await b.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });
  await ctxB.addInitScript(t => localStorage.setItem('rp.token', t), tB);
  const B = await ctxB.newPage(); watch(B, 'B');
  await A.goto(BASE + '#/post/' + root.id); await A.waitForSelector('#thread-dock textarea');
  await B.goto(BASE + '#/post/' + root.id); await B.waitForSelector('#thread-dock textarea');
  await A.waitForTimeout(800);

  // 1) @b 로 자동 완성 → 봇 고르기
  await A.click('#thread-dock textarea');
  await A.keyboard.type('“어느 쪽으로 갈까.” 로타르가 동전을 꺼냈다. @b');
  await A.waitForSelector('#thread-dock .ac:not([hidden]) button[data-handle="bot"]', { timeout: 3000 }).catch(() => {});
  const acBot = await A.$('#thread-dock .ac:not([hidden]) button[data-handle="bot"]');
  check('멘션 자동 완성에 봇이 나옴', !!acBot);
  if (acBot) await acBot.dispatchEvent('mousedown');
  await A.keyboard.type('[선택](왼쪽 길, 오른쪽 길) 그리고 [2d6]');
  const typed = await A.$eval('#thread-dock textarea', el => el.value);
  check('자동 완성으로 @bot 이 들어감', /@bot \[선택\]/.test(typed), typed);
  await A.click('#thread-dock button[type=submit]');
  await A.waitForSelector('#thread-list .post .bot-tag', { timeout: 8000 });
  await A.waitForTimeout(400);
  const botPost = await A.evaluate(() => {
    const el = [...document.querySelectorAll('#thread-list .post')].find(p => p.querySelector('.bot-tag'));
    return el && { name: el.querySelector('.name strong').textContent, html: el.querySelector('.post-text').innerHTML, acts: [...el.querySelectorAll('.post-actions .link-btn')].map(x => x.textContent) };
  });
  check('보내자마자 봇 답글이 보임(봇 표시)', botPost && botPost.name === '봇', botPost);
  check('선택 결과가 굵게', botPost && /선택\(왼쪽 길, 오른쪽 길\) → <strong>(왼쪽 길|오른쪽 길)<\/strong>/.test(botPost.html), botPost && botPost.html);
  check('주사위 결과가 굵게', botPost && /2d6 → [1-6] \+ [1-6] = <strong>\d+<\/strong>/.test(botPost.html), botPost && botPost.html);
  check('봇을 부른 사람에게는 [삭제]만(고치기 없음)', botPost && botPost.acts.includes('삭제') && !botPost.acts.includes('수정'), botPost && botPost.acts);
  check('내 글의 @bot 은 멘션으로 표시', await A.evaluate(() => [...document.querySelectorAll('#thread-list .mention')].some(m => m.textContent === '@bot')));
  await A.screenshot({ path: SHOTS + '/bot-1-thread-pc.png' });

  // 2) 상대 화면(모바일)에 실시간으로
  await B.waitForFunction(() => !!document.querySelector('#thread-list .post .bot-tag'), null, { timeout: 12000 });
  await B.waitForTimeout(400);
  const bActs = await B.evaluate(() => [...document.querySelectorAll('#thread-list .post')].find(p => p.querySelector('.bot-tag')).querySelectorAll('.post-actions [data-act="delete"]').length);
  check('상대 화면에도 봇 답글이 바로 뜸', true);
  check('상대는 남이 부른 봇 답글을 지울 수 없음', bActs === 0);
  await B.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await B.waitForTimeout(200);
  await B.screenshot({ path: SHOTS + '/bot-2-thread-mobile.png' });

  // 3) 봇 이름을 누르면 안내 창 → [봇 설정]
  await A.click('#thread-list .post:has(.bot-tag) .name');
  await A.waitForSelector('#modal:not([hidden]) .bot-help');
  const modal = await A.textContent('#modal .modal-card');
  check('봇을 누르면 프로필 대신 사용법 안내', /\[2d6\]/.test(modal) && /\[선택\]/.test(modal) && /@bot/.test(modal), modal);
  await A.screenshot({ path: SHOTS + '/bot-3-info.png' });
  await A.click('#modal [data-act="bot-settings"]');
  await A.waitForSelector('#bot-form');
  await A.waitForTimeout(700);
  check('[봇 설정]을 누르면 설정의 자동봇 칸으로', await A.evaluate(() => { const r = document.querySelector('#bot-sec').getBoundingClientRect(); return r.top >= -5 && r.top < 200; }));

  // 4) 설정: 아이디·이름 바꾸고 문구 목록 만들기
  await A.fill('#bot-form [name=handle]', 'dice');
  await A.fill('#bot-form [name=name]', '숲의 목소리');
  await A.click('#bot-form [data-bot-add]');
  await A.fill('#bot-lists .bot-list:last-child input', '날씨');
  await A.fill('#bot-lists .bot-list:last-child textarea', '맑음\n안개\n비');
  await A.click('#bot-form [data-bot-add]');
  await A.fill('#bot-lists .bot-list:last-child input', '조우');
  await A.fill('#bot-lists .bot-list:last-child textarea', '늑대 무리\n길 잃은 상인\n아무도 없음');
  await A.screenshot({ path: SHOTS + '/bot-4-settings.png', fullPage: false });
  await A.click('#bot-form [type=submit]');
  await A.waitForFunction(() => /@dice/.test((document.querySelector('.toast') || {}).textContent || ''), null, { timeout: 5000 });
  check('저장하면 안내 문구도 새 아이디로', /@dice \[2d6\]/.test(await A.textContent('#bot-help')));
  await (await A.$('#bot-sec')).scrollIntoViewIfNeeded();
  await A.evaluate(() => document.querySelector('#bot-sec').scrollIntoView({ block: 'start' }));
  await A.waitForTimeout(200);
  await A.screenshot({ path: SHOTS + '/bot-5-settings-saved.png' });
  // 잘못된 값은 폼에 이유
  await A.fill('#bot-form [name=handle]', 'elena');
  await A.click('#bot-form [type=submit]');
  await A.waitForFunction(() => /사람 계정/.test(document.querySelector('#bot-form .form-err').textContent), null, { timeout: 5000 }).catch(() => {});
  check('사람 아이디로 바꾸려 하면 폼에 이유가 나옴', /사람 계정/.test(await A.textContent('#bot-form .form-err')));
  await A.fill('#bot-form [name=handle]', 'dice');

  // 5) 상대(B) 화면도 새 아이디를 알고, 목록으로 부를 수 있음
  await B.waitForFunction(() => {
    const ta = document.querySelector('#thread-dock textarea');
    return !!ta;
  });
  await B.waitForTimeout(3000); // 다음 동기화
  await B.click('#thread-dock textarea');
  await B.keyboard.type('@di');
  await B.waitForSelector('#thread-dock .ac:not([hidden]) button[data-handle="dice"]', { timeout: 5000 }).catch(() => {});
  check('상대 화면의 자동 완성도 새 아이디(@dice)', !!(await B.$('#thread-dock .ac:not([hidden]) button[data-handle="dice"]')));
  await B.keyboard.press('Enter');
  await B.keyboard.type('[날씨] [조우]');
  await B.click('#thread-dock button[type=submit]');
  await B.waitForFunction(() => [...document.querySelectorAll('#thread-list .post-text')].some(t => /날씨 → (맑음|안개|비)/.test(t.textContent)), null, { timeout: 8000 }).catch(() => {});
  const last = await B.evaluate(() => { const ps = [...document.querySelectorAll('#thread-list .post')]; const p = ps[ps.length - 1]; return { name: p.querySelector('.name strong').textContent, text: p.querySelector('.post-text').textContent }; });
  check('바꾼 이름으로, 문구 목록에서 한 줄씩', last.name === '숲의 목소리' && /날씨 → (맑음|안개|비)/.test(last.text) && /조우 → (늑대 무리|길 잃은 상인|아무도 없음)/.test(last.text), last);
  await B.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await B.waitForTimeout(300);
  await B.screenshot({ path: SHOTS + '/bot-6-list-mobile.png' });

  // 6) 내가 부른 봇 답글 지우기
  await A.goto(BASE + '#/post/' + root.id); await A.waitForSelector('#thread-list .post .bot-tag'); await A.waitForTimeout(500);
  await A.click('#thread-list .post:has(.bot-tag) [data-act="delete"]');
  await A.waitForSelector('#modal:not([hidden])');
  check('봇 답글 지우기 확인 문구', /다시 굴릴 수 없습니다/.test(await A.textContent('#modal .modal-card')));
  await A.click('#modal .btn-danger, #modal [data-ok]').catch(async () => { await A.click('#modal button:has-text("삭제")'); });
  await A.waitForTimeout(800);
  check('지운 봇 답글은 "삭제된 글"로', await A.evaluate(() => document.querySelectorAll('#thread-list .post.is-deleted').length === 1));

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const pass = results.filter(Boolean).length;
  console.log(`${pass}/${results.length} 통과`);
  process.exit(pass === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
