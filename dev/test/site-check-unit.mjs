// 사이트 주소 확인(설정 → 사이트·관리 계정의 사이트 주소 저장): 지금 만든 화면을 이 사이트로 알아보는지. node site-check-unit.mjs
import fs from 'fs';
import { looksLikeSite } from '../worker/src/util.js';
const results = [];
const check = (name, cond) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name); };
const cf = fs.readFileSync(new URL('../worker/public/index.html', import.meta.url), 'utf8');
const lite = fs.readFileSync('/home/claude/rp-sns/site/index.html', 'utf8');
check('GitHub판 화면(app.webmanifest)을 이 사이트로 알아봄', /app\.webmanifest/.test(cf) && looksLikeSite(200, cf));
check('따로 올린 화면(manifest.webmanifest)도', /manifest\.webmanifest/.test(lite) && looksLikeSite(200, lite));
check('다른 사이트·오류 응답은 아님', !looksLikeSite(200, '<html><script src="app.js"></script></html>') && !looksLikeSite(404, cf) && !looksLikeSite(200, ''));
const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
