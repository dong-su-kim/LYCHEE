// 3단계: 마스토돈 가져오기·타래 잇기(시트 버전 Code.gs와 결과 비교)·보관함·지우기·되살리기,
// 구글 도우미(실제 도우미.gs를 흉내 환경에서 웹 앱처럼 띄움): 연결·사진·파일·통째 백업,
// 내보내기(나눠 받기), 암호화 키 보기(저절로 만든 키)
import fs from 'fs';
import vm from 'vm';
import http from 'http';
import path from 'path';
import zlib from 'zlib';
import nodeCrypto, { webcrypto as wc } from 'crypto';
/** n×n 투명 PNG(시험용) */
function pngBlank(n) {
  const crcT = []; for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[i] = c >>> 0; }
  const crc = b => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const cr = Buffer.alloc(4); cr.writeUInt32BE(crc(td)); return Buffer.concat([len, td, cr]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(n, 0); ihdr.writeUInt32BE(n, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((n * 4 + 1) * n);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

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
const OLD_HELPER = { on: false };
const sigOf = (kind, ts, data) => nodeCrypto.createHmac('sha256', Buffer.from(helperSecret, 'utf8')).update('rp-helper|' + kind + '|' + ts + '|' + data).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const bkFileId = () => Object.values(HX.__MOCK.files).find(f => /\.json\.gz$/.test(f.name || '')).id;
const helperSecret = HX.setup();
const helper = http.createServer((req, res) => {
  const ch = [];
  req.on('data', c => ch.push(c));
  req.on('end', () => {
    const body = Buffer.concat(ch).toString();
    let text = HX.doPost({ postData: { contents: body } }).getContent();
    // 예전 도우미 흉내: ping에 판 번호가 없음
    if (OLD_HELPER.on && JSON.parse(body).kind === 'ping') { const j = JSON.parse(text); delete j.value.v; text = JSON.stringify(j); }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(text);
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
// 로고로 만든 아이콘은 백업에서 뺌(복원 뒤 화면이 다시 만듦)
await call('apiSaveTheme', gA, { logoUrl: 'https://logo.test/bk.png' });
const pngOf = n => 'data:image/png;base64,' + pngBlank(n).toString('base64');
await call('apiSetBrandIcons', gA, { logo: 'https://logo.test/bk.png', bg: '#f7f1f0', icons: { 'any-192': pngOf(192), 'any-512': pngOf(512), 'maskable-512': pngOf(512), 'apple-180': pngOf(180) } });
check('백업 전: 아이콘을 맡겨 둠', !!(await call('apiPublic')).theme.icons);
const bk = await call('apiDriveBackup', gA);
// 백업 묶음 읽기: '… 수동 1.json.gz', '… 수동 2.json.gz' … 를 풀어 표별 목록을 이어 붙입니다
const readSet = name => {
  const stem = name.replace(/(?: \d+)?\.json(?:\.gz)?$/, '');
  const parts = Object.values(HX.__MOCK.files).filter(f => !f.trashed && (f.name === stem + '.json.gz' || new RegExp('^' + stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' \\d+\\.json\\.gz$').test(f.name || '')))
    .map(f => JSON.parse(zlib.gunzipSync(Buffer.from(Array.from(f.content, x => x & 255))).toString('utf8'))).sort((a, b) => a.part - b.part);
  const tables = {};
  parts.forEach(p => Object.keys(p.tables).forEach(t => { tables[t] = (tables[t] || []).concat(p.tables[t]); }));
  return { parts, tables };
};
const bkSet = readSet(bk.name);
const bkJson = { format: bkSet.parts[0] && bkSet.parts[0].format, tables: bkSet.tables };
check('통째 백업(암호문 그대로, 키·로그인 기록 없음)', bkJson.format === 'rp-d1-backup' && bkJson.tables.posts.length === 7 && !('sessions' in bkJson.tables) &&
  !JSON.stringify(bkJson).includes(key.key) && bkJson.tables.posts.some(p => /^enc1:/.test(p.content)), Object.keys(bkJson.tables || {}));
check('gzip으로 압축해 .json.gz, 크면 여러 파일(파일마다 그대로 읽을 수 있는 JSON)', /수동 1\.json\.gz$/.test(bk.name) && bk.parts > 1 && bkSet.parts.length === bk.parts &&
  bkSet.parts.every((p, i) => p.v === 2 && p.part === i + 1 && p.last === (i === bk.parts - 1)), { name: bk.name, parts: bk.parts, got: bkSet.parts.map(p => [p.part, p.last]) });
const bkMeta = bkJson.tables.meta || [];
const bkTheme = JSON.parse((bkMeta.find(r => r.k === 'theme') || {}).v || '{}');
check('로고로 만든 아이콘은 백업에서 뺌(그림·아이콘 정보)', bkMeta.length > 0 && !bkMeta.some(r => /^brand_icon:/.test(r.k)) && bkTheme.logoUrl === 'https://logo.test/bk.png' && !('icons' in bkTheme), bkMeta.map(r => r.k));
const ids = bkJson.tables.posts.map(p => p.id);
check('나눠 읽어도 빠지거나 겹친 행 없음(rowid 순서)', new Set(ids).size === ids.length && ids.join() === ids.slice().sort((a, b) => a - b).join() && !bkJson.tables.posts.some(p => '_r' in p), ids);
check('1분 안에 또 백업은 막힘', /너무 많습니다/.test(await fails('apiDriveBackup', gA)));
const info = await call('apiSetAutoBackup', gA, true);
check('매일 자동 백업 켜기', info.auto === true && info.helper === true && info.last && info.last.name === bk.name && info.last.parts === bk.parts);
// 자동 백업: 지난 백업 16묶음이 있다고 치고 하루 작업을 돌리면 최근 14묶음만 남김(수동 백업은 그대로)
const bfolder = Object.values(HX.__MOCK.files).find(f => /\.json\.gz$/.test(f.name || '')).folderId;
const autoSets = () => {
  const g = new Set();
  Object.values(HX.__MOCK.files).forEach(f => { const m = !f.trashed && f.folderId === bfolder && String(f.name || '').match(/^(리치 백업 .* 자동)(?: \d+)?\.json(?:\.gz)?$/); if (m) g.add(m[1]); });
  return g;
};
const oldDay = Date.now() - 864e5 * 40;
for (let i = 0; i < 16; i++) {
  const f = HX.DriveApp.getFolderById(bfolder).createFile(HX.Utilities.newBlob('{}', 'application/json', `리치 백업 2026-10-${String(i + 1).padStart(2, '0')} 0323 자동.json`));
  f.created = new Date(oldDay + i * 864e5);
}
const other = HX.DriveApp.getFolderById(bfolder).createFile(HX.Utilities.newBlob('{}', 'application/json', '다른 사이트 백업 2026-10-01 0323 자동.json'));
other.created = new Date(oldDay - 864e5);
await fetch(BASE + '/__scheduled?cron=23+18+*+*+*');
for (let i = 0; i < 60 && autoSets().size !== 14; i++) await new Promise(r => setTimeout(r, 500));
const sets = Array.from(autoSets());
check('자동 백업은 최근 14묶음만(오래된 것은 휴지통으로)', sets.length === 14 && sets.some(n => /2026-10-16/.test(n)) && !sets.some(n => /2026-10-0[1-3] /.test(n)) &&
  HX.__MOCK.files[Object.keys(HX.__MOCK.files).find(k => (HX.__MOCK.files[k].name || '') === '리치 백업 2026-10-01 0323 자동.json')].trashed, sets.sort());
check('이름이 다른 사이트의 백업과 수동 백업은 건드리지 않음', !other.trashed && readSet(bk.name).parts.length === bk.parts);
// 예전 도우미(1판)면 압축하지 않은 .json으로, 정리 요청 없이
OLD_HELPER.on = true;
const before = new Set(Object.values(HX.__MOCK.files));
const trashedBefore = Object.values(HX.__MOCK.files).filter(f => f.trashed).length;
await fetch(BASE + '/__scheduled?cron=23+18+*+*+*');
let fresh = [];
for (let i = 0; i < 60 && !fresh.some(f => /자동(?: \d+)?\.json$/.test(f.name || '')); i++) { await new Promise(r => setTimeout(r, 500)); fresh = Object.values(HX.__MOCK.files).filter(f => !before.has(f)); }
OLD_HELPER.on = false;
const plain = fresh.filter(f => /자동(?: \d+)?\.json$/.test(f.name || ''));
check('예전 도우미면 .json(압축 없이)으로 저장', plain.length >= 1 && plain.every(f => JSON.parse(f.content).format === 'rp-d1-backup') &&
  Object.values(HX.__MOCK.files).filter(f => f.trashed).length === trashedBefore, [plain.map(f => f.name), trashedBefore]);

// ── 6b. 드라이브 글 이미지: 영수증으로 기록 → 글 삭제·사진 빼기·쓰다 만 업로드는 링크 공개를 끄고 휴지통으로 ──
const upPost = async (tok, purpose = 'post') => {
  const t = (await call('apiMediaTickets', tok, 1, purpose)).tickets[0];
  return fetch(t.url, { method: 'POST', body: JSON.stringify({ kind: t.kind, ts: t.ts, data: t.data, sig: t.sig, image: png }) }).then(r => r.json());
};
const fileOf = u => HX.__MOCK.files[u.split('/d/')[1]];
const u1 = await upPost(gA);
check('글 이미지: 주소(value)와 영수증', u1.ok && /^https:\/\/lh3\.googleusercontent\.com\/d\/f\d+$/.test(u1.value) && typeof u1.receipt === 'string' && /^post_lothar_/.test(fileOf(u1.value).name), u1);
check('남의 영수증·흉내 낸 영수증은 기록 안 됨', (await call('apiMediaRegister', gB, [{ u: u1.value, rc: u1.receipt }])).n === 0 &&
  (await call('apiMediaRegister', gA, [{ u: u1.value, rc: u1.receipt.slice(0, -2) + 'xx' }])).n === 0);
check('내 영수증은 기록', (await call('apiMediaRegister', gA, [{ u: u1.value, rc: u1.receipt }])).n === 1);
const u2 = await upPost(gA);
await call('apiMediaRegister', gA, [{ u: u2.value, rc: u2.receipt }]);
const mp = await call('apiCreatePost', gA, '사진 두 장', 0, 0, '', [{ u: u1.value, w: 10, h: 10 }, { u: u2.value, w: 10, h: 10 }]);
check('상대는 내 기록된 사진을 자기 글에 못 붙임', /업로드한 이미지를 찾지 못했습니다/.test(await fails('apiCreatePost', gB, '남의 사진', 0, 0, '', [{ u: u1.value }])));
await call('apiEditPost', gA, mp.id, '사진 한 장만', '', [{ u: u1.value, w: 10, h: 10 }]);
const waitFor = async f => { for (let i = 0; i < 40 && !f(); i++) await new Promise(r => setTimeout(r, 250)); return f(); };
check('사진을 빼면: 링크 공개를 끄고 휴지통으로', await waitFor(() => fileOf(u2.value).trashed) && fileOf(u2.value).sharing[0] === 'PRIVATE' && !fileOf(u1.value).trashed);
await call('apiDeletePost', gA, mp.id);
check('글을 지우면 남은 사진도', await waitFor(() => fileOf(u1.value).trashed) && fileOf(u1.value).sharing[0] === 'PRIVATE');
// 기록이 없는 드라이브 사진(예전 도우미·예전 글)은 건드리지 않음
const u3 = await upPost(gA);
const lp = await call('apiCreatePost', gA, '기록 없는 사진', 0, 0, '', [{ u: u3.value }]);
await call('apiDeletePost', gA, lp.id);
await new Promise(r => setTimeout(r, 1500));
check('기록 없는 사진은 그대로', !fileOf(u3.value).trashed && fileOf(u3.value).sharing[0] === 'ANYONE_WITH_LINK');
// 프로필 사진(avatar_)은 기록하지 않음(다른 화면·플러그인에서도 쓸 수 있어서)
check('프로필 사진은 영수증 없음', saved && !('receipt' in up));
// 쓰다 만 업로드: 기다리는 시간(시험: 3초)이 지나면 하루 작업에서 정리, 그 안에 붙인 것은 그대로
const u4 = await upPost(gA);
await call('apiMediaRegister', gA, [{ u: u4.value, rc: u4.receipt }]);
const u5 = await upPost(gA);
await call('apiMediaRegister', gA, [{ u: u5.value, rc: u5.receipt }]);
await new Promise(r => setTimeout(r, 3500));
const late = await call('apiCreatePost', gA, '늦게 붙인 사진', 0, 0, '', [{ u: u5.value }]);
await fetch(BASE + '/__scheduled?cron=23+18+*+*+*');
check('쓰다 만 업로드는 정리', await waitFor(() => fileOf(u4.value).trashed));
check('글에 붙인 것은 그대로', !fileOf(u5.value).trashed);
await call('apiDeletePost', gA, late.id); // 아래 내보내기 글 수를 그대로 두려고
// 도우미가 이미지 폴더 밖의 파일이나 글 이미지가 아닌 파일은 건드리지 않음(서버가 잘못 알려도)
const avatarFile = saved;
const r6 = HX.doPost({ postData: { contents: JSON.stringify((() => { const ts = Date.now(); const data = JSON.stringify({ ids: [avatarFile.id, bkFileId()] }); return { kind: 'trash', ts, data, sig: sigOf('trash', ts, data) }; })()) } });
const r6v = JSON.parse(r6.getContent()).value;
check('도우미: 글 이미지(post_·import_)가 아니면 건드리지 않음', r6v.skipped.length === 2 && !avatarFile.trashed, r6v);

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
