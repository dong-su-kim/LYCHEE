// 트위터(X) 데이터 보관 파일 가져오기(GitHub판): 두 사람의 기록이 한 타래로, 이미지(R2), 좋아요 → 마음, 프로필,
// 리트윗 빼기·링크 풀기·수정한 트윗·긴 트윗·서클·영상, 상대 고르기, ZIP64, 압축을 푼 tweets.js
// 사용: (cd ../lite-harness && python3 make_x_fixtures.py) && R2=1 ./reset.sh && node ui-import-x.js  (개발 폴더에서는 ../../rp-sns/harness)
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = __dirname + '/shots';
// 시험 파일: 개발 폴더(rp-sns/harness) 또는 저장소(dev/lite-harness)의 make_x_fixtures.py가 만든 fixtures/
const FX = [__dirname + '/../lite-harness/fixtures/', __dirname + '/../../rp-sns/harness/fixtures/', '/home/claude/rp-sns/harness/fixtures/'].find(d => fs.existsSync(d + 'lothar-x.zip')) || '';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const LONG = '긴 트윗의 전체 본문입니다. ' + '비가 그친 성문 앞에서 로타르는 오래 기다렸다. '.repeat(12) + '마지막 문장까지 모두 들어 있어야 합니다.';
const ST = 'https://x.com/i/status/';

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#a5662a' });
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const open = async (token, w = 1100, h = 900) => {
    const ctx = await b.newContext({ viewport: { width: w, height: h } });
    await ctx.addInitScript(t => localStorage.setItem('rp.token', t), token);
    const P = await ctx.newPage();
    P.on('pageerror', e => errors.push(String(e)));
    P.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|apiHelperTicket|도우미/.test(m.text())) errors.push(m.text()); });
    await P.goto(BASE);
    await P.waitForSelector('#feed');
    await P.evaluate(() => { location.hash = '#/import'; });
    await P.waitForSelector('#imp-file');
    return { ctx, P };
  };
  const pick = async (P, files) => {
    await P.setInputFiles('#imp-file', files);
    await P.waitForFunction(() => document.querySelector('#imp-form') || /[가-힣]{4}/.test((document.querySelector('#imp-status') || {}).textContent || ''), null, { timeout: 20000 });
  };
  const run = async P => {
    await P.click('#imp-go');
    await P.waitForFunction(() => /날짜 자리로 들어갔습니다|보관함에는 이제|그 전까지|못했습니다\./.test(document.querySelector('#imp-result').textContent), null, { timeout: 60000 });
    return P.textContent('#imp-result');
  };

  // ── 1) 압축을 푼 tweets.js + account.js: 글은 되고 이미지는 안 된다고 알려 줌 ──
  const A = await open(tA);
  await pick(A.P, [FX + 'x-extracted/tweets.js', FX + 'x-extracted/account.js']);
  const ex = await A.P.evaluate(() => ({ form: !!document.querySelector('#imp-form'), img: (document.querySelector('#imp-form [name=images]') || {}).disabled, note: ((document.querySelector('#imp-form [name=images]') || {}).parentElement || {}).textContent || '', status: document.querySelector('#imp-status').textContent }));
  check('압축을 푼 tweets.js·account.js로도 읽음(이미지는 zip으로만이라고 안내)', ex.form && ex.img && /압축을 푼 tweets\.js로는/.test(ex.note), ex);
  // tweets.js만 고르면 어느 계정인지 모름
  await A.P.evaluate(() => { location.hash = '#/home'; });
  await A.P.waitForTimeout(200);
  await A.P.evaluate(() => { location.hash = '#/import'; });
  await A.P.waitForSelector('#imp-file');
  await A.P.setInputFiles('#imp-file', [FX + 'x-extracted/tweets.js']);
  await A.P.waitForFunction(() => /account\.js/.test(document.querySelector('#imp-status').textContent), null, { timeout: 10000 }).catch(() => {});
  check('tweets.js만 고르면 account.js도 고르라고 안내', /account\.js도 함께 선택해 주세요/.test(await A.P.textContent('#imp-status')), await A.P.textContent('#imp-status'));

  // ── 2) 로타르의 zip ──
  await pick(A.P, FX + 'lothar-x.zip');
  const opt = await A.P.evaluate(() => ({
    who: document.querySelector('.imp-who').textContent.replace(/\s+/g, ' ').trim(),
    facts: document.querySelector('.imp-facts').textContent.replace(/\s+/g, ' '),
    vis: [...document.querySelectorAll('#imp-form input[name=vis]')].map(i => i.parentElement.textContent.replace(/\s+/g, ' ').trim() + (i.checked ? ':on' : '')),
    hint: document.querySelector('#imp-form fieldset .hint-line').textContent,
    partners: [...document.querySelectorAll('select[name=partner] option')].map(o => o.textContent),
    img: (() => { const i = document.querySelector('#imp-form [name=images]'); return i && { on: i.checked && !i.disabled, text: i.parentElement.textContent.replace(/\s+/g, ' ') }; })(),
    prof: (document.querySelector('#imp-form [name=profile]') || {}).parentElement && document.querySelector('#imp-form [name=profile]').parentElement.textContent,
    count: document.querySelector('.imp-count').textContent,
  }));
  check('누구의 기록인지(이름·@아이디)', /로타르/.test(opt.who) && /@lothar_rp/.test(opt.who) && !/x\.com/.test(opt.who), opt.who);
  check('트윗 8개, 리트윗 1개는 제외', /트윗 8개/.test(opt.facts) && /리트윗 1개는 제외/.test(opt.facts), opt.facts);
  check('공개 범위는 공개·서클(둘 다 켜짐)', opt.vis.length === 2 && /^공개 7:on$/.test(opt.vis[0]) && /^서클 1:on$/.test(opt.vis[1]), opt.vis);
  check('서클 글·DM 안내', /서클에 올린 트윗/.test(opt.hint) && /DM\(쪽지\)은 가져오지 않습니다/.test(opt.hint), opt.hint);
  check('함께 역극한 상대 후보: @elena_rp·@bob_town', opt.partners.some(t => /@elena_rp/.test(t)) && opt.partners.some(t => /@bob_town/.test(t)), opt.partners);
  check('이미지도 가져오기(1장, 켜짐)', opt.img && opt.img.on && /이미지 1장/.test(opt.img.text), opt.img);
  check('트위터 프로필로 바꾸기 선택지', /트위터 프로필\(이름, 소개, 이미지\)/.test(opt.prof || ''), opt.prof);
  check('가져올 글 8개', /8/.test(opt.count), opt.count);
  const elenaHref = await A.P.$eval('select[name=partner]', s => [...s.options].find(o => /elena_rp/.test(o.textContent)).value);
  await A.P.selectOption('select[name=partner]', elenaHref);
  check('상대를 엘레나로 고르면 밥과의 대화는 빠짐(7개)', /가져올 글 7개/.test((await A.P.textContent('.imp-count')).replace(/\s+/g, ' ')), await A.P.textContent('.imp-count'));
  await A.P.check('#imp-form [name=profile]');
  await A.P.screenshot({ path: SHOTS + '/import-x-1-options.png', fullPage: true });
  const r1 = await run(A.P);
  check('결과: 새로 7개, 이미지 1장', /새로 7개를 가져왔습니다/.test(r1) && /이미지 1장을 함께 가져왔습니다/.test(r1), r1);
  const toastSeen = await A.P.evaluate(() => document.querySelector('#toast').textContent);
  check('프로필 사진도 올리려고 함(도우미가 없는 시험 서버라 실패 안내)', /이미지는 가져오지 못했습니다/.test(toastSeen), toastSeen);
  const meA = (await api('apiBootstrap', tA, {})).me;
  check('프로필: 이름·소개(&amp; 풀림)', meA.displayName === '로타르' && meA.bio === '성문지기 & 기사', [meA.displayName, meA.bio]);

  // 가져온 글 살펴보기
  const arA = await api('apiArchive', tA, 0, 'asc', 'all');
  const all = [];
  for (const t of arA.threads) (await api('apiThread', tA, t.post.id)).posts.forEach(p => all.push(p));
  const bySrc = id => all.find(p => p.sourceUri === ST + id);
  const p0 = bySrc(1100);
  check('원래 주소는 https://x.com/i/status/번호', p0 && all.every(p => /^https:\/\/x\.com\/i\/status\/\d+$/.test(p.sourceUri)), all.map(p => p.sourceUri));
  check('본문: t.co 링크는 원래 주소로, 사진 링크는 빠지고, &amp;·&lt;·&gt; 풀림', p0 && p0.content === '성문 앞에 섰다. 비 & 바람이 <거셌다>. https://example.com/gate', p0 && p0.content);
  check('사진은 R2에(설명 포함)', p0 && p0.media && p0.media.length === 1 && /^r2:/.test(p0.media[0].u) && p0.media[0].a === '비 내린 성문', p0 && p0.media);
  check('리트윗은 없음', !all.some(p => /RT @bob_town|밥이 쓴 글/.test(p.content)));
  check('상대가 아닌 사람과의 대화는 빠짐', !all.some(p => /다른 사람과 나눈 대화/.test(p.content)));
  const ed = all.filter(p => /오타/.test(p.content));
  check('수정한 트윗은 마지막 판 하나만(처음 쓴 시각, 마지막 판 번호)', ed.length === 1 && ed[0].content === '오타 고친 글' && ed[0].createdAt === Date.parse('2023-01-02T11:00:00Z') && ed[0].sourceUri === ST + 1106, ed.map(p => [p.content, p.createdAt, p.sourceUri]));
  const lg = bySrc(1107);
  check('긴 트윗은 전체 본문(note-tweet.js)', lg && lg.content === LONG, lg && lg.content.slice(0, 60));
  check('서클 트윗도 가져옴', !!bySrc(1108));
  const vd = bySrc(1109);
  check('영상은 [영상] 표시(링크는 빠짐)', vd && vd.content === '영상 트윗\n\n[영상]' && !vd.media, vd && vd.content);
  const r11 = bySrc(1101), r12 = bySrc(1102);
  check('답글 맨 앞 자동 @멘션은 지움', r11 && r11.content === '길이 막혔다.', r11 && r11.content);
  check('내 글끼리 이어진 답글은 한 타래(엘레나가 가져오기 전)', r12 && r11 && r12.replyToId === r11.id && r12.rootId === r11.id, r12 && [r12.replyToId, r12.rootId, r11.id]);

  // 같은 파일 다시: 모두 건너뛰고 이미지도 다시 올리지 않음
  await A.P.evaluate(() => { location.hash = '#/home'; });
  await A.P.waitForTimeout(200);
  await A.P.evaluate(() => { location.hash = '#/import'; });
  await A.P.waitForSelector('#imp-file');
  await pick(A.P, FX + 'lothar-x.zip');
  await A.P.selectOption('select[name=partner]', elenaHref);
  const r2 = await run(A.P);
  check('다시 가져오면 모두 건너뜀(이미지도 다시 올리지 않음)', /이미 있던 7개는 건너뛰었습니다/.test(r2) && !/이미지 \d+장을 함께/.test(r2), r2);

  // ── 3) 엘레나의 zip(ZIP64): 두 사람의 기록이 한 타래로 ──
  const B = await open(tB, 390, 844);
  await pick(B.P, FX + 'elena-x.zip');
  const fb = await B.P.evaluate(() => ({ form: !!document.querySelector('#imp-form'), facts: (document.querySelector('.imp-facts') || {}).textContent || '', status: document.querySelector('#imp-status').textContent }));
  check('ZIP64 아카이브도 읽음(트윗 2개)', fb.form && /트윗 2개/.test(fb.facts), fb);
  await B.P.screenshot({ path: SHOTS + '/import-x-2-mobile.png', fullPage: true });
  const r3 = await run(B.P);
  check('엘레나: 새로 2개, 이미지 1장', /새로 2개를 가져왔습니다/.test(r3) && /이미지 1장을 함께 가져왔습니다/.test(r3), r3);
  const th = (await api('apiThread', tA, p0.id)).posts;
  const meB = (await api('apiBootstrap', tB, {})).me;
  check('두 사람의 트윗이 한 타래로(1100 → 엘레나 2100 → 1101 → 1102)', th.map(p => p.sourceUri).join(',') === [1100, 2100, 1101, 1102].map(n => ST + n).join(',') && th.map(p => p.userId).join(',') === [meA.id, meB.id, meA.id, meA.id].join(','), th.map(p => [p.sourceUri, p.userId]));
  const e1 = th.find(p => p.sourceUri === ST + 2100);
  check('엘레나 답글의 자동 @멘션도 지움', e1 && e1.content === '늦었군요.', e1 && e1.content);
  check('로타르의 좋아요 → 엘레나 글에 마음', e1 && (e1.likes || []).indexOf(meA.id) >= 0, e1 && e1.likes);
  check('엘레나 답글은 로타르를 멘션한 것으로', e1 && Array.isArray(e1.mentions) && e1.mentions.indexOf(meA.id) >= 0, e1 && e1.mentions);
  const e2 = (await api('apiArchive', tB, 0, 'asc', 'all')).threads.map(t => t.post).find(p => p.sourceUri === ST + 2101);
  check('ZIP64 안의 사진도 가져옴', e2 && e2.media && e2.media.length === 1, e2 && e2.media);

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const pass = results.filter(Boolean).length;
  console.log(`${pass}/${results.length} 통과`);
  process.exit(pass === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
