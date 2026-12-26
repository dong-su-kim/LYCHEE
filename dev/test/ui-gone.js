// 화면: 설정의 '삭제된 계정 반영하기'(추가·삭제, 멘션 표시, 원문 보존, 다른 멤버 화면, 공개 링크)
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-gone.js
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = process.env.SHOTS || '/tmp/shots-gone';
require('fs').mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const fail = async (...a) => { try { await api(...a); return ''; } catch (e) { return e.message; } };
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const G = '@알 수 없는 사용자';

(async () => {
  const tA = await signup('usera', 'pw-usera-1'), tB = await signup('userb', 'pw-userb-1');
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const open = async (tok, hash, vp) => {
    const ctx = await b.newContext({ viewport: vp || { width: 1100, height: 800 }, deviceScaleFactor: 2 });
    if (tok) await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tok);
    const P = await ctx.newPage();
    P.on('pageerror', e => errors.push(String(e)));
    await P.goto(BASE + (hash || ''));
    return P;
  };
  const RAW = '@Old.Name 1, @old.name2 2, (@old.name) 3, **@old.name**, @userb 4, @홍길동은 5, @old.name@rp.social 6, https://example.com/@old.name 7';
  const WANT = `${G} 1, @old.name2 2, (${G}) 3, ${G}, @userb 4, ${G}은 5, ${G} 6, example.com/@old.name 7`;
  const id = (await api('apiCreatePost', tA, RAW, 0, 0, '@old.name CW')).id;
  const imp = 'https://discord.com/users/100000000000000001';
  await api('apiImportMastodon', tA, { actorUri: imp, src: 'discord', gap: 72 }, [{ uri: 'https://discord.com/channels/1/2/3', createdAt: Date.now() - 1000, content: '가져온 글 @old.name', cw: '', visibility: 'public', mentions: [], replyUri: '', channel: 'https://discord.com/channels/1/2' }]);
  await api('apiImportFinish', tA);

  const PB = await open(tB);
  await PB.waitForSelector('#feed .post');
  const post = (P, i) => P.$eval(`#feed .post[data-id="${i}"]`, e => ({ cw: e.querySelector('.cw-text').textContent, t: e.querySelector('.post-text').textContent, m: Array.from(e.querySelectorAll('.mention'), x => x.textContent) }));
  check('등록하기 전에는 그대로', /@Old\.Name 1/.test((await post(PB, id)).t), await post(PB, id));

  const PA = await open(tA, '#/settings');
  await PA.click('[data-set="gone"]');
  const add = async s => { await PA.fill('#gone-form [name=name]', s); await PA.click('#gone-form [type=submit]'); };
  await add('@old.name');
  await PA.waitForSelector('#gone-list [data-gone="old.name"]');
  await add('홍길동');
  await PA.waitForSelector('#gone-list [data-gone="홍길동"]');
  await add('userb');
  await PA.waitForFunction(() => document.querySelector('#gone-form .form-err').textContent);
  check('사용 중인 아이디는 거절', /사용 중인 아이디/.test(await PA.textContent('#gone-form .form-err')));
  check('빈 값·이미 있는 아이디', /입력해/.test(await fail('apiSetGone', tA, ' @ ', true)) && (await api('apiSetGone', tA, 'OLD.name', true)).gone.length === 2);
  await PA.fill('#gone-form [name=name]', '');
  await PA.screenshot({ path: SHOTS + '/settings.png' });

  await PB.waitForFunction(([i, g]) => document.querySelector(`#feed .post[data-id="${i}"] .post-text`).textContent.startsWith(g), [id, G], { timeout: 40000 });
  let p = await post(PB, id);
  check('다른 멤버 화면에도 새로 고치지 않고 반영', p.t === WANT, p.t);
  check('CW도 반영, 지금 있는 멤버의 멘션은 그대로', p.cw.includes(G + ' CW') && JSON.stringify(p.m) === '["@userb"]', p);
  check('가져온 글도 반영', (await PB.textContent('#feed')).includes('가져온 글 ' + G));
  await PB.screenshot({ path: SHOTS + '/home.png' });
  check('저장된 글은 그대로', (await api('apiThread', tB, id)).posts[0].content === RAW);

  // 알 수 없는 사용자에게 보낸 가져온 글은 답글로(이미 가져온 글, 새로 가져온 글, 고친 글, 되돌리기)
  const me = (await api('apiBootstrap', tA, {})).me.id;
  const tab = async k => (await api('apiUserPosts', tA, me, 0, null, k)).posts.map(p => p.content);
  const home = async () => (await api('apiTimeline', tB, 0)).posts.map(p => p.content);
  const M = 'https://rp.social/users/usera';
  const send = async (n, content, x) => { await api('apiImportMastodon', tA, { actorUri: M }, [Object.assign({ uri: M + '/statuses/' + n, createdAt: Date.now() - 1e6 + n, content, cw: '', visibility: 'public', mentions: [], replyUri: '' }, x)]); await api('apiImportFinish', tA); };
  await send(1, '@late.gone 첫 답글');
  await send(2, '이어 쓴 글', { replyUri: M + '/statuses/1' });
  await send(3, '@userb @late.gone@rp.social 둘에게');
  await send(4, '본문 중간의 @late.gone');
  await send(5, '@userb 살아 있는 계정에게');
  await send(6, '@late.gone2 다른 아이디');
  await api('apiCreatePost', tA, '@late.gone 사이트에서 쓴 글', 0, 0, '');
  const seen = (l, ...w) => w.every(x => l.some(t => t.includes(x))), none = (l, ...w) => !w.some(x => l.some(t => t.includes(x)));
  check('등록 전에는 글 탭', seen(await tab('first'), '첫 답글', '둘에게'));
  await PB.waitForFunction(() => /첫 답글/.test(document.querySelector('#feed').textContent), null, { timeout: 40000 }).catch(() => {});
  const r1 = await api('apiSetGone', tA, 'late.gone', true);
  let F = await tab('first'), R = await tab('reply'), H = await home();
  check('등록하면 이미 가져온 글이 답글 탭으로', r1.moved === 2 && seen(R, '첫 답글', '둘에게', '이어 쓴 글') && none(F, '첫 답글', '둘에게'), { r1, F, R });
  check('나머지는 글 탭 그대로', seen(F, '본문 중간의', '살아 있는 계정', '다른 아이디', '사이트에서 쓴 글'), F);
  check('홈에서는 이어 쓴 글까지 빠짐', none(H, '첫 답글', '둘에게', '이어 쓴 글') && seen(H, '본문 중간의', '살아 있는 계정', '사이트에서 쓴 글'), H);
  await PB.waitForFunction(() => !/첫 답글|이어 쓴 글/.test(document.querySelector('#feed').textContent), null, { timeout: 40000 });
  check('열려 있던 홈 화면에서도 빠짐', true);
  await send(7, '@late.gone 새로 가져온 글');
  check('새로 가져온 글도 바로 답글 탭', seen(await tab('reply'), '새로 가져온 글') && none(await home(), '새로 가져온 글'));
  await send(8, G + '에게 보낸 디스코드 글');
  check('가져올 때 이미 알 수 없는 사용자로 바뀐 글도', seen(await tab('reply'), '디스코드 글'));
  const e7 = (await api('apiUserPosts', tA, me, 0, null, 'reply')).posts.find(p => /새로 가져온/.test(p.content));
  const ed = await api('apiEditPost', tA, e7.id, '고친 새로 가져온 글', '');
  check('고쳐서 멘션이 없어지면 글 탭으로', !ed.orphan && seen(await tab('first'), '고친 새로'));
  const r2 = await api('apiSetGone', tA, 'late.gone', false);
  check('목록에서 삭제하면 글 탭과 홈으로 되돌아옴', r2.moved === 2 && seen(await tab('first'), '첫 답글', '둘에게') && seen(await home(), '첫 답글', '이어 쓴 글', '둘에게'), r2);

  const pub = await api('apiSetPublic', tA, id, true);
  const ref = id + '-' + pub.pubKey;
  const pp = (await api('apiPublicPost', ref)).post;
  check('공개 링크(로그인 없이)도 반영, 원래 아이디를 보내지 않음', pp.content.startsWith(G + ' 1, @old.name2') && pp.cw === G + ' CW' && !/@old\.name (?!7)/i.test(pp.content), pp);
  const PC = await open('', '#/p/' + ref);
  await PC.waitForSelector('.public-post .post-text', { state: 'attached' });
  check('공개 링크 화면', (await PC.textContent('.public-post .post-text')).startsWith(G + ' 1'));

  await PA.goto(BASE + '#/post/' + id);
  await PA.waitForSelector(`.post[data-id="${id}"]`);
  await PA.evaluate(i => openEdit(i), id).catch(() => PA.click(`.post[data-id="${id}"] [data-act="edit"]`));
  await PA.waitForSelector('#modal .composer textarea');
  check('글 수정 창에는 원래 글과 CW', (await PA.inputValue('#modal .composer textarea')) === RAW && (await PA.inputValue('#modal .composer [name=cw]')) === '@old.name CW');

  const PM = await open(tB, '#/settings', { width: 390, height: 844 });
  await PM.click('[data-set="gone"]');
  await PM.waitForSelector('#gone-list [data-gone]');
  check('휴대폰 폭에서 가로로 넘치지 않음', await PM.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await PM.screenshot({ path: SHOTS + '/phone.png' });
  await PM.click('#gone-list [data-gone="old.name"]');
  await PM.waitForFunction(() => !document.querySelector('#gone-list [data-gone="old.name"]'));
  await PB.waitForFunction(i => /^@Old\.Name 1/.test(document.querySelector(`#feed .post[data-id="${i}"] .post-text`).textContent), id, { timeout: 40000 });
  check('목록에서 삭제하면 원래대로', (await post(PB, id)).t.includes(G + '은 5'));
  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
