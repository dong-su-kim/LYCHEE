// TRPG 기록 플러그인(GitHub판): 코코포리아(예전·새 형식, .zip, JSON)·Roll20(저장한 채팅 기록, 붙여넣기) 읽기,
// 압축해 조각으로 올리기·받기, 읽기 화면(탭·화자·주사위·귓속말 거르기, 찾기, 판정 색, 날짜 줄), 정보 수정, 텍스트로 받기, 삭제(올린 사람만), 휴대폰 폭
// 플러그인을 plugins/에 넣어 묶고 빈 DB로 띄운 뒤 돌리고, 끝나면 다시 비웁니다: node ui-trpg-log.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execSync, spawnSync } = require('child_process');
const BASE = 'http://127.0.0.1:8787/';
const WORKER = '/home/claude/rp-cf/worker';
const PDIR = path.join(WORKER, 'plugins');
const SRC = '/home/claude/lychee-plugins/plugins';
const FIX = path.join(__dirname, 'fixtures', 'trpg-log');
const SHOTS = __dirname + '/shots';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const pcall = (tok, fn, ...args) => api('apiPluginCall', tok, 'trpg-log', fn, args);
const pfail = async (tok, fn, ...args) => { try { await pcall(tok, fn, ...args); return ''; } catch (e) { return e.message; } };
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };

/** 테스트용 .zip(deflate) */
function makeZip(files) {
  const chunks = [], central = [];
  let off = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8'), data = Buffer.from(f.data), comp = zlib.deflateRawSync(data);
    const crc = typeof zlib.crc32 === 'function' ? zlib.crc32(data) : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
    chunks.push(local, name, comp);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x800, 8); cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(data.length, 24); cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(off, 42);
    central.push(cen, name);
    off += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...chunks, cd, end]);
}
const article = (name, color, text, ch) => `<article class="message" data-channel="${ch}"><div class="message-content"><div class="message-header"><span class="speaker" style="--speaker-color:${color}">${name}</span></div><div class="message-text">${text}</div></div></article>`;

(async () => {
  // ── 0) 서버 도우미(단위) ──
  const S = await import(SRC + '/trpg-log/server.js');
  const err0 = f => { try { f(); return ''; } catch (e) { return e.message; } };
  check('정보 검사: 제목', /제목/.test(err0(() => S.cleanMeta({ source: 'ccfolia' }))));
  check('정보 검사: 형식', /코코포리아나 Roll20/.test(err0(() => S.cleanMeta({ title: 'x', source: 'discord' }))));
  const cm = S.cleanMeta({ title: '  세션\n1 ', source: 'roll20', speakers: [['이름', '#ABCDEF', 3], ['색 이상', 'red', 1], ['', '#000000', 1]], parts: 9999, z: 1, tabs: [['main', 5]] });
  check('정보 검사: 글자 다듬기·색·조각 수 한도', cm.title === '세션 1' && cm.speakers.length === 2 && cm.speakers[0][1] === '#abcdef' && cm.speakers[1][1] === '' && cm.parts === S.MAX_PARTS && cm.z === 1, cm);

  cleanPlugins();
  fs.cpSync(SRC + '/trpg-log', path.join(PDIR, 'trpg-log'), { recursive: true });
  const bld = spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  if (bld.status !== 0) { console.log(bld.stderr); process.exit(1); }
  execSync('bash ' + __dirname + '/reset.sh', { stdio: 'ignore' });
  let code = 1;
  try {
    const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
    await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
    await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' });
    const AU = (await api('apiSaveAu', tA, { name: '크툴루 AU', chat: false })).id;

    // ── 1) 서버 ──
    const meta = { title: '시험 기록', source: 'ccfolia', n: 2, parts: 2, size: 10, z: 1 };
    check('시작: 없는 구분', /없는 구분/.test(await pfail(tA, 'start', meta, 999)));
    const s = await pcall(tA, 'start', meta, AU);
    check('시작: 번호·한 번에 보낼 조각 수', /^[a-z0-9]{6,20}$/.test(s.id) && s.put === 8 && s.len === 30000, s);
    check('올리는 중인 기록은 목록에 없음', (await pcall(tA, 'list')).items.length === 0);
    check('다른 사람은 조각을 못 보냄', /올리던 기록/.test(await pfail(tB, 'put', s.id, 0, ['QUFB'])));
    check('조각 범위가 넘치면 거절', /조각이 맞지/.test(await pfail(tA, 'put', s.id, 1, ['QUFB', 'QkJC'])));
    check('압축 기록에 base64가 아닌 조각은 거절', /조각이 맞지/.test(await pfail(tA, 'put', s.id, 0, ['<html>'])));
    check('한 번에 너무 많은 조각은 거절', /조각이 맞지/.test(await pfail(tA, 'put', s.id, 0, Array(9).fill('QUFB'))));
    check('조각이 다 오기 전에 마치면 거절', /모두 오지 않았습니다/.test(await pfail(tA, 'finish', s.id)));
    await pcall(tA, 'put', s.id, 0, ['QUFB', 'QkJD']);
    const fin = await pcall(tA, 'finish', s.id);
    check('마치면 목록에', fin.state === 'ok' && (await pcall(tB, 'list')).items.map(x => x.id).join() === s.id);
    check('조각 받기', JSON.stringify((await pcall(tB, 'parts', s.id, 0, 20)).parts) === JSON.stringify(['QUFB', 'QkJD']));
    const ed = await pcall(tB, 'edit', s.id, { title: '바꾼 제목', memo: '메모\n둘째 줄' }, 0);
    check('상대도 정보 수정', ed.title === '바꾼 제목' && ed.memo === '메모\n둘째 줄' && ed.au === 0 && ed.by !== undefined);
    check('지우기는 올린 사람만', /올린 사람만/.test(await pfail(tB, 'remove', s.id)));
    check('지우기', (await pcall(tA, 'remove', s.id)).left === 0 && /삭제된/.test(await pfail(tA, 'get', s.id)) && (await pcall(tA, 'list')).items.length === 0);
    check('잘못된 번호', /삭제된/.test(await pfail(tA, 'get', '../x')));

    // ── 2) 화면 ──
    const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
    const errors = [];
    const open = async (token, vp, mobile) => {
      const ctx = await b.newContext({ viewport: vp || { width: 1200, height: 900 }, isMobile: !!mobile, hasTouch: !!mobile, acceptDownloads: true });
      await ctx.addInitScript(t => localStorage.setItem('rp.token', t), token);
      const P = await ctx.newPage();
      P.on('pageerror', e => errors.push(String(e)));
      P.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_|net::/.test(m.text())) errors.push(m.text()); });
      await P.goto(BASE);
      await P.waitForSelector('#feed');
      return P;
    };
    const P = await open(tA);
    const toList = async (pg) => { await pg.evaluate(() => { location.hash = '#/x/trpg-log/list'; }); await pg.waitForSelector('.tlg-page'); };
    const upload = async (pg, files, opts) => {
      await pg.click('.tlg-add');
      await pg.waitForSelector('.tlg-up');
      await pg.setInputFiles('.tlg-up input[type=file]', files);
      await pg.waitForFunction(() => { const s = document.querySelector('.tlg-sum'); const e = document.querySelector('.tlg-up .form-err'); return (s && /기록 ·/.test(s.textContent)) || (e && e.textContent); });
      const errText = await pg.$eval('.tlg-up .form-err', e => e.textContent);
      if (errText) return { error: errText };
      const summary = await pg.$eval('.tlg-sum', e => e.textContent);
      const title = await pg.$eval('.tlg-up [name=title]', e => e.value);
      if (opts && opts.untick) for (const t of opts.untick) await pg.click(`.tlg-tabs label:has-text("${t}") input`);
      if (opts && opts.au != null) await pg.selectOption('.tlg-up [name=au]', String(opts.au));
      await pg.click('.tlg-up [type=submit]');
      await pg.waitForSelector('.tlg-read .tlg-log', { timeout: 60000 });
      await pg.waitForFunction(() => document.querySelector('.tlg-count') && document.querySelector('.tlg-count').textContent);
      return { summary, title, count: await pg.$eval('.tlg-count', e => e.textContent) };
    };

    await toList(P);
    check('처음: 빈 목록 안내', /아직 올린 기록이 없습니다/.test(await P.$eval('.tlg-page', e => e.textContent)));
    // 2-1) 코코포리아(예전 형식): 잡담 탭 빼고
    let u = await upload(P, path.join(FIX, 'ccfolia-old.html'), { untick: ['other'] });
    check('코코포리아 인식·제목은 파일 이름에서', /코코포리아/.test(u.summary) && /대사 12개/.test(u.summary) && u.title === 'ccfolia-old', u);
    check('잡담 탭을 빼고 올림(11개), 탭 칩 둘', u.count === '대사 11개' && (await P.$$('.tlg-chip')).length === 2, u.count);
    const R = sel => P.$$eval(sel, els => els.map(e => e.textContent.trim()));
    check('시스템 대사는 서술로', (await R('.tlg-log .tlg-n')).some(t => /HP : 10 → 8/.test(t)));
    check('판정 색: 성공 둘·실패·펌블·크리티컬·숫자', (await P.$$('.tlg-o-succ')).length === 2 && (await P.$$('.tlg-o-fail')).length === 1 &&
      (await P.$$('.tlg-o-fumble')).length === 1 && (await P.$$('.tlg-o-crit')).length === 1 && (await R('.tlg-o-none')).join() === '4');
    check('여러 줄 굴림은 줄마다', await P.$$eval('.tlg-log .tlg-m', ms => ms.some(m => m.querySelectorAll('.tlg-dline').length === 2)));
    check('줄바꿈 살림', await P.$$eval('.tlg-log .tlg-text', ts => ts.some(t => /문이 천천히 열립니다\.<br>안쪽은 어둡습니다\./.test(t.innerHTML))));
    check('글 속 태그는 글자로(그림이 생기지 않음)', (await P.$$('.tlg-log img')).length === 0 && (await R('.tlg-log .tlg-text')).some(t => t.includes('<img src=x onerror=alert(1)>')));
    check('주소는 링크', !!(await P.$('.tlg-log a[href="https://example.com/rule?a=1&b=2"][rel~="noopener"]')));
    check('화자 색은 가장 많이 쓴 색', await P.$$eval('.tlg-log .tlg-s', ms => ms.filter(m => /시온/.test(m.querySelector('.tlg-name') ? m.querySelector('.tlg-name').textContent : '')).map(m => m.style.getPropertyValue('--tlg-c'))).then(c => c.length > 0 && c.every(x => x === '#bdb76b')));
    check('같은 화자가 이어 말하면 이름을 한 번만', (await P.$$('.tlg-log .tlg-cont')).length >= 2);
    check('화자 고르기: 시스템은 빼고 셋', (await P.$$('.tlg-sp option')).length === 4);
    await P.click('.tlg-chip:has-text("info")');
    check('탭 거르기', (await P.$eval('.tlg-count', e => e.textContent)) === '대사 1개 / 전체 11개');
    await P.click('.tlg-chip:has-text("info")');
    await P.fill('.tlg-rq', '관찰');
    await P.waitForFunction(() => /대사 1개/.test(document.querySelector('.tlg-count').textContent));
    check('찾기: 표시', (await R('.tlg-log mark')).join() === '관찰');
    await P.fill('.tlg-rq', '');
    await P.check('.tlg-dice');
    await P.waitForFunction(() => /대사 5개/.test(document.querySelector('.tlg-count').textContent));
    check('주사위만', true);
    await P.uncheck('.tlg-dice');
    await P.selectOption('.tlg-sp', { label: '시온 (4)' });
    check('화자 거르기', (await P.$eval('.tlg-count', e => e.textContent)) === '대사 4개 / 전체 11개');
    await P.selectOption('.tlg-sp', '-1');
    await P.screenshot({ path: SHOTS + '/trpglog-0-ccfolia.png' });
    // 정보 수정·텍스트로 받기
    await P.click('[data-x="edit"]');
    await P.fill('.tlg-edit [name=title]', '어둠 속의 집 1화');
    await P.fill('.tlg-edit [name=memo]', 'KP: 로타르');
    await P.selectOption('.tlg-edit [name=au]', String(AU));
    await P.click('.tlg-edit [type=submit]');
    await P.waitForFunction(() => /어둠 속의 집 1화/.test(document.querySelector('.tlg-rtitle').textContent));
    check('정보 수정: 위쪽만 다시', /KP: 로타르/.test(await P.$eval('.tlg-memo', e => e.textContent)) && /크툴루 AU/.test(await P.$eval('.tlg-rmeta', e => e.textContent)) && (await P.$$('.tlg-log .tlg-m')).length > 5);
    // 시험 브라우저(헤드리스)는 한글 파일 이름을 'download'로 알려 주므로, 페이지가 링크에 단 이름을 봅니다
    await P.evaluate(() => { const c = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { window.__dlName = this.download; return c.call(this); }; });
    const [dl] = await Promise.all([P.waitForEvent('download'), P.click('[data-x="txt"]')]);
    const txt = fs.readFileSync(await dl.path(), 'utf8');
    const dlName = await P.evaluate(() => window.__dlName);
    check('텍스트로 받기', dlName === '어둠 속의 집 1화.txt' && /\[main\] 아린: CCB<=60/.test(txt) && /\n    안쪽은 어둡습니다\./.test(txt) && /HP : 10 → 8/.test(txt), dlName);

    // 2-2) 코코포리아(새 형식): 그림·판정 칸
    await toList(P);
    check('목록: 수정한 제목·구분·화자', /어둠 속의 집 1화/.test(await P.$eval('.tlg-items', e => e.textContent)) && !!(await P.$('.tlg-item .au-tag')));
    u = await upload(P, path.join(FIX, 'ccfolia-new.html'));
    check('새 형식 인식, 제목은 파일 이름', /대사 4개/.test(u.summary) && u.title === 'ccfolia-new', u);
    check('탭 표시는 첫 탭이 아닌 대사에만', (await R('.tlg-log .tlg-tab')).join() === '잡담');
    check('새 형식: 탭(메인·잡담), 판정 칸 성공·크리티컬', (await R('.tlg-chip')).map(t => t.replace(/\s*\d+$/, '')).join() === '메인,잡담' &&
      (await R('.tlg-o-succ')).join() === '성공' && (await R('.tlg-o-crit')).join() === '크리티컬');
    const av = await P.$eval('.tlg-log img.tlg-av', e => e.getAttribute('src')).catch(() => '');
    check('새 형식: 프로필 그림(줄여서 저장)', /^data:image\/(webp|jpeg);base64,/.test(av), av.slice(0, 40));
    check('새 형식: 줄바꿈', await P.$$eval('.tlg-log .tlg-text', ts => ts.some(t => /여기가 맞나\?”<br>문을 두드린다/.test(t.innerHTML))));

    // 2-3) 코코포리아 .zip(탭마다 파일)
    await toList(P);
    const zip = makeZip([
      { name: '라우에 저택[메인].html', data: `<html><body>${article('로타르', '#e91e63', '첫째', '메인')}${article('엘레나', '#2196f3', '둘째', '메인')}</body></html>` },
      { name: '라우에 저택[잡담].html', data: `<html><body>${article('엘레나', '#2196f3', '잡담 하나', '잡담')}</body></html>` },
      { name: '__MACOSX/._x.html', data: 'junk' },
    ]);
    u = await upload(P, { name: '라우에 저택.zip', mimeType: 'application/zip', buffer: zip });
    check('zip: 두 파일을 한 기록으로', /대사 3개/.test(u.summary) && u.count === '대사 3개' && u.title === '라우에 저택', u);
    check('zip: 탭 이름은 data-channel', (await R('.tlg-chip')).map(t => t.replace(/\s*\d+$/, '')).join() === '메인,잡담');

    // 2-4) 코코포리아 JSON
    await toList(P);
    u = await upload(P, path.join(FIX, 'ccfolia.json'));
    check('JSON: 펌블 칸, 시스템 서술, 그림 주소, 날짜 줄 둘', (await R('.tlg-o-fumble')).join() === '致命的失敗' && (await R('.tlg-log .tlg-n')).some(t => /SAN : 50 → 45/.test(t)) &&
      (await P.$eval('.tlg-log img.tlg-av', e => e.getAttribute('src'))) === 'https://storage.ccfolia-cdn.net/users/x/files/lothar.png' && (await P.$$('.tlg-day')).length === 2);

    // 2-5) Roll20(저장한 채팅 기록). 시험망에서는 바깥 그림을 못 불러와 첫 글자로 바뀌므로, 처음 그린 그림 주소를 기록해 둡니다
    await P.evaluate(() => { new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) { const i = n.querySelector && n.querySelector('img.tlg-av'); if (i && !window.__tlAv) window.__tlAv = i.getAttribute('src'); } }).observe(document.body, { childList: true, subtree: true }); });
    await toList(P);
    u = await upload(P, path.join(FIX, 'roll20-archive.html'));
    check('Roll20 인식(숨긴 대사 빼고 9개)', /Roll20/.test(u.summary) && u.count === '대사 9개' && !(await P.$('.tlg-chip')), u);
    check('Roll20: 이름이 없는 대사는 앞 사람, 그림 주소는 https로', await P.evaluate(() => window.__tlAv) === 'https://app.roll20.net/users/avatar/111/30' &&
      await P.$$eval('.tlg-log .tlg-cont .tlg-text', ts => ts.some(t => /Second line from the same speaker/.test(t.textContent))));
    check('Roll20: 글 속 주사위 칸(식은 풍선 도움말)', await P.$$eval('.tlg-ir', es => es.some(e => e.textContent === '17' && /Rolling 1d20\+5 = \(12\)\+5/.test(e.title))));
    check('Roll20: 굴림 결과(식·눈·합)', (await R('.tlg-r20')).some(t => /2d6\+3/.test(t) && /\(4, 2\)/.test(t) && /= 9$/.test(t)));
    check('Roll20: 행동·서술·귓속말', (await R('.tlg-e')).some(t => /Lothar draws his sword/.test(t)) && (await R('.tlg-n')).some(t => /wind howls/.test(t)) &&
      (await R('.tlg-w .tlg-name')).join() === '(To Elena)' && !!(await P.$('.tlg-w .tlg-wtag')));
    await P.waitForFunction(() => !document.querySelector('.tlg-log img.tlg-av'), null, { timeout: 20000 });
    check('그림을 못 불러오면 첫 글자(괄호는 건너뜀)', (await R('.tlg-log span.tlg-av')).includes('L') && (await R('.tlg-w span.tlg-av')).join() === 'T', [await R('.tlg-log span.tlg-av'), await R('.tlg-w span.tlg-av'), await P.$$eval('.tlg-log img.tlg-av', es => es.map(e => e.getAttribute('src')))]);
    check('Roll20: 날짜 줄(12월 10일·11일)', (await R('.tlg-day')).join() === '2023년 12월 10일,2023년 12월 11일', await R('.tlg-day'));
    check('Roll20: 시트 굴림 표는 줄마다', await P.$$eval('.tlg-log .tlg-text', ts => ts.some(t => /Longsword<br>Attack: <span class="tlg-ir"[^>]*>22<\/span><br>Damage: <span class="tlg-ir"[^>]*>10<\/span>/.test(t.innerHTML))));
    check('Roll20: 숨긴 대사는 빼고 그림은 보임', !(await R('.tlg-log .tlg-text')).some(t => /has been hidden/.test(t)) && !!(await P.$('.tlg-ims img[src="https://files.d20.io/images/2/map.png"]')));
    await P.check('.tlg-nowh');
    check('귓속말 숨기기', (await P.$eval('.tlg-count', e => e.textContent)) === '대사 8개 / 전체 9개');
    await P.uncheck('.tlg-nowh');
    await P.screenshot({ path: SHOTS + '/trpglog-1-roll20.png' });

    // 2-6) 붙여넣기·잘못된 파일·섞인 파일
    await toList(P);
    await P.click('.tlg-add');
    await P.waitForSelector('.tlg-up');
    await P.evaluate(html => {
      const box = document.querySelector('.tlg-paste');
      const dt = new DataTransfer();
      dt.setData('text/html', html);
      box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, fs.readFileSync(path.join(FIX, 'roll20-archive.html'), 'utf8').split('<div class="content">')[1]);
    await P.waitForFunction(() => /Roll20/.test(document.querySelector('.tlg-sum').textContent));
    check('붙여넣기: Roll20으로 읽음·제목 채움', /대사 9개/.test(await P.$eval('.tlg-sum', e => e.textContent)) && /^Roll20 기록 /.test(await P.$eval('.tlg-up [name=title]', e => e.value)));
    await P.setInputFiles('.tlg-up input[type=file]', { name: 'note.html', mimeType: 'text/html', buffer: Buffer.from('<html><body><p>그냥 글</p></body></html>') });
    await P.waitForFunction(() => /찾지 못했습니다/.test(document.querySelector('.tlg-up .form-err').textContent));
    check('로그가 아닌 파일은 안내', await P.$eval('.tlg-up [type=submit]', e => e.disabled));
    await P.setInputFiles('.tlg-up input[type=file]', [path.join(FIX, 'ccfolia-old.html'), path.join(FIX, 'roll20-archive.html')]);
    await P.waitForFunction(() => /따로 올려/.test(document.querySelector('.tlg-up .form-err').textContent));
    check('코코포리아·Roll20 섞으면 안내', true);
    await P.click('.tlg-up [data-act="close"]');

    // 2-7) 큰 기록: 조각 여러 개, 읽을 때는 조금씩 그림
    const rnd = () => nodeCrypto.randomBytes(14).toString('hex');
    let big = '<html><head><title>ccfolia - logs</title></head><body>';
    for (let i = 0; i < 12000; i++) big += `<p style="color:#03a9f4;"><span> [main]</span><span>${i % 2 ? '아린' : '시온'}</span> : <span>${i} ${rnd()}</span></p>\n`;
    big += '</body></html>';
    await toList(P);
    u = await upload(P, { name: '긴 세션.html', mimeType: 'text/html', buffer: Buffer.from(big) });
    const bigMeta = (await pcall(tA, 'list')).items.find(x => x.title === '긴 세션');
    check('큰 기록: 조각 9개 넘게(여러 번 나눠 올림)', bigMeta && bigMeta.parts > 8 && bigMeta.n === 12000, bigMeta && { parts: bigMeta.parts, n: bigMeta.n });
    check('큰 기록: 처음엔 300개만 그림', u.count === '대사 12,000개' && (await P.$$('.tlg-log .tlg-m')).length === 300);
    await P.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await P.waitForFunction(() => document.querySelectorAll('.tlg-log .tlg-m').length >= 600);
    check('큰 기록: 내려가면 이어서 그림', true);
    await P.reload();
    await P.waitForSelector('.tlg-read .tlg-log .tlg-m', { timeout: 60000 });
    check('큰 기록: 다시 열어도 조각을 받아 풂', (await P.$eval('.tlg-count', e => e.textContent)) === '대사 12,000개' && /0 [0-9a-f]{28}/.test(await P.$eval('.tlg-log .tlg-text', e => e.textContent)));

    // 2-8) 상대 화면: 목록·읽기, 지우기 단추 없음 / 올린 사람이 지우기
    const Q = await open(tB);
    await toList(Q);
    check('상대: 목록에 다섯 기록, 출처 표시', (await Q.$$('.tlg-item')).length === 6 && (await Q.$$eval('.tlg-src', es => es.map(e => e.textContent))).includes('Roll20'));
    await Q.selectOption('.tlg-au select', String(AU));
    check('상대: 구분으로 거르기', (await Q.$$('.tlg-item')).length === 1);
    await Q.selectOption('.tlg-au select', 'all');
    await Q.fill('.tlg-q', '아린');
    check('상대: 화자 이름으로 찾기', (await Q.$$('.tlg-item')).length === 2);
    await Q.fill('.tlg-q', '');
    await Q.click('.tlg-item:has-text("어둠 속의 집 1화")');
    await Q.waitForSelector('.tlg-read .tlg-log .tlg-m');
    check('상대: 읽기, 삭제 단추 없음', !(await Q.$('[data-x="del"]')) && !!(await Q.$('[data-x="edit"]')));
    await toList(P);
    await P.click('.tlg-item:has-text("어둠 속의 집 1화")');
    await P.waitForSelector('.tlg-read [data-x="del"]');
    await P.click('[data-x="del"]');
    await P.click('.confirm [data-c="1"]');
    await P.waitForSelector('.tlg-page');
    check('올린 사람이 지우기 → 목록으로', (await P.$$('.tlg-item')).length === 5);
    await Q.waitForFunction(() => /삭제된 기록/.test(document.querySelector('#view').textContent), null, { timeout: 15000 });
    check('보고 있던 상대 화면에 삭제 안내', true);

    // 2-9) 휴대폰 폭
    const M = await open(tA, { width: 390, height: 844 }, true);
    await toList(M);
    let over = await M.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    await M.click('.tlg-item:has-text("roll20-archive")');
    await M.waitForSelector('.tlg-read .tlg-log .tlg-m');
    over = over || await M.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    check('휴대폰: 가로로 넘치지 않음', !over);
    await M.screenshot({ path: SHOTS + '/trpglog-2-mobile.png' });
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
