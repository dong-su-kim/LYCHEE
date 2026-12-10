// 화면: 설정 → 알림에서 이 기기의 앱 알림 조건(알릴 글·보고 있을 때 보내지 않기·글 앞부분)을 바로 저장
// 헤드리스 크롬은 실제 푸시 서비스에 닿지 않아 브라우저의 구독 기능을 가짜 구독(127.0.0.1)으로 바꿉니다(서버는 DEV_ALLOW_LOCAL로 허용)
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-push-prefs.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };

(async () => {
  const tB = await signup('elena', 'pw-elena-1');
  await signup('lothar', 'pw-lothar-1');
  const ecdh = nodeCrypto.createECDH('prime256v1'); ecdh.generateKeys();
  const SUB = { endpoint: 'http://127.0.0.1:9912/push/ui-phone', keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: nodeCrypto.randomBytes(16).toString('base64url') } };

  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const ctx = await b.newContext({ viewport: { width: 1100, height: 1000 } });
  await ctx.addInitScript(t => localStorage.setItem('rp.token', t), tB);
  await ctx.addInitScript(sub => {
    Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
    Notification.requestPermission = async () => 'granted';
    const make = () => ({ endpoint: sub.endpoint, options: { applicationServerKey: null }, toJSON: () => sub,
      unsubscribe: async () => { localStorage.removeItem('test.sub'); return true; } });
    PushManager.prototype.getSubscription = async function () { return localStorage.getItem('test.sub') ? make() : null; };
    PushManager.prototype.subscribe = async function () { localStorage.setItem('test.sub', '1'); return make(); };
  }, SUB);
  const P = await ctx.newPage();
  P.on('pageerror', e => errors.push(String(e)));
  P.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); });
  await P.goto(BASE + '#/settings/notify');
  await P.reload();
  await P.waitForSelector('#push-box [data-act="push-on"]:not([hidden])', { timeout: 10000 });
  check('켜기 전에는 이 기기 조건이 숨겨짐', await P.$eval('#push-prefs', el => el.hidden));
  const labels = await P.evaluate(() => ({ h: [...document.querySelectorAll('#notify-form h3')].map(h => h.textContent), btn: document.querySelector('#notify-form [type=submit]').textContent, legend: [...document.querySelectorAll('#notify-form legend')].map(l => l.textContent) }));
  check('이메일 칸은 따로 제목·저장 단추', labels.h.includes('이메일 알림') && labels.btn === '이메일 알림 저장' && labels.legend.some(l => l === '이메일 알림 조건'), labels);

  await P.click('#push-box [data-act="push-on"]');
  await P.waitForSelector('#push-prefs:not([hidden])', { timeout: 10000 });
  const start = await P.evaluate(() => ({ ev: document.querySelector('input[name=pEvents]:checked').value, away: document.querySelector('input[name=pOnlyAway]').checked, pv: document.querySelector('input[name=pPreview]').checked }));
  check('켜면 이 기기 조건이 보이고 계정 기본값으로 시작', start.ev === 'mentions' && start.away === true && start.pv === false, start);

  await P.click('input[name=pEvents][value=all]');
  await P.waitForFunction(() => /저장했습니다/.test(document.querySelector('#push-prefs-state').textContent), null, { timeout: 8000 }).catch(() => {});
  let n = await api('apiGetNotify', tB);
  check('알릴 글을 바꾸면 바로 저장', n.push.devices.length === 1 && n.push.devices[0].events === 'all', n.push.devices);
  check('이메일(계정) 설정은 그대로', n.events === 'mentions', n);
  await P.click('input[name=pPreview]');
  await P.waitForTimeout(800);
  await P.click('input[name=pOnlyAway]');
  await P.waitForTimeout(800);
  n = await api('apiGetNotify', tB);
  check('글 앞부분·보고 있을 때 보내지 않기도 바로 저장', n.push.devices[0].preview === true && n.push.devices[0].onlyAway === false, n.push.devices);
  check('기기 목록에 조건 요약', /\(모든 글\)/.test(await P.$eval('#push-devices', el => el.textContent)), await P.$eval('#push-devices', el => el.textContent));

  await P.reload();
  await P.waitForSelector('#push-prefs:not([hidden])', { timeout: 10000 });
  const after = await P.evaluate(() => ({ ev: document.querySelector('input[name=pEvents]:checked').value, away: document.querySelector('input[name=pOnlyAway]').checked, pv: document.querySelector('input[name=pPreview]').checked }));
  check('다시 열어도 이 기기 조건 그대로', after.ev === 'all' && after.away === false && after.pv === true, after);

  await P.click('#push-box [data-act="push-off"]');
  await P.waitForSelector('#push-box [data-act="push-on"]:not([hidden])', { timeout: 10000 });
  check('끄면 이 기기 조건 숨김', await P.$eval('#push-prefs', el => el.hidden));

  check('화면 오류 없음', errors.length === 0, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
