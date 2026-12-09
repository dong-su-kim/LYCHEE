// 앱 아이콘(PNG)을 사이트의 두 가닥 표시로 만듭니다
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const path = require('path');
const OUT = path.join(__dirname, 'icons');
const mark = (c1, c2, sw) => `<path d="M8 4c0 9 24 7 24 16S8 27 8 36" fill="none" stroke="${c1}" stroke-width="${sw}" stroke-linecap="round"/>
  <path d="M32 4c0 9-24 7-24 16s24 7 24 16" fill="none" stroke="${c2}" stroke-width="${sw}" stroke-linecap="round"/>`;
const svg = (size, scale, bg, c1, c2, sw) => {
  const inner = 40 / scale, off = (inner - 40) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${-off} ${-off} ${inner} ${inner}">
    ${bg ? `<rect x="${-off}" y="${-off}" width="${inner}" height="${inner}" fill="${bg}"/>` : ''}${mark(c1, c2, sw)}</svg>`;
};
const BG = '#f3f2f7', C1 = '#c8456b', C2 = '#2f78b7';
const list = [
  ['icon-192.png', 192, 0.62, BG, C1, C2, 3.6],
  ['icon-512.png', 512, 0.62, BG, C1, C2, 3.6],
  ['apple-touch-icon.png', 180, 0.6, BG, C1, C2, 3.6],
  ['maskable-512.png', 512, 0.48, BG, C1, C2, 3.8],
  ['badge-72.png', 72, 0.78, '', '#ffffff', '#ffffff', 4.4],
];
(async () => {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const p = await b.newPage();
  for (const [name, size, scale, bg, c1, c2, sw] of list) {
    await p.setViewportSize({ width: size, height: size });
    await p.setContent(`<html><body style="margin:0;background:transparent">${svg(size, scale, bg, c1, c2, sw)}</body></html>`);
    await p.screenshot({ path: path.join(OUT, name), omitBackground: !bg, clip: { x: 0, y: 0, width: size, height: size } });
  }
  await b.close();
  console.log('icons done');
})();
