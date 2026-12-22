const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
// 창(모달) 안쪽 여백: 머리 아래 내용이 창 가장자리에 붙지 않는지(구분 이름 변경 등). node ui-modal-spacing.js
const BASE = 'http://127.0.0.1:8787/';
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
(async () => {
  const tA = await signup('lothar', 'pw-lothar-1'); await signup('elena', 'pw-elena-1');
  const au = (await api('apiSaveAu', tA, { name: '제국 AU' })).id;
  const p = await api('apiCreatePost', tA, '시험 글', 0, au, '');
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  for (const vp of [{ width: 1100, height: 900 }, { width: 390, height: 844 }]) {
    const c = await b.newContext({ viewport: vp });
    await c.addInitScript(t => localStorage.setItem('rp.token', t), tA);
    const P = await c.newPage();
    const measure = async name => {
      await P.waitForSelector('#modal .modal-card');
      await P.waitForTimeout(250);
      const m = await P.evaluate(() => {
        const card = document.querySelector('#modal .modal-card');
        const cr = card.getBoundingClientRect();
        let minL = 1e9, maxR = -1e9, maxB = -1e9;
        card.querySelectorAll('input, textarea, select, button, p, label, h4, img, .row').forEach(e => {
          if (e.closest('.modal-head')) return;
          const r = e.getBoundingClientRect(); if (!r.width || !r.height) return;
          minL = Math.min(minL, r.left); maxR = Math.max(maxR, r.right); maxB = Math.max(maxB, r.bottom);
        });
        return { left: Math.round(minL - cr.left), right: Math.round(cr.right - maxR), bottom: Math.round(cr.top + card.scrollHeight - (maxB + card.scrollTop)) };
      });
      check(`${vp.width}px ${name}: 안쪽 여백(왼쪽·오른쪽·아래 12px 이상)`, m.left >= 12 && m.right >= 12 && m.bottom >= 12, m);
      await P.keyboard.press('Escape'); await P.waitForTimeout(200);
    };
    await P.goto(BASE + '#/aus'); await P.waitForSelector(`[data-act="au-rename"][data-au="${au}"]`);
    await P.click(`[data-act="au-rename"][data-au="${au}"]`); await measure('구분 이름 변경');
    await P.click(`[data-act="au-persona"][data-au="${au}"]`); await measure('구분 프로필');
    await P.goto(BASE + '#/post/' + p.id); await P.reload(); await P.waitForSelector(`[data-act="share"][data-id="${p.id}"]`);
    await P.$eval(`[data-act="share"][data-id="${p.id}"]`, e => e.click()); await measure('링크 공유');
    await P.evaluate(id => { openThreadAu ? 0 : 0; }, p.id).catch(() => {});
    await c.close();
  }
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
