// 리치 lite: 글 검색 — 조각 기호가 GitHub판과 같은지, 찾기·검색어 규칙, 고친 글·지운 글, 차례·쪽 나누기, 거르기(구분·쓴 사람·NPC·기간),
// 가져온 글(그 자리에서 색인)·DM, 처음 만들 때 있던 글(예전 글 차례), 색인 시트가 사라졌을 때
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const SRC = path.join(__dirname, '..', 'src');
const results = [];
const check = (name, cond, extra) => {
  results.push(!!cond);
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 400) : ''));
};
const INV = 'lychee-test-invite-2026';
const code = fs.readFileSync(path.join(SRC, 'Code.gs'), 'utf8').replace("INVITE_CODE: 'change-me'", 'INVITE_CODE: ' + JSON.stringify(INV));
const ctx = vm.createContext({ console, TextEncoder, crypto: globalThis.crypto, Buffer, setTimeout, BigInt });
vm.runInContext(fs.readFileSync(path.join(__dirname, 'mock-gas.js'), 'utf8'), ctx);
vm.runInContext(code, ctx);
require('./exec-reset')(ctx);
const M = ctx.__MOCK;
M.activeEmail = M.owner; ctx.setup(); M.activeEmail = '';
const J = v => JSON.parse(JSON.stringify(v));
const err = f => { try { f(); return ''; } catch (e) { return String(e.message || e); } };

(async () => {
  // 0) 조각 기호: GitHub판(stoken.js)과 같은 값
  // GitHub판의 stoken.js: 저장소(dev/lite-harness → src/) 또는 개발 폴더(rp-sns/harness → rp-cf/worker/src/)
  const stPath = [path.join(__dirname, '..', '..', 'src', 'stoken.js'), path.join(__dirname, '..', '..', 'rp-cf', 'worker', 'src', 'stoken.js')].find(f => fs.existsSync(f));
  const st = await import(stPath);
  const key = Uint8Array.from({ length: 16 }, (_, i) => i * 7 + 3);
  const kCF = st.sipKey(key), kGS = ctx.sipKey_(Array.from(key));
  const sample = ['로타르는 **창밖을** 내다보며 잔을 내려놓았다.', 'Hello, WORLD! ＡＢＣ 123 ㅋㅋㅋ 🍒 café', ''];
  check('조각 기호: GitHub판과 같음(본문·영문·전각·이모지)', sample.every(t => st.textTokens(kCF, t, 'CW 문구') === ctx.textTokens_(kGS, [t, 'CW 문구'])));
  check('검색어 낱말: GitHub판과 같음', JSON.stringify(st.queryTerms(kCF, '잔을 a 로타르는').words) === JSON.stringify(J(ctx.queryTerms_(kGS, '잔을 a 로타르는').words)));
  check('SipHash 기준값(키 00..0f, 15바이트)', (() => { const r = ctx.sip24_(ctx.sipKey_(Array.from({ length: 16 }, (_, i) => i)), Array.from({ length: 15 }, (_, i) => i)); return r[0].toString(16).padStart(8, '0') + r[1].toString(16).padStart(8, '0') === 'a129ca6149be45e5'; })());
  check('검색 함수는 바깥 창구 목록에 있음', typeof ctx.apiTable_().apiSearch === 'function');

  const A = ctx.apiSignup({ handle: 'lothar', password: 'pass-lothar', invite: INV }).token;
  const B = ctx.apiSignup({ handle: 'elena', password: 'pass-elena', invite: INV }).token;
  const meA = ctx.apiBootstrap(A, {}).me.id, meB = ctx.apiBootstrap(B, {}).me.id;
  const post = (t, text, reply, au, cw, npc) => J(ctx.apiCreatePost(t, text, reply || 0, au || 0, cw || '', null, npc || null));
  const find = (t, q, o, c) => J(ctx.apiSearch(t, q, o || {}, c || 0));
  const ids = r => r.posts.map(p => p.id);

  // 색인을 만들기 전에 있던 글(예전 글 차례)
  const old1 = post(A, '색인 전에 쓴 오래된 편지');
  check('빈 검색어 거절', /찾을 낱말/.test(err(() => ctx.apiSearch(A, '  ', {}, 0))));
  check('한 글자만 거절', /두 글자 이상/.test(err(() => ctx.apiSearch(A, '잔', {}, 0))));
  check('예전 글도 첫 검색에서 찾음', JSON.stringify(ids(find(B, '오래된'))) === JSON.stringify([old1.id]));

  const p1 = post(A, '로타르는 창밖을 내다보며 **천천히** 잔을 내려놓았다.');
  const p2 = post(B, '엘레나가 웃었다. Hello World!');
  const p3 = post(A, '가나 나다', 0, 0, '스포일러 경고');
  check('낱말 하나', JSON.stringify(ids(find(B, '잔을'))) === JSON.stringify([p1.id]));
  check('낱말 안의 일부·조사', ids(find(B, '내려놓')).includes(p1.id) && ids(find(B, '로타르')).includes(p1.id));
  check('여러 낱말은 모두 들어간 글만', JSON.stringify(ids(find(B, '창밖을 잔을'))) === JSON.stringify([p1.id]) && find(B, '창밖을 엘레나').posts.length === 0);
  check('영문 대소문자', ids(find(A, 'WORLD')).includes(p2.id));
  check('CW 문구', JSON.stringify(ids(find(B, '스포일러'))) === JSON.stringify([p3.id]));
  check('이어지지 않은 조각은 걸러짐', find(B, '가나다').posts.length === 0);

  ctx.apiEditPost(A, p1.id, '로타르는 문을 닫았다.', '');
  check('고치면 예전 낱말로 안 찾힘, 새 낱말로 찾힘', find(B, '잔을').posts.length === 0 && JSON.stringify(ids(find(B, '문을'))) === JSON.stringify([p1.id]));
  ctx.apiDeletePost(B, p2.id);
  check('지운 글은 안 찾힘', find(A, 'hello').posts.length === 0);

  // 차례·쪽 나누기
  const many = [];
  for (let i = 0; i < 45; i++) many.push(post(i % 2 ? A : B, '반복되는 말머리 ' + i).id);
  const pages = [];
  let cur = 0;
  for (let i = 0; i < 4; i++) { const pg = find(A, '말머리', {}, cur); pages.push(pg); cur = pg.cursor; if (!pg.hasMore) break; }
  check('쪽 나누기 20 · 20 · 5', pages.map(x => x.posts.length).join() === '20,20,5' && !pages[2].hasMore, pages.map(x => [x.posts.length, x.hasMore]));
  check('최근 글부터, 빠지거나 겹치지 않음', JSON.stringify(pages.flatMap(ids)) === JSON.stringify(many.slice().reverse()));

  // 거르기
  const AU = J(ctx.apiSaveAu(A, { name: '황궁' })).id;
  const inAu = post(A, '구분에서 쓴 비밀 단어', 0, AU);
  const outAu = post(A, '기본 구분의 비밀 단어');
  check('구분으로 거르기', JSON.stringify(ids(find(B, '비밀 단어', { au: AU }))) === JSON.stringify([inAu.id]) && JSON.stringify(ids(find(B, '비밀 단어', { au: 0 }))) === JSON.stringify([outAu.id]));
  const hans = J(ctx.apiSaveNpc(A, { name: '집사 한스', handle: 'hans', color: '#335577', bio: '' })).npc.id;
  const np = post(A, '손님이 오셨습니다. 비밀 단어입니다.', 0, 0, '', { id: hans });
  const bp = post(B, '엘레나의 비밀 단어');
  let r = find(B, '비밀 단어', { who: 'u:' + meA });
  check('멤버로 거르기: NPC 글은 빼고', ids(r).length === 2 && !ids(r).includes(np.id) && !ids(r).includes(bp.id), ids(r));
  r = find(B, '비밀 단어', { who: 'n:' + hans });
  check('NPC로 거르기(쓴 멤버는 드러나지 않음)', JSON.stringify(ids(r)) === JSON.stringify([np.id]) && !(r.posts[0].npc || {}).mine && r.posts[0].userId !== meA, r.posts[0]);

  // 가져온 글(그 자리에서 색인)·DM·기간
  const L = 'https://rp.social/users/lothar', E = 'https://rp.social/users/elena';
  ctx.apiImportMastodon(A, { actorUri: L }, [
    { uri: L + '/s/9', createdAt: Date.parse('2023-01-01T10:00:00Z'), content: '비밀 편지의 열쇠', cw: '', replyUri: '', mentions: [E], visibility: 'direct' },
    { uri: L + '/s/8', createdAt: Date.parse('2023-01-02T10:00:00Z'), content: '가져온 공개 글의 열쇠', cw: '', replyUri: '', mentions: [], visibility: 'public' },
  ]);
  const sheetText = ctx.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Search').getRange(2, 2, 2, 1).getValues().map(x => String(x[0]));
  check('가져온 글은 그 자리에서 색인(검색 전)', sheetText.every(t => /^[a-z2-7]{6}( [a-z2-7]{6})*$/.test(t)), sheetText);
  check('색인에는 원문이 없음', !sheetText.join(' ').includes('열쇠'));
  const kNew = post(B, '오늘 쓴 열쇠');
  r = find(A, '열쇠');
  check('가져온 글도 쓴 시각 순(오늘 → 2023-01-02 → 01-01)', JSON.stringify(r.posts.map(p => p.content)) === JSON.stringify(['오늘 쓴 열쇠', '가져온 공개 글의 열쇠', '비밀 편지의 열쇠']), r.posts.map(p => p.content));
  check('DM은 당사자만', find(B, '열쇠').posts.length === 2 && !find(B, '열쇠').posts.some(p => /비밀 편지/.test(p.content)));
  r = find(A, '열쇠', { from: Date.parse('2023-01-01T00:00:00Z'), to: Date.parse('2023-01-01T23:59:59Z') });
  check('기간으로 거르기', JSON.stringify(r.posts.map(p => p.content)) === JSON.stringify(['비밀 편지의 열쇠']));
  check('NPC로 거르면 가져온 글은 없음', find(A, '열쇠', { who: 'n:' + hans }).posts.length === 0);
  const archId = find(A, '공개 글의').posts[0].id;
  ctx.apiEditPost(A, archId, '가져온 공개 글을 고쳤다', '');
  check('가져온 글을 고치면 색인도', find(A, '고쳤다').posts.length === 1 && find(A, '공개 글의').posts.length === 0);
  ctx.apiClearMyImport(A);
  check('가져온 글을 지우면 안 찾힘', JSON.stringify(ids(find(A, '열쇠'))) === JSON.stringify([kNew.id]));
  ctx.apiImportMastodon(A, { actorUri: L }, [
    { uri: L + '/s/9', createdAt: Date.parse('2023-01-01T10:00:00Z'), content: '되살린 편지의 열쇠', cw: '', replyUri: '', mentions: [E], visibility: 'direct' },
  ]);
  check('같은 글을 다시 가져오면(되살림) 새 내용으로 찾힘', find(A, '되살린').posts.length === 1);

  r = find(A, '말머리');
  check('색인 상태: 남은 글 없음', r.index && r.index.pending === false && r.index.before === 0, r.index);

  // 색인 시트를 지우면 다시 만들어 찾음
  const ss = ctx.SpreadsheetApp.getActiveSpreadsheet();
  ss.deleteSheet(ss.getSheetByName('Search'));
  r = find(B, '문을');
  check('색인 시트가 사라지면 다시 만들고 찾음', JSON.stringify(ids(r)) === JSON.stringify([p1.id]) && r.index.before === 0, r);

  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
