// 인스타그램 형식 화면(리치): 타임라인 카드·사진 넘기기·두 번 눌러 좋아요·내용 경고·댓글 줄,
// 타래(게시물+댓글, 답글 들여쓰기, 입력칸 '댓글 달기…', 답글 달기), 하트가 상대 화면에 바로, 좋아요 수 정하기,
// 구분 설정의 보기 방식 고르기, 플러그인을 끄면 기본 형식으로
// insta-seed.js가 플러그인을 넣고 R2를 켠 빈 DB를 띄워 글을 만든 뒤 돌리고, 끝나면 다시 비웁니다: node ui-insta.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const fs = require('fs');
const { execSync } = require('child_process');
const { seed, cleanup, api, BASE } = require('./insta-seed.js');
const SHOTS = __dirname + '/shots';
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : '')); };
const toastIs = (p, re, timeout) => p.waitForFunction(src => { const t = document.querySelector('#toast'); return t && !t.hidden && new RegExp(src).test(t.textContent); }, re.source, { timeout: timeout || 8000 }).then(() => true, () => false);
const txt = (p, sel) => p.evaluate(s => { const e = document.querySelector(s); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; }, sel);

(async () => {
  const s = await seed();
  const { tA, tB, AU, ids } = s;
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [], csp = [];
  const mk = async (tok, vp, dark) => {
    const c = await b.newContext({ viewport: vp, colorScheme: dark ? 'dark' : 'light', hasTouch: !!(vp.width < 500) });
    await c.addInitScript(t => { try { localStorage.setItem('rp.token', t); } catch (e) { /* 빈 페이지 */ } }, tok);
    const p = await c.newPage();
    p.on('pageerror', e => errors.push(String(e)));
    p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) { errors.push(m.text()); if (/Content Security Policy/.test(m.text())) csp.push(m.text()); } });
    return p;
  };
  const A = await mk(tA, { width: 1200, height: 1000 });
  const B = await mk(tB, { width: 400, height: 860 }, true);
  await A.goto(BASE); await A.waitForSelector('#feed .skin-insta');
  await B.goto(BASE); await B.waitForSelector('#feed .skin-insta');
  const card = id => `#feed .skin-insta[data-id="${id}"]`;

  // ── 1. 타임라인 카드 ──
  const kinds = await A.$$eval('#feed > .post', els => els.map(e => (e.classList.contains('ig-root') ? 'R' : e.classList.contains('ig-reply') ? 'c' : 'n') + e.dataset.id));
  check('구분의 첫 글은 사진 카드, 답글은 댓글 줄, 다른 구분은 기본 카드', ['R' + ids.trip, 'c' + ids.c1, 'c' + ids.c2, 'c' + ids.c3, 'R' + ids.cafe, 'R' + ids.text, 'R' + ids.cw, 'n' + ids.other].every(k => kinds.includes(k)), kinds);
  // 게시물+댓글 3개(4개)라 홈에서는 첫 댓글이 접힘: 인스타그램처럼 짧은 줄과 글자만, 누르면 펼침
  const igFold = await A.$eval('#feed > .feed-fold', e => ({ skin: e.dataset.skin, text: e.textContent.trim(), next: +e.nextElementSibling.dataset.id, hid: !!document.querySelector('#feed > .post.fold-hid[data-id="' + e.previousElementSibling.dataset.id + '"]'), line: getComputedStyle(e, '::before').width, pad: getComputedStyle(e).paddingLeft })).catch(() => null);
  check('홈: 접힌 댓글은 인스타그램식 한 줄(짧은 줄 + 문구)', !!igFold && igFold.skin === 'insta' && igFold.text === '이어진 글 1개 더 보기' && igFold.next === ids.c2 && igFold.hid && igFold.line === '24px' && igFold.pad === '58px', igFold);
  await A.click('#feed > .feed-fold');
  await A.waitForTimeout(200);
  check('게시물 바로 아래 댓글 줄은 "어느 게시물" 줄을 숨김', await A.$eval(card(ids.c1), e => e.classList.contains('th-cont') && getComputedStyle(e.querySelector('.ig-ctx')).display === 'none'));
  check('답글의 답글은 들여 씀', await A.$eval(card(ids.c2), e => e.classList.contains('ig-nested') && parseFloat(getComputedStyle(e.querySelector('.ig-c')).marginLeft) > 30));
  check('머리: 구분 이름(전체 보기에서)·시간·메뉴', /lothar\.vdl\s?인스타 AU/.test(await txt(A, card(ids.trip) + ' .ig-head')) && !!(await A.$(card(ids.trip) + ' .ig-head time[data-ts]')) && !!(await A.$(card(ids.trip) + ' [data-ig="more"]')), await txt(A, card(ids.trip) + ' .ig-head'));
  check('사진 세 장: 1/3·점 세 개·미리 보기는 늘 1:1', (await txt(A, card(ids.trip) + ' .ig-count')) === '1/3' && (await A.$$(card(ids.trip) + ' .ig-dots i')).length === 3 &&
    Math.abs(await A.$eval(card(ids.trip) + ' .ig-media', e => e.getBoundingClientRect().width / e.getBoundingClientRect().height) - 1) < 0.02 &&
    Math.abs(await A.$eval(card(ids.cafe) + ' .ig-media', e => e.getBoundingClientRect().width / e.getBoundingClientRect().height) - 1) < 0.02);
  check('캡션: 이름 + 글, 댓글 모두 보기', /^lothar\.vdl 바다 보러 왔다/.test(await txt(A, card(ids.trip) + ' .ig-cap')) && (await txt(A, card(ids.trip) + ' .ig-allc')) === '댓글 3개 모두 보기');
  check('좋아요: 남이 누른 1개(내 하트는 비어 있음)', (await txt(A, card(ids.trip) + ' .ig-likes')) === '좋아요 1개' && (await A.getAttribute(card(ids.trip) + ' .ig-bar .ig-heart', 'aria-pressed')) === 'false');
  check('글쓴이가 정한 숫자 + 내가 누른 하트', (await txt(A, card(ids.cafe) + ' .ig-likes')) === '좋아요 1.2만개' && (await A.getAttribute(card(ids.cafe) + ' .ig-bar .ig-heart', 'aria-pressed')) === 'true' &&
    (await A.$eval(card(ids.cafe) + ' .ig-bar .ig-heart', e => getComputedStyle(e).color)) === 'rgb(232, 68, 90)');
  check('사진 없는 글: 머리 아래 본문(이름 되풀이 없음)', !(await A.$(card(ids.text) + ' .ig-media')) && /^사진 없는 글도/.test(await txt(A, card(ids.text) + ' .ig-body')) && !(await A.$(card(ids.text) + ' .ig-cap')));
  check('내용 경고: 사진을 덮고 캡션은 경고만', !!(await A.$(card(ids.cw) + ' .ig-media.is-cw .ig-cover')) && /드라마 결말 스포일러/.test(await txt(A, card(ids.cw) + ' .ig-cover')) &&
    await A.$eval(card(ids.cw) + ' .ig-cwbody', e => e.hidden));
  await A.click(card(ids.cw) + ' .ig-cover-btn');
  check('[사진 보기]: 덮개가 사라지고 캡션 글도 보임', !(await A.$(card(ids.cw) + ' .ig-cover')) && !(await A.$eval(card(ids.cw) + ' .ig-cwbody', e => e.hidden)));
  await A.screenshot({ path: SHOTS + '/insta-feed-desktop.png' });

  // ── 2. 사진 넘기기·크게 보기·두 번 눌러 좋아요 ──
  await A.hover(card(ids.trip) + ' .ig-media');
  await A.click(card(ids.trip) + ' .ig-nav.next');
  check('다음 사진: 2/3, 이전 단추 보임', (await txt(A, card(ids.trip) + ' .ig-count')) === '2/3' && await A.$eval(card(ids.trip) + ' .ig-nav.prev', e => !e.hidden) &&
    await A.$eval(card(ids.trip) + ' .ig-dots i:nth-child(2)', e => e.classList.contains('on')));
  await A.click(card(ids.trip) + ' .ig-slide[data-i="1"]');
  await A.waitForSelector('.lightbox', { timeout: 3000 }).catch(() => {});
  check('한 번 누르면 크게 보기(그 사진부터)', !!(await A.$('.lightbox')) && /2 \/ 3/.test(await txt(A, '.lightbox .lb-count')));
  await A.keyboard.press('Escape');
  await A.waitForTimeout(400);
  await A.dblclick(card(ids.trip) + ' .ig-slide[data-i="1"]');
  check('두 번 누르면 좋아요(크게 보기는 열지 않음, 가운데 하트)', (await A.getAttribute(card(ids.trip) + ' .ig-bar .ig-heart', 'aria-pressed')) === 'true' &&
    !!(await A.$(card(ids.trip) + ' .ig-burst.go')) && !(await A.$('.lightbox')));
  await A.waitForFunction(id => { const e = document.querySelector(`#feed .skin-insta[data-id="${id}"] .ig-likes`); return e && e.textContent === '좋아요 2개'; }, ids.trip, { timeout: 8000 }).catch(() => {});
  await A.waitForTimeout(800);
  check('다시 그려도 보던 사진(2/3) 그대로, 좋아요 2개', (await txt(A, card(ids.trip) + ' .ig-count')) === '2/3' && (await txt(A, card(ids.trip) + ' .ig-likes')) === '좋아요 2개');
  await B.waitForFunction(id => { const e = document.querySelector(`#feed .skin-insta[data-id="${id}"] .ig-likes`); return e && e.textContent === '좋아요 2개'; }, ids.trip, { timeout: 10000 }).catch(() => {});
  check('상대 화면에도 바로 좋아요 2개', (await txt(B, card(ids.trip) + ' .ig-likes')) === '좋아요 2개');
  const tripNow = await api('apiThread', tA, ids.trip).then(r => (r.posts || []).find(p => p.id === ids.trip)).catch(() => null);
  check('하트는 리치의 마음으로 들어감(예전 하트와 함께 셈)', tripNow && (tripNow.likes || []).length === 1 && ((tripNow.ext && tripNow.ext.insta && tripNow.ext.insta.by) || []).length === 1, tripNow && [tripNow.likes, tripNow.ext]);

  // 휴대폰: 옆으로 밀기
  const box = await B.$eval(card(ids.trip) + ' .ig-media', e => { e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  await B.mouse.move(box.x + box.w * 0.8, box.y + box.h / 2);
  await B.mouse.down();
  await B.mouse.move(box.x + box.w * 0.2, box.y + box.h / 2 + 4, { steps: 6 });
  await B.mouse.up();
  await B.waitForTimeout(500);
  check('휴대폰: 밀어서 다음 사진(크게 보기는 열지 않음)', (await txt(B, card(ids.trip) + ' .ig-count')) === '2/3' && !(await B.$('.lightbox')));
  await B.screenshot({ path: SHOTS + '/insta-feed-mobile.png' });

  // ── 3. 타래: 게시물 + 댓글 ──
  await A.click(card(ids.trip) + ' .ig-allc');
  await A.waitForSelector('#thread-list .ig-thread');
  check('타래: 머리에 보기 방식 이름', /인스타그램 형식/.test(await txt(A, '#thread-au .au-mode')));
  const tops = await A.$$eval('#thread-list .ig-cs > .ig-cgroup > .ig-c', els => els.map(e => +e.dataset.postId));
  const subs = await A.$$eval(`#thread-list .ig-cgroup .ig-sub .ig-c`, els => els.map(e => +e.dataset.postId));
  check('게시물에 단 글은 댓글, 댓글에 단 글은 그 아래로', JSON.stringify(tops) === JSON.stringify([ids.c1, ids.c3]) && JSON.stringify(subs) === JSON.stringify([ids.c2]), { tops, subs });
  check('답글의 답글은 @이름', /^@elena_moon$/.test(await txt(A, `#thread-list [data-post-id="${ids.c2}"] .ig-at`)));
  check('댓글 수·좋아요·내 댓글만 수정·삭제', (await txt(A, '#thread-list .ig-cs-h')) === '댓글 3개' && /좋아요 2개/.test(await txt(A, `#thread-list [data-post-id="${ids.c1}"] .ig-cmeta`)) &&
    !!(await A.$(`#thread-list [data-post-id="${ids.c2}"] [data-ig="edit"]`)) && !(await A.$(`#thread-list [data-post-id="${ids.c1}"] [data-ig="edit"]`)));
  check('입력칸: 댓글 달기… / 게시, 답글 줄은 숨김', (await A.getAttribute('#thread-tail textarea', 'placeholder')) === '댓글 달기…' &&
    (await txt(A, '#thread-tail [type=submit]')) === '게시' && await A.$eval('#thread-tail .replying', e => e.hidden));
  await A.fill('#thread-tail textarea', '바람 덕분에 사진이 더 좋아졌어');
  await A.click('#thread-tail [type=submit]');
  await A.waitForFunction(() => Array.from(document.querySelectorAll('#thread-list .ig-cs > .ig-cgroup > .ig-c')).some(e => /바람 덕분에/.test(e.textContent) && !e.classList.contains('is-pending')), null, { timeout: 10000 }).catch(() => {});
  let th = await api('apiThread', tA, ids.trip);
  const mine1 = th.posts.find(p => /바람 덕분에/.test(p.content));
  check('그냥 쓰면 게시물에 댓글(첫 글에 답글)', mine1 && mine1.replyToId === ids.trip && (await txt(A, '#thread-list .ig-cs-h')) === '댓글 4개', mine1);
  await A.click(`#thread-list [data-post-id="${ids.c3}"] [data-ig="reply"]`);
  check('[답글 달기]: 그 댓글을 표시하고 답글 줄', await A.$eval(`#thread-list [data-post-id="${ids.c3}"]`, e => e.classList.contains('is-target')) &&
    /elena_moon 님에게 답글 남기는 중/.test(await txt(A, '#thread-tail .replying')) && !(await A.$eval('#thread-tail .replying', e => e.hidden)));
  await A.screenshot({ path: SHOTS + '/insta-thread-reply.png' });
  await A.fill('#thread-tail textarea', '결국 바다에 빠뜨림');
  await A.click('#thread-tail [type=submit]');
  await A.waitForFunction(id => Array.from(document.querySelectorAll('#thread-list .ig-cgroup')).some(g => g.querySelector(`:scope > .ig-c[data-post-id="${id}"]`) && /결국 바다에/.test((g.querySelector('.ig-sub') || {}).textContent || '')), ids.c3, { timeout: 10000 }).catch(() => {});
  th = await api('apiThread', tA, ids.trip);
  const mine2 = th.posts.find(p => /결국 바다에/.test(p.content));
  check('답글은 그 댓글 아래로, 보낸 뒤 답글 줄은 다시 숨김', mine2 && mine2.replyToId === ids.c3 && await A.$eval('#thread-tail .replying', e => e.hidden) &&
    !(await A.$('#thread-list .ig-c.is-target')));
  await A.click(`#thread-list [data-post-id="${ids.c3}"] .ig-heart`);
  check('댓글 하트', (await A.getAttribute(`#thread-list [data-post-id="${ids.c3}"] .ig-heart`, 'aria-pressed')) === 'true');
  await A.click('#thread-list .ig-post [data-ig="comment"]');
  check('게시물의 말풍선: 입력칸으로(답글 줄 없이)', await A.evaluate(() => document.activeElement && document.activeElement.matches('#thread-tail textarea')) && await A.$eval('#thread-tail .replying', e => e.hidden));
  await A.click(`#thread-list [data-post-id="${ids.c2}"] .ig-at`);
  await A.waitForTimeout(300);
  check('@이름을 누르면 그 댓글로', await A.$eval(`#thread-list [data-post-id="${ids.c1}"]`, e => e.classList.contains('flash')));

  // ── 4. 메뉴·좋아요 수 ──
  await B.goto(BASE + '#/post/' + ids.cafe); await B.waitForSelector('#thread-list .ig-thread');
  await B.click('#thread-list .ig-post [data-ig="more"]');
  await B.waitForSelector('.ig-menu');
  const menuB = await B.$$eval('.ig-menu button', bs => bs.map(x => x.textContent));
  check('글쓴이 메뉴: 공유·북마크·좋아요 수 정하기·노래 넣기·수정·삭제(타래에서는 게시물로 이동 없음)', JSON.stringify(menuB) === JSON.stringify(['공유', '북마크', '좋아요 수 정하기', '노래 넣기', '수정', '삭제']), menuB);
  await B.screenshot({ path: SHOTS + '/insta-menu-mobile.png' });
  await B.click('.ig-menu [data-m="count"]');
  await B.waitForSelector('.ig-count-form');
  await B.fill('.ig-count-form input', '만개');
  await B.click('.ig-count-form [type=submit]');
  await B.waitForTimeout(500);
  check('형식이 틀리면 창 안에 안내', /숫자로 적어 주세요/.test(await txt(B, '.ig-count-form .ig-err')));
  await B.fill('.ig-count-form input', '3.4K');
  await B.click('.ig-count-form [type=submit]');
  check('좋아요 수를 정함', await toastIs(B, /좋아요 수를 3\.4K개로 보여 줍니다/) && (await txt(B, '#thread-list .ig-post .ig-likes')) === '좋아요 3.4K개');
  await A.goto(BASE); await A.waitForSelector(card(ids.cafe));
  await A.waitForFunction(id => { const e = document.querySelector(`#feed .skin-insta[data-id="${id}"] .ig-likes`); return e && e.textContent === '좋아요 3.4K개'; }, ids.cafe, { timeout: 10000 }).catch(() => {});
  await A.click(card(ids.cafe) + ' [data-ig="more"]');
  await A.waitForSelector('.ig-menu');
  const menuA = await A.$$eval('.ig-menu button', bs => bs.map(x => x.textContent));
  check('남의 게시물 메뉴: 게시물로 이동·공유·북마크만', JSON.stringify(menuA) === JSON.stringify(['게시물로 이동', '공유', '북마크']), menuA);
  await A.click('.ig-menu [data-m="bookmark"]');
  check('메뉴에서 북마크 → 북마크 아이콘 채워짐', await toastIs(A, /북마크에 추가했습니다/) && (await A.getAttribute(card(ids.cafe) + ' [data-ig="bookmark"]', 'aria-pressed')) === 'true');
  await A.click(card(ids.cafe) + ' .ig-likes');
  await A.waitForSelector('.ig-likers');
  check('좋아요를 누르면 누른 멤버(그 구분의 이름)와 정한 숫자 안내', /글쓴이가 정한 ‘좋아요 3\.4K개’/.test(await txt(A, '.ig-likers')) && /lothar\.vdl\s?@lothar/.test(await txt(A, '.ig-likers ul')), await txt(A, '.ig-likers'));
  await A.keyboard.press('Escape');

  // ── 4-1. 노래(인스타그램처럼 이름 아래 '♫ 아티스트 · 곡명', 사진 오른쪽 아래 소리 단추) ──
  await A.goto(BASE); await A.reload(); await A.waitForSelector(card(ids.trip) + ' [data-ig="more"]');
  await A.click(card(ids.trip) + ' [data-ig="more"]');
  await A.waitForSelector('.ig-menu [data-m="music"]');
  check('내 게시물 메뉴에 노래 넣기', (await txt(A, '.ig-menu [data-m="music"]')) === '노래 넣기' && !(await A.$('.ig-menu [data-m="nomusic"]')));
  await A.click('.ig-menu [data-m="music"]');
  await A.waitForSelector('.ig-music-form');
  await A.fill('.ig-music-form [name="url"]', 'https://example.com/x');
  await A.fill('.ig-music-form [name="title"]', '겨울의 성문');
  await A.click('.ig-music-form [type="submit"]');
  await A.waitForFunction(() => /유튜브 영상 주소/.test(document.querySelector('.ig-music-form .ig-err').textContent));
  check('노래: 주소가 틀리면 창 안에 안내', true);
  await A.fill('.ig-music-form [name="url"]', 'https://youtu.be/dQw4w9WgXcQ?t=42');
  await A.fill('.ig-music-form [name="artist"]', '북부 합창단과 성벽 아래의 오래된 관악대');
  await A.click('.ig-music-form [type="submit"]');
  check('노래를 넣으면 알림', await toastIs(A, /노래를 넣었습니다/));
  await A.waitForSelector(card(ids.trip) + ' .ig-song');
  const songTxt = await A.$eval(card(ids.trip) + ' .ig-song .ig-song-t', e => e.textContent);
  check('이름 아래 ‘♫ 아티스트 · 곡명’(길면 흘러감)', songTxt === '북부 합창단과 성벽 아래의 오래된 관악대 · 겨울의 성문' && await A.$eval(card(ids.trip) + ' .ig-song', e => e.classList.contains('is-long') && !!e.querySelector('svg')), songTxt);
  const sb = card(ids.trip) + ' .ig-media [data-ig="sound"]';
  check('사진 오른쪽 아래 소리 단추(꺼짐)', (await A.getAttribute(sb, 'aria-pressed')) === 'false' && /소리 켜기/.test(await A.getAttribute(sb, 'aria-label')));
  await A.click(sb);
  await A.waitForSelector('.ig-player iframe', { state: 'attached' });
  const pl = await A.$eval('.ig-player iframe', f => { const r = f.getBoundingClientRect(); return { src: f.getAttribute('src'), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right) }; });
  check('소리 켜기: 화면 밖 200×200 플레이어, 정한 구간(42초부터 30초)', /youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?/.test(pl.src) && /start=42/.test(pl.src) && /end=72/.test(pl.src) && /enablejsapi=1/.test(pl.src) && pl.w === 200 && pl.h === 200 && pl.right < 0, pl);
  check('켜진 동안: 단추 눌림, 노래 줄 강조', (await A.getAttribute(sb, 'aria-pressed')) === 'true' && await A.$eval(card(ids.trip) + ' .ig-song', e => e.classList.contains('is-playing')));
  await A.screenshot({ path: SHOTS + '/insta-music.png' });
  await A.click(card(ids.trip) + ' .ig-song');
  check('노래 줄을 누르면 끄기', !(await A.$('.ig-player')) && (await A.getAttribute(sb, 'aria-pressed')) === 'false');
  await A.click(sb);
  await A.waitForSelector('.ig-player iframe', { state: 'attached' });
  await A.goto(BASE + '#/aus');
  await A.waitForSelector('.au-card');
  await A.waitForTimeout(2200);
  check('다른 화면으로 가면 노래가 멈춤', !(await A.$('.ig-player')));
  await B.goto(BASE); await B.reload(); await B.waitForSelector(`#feed .skin-insta[data-id="${ids.trip}"] .ig-song`, { timeout: 10000 });
  check('상대 화면에도 노래 줄', /겨울의 성문/.test(await txt(B, `#feed .skin-insta[data-id="${ids.trip}"] .ig-song`)));
  await B.click(`#feed .skin-insta[data-id="${ids.trip}"] [data-ig="more"]`);
  await B.waitForSelector('.ig-menu');
  check('남의 게시물에는 노래 메뉴 없음', !(await B.$('.ig-menu [data-m="music"]')));
  await B.keyboard.press('Escape');
  await A.goto(BASE); await A.reload(); await A.waitForSelector(card(ids.trip) + ' [data-ig="more"]');
  await A.click(card(ids.trip) + ' [data-ig="more"]');
  await A.waitForSelector('.ig-menu [data-m="nomusic"]');
  check('노래가 있으면 바꾸기·빼기', (await txt(A, '.ig-menu [data-m="music"]')) === '노래 바꾸기');
  await A.click('.ig-menu [data-m="nomusic"]');
  check('노래 빼기', await toastIs(A, /노래를 뺐습니다/) && !(await A.$(card(ids.trip) + ' .ig-song')));

  // ── 5. 구분 설정: 보기 방식 ──
  await A.goto(BASE + '#/aus'); await A.waitForSelector(`.au-card[data-au="${AU}"] select[data-au-view]`);
  const opts = await A.$$eval(`.au-card[data-au="${AU}"] select[data-au-view] option`, os => os.map(o => o.textContent + (o.selected ? '*' : '')));
  check('구분 설정: 보기 방식 고르기(플러그인 형식 포함)', JSON.stringify(opts) === JSON.stringify(['기본 형식', '채팅 형식', '인스타그램 형식*']) && /글을 사진 카드로/.test(await txt(A, `.au-card[data-au="${AU}"] .au-view small`)), opts);
  check('새 구분 만들기 칸도 고르기로', !!(await A.$('#au-new select[name="view"]')));
  await A.screenshot({ path: SHOTS + '/insta-aus.png' });
  await A.selectOption(`.au-card[data-au="${AU}"] select[data-au-view]`, '');
  check('기본 형식으로 바꿈', await toastIs(A, /원래 형식으로 표시합니다/) && /타래를 글 목록으로/.test(await txt(A, `.au-card[data-au="${AU}"] .au-view small`)));
  await B.goto(BASE); await B.waitForSelector('#feed .post');
  await B.waitForTimeout(1500);
  check('상대 타임라인도 기본 카드로', !(await B.$('#feed .skin-card')));
  await A.goto(BASE + '#/aus'); await A.waitForSelector(`.au-card[data-au="${AU}"] select[data-au-view]`);
  await A.selectOption(`.au-card[data-au="${AU}"] select[data-au-view]`, 'skin:insta.feed');
  check('다시 인스타그램 형식으로', await toastIs(A, /인스타그램 형식으로 표시합니다/));
  await B.waitForSelector('#feed .skin-insta', { timeout: 10000 }).catch(() => {});
  check('상대 타임라인도 바로 다시 사진 카드로', !!(await B.$('#feed .skin-insta')));

  // ── 6. 프로필·플러그인 끄기 ──
  await A.goto(BASE + '#/user/2'); await A.reload(); await A.waitForSelector('#plist .post');
  check('프로필 목록에도 사진 카드', !!(await A.$(`#plist .skin-insta[data-id="${ids.cafe}"]`)));
  await api('apiPluginSet', tA, 'insta', false);
  await A.goto(BASE); await A.reload(); await A.waitForSelector('#feed .post');
  check('플러그인을 끄면 기본 카드', !(await A.$('#feed .skin-card')) && !!(await A.$(`#feed .post[data-id="${ids.trip}"] .post-media`)));
  await A.goto(BASE + '#/aus'); await A.waitForSelector(`.au-card[data-au="${AU}"] select[data-au-view]`);
  check('구분 설정에는 꺼진 플러그인의 형식으로 남음', /꺼진 플러그인의 형식/.test(await txt(A, `.au-card[data-au="${AU}"] select[data-au-view] option:checked`)) &&
    /플러그인이 꺼져 있어/.test(await txt(A, `.au-card[data-au="${AU}"] .au-view small`)));
  await api('apiPluginSet', tA, 'insta', true);

  check('CSP 위반 없음', csp.length === 0, csp);
  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
})().catch(e => { console.error(e); results.push(false); }).finally(() => {
  cleanup();
  try { execSync('pkill -f "wrangler[ ]dev"'); } catch (e) { /* 이미 꺼짐 */ }
  const pass = results.filter(Boolean).length;
  console.log(`\n${pass}/${results.length} 통과`);
  process.exit(pass === results.length ? 0 : 1);
});
