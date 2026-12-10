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
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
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

  check('오류 없음', errors.length === 0, errors);
  await b.close();

  cleanPlugins();
  spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER });
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); try { cleanPlugins(); spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER }); } catch (x) { /* noop */ } process.exit(1); });
