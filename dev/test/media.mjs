// 글에 붙이는 사진: R2 올리기·보기, 글쓰기·고치기·지우기, 남의 사진 막기, 가져오기, 공개 링크, 내보내기, 하루 정리, 저장 위치 설정
// 사용: R2=1 ./reset.sh && node media.mjs
import nodeCrypto, { webcrypto as wc } from 'crypto';
import { execSync } from 'child_process';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const b64 = u => Buffer.from(u).toString('base64');

async function call(fn, ...args) {
  const r = await fetch(BASE + '/api', { method: 'POST', body: JSON.stringify({ fn, args }) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error);
  return j.value;
}
async function fails(fn, ...args) { try { await call(fn, ...args); return ''; } catch (e) { return e.message; } }
const pbkdf2 = (pw, salt, it) => nodeCrypto.pbkdf2Sync(Buffer.from(pw), Buffer.from(salt, 'base64'), it, 32, 'sha256').toString('base64');
async function signup(handle, pw) {
  const salt = b64(wc.getRandomValues(new Uint8Array(16)));
  return call('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: pbkdf2(pw, salt, 600000) });
}
async function upload(token, bytes, purpose, type) {
  const r = await fetch(BASE + '/media/upload' + (purpose ? '?purpose=' + purpose : ''), { method: 'POST', headers: { 'X-Token': token, 'Content-Type': type || 'image/png' }, body: bytes });
  return r.json();
}
// 파일 앞머리만 맞으면 되는 시험용 사진
const PNG = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), nodeCrypto.randomBytes(200)]);
const JPG = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), nodeCrypto.randomBytes(300)]);
const GIF = () => Buffer.concat([Buffer.from('GIF89a'), nodeCrypto.randomBytes(100)]);
const WEBP = () => Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 0, 0, 0]), Buffer.from('WEBPVP8 '), nodeCrypto.randomBytes(100)]);
const DRIVE = 'https://lh3.googleusercontent.com/d/1AbCdEfGhIjKlMnOpQrStUv';

(async () => {
  const A = await signup('lothar', 'pass-lothar-1');
  const B = await signup('elena', 'pass-elena-1');
  const ta = A.token, tb = B.token;

  // ── 시작 정보 ──
  const boot = await call('apiBootstrap', ta, {});
  check('시작 정보에 사진 설정(최대 4장, R2 연결됨, 도우미 없으면 R2)', boot.media && boot.media.max === 4 && boot.media.r2 === true && boot.media.drive === false && boot.media.store === 'r2', boot.media);

  // ── R2 올리기 ──
  const up1 = await upload(ta, PNG());
  check('PNG 올리기 → r2: 주소', up1.ok && /^r2:m\/1\/[A-Za-z0-9_-]{22}\.png$/.test(up1.value.u), up1);
  const up2 = await upload(ta, JPG(), '', 'image/jpeg');
  const up3 = await upload(ta, GIF(), '', 'image/gif');
  const up4 = await upload(ta, WEBP(), '', 'image/webp');
  check('JPG·GIF·WEBP도 확장자대로', /\.jpg$/.test(up2.value.u) && /\.gif$/.test(up3.value.u) && /\.webp$/.test(up4.value.u), [up2, up3, up4]);
  const bad = await upload(ta, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), '', 'image/svg+xml');
  check('사진이 아닌 파일(SVG)은 거절', !bad.ok && /jpg, png, webp, gif/.test(bad.error), bad);
  const big = await upload(ta, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(4 * 1024 * 1024 + 10)]), '', 'image/jpeg');
  check('4MB 넘는 사진은 거절', !big.ok && /4MB/.test(big.error), big);
  const noTok = await upload('x'.repeat(40), PNG());
  check('로그인 없이 올리기 막힘', !noTok.ok, noTok);

  // ── 보기 ──
  const key1 = up1.value.u.slice(3);
  const g = await fetch(BASE + '/media/' + key1);
  const gb = Buffer.from(await g.arrayBuffer());
  check('GET /media/… 로 받은 내용이 올린 그대로, 종류·캐시 머리', g.status === 200 && g.headers.get('content-type') === 'image/png' && /immutable/.test(g.headers.get('cache-control')) && gb[0] === 0x89 && gb.length === 208, [g.status, g.headers.get('content-type'), gb.length]);
  const etag = g.headers.get('etag');
  const g304 = await fetch(BASE + '/media/' + key1, { headers: { 'If-None-Match': etag } });
  check('같은 ETag로 다시 물으면 304', g304.status === 304, g304.status);
  check('없는 이름은 404, 이상한 경로도 404', (await fetch(BASE + '/media/m/1/aaaaaaaaaaaaaaaaaaaaaa.png')).status === 404 && (await fetch(BASE + '/media/m/../../x')).status === 404);

  // ── 글쓰기 ──
  const m4 = [up1.value, up2.value, up3.value, up4.value].map((v, i) => ({ u: v.u, w: 100 + i, h: 80, a: '설명 ' + i }));
  const p1 = await call('apiCreatePost', ta, '사진 네 장', 0, 0, '', m4);
  check('사진 4장 글: 돌려준 글에 사진 목록(크기·설명 포함)', p1.media && p1.media.length === 4 && p1.media[0].w === 100 && p1.media[2].a === '설명 2', p1.media);
  const tl = await call('apiTimeline', tb, 0);
  const seen = tl.posts.find(p => p.id === p1.id);
  check('상대 타임라인에도 사진 목록', seen && seen.media && seen.media.length === 4 && seen.media[3].u === up4.value.u, seen);
  const up5 = await upload(ta, PNG());
  check('5장은 거절', /4장까지/.test(await fails('apiCreatePost', ta, '다섯', 0, 0, '', m4.concat([{ u: up5.value.u }]))));
  check('이미 다른 글에 붙은 사진은 다시 못 붙임', /이미지를 제거하고 다시/.test(await fails('apiCreatePost', ta, '재사용', 0, 0, '', [{ u: up1.value.u }])));
  check('이상한 주소는 거절', /주소가 올바르지/.test(await fails('apiCreatePost', ta, 'x', 0, 0, '', [{ u: 'https://evil.example/x.png' }])));
  const upB = await upload(tb, PNG());
  check('남이 올린 R2 사진은 못 붙임', /이미지를 제거하고 다시/.test(await fails('apiCreatePost', ta, '남의 사진', 0, 0, '', [{ u: upB.value.u }])));
  const onlyPic = await call('apiCreatePost', ta, '', 0, 0, '', [{ u: up5.value.u, w: 10, h: 10 }]);
  check('글 없이 사진만 올리기', onlyPic.content === '' && onlyPic.media.length === 1, onlyPic);
  check('글도 사진도 없으면 거절', /내용을 입력/.test(await fails('apiCreatePost', ta, '  ', 0, 0, '', [])));
  const drv = await call('apiCreatePost', tb, '드라이브 사진', p1.id, 0, '', [{ u: DRIVE, w: 640, h: 480 }]);
  check('드라이브 사진 주소는 그대로 받음(답글)', drv.media && drv.media[0].u === DRIVE && drv.replyToId === p1.id, drv);
  const old = await call('apiCreatePost', ta, '사진 목록 없이 쓰는 예전 방식', 0, 0, '');
  check('사진 인자 없이도 예전처럼 글쓰기', old && !old.media, old);

  // ── 고치기 ──
  const e1 = await call('apiEditPost', ta, p1.id, '사진 두 장으로', '', [m4[0], m4[2]]);
  check('고치기: 사진 두 장만 남김', e1.media.length === 2 && e1.media[1].u === up3.value.u, e1.media);
  check('뺀 사진(R2)은 파일까지 지워짐', (await fetch(BASE + '/media/' + up2.value.u.slice(3))).status === 404 && (await fetch(BASE + '/media/' + up4.value.u.slice(3))).status === 404);
  check('남은 사진은 그대로 보임', (await fetch(BASE + '/media/' + key1)).status === 200);
  const e2 = await call('apiEditPost', ta, p1.id, '글만 고침', '');
  check('사진 목록을 안 보내면 사진은 그대로', e2.media && e2.media.length === 2, e2.media);
  const up6 = await upload(ta, JPG(), '', 'image/jpeg');
  const e3 = await call('apiEditPost', ta, p1.id, '한 장 더', '', [m4[0], m4[2], { u: up6.value.u }]);
  check('고치면서 새 사진 더하기', e3.media.length === 3 && e3.media[2].u === up6.value.u, e3.media);
  check('남의 글은 못 고침', /내 글만/.test(await fails('apiEditPost', tb, p1.id, 'x', '', [])));
  check('사진만 있던 글에서 사진을 다 빼고 글도 없으면 거절', /내용을 입력/.test(await fails('apiEditPost', ta, onlyPic.id, '', '', [])));

  // ── 지우기 ──
  await call('apiDeletePost', ta, p1.id);
  check('글을 지우면 붙은 R2 사진도 지워짐', (await fetch(BASE + '/media/' + key1)).status === 404 && (await fetch(BASE + '/media/' + up6.value.u.slice(3))).status === 404);
  const th = await call('apiThread', ta, drv.id);
  const gone = th.posts.find(p => p.id === p1.id);
  check('지운 글 자리(답글이 남은 타래)에는 사진이 없음', gone && gone.deleted && !gone.media, gone);

  // ── 공개 링크 ──
  const pubp = await call('apiSetPublic', tb, drv.id, true);
  const pv = await call('apiPublicPost', drv.id + '-' + pubp.pubKey);
  check('공개 링크 글에도 사진', pv.post.media && pv.post.media[0].u === DRIVE, pv.post);

  // ── 내보내기 ──
  const ex = await call('apiExportPage', ta, null);
  const exd = ex.posts.find(p => p.id === drv.id);
  check('내보내기(나눠 받기)에 사진 목록', exd && exd.media && exd.media[0].w === 640, exd);

  // ── 내보내기용 드라이브 이미지 받아 오기(서버가 대신) ──
  const px = (body) => fetch(BASE + '/media/proxy', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  check('받아 오기: 구글 이미지 주소가 아니면 거절(400)', (await px({ token: ta, url: 'https://evil.example/a.png' })).status === 400 && (await px({ token: ta, url: 'http://127.0.0.1:8787/' })).status === 400);
  check('받아 오기: 로그인 없이는 거절(401)', (await px({ token: 'x'.repeat(40), url: DRIVE })).status === 401);
  const pr = await px({ token: ta, url: DRIVE });
  check('받아 오기: 구글에 닿지 못하면 502(화면은 원래 주소로 남김)', pr.status === 502 || pr.status === 200, pr.status);

  // ── 저장 위치 ──
  const mi = await call('apiMediaInfo', ta);
  check('저장 위치 기본값은 드라이브(도우미가 없으니 실제는 R2)', mi.pref === 'drive' && mi.store === 'r2', mi);
  const ms = await call('apiSetMediaStore', ta, 'r2');
  check('R2로 바꾸기', ms.pref === 'r2' && ms.store === 'r2', ms);
  check('도우미 없이 드라이브 허가증은 안내 문구', /구글 도우미/.test(await fails('apiMediaTickets', ta, 2, 'post')));

  // ── 마스토돈 가져오기 ──
  const actor = 'https://social.example/users/lothar';
  const uris = [1, 2, 3].map(i => actor + '/statuses/' + i);
  const pend = await call('apiImportPending', ta, uris);
  check('가져올 글 확인: 처음엔 모두', pend.pending.length === 3, pend);
  const iu1 = await upload(ta, PNG(), 'import');
  const iu2 = await upload(ta, JPG(), 'import', 'image/jpeg');
  const chunk = [
    { uri: uris[0], createdAt: Date.parse('2025-01-01T00:00:00Z'), content: '가져온 글 하나', media: [{ u: iu1.value.u, w: 50, h: 40, a: '마스토돈 설명' }] },
    { uri: uris[1], createdAt: Date.parse('2025-01-02T00:00:00Z'), content: '', media: [{ u: iu2.value.u }] },
    { uri: uris[2], createdAt: Date.parse('2025-01-03T00:00:00Z'), content: '남의 사진을 끼움', media: [{ u: upB.value.u }] },
  ];
  const ir = await call('apiImportMastodon', ta, { actorUri: actor }, chunk);
  check('가져오기: 3개 들어감', ir.added === 3, ir);
  const ar = await call('apiArchive', ta, 0, 'asc', 'all');
  const ids = ar.threads.map(t => t.post);
  check('가져온 글에 사진(설명 포함), 사진만 있는 글도', ids[0].media && ids[0].media[0].a === '마스토돈 설명' && ids[1].content === '' && ids[1].media.length === 1, ids);
  check('남의 R2 사진은 빼고 글만 가져옴', ids[2] && !ids[2].media && ids[2].content === '남의 사진을 끼움', ids[2]);
  const pend2 = await call('apiImportPending', ta, uris.concat([actor + '/statuses/9']));
  check('가져온 뒤에는 새 주소만 남음', pend2.pending.length === 1 && /\/9$/.test(pend2.pending[0]), pend2);
  const cl = await call('apiClearMyImport', ta);
  check('내가 가져온 글 지우기 → R2 사진도 지워짐', cl.cleared === 3 && (await fetch(BASE + '/media/' + iu1.value.u.slice(3))).status === 404, cl);
  const pend3 = await call('apiImportPending', ta, uris);
  check('비운 글은 다시 가져올 수 있는 글로 셈', pend3.pending.length === 3, pend3);
  const iu3 = await upload(ta, PNG(), 'import');
  const ir2 = await call('apiImportMastodon', ta, { actorUri: actor }, [{ uri: uris[0], createdAt: chunk[0].createdAt, content: '되살림', media: [{ u: iu3.value.u }] }]);
  const ar2 = await call('apiArchive', ta, 0, 'asc', 'all');
  check('되살린 글에 새 사진', ir2.added === 1 && ar2.threads[0].post.media && ar2.threads[0].post.media[0].u === iu3.value.u, ar2.threads[0]);

  // ── 하루 정리(글에 붙지 않은 사진) ──
  const orphan = await upload(ta, PNG());
  const kept = await upload(ta, PNG());
  await call('apiCreatePost', ta, '붙은 사진', 0, 0, '', [{ u: kept.value.u }]);
  // 시험: 하루 전에 올린 것처럼 시각을 앞당길 수 없으니, 정리 함수가 '하루 안 된 것'은 남기는지만 봅니다
  await fetch(BASE + '/__scheduled?cron=23+18+*+*+*');
  await new Promise(r => setTimeout(r, 1500));
  check('하루가 안 된 사진은 정리에서 남김', (await fetch(BASE + '/media/' + orphan.value.u.slice(3))).status === 200);
  check('글에 붙은 사진도 그대로', (await fetch(BASE + '/media/' + kept.value.u.slice(3))).status === 200);
  // 하루 지난 것처럼 올린 시각을 바꾸고 다시 돌리면 붙지 않은 사진만 지워집니다
  execSync('npx wrangler d1 execute DB --local -c .wrangler-r2.toml --command "UPDATE media_files SET created_at = 1000"', { cwd: '/home/claude/rp-cf/worker', stdio: 'ignore' });
  await fetch(BASE + '/__scheduled?cron=23+18+*+*+*');
  await new Promise(r => setTimeout(r, 1500));
  check('하루 지난, 글에 붙지 않은 사진은 정리됨', (await fetch(BASE + '/media/' + orphan.value.u.slice(3))).status === 404);
  check('하루 지났어도 글에 붙은 사진은 남음', (await fetch(BASE + '/media/' + kept.value.u.slice(3))).status === 200);

  // ── 바뀐 것 받기(실시간 동기화) ──
  const boot2 = await call('apiBootstrap', tb, {});
  const up7 = await upload(ta, PNG());
  const np = await call('apiCreatePost', ta, '새 사진 글', 0, 0, '', [{ u: up7.value.u, w: 3, h: 4 }]);
  const poll = await call('apiPoll', tb, boot2.lastId, boot2.rev, false, boot2.themeV, true);
  const pp = (poll.posts || []).find(p => p.id === np.id);
  check('상대의 동기화(poll)에도 사진 목록', pp && pp.media && pp.media[0].w === 3, poll);

  const fail = results.filter(x => !x).length;
  console.log(`\n${results.length - fail}/${results.length} 통과`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
