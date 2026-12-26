// 디스코드 기록 가져오기 플러그인(GitHub판): 대화 고르기, 두 사람의 기록을 보낸 시각 순으로 한 타래로, 끊기면 나누기,
// DM은 당사자만, 표기 바꾸기, 다시 가져와 나누는 시간 바꾸기, 압축을 푼 파일 나누어 고르기, 삭제 뒤 되살리기
// 플러그인을 plugins/에 넣어 묶고 빈 DB로 띄운 뒤 돌리고, 끝나면 다시 비웁니다: node ui-import-discord.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execSync, spawnSync } = require('child_process');
const WORKER = '/home/claude/rp-cf/worker';
const PDIR = path.join(WORKER, 'plugins');
const SRC = '/home/claude/lychee-plugins/plugins';
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };
const bundle = () => { const r = spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr); };
const FX = require('./fixtures/discord-pair.js');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = process.env.SHOTS || '';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 600) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const zip = (name, buffer) => ({ name, mimeType: 'application/zip', buffer });

(async () => {
  cleanPlugins();
  fs.cpSync(SRC + '/discord-import', path.join(PDIR, 'discord-import'), { recursive: true });
  bundle();
  execSync('ACCOUNTS=3 bash ' + path.join(WORKER, 'dev/test/reset.sh'), { stdio: 'ignore' });
  const toks = [];
  for (const h of ['usera', 'userb', 'userc']) toks.push(await signup(h, 'pw-' + h + '-1'));
  const [tA, tB, tC] = toks;
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'], env: { ...process.env, LC_ALL: 'C.UTF-8' } });
  const errors = [];
  const open = async (tok, vp) => {
    const ctx = await b.newContext({ viewport: vp || { width: 1100, height: 900 }, deviceScaleFactor: 2 });
    await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tok);
    const P = await ctx.newPage();
    P.on('pageerror', e => errors.push(String(e)));
    P.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await P.goto(BASE + '#/x/discord-import/import');
    await P.waitForSelector('#dci-file', { state: 'attached' });
    return P;
  };
  const load = async (P, file) => { await P.setInputFiles('#dci-file', file); await P.waitForSelector('#dci-options form'); };
  const pickChan = (P, w) => P.locator('.dci-chans .check', { hasText: w }).first().locator('input').check();
  const go = async P => {
    await P.click('.dci-go');
    await P.waitForFunction(() => /새로|그 전까지|이미/.test(document.querySelector('.dci-result').textContent), null, { timeout: 30000 });
    return P.textContent('.dci-result');
  };
  const feed = async t => (await api('apiTimeline', t, 0)).posts;
  const thread = async (t, id) => (await api('apiThread', t, id)).posts.map(p => p.content.split(' ').slice(0, 1)[0] === '새' ? p.content : p.content.split(/[\s\n]/)[0]);

  // 1) A: 대화 고르기
  const PA = await open(tA);
  await load(PA, zip('package.zip', FX.zipA()));
  const labels = await PA.$$eval('.dci-chans .check', els => els.map(e => e.textContent.replace(/\s+/g, ' ').trim()));
  check('대화 목록: 서버별로 묶고 DM은 상대 이름으로', JSON.stringify(labels) === JSON.stringify(['DM 대화 2개, 메시지 4개', '사용자 B 3개', 'user_c 1개', '서버 1 채널 1개, 메시지 1개', '#general 1개']), labels);
  check('처음에는 고르지 않음', await PA.isDisabled('.dci-go') && (await PA.textContent('.dci-go')) === '가져올 대화를 선택하세요');
  await pickChan(PA, '사용자 B');
  await pickChan(PA, '서버 1');
  check('고른 대화만 셈', (await PA.textContent('.dci-go')) === '4개 가져오기');
  if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await PA.screenshot({ path: path.join(SHOTS, 'discord-computer.png'), fullPage: true }); }
  let out = await go(PA);
  check('A 가져오기', /새로 4개/.test(out), out);
  check('상대가 가져오기 전 DM은 목록에 없고(안내대로) 채널만', (await feed(tA)).length === 1 && /상대가 자신의 디스코드 기록을 가져온 뒤/.test(out), out);
  let f = (await api('apiThread', tA, (await api('apiSearch', tA, '새 타래', {}, 0)).posts[0].id)).posts.concat((await api('apiThread', tA, (await api('apiSearch', tA, '굵게', {}, 0)).posts[0].id)).posts, await feed(tA));
  const a2 = f.find(p => /^A2/.test(p.content));
  check('표기 바꾸기와 첨부 표시', a2 && a2.content === 'A2 @사용자 B __기울임__ **굵게** :smile: https://example.com/_a_b_\n\n[이미지: pic.png]\n[영상: clip.mp4]', a2 && a2.content);
  const c1 = f.find(p => /^채널 A1/.test(p.content));
  check('채널 이름·기울임·밑줄', c1 && c1.content === '채널 A1 #general __기울임__ 밑줄', c1 && c1.content);
  check('시각은 메시지 번호에서(1/1000초)', f.find(p => p.content === 'A1').createdAt === Date.parse('2025-03-01T10:00:00.250Z'));
  check('미확인 답글로 치지 않음', f.length === 4 && !f.some(p => p.orphan), f.map(p => p.content));
  let fb = (await feed(tB)).map(p => p.content);
  check('B가 가져오기 전: DM은 안 보이고 채널만', fb.length === 1 && /^채널/.test(fb[0]), fb);

  // 2) B(휴대폰 폭)
  const PB = await open(tB, { width: 390, height: 844 });
  await load(PB, zip('package.zip', FX.zipB()));
  await pickChan(PB, '사용자 A');
  await pickChan(PB, '서버 1');
  check('휴대폰 폭에서 가로로 넘치지 않음', await PB.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (SHOTS) await PB.screenshot({ path: path.join(SHOTS, 'discord-phone.png'), fullPage: true });
  out = await go(PB);
  check('B 가져오기', /새로 4개/.test(out), out);
  f = await feed(tA);
  const root = f.find(p => p.content === 'A1');
  check('두 사람의 DM이 보낸 순서대로 한 타래', JSON.stringify(await thread(tA, root.id)) === JSON.stringify(['A1', 'B1', 'A2', 'B2']), await thread(tA, root.id));
  const late = f.find(p => p.content === '새 타래 A1');
  check('3일 넘게 끊기면 새 타래', late.rootId === late.id && JSON.stringify(await thread(tA, late.id)) === JSON.stringify(['새 타래 A1', '새 타래 B1']), await thread(tA, late.id));
  const fc = (await feed(tC)).map(p => p.content);
  check('당사자가 아닌 멤버에게는 채널만', fc.length === 2 && fc.every(x => /^채널/.test(x)), fc);

  // 3) 다시 가져와 나누는 시간만 바꾸기
  await PA.goto(BASE + '#/'); await PA.goto(BASE + '#/x/discord-import/import'); await PA.reload(); await PA.waitForSelector('#dci-file', { state: 'attached' });
  await load(PA, zip('package.zip', FX.zipA()));
  await pickChan(PA, '사용자 B');
  await PA.selectOption('#dci-options form [name=gap]', '0');
  out = await go(PA);
  check('다시 가져오면 건너뜀', /새로 0개/.test(out) && /3개는 건너/.test(out), out);
  check('나누지 않음으로 바꾸면 한 타래', (await thread(tB, root.id)).length === 6, await thread(tB, root.id));

  // 4) 내 글 삭제 뒤 다시 가져오면 같은 자리로
  await api('apiClearMyImport', tA);
  await PA.reload(); await PA.waitForSelector('#dci-file', { state: 'attached' });
  await load(PA, zip('package.zip', FX.zipA()));
  await pickChan(PA, '사용자 B');
  out = await go(PA);
  check('삭제한 글이 되살아남', /새로 3개/.test(out), out);
  check('되살린 뒤 순서와 나누기(3일)', JSON.stringify(await thread(tA, root.id)) === JSON.stringify(['A1', 'B1', 'A2', 'B2']), await thread(tA, root.id));

  // 5) 압축을 푼 파일: 폴더가 달라 나누어 고름
  const file = n => { const x = FX.filesA().find(y => y.name === n); return { name: n.split('/').pop(), mimeType: 'application/json', buffer: Buffer.from(x.data) }; };
  await PA.reload(); await PA.waitForSelector('#dci-file', { state: 'attached' });
  const dir = `Messages/c${FX.OTHER}/`;
  await PA.setInputFiles('#dci-file', file(dir + 'messages.json'));
  await PA.waitForFunction(() => /이어서/.test(document.querySelector('#dci-status').textContent));
  const need = await PA.textContent('#dci-status');
  check('messages.json만: 빠진 파일 안내', /channel\.json/.test(need) && !/user\.json/.test(need), need);
  await load(PA, file(dir + 'channel.json'));
  check('user.json 없이도 읽음', /모두 내 글로/.test(await PA.textContent('.imp-facts')));
  await load(PA, file('Account/user.json'));
  await PA.waitForSelector('.imp-who .handle');
  check('대화가 하나면 골라 둠', (await PA.textContent('.dci-go')) === '1개 가져오기');
  await PA.uncheck('#dci-options form [name=dmonly]');
  out = await go(PA);
  check('푼 파일로 가져오기', /새로 1개/.test(out), out);
  check('‘당사자에게만’을 끄면 멤버 모두에게', (await feed(tC)).some(p => p.content === '다른 DM'));

  // 5-1) user.json 없이: 상대 글과 이어짐
  const PC = await open(tC);
  const T = i => ((BigInt(Date.parse('2025-06-01T00:00:00Z') + i * 60000) - 1420070400000n) << 22n) + 1n;
  const chX = String(T(0)), chLate = String(T(99999));
  const json = (name, text) => ({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
  const msgs = (...l) => '[' + l.map(([i, t]) => `{"ID": ${T(i)}, "Timestamp": "2025-06-01 00:00:00", "Contents": ${JSON.stringify(t)}, "Attachments": ""}`).join(',') + ']';
  const idx = json('index.json', JSON.stringify({ [chX]: '채널, 가, 서버 2', [chLate]: '나중 채널, 서버 2' }));
  const chJson = JSON.stringify({ id: chX, type: 'GUILD_TEXT', name: '채널, 가', guild: { id: '700000000000000008', name: '서버 2' } });
  await load(PC, [json('messages.json', msgs([1, '셋1'], [3, '셋3'])), json('channel.json', chJson), idx]);
  check('서버 채널로 봄(DM 선택 없음)', !(await PC.$('[name=dmonly]')) && /서버 2[\s\S]*#채널, 가/.test(await PC.textContent('.dci-chans')));
  out = await go(PC);
  check('user.json 없이 messages.json·channel.json·index.json으로 가져오기', /새로 2개/.test(out), out);
  // B는 폴더째로. 이름은 channel.json이 없으면 index.json에서(한국어 패키지는 '채널, 서버')
  const os = require('os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-'));
  const put = (n, t) => { fs.mkdirSync(path.dirname(path.join(tmp, n)), { recursive: true }); fs.writeFileSync(path.join(tmp, n), t); };
  put('package/메시지/c' + chX + '/messages.json', msgs([2, '셋2'], [4, '셋4']));
  put('package/메시지/c' + chX + '/channel.json', chJson);
  put('package/메시지/c' + chLate + '/messages.json', msgs([99999 + 1, '나중']));
  put('package/메시지/index.json', idx.buffer);
  put('package/활동/other.json', '{}');
  // 휴대폰 크기의 시험 브라우저에서는 폴더 넣기가 멈춰서 컴퓨터 크기로 엽니다
  const PD = await open(tB);
  await PD.setInputFiles('#dci-dir', path.join(tmp, 'package'));
  await PD.waitForSelector('.dci-go');
  const box = w => PD.locator('.dci-chans .check', { hasText: w }).first().locator('input');
  const st = async () => [await PD.textContent('.dci-go'), await box('서버 2').isChecked(), await box('서버 2').evaluate(i => i.indeterminate)];
  await box('서버 2').check();
  const all = await st();
  await box('#나중 채널').uncheck();
  const part = await st();
  check('서버 체크로 채널 모두, 하나를 빼면 일부 표시', JSON.stringify([all, part]) === JSON.stringify([['3개 가져오기', true, false], ['2개 가져오기', false, true]]), [all, part]);
  if (SHOTS) await PD.screenshot({ path: path.join(SHOTS, 'discord-servers.png'), fullPage: true });
  out = await go(PD);
  check('폴더째 골라 고른 채널만 가져오기(user.json 없음)', /새로 2개/.test(out), out);
  const x1 = (await feed(tC)).find(p => p.content === '셋1');
  check('user.json 없이도 두 사람의 메시지가 한 타래로', JSON.stringify(await thread(tC, x1.id)) === JSON.stringify(['셋1', '셋2', '셋3', '셋4']), await thread(tC, x1.id));
  fs.rmSync(tmp, { recursive: true, force: true });

  // 6) 남의 계정 기록
  await PC.reload(); await PC.waitForSelector('#dci-file', { state: 'attached' });
  await load(PC, zip('package.zip', FX.zipA()));
  await pickChan(PC, '서버 1');
  out = await go(PC);
  check('이미 연결된 디스코드 계정은 거절', /이 디스코드 계정은 이미 @usera/.test(out), out);

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  cleanPlugins();
  bundle();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
