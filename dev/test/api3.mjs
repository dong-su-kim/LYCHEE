// 3단계: 마스토돈 가져오기·타래 잇기(시트 버전 Code.gs와 결과 비교)·보관함·지우기·되살리기,
// 구글 도우미(실제 도우미.gs를 흉내 환경에서 웹 앱처럼 띄움): 연결·사진·파일·통째 백업,
// 내보내기(나눠 받기), 암호화 키 보기(저절로 만든 키)
import fs from 'fs';
import vm from 'vm';
import http from 'http';
import path from 'path';
import nodeCrypto, { webcrypto as wc } from 'crypto';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const H = '/home/claude/rp-sns/harness';
const G = '/home/claude/rp-cf/worker/google';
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
async function login(handle, pw) {
  const s = await call('apiLoginSalt', { handle });
  const form = { handle, proof: pbkdf2(pw, s.salt, s.it) };
  if (s.upgrade) { const salt = b64(wc.getRandomValues(new Uint8Array(16))); form.next = { salt, it: 600000, proof: pbkdf2(pw, salt, 600000) }; }
  return call('apiLogin', form);
}

function gasContext(files) {
  const ctx = vm.createContext({ console, TextEncoder, crypto: wc, Buffer, setTimeout, BigInt });
  vm.runInContext(fs.readFileSync(path.join(H, 'mock-gas.js'), 'utf8'), ctx);
  // 흉내 환경에 없는 Utilities 두 가지(도우미가 씀)
  vm.runInContext(`Utilities.computeHmacSha256Signature = function (v, k) { return __hmac(String(v), String(k)); };
    Utilities.base64EncodeWebSafe = function (b) { return __b64ws(b); };`, Object.assign(ctx, {
    __hmac: (v, k) => Array.from(nodeCrypto.createHmac('sha256', Buffer.from(k, 'utf8')).update(Buffer.from(v, 'utf8')).digest()).map(x => (x > 127 ? x - 256 : x)),
    __b64ws: b => Buffer.from(Array.from(b).map(x => x & 255)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
  }));
  // 시험용 가입 코드(예시값 change-me는 이제 가입이 막힘)
  files.forEach(f => vm.runInContext(fs.readFileSync(f, 'utf8').replace("INVITE_CODE: 'change-me'", "INVITE_CODE: 'lychee-test-invite-2026'"), ctx, { filename: path.basename(f) }));
  return ctx;
}

// ── 1. 같은 마스토돈 기록을 시트 버전(Code.gs, 흉내 환경)에도 넣어 결과를 비교합니다 ──
const S = gasContext(['/home/claude/rp-sns/src/Code.gs']);
const resetSnap = vm.runInContext('(function () { PROPS_SNAP_ = null; })', S);
const gas = (fn, ...a) => { resetSnap(); return S[fn](...a); };
S.__MOCK.activeEmail = S.__MOCK.owner; gas('setup'); S.__MOCK.activeEmail = '';
const sA = gas('apiSignup', { handle: 'lothar', password: 'old-pass-1', invite: 'lychee-test-invite-2026' }).token;
const sB = gas('apiSignup', { handle: 'elena', password: 'old-pass-2', invite: 'lychee-test-invite-2026' }).token;
const L = 'https://rp.social/users/lothar', E = 'https://rp.social/users/elena';
const LCHUNK = [
  { uri: L + '/statuses/1', createdAt: 1700000000000, content: '마스토돈 옛 장면', replyUri: '', mentions: [], visibility: 'public' },
  { uri: L + '/statuses/2', createdAt: 1700000100000, content: '이어진 장면', replyUri: E + '/statuses/9', mentions: [E], visibility: 'public' },
  { uri: L + '/statuses/3', createdAt: 1700000300000, content: '따로 쓴 혼잣말', replyUri: '', mentions: [], visibility: 'public' },
];
const ECHUNK = [{ uri: E + '/statuses/9', createdAt: 1700000050000, content: '엘레나의 답', replyUri: L + '/statuses/1', mentions: [L], visibility: 'unlisted' }];
gas('apiImportMastodon', sA, { actorUri: L }, LCHUNK);
gas('apiImportMastodon', sB, { actorUri: E }, ECHUNK);
const gasFin = gas('apiImportFinish', sA);
const gasArch = gas('apiArchive', sA, 0, 'asc', 'all', null);

// ── 2. 구글 도우미(실제 도우미.gs)를 웹 앱처럼 띄우기 ──
const HX = gasContext([path.join(G, 'helper/도우미.gs')]);
const helperSecret = HX.setup();
const helper = http.createServer((req, res) => {
  const ch = [];
  req.on('data', c => ch.push(c));
  req.on('end', () => {
    const out = HX.doPost({ postData: { contents: Buffer.concat(ch).toString() } });
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(out.getContent());
  });
}).listen(9911, '127.0.0.1');
const HELPER = 'http://127.0.0.1:9911/exec';

// ── 3. 새 서버: 가입, 글, 같은 마스토돈 기록 가져오기 ──
async function signup(handle, pw) {
  const salt = b64(wc.getRandomValues(new Uint8Array(16)));
  return (await call('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: pbkdf2(pw, salt, 600000) })).token;
}
const gA = await signup('lothar', 'old-pass-1');
const gB = await signup('elena', 'old-pass-2');
const p1 = await call('apiCreatePost', gA, '사이트 첫 글', 0, 0, '');
const ia = await call('apiImportMastodon', gA, { actorUri: L }, LCHUNK);
const ib = await call('apiImportMastodon', gB, { actorUri: E }, ECHUNK);
check('가져오기(두 사람)', ia.added === 3 && ib.added === 1, [ia, ib]);
const cfFin = await call('apiImportFinish', gB);
check('타래 잇기 결과가 시트 버전과 같음', cfFin.posts === gasFin.posts && cfFin.threads === gasFin.threads && cfFin.linked === gasFin.linked, { cf: cfFin, gas: gasFin });
const arch = await call('apiArchive', gA, 0, 'asc', 'all', null);
check('보관함 묶음이 시트 버전과 같음', arch.total === gasArch.total && arch.posts === gasArch.posts &&
  arch.threads.map(t => t.count + ':' + t.post.content).join() === gasArch.threads.map(t => t.count + ':' + t.post.content).join(),
{ cf: arch.threads.map(t => [t.count, t.post.content]), gas: gasArch.threads.map(t => [t.count, t.post.content]) });
const archShared = await call('apiArchive', gA, 0, 'asc', 'auto', null);
check('두 사람 모두 가져왔으면 함께 쓴 타래만(auto)', archShared.filter === 'shared' && archShared.total === 1 && archShared.importers === 2, archShared);
const tid0 = arch.threads[0].rootId;
const r0 = await call('apiCreatePost', gB, '사이트에서 이어 씀', (await call('apiThread', gA, tid0)).posts.slice(-1)[0].id, 0, '');
check('보관함 타래에 사이트에서 이어 쓰기', r0.rootId === tid0, r0);
const p5 = await call('apiCreatePost', gA, '두 번째 사이트 글', 0, 0, '');
check('사이트 글 번호는 가져온 글과 따로', p1.id === 1 && p5.id === 3 && tid0 > 1000000, [p1.id, p5.id, tid0]);

// ── 5. 암호화 키 보기 ──
const salt = await call('apiLoginSalt', { handle: 'lothar' });
check('키 보기: 비밀번호 틀리면 안 됨', /맞지 않습니다/.test(await fails('apiShowKey', gA, pbkdf2('x', salt.salt, salt.it))));
const key = await call('apiShowKey', gA, pbkdf2('old-pass-1', salt.salt, salt.it));
check('키 보기: 저절로 만든 32바이트 키', Buffer.from(key.key, 'base64').length === 32 && key.fromEnv === false, key);

// ── 6. 구글 도우미 ──
check('도우미 없이는 사진 허가증 안 줌', /도우미/.test(await fails('apiHelperTicket', gA, 'image', { kind: 'avatar' })));
check('도우미 연결(실제 도우미.gs)', (await call('apiSetHelper', gA, HELPER, helperSecret)).connected);
const t1 = await call('apiHelperTicket', gA, 'image', { kind: 'avatar' });
const png = 'data:image/png;base64,' + fs.readFileSync(path.join(H, 'fixtures/logo.png')).toString('base64');
const up = await fetch(t1.url, { method: 'POST', body: JSON.stringify({ kind: t1.kind, ts: t1.ts, data: t1.data, sig: t1.sig, image: png }) }).then(r => r.json());
check('사진: 브라우저 → 도우미로 바로(서버는 허가증만)', up.ok && /^https:\/\/lh3\.googleusercontent\.com\/d\/f\d+$/.test(up.value), up);
const saved = Object.values(HX.__MOCK.files).find(f => /^avatar_lothar_/.test(f.name || ''));
check('사진이 드라이브 이미지 폴더에, 링크 공개', saved && saved.sharing && saved.sharing[0] === 'ANYONE_WITH_LINK');
const again = await fetch(t1.url, { method: 'POST', body: JSON.stringify({ kind: t1.kind, ts: t1.ts, data: t1.data, sig: t1.sig, image: png }) }).then(r => r.json());
check('같은 허가증은 두 번 못 씀', !again.ok && /이미 쓴/.test(again.error));
const forged = await fetch(t1.url, { method: 'POST', body: JSON.stringify({ kind: 'image', ts: Date.now(), data: t1.data, sig: t1.sig, image: png }) }).then(r => r.json());
check('서명을 흉내 내면 거절', !forged.ok && /서명/.test(forged.error));
const t2 = await call('apiHelperTicket', gA, 'file', {});
const fsave = await fetch(t2.url, { method: 'POST', body: JSON.stringify({ kind: t2.kind, ts: t2.ts, data: t2.data, sig: t2.sig, name: '타래 기록.txt', content: '기록', mime: 'text/plain' }) }).then(r => r.json());
check('백업 파일을 드라이브에', fsave.ok && fsave.value.name === '타래 기록.txt');
const bk = await call('apiDriveBackup', gA);
const bkFile = Object.values(HX.__MOCK.files).find(f => f.name === bk.name);
const bkJson = bkFile ? JSON.parse(bkFile.content) : {};
check('통째 백업(암호문 그대로, 키·로그인 기록 없음)', bkJson.format === 'rp-d1-backup' && bkJson.tables.posts.length === 7 && !('sessions' in bkJson.tables) &&
  !JSON.stringify(bkJson).includes(key.key) && bkJson.tables.posts.some(p => /^enc1:/.test(p.content)), Object.keys(bkJson.tables || {}));
check('1분 안에 또 백업은 막힘', /너무 많습니다/.test(await fails('apiDriveBackup', gA)));
const info = await call('apiSetAutoBackup', gA, true);
check('매일 자동 백업 켜기', info.auto === true && info.helper === true && info.last && info.last.name === bk.name);

// ── 7. 새 서버에서 마스토돈 가져오기 ──
const r1 = await call('apiImportMastodon', gB, { actorUri: E }, [
  { uri: E + '/statuses/9', createdAt: 1700000050000, content: '엘레나의 답', replyUri: L + '/statuses/1', mentions: [L], visibility: 'unlisted' },
  { uri: E + '/statuses/10', createdAt: 1700000200000, content: '엘레나가 이어 씀', replyUri: L + '/statuses/2', mentions: [L], visibility: 'public', cw: '조금 슬픔' },
  { uri: E + '/statuses/10', createdAt: 1700000200000, content: '중복', replyUri: '', mentions: [], visibility: 'public' },
  { uri: 'not a url', createdAt: 1, content: 'x' },
]);
check('가져오기: 새 글만 넣고 이미 있던 글·중복·잘못된 글은 건너뜀', r1.added === 1 && r1.skipped === 3, r1);
check('남의 마스토돈 계정은 못 가져옴', /이미 @lothar/.test(await fails('apiImportMastodon', gB, { actorUri: L }, [])));
const fin2 = await call('apiImportFinish', gB);
check('타래 다시 잇기', fin2.posts === 5 && fin2.threads === 2 && fin2.linked === 3, fin2);
const tid = tid0;
const ath = await call('apiThread', gA, tid);
const last = ath.posts.find(p => p.content === '엘레나가 이어 씀') || {};
check('새로 가져온 글이 원래 답글 자리에(멘션도)', last.content === '엘레나가 이어 씀' && last.cw === '조금 슬픔' && last.replyToId === ath.posts.find(p => p.content === '이어진 장면').id && last.mentions.join() === '1' && last.imported && last.sourceUri === E + '/statuses/10', last);
const cl = await call('apiClearMyImport', gB);
check('내가 가져온 글 지우기', cl.cleared === 2 && cl.left === 5, cl);
const re = await call('apiImportMastodon', gB, { actorUri: E }, [{ uri: E + '/statuses/10', createdAt: 1700000200000, content: '되살린 글', replyUri: L + '/statuses/2', mentions: [], visibility: 'public' }]);
await call('apiImportFinish', gB);
const ath2 = await call('apiThread', gA, tid);
check('다시 가져오면 같은 번호로 되살아남', re.added === 1 && ath2.posts.find(p => p.id === last.id).content === '되살린 글');

// ── 8. 내보내기(나눠 받기) ──
let cur = null, pages = 0, all = [];
let first = null;
do {
  const pg = await call('apiExportPage', gA, cur);
  if (!first) first = pg;
  all = all.concat(pg.posts);
  cur = pg.next;
  pages++;
} while (cur && pages < 20);
check('내보내기: 사람·모든 글(지운 글 빼고, 시간순)', first.users.length === 2 && first.aus.length === 0 && first.site && all.length === 7 &&
  all.every((p, i) => !i || all[i - 1].createdAt <= p.createdAt) && all.every(p => !p.deleted), all.length);

helper.close();
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
