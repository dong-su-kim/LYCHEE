// 공개 링크 미리보기(리치): 서버의 /p/ 주소·플러그인 공개 파일·sharePreview, 예제 플러그인 og-preview(이미지형·발췌형)와 공유 창
// og-preview를 plugins/에 넣어 묶고 빈 DB로 띄운 뒤 돌리고, 끝나면 다시 비웁니다: node ui-share-preview.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execSync, spawnSync } = require('child_process');
const BASE = 'http://127.0.0.1:8787/';
const WORKER = '/home/claude/rp-cf/worker';
const PDIR = path.join(WORKER, 'plugins');
const SHOTS = __dirname + '/shots';
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const fails = async (fn, ...args) => { try { await api(fn, ...args); return ''; } catch (e) { return e.message; } };
const pcall = (tok, fn, ...args) => api('apiPluginCall', tok, 'og-preview', fn, args);
const pfail = (tok, fn, ...args) => fails('apiPluginCall', tok, 'og-preview', fn, args);
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };
const DRIVE = 'https://lh3.googleusercontent.com/d/photo-of-snow-0001';
// 1×1 PNG
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const getPage = async ref => {
  const r = await fetch(BASE + 'p/' + ref, { redirect: 'manual' });
  const html = await r.text();
  const meta = {};
  html.replace(/<meta (?:property|name)="([^"]+)" content="([^"]*)">/g, (_, k, v) => { meta[k] = v.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'); });
  return { status: r.status, html, meta, csp: r.headers.get('content-security-policy') || '', type: r.headers.get('content-type') || '' };
};

(async () => {
  cleanPlugins();
  fs.cpSync('/home/claude/lychee-plugins/plugins/og-preview', path.join(PDIR, 'og-preview'), { recursive: true });
  const bld = spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  if (bld.status !== 0) { console.log(bld.stderr); process.exit(1); }
  execSync('bash ' + __dirname + '/reset.sh', { stdio: 'ignore' });

  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' });
  const LONG = '눈이 그친 뒤의 성벽은 이상하리만치 조용했다. 로타르는 장갑을 벗고 손끝으로 돌 틈에 낀 얼음을 긁어냈다. '.repeat(4);
  const p1 = await api('apiCreatePost', tA, '**' + LONG.trim() + '**', 0, 0, '');
  const p2 = await api('apiCreatePost', tA, '첫눈 온 날의 정원', 0, 0, '', [{ u: DRIVE, w: 640, h: 480, a: '눈 덮인 정원' }]);
  const p3 = await api('apiCreatePost', tA, '피가 나오는 장면', 0, 0, '부상 묘사', [{ u: DRIVE.replace('0001', '0002'), w: 640, h: 480 }]);
  const ref = async p => { const v = await api('apiSetPublic', tA, p.id, true); return v.id + '-' + v.pubKey; };
  const r1 = await ref(p1), r2 = await ref(p2), r3 = await ref(p3);

  // ── 1. 서버: /p/ 주소 ──
  let g = await getPage(r1);
  check('/p/ 주소는 HTML로 답함', g.status === 200 && /text\/html/.test(g.type), g.status);
  check('사람은 사이트의 #/p/ 화면으로 넘어감', g.meta['lychee-go'] === BASE + '#/p/' + r1 && /<script>location\.replace/.test(g.html), g.meta['lychee-go']);
  const script = g.html.match(/<script>([^<]*)<\/script>/)[1];
  const sha = nodeCrypto.createHash('sha256').update(script).digest('base64');
  check('넘기는 코드만 CSP 해시로 허용', g.csp.includes(`'sha256-${sha}'`) && /default-src 'none'/.test(g.csp), g.csp);
  check('제목은 「이름 님의 글」', g.meta['og:title'] === '로타르 님의 글' && g.meta['twitter:title'] === '로타르 님의 글', g.meta['og:title']);
  check('설명은 본문 앞부분(굵게 기호 없이, 140자)', g.meta['og:description'].startsWith('눈이 그친 뒤의 성벽은') && !g.meta['og:description'].includes('**') && g.meta['og:description'].length === 140 && g.meta['og:description'].endsWith('…'), g.meta['og:description']);
  check('카드가 아직 없으면 작은 미리보기(프로필 사진이 없으니 사이트 아이콘)', g.meta['twitter:card'] === 'summary' && /icons\/icon-512\.png$/.test(g.meta['og:image']), g.meta);
  check('og:url은 /p/ 주소', g.meta['og:url'] === BASE + 'p/' + r1 && g.meta['og:site_name'] === '리치');

  g = await getPage(r2);
  check('이미지형: 글의 첫 사진', g.meta['og:image'] === DRIVE && g.meta['og:image:width'] === '640' && g.meta['og:image:alt'] === '눈 덮인 정원' && g.meta['twitter:card'] === 'summary_large_image', g.meta);
  g = await getPage(r3);
  check('열람 주의 글: 설명은 경고 문구만, 사진은 쓰지 않음', g.meta['og:description'] === '열람 주의: 부상 묘사' && !String(g.meta['og:image']).includes('0002'), g.meta);

  // ── 2. 서버: 카드 올리기·권한·검사 ──
  check('남의 글에는 카드를 못 올림', /글쓴이만/.test(await pfail(tB, 'saveCard', p1.id, PNG)));
  check('이미지가 아니면 거절', /카드 이미지|이미지만/.test(await pfail(tA, 'saveCard', p1.id, 'data:image/png;base64,' + Buffer.from('<svg onload=alert(1)>').toString('base64'))));
  check('512KB 넘으면 거절', /512KB/.test(await pfail(tA, 'saveCard', p1.id, 'data:image/png;base64,' + Buffer.concat([Buffer.from(PNG.split(',')[1], 'base64'), Buffer.alloc(530 * 1024)]).toString('base64'))));
  const st1 = await pcall(tA, 'saveCard', p1.id, PNG);
  check('카드 저장: 주소와 최신 표시', /\/x\/og-preview\/f\/c\d+-[a-z0-9]+\.png$/.test(st1.card) && st1.fresh === true && st1.cfg.mode === 'image', st1);
  const f1 = await fetch(st1.card);
  const fb = Buffer.from(await f1.arrayBuffer());
  check('카드 파일은 로그인 없이 열림(이미지로만)', f1.status === 200 && f1.headers.get('content-type') === 'image/png' && fb.equals(Buffer.from(PNG.split(',')[1], 'base64')) && /default-src 'none'/.test(f1.headers.get('content-security-policy')) && f1.headers.get('x-content-type-options') === 'nosniff');
  g = await getPage(r1);
  check('사진 없는 글: 이미지형이어도 카드(큰 미리보기)', g.meta['og:image'] === st1.card && g.meta['og:image:width'] === '1200' && g.meta['og:image:height'] === '630' && g.meta['twitter:card'] === 'summary_large_image', g.meta);
  check('링크마다 방식: 글쓴이만', /글쓴이만/.test(await pfail(tB, 'setMode', p2.id, 'excerpt')));
  const st2 = await pcall(tA, 'setMode', p2.id, 'excerpt');
  check('발췌형으로 바꿈', st2.mode === 'excerpt' && st2.card === '', st2);
  g = await getPage(r2);
  check('발췌형인데 카드가 없으면 사진 대신 작은 미리보기', g.meta['og:image'] !== DRIVE && g.meta['twitter:card'] === 'summary', g.meta);
  const st2b = await pcall(tA, 'saveCard', p2.id, PNG);
  g = await getPage(r2);
  check('발췌형: 카드', g.meta['og:image'] === st2b.card && g.meta['twitter:card'] === 'summary_large_image');
  check('이상한 방식은 기본값으로', (await pcall(tA, 'setMode', p2.id, 'video')).mode === '' && (await getPage(r2)).meta['og:image'] === DRIVE);
  await pcall(tA, 'setMode', p2.id, 'excerpt');

  await api('apiEditPost', tA, p1.id, '고친 글입니다. ' + LONG, '', []);
  g = await getPage(r1);
  check('글을 고치면 예전 카드는 쓰지 않음', g.meta['og:image'] !== st1.card && g.meta['og:description'].startsWith('고친 글입니다.') && (await pcall(tA, 'get', p1.id)).fresh === false, g.meta);

  check('기본값: 틀린 값은 기본으로', JSON.stringify(await pcall(tB, 'saveCfg', { mode: 'x', bg: 'red', ink: '#ABCDEF' })) === JSON.stringify({ mode: 'image', bg: '#f7f1f0', ink: '#abcdef' }));
  await pcall(tB, 'saveCfg', { mode: 'excerpt', bg: '#f7f1f0', ink: '#2f2523' });
  check('기본값 발췌형이면 카드 없는 사진 글은 작은 미리보기', (await getPage(r3)).meta['twitter:card'] === 'summary' && (await pcall(tA, 'getCfg')).mode === 'excerpt');
  await pcall(tB, 'saveCfg', { mode: 'image', bg: '#f7f1f0', ink: '#2f2523' });

  // 끄기·플러그인 끄기
  const head = await fetch(BASE + 'p/' + r2, { method: 'HEAD' });
  check('HEAD에도 답함', head.status === 200 && (await head.text()) === '');
  await api('apiSetPublic', tA, p2.id, false);
  g = await getPage(r2);
  check('공개를 끈 링크: 404와 안내, 내용 없음', g.status === 404 && /존재하지 않는 글/.test(g.meta['og:description']) && !g.html.includes('정원') && g.meta['lychee-go'] === BASE + '#/p/' + r2, g);
  check('공개를 끄면 카드 지우기(글쓴이만)', /글쓴이만/.test(await pfail(tB, 'dropCard', p2.id)) && (await pcall(tA, 'dropCard', p2.id)).card === '' && (await fetch(st2b.card)).status === 404);
  check('형식이 틀린 /p/ 주소는 없는 주소', (await fetch(BASE + 'p/abc')).status === 404 && (await fetch(BASE + 'x/og-preview/f/../../meta')).status === 404);
  const st1b = await pcall(tA, 'saveCard', p1.id, PNG);
  await api('apiPluginSet', tA, 'og-preview', false);
  g = await getPage(r1);
  check('플러그인을 끄면 기본 미리보기(사이트 이름), 카드 파일도 닫힘', g.meta['og:title'] === '리치 공개 글' && g.meta['twitter:card'] === 'summary' && (await fetch(st1b.card)).status === 404, g.meta);
  await api('apiPluginSet', tA, 'og-preview', true);
  check('다시 켜면 카드가 다시 열림', (await fetch(st1b.card)).status === 200 && (await getPage(r1)).meta['og:image'] === st1b.card);
  // 하루 한 번 정리: 지운 글·공개를 끈 글의 카드는 바깥에 남지 않음(화면이 지우지 못했을 때)
  const p5 = await api('apiCreatePost', tA, '곧 지울 글', 0, 0, '');
  await ref(p5);
  const st5 = await pcall(tA, 'saveCard', p5.id, PNG);
  const p6 = await api('apiCreatePost', tA, '공개를 끌 글', 0, 0, '');
  await ref(p6);
  const st6 = await pcall(tA, 'saveCard', p6.id, PNG);
  await api('apiDeletePost', tA, p5.id);
  await api('apiSetPublic', tA, p6.id, false);
  check('정리 전: 카드 파일이 아직 열림', (await fetch(st5.card)).status === 200 && (await fetch(st6.card)).status === 200);
  await fetch(BASE + '__scheduled?cron=23+18+*+*+*');
  await new Promise(r => setTimeout(r, 1500));
  check('하루 한 번 정리: 지운 글·공개를 끈 글의 카드 삭제, 공개 중인 글의 카드는 그대로', (await fetch(st5.card)).status === 404 && (await fetch(st6.card)).status === 404 && (await fetch(st1b.card)).status === 200 && (await pcall(tA, 'get', p6.id)).card === '');
  const files = execSync(`npx wrangler d1 execute DB --local --json --command "SELECT k FROM meta WHERE k LIKE 'pf:%'"`, { cwd: WORKER, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  check('예전 카드 파일은 남지 않음', (files.match(/pf:og-preview:/g) || []).length === 1, files);

  // ── 3. 화면 ──
  // 한글 파일 이름을 그대로 받으려면 UTF-8 로캘(테스트 기기의 POSIX 로캘에서는 'download'로 바뀜)
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], env: Object.assign({}, process.env, { LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' }) });
  const errors = [];
  const mk = async (tok, vp) => {
    const c = await b.newContext({ viewport: vp });
    if (tok) await c.addInitScript(t => localStorage.setItem('rp.token', t), tok);
    const p = await c.newPage();
    p.on('pageerror', e => errors.push(String(e)));
    p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    return p;
  };
  const A = await mk(tA, { width: 1200, height: 900 });
  const B = await mk(tB, { width: 400, height: 860 });
  const p4 = await api('apiCreatePost', tA, '“겨울이 오면 북쪽 성문은 닫힌다.” 로타르는 그렇게 말하고 엘레나의 망토 끝을 여며 주었다. 바람이 거셌다.', 0, 0, '');
  await A.goto(BASE + '#/post/' + p4.id); await A.waitForSelector(`[data-act="share"][data-id="${p4.id}"]`);
  await A.click(`[data-act="share"][data-id="${p4.id}"]`);
  await A.waitForSelector('#pub-toggle');
  check('공개 링크를 켜기 전에는 미리보기 칸 없음', (await A.$$('.ogp')).length === 0);
  await A.click('#pub-toggle');
  await A.waitForFunction(() => /\/p\/\d+-/.test(document.querySelector('#share-pub').value));
  const link = await A.$eval('#share-pub', e => e.value);
  check('공개 링크는 /p/ 주소', link.startsWith(BASE + 'p/' + p4.id + '-'), link);
  await A.waitForSelector('.ogp img.ogp-thumb[src*="/x/og-preview/f/"]', { timeout: 20000 });
  const hint = await A.$eval('[data-ogp-hint]', e => e.textContent);
  check('사진 없는 글: 카드를 만들어 보여 줌', /사진이 없는 글이라 본문 앞부분과 글쓴이/.test(hint), hint);
  const ref4 = link.split('/p/')[1];
  g = await getPage(ref4);
  check('브라우저가 만든 카드가 미리보기에 쓰임', /\/x\/og-preview\/f\/c\d+-/.test(g.meta['og:image']) && g.meta['twitter:card'] === 'summary_large_image', g.meta);
  const card = Buffer.from(await (await fetch(g.meta['og:image'])).arrayBuffer());
  fs.writeFileSync(SHOTS + '/share-card.png', card);
  check('카드는 1200×630 PNG', card.readUInt32BE(16) === 1200 && card.readUInt32BE(20) === 630, [card.readUInt32BE(16), card.readUInt32BE(20)]);
  await A.screenshot({ path: SHOTS + '/share-dialog.png' });
  await A.selectOption('[data-ogp-mode]', 'excerpt');
  await A.waitForFunction(() => /^본문 앞부분과 글쓴이/.test((document.querySelector('[data-ogp-hint]') || {}).textContent || ''));
  check('방식 바꾸기(발췌형)', (await pcall(tA, 'get', p4.id)).mode === 'excerpt');

  // 받은 사람: /p/ 주소 → 사이트의 공개 글 화면
  const V = await mk(null, { width: 420, height: 800 });
  await V.goto(link);
  await V.waitForSelector('#public:not([hidden]) .public-post');
  check('/p/ 링크를 열면 공개 글 화면', V.url() === BASE + '#/p/' + ref4 && /북쪽 성문/.test(await V.textContent('.public-post')), V.url());
  await V.goto(BASE + '#/p/' + r1); await V.reload();
  await V.waitForSelector('#public:not([hidden]) .public-post');
  check('예전 #/p/ 링크도 그대로 열림', /고친 글입니다/.test(await V.textContent('.public-post')));

  // 상대: 방식만 보임
  await B.goto(BASE + '#/post/' + p4.id); await B.waitForSelector(`[data-act="share"][data-id="${p4.id}"]`);
  await B.click(`[data-act="share"][data-id="${p4.id}"]`);
  await B.waitForSelector('.ogp');
  check('글쓴이가 아니면 방식만 보임', (await B.$$('[data-ogp-mode] option')).length === 0 && /방식: 발췌형/.test(await B.textContent('.ogp')));
  await B.screenshot({ path: SHOTS + '/share-dialog-mobile.png' });

  // 끄기: 카드 지움
  const cardUrl = (await pcall(tA, 'get', p4.id)).card;
  await A.click('#pub-toggle');
  await A.waitForFunction(() => !document.querySelector('#share-pub').value);
  await A.waitForTimeout(800);
  check('공개 링크를 끄면 카드 파일도 지움', (await fetch(cardUrl)).status === 404 && (await A.$$('.ogp')).length === 0);
  await A.keyboard.press('Escape');

  // 설정 → 플러그인: 기본값
  await A.goto(BASE + '#/plugins'); await A.reload();
  await A.waitForSelector('[data-plugin-settings="og-preview"] form');
  await A.check('[data-plugin-settings="og-preview"] input[name=mode][value=excerpt]');
  await A.click('[data-plugin-settings="og-preview"] [type=submit]');
  await A.waitForSelector('.toast');
  check('설정에서 기본 방식 저장', (await pcall(tB, 'getCfg')).mode === 'excerpt');

  // ── 4. 발췌 공유(이미지로 공유) ──
  // 서버: 꾸민 모양 저장
  const p7 = await api('apiCreatePost', tA, '북쪽 성문은 겨울마다 닫혔다. 로타르는 그 문 앞에서 열 번째 겨울을 맞았다.\n엘레나가 등불을 들고 왔다. “오늘은 바람이 덜 부네요.” 그녀가 말했다. 로타르는 대답하지 않았다.\n눈이 다시 내리기 시작했다.', 0, 0, '');
  const r7 = await ref(p7);
  const bad = { quote: 'x'.repeat(900), bg: { kind: 'svg', color: 'red', i: 99 }, font: 'comic', size: 42, align: 'justify', show: { au: false } };
  const sd = await pcall(tA, 'saveCard', p7.id, PNG, bad);
  check('꾸민 모양 저장: 발췌형으로 바뀌고 틀린 값은 기본값으로', sd.mode === 'excerpt' && sd.design && sd.design.quote.length === 600 && sd.design.bg.kind === 'char' && sd.design.bg.color === '#f7f1f0' && sd.design.bg.i === 3 && sd.design.font === 'body' && sd.design.size === 5 && sd.design.align === 'left' && sd.design.show.au === false && sd.design.show.site === true && sd.design.show.name === true && sd.design.show.avatar === true, sd.design);
  check('모양 없이 다시 올리면 모양은 그대로', !!(await pcall(tA, 'saveCard', p7.id, PNG, null)).design);
  check('기본 카드로(reset)', (await pcall(tA, 'saveCard', p7.id, PNG, 'reset')).design === null && (await pcall(tA, 'get', p7.id)).design === null);
  check('남의 글에는 꾸민 모양도 못 올림', /글쓴이만/.test(await pfail(tB, 'saveCard', p7.id, PNG, { quote: 'a' })));

  // 화면: 상대(휴대폰) — 공개 링크와 상관없이 누구나
  await B.goto(BASE + '#/post/' + p7.id); await B.reload(); await B.waitForSelector(`[data-act="share"][data-id="${p7.id}"]`);
  await B.click(`[data-act="share"][data-id="${p7.id}"]`);
  await B.waitForSelector('[data-plugin-share-sec="og-preview"] [data-ogp-xs]');
  const secTitle = await B.textContent('[data-plugin-share-sec="og-preview"] h4');
  check('공유 창에 「이미지로 공유」 칸(공개 링크 아래)', /^이미지로 공유/.test(secTitle) && await B.$eval('[data-plugin-share-sec]', e => !!e.previousElementSibling === false && e.parentElement.id === 'share-sections'), secTitle);
  await B.click('[data-ogp-xs]');
  await B.waitForSelector('.oxs-stage canvas');
  const lineTexts = await B.$$eval('.oxs-line', els => els.map(e => e.textContent));
  check('문장으로 나눔(문단·따옴표 포함)', lineTexts.length === 7 && lineTexts[3] === '“오늘은 바람이 덜 부네요.”' && lineTexts[6] === '눈이 다시 내리기 시작했다.', lineTexts);
  const pressed = () => B.$$eval('.oxs-line[aria-pressed="true"]', els => els.map(e => Number(e.dataset.i)));
  const init = await pressed();
  check('처음에는 앞 문장들(120자 안쪽)이 골라져 있음', init.length >= 1 && init.every((v, i) => v === i), init);
  const pickOnly = async (P, want) => {
    for (const i of await P.$$eval('.oxs-line', els => els.map(e => Number(e.dataset.i)))) {
      const on = await P.$eval(`.oxs-line[data-i="${i}"]`, e => e.getAttribute('aria-pressed') === 'true');
      if (want.includes(i) && !on) await P.click(`.oxs-line[data-i="${i}"]`);
    }
    for (const i of await P.$$eval('.oxs-line[aria-pressed="true"]', els => els.map(e => Number(e.dataset.i)))) if (!want.includes(i)) await P.click(`.oxs-line[data-i="${i}"]`);
  };
  check('상대에게는 [SNS 미리보기로]가 없음', (await B.$$('[data-x="sns"]')).length === 0 && (await B.$$('[data-x="save"]')).length === 1);
  const cvSig = () => B.$eval('.oxs-stage canvas', c => c.width + 'x' + c.height + ':' + c.toDataURL().length);
  const sig0 = await cvSig();
  check('미리 보기는 정사각(1080×1080)', sig0.startsWith('1080x1080'), sig0);
  // 문장 고르기: 건너뛰면 (…)
  await pickOnly(B, [0, 6]);
  await B.waitForFunction(() => /2문장/.test(document.querySelector('.oxs-meta').textContent));
  check('건너뛴 문장은 (…)로 이어 붙임', /2문장/.test(await B.textContent('.oxs-meta')) && /북쪽 성문은 겨울마다 닫혔다\. \(…\) 눈이 다시/.test(await B.$eval('.oxs-stage canvas', c => c.getAttribute('aria-label'))), await B.$eval('.oxs-stage canvas', c => c.getAttribute('aria-label')));
  await B.click('.oxs-line[data-i="6"]');
  await B.click('.oxs-line[data-i="0"]');
  check('마지막 한 문장은 끌 수 없음', JSON.stringify(await pressed()) === '[0]');
  await B.waitForFunction(s => { const c = document.querySelector('.oxs-stage canvas'); return c && c.width + 'x' + c.height + ':' + c.toDataURL().length !== s; }, sig0);
  // 문장의 일부만
  const label = () => B.$eval('.oxs-stage canvas', c => c.getAttribute('aria-label').replace(/^발췌 이미지 미리 보기: /, ''));
  const labelIs = want => B.waitForFunction(w => (document.querySelector('.oxs-stage canvas').getAttribute('aria-label') || '') === '발췌 이미지 미리 보기: ' + w, want, { timeout: 5000 }).then(() => true).catch(() => false);
  check('고른 문장 옆에만 [일부만]', (await B.$$('.oxs-trim')).length === 1 && !!(await B.$('.oxs-trim[data-trim="0"]')));
  await B.click('.oxs-trim[data-trim="0"]');
  await B.waitForSelector('.oxs-cut .oxs-word');
  check('[일부만]: 문장을 낱말로 펼침', JSON.stringify(await B.$$eval('.oxs-cut .oxs-word', els => els.map(e => e.textContent))) === JSON.stringify(['북쪽', '성문은', '겨울마다', '닫혔다.']) && /처음 낱말/.test(await B.textContent('.oxs-cut-tip')));
  await B.click('.oxs-word[data-w="1"]');
  check('처음 낱말을 누르면 끝 낱말 안내', /끝 낱말/.test(await B.textContent('.oxs-cut-tip')) && await B.$eval('.oxs-word[data-w="1"]', e => e.classList.contains('is-anchor')));
  await B.click('.oxs-word[data-w="2"]');
  check('처음·끝 낱말 사이만 발췌', await labelIs('성문은 겨울마다'), await label());
  check('문장 줄에는 넣은 부분만 형광펜(잘라 낸 곳은 흐리게)', await B.$eval('.oxs-line[data-i="0"]', e => e.classList.contains('is-trim') && e.querySelector('.oxs-in').textContent === '성문은 겨울마다' && e.querySelectorAll('.oxs-out').length === 2 && e.textContent === '북쪽 성문은 겨울마다 닫혔다.'));
  await B.click('.oxs-line[data-i="1"]');
  check('이어진 문장이라도 자른 자리는 (…)', await labelIs('성문은 겨울마다 (…) 로타르는 그 문 앞에서 열 번째 겨울을 맞았다.'), await label());
  await B.click('.oxs-word[data-w="3"]'); await B.click('.oxs-word[data-w="1"]');
  check('끝 낱말을 먼저 눌러도 됨(앞만 자르면 맨 앞이라 표시 없음)', await labelIs('성문은 겨울마다 닫혔다. 로타르는 그 문 앞에서 열 번째 겨울을 맞았다.'), await label());
  await B.click('[data-x="cut-all"]');
  check('[문장 전체]로 되돌림', await labelIs('북쪽 성문은 겨울마다 닫혔다. 로타르는 그 문 앞에서 열 번째 겨울을 맞았다.'), await label());
  await B.click('[data-x="cut-done"]');
  await B.waitForFunction(() => !document.querySelector('.oxs-cut'));
  await B.click('.oxs-line[data-i="1"]');
  check('완료하면 칸이 닫힘', JSON.stringify(await pressed()) === '[0]' && !(await B.$('.oxs-line.is-trim')));
  // 배경
  await B.click('.oxs-tab[data-tab="bg"]');
  check('배경: 글쓴이 캐릭터의 색이 처음 값', await B.$eval('.oxs-dot.is-char', e => e.getAttribute('aria-pressed') === 'true' && e.style.getPropertyValue('--dot') === '#8456c2'));
  await B.click('.oxs-dot[data-color="#1e2b47"]');
  await B.waitForSelector('.oxs-dot[data-color="#1e2b47"][aria-pressed="true"]');
  const px = (x, y) => B.$eval('.oxs-stage canvas', (c, [x, y]) => Array.from(c.getContext('2d').getImageData(x, y, 1, 1).data.slice(0, 3)), [x, y]);
  await B.waitForFunction(() => { const c = document.querySelector('.oxs-stage canvas'); const d = c.getContext('2d').getImageData(5, 5, 1, 1).data; return d[0] === 0x1e && d[1] === 0x2b && d[2] === 0x47; });
  check('색 샘플을 고르면 배경이 그 색', JSON.stringify(await px(5, 5)) === JSON.stringify([0x1e, 0x2b, 0x47]));
  await B.click('.oxs-dot.is-custom');
  await B.waitForSelector('.oxs-picker');
  await B.$eval('.oxs-picker [data-hsl="h"]', e => { e.value = 120; e.dispatchEvent(new Event('input', { bubbles: true })); });
  await B.$eval('.oxs-picker [data-hsl="s"]', e => { e.value = 100; e.dispatchEvent(new Event('input', { bubbles: true })); });
  await B.$eval('.oxs-picker [data-hsl="l"]', e => { e.value = 50; e.dispatchEvent(new Event('input', { bubbles: true })); });
  check('직접 고르기: 색상·채도·밝기 막대', (await B.textContent('.oxs-hex')) === '#00ff00');
  await B.waitForFunction(() => { const d = document.querySelector('.oxs-stage canvas').getContext('2d').getImageData(5, 5, 1, 1).data; return d[0] === 0 && d[1] === 255 && d[2] === 0; });
  check('막대로 고른 색이 배경에', JSON.stringify(await px(5, 5)) === '[0,255,0]');
  // 내 사진 올리기(서버에 올리지 않음)
  const upPng = path.join(SHOTS, 'upload-bg.png');
  {
    const c = await b.newContext(); const pg = await c.newPage();
    const buf = await pg.evaluate(() => { const cv = document.createElement('canvas'); cv.width = 64; cv.height = 64; const g = cv.getContext('2d'); g.fillStyle = '#ff0000'; g.fillRect(0, 0, 64, 64); return cv.toDataURL('image/png'); });
    fs.writeFileSync(upPng, Buffer.from(buf.split(',')[1], 'base64')); await c.close();
  }
  let uploads = 0;
  B.on('request', r => { if (r.method() === 'POST' && /\/api$/.test(r.url()) && /saveCard|upload/i.test(r.postData() || '')) uploads++; });
  await B.setInputFiles('[data-x="upload"]', upPng);
  await B.waitForSelector('.oxs-upload.is-on img');
  await B.waitForFunction(() => { const d = document.querySelector('.oxs-stage canvas').getContext('2d').getImageData(5, 5, 1, 1).data; return d[0] > d[1] + 40 && d[0] > d[2] + 40; });
  const up = await px(5, 5);
  check('올린 사진이 배경(어둡게 깔림), 서버로는 보내지 않음', up[0] > 60 && up[0] < 200 && up[1] < 60 && uploads === 0, up);
  // 글자
  await B.click('.oxs-tab[data-tab="type"]');
  await B.click('.oxs-font[data-font="ui"]');
  await B.$eval('[data-x="size"]', e => { e.value = 5; e.dispatchEvent(new Event('input', { bubbles: true })); });
  await B.click('[data-align="center"]');
  check('글자: 글꼴·크기·정렬', await B.$eval('.oxs-font[data-font="ui"]', e => e.getAttribute('aria-pressed') === 'true') && await B.$eval('[data-align="center"]', e => e.getAttribute('aria-pressed') === 'true'));
  // 꾸밈: 비율·넣을 것
  await B.click('.oxs-tab[data-tab="frame"]');
  check('구분이 없는 글은 구분 이름 칸을 끌 수 없음', await B.$eval('[data-show="au"]', e => e.disabled));
  check('아래에 넣을 것: 인장·이름·구분 이름·사이트 이름', JSON.stringify(await B.$$eval('.oxs-checks label', ls => ls.map(l => l.textContent.trim()))) === JSON.stringify(['인장', '이름', '구분 이름', '사이트 이름']));
  const sigSeal = await cvSig();
  await B.uncheck('[data-show="avatar"]'); await B.uncheck('[data-show="name"]');
  await B.waitForFunction(s => { const c = document.querySelector('.oxs-stage canvas'); return c.width + 'x' + c.height + ':' + c.toDataURL().length !== s; }, sigSeal);
  check('글쓴이 인장·이름을 끌 수 있음', await B.$eval('[data-show="avatar"]', e => !e.checked) && await B.$eval('[data-show="name"]', e => !e.checked));
  await B.click('.oxs-ratio[data-ratio="story"]');
  await B.waitForFunction(() => document.querySelector('.oxs-stage canvas').height === 1920);
  check('비율: 스토리(1080×1920)', (await cvSig()).startsWith('1080x1920'));
  await B.screenshot({ path: SHOTS + '/excerpt-editor-mobile.png' });
  const [dl] = await Promise.all([B.waitForEvent('download'), B.click('[data-x="save"]')]);
  const dlPath = path.join(SHOTS, 'excerpt-download.png');
  await dl.saveAs(dlPath);
  const dlb = fs.readFileSync(dlPath);
  check('이미지 저장: 고른 비율의 PNG', dl.suggestedFilename().endsWith('.png') && /발췌/.test(dl.suggestedFilename()) && dlb.readUInt32BE(16) === 1080 && dlb.readUInt32BE(20) === 1920, [dl.suggestedFilename(), dlb.readUInt32BE(16), dlb.readUInt32BE(20)]);
  // 다시 열면 지난 설정(사진 배경은 기억하지 않음)
  await B.keyboard.press('Escape');
  await B.click(`[data-act="share"][data-id="${p7.id}"]`);
  await B.waitForSelector('[data-ogp-xs]'); await B.click('[data-ogp-xs]');
  await B.waitForSelector('.oxs-stage canvas');
  await B.waitForFunction(() => document.querySelector('.oxs-stage canvas').height === 1920);
  await B.click('.oxs-tab[data-tab="bg"]');
  check('다시 열면 지난 비율·글꼴을 씀(올린 사진은 기억하지 않음)', await B.$eval('.oxs-dot.is-char', e => e.getAttribute('aria-pressed') === 'true'));
  await B.click('.oxs-tab[data-tab="frame"]');
  check('인장·이름 끈 것도 기억', await B.$eval('[data-show="avatar"]', e => !e.checked) && await B.$eval('[data-show="name"]', e => !e.checked) && await B.$eval('[data-show="site"]', e => e.checked));
  await B.keyboard.press('Escape');

  // 아주 긴 문장: 고르면 앞부분만 넣고 일부 고르기를 엶 / 첫 문장이 너무 길면 처음부터 앞부분만
  const longS = '바람이 '.repeat(120) + '불었다.';
  const p10 = await api('apiCreatePost', tA, '성벽 위의 밤. ' + longS, 0, 0, '');
  await B.goto(BASE + '#/post/' + p10.id); await B.reload(); await B.waitForSelector(`[data-act="share"][data-id="${p10.id}"]`);
  await B.click(`[data-act="share"][data-id="${p10.id}"]`);
  await B.waitForSelector('[data-ogp-xs]'); await B.click('[data-ogp-xs]');
  await B.waitForSelector('.oxs-stage canvas');
  check('짧은 첫 문장만 골라져 있음', JSON.stringify(await pressed()) === '[0]');
  await B.click('.oxs-line[data-i="1"]');
  await B.waitForSelector('.oxs-cut[aria-label] .oxs-word');
  const toastLong = await B.waitForFunction(() => [...document.querySelectorAll('.toast')].some(e => /앞부분만 넣었습니다/.test(e.textContent)), null, { timeout: 5000 }).then(() => true).catch(() => false);
  const qLong = await label();
  check('400자를 넘는 문장: 앞부분만 넣고 일부 고르기를 엶', toastLong && JSON.stringify(await pressed()) === '[0,1]' && Array.from(qLong).length <= 400 && /^성벽 위의 밤\. 바람이 /.test(qLong) && await B.$eval('.oxs-line[data-i="1"]', e => e.classList.contains('is-trim')), [toastLong, Array.from(qLong).length]);
  await B.click('[data-x="cut-all"]');
  const toastOver = await B.waitForFunction(() => [...document.querySelectorAll('.toast')].some(e => /400자를 넘습니다/.test(e.textContent)), null, { timeout: 5000 }).then(() => true).catch(() => false);
  check('[문장 전체]가 400자를 넘으면 안내하고 그대로', toastOver && (await label()) === qLong);
  await B.keyboard.press('Escape');
  const p11 = await api('apiCreatePost', tA, longS, 0, 0, '');
  await B.goto(BASE + '#/post/' + p11.id); await B.reload(); await B.waitForSelector(`[data-act="share"][data-id="${p11.id}"]`);
  await B.click(`[data-act="share"][data-id="${p11.id}"]`);
  await B.waitForSelector('[data-ogp-xs]'); await B.click('[data-ogp-xs]');
  await B.waitForSelector('.oxs-stage canvas');
  const q11 = await label();
  check('첫 문장이 400자를 넘으면 처음부터 앞부분만', Array.from(q11).length <= 160 && q11.startsWith('바람이 ') && await B.$eval('.oxs-line[data-i="0"]', e => e.classList.contains('is-trim')), Array.from(q11).length);
  await B.keyboard.press('Escape');

  // 열람 주의 글: 문장 칸에 안내 / 사진만 있는 글: 칸 없음
  const p8 = await api('apiCreatePost', tA, '그날 밤 성벽 아래에서 일어난 일.', 0, 0, '부상 묘사');
  const p9 = await api('apiCreatePost', tA, '', 0, 0, '', [{ u: DRIVE.replace('0001', '0009'), w: 640, h: 480 }]);
  await B.goto(BASE + '#/post/' + p8.id); await B.reload(); await B.waitForSelector(`[data-act="share"][data-id="${p8.id}"]`);
  await B.click(`[data-act="share"][data-id="${p8.id}"]`);
  await B.waitForSelector('[data-ogp-xs]'); await B.click('[data-ogp-xs]');
  await B.waitForSelector('.oxs-panel .oxs-warn');
  check('열람 주의 글은 경고가 빠진다는 안내', /열람 주의 글입니다/.test(await B.textContent('.oxs-warn')));
  await B.keyboard.press('Escape');
  await B.goto(BASE + '#/post/' + p9.id); await B.reload(); await B.waitForSelector(`[data-act="share"][data-id="${p9.id}"]`);
  await B.click(`[data-act="share"][data-id="${p9.id}"]`);
  await B.waitForSelector('[data-plugin-share-sec="og-preview"]', { state: 'attached' });
  await B.waitForTimeout(300);
  check('글자가 없는 글은 「이미지로 공유」 칸이 없음', await B.$eval('[data-plugin-share-sec="og-preview"]', e => e.hidden));
  await B.keyboard.press('Escape');

  // 글쓴이(넓은 화면): [SNS 미리보기로] → 공유 창으로 돌아와 꾸민 카드
  await A.goto(BASE + '#/post/' + p7.id); await A.reload(); await A.waitForSelector(`[data-act="share"][data-id="${p7.id}"]`);
  await A.click(`[data-act="share"][data-id="${p7.id}"]`);
  await A.waitForSelector('.ogp [data-ogp-hint]');
  await A.waitForSelector('[data-ogp-xs]'); await A.click('[data-ogp-xs]');
  await A.waitForSelector('.oxs-stage canvas');
  await pickOnly(A, [0, 1, 2, 3, 4, 5]);
  await A.click('.oxs-tab[data-tab="bg"]'); await A.click('.oxs-dot[data-color="#2e4a3b"]');
  await A.click('.oxs-tab[data-tab="type"]'); await A.click('.oxs-font[data-font="display"]');
  await A.waitForTimeout(400);
  await A.screenshot({ path: SHOTS + '/excerpt-editor.png' });
  check('글쓴이·공개 글이면 [SNS 미리보기로]를 누를 수 있음', await A.$eval('[data-x="sns"]', e => !e.disabled));
  await A.click('[data-x="sns"]');
  await A.waitForSelector('#pub-toggle');
  await A.waitForFunction(() => /발췌 공유에서 꾸민 카드/.test((document.querySelector('[data-ogp-hint]') || {}).textContent || ''), null, { timeout: 15000 });
  const sd2 = await pcall(tA, 'get', p7.id);
  check('SNS 미리보기 카드가 꾸민 모양으로(공유 창으로 돌아옴)', sd2.mode === 'excerpt' && sd2.fresh && sd2.design && sd2.design.bg.kind === 'color' && sd2.design.bg.color === '#2e4a3b' && sd2.design.font === 'display' && /성문은 겨울마다 닫혔다\. 로타르는 그 문 앞에서 열 번째 겨울을 맞았다\.\n엘레나가 등불을 들고 왔다\. “오늘은 바람이 덜 부네요\.” 그녀가 말했다\. 로타르는 대답하지 않았다\./.test(sd2.design.quote), sd2.design);
  g = await getPage(r7);
  const card7 = Buffer.from(await (await fetch(g.meta['og:image'])).arrayBuffer());
  fs.writeFileSync(SHOTS + '/excerpt-sns-card.png', card7);
  check('꾸민 카드가 /p/ 미리보기에 쓰임(1200×630)', g.meta['og:image'] === sd2.card && card7.readUInt32BE(16) === 1200 && card7.readUInt32BE(20) === 630);
  // 글을 고쳐도 모양은 그대로, 문장이 사라지면 앞 문장들로
  await api('apiEditPost', tA, p7.id, '북쪽 성문은 겨울마다 닫혔다. 로타르는 그 문 앞에서 열 번째 겨울을 맞았다.\n엘레나는 오지 않았다.', '', []);
  await A.keyboard.press('Escape');
  await A.waitForTimeout(500);
  await A.click(`[data-act="share"][data-id="${p7.id}"]`);
  await A.waitForFunction(id => /발췌 공유에서 꾸민 카드/.test((document.querySelector('[data-ogp-hint]') || {}).textContent || ''), null, { timeout: 15000 });
  const sd3 = await pcall(tA, 'get', p7.id);
  check('글을 고치면 같은 모양으로 카드를 다시 그림', sd3.fresh && sd3.card !== sd2.card && sd3.design && sd3.design.font === 'display');
  await A.click('[data-ogp-reset]');
  await A.waitForFunction(() => /^본문 앞부분과 글쓴이/.test((document.querySelector('[data-ogp-hint]') || {}).textContent || ''), null, { timeout: 15000 });
  check('[기본 카드로]', (await pcall(tA, 'get', p7.id)).design === null && (await A.$$('[data-ogp-reset]')).length === 0);
  await A.keyboard.press('Escape');
  // 공개 링크가 꺼진 내 글: 단추는 있지만 누를 수 없음
  await A.goto(BASE + '#/post/' + p8.id); await A.reload(); await A.waitForSelector(`[data-act="share"][data-id="${p8.id}"]`);
  await A.click(`[data-act="share"][data-id="${p8.id}"]`);
  await A.waitForSelector('[data-ogp-xs]'); await A.click('[data-ogp-xs]');
  await A.waitForSelector('[data-x="sns"]');
  check('공개 링크가 꺼진 글은 [SNS 미리보기로]를 누를 수 없음(안내)', await A.$eval('[data-x="sns"]', e => e.disabled && /공개 링크를 켜면/.test(e.title)));
  await A.keyboard.press('Escape');

  check('오류 없음', errors.length === 0, errors);
  await b.close();

  cleanPlugins();
  spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER });
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); try { cleanPlugins(); spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER }); } catch (x) { /* noop */ } process.exit(1); });
