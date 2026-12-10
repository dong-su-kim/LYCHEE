// 화면 파일 줄이기(공백·주석 빼기, 안쪽 이름 줄이기). 원본(src/)은 그대로 두고 내보내는 파일만 줄입니다.
// esbuild는 리치의 wrangler가 함께 설치합니다. 찾지 못하면 줄이지 않고 그대로 씁니다.
// 사용: require('./minify').minify(코드, 'js' | 'css')
//       node tools/minify.js <JavaScript.html|Stylesheet.html> [출력 파일]  (Apps Script용 <script>·<style> 파일)
const fs = require('fs');
const path = require('path');

let esbuild = null;
for (const p of [process.cwd(), path.join(__dirname, '..'), path.join(__dirname, '..', '..'), '/home/claude/rp-cf/worker']) {
  try { esbuild = require(require.resolve('esbuild', { paths: [p] })); break; } catch (e) { /* 다음 곳 */ }
}

function minify(code, loader) {
  if (!esbuild) {
    if (!minify.warned) { console.warn('esbuild를 찾지 못해 화면 파일을 줄이지 않았습니다(동작은 같음).'); minify.warned = true; }
    return code;
  }
  // charset utf8: 한글을 \uXXXX로 바꾸지 않음(더 작고 읽기 쉬움)
  return esbuild.transformSync(code, { loader, minify: true, charset: 'utf8', legalComments: 'none' }).code;
}
module.exports = { minify };

if (require.main === module) {
  const src = process.argv[2];
  const out = process.argv[3] || src;
  const text = fs.readFileSync(src, 'utf8');
  const js = /^\s*<script>/.test(text);
  const inner = text.replace(/^\s*<(script|style)>\s*/, '').replace(/\s*<\/(script|style)>\s*$/, '\n');
  const small = minify(inner, js ? 'js' : 'css');
  if (js && /<\/script/i.test(small)) throw new Error('줄인 코드에 </script가 생겨 Apps Script 파일로 쓸 수 없습니다');
  fs.writeFileSync(out, js ? `<script>\n${small}</script>\n` : `<style>\n${small}</style>\n`);
  console.log(`${path.basename(src)}: ${text.length} → ${small.length}자`);
}
