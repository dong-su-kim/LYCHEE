// 사이트 폴더(rp-sns/site)를 그대로 내보내고, config.js만 로컬 Worker를 가리키게 바꿉니다
const http = require('http');
const fs = require('fs');
const path = require('path');
const ROOT = process.env.SITE_DIR || '/home/claude/rp-sns/site';
const API = process.env.API || 'http://127.0.0.1:8787';
const PORT = Number(process.env.PORT || 8080);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };
http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/config.js') {
    res.writeHead(200, { 'Content-Type': TYPES['.js'], 'Cache-Control': 'no-store' });
    res.end(`window.RP_SITE = { api: '${API}', siteUrl: '' };`);
    return;
  }
  if (p === '/') p = '/index.html';
  const f = path.join(ROOT, path.normalize(p));
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(f).pipe(res);
}).listen(PORT, () => console.log('site on http://localhost:' + PORT));
