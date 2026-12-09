// SVG → PNG (크롬으로 그림). 사용: node make-png.js
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const DIR = __dirname;
const OUT = path.join(DIR, 'icons');
fs.mkdirSync(OUT, { recursive: true });
const svg = n => fs.readFileSync(path.join(DIR, n), 'utf8');
const jobs = [
  ['icon.svg', 'icon-512.png', 512], ['icon.svg', 'icon-192.png', 192], ['maskable.svg', 'maskable-512.png', 512],
  ['icon.svg', 'apple-touch-icon.png', 180], ['badge.svg', 'badge-72.png', 72],
  ['icon.svg', 'preview-32.png', 32], ['mark.svg', 'preview-mark-28.png', 28],
];
(async () => {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const p = await b.newPage();
  for (const [src, out, size] of jobs) {
    await p.setViewportSize({ width: size, height: size });
    await p.setContent(`<html><body style="margin:0;background:transparent">${svg(src).replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
    await p.screenshot({ path: path.join(OUT, out), omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  }
  await b.close();
  console.log('done');
})();
