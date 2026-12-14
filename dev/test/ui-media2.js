// 브라우저로: 마스토돈 아카이브의 첨부 이미지 가져오기(tar.gz는 이미지가 outbox보다 앞, zip도), 못 찾은 이미지는 [이미지] 표시,
// 다시 가져오면 이미지를 또 올리지 않음, 내보내기(zip 안에 글 파일과 images/…), 타래 내려받기
// 사용: R2=1 ./reset.sh && node ui-media2.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const fs = require('fs');
const nodeCrypto = require('crypto');
const { execSync } = require('child_process');
const BASE = 'http://127.0.0.1:8787/';
const SHOTS = '/home/claude/rp-cf/test/shots';
const IMG = '/tmp/media-test/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const b64 = u => Buffer.from(u).toString('base64');
const pbkdf2 = (pw, salt, it) => nodeCrypto.pbkdf2Sync(Buffer.from(pw), Buffer.from(salt, 'base64'), it, 32, 'sha256').toString('base64');
async function api(fn, ...args) {
  const j = await (await fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) })).json();
  if (!j.ok) throw new Error(j.error);
  return j.value;
}
async function signup(handle, pw) {
  const salt = b64(nodeCrypto.webcrypto.getRandomValues(new Uint8Array(16)));
  return api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: pbkdf2(pw, salt, 600000) });
}
const r2count = () => Number(JSON.parse(execSync('npx wrangler d1 execute DB --local -c .wrangler-r2.toml --json --command "SELECT count(*) AS n FROM media_files"', { cwd: '/home/claude/rp-cf/worker' }).toString())[0].results[0].n);
const zipList = f => JSON.parse(execSync(`python3 -c "import zipfile,json,sys; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps([[i.filename,i.file_size] for i in z.infolist()]))" ${f}`).toString());
const zipRead = (f, n) => execSync(`python3 -c "import zipfile,sys; sys.stdout.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]).decode('utf-8'))" ${f} '${n}'`).toString();

(async () => {
  const A = await signup('lothar', 'pass-lothar-1');
  await api('apiUpdateProfile', A.token, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 }, acceptDownloads: true });
  await ctx.addInitScript(t => { try { localStorage.setItem('rp.token', t); } catch (e) { /* noop */ } }, A.token);
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  p.on('dialog', d => d.dismiss());
  await p.goto(BASE);
  await p.waitForSelector('#feed', { timeout: 20000 });

  const runImport = async file => {
    await p.click('[data-nav="backup"]');
    await p.click('[data-act="open-import"]');
    await p.setInputFiles('#imp-file', file);
    await p.waitForSelector('#imp-form', { timeout: 15000 });
    const box = await p.$eval('#imp-form [name=images]', el => ({ checked: el.checked, disabled: el.disabled, text: el.parentElement.textContent.replace(/\s+/g, ' ') })).catch(() => null);
    await p.click('#imp-go');
    await p.waitForFunction(() => /보관함에는 이제|날짜 자리로 들어갔습니다|가져오지 못|그 전까지/.test(document.querySelector('#imp-result').textContent), null, { timeout: 60000 }).catch(() => {});
    return { box, result: await p.textContent('#imp-result') };
  };

  // ── tar.gz(이미지가 outbox보다 앞에 든 옛 순서) ──
  const t1 = await runImport(IMG + 'archive.tar.gz');
  check('가져오기 설정에 ‘이미지도 가져오기’(켜짐, 4장)', t1.box && t1.box.checked && !t1.box.disabled && /이미지 4장/.test(t1.box.text), t1.box);
  check('결과: 3장 가져옴, 1장은 [이미지] 표시로', /이미지 3장을 함께 가져왔습니다/.test(t1.result) && /이미지 1장은 가져오지 못해/.test(t1.result), t1.result);
  const ar = await api('apiArchive', A.token, 0, 'asc', 'all');
  const by = n => ar.threads.map(t => t.post).find(x => /statuses\/(\d+)$/.exec(x.sourceUri || '') && /statuses\/(\d+)$/.exec(x.sourceUri)[1] === String(n));
  const p1 = by(1), p2 = by(2), p4 = by(4), p5 = by(5);
  check('두 장 글: 이미지 두 장(설명 포함), [이미지] 표시는 빠짐', p1 && p1.media && p1.media.length === 2 && p1.media[0].a === '비 내린 성문' && !/\[이미지/.test(p1.content) && p1.content === '성문 앞 두 장', p1);
  check('가져온 이미지는 크기 정보와 R2 주소', p1.media.every(m => /^r2:m\/1\//.test(m.u) && m.w > 0 && m.h > 0), p1.media);
  check('영상은 그대로 [영상: …] 표시', p2 && !p2.media && /\[영상: 짧은 영상\]/.test(p2.content), p2);
  check('아카이브에 없는 이미지는 [이미지: …] 표시로 남음', p4 && !p4.media && /\[이미지: 없는 파일\]/.test(p4.content), p4);
  check('글 없이 이미지만 있던 글도 이미지로', p5 && p5.media && p5.media.length === 1 && p5.content === '', p5);
  const n1 = r2count();
  check('R2에 이미지 3개', n1 === 3, n1);

  // ── 같은 파일을 다시 가져오면 이미지를 또 올리지 않음 ──
  const t2 = await runImport(IMG + 'archive.tar.gz');
  check('다시 가져오기: 모두 건너뛰고 이미지도 다시 올리지 않음', /이미 있던 5개는 건너뛰었습니다/.test(t2.result) && !/이미지 \d+장을 함께/.test(t2.result) && r2count() === 3, [t2.result, r2count()]);

  // ── 지우고 zip으로 다시: 비운 글이 되살아나며 새 이미지 ──
  await api('apiClearMyImport', A.token);
  check('내가 가져온 글 지우기 → R2 이미지도 정리', r2count() === 0);
  const t3 = await runImport(IMG + 'archive.zip');
  const ar3 = await api('apiArchive', A.token, 0, 'asc', 'all');
  const q1 = ar3.threads.map(t => t.post).find(x => /statuses\/1$/.test(x.sourceUri || ''));
  check('zip 아카이브로도 이미지 가져오기(되살린 글에 새 이미지)', /이미지 3장을 함께/.test(t3.result) && q1 && q1.id === p1.id && q1.media && q1.media.length === 2, [t3.result, q1 && q1.media]);
  await p.screenshot({ path: SHOTS + '/media-6-import.png' });

  // ── 보관함 타래에서 이미지가 보임 ──
  await p.goto(BASE + '#/post/' + q1.id);
  await p.reload();
  await p.waitForSelector('#thread-list .post-media img', { timeout: 15000 }).catch(() => {});
  check('가져온 타래에 이미지 표시', (await p.$$('#thread-list .post-media img')).length >= 2);

  // ── 타래 내려받기(텍스트): zip에 글 파일과 이미지 ──
  const [dl1] = await Promise.all([p.waitForEvent('download', { timeout: 20000 }), p.click('[data-act="thread-export"][data-fmt="log"]')]);
  const f1 = '/tmp/media-test/thread.zip';
  await dl1.saveAs(f1);
  const l1 = zipList(f1);
  const txt = l1.find(x => /\.txt$/.test(x[0]));
  // (이 시험 브라우저는 내려받은 파일 이름을 늘 'download'로 알려 주므로 이름 대신 내용으로 확인)
  check('타래 내려받기 → zip(글 파일 + images/)', txt && l1.filter(x => /^images\//.test(x[0])).length === 2, l1);
  const body = zipRead(f1, txt[0]);
  check('텍스트 로그에 [이미지] images/… — 설명', /\[이미지\] images\/\d+-1\.(jpg|png|webp) — 비 내린 성문/.test(body), body.slice(0, 300));

  // ── 백업 화면 내보내기: 웹 페이지(html)·JSON ──
  await p.click('[data-nav="backup"]');
  const [dl2] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.click('[data-act="export"][data-fmt="html"][data-to="download"]')]);
  const f2 = '/tmp/media-test/all-html.zip';
  await dl2.saveAs(f2);
  const l2 = zipList(f2);
  const html = l2.find(x => /\.html$/.test(x[0]));
  const imgs = l2.filter(x => /^images\//.test(x[0]));
  check('웹 페이지 내보내기 → zip에 이미지 3장', html && imgs.length === 3 && imgs.every(x => x[1] > 100), l2);
  const hb = zipRead(f2, html[0]);
  check('웹 페이지 안의 이미지는 zip 속 경로(images/…)', (hb.match(/<img src="images\/\d+-\d\.(jpg|png|webp)"/g) || []).length === 3, hb.length);
  check('결과 문구: .zip 이름과 이미지 수', /\.zip 내려받기를 시작했습니다\. 글 \d+개, 이미지 3장\./.test(await p.textContent('#export-result')), await p.textContent('#export-result'));
  const [dl3] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.click('[data-act="export"][data-fmt="json"][data-to="download"]')]);
  const f3 = '/tmp/media-test/all-json.zip';
  await dl3.saveAs(f3);
  const js = JSON.parse(zipRead(f3, zipList(f3).find(x => /\.json$/.test(x[0]))[0]));
  const jm = js.posts.find(x => x.media && x.media.length === 2);
  check('JSON: 이미지마다 url(https)과 file(images/…)', jm && /^http:\/\/127\.0\.0\.1:8787\/media\/m\//.test(jm.media[0].url) && /^images\//.test(jm.media[0].file) && jm.media[0].a === '비 내린 성문', jm && jm.media);
  // CSV에는 이미지 칸
  const [dl4] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.click('[data-act="export"][data-fmt="csv"][data-to="download"]')]);
  const f4 = '/tmp/media-test/all-csv.zip';
  await dl4.saveAs(f4);
  const csv = zipRead(f4, zipList(f4).find(x => /\.csv$/.test(x[0]))[0]);
  check('CSV: 마지막 칸 ‘이미지’에 경로', /"이미지"\r?\n/.test(csv.split('\n')[0] + '\n') && /images\/\d+-1\./.test(csv), csv.split('\n')[0]);

  check('화면 오류 없음', !errs.length, errs);
  await browser.close();
  const fail = results.filter(x => !x).length;
  console.log(`\n${results.length - fail}/${results.length} 통과`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
