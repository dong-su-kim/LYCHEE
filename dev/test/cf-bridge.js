// 기존 화면 시험(rp-sns/harness/test-*.js)을 새 서버(Cloudflare 로컬)에 그대로 돌리기 위한 다리.
//   :8787  사이트(site/) + /run/<함수>(시험 준비용 호출, 비밀번호는 여기서 증명값으로 바꿈) + /__slow·/__fail·/__state
//   :8788  /exec/api → Worker /api, /exec/ws → Worker /ws (시험 파일이 8788/exec 요청을 세기 때문에 같은 자리)
// Worker는 wrangler dev --port 8790 으로 띄워 둡니다(reset.sh 8790).
const http = require('http');
const net = require('net');
const fs = require('fs');
const path = require('path');
const nodeCrypto = require('crypto');
const { execFileSync } = require('child_process');

const SITE = '/home/claude/rp-sns/site';
const WORKER = { host: '127.0.0.1', port: Number(process.env.WORKER_PORT || 8790) };
const LATENCY = Number(process.env.LATENCY || 60);
const knobs = { slow: {}, fail: {} };
const stats = { calls: {} };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };

function workerRpc(fn, args) {
  return fetch(`http://${WORKER.host}:${WORKER.port}/api`, { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json());
}
const pbkdf2 = (pw, salt, it) => nodeCrypto.pbkdf2Sync(Buffer.from(String(pw)), Buffer.from(salt, 'base64'), it, 32, 'sha256').toString('base64');
function newPw(pw) {
  const salt = nodeCrypto.randomBytes(16).toString('base64');
  return { salt, it: 600000, proof: pbkdf2(pw, salt, 600000) };
}
async function current(handle, pw) {
  const s = (await workerRpc('apiLoginSalt', [{ handle }])).value;
  return { proof: pbkdf2(pw, s.salt, s.it), next: s.upgrade ? newPw(pw) : undefined };
}
/** 시험 파일은 비밀번호를 그대로 넘기므로, 브라우저가 하듯 증명값으로 바꿉니다 */
async function prep(fn, args) {
  if (fn === 'apiSignup') { const f = args[0] || {}; return [Object.assign({ handle: f.handle, invite: f.invite }, newPw(f.password || ''))]; }
  if (fn === 'apiLogin') { const f = args[0] || {}; return [Object.assign({ handle: f.handle }, await current(f.handle, f.password || ''))]; }
  return args;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const HARNESS = '/home/claude/rp-sns/harness';
// 실제 배포와 같은 보안 정책(CSP)을 쓰되, 시험용 창구 주소만 더 허용합니다
function siteHeaders() {
  const raw = fs.readFileSync(path.join(SITE, '_headers'), 'utf8');
  const csp = raw.match(/Content-Security-Policy: (.+)/)[1].replace("connect-src 'self'", "connect-src 'self' http://localhost:8788 ws://localhost:8788");
  return { 'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff' };
}

// ── 사이트 + 시험용 창구 ──
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'POST' && url.pathname.startsWith('/run/')) {
    const fn = url.pathname.slice(5);
    let body = '';
    for await (const ch of req) body += ch;
    await sleep(LATENCY + (knobs.slow[fn] || 0));
    let out;
    try {
      const r = await workerRpc(fn, await prep(fn, JSON.parse(body || '[]')));
      out = r.ok ? { ok: true, value: r.value } : { ok: false, message: 'Error: ' + r.error };
    } catch (e) { out = { ok: false, message: 'Error: ' + e.message }; }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(out));
    return;
  }
  if (url.pathname === '/__slow' || url.pathname === '/__fail') {
    if (url.pathname === '/__slow') knobs.slow[url.searchParams.get('fn')] = Number(url.searchParams.get('ms')) || 0;
    else knobs.fail[url.searchParams.get('fn')] = Number(url.searchParams.get('n')) || 0;
    res.writeHead(200); res.end('ok'); return;
  }
  if (url.pathname === '/__state') {
    let props = {};
    try {
      const rows = JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--json', '--command', "SELECT k, v FROM meta WHERE k = 'site_url'"],
        { cwd: '/home/claude/rp-cf/worker', stdio: ['ignore', 'pipe', 'ignore'] }).toString())[0].results;
      rows.forEach(r => { if (r.k === 'site_url') props.SITE_URL = r.v; });
    } catch (e) { /* noop */ }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ calls: stats.calls, props, fetches: [], cacheKeys: [] }));
    return;
  }
  if (url.pathname === '/config.js') {
    res.writeHead(200, { 'content-type': TYPES['.js'], 'cache-control': 'no-store' });
    res.end(`window.RP_SITE = { api: 'http://localhost:8788/exec', backend: 'cf', siteUrl: '${process.env.SITE_URL || ''}' };`);
    return;
  }
  if (url.pathname.startsWith('/fonts')) { // 시험용 글꼴(바깥 연결 없이)
    const f = path.join(HARNESS, url.pathname);
    if (f.startsWith(HARNESS) && fs.existsSync(f)) { res.writeHead(200, { 'content-type': f.endsWith('.css') ? 'text/css' : 'font/woff2' }); fs.createReadStream(f).pipe(res); return; }
  }
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  const f = path.join(SITE, path.normalize(p));
  if (!f.startsWith(SITE) || !fs.existsSync(f) || fs.statSync(f).isDirectory() || path.basename(f) === '_headers') { res.writeHead(404); res.end('not found'); return; }
  let body = fs.readFileSync(f);
  if (p === '/index.html' && fs.existsSync(path.join(HARNESS, 'fonts.css'))) {
    body = String(body).replace(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis[^>]+>/, '<link rel="stylesheet" href="/fonts.css">');
  }
  res.writeHead(200, Object.assign({ 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }, siteHeaders()));
  res.end(body);
}).listen(8787, () => console.log('site on http://localhost:8787'));

// ── 서버 창구(8788/exec) → Worker ──
const api = http.createServer(async (req, res) => {
  const cors = { 'access-control-allow-origin': '*' };
  if (req.method === 'OPTIONS') { res.writeHead(204, Object.assign({ 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST' }, cors)); res.end(); return; }
  if (req.method !== 'POST' || req.url !== '/exec/api') { res.writeHead(404, cors); res.end(); return; }
  let body = '';
  for await (const ch of req) body += ch;
  let fn = '';
  try { fn = JSON.parse(body).fn; } catch (e) { /* noop */ }
  stats.calls[fn] = (stats.calls[fn] || 0) + 1;
  await sleep(LATENCY + (knobs.slow[fn] || 0));
  if (knobs.fail[fn] > 0) {
    knobs.fail[fn]--;
    res.writeHead(200, Object.assign({ 'content-type': 'application/json' }, cors));
    res.end(JSON.stringify({ ok: false, error: '일부러 낸 실패' }));
    return;
  }
  try {
    const r = await fetch(`http://${WORKER.host}:${WORKER.port}/api`, { method: 'POST', body });
    res.writeHead(r.status, Object.assign({ 'content-type': 'application/json' }, cors));
    res.end(await r.text());
  } catch (e) { res.writeHead(502, cors); res.end(); }
});
// 실시간 연결: 요청 머리글을 고쳐 Worker로 그대로 이어 줍니다
api.on('upgrade', (req, sock, head) => {
  if (!req.url.startsWith('/exec/ws')) { sock.destroy(); return; }
  const up = net.connect(WORKER.port, WORKER.host, () => {
    const lines = [`GET /ws HTTP/1.1`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const k = req.rawHeaders[i];
      lines.push(k + ': ' + (/^host$/i.test(k) ? `${WORKER.host}:${WORKER.port}` : req.rawHeaders[i + 1]));
    }
    up.write(lines.join('\r\n') + '\r\n\r\n');
    if (head && head.length) up.write(head);
    up.pipe(sock);
    sock.pipe(up);
  });
  up.on('error', () => sock.destroy());
  sock.on('error', () => up.destroy());
});
api.listen(8788, () => console.log('api bridge on http://localhost:8788/exec → worker :' + WORKER.port));
