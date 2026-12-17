// 공식 플러그인 모두 설치(GitHub Actions의 '공식 플러그인 모두 설치'와 '플러그인 설치'에 all을 넣었을 때 씁니다. 내 컴퓨터에서도 쓸 수 있어요)
// 쓰는 법: node tools/plugin-get-all.mjs [카탈로그 주소]
//   카탈로그(기본: wrangler.toml의 PLUGIN_CATALOG = 리치 플러그인 모음)에 있는 코드 플러그인을 모두 plugins/에 넣습니다.
//   이미 있는 플러그인은 새 판으로 바꿉니다(써 둔 플러그인 자료는 그대로). 파일마다 카탈로그의 해시와 맞춰 보는 것은 plugin-get.mjs와 같습니다.
//   빼고 싶은 플러그인은 환경 변수 SKIP에 id를 쉼표로(예: SKIP=insta,gp-example).
//   다른 플러그인이 있어야 하는 플러그인(requires)은 그 플러그인을 넣은 다음에 넣습니다.
//   설정형 플러그인(봇 명령·테마)은 사이트의 설정 → 플러그인에서 설치하므로 이름만 알려 줍니다.
//   하나를 받지 못해도 나머지는 계속합니다.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PDIR = path.join(ROOT, 'plugins');
const ID_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const fail = msg => { console.error('플러그인을 받지 못했습니다: ' + msg); process.exit(1); };
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };

// 카탈로그 주소 → index.json 주소(plugin-get.mjs와 같은 규칙)
function rawBase(u) {
  let m = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:tree|blob)\/([^/]+)\/(.+?)\/?$/.exec(u);
  if (m) return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}/${m[4].replace(/\/plugin\.json$/, '')}/`;
  m = /^(.*\/)plugin\.json$/.exec(u);
  if (m) return m[1];
  return u.endsWith('/') ? u : u + '/';
}
function catalogIndex(u) {
  const m = /^https:\/\/github\.com\/([^/]+)\/([^/#?]+?)(?:\.git)?\/?$/.exec(u);
  if (m) return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/HEAD/index.json`;
  if (/\.json$/.test(u)) return rawBase(u).replace(/\/$/, '');
  return rawBase(u) + 'index.json';
}
function catalogFromToml() {
  try {
    const m = /^\s*PLUGIN_CATALOG\s*=\s*"([^"]*)"/m.exec(fs.readFileSync(path.join(ROOT, 'wrangler.toml'), 'utf8'));
    return m ? m[1].trim() : '';
  } catch (e) { return ''; }
}
const okUrl = u => /^https:\/\/[^\s"'<>]{1,500}$/.test(u) || (process.env.LYCHEE_ALLOW_LOCAL === '1' && /^http:\/\/127\.0\.0\.1:\d+\//.test(u));

const given = String(process.argv[2] || '').trim();
const catIn = given && !/^(all|모두|\*)$/i.test(given) ? given : catalogFromToml();
if (!catIn) fail('카탈로그 주소가 없습니다. wrangler.toml의 PLUGIN_CATALOG에 카탈로그(index.json) 주소를 입력해 주세요.');
const cat = catalogIndex(catIn.replace(/[?#].*$/, ''));
if (!okUrl(cat)) fail(`카탈로그 주소는 https:// 로 시작해야 해요: ${cat}`);
let idx;
try {
  const res = await fetch(cat, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
  if (!res.ok) fail(`카탈로그를 받지 못했습니다(응답 ${res.status}): ${cat}`);
  idx = JSON.parse(await res.text());
} catch (e) { fail(`카탈로그에 연결하지 못했거나 올바른 JSON이 아닙니다: ${cat}`); }
const all = (Array.isArray(idx && idx.plugins) ? idx.plugins : []).filter(x => x && ID_RE.test(String(x.id || '')));
const skip = new Set(String(process.env.SKIP || '').split(/[\s,]+/).map(s => s.trim()).filter(Boolean));
const code = all.filter(x => x.kind === 'code' && !skip.has(x.id));
const data = all.filter(x => x.kind !== 'code');
if (!code.length) fail('카탈로그에 받을 코드 플러그인이 없습니다.');
console.log(`카탈로그: ${idx.name || cat} · 코드 플러그인 ${code.length}개${skip.size ? ` (뺀 것: ${[...skip].join(', ')})` : ''}`);

const done = { added: [], updated: [], same: [], failed: [] };
let left = code.slice();
// 다른 플러그인이 있어야 하는 것은 그 플러그인을 넣은 뒤 다시(더 넣을 수 있는 것이 없을 때까지)
for (let pass = 0; left.length && pass < 5; pass++) {
  const later = [];
  for (const ent of left) {
    const before = readJson(path.join(PDIR, ent.id, 'plugin.json'));
    const r = spawnSync(process.execPath, [path.join(ROOT, 'tools/plugin-get.mjs'), ent.id, catIn], { cwd: ROOT, encoding: 'utf8', env: Object.assign({}, process.env, { GITHUB_STEP_SUMMARY: '' }) });
    if (r.status !== 0) {
      const why = String(r.stderr || r.stdout || '').trim().split('\n').pop().replace(/^플러그인을 받지 못했습니다: /, '');
      if (/있어야 설치할 수 있습니다/.test(why)) { later.push(Object.assign({}, ent, { why })); continue; }
      done.failed.push({ id: ent.id, name: ent.name || ent.id, why });
      console.log(`× ${ent.name || ent.id}: 받지 못했습니다 — ${why}`);
      continue;
    }
    const after = readJson(path.join(PDIR, ent.id, 'plugin.json')) || {};
    if (!before) { done.added.push({ id: ent.id, name: after.name || ent.id, version: after.version || '' }); console.log(`+ ${after.name || ent.id} ${after.version || ''}`); }
    else if (String(before.version || '') !== String(after.version || '')) { done.updated.push({ id: ent.id, name: after.name || ent.id, from: before.version || '?', to: after.version || '?' }); console.log(`↑ ${after.name || ent.id}: ${before.version || '?'} → ${after.version || '?'}`); }
    else { done.same.push({ id: ent.id, name: after.name || ent.id, version: after.version || '' }); console.log(`= ${after.name || ent.id} ${after.version || ''} (같은 판)`); }
  }
  if (later.length === left.length) { later.forEach(x => { done.failed.push({ id: x.id, name: x.name || x.id, why: x.why }); console.log(`× ${x.name || x.id}: ${x.why}`); }); break; }
  left = later;
}
console.log(`새로 넣음 ${done.added.length}개, 새 판 ${done.updated.length}개, 같은 판 ${done.same.length}개, 받지 못함 ${done.failed.length}개`);
if (data.length) console.log(`설정형 플러그인 ${data.length}개(${data.map(x => x.name || x.id).join(', ')})는 사이트의 설정 → 플러그인에서 설치합니다.`);
if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = ['### 공식 플러그인 모두 설치', ''];
  done.added.forEach(x => lines.push(`- 새로 넣음: ${x.name}(\`${x.id}\`) ${x.version}`));
  done.updated.forEach(x => lines.push(`- 새 판: ${x.name}(\`${x.id}\`) ${x.from} → ${x.to}`));
  done.same.forEach(x => lines.push(`- 그대로: ${x.name}(\`${x.id}\`) ${x.version}`));
  done.failed.forEach(x => lines.push(`- 받지 못함: ${x.name}(\`${x.id}\`) — ${x.why}`));
  if (data.length) lines.push('', `설정형 플러그인(${data.map(x => x.name || x.id).join(', ')})은 사이트의 설정 → 플러그인에서 설치합니다.`);
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
}
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `added=${done.added.map(x => x.id).join(', ')}\nupdated=${done.updated.map(x => x.id).join(', ')}\n`);
// 하나도 넣지 못했으면 실패로(저장소에 올릴 것이 없음)
if (!done.added.length && !done.updated.length && !done.same.length) process.exit(1);
