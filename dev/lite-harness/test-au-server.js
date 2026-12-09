// 세계관(AU)·외부 사이트 창구(doPost)·웹 푸시 발송을 서버 함수만으로 확인합니다
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const nodeCrypto = require('crypto');
const SRC = path.join(__dirname, '..', 'src');

const results = [];
const check = (name, cond, extra) => {
  results.push(!!cond);
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : ''));
};
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re ? re.test(e.message) : true; } };

// ── 1. 이전 버전(세계관 없음)으로 데이터 만들기 ──
const ctx1 = vm.createContext({ console, TextEncoder, crypto: globalThis.crypto, Buffer, setTimeout, BigInt });
vm.runInContext(fs.readFileSync(path.join(__dirname, 'mock-gas.js'), 'utf8'), ctx1);
vm.runInContext(fs.readFileSync('/tmp/Code.v5.gs', 'utf8').replace("INVITE_CODE: 'change-me'", "INVITE_CODE: 'lychee-test-invite-2026'"), ctx1);
const M = ctx1.__MOCK;
M.activeEmail = M.owner; ctx1.setup(); M.activeEmail = '';
const tA = ctx1.apiSignup({ handle: 'lothar', password: 'secret12', invite: 'lychee-test-invite-2026' }).token;
const tB = ctx1.apiSignup({ handle: 'elena', password: 'secret34', invite: 'lychee-test-invite-2026' }).token;
ctx1.apiUpdateProfile(tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
ctx1.apiUpdateProfile(tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' });
const old1 = ctx1.apiCreatePost(tA, '예전 글', 0);
ctx1.apiCreatePost(tB, '예전 답글', old1.id);
const L = 'https://rp.social/users/lothar', E = 'https://rp.social/users/elena';

// ── 2. 새 버전으로 교체 ──
const shared = {};
['SpreadsheetApp', 'CacheService', 'PropertiesService', 'LockService', 'Utilities', 'Session', 'Logger', 'DriveApp', 'ScriptApp',
  'MailApp', 'UrlFetchApp', 'HtmlService', 'ContentService', '__MOCK'].forEach(k => { shared[k] = ctx1[k]; });
const ctx = vm.createContext(Object.assign({ console, TextEncoder, crypto: globalThis.crypto, Buffer, setTimeout, BigInt }, shared));
vm.runInContext(fs.readFileSync(path.join(SRC, 'Code.gs'), 'utf8').replace("INVITE_CODE: 'change-me'", "INVITE_CODE: 'lychee-test-invite-2026'"), ctx);
require('./exec-reset')(ctx);
const SCHEMA_NOW = vm.runInContext('SCHEMA_V', ctx); // 지금 판의 시트 구조 번호
const J = v => JSON.parse(JSON.stringify(v));
const sheet = n => M.ss.sheets.find(s => s.name === n);

const boot = J(ctx.apiBootstrap(tA, { siteUrl: 'http://evil.example/' }));
check('bootstrap after upgrade works, no AUs yet', boot.aus.length === 0 && boot.posts.length === 2 && boot.posts.every(p => p.au === 0));
check('schema upgraded: au header on Posts, Aus sheet created', sheet('Posts').data[0][9] === 'au' && !!sheet('Aus') && M.props.SCHEMA_V === SCHEMA_NOW);
check('bootstrap carries cfg + theme for the static site', boot.cfg && boot.cfg.maxAus === 30 && boot.theme && typeof boot.themeV === 'number');
check('http site address is not remembered', !M.props.SITE_URL);

// ── 3. 세계관 만들기·이름·프로필 ──
const r1 = J(ctx.apiSaveAu(tA, { name: '현대 AU' }));
const r2 = J(ctx.apiSaveAu(tB, { name: '학원물' }));
const AU1 = r1.id, AU2 = r2.id;
check('create AUs', AU1 === 1 && AU2 === 2 && r2.aus.length === 2 && r2.aus[0].name === '현대 AU');
check('duplicate AU name rejected (case-insensitive)', throws(() => ctx.apiSaveAu(tB, { name: '현대 au' }), /같은 이름/));
check('empty AU name rejected', throws(() => ctx.apiSaveAu(tA, { name: '  ' }), /입력/));
check('AU names stored encrypted', !JSON.stringify(sheet('Aus').data).includes('현대') && JSON.stringify(sheet('Aus').data).includes('enc1:'));
ctx.apiSaveAu(tA, { id: AU2, name: '학원물 AU' });
const pa = J(ctx.apiSaveAuProfile(tA, AU1, { name: '로타르 (형사)', avatarUrl: 'https://example.com/l.png', color: '#123456' }));
J(ctx.apiSaveAuProfile(tB, AU1, { name: '엘레나 (기자)', avatarUrl: '', color: '' }));
check('persona saved per person', pa.profiles['1'].name === '로타르 (형사)' && pa.profiles['1'].color === '#123456');
check('bad persona image url rejected', throws(() => ctx.apiSaveAuProfile(tA, AU1, { name: 'x', avatarUrl: 'javascript:alert(1)' }), /https/));
const cleared = J(ctx.apiSaveAuProfile(tB, AU2, { name: '', avatarUrl: '', color: '' }));
check('empty persona = use base profile', !cleared.profiles['2']);
check('persona JSON encrypted', !JSON.stringify(sheet('Aus').data).includes('형사'));

// ── 4. 글: 첫 글이 세계관을 정하고 답글은 따라감 ──
const root = J(ctx.apiCreatePost(tA, '[현대] 사건 현장에 도착했다.', 0, AU1));
const rep = J(ctx.apiCreatePost(tB, '기자 수첩을 꺼냈다.', root.id, AU2)); // 다른 AU를 보내도 무시
const rep2 = J(ctx.apiCreatePost(tA, '@elena 여긴 왜?', rep.id, 0));
const plain = J(ctx.apiCreatePost(tB, '기본 세계관 글', 0, 0));
check('root post stores chosen AU', root.au === AU1 && sheet('Posts').data[root.id][9] === AU1);
check('replies inherit the thread AU, ignoring client value', rep.au === AU1 && rep2.au === AU1);
check('post with no AU = 0', plain.au === 0);
check('unknown AU rejected', throws(() => ctx.apiCreatePost(tA, 'x', 0, 99), /존재하지 않는 구분/));

const tlAll = J(ctx.apiTimeline(tA, 0));
const tl1 = J(ctx.apiTimeline(tA, 0, AU1));
const tl0 = J(ctx.apiTimeline(tA, 0, 0));
check('timeline all', tlAll.posts.length === 6);
check('timeline filtered to AU', tl1.posts.map(p => p.id).join() === [rep2.id, rep.id, root.id].join() && tl1.au === AU1);
check('timeline base world only', tl0.posts.every(p => p.au === 0) && tl0.posts.length === 3);
ctx.apiDeletePost(tA, rep2.id);
check('deleted posts drop out of AU timeline', J(ctx.apiTimeline(tA, 0, AU1)).posts.length === 2);
const th = J(ctx.apiThread(tB, rep.id));
check('thread reports its AU', th.au === AU1 && th.posts.every(p => p.au === AU1));
check('profile posts filtered by AU', J(ctx.apiUserPosts(tA, 1, 0, AU1)).posts.every(p => p.au === AU1) && J(ctx.apiUserPosts(tA, 1, 0, 0)).posts.length === 1);

// ── 5. 타래 세계관 바꾸기 / 지우기 제한 ──
check('AU in use cannot be deleted', throws(() => ctx.apiDeleteAu(tA, AU1), /글이 2개/));
const moved = J(ctx.apiSetThreadAu(tB, rep.id, AU2));
check('whole thread moved to another AU', moved.changed === 3 && J(ctx.apiThread(tA, root.id)).posts.every(p => p.au === AU2));
const poll = J(ctx.apiPoll(tA, boot.lastId + 10, boot.rev, null, 0, true));
check('poll reports changed posts and AU list', poll.updated.some(p => p.id === root.id && p.au === AU2) && poll.aus.length === 2);
ctx.apiSetThreadAu(tB, rep.id, 0);
const left = J(ctx.apiDeleteAu(tA, AU1));
check('empty AU can be deleted', left.length === 1 && left[0].id === AU2);
check('deleted AU cannot be used', throws(() => ctx.apiCreatePost(tA, 'x', 0, AU1), /존재하지 않는 구분/));
const r3 = J(ctx.apiSaveAu(tA, { name: '현대 AU' }));
check('new AU never reuses a deleted id', r3.id === 3);

// ── 6. 마스토돈 가져오기: 세계관 지정 + 상대 기록과 이어질 때 첫 글 세계관 따라가기 ──
ctx.apiImportMastodon(tA, { actorUri: L, au: AU2 }, [
  { uri: L + '/s/1', createdAt: 1700000000000, content: '옛 장면', replyUri: '', mentions: [], visibility: 'public' },
  { uri: L + '/s/3', createdAt: 1700000200000, content: '이어서', replyUri: E + '/s/2', mentions: [E], visibility: 'public' },
]);
ctx.apiImportMastodon(tB, { actorUri: E }, [ // 엘레나는 세계관 없이 가져옴
  { uri: E + '/s/2', createdAt: 1700000100000, content: '엘레나의 답', replyUri: L + '/s/1', mentions: [L], visibility: 'public' },
]);
ctx.apiImportFinish(tA);
const arch = J(ctx.apiArchive(tA, 0, 'desc', 'all'));
const th2 = J(ctx.apiThread(tA, 1000002));
check('partner archive joins thread and inherits root AU', th2.posts.length === 3 && th2.posts.every(p => p.au === AU2), th2.posts.map(p => [p.id, p.au]));
check('archive filter by AU', J(ctx.apiArchive(tA, 0, 'desc', 'all', AU2)).threads.length === 1 && J(ctx.apiArchive(tA, 0, 'desc', 'all', 0)).threads.length === 0 && arch.threads.length === 1);
const cont = J(ctx.apiCreatePost(tB, '사이트에서 이어 씀', 1000003, 0));
check('continuation on an imported thread keeps its AU', cont.au === AU2);
ctx.apiSetThreadAu(tA, 1000001, AU2);
ctx.apiImportFinish(tA);
check('relink keeps AU of site continuations', J(ctx.apiThread(tA, cont.id)).posts.every(p => p.au === AU2));
check('export includes AU list', J(ctx.apiExport(tA)).aus.length === 2);

// ── 7. 외부 사이트 창구 doPost ──
const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }).getContent());
const pub = post({ fn: 'apiPublic', args: [] });
check('doPost apiPublic without login', pub.ok && pub.value.cfg.title && pub.value.theme);
check('doPost refuses internal functions', !post({ fn: 'setup', args: [] }).ok && !post({ fn: 'ensureEncrypted_', args: [] }).ok && !post({ fn: 'menuShowKey' }).ok);
check('doPost refuses prototype tricks', !post({ fn: 'constructor' }).ok && !post({ fn: '__proto__' }).ok && !post({ fn: 'toString' }).ok);
const bad = post('not json');
check('doPost bad body → error', !bad.ok && /형식/.test(bad.error));
const auth = post({ fn: 'apiTimeline', args: ['nope', 0] });
check('doPost auth errors keep AUTH| marker', !auth.ok && auth.error.indexOf('AUTH|') === 0);
const via = post({ fn: 'apiTimeline', args: [tA, 0, AU2] });
check('doPost passes arguments', via.ok && via.value.posts.every(p => p.au === AU2));
check('doPost returns JSON mime', ctx.doPost({ postData: { contents: '{"fn":"apiPublic"}' } }).mime === 'application/json');

// ── 8. 사이트 주소 기억 → 예전 구글 주소 안내 ──
ctx.doGet();
check('without site URL, doGet serves the app', M.lastHtml && !M.lastHtml.html);
ctx.apiBootstrap(tA, { siteUrl: 'https://rp.example.com' });
check('https site address remembered with slash', M.props.SITE_URL === 'https://rp.example.com/');
ctx.doGet();
check('then doGet shows the moved page with a link', M.lastHtml.html && M.lastHtml.html.includes('href="https://rp.example.com/"') && M.lastHtml.html.includes('target="_top"'));
check('public config appUrl = site address', J(ctx.apiPublic()).cfg.appUrl === 'https://rp.example.com/');
ctx.doGet({ parameter: { post: '42' } });
check('shared Google link (?post=42) after moving → link to that post on the new site', M.lastHtml.html.includes('href="https://rp.example.com/#/post/42"') && M.lastHtml.html.includes('그 글 열기'));
delete M.props.SITE_URL;
ctx.doGet({ parameter: { post: '7' } });
check('without site URL, ?post= is handed to the app', M.lastHtml && !M.lastHtml.html);
ctx.apiBootstrap(tA, { siteUrl: '', origin: 'https://rp-two.pages.dev/' });
check('no address yet → remember the opened address', M.props.SITE_URL === 'https://rp-two.pages.dev/');
ctx.apiBootstrap(tA, { siteUrl: '', origin: 'https://rp.mine.test/' });
check('pages.dev → own domain upgrades automatically', M.props.SITE_URL === 'https://rp.mine.test/');
ctx.apiBootstrap(tA, { siteUrl: '', origin: 'https://rp-two.pages.dev/' });
check('opening via pages.dev later does not overwrite own domain', M.props.SITE_URL === 'https://rp.mine.test/');
ctx.apiBootstrap(tA, { siteUrl: 'https://rp.example.com', origin: 'https://rp-two.pages.dev/' });
check('config.js siteUrl always wins', M.props.SITE_URL === 'https://rp.example.com/');
check('site address save rejects non-https', throws(() => ctx.apiSaveSiteUrl(tA, 'ftp://x.test'), /https/));
check('site address save checks the site is really there', throws(() => ctx.apiSaveSiteUrl(tA, 'rp.nothing.test'), /찾지 못했/) && M.props.SITE_URL === 'https://rp.example.com/');

// ── 9. 웹 푸시 ──
const n0 = J(ctx.apiGetNotify(tB));
check('VAPID public key handed out (65-byte P-256 point)', Buffer.from(n0.push.key, 'base64url').length === 65 && Buffer.from(n0.push.key, 'base64url')[0] === 4);
check('VAPID private key stored encrypted', /^enc1:/.test(M.props.VAPID_PRIV));
const ua = nodeCrypto.createECDH('prime256v1'); ua.generateKeys();
const authSecret = nodeCrypto.randomBytes(16);
const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc:DEF_123', keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: authSecret.toString('base64url') } };
check('push endpoint must be a known push service', throws(() => ctx.apiSavePush(tB, Object.assign({}, sub, { endpoint: 'https://evil.example/collect' }), 'x'), /지원하지 않는/));
check('push key must be a curve point', throws(() => ctx.apiSavePush(tB, Object.assign({}, sub, { keys: { p256dh: 'AAAA', auth: sub.keys.auth } }), 'x'), /올바르지/));
const n1 = J(ctx.apiSavePush(tB, sub, 'iPhone Safari'));
check('subscription saved, listed by id', n1.push.devices.length === 1 && n1.push.devices[0].label === 'iPhone Safari' && n1.push.devices[0].id.length === 12);
check('subscription stored encrypted', !JSON.stringify(M.props).includes('fcm.googleapis.com') && /^enc1:/.test(M.props.PUSH_2));
J(ctx.apiSavePush(tB, sub, 'iPhone Safari'));
check('same device twice = one entry', J(ctx.apiGetNotify(tB)).push.devices.length === 1);

M.cache.delete('look_2'); M.cache.delete('ntf_2');
const before = M.fetches.length;
const p3 = J(ctx.apiCreatePost(tA, '@elena 새 사건이야. 아주 긴 비밀 내용', 0, AU2));
const sent = M.fetches.slice(before).filter(f => f.url.startsWith('https://fcm.googleapis.com/'));
check('push sent to the device (push-only user, default settings)', sent.length === 1, M.fetches.slice(before).map(f => f.url));
const f = sent[0] || {};
check('push request headers', f.headers && f.headers['Content-Encoding'] === 'aes128gcm' && f.headers.TTL === '86400' && /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/.test(f.headers.Authorization) && f.contentType === 'application/octet-stream');
// 기기 쪽에서 풀어 보기
function nodeDecrypt(bytes) {
  const body = Buffer.from(bytes.map(b => (b < 0 ? b + 256 : b)));
  const salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
  const secret = ua.computeSecret(asPub);
  const ikm = Buffer.from(nodeCrypto.hkdfSync('sha256', secret, authSecret, Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPub]), 32));
  const cek = Buffer.from(nodeCrypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(nodeCrypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = nodeCrypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const plainB = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  return JSON.parse(plainB.subarray(0, plainB.lastIndexOf(2)).toString('utf8'));
}
let msg = null;
try { msg = nodeDecrypt(f.payload); } catch (e) { msg = { err: e.message }; }
check('device decrypts: AU name + persona name + link to the post', msg && msg.body === '[학원물 AU] 로타르 님이 나를 멘션했습니다.' && msg.hash === '#/post/' + p3.id && msg.tag === 'rp-' + p3.rootId, msg);
check('content not included unless preview is on', msg && !/비밀/.test(msg.body || ''));
// VAPID JWT 검증
const [, jwt] = f.headers.Authorization.match(/t=([^,]+)/);
const [h, b, sgn] = jwt.split('.');
const claims = JSON.parse(Buffer.from(b, 'base64url').toString());
const pubKey = nodeCrypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: Buffer.from(n0.push.key, 'base64url').subarray(1, 33).toString('base64url'), y: Buffer.from(n0.push.key, 'base64url').subarray(33).toString('base64url') }, format: 'jwk' });
check('VAPID JWT signature verifies, aud = push origin, sub = site', nodeCrypto.verify('sha256', Buffer.from(h + '.' + b), { key: pubKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sgn, 'base64url')) &&
  claims.aud === 'https://fcm.googleapis.com' && claims.sub === 'https://rp.example.com/' && claims.exp > Date.now() / 1000);

// 끝난 구독은 지워짐
M.cache.delete('ntf_2');
M.fetchCodes = { 'https://fcm.googleapis.com/': 410 };
ctx.apiCreatePost(tA, '@elena 하나 더', 0, 0);
check('410 Gone removes the subscription', J(ctx.apiGetNotify(tB)).push.devices.length === 0);
M.fetchCodes = {};
J(ctx.apiSavePush(tB, sub, 'iPhone'));
const tr = J(ctx.apiTestNotify(tB));
check('test notification reaches push devices', tr.some(x => x.via === 'push' && x.ok && x.label === 'iPhone'));
check('turn off all devices', J(ctx.apiDeletePush(tB, 'all')).push.devices.length === 0);

// ── 10. 내용 경고(CW)·공개 링크·글자 수 ──
check('schema v3: cw and pub columns', sheet('Posts').data[0][10] === 'cw' && sheet('Posts').data[0][11] === 'pub' && sheet('Archive').data[0][15] === 'cw' && sheet('Archive').data[0][16] === 'pub' && M.props.SCHEMA_V === SCHEMA_NOW);
const cwp = J(ctx.apiCreatePost(tA, '피가 튀는 장면 묘사', 0, 0, '유혈 묘사'));
check('post with CW', cwp.cw === '유혈 묘사' && J(ctx.apiThread(tB, cwp.id)).posts[0].cw === '유혈 묘사');
check('CW stored encrypted', !JSON.stringify(sheet('Posts').data).includes('유혈') && /^enc1:/.test(sheet('Posts').data[cwp.id][10]));
check('CW too long rejected', throws(() => ctx.apiCreatePost(tA, 'x', 0, 0, '가'.repeat(101)), /CW 문구/));
check('CW newlines flattened', J(ctx.apiCreatePost(tA, 'y', 0, 0, '줄\n바꿈')).cw === '줄 바꿈');
const cwe = J(ctx.apiEditPost(tA, cwp.id, '고친 본문', ''));
check('edit can remove CW', cwe.cw === '' && J(ctx.apiThread(tA, cwp.id)).posts[0].cw === '');
ctx.apiEditPost(tA, cwp.id, '고친 본문', '스포일러');
check('edit can set CW', J(ctx.apiThread(tA, cwp.id)).posts[0].cw === '스포일러');
// 알림 미리보기: CW 글은 본문 대신 경고만
ctx.apiSaveNotify(tB, { email: 'elena@example.com', events: 'all', onlyAway: false, preview: true });
M.cache.delete('ntf_2');
const nm0 = M.mails.length;
ctx.apiCreatePost(tA, '아주 끔찍한 본문 내용', 0, 0, '공포');
const mailMsg = M.mails.slice(nm0).map(m => m.body).find(b => b && b.includes('새 글'));
check('notification preview shows CW, not the body', mailMsg && mailMsg.includes('[CW] 공포') && !mailMsg.includes('끔찍'), mailMsg);
// 가져온 글의 CW
ctx.apiImportMastodon(tB, { actorUri: E }, [{ uri: E + '/s/77', createdAt: 1700000900000, content: '가져온 본문', cw: '마스토돈 CW', replyUri: '', mentions: [], visibility: 'public' }]);
const imp = J(ctx.apiArchive(tB, 0, 'desc', 'all')).threads.map(t => t.post).find(x => x.content === '가져온 본문');
check('imported CW kept separately', imp && imp.cw === '마스토돈 CW');
// 글자 수
check('default limit is 5000', J(ctx.apiPublic()).cfg.maxPost === 5000);
check('5000 chars accepted', J(ctx.apiCreatePost(tA, '가'.repeat(5000), 0, 0, '')).content.length === 5000);
check('5001 chars rejected', throws(() => ctx.apiCreatePost(tA, '가'.repeat(5001), 0, 0, ''), /5000자/));
const emo = '😀'.repeat(2500); // 이모지는 2자로 셉니다
const ep = J(ctx.apiCreatePost(tA, emo, 0, 0, ''));
check('emoji-only 5000자 post fits in one cell', String(sheet('Posts').data[ep.id][2]).length < 50000 && J(ctx.apiThread(tA, ep.id)).posts[0].content === emo);
const big = '가'.repeat(10000);
ctx.apiImportMastodon(tA, { actorUri: L }, [{ uri: L + '/s/99', createdAt: 1700001000000, content: big, cw: '', replyUri: '', mentions: [], visibility: 'public' }]);
const bigRow = sheet('Archive').data.find(r => r[0] && String(r[2]).length > 30000);
check('10000-char Korean import fits in one cell (under 50,000)', !!bigRow && String(bigRow[2]).length < 49000, bigRow && String(bigRow[2]).length);
check('fitEnc_ trims only when the cipher would overflow', vm.runInContext("fitEnc_('x'.repeat(40000), 't').text.length < 40000 && fitEnc_('abc', 't').text === 'abc'", ctx));
// 멀리 떨어진 행: 사이를 통째로 읽지 않음
const segs = vm.runInContext('JSON.stringify(rowSegments_([2,3,5,200,205,9000,9001], 40, 12))', ctx);
check('far-apart rows are read in separate chunks', segs === '[[2,5],[200,205],[9000,9001]]', segs);
const many = vm.runInContext('rowSegments_(Array.from({length:30},function(_,i){return 2+i*100;}), 40, 12).length', ctx);
check('chunk count capped', many === 12, many);

// 공개 링크
check('only the author can turn on a public link', throws(() => ctx.apiSetPublic(tB, cwp.id, true), /글쓴이만/));
const on1 = J(ctx.apiSetPublic(tA, cwp.id, true));
check('public link on: key handed to logged-in users', on1.pub === true && /^[\w-]{22}$/.test(on1.pubKey) && J(ctx.apiThread(tB, cwp.id)).posts[0].pubKey === on1.pubKey);
check('sheet stores only a version number', sheet('Posts').data[cwp.id][11] === 1);
const ref1 = cwp.id + '-' + on1.pubKey;
const pv = J(ctx.apiPublicPost(ref1));
check('public post readable without login (CW kept, no ids leaked)', pv.post.content === '고친 본문' && pv.post.cw === '스포일러' && pv.author.displayName === '로타르' && !('userId' in pv.post) && !('mentions' in pv.post) && !('pubKey' in pv.post));
const doPub = JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ fn: 'apiPublicPost', args: [ref1] }) } }).getContent());
check('public post via the site endpoint', doPub.ok && doPub.value.post.id === cwp.id);
check('wrong key rejected', throws(() => ctx.apiPublicPost(cwp.id + '-' + 'A'.repeat(22)), /공개가 꺼진/));
check('other post id with this key rejected', throws(() => ctx.apiPublicPost((cwp.id + 1) + '-' + on1.pubKey), /공개가 꺼진/));
check('junk refs rejected', throws(() => ctx.apiPublicPost('../../x'), /공개가 꺼진/) && throws(() => ctx.apiPublicPost(''), /공개가 꺼진/));
check('turning on twice keeps the same link', J(ctx.apiSetPublic(tA, cwp.id, true)).pubKey === on1.pubKey);
const off = J(ctx.apiSetPublic(tA, cwp.id, false));
check('off: link stops working at once', off.pub === false && off.pubKey === '' && throws(() => ctx.apiPublicPost(ref1), /공개가 꺼진/));
const on2 = J(ctx.apiSetPublic(tA, cwp.id, true));
check('on again: new link, old one stays dead', on2.pubKey !== on1.pubKey && J(ctx.apiPublicPost(cwp.id + '-' + on2.pubKey)).post.id === cwp.id && throws(() => ctx.apiPublicPost(ref1), /공개가 꺼진/));
const auPost = J(ctx.apiCreatePost(tA, 'AU 공개 글', 0, AU2, ''));
ctx.apiSaveAuProfile(tA, AU2, { name: '학원물 로타르', avatarUrl: '', color: '#123456' });
const auOn = J(ctx.apiSetPublic(tA, auPost.id, true));
const auView = J(ctx.apiPublicPost(auPost.id + '-' + auOn.pubKey));
check('public view uses the AU persona and AU name', auView.author.displayName === '학원물 로타르' && auView.author.color === '#123456' && auView.auName === '학원물 AU');
ctx.apiDeletePost(tA, auPost.id);
check('deleted post: public link dead', throws(() => ctx.apiPublicPost(auPost.id + '-' + auOn.pubKey), /공개가 꺼진/));
const impOn = J(ctx.apiSetPublic(tB, imp.id, true));
check('imported posts can be made public too', J(ctx.apiPublicPost(imp.id + '-' + impOn.pubKey)).post.imported === true);
ctx.doGet({ parameter: { p: cwp.id + '-' + on2.pubKey } });
check('Google link ?p= after moving → public link on the new site', M.lastHtml.html.includes('#/p/' + cwp.id + '-' + on2.pubKey));

// ── 11. 세계관 채팅 형식 · '쓰는 중' 없앰 ──
check('Aus view column', sheet('Aus').data[0][7] === 'view');
check('AUs default to normal view', J(ctx.apiBootstrap(tA)).aus.every(a => a.chat === false));
const chatAu = J(ctx.apiSaveAu(tA, { name: '메신저 AU', chat: true }));
const CA = chatAu.id;
check('create AU with chat view', chatAu.aus.find(a => a.id === CA).chat === true && sheet('Aus').data[CA][7] === 'chat');
ctx.apiSaveAu(tB, { id: CA, name: '메신저 AU 2' });
check('rename keeps chat view (shared AU setting)', J(ctx.apiBootstrap(tB)).aus.find(a => a.id === CA).chat === true);
ctx.apiSaveAu(tB, { id: CA, name: '메신저 AU 2', chat: false });
check('either person can turn chat view off', J(ctx.apiBootstrap(tA)).aus.find(a => a.id === CA).chat === false && sheet('Aus').data[CA][7] === '');
const bs0 = J(ctx.apiBootstrap(tB));
ctx.apiSaveAu(tA, { id: AU2, name: '학원물 AU', chat: true });
check('existing AU can be switched to chat', J(ctx.apiBootstrap(tA)).aus.find(a => a.id === AU2).chat === true);
const pollAus = J(ctx.apiPoll(tB, bs0.lastId, bs0.rev, null, 0, true)).aus;
check('partner gets the change through polling', pollAus.find(a => a.id === AU2).chat === true);
// 쓰는 중: 예전 화면이 보내도 저장하지 않고 돌려주지도 않음
M.cache.delete('typing_1');
const pr = J(ctx.apiPoll(tA, bs0.lastId, bs0.rev, { rootId: 1 }, 0, true));
const pr2 = J(ctx.apiPoll(tB, bs0.lastId, bs0.rev, null, 0, true));
check('typing no longer stored or returned', !M.cache.has('typing_1') && !('typing' in pr) && !('typing' in pr2) && !('presence' in pr2));

// ── 12. 알림을 한꺼번에(동시에) 보내기 ──
{
  const sub2 = (() => { const u = nodeCrypto.createECDH('prime256v1'); u.generateKeys(); return { endpoint: 'https://fcm.googleapis.com/fcm/send/second', keys: { p256dh: u.getPublicKey().toString('base64url'), auth: nodeCrypto.randomBytes(16).toString('base64url') } }; })();
  ctx.apiSavePush(tB, sub2, '태블릿');
  const sub3 = (() => { const u = nodeCrypto.createECDH('prime256v1'); u.generateKeys(); return { endpoint: 'https://fcm.googleapis.com/fcm/send/third', keys: { p256dh: u.getPublicKey().toString('base64url'), auth: nodeCrypto.randomBytes(16).toString('base64url') } }; })();
  ctx.apiSavePush(tB, sub3, '노트북');
  ctx.apiSaveNotify(tB, { ntfy: 'rp-old-field', email: '', discord: 'https://discord.com/api/webhooks/123456/abc_DEF-1', events: 'all', onlyAway: false, preview: false });
  const nDev = J(ctx.apiGetNotify(tB)).push.devices.length;
  M.cache.delete('ntf_2'); M.cache.delete('look_2');
  M.fetchAllCalls = 0;
  const f0 = M.fetches.length;
  ctx.apiCreatePost(tA, '동시 발송 시험', 0, 0, '');
  const sent = M.fetches.slice(f0).map(f => f.url);
  check('all devices sent in one parallel batch (ntfy·discord ignored)', nDev >= 2 && M.fetchAllCalls === 1 && sent.length === nDev && sent.every(u => u.includes('fcm.googleapis.com')), [nDev, sent]);
  M.fetchAllThrows = true;
  const res = J(ctx.apiTestNotify(tB));
  M.fetchAllThrows = false;
  check('if the batch fails, falls back to one by one', res.length === nDev && res.every(r => r.ok && r.via === 'push'), res);
  M.fetchCodes = { 'https://fcm.googleapis.com/fcm/send/second': 410 };
  M.cache.delete('ntest_2');
  const res2 = J(ctx.apiTestNotify(tB));
  M.fetchCodes = {};
  check('ended push subscription (410) removed after batch send', res2.some(r => r.via === 'push' && r.error.includes('삭제했습니다')) && !J(ctx.apiGetNotify(tB)).push.devices.some(d => d.label === '태블릿'), res2);
}

// ── 13. 설정값 묶어 읽기(C): 실행마다 한 번에 읽고, 잠금 안에서는 새로 읽기 ──
{
  const real = ctx.PropertiesService.getScriptProperties();
  let reads = 0;
  const g1 = real.getProperty, g2 = real.getProperties;
  real.getProperty = function () { reads++; return g1.apply(this, arguments); };
  real.getProperties = function () { reads++; return g2.apply(this, arguments); };
  vm.runInContext('KEYS_ = null; VAPID_ = null;', ctx);
  reads = 0; ctx.apiBootstrap(tA);
  check('first screen: settings read in 1 round trip (was 7)', reads === 1, reads);
  M.cache.delete('ntf_2'); M.cache.delete('look_2');
  vm.runInContext('KEYS_ = null; VAPID_ = null;', ctx);
  reads = 0; ctx.apiCreatePost(tA, '설정값 묶어 읽기 시험', 0, 0, '');
  check('posting (with notifications): at most 2 settings reads (was 10)', reads >= 1 && reads <= 2, reads);
  // 다른 실행이 그 사이에 바뀐 글 번호를 올려도, 잠금 안에서는 새 값을 읽어 겹치지 않음
  vm.runInContext('PROPS_SNAP_ = null; prop_("REV");', ctx);           // 이 실행이 먼저 읽어 둠
  const before = Number(M.props.REV);
  M.props.REV = String(before + 5);                                    // 그 사이 다른 실행이 5번 올림
  const got = vm.runInContext('withLock_(function () { return bumpRev_([]); })', ctx);
  check('changes made by another execution are seen inside the lock (no duplicate numbers)', got === before + 6 && Number(M.props.REV) === before + 6, [before, got]);
  // 이 실행에서 쓴 값은 바로 다시 읽힘
  vm.runInContext('props_().setProperty("SITE_URL", "https://rp.written.test/")', ctx);
  check('values written in this execution are read back at once', vm.runInContext('siteUrl_()', ctx) === 'https://rp.written.test/');
  real.getProperty = g1; real.getProperties = g2;
}

// ── 14. 지운 글: 행(글 번호)은 남기고 내용은 비움 ──
{
  const P = () => sheet('Posts').data;
  const root = J(ctx.apiCreatePost(tA, '지울 첫 글 본문', 0, 0, '경고 문구'));
  const reply = J(ctx.apiCreatePost(tB, '@lothar 남을 답글', root.id, 0, ''));
  const after = J(ctx.apiCreatePost(tA, '그 뒤에 쓴 글', 0, 0, ''));
  ctx.apiSetPublic(tA, root.id, true);
  const rowBefore = P()[root.id].slice();
  ctx.apiDeletePost(tA, root.id);
  const row = P()[root.id];
  check('deleted post: row stays (number unchanged), content/CW/mentions blanked', row[0] === root.id && row[2] === '' && row[10] === '' && row[6] === '' && row[8] === true, row);
  check('deleted post: author, time, thread links kept', row[1] === rowBefore[1] && row[3] === rowBefore[3] && row[5] === rowBefore[5]);
  check('deleted post: public link switched off', Number(row[11]) < 0);
  check('later posts keep their numbers', J(ctx.apiThread(tA, after.id)).posts[0].content === '그 뒤에 쓴 글' && P()[after.id][0] === after.id);
  const th = J(ctx.apiThread(tB, reply.id)).posts;
  check('thread still shows a placeholder for the deleted post above the reply', th.length === 2 && th[0].deleted && th[0].content === '' && th[1].content.includes('남을 답글'));
  check('no trace of the text in the sheet', !JSON.stringify(P()).includes(rowBefore[2]));
  // 예전 버전에서 지운 글(내용이 남아 있던 행)은 업데이트 뒤 한 번 비움
  const old = J(ctx.apiCreatePost(tB, '예전 방식으로 지운 글', 0, 0, '옛 경고'));
  P()[old.id][8] = true;               // 예전처럼 '지움' 표시만
  M.props.SCHEMA_V = '4';
  ctx.apiBootstrap(tA);
  check('upgrade: old deleted rows are blanked once', P()[old.id][2] === '' && P()[old.id][10] === '' && M.props.SCHEMA_V === SCHEMA_NOW, P()[old.id].slice(0, 11));
  // 하루 한 번(자동 백업과 함께)
  const old2 = J(ctx.apiCreatePost(tB, '또 남은 글', 0, 0, ''));
  P()[old2.id][8] = true;
  M.props.LAST_AUTO_BACKUP = '0';
  ctx.dailyBackup();
  check('daily run blanks any leftover deleted rows', P()[old2.id][2] === '');
  // 가져온 글: 하나씩 지운 건 다시 가져와도 되살리지 않음, '내가 가져온 글 지우기'로 비운 건 되살림
  const AL = 'https://m.example/users/lothar';
  ctx.apiImportMastodon(tA, { actorUri: AL }, [
    { uri: AL + '/s/del1', createdAt: 1700002000000, content: '하나씩 지울 가져온 글', cw: '', replyUri: '', mentions: [], visibility: 'public' },
    { uri: AL + '/s/keep1', createdAt: 1700002001000, content: '남겨 둘 가져온 글', cw: '', replyUri: '', mentions: [], visibility: 'public' },
  ]);
  const arch = () => sheet('Archive').data;
  const delRow = arch().findIndex(r => r[9] && String(r[2]).length && ctx.apiThread && true && r[0] && r[1] === 1 && r[12] === 'public' && J(ctx.apiThread(tA, r[0])).posts[0].content === '하나씩 지울 가져온 글');
  const delId = arch()[delRow][0];
  ctx.apiDeletePost(tA, delId);
  check('deleted imported post: blanked and marked removed', arch()[delRow][2] === '' && arch()[delRow][12] === 'removed' && arch()[delRow][13] === '');
  const re = J(ctx.apiImportMastodon(tA, { actorUri: AL }, [
    { uri: AL + '/s/del1', createdAt: 1700002000000, content: '하나씩 지울 가져온 글', cw: '', replyUri: '', mentions: [], visibility: 'public' },
  ]));
  check('re-importing does not bring back a post you deleted one by one', arch()[delRow][8] === true && arch()[delRow][2] === '' && re.added === 0, re);
}

const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} passed`);
process.exit(ok === results.length ? 0 : 1);
