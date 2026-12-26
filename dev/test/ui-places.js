// 장소 보기 플러그인(GitHub판): 장소만 있는 타래도, 같은 장소는 한 핀, 실제 장소 아님, 지도에서 찍기, 찾기(OpenStreetMap)·1초 간격,
// 연표의 사건 장소(직접 적기·관련 글이 있는 타래의 장소·지도에 함께),
// 지도(Natural Earth 땅·국경·나라·도시 이름을 SVG로, 타일 없음, 이 기기에 저장, 사이트 색)
// 플러그인을 plugins/에 넣어 묶고 빈 DB로 띄운 뒤 돌리고, 끝나면 다시 비웁니다: node ui-places.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execSync, spawnSync } = require('child_process');
const BASE = 'http://127.0.0.1:8787/';
const WORKER = '/home/claude/rp-cf/worker';
const PDIR = path.join(WORKER, 'plugins');
const SRC = '/home/claude/lychee-plugins/plugins';
const SHOTS = __dirname + '/shots';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const pcall = (tok, fn, ...args) => api('apiPluginCall', tok, 'places', fn, args);
const pfail = async (tok, fn, ...args) => { try { await pcall(tok, fn, ...args); return ''; } catch (e) { return e.message; } };
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

(async () => {
  // ── 0) 서버 도우미(단위) ──
  const S = await import(SRC + '/places/server.js');
  const parsed = S.parseResults(JSON.stringify([{ display_name: '명동, 중구, 서울특별시, 대한민국', lat: '37.5636', lon: '126.9827', type: 'quarter' }, { lat: 'x', lon: 1 }, { display_name: '먼 곳', lat: '95', lon: '0' }]));
  check('찾기 결과 읽기: 좌표가 맞는 것만', parsed.length === 1 && parsed[0].lat === 37.5636 && parsed[0].name.startsWith('명동') && parsed[0].kind === 'quarter', parsed);
  check('찾기 결과가 JSON이 아니면 null', S.parseResults('<html>') === null && S.parseResults('{}') === null);
  check('같은 장소: 띄어쓰기·대소문자 무시', S.normPlace('  서울   명동 ') === '서울 명동' && (await S.placeKey('Paris ')) === (await S.placeKey('paris')));
  let bad = '';
  try { S.cleanSpot({ lat: 91, lon: 0 }); } catch (e) { bad = e.message; }
  check('좌표 검사', /위치/.test(bad) && S.cleanSpot({ lat: '37.1234567', lon: '127', label: ' 가 ' }).lat === 37.123457);

  cleanPlugins();
  fs.cpSync(SRC + '/places', path.join(PDIR, 'places'), { recursive: true });
  fs.cpSync(SRC + '/timeline', path.join(PDIR, 'timeline'), { recursive: true });
  const bld = spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  if (bld.status !== 0) { console.log(bld.stderr); process.exit(1); }
  execSync('bash ' + __dirname + '/reset.sh', { stdio: 'ignore' });
  let code = 1;
  try {
    const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
    await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
    const AU = (await api('apiSaveAu', tA, { name: '제국 AU', chat: false })).id;
    const p1 = await api('apiCreatePost', tA, '명동 거리에서 만났다.', 0, 0, '', null, null, { place: '서울 명동' });
    const p2 = await api('apiCreatePost', tB, '다시 명동.', 0, 0, '', null, null, { place: '서울  명동', title: '두 번째 만남', year: 2024, month: 5 });
    const p3 = await api('apiCreatePost', tA, '응접실의 오후.', 0, 0, '', null, null, { place: '라우에 저택 응접실', year: 1023 });
    const p4 = await api('apiCreatePost', tB, '파리의 밤.', 0, AU, '', null, null, { place: 'Paris' });
    await api('apiCreatePost', tA, '장소 없는 글', 0, 0, '');

    // ── 1) 서버 ──
    let L = await pcall(tA, 'list', 'all');
    const byId = id => L.threads.find(t => t.postId === id);
    check('장소만 있는 타래도(연도 없이) 모든 구분에서', L.threads.length === 4 && byId(p1.id) && byId(p1.id).year === null && byId(p4.id) && byId(p4.id).au === AU, L.threads.map(t => [t.postId, t.place, t.year]));
    check('같은 장소 글자는 같은 키', byId(p1.id).key === byId(p2.id).key && byId(p1.id).key !== byId(p3.id).key);
    check('구분을 고르면 그 구분만', (await pcall(tA, 'list', AU)).threads.map(t => t.postId).join() === String(p4.id));
    check('연표에는 여전히 연도가 있는 타래만', (await api('apiPluginCall', tA, 'timeline', 'list', [0])).threads.map(t => t.postId).sort().join() === [p2.id, p3.id].sort().join());
    check('없는 구분', /없는 구분/.test(await pfail(tA, 'list', 999)));
    await pcall(tB, 'pin', '서울 명동', { lat: 37.5636, lon: 126.9827, label: '명동, 중구, 서울특별시' });
    await pcall(tA, 'pin', '라우에 저택 응접실', 'none');
    L = await pcall(tA, 'list', 'all');
    check('위치 정하기(멤버 누구나): 같은 장소의 타래 모두에', L.spots[byId(p2.id).key] && L.spots[byId(p2.id).key].lat === 37.5636 && L.spots[byId(p3.id).key].none === true, L.spots);
    check('틀린 좌표는 거절', /위치/.test(await pfail(tA, 'pin', 'Paris', { lat: 'x', lon: 2 })));
    check('찾기: 두 글자 이상', /두 글자/.test(await pfail(tA, 'search', ' 가 ')));
    // 시험 환경은 바깥 접속이 막혀 있어 연결 실패 안내가 나와야 함. 연달아 찾으면 1초 간격
    const t0 = Date.now();
    const e1 = await pfail(tA, 'search', '서울 명동');
    const e2 = await pfail(tB, 'search', '부산 해운대');
    const gap = Date.now() - t0;
    check('지도 서비스에 닿지 않으면 안내', /연결하지 못했습니다|지도에서 직접/.test(e1), e1);
    check('사이트 전체에서 1초에 1번까지(두 번째는 기다림)', gap >= 1000 && /연결하지 못했습니다/.test(e2), [gap, e2]);

    // 지도 자료(서버)
    const G = await pcall(tB, 'geo');
    check('지도 자료: 땅·국경(넓게·가까이), 나라 이름, 도시(서울은 수도, ‘특별시’ 없이)', G && G.v === 1 && G.q === 32768 && G.lo.land.startsWith('M') && G.hi.land.length > G.lo.land.length && G.hi.border && G.countries.some(c => c[0] === '대한민국') && G.cities.some(c => c[0] === '서울' && (c[4] & 1)) && G.cities.some(c => c[0] === '도쿄') && !G.cities.some(c => /특별시|광역시|직할시/.test(c[0])), G && { v: G.v, n: G.cities.length });
    check('지도 자료 크기(300KB 이하)', JSON.stringify(G).length < 300 * 1024, JSON.stringify(G).length);

    // ── 2) 화면 ──
    const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
    const errors = [];
    const tiles = [], geoCalls = [];
    const open = async (vp, mobile) => {
      const ctx = await b.newContext({ viewport: vp, isMobile: !!mobile, hasTouch: !!mobile });
      await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tA);
      await ctx.route('https://tile.openstreetmap.org/**', r => { tiles.push(r.request().url()); r.fulfill({ status: 200, contentType: 'image/png', body: PNG }); });
      const P = await ctx.newPage();
      P.on('request', r => { if (r.method() === 'POST' && /"places","geo"/.test(r.postData() || '')) geoCalls.push(r.url()); });
      P.on('pageerror', e => errors.push(String(e)));
      P.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
      await P.goto(BASE);
      await P.waitForSelector('#feed .post');
      return P;
    };
    const P = await open({ width: 1100, height: 900 });
    await P.evaluate(() => { location.hash = '#/extras'; });
    await P.waitForFunction(() => /장소 보기/.test(document.querySelector('#view').textContent), null, { timeout: 8000 }).catch(() => {});
    check('기타 기능에 ‘장소 보기’', /장소 보기/.test(await P.textContent('#view')) && /타래와 연표의 장소를 지도에/.test(await P.textContent('#view')));
    await P.evaluate(() => { location.hash = '#/x/places/map'; });
    await P.waitForSelector('.pm-pin');
    await P.waitForTimeout(500);
    check('지도에 핀 하나(명동, 타래 2개)', (await P.$$('.pm-pin')).length === 1 && (await P.getAttribute('.pm-pin', 'aria-label')) === '서울 명동: 타래 2개');
    await P.waitForSelector('.pm-map.has-geo', { timeout: 10000 });
    await P.waitForTimeout(300);
    check('바깥 지도 그림(타일)을 받지 않음', tiles.length === 0, tiles.slice(0, 2));
    check('지도: 땅·국경을 그림(서버에서 한 번 받음)', (await P.$eval('#pm-geo-1-hi .pm-land', e => e.getAttribute('d').length)) > 100000 && !!(await P.$('#pm-geo-1-hi .pm-border')) && geoCalls.length === 1, geoCalls.length);
    const labels = await P.$$eval('.pm-labels > span:not([hidden])', es => es.map(e => e.textContent));
    check('나라·도시 이름(한국어, 겹치지 않는 것만)', labels.length >= 4 && labels.some(t => /^(대한민국|인천|대전|평양|부산|수원)$/.test(t)) && !labels.some(t => /특별시|광역시/.test(t)), labels);
    const overlap = await P.$$eval('.pm-labels > span:not([hidden])', es => { const r = es.map(e => e.getBoundingClientRect()); for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) { const a = r[i], b = r[j]; if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) return [es[i].textContent, es[j].textContent]; } return null; });
    check('이름끼리 겹치지 않음', !overlap, overlap);
    const look = await P.evaluate(() => { const cs = getComputedStyle(document.documentElement), land = document.querySelector('#pm-geo-1-hi .pm-land'); return { surface: cs.getPropertyValue('--surface').trim(), land: getComputedStyle(land).fill, sea: getComputedStyle(document.querySelector('.pm-map')).backgroundColor }; });
    const hex = h => { const m = h.replace('#', '').match(/../g).map(x => parseInt(x, 16)); return `rgb(${m[0]}, ${m[1]}, ${m[2]})`; };
    check('색은 사이트 꾸미기를 따름(땅 = 바탕 카드 색, 바다는 다른 색)', look.land === hex(look.surface) && look.sea !== look.land, look);
    check('지도 자료 출처: Natural Earth', /Natural Earth/.test(await P.textContent('.pm-attr')) && (await P.getAttribute('.pm-attr a', 'href')) === 'https://www.naturalearthdata.com');
    check('지도 자료를 이 기기에 저장', await P.evaluate(() => { try { const g = JSON.parse(localStorage.getItem('rp.pl.places.geo')); return g && g.v === 1 && !!g.hi; } catch (e) { return false; } }));
    await P.reload();
    await P.waitForSelector('.pm-map.has-geo', { timeout: 10000 });
    check('다시 열면 저장해 둔 지도 자료를 씀(서버에 다시 묻지 않음)', geoCalls.length === 1, geoCalls.length);
    const side = await P.textContent('.pm-side');
    check('목록: 지도에 아직 없는 장소(Paris)·있는 장소(명동)·실제 장소 아님(접힘)', /지도에 아직 없는 장소\s*1/.test(side) && /Paris/.test(side) && /지도에 있는 장소\s*1/.test(side) && /실제 장소가 아닌 것\s*1/.test(side), side.replace(/\s+/g, ' ').slice(0, 300));
    check('요약', /지도에 1곳 · 장소가 있는 타래 4개/.test(await P.textContent('.pm-sum')));
    // 핀 → 타래 목록 → 타래
    await P.click('.pm-pin');
    await P.waitForSelector('.pm-card');
    const card = await P.textContent('.pm-card');
    check('핀을 누르면 그 장소의 타래(최근 것부터, 연도·구분)', /서울 명동/.test(card) && /두 번째 만남/.test(card) && /2024년 5월/.test(card) && /명동 거리에서 만났다/.test(card) && (await P.$$('.pm-card .pm-thread')).length === 2, card.replace(/\s+/g, ' '));
    await P.screenshot({ path: SHOTS + '/places-1-card.png' });
    await P.click(`.pm-thread[data-open="${p1.id}"]`);
    await P.waitForSelector(`#thread-list .post[data-id="${p1.id}"]`);
    check('타래를 누르면 그 타래로', true);
    await P.goBack();
    await P.waitForSelector('.pm-pin');
    // 지도에서 찍기(Paris)
    await P.click('.pm-row [data-pick]');
    await P.waitForSelector('.pm-pickbar:not([hidden])');
    check('찍기: 안내 띠와 십자 표시', /‘Paris’의 위치를 지도에서 누르세요/.test(await P.textContent('.pm-pickbar')) && await P.$eval('.pm-map', e => e.classList.contains('is-picking')));
    const box = await (await P.$('.pm-map')).boundingBox();
    await P.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.4);
    await P.waitForFunction(() => document.querySelectorAll('.pm-pin').length === 2, null, { timeout: 8000 }).catch(() => {});
    L = await pcall(tB, 'list', 'all');
    const paris = L.spots[L.threads.find(t => t.postId === p4.id).key];
    check('지도를 누른 곳에 핀(상대에게도)', (await P.$$('.pm-pin')).length === 2 && paris && Number.isFinite(paris.lat) && !(await P.$eval('.pm-map', e => e.classList.contains('is-picking'))), paris);
    // 끌기·확대
    const before = await P.$eval('.pm-pin.is-sel', e => e.style.transform).catch(() => '');
    await P.mouse.move(box.x + 200, box.y + 200); await P.mouse.down(); await P.mouse.move(box.x + 260, box.y + 240, { steps: 5 }); await P.mouse.up();
    const after = await P.$eval('.pm-pin.is-sel', e => e.style.transform).catch(() => '');
    check('끌어서 옮기면 핀도 함께', before && after && before !== after, [before, after]);
    const scale = () => P.$eval('.pm-world', g => Number((g.getAttribute('transform') || '').match(/scale\(([\d.e-]+)\)/)[1]));
    const s0 = await scale();
    await P.click('.pm-zoom [data-z="1"]');
    await P.waitForTimeout(450);
    const s1 = await scale();
    check('확대 단추(부드럽게 두 배)', s1 / s0 > 1.6 && s1 / s0 < 2.6, [s0, s1]);
    await P.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await P.mouse.wheel(0, 240);
    await P.waitForTimeout(250);
    check('휠로 축소', (await scale()) < s1 * 0.75, [s1, await scale()]);
    await P.click('.pm-zoom [data-z="fit"]');
    // 지도에서 빼기·되돌리기
    await P.click('.pm-pin.is-sel');
    await P.click('.pm-go[data-go]');
    await P.waitForSelector('.pm-card [data-unpin]');
    await P.click('.pm-card [data-unpin]');
    await P.waitForSelector('.confirm');
    await P.click('.confirm [data-c="1"]');
    await P.waitForFunction(() => document.querySelectorAll('.pm-pin').length === 1, null, { timeout: 8000 }).catch(() => {});
    check('지도에서 빼면 다시 ‘아직 없는 장소’로', (await P.$$('.pm-pin')).length === 1 && /지도에 아직 없는 장소\s*1/.test(await P.textContent('.pm-side')));
    await P.click('.pm-none summary');
    await P.click('.pm-none [data-unpin]');
    await P.waitForFunction(() => /지도에 아직 없는 장소\s*2/.test(document.querySelector('.pm-side').textContent), null, { timeout: 8000 }).catch(() => {});
    check('실제 장소 아님 → 되돌리기', /지도에 아직 없는 장소\s*2/.test(await P.textContent('.pm-side')) && !(await P.$('.pm-none')));
    // 찾기 창(바깥 접속이 막혀 안내)
    await P.click('.pm-row [data-find]');
    await P.waitForSelector('.pm-find .form-err, .pm-find .pm-cand', { timeout: 15000 });
    check('찾기 창: 장소 글자로 바로 찾고, 실패하면 안내와 직접 찍기', (await P.inputValue('.pm-find [name=q]')).length > 0 && /연결하지 못했습니다/.test(await P.textContent('.pm-find')) && !!(await P.$('.pm-find [data-x="pick"]')) && /찾을 말만 보냅니다/.test(await P.textContent('.pm-find')));
    await P.click('.pm-find [data-x="none"]');
    await P.waitForFunction(() => /실제 장소가 아닌 것\s*1/.test(document.querySelector('.pm-side').textContent), null, { timeout: 8000 }).catch(() => {});
    check('찾기 창에서 ‘실제 장소 아님’', /실제 장소가 아닌 것\s*1/.test(await P.textContent('.pm-side')));
    // 구분 고르기
    await P.selectOption('.pm-au select', String(AU));
    await P.waitForFunction(() => /장소가 있는 타래 1개/.test((document.querySelector('.pm-sum') || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
    check('구분을 고르면 그 구분의 장소만', /Paris/.test(await P.textContent('.pm-side')) && !/명동/.test(await P.textContent('.pm-side')));
    await P.selectOption('.pm-au select', 'all');
    await P.waitForFunction(() => /장소가 있는 타래 4개/.test((document.querySelector('.pm-sum') || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
    check('모든 구분으로 되돌리기', /장소가 있는 타래 4개/.test(await P.textContent('.pm-sum')));
    // ── 3) 연표의 사건 장소 ──
    const tcall = (tok, fn, ...args) => api('apiPluginCall', tok, 'timeline', fn, args);
    const reply = await api('apiCreatePost', tB, '파리의 답글', p4.id, 0, '');
    const own = await tcall(tA, 'save', 0, { title: '명동의 약속', year: 2023, place: ' 서울 명동 ' });
    check('연표: 사건에 장소를 저장', own.place === '서울 명동', own);
    const linked = await tcall(tA, 'save', AU, { title: '파리 도착', year: 1889, postId: reply.id });
    check('연표: 관련 글(답글이어도)이 있는 타래의 장소를 씀', !linked.place && linked.postPlace === 'Paris', linked);
    const typed = await tcall(tA, 'save', AU, { title: '런던 출발', year: 1888, postId: p4.id, place: 'London' });
    check('연표: 직접 적은 장소가 먼저', typed.place === 'London' && !typed.postPlace, typed);
    await tcall(tA, 'save', AU, { title: '장소 없는 사건', year: 1890 });
    const placed = await tcall(tB, 'placed', 'all');
    check('지도에 줄 사건: 장소가 있는 것만, 모든 구분', placed.map(e => e.title).sort().join() === ['런던 출발', '명동의 약속', '파리 도착'].sort().join(), placed);
    check('지도에 줄 사건: 구분을 고르면 그 구분만', (await tcall(tB, 'placed', 0)).map(e => e.title).join() === '명동의 약속');
    await api('apiSetPostEvent', tA, p4.id, { place: 'Lyon' });
    check('타래의 장소를 바꾸면 사건의 장소도 바뀜', (await tcall(tB, 'list', AU)).entries.find(e => e.id === linked.id).postPlace === 'Lyon');
    await api('apiSetPostEvent', tA, p4.id, { place: 'Paris' });
    await tcall(tA, 'touched'); // 연표 화면이 타래의 장소를 바꾼 뒤 부르는 것
    await P.waitForFunction(() => /타래 1개 · 사건 1개/.test((document.querySelector('.pm-pin') || document.body).getAttribute('aria-label') || ''), null, { timeout: 15000 }).catch(() => {});
    check('보고 있던 지도에 사건이 더해짐', /지도에 1곳 · 장소가 있는 타래 4개 · 사건 3개/.test(await P.textContent('.pm-sum')), await P.textContent('.pm-sum'));
    check('같은 장소의 타래와 사건은 한 핀에', (await P.getAttribute('.pm-pin', 'aria-label')) === 'Paris: 타래 1개 · 사건 1개', await P.getAttribute('.pm-pin', 'aria-label'));
    check('사건에만 있는 장소도 지도에 올릴 목록에', /London\s*사건 1개/.test(await P.textContent('.pm-side')), await P.textContent('.pm-side'));
    await P.evaluate(() => { const c = document.querySelector('.pm-card'); if (!c) document.querySelector('.pm-pin').click(); });
    await P.waitForSelector('.pm-card [data-event]');
    await P.screenshot({ path: SHOTS + '/places-3-events.png' });
    await P.click('.pm-card [data-event]');
    await P.waitForSelector(`.tl-ev.is-focus[data-ev="${linked.id}"]`, { timeout: 8000 }).catch(() => {});
    check('사건을 누르면 연표의 그 사건으로', !!(await P.$(`.tl-ev.is-focus[data-ev="${linked.id}"]`)));
    // 연표 화면에서 장소 넣기
    await P.evaluate(au => { location.hash = '#/x/timeline/list/' + au; }, AU);
    await P.waitForSelector(`.tl-ev[data-ev="${linked.id}"]`);
    check('연표에 타래의 장소가 보임', /Paris/.test(await P.textContent(`.tl-ev[data-ev="${linked.id}"] .tl-place`)));
    await P.click(`[data-edit="${linked.id}"]`);
    await P.waitForSelector('.tl-form [name=place]');
    check('수정 창: 장소 칸이 비어 있고 타래의 장소를 흐리게 보여 줌', (await P.inputValue('.tl-form [name=place]')) === '' && (await P.getAttribute('.tl-form [name=place]', 'placeholder')) === 'Paris');
    await P.screenshot({ path: SHOTS + '/places-4-edit.png' });
    await P.fill('.tl-form [name=place]', '서울 명동');
    await P.click('.tl-form [type=submit]');
    await P.waitForFunction(id => /서울 명동/.test((document.querySelector(`.tl-ev[data-ev="${id}"] .tl-place`) || {}).textContent || ''), linked.id, { timeout: 8000 }).catch(() => {});
    check('화면에서 장소를 저장', (await tcall(tB, 'list', AU)).entries.find(e => e.id === linked.id).place === '서울 명동');
    // 휴대폰
    const M = await open({ width: 390, height: 844 }, true);
    await M.evaluate(() => { location.hash = '#/x/places/map'; });
    await M.waitForSelector('.pm-pin');
    await M.waitForTimeout(400);
    const over = await M.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    check('휴대폰: 가로로 넘치지 않음', !over);
    await M.screenshot({ path: SHOTS + '/places-2-mobile.png', fullPage: true });
    // 질의 하나의 값 수 한도(100개)를 넘어도
    for (let i = 0; i < 110; i++) await tcall(i % 2 ? tA : tB, 'save', AU, { title: '사건 ' + i, year: 2000 + i, place: '장소 ' + i });
    check('사건이 100개를 넘어도 연표와 지도 목록이 열림', (await tcall(tA, 'list', AU)).entries.length === 113 && (await pcall(tA, 'list', 'all', (await tcall(tA, 'placed', 'all')).map(e => e.place))).extraKeys.length === 113);
    check('스크립트 오류 없음', errors.length === 0, errors);
    await b.close();
    code = results.every(Boolean) ? 0 : 1;
  } catch (e) {
    console.error(e);
  } finally {
    cleanPlugins();
    spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER });
  }
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(code);
})();
