// Local stand-in for the Apps Script web app: runs src/Code.gs unchanged on top of mock-gas.js
// and serves Index.html with the same template variables doGet() provides.
const http = require('http');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = process.env.LITE_SRC || path.join(__dirname, '..', 'src'); // LITE_SRC: 줄인(minify) 화면 파일로 시험할 때
const SITE = path.join(__dirname, '..', 'site');
const PORT = Number(process.env.PORT || 8787);
const API_PORT = PORT + 1;
const knobs = { slow: {}, fail: {} };
const LATENCY = Number(process.env.LATENCY || 60);
// MODE=static: Cloudflare Pages에 올릴 site/ 폴더를 이 주소에서, Apps Script 창구(doPost)는 다른 포트에서 흉내 냅니다
const MODE = process.env.MODE || 'gas';
const SITE_URL = process.env.SITE_URL !== undefined ? process.env.SITE_URL : 'https://rp.example.test/';

const ctx = vm.createContext({ console, TextEncoder, crypto: globalThis.crypto, Buffer, setTimeout });
vm.runInContext(fs.readFileSync(path.join(__dirname, 'mock-gas.js'), 'utf8'), ctx, { filename: 'mock-gas.js' });
vm.runInContext(fs.readFileSync(path.join(SRC, 'Code.gs'), 'utf8').replace("INVITE_CODE: 'change-me'", "INVITE_CODE: 'lychee-test-invite-2026'"), ctx, { filename: 'Code.gs' });
require('./exec-reset')(ctx);
const newExecution = vm.runInContext('(function () { PROPS_SNAP_ = null; })', ctx);
ctx.__MOCK.activeEmail = ctx.__MOCK.owner; // 편집기에서 주인이 실행
ctx.setup();
ctx.__MOCK.activeEmail = '';

function render(query) {
  const read = n => fs.readFileSync(path.join(SRC, n + '.html'), 'utf8');
  // doGet(e)처럼 ?post=번호 를 openPost로 넘깁니다
  const post = Math.max(0, Math.floor(Number(new URLSearchParams(query || '').get('post')) || 0));
  ctx.__openPost = post;
  const pref = new URLSearchParams(query || '').get('p') || '';
  ctx.__publicRef = /^\d{1,9}-[A-Za-z0-9_-]{16,40}$/.test(pref) ? pref : '';
  newExecution();
  const cfg = vm.runInContext('(function () { const c = publicConfig_(); if (__openPost) c.openPost = __openPost; if (__publicRef) c.publicRef = __publicRef; return JSON.stringify(c).replace(/</g, "\\\\u003c"); })()', ctx);
  const title = vm.runInContext('readTheme_().siteTitle || CONFIG.SITE_TITLE', ctx);
  const themeJson = vm.runInContext('JSON.stringify({ theme: readTheme_(), v: themeV_() }).replace(/</g, "\\\\u003c")', ctx);
  let html = read('Index')
    .replace(/<\?!= include\('(\w+)'\); \?>/g, (_, n) => read(n))
    .replace(/<\?!= cfgJson \?>/g, cfg)
    .replace(/<\?!= themeJson \?>/g, () => themeJson)
    .replace(/<\?= siteTitle \?>/g, title.replace(/&/g, '&amp;').replace(/</g, '&lt;'));
  if (/<\?/.test(html)) throw new Error('unprocessed scriptlet left in template');
  if (fs.existsSync(path.join(__dirname, 'fonts.css'))) {
    html = html.replace(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis[^>]+>/, '<link rel="stylesheet" href="/fonts.css">');
  }
  // doGet()의 addMetaTag('viewport', …)와 setTitle()을 흉내
  return html.replace('<head>', '<head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>' + title + '</title><script src="/gsr.js"></script>');
}

const GSR = `(${function () {
  function runner(h) {
    return new Proxy({}, {
      get(_, prop) {
        if (prop === 'withSuccessHandler') return f => runner(Object.assign({}, h, { ok: f }));
        if (prop === 'withFailureHandler') return f => runner(Object.assign({}, h, { fail: f }));
        if (prop === 'withUserObject') return o => runner(Object.assign({}, h, { uo: o }));
        return (...args) => {
          fetch('/run/' + prop, { method: 'POST', body: JSON.stringify(args) })
            .then(r => r.json())
            .then(r => { if (r.ok) h.ok && h.ok(r.value, h.uo); else h.fail && h.fail(new Error(r.message), h.uo); })
            .catch(() => h.fail && h.fail(new Error('NetworkError: Connection failure due to HTTP 0'), h.uo));
        };
      },
    });
  }
  window.google = { script: { run: runner({}) } };
}})();`;

const stats = { calls: {} };
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.json': 'application/json' };
// _headers의 CSP를 그대로 쓰되, 이 시험용 창구 주소만 더 허용합니다
function siteHeaders() {
  const raw = fs.readFileSync(path.join(SITE, '_headers'), 'utf8');
  const m = raw.match(/Content-Security-Policy: (.+)/);
  const csp = m[1].replace("connect-src 'self'", "connect-src 'self' http://localhost:" + API_PORT);
  return { 'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff' };
}
function serveSite(req, res) {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/' || p === '') p = '/index.html';
  const f = path.join(SITE, p);
  if (!f.startsWith(SITE) || !fs.existsSync(f) || fs.statSync(f).isDirectory() || path.basename(f) === '_headers') return false;
  let body = fs.readFileSync(f);
  const ext = path.extname(f);
  if (p === '/config.js') {
    body = `window.RP_SITE = { api: 'http://localhost:${API_PORT}/exec', siteUrl: '${SITE_URL}' };`;
  } else if (p === '/index.html' && fs.existsSync(path.join(__dirname, 'fonts.css'))) {
    body = String(body).replace(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis[^>]+>/, '<link rel="stylesheet" href="/fonts.css">');
  }
  res.writeHead(200, Object.assign({ 'content-type': TYPES[ext] || 'application/octet-stream', 'cache-control': 'no-cache' }, siteHeaders()));
  res.end(body);
  return true;
}
const server = http.createServer((req, res) => {
  if (MODE === 'static' && req.method === 'GET' && !/^\/(__|run\/|fonts|gsr\.js|favicon)/.test(req.url) && serveSite(req, res)) return;
  if (req.method === 'GET' && (req.url === '/' || req.url.startsWith('/?'))) {
    try { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(render(req.url.split('?')[1])); }
    catch (e) { res.writeHead(500); res.end(String(e.stack)); }
    return;
  }
  if (req.url.startsWith('/__fetchbody?')) { // 테스트용: 이 주소를 가져오면 돌려줄 본문(사이트 주소 확인 흉내)
    // 본문은 주소(?body=)나, 길면 POST 본문으로 받습니다(주소 길이 제한 16KB)
    const q = new URLSearchParams(req.url.split('?')[1]);
    const save = body => {
      ctx.__MOCK.fetchBodies = ctx.__MOCK.fetchBodies || {};
      ctx.__MOCK.fetchBodies[q.get('url')] = body;
      res.writeHead(200); res.end('ok');
    };
    if (req.method === 'POST') { let d = ''; req.setEncoding('utf8'); req.on('data', c => { d += c; }); req.on('end', () => save(d)); }
    else save(q.get('body'));
    return;
  }
  if (req.url.startsWith('/__cache?del=')) { // 테스트용: 화면 보는 중·알림 간격 기록 지우기
    ctx.__MOCK.cache.delete(decodeURIComponent(req.url.split('=')[1]));
    res.writeHead(200); res.end('ok'); return;
  }
  if (req.url.startsWith('/__file?id=')) { // 테스트용: 흉내 드라이브 파일 내용
    const f = ctx.__MOCK.files[decodeURIComponent(req.url.split('=')[1])];
    if (!f) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': f.mime || 'application/octet-stream' });
    res.end(Array.isArray(f.content) ? Buffer.from(f.content.map(x => x & 255)) : Buffer.from(String(f.content || '')));
    return;
  }
  if (req.url === '/favicon.ico') { res.writeHead(204); res.end(); return; }
  if (req.url === '/gsr.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(GSR); return; }
  if (req.url.startsWith('/fonts')) {
    const f = path.join(__dirname, req.url.split('?')[0]);
    if (f.startsWith(__dirname) && fs.existsSync(f)) {
      res.writeHead(200, { 'content-type': f.endsWith('.css') ? 'text/css' : 'font/woff2' });
      fs.createReadStream(f).pipe(res);
      return;
    }
  }
  if (req.url === '/__state') {
    res.writeHead(200, { 'content-type': 'application/json' });
    const M = ctx.__MOCK;
    res.end(JSON.stringify({
      sheets: M.ss.sheets.map(s => ({ name: s.name, maxRows: s.maxRows, rows: s.data })),
      props: M.props, cacheKeys: Array.from(M.cache.keys()), formulaWrites: M.formulaWrites, files: Array.from(new Set(Object.values(M.files))).map(f => ({ name: f.name, mime: f.mime, trashed: f.trashed, sharing: f.sharing, folder: f.folderId, size: String(f.content || '').length,
        sheets: f.ss ? f.ss.sheets.map(sh => ({ name: sh.name, rows: sh.data })) : undefined })),
      calls: stats.calls, mails: M.mails, fetches: M.fetches, preflight: stats.preflight || 0, execTypes: stats.execTypes || {},
    }));
    return;
  }
  // 테스트용: 특정 함수를 느리게(/__slow?fn=..&ms=..) 또는 다음 n번 실패하게(/__fail?fn=..&n=..)
  if (req.url.startsWith('/__slow?') || req.url.startsWith('/__fail?')) {
    const q = new URLSearchParams(req.url.split('?')[1]);
    if (req.url.startsWith('/__slow')) knobs.slow[q.get('fn')] = Number(q.get('ms')) || 0;
    else knobs.fail[q.get('fn')] = Number(q.get('n')) || 0;
    res.writeHead(200); res.end('ok'); return;
  }
  if (req.method === 'POST' && req.url.startsWith('/run/')) {
    const fn = req.url.slice(5);
    if (knobs.fail[fn] > 0) {
      knobs.fail[fn]--;
      setTimeout(() => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, message: 'Error: 일부러 낸 실패' })); }, LATENCY + (knobs.slow[fn] || 0));
      return;
    }
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      setTimeout(() => {
        let out;
        try {
          if (fn.endsWith('_') || typeof ctx[fn] !== 'function') throw new Error('Script function not found: ' + fn);
          stats.calls[fn] = (stats.calls[fn] || 0) + 1;
          const args = JSON.parse(body || '[]');
          const value = ctx[fn](...args);
          out = { ok: true, value: value === undefined ? null : JSON.parse(JSON.stringify(value)) };
        } catch (e) {
          out = { ok: false, message: 'Error: ' + (e && e.message ? e.message : String(e)) };
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(out));
      }, LATENCY + (knobs.slow[fn] || 0));
    });
    return;
  }
  res.writeHead(404); res.end('not found');
});
server.listen(PORT, () => console.log('harness on http://localhost:' + PORT + ' mode=' + MODE));

// Apps Script 웹 앱 창구 흉내: text/plain POST만 받고, OPTIONS(사전 확인)에는 답하지 않습니다(진짜 Apps Script처럼)
http.createServer((req, res) => {
  if (req.method === 'OPTIONS') { stats.preflight = (stats.preflight || 0) + 1; res.writeHead(405); res.end(); return; }
  if (req.method !== 'POST' || !req.url.startsWith('/exec')) { res.writeHead(404); res.end(); return; }
  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', () => {
    let fn0 = '';
    try { fn0 = JSON.parse(body).fn; } catch (e) { /* noop */ }
    if (knobs.fail[fn0] > 0) {
      knobs.fail[fn0]--;
      setTimeout(() => { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' }); res.end(JSON.stringify({ ok: false, error: '일부러 낸 실패' })); }, LATENCY + (knobs.slow[fn0] || 0));
      return;
    }
    setTimeout(() => {
      let fn = '';
      try { fn = JSON.parse(body).fn; } catch (e) { /* noop */ }
      stats.calls[fn] = (stats.calls[fn] || 0) + 1;
      stats.execTypes = stats.execTypes || {};
      stats.execTypes[req.headers['content-type']] = (stats.execTypes[req.headers['content-type']] || 0) + 1;
      const out = ctx.doPost({ postData: { contents: body } });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' });
      res.end(out.getContent());
    }, LATENCY + (knobs.slow[fn0] || 0));
  });
}).listen(API_PORT, () => console.log('exec on http://localhost:' + API_PORT + '/exec'));
