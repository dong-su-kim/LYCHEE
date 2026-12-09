// 이전 버전(평문)으로 만든 데이터를 새 버전이 넘겨받아 암호화하는지, 시트에 평문이 남지 않는지 확인
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const SRC = path.join(__dirname, '..', 'src');
const results = [];
const check = (name, cond, extra) => {
  results.push(!!cond);
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
};

// ── 1. 이전 버전으로 데이터 만들기 ──
const ctx1 = vm.createContext({ console, TextEncoder, crypto: globalThis.crypto, Buffer, setTimeout });
vm.runInContext(fs.readFileSync(path.join(__dirname, 'mock-gas.js'), 'utf8'), ctx1);
vm.runInContext(fs.readFileSync('/tmp/Code.v2.gs', 'utf8').replace("INVITE_CODE: 'change-me'", "INVITE_CODE: 'lychee-test-invite-2026'"), ctx1);
const M = ctx1.__MOCK;
M.activeEmail = M.owner; ctx1.setup(); M.activeEmail = '';
const tA = ctx1.apiSignup({ handle: 'lothar', password: 'oldpass1', invite: 'lychee-test-invite-2026' }).token;
const tB = ctx1.apiSignup({ handle: 'elena', password: 'oldpass2', invite: 'lychee-test-invite-2026' }).token;
ctx1.apiUpdateProfile(tA, { displayName: '로타르 폰 데어 라우에', bio: '제국 북부의 기사', avatarUrl: 'https://lh3.googleusercontent.com/d/SECRETFILEID', headerUrl: '', color: '#8456c2' });
const p1 = ctx1.apiCreatePost(tA, '성문 앞에 섰다. 비밀 장면', 0);
ctx1.apiCreatePost(tB, '=1+1 그리고 2024-01-01', p1.id);
const L = 'https://rp.social/users/lothar', E = 'https://rp.social/users/elena';
ctx1.apiImportMastodon(tA, { actorUri: L }, [
  { uri: L + '/statuses/1', createdAt: 1700000000000, content: '마스토돈 옛 장면', replyUri: '', mentions: [], visibility: 'public' },
  { uri: L + '/statuses/2', createdAt: 1700000100000, content: '이어진 장면', replyUri: E + '/statuses/9', mentions: [E], visibility: 'public' },
]);
ctx1.apiImportMastodon(tB, { actorUri: E }, [
  { uri: E + '/statuses/9', createdAt: 1700000050000, content: '엘레나의 답', replyUri: L + '/statuses/1', mentions: [L], visibility: 'unlisted' },
]);
ctx1.apiImportFinish(tA);
const before = JSON.stringify(M.ss.sheets.map(s => s.data));
check('old version stored plaintext (precondition)', before.includes('성문 앞') && before.includes('rp.social'));

// ── 2. 새 버전으로 교체 (같은 시트·속성·캐시) ──
const shared = {};
['SpreadsheetApp', 'CacheService', 'PropertiesService', 'LockService', 'Utilities', 'Session', 'Logger', 'DriveApp', 'ScriptApp', '__MOCK']
  .forEach(k => { shared[k] = ctx1[k]; });
const ctx2 = vm.createContext(Object.assign({ console, TextEncoder, crypto: globalThis.crypto, Buffer, setTimeout }, shared));
vm.runInContext(fs.readFileSync(path.join(SRC, 'Code.gs'), 'utf8').replace("INVITE_CODE: 'change-me'", "INVITE_CODE: 'lychee-test-invite-2026'"), ctx2);
require('./exec-reset')(ctx2);
M.cache.clear();

const boot = ctx2.apiBootstrap(tA); // 여기서 자동 암호화
const sheetsJson = () => JSON.stringify(M.ss.sheets.map(s => [s.name, s.data]));
const after = sheetsJson();
const props = JSON.stringify(M.props);
const leaks = ['성문', '비밀 장면', '=1+1', '2024-01-01', '로타르 폰', '제국 북부', 'SECRETFILEID', 'rp.social', '마스토돈 옛', '엘레나의 답', 'statuses']
  .filter(w => after.includes(w) || props.includes(w));
check('no plaintext left in sheets or script properties', leaks.length === 0, leaks);
check('ENC_VERSION recorded', M.props.ENC_VERSION === '1' && /^[A-Za-z0-9+/]{43}=$/.test(M.props.ENC_KEY));
const sh = n => M.ss.sheets.find(s => s.name === n).data;
check('post contents are enc1 ciphertext', sh('Posts').slice(1).every(r => String(r[2]).startsWith('enc1:')));
check('user name/bio/avatar encrypted, handle kept for login', sh('Users')[1][1] === 'lothar' && ['2', '3', '4'].every(i => String(sh('Users')[1][i]).startsWith('enc1:')));
const arch = sh('Archive');
check('archive header gained sourceEnc', arch[0][13] === 'sourceEnc');
check('archive uris → HMAC index, original encrypted', arch.slice(1).every(r => String(r[9]).startsWith('h:') && String(r[13]).startsWith('enc1:')));
check('actor map keys are indexes', Object.keys(JSON.parse(M.props.MASTO_ACTORS)).every(k => k.startsWith('h:')));

// ── 3. 읽기는 그대로 ──
check('timeline decrypts', boot.posts.map(p => p.content).includes('=1+1 그리고 2024-01-01'), boot.posts.map(p => p.content));
check('profile decrypts', boot.me.displayName === '로타르 폰 데어 라우에' && boot.me.bio === '제국 북부의 기사' && boot.me.avatarUrl.endsWith('SECRETFILEID'));
const archId = arch[1][0];
const th = ctx2.apiThread(tA, archId);
check('archive thread still linked and readable', th.posts.map(p => p.content).join('|') === '마스토돈 옛 장면|엘레나의 답|이어진 장면', th.posts.map(p => p.content));
check('original mastodon URL recovered for export', th.posts[0].sourceUri === L + '/statuses/1');
const ex = ctx2.apiExport(tA);
check('export decrypts everything', ex.posts.length === 5 && ex.posts.every(p => !p.content.startsWith('enc1:')));

// ── 4. 새로 쓰는 글도 암호화 ──
const np = ctx2.apiCreatePost(tB, '새 글 =SUM(A1) @lothar', archId);
check('new post stored encrypted, mention still works', String(sh('Posts')[np.id][2]).startsWith('enc1:') && np.mentions.includes(1));
const ed = ctx2.apiEditPost(tB, np.id, '고친 글');
check('edit stored encrypted', String(sh('Posts')[np.id][2]).startsWith('enc1:') && ed.content === '고친 글');

// ── 5. 다시 가져오기: 색인으로 중복 판별 ──
const again = ctx2.apiImportMastodon(tA, { actorUri: L }, [
  { uri: L + '/statuses/1', createdAt: 1700000000000, content: '마스토돈 옛 장면', replyUri: '', mentions: [], visibility: 'public' },
  { uri: L + '/statuses/3', createdAt: 1700000200000, content: '새 장면', replyUri: L + '/statuses/2', mentions: [], visibility: 'public' },
]);
ctx2.apiImportFinish(tA);
check('re-import after migration dedupes by index', again.added === 1 && again.skipped === 1, again);
check('new imported reply joins the old thread', ctx2.apiThread(tA, archId).posts.length === 5);
let stolen;
try { ctx2.apiImportMastodon(tB, { actorUri: L }, []); } catch (e) { stolen = e.message; }
check('other account still blocked after index migration', /@lothar/.test(stolen || ''), stolen);

// ── 6. 비밀번호: 옛 해시로 로그인 → PBKDF2로 바뀜 ──
let t0 = Date.now();
ctx2.apiLogin({ handle: 'lothar', password: 'oldpass1' });
const firstLogin = Date.now() - t0;
const h = String(sh('Users')[1][7]);
check('old hash upgraded to pbkdf2-sha256 600000', h.startsWith('pbkdf2-sha256$600000$') && sh('Users')[1][8] === '', h.slice(0, 40));
t0 = Date.now();
ctx2.apiLogin({ handle: 'lothar', password: 'oldpass1' });
check('login with new hash works', true, { firstLoginMs: firstLogin, secondLoginMs: Date.now() - t0 });
let bad;
try { ctx2.apiLogin({ handle: 'lothar', password: 'wrong' }); } catch (e) { bad = e.message; }
check('wrong password rejected', /맞지 않습니다/.test(bad || ''));
ctx2.apiChangePassword(tB, 'oldpass2', 'newpass22');
check('change password writes pbkdf2', String(sh('Users')[2][7]).startsWith('pbkdf2-sha256$'));
ctx2.apiLogin({ handle: 'elena', password: 'newpass22' });

// ── 7. 조작·키 불일치 ──
const posts = sh('Posts');
const saved = posts[2][2];
posts[2][2] = posts[1][2]; // 1번 글 암호문을 2번 자리로 옮김
check('ciphertext moved to another row will not decrypt', ctx2.apiThread(tA, 1).posts.find(p => p.id === 2).content.includes('암호화 키가 맞지 않아'));
posts[2][2] = saved;
const realKey = M.props.ENC_KEY;
M.props.ENC_KEY = Buffer.alloc(32, 7).toString('base64');
vm.runInContext('KEYS_ = null', ctx2);
check('wrong key shows locked text, not garbage', ctx2.apiTimeline(tA, 0).posts.every(p => p.content.includes('암호화 키가 맞지 않아')));
M.props.ENC_KEY = realKey;
vm.runInContext('KEYS_ = null', ctx2);

// ── 8. 백업 사본: 탭만 복사, 세션 제외, 암호문 그대로 ──
const bk = ctx2.apiDriveBackup(tA);
const bf = Object.values(M.files).find(f => f.name === bk.name);
check('backup is a new spreadsheet (no bound script) in backup folder', bf && bf.ss && bf.folderId && bf.mime === 'spreadsheet');
check('backup tabs: no Sessions', JSON.stringify(bf.ss.sheets.map(s => s.name)) === JSON.stringify(['Users', 'Posts', 'Archive', 'Aus']), bf.ss.sheets.map(s => s.name));
const bjson = JSON.stringify(bf.ss.sheets.map(s => s.data));
check('backup contents still encrypted', !bjson.includes('성문') && bjson.includes('enc1:'));

// ── 9. 키 넣기 메뉴: 틀린 키는 거절 ──
const ui = answer => ({ prompt: () => ({ getSelectedButton: () => 'OK', getResponseText: () => answer }), alert: m => { ui.last = m; }, Button: { OK: 'OK' }, ButtonSet: { OK_CANCEL: 1, OK: 0 } });
let lastAlert = '';
const setUi = answer => { const u = ui(answer); u.alert = (a, b) => { lastAlert = String(b || a); }; ctx1.SpreadsheetApp.getUi = () => u; };
M.activeEmail = M.owner;
setUi(Buffer.alloc(32, 9).toString('base64'));
ctx2.menuSetKey();
check('menuSetKey rejects a key that cannot decrypt the sheet', /풀리지 않습니다/.test(lastAlert) && M.props.ENC_KEY === realKey, lastAlert);
setUi(realKey);
ctx2.menuSetKey();
check('menuSetKey accepts the right key', /넣었습니다/.test(lastAlert));
setUi('');
ctx2.menuShowKey();
check('menuShowKey shows the key to owner', lastAlert.includes(realKey));
M.activeEmail = '';
let blocked;
try { ctx2.menuShowKey(); } catch (e) { blocked = e.message; }
check('menuShowKey blocked from web app', /관리 기능/.test(blocked || ''));

console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
