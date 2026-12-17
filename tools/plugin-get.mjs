// 코드 플러그인 받기(GitHub Actions의 '플러그인 설치'가 씁니다. 내 컴퓨터에서도 쓸 수 있어요)
// 쓰는 법: node tools/plugin-get.mjs <원본> [카탈로그 주소]
//   <원본>: 카탈로그 id(예: poll) · 카탈로그 주소#id(예: https://github.com/계정/저장소#poll)
//           · plugin.json 주소 · 플러그인 폴더 주소 · GitHub 폴더 주소(https://github.com/계정/저장소/tree/main/plugins/poll)
//           · all(카탈로그의 코드 플러그인 모두. tools/plugin-get-all.mjs)
//   카탈로그 id만 주고 카탈로그 주소를 안 주면 wrangler.toml의 PLUGIN_CATALOG를 씁니다
// 카탈로그로 받으면 카탈로그(index.json)에 적힌 파일별 sha256과 받은 파일을 맞춰 보고, 다르면 설치하지 않습니다.
// 폴더 주소로 받거나 카탈로그에 해시가 없으면 맞춰 볼 수 없어 그렇다고 알립니다.
// 받은 파일은 plugins/<id>/ 에 넣습니다(같은 id가 있으면 새 판으로 바꿈). 받은 곳과 해시는 plugins/<id>/source.json에 적어 둡니다.
// 저장소에 올리는 일(git)은 워크플로가 합니다.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ID_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const FILE_RE = /^[A-Za-z0-9._-]{1,60}\.(m?js|css)$/;
const MAX = 512 * 1024;
const fail = msg => { console.error('플러그인을 받지 못했습니다: ' + msg); process.exit(1); };
// 시험용: LYCHEE_ALLOW_LOCAL=1 이면 http://127.0.0.1 주소도 받습니다
const okUrl = u => /^https:\/\/[^\s"'<>]{1,500}$/.test(u) || (process.env.LYCHEE_ALLOW_LOCAL === '1' && /^http:\/\/127\.0\.0\.1:\d+\//.test(u));

/** → { text, sha }: sha는 받은 바이트 그대로의 sha256(16진수) */
async function get(url, what) {
  if (!okUrl(url)) fail(`${what} 주소는 https:// 로 시작해야 해요: ${url}`);
  let res;
  try { res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15000) }); } catch (e) { fail(`${what}에 연결하지 못했습니다: ${url}`); }
  if (!res.ok) fail(`${what}을(를) 받지 못했습니다(응답 ${res.status}): ${url}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > MAX) fail(`${what}이(가) 너무 커요(512KB까지): ${url}`);
  return { text: new TextDecoder('utf-8').decode(bytes), sha: crypto.createHash('sha256').update(bytes).digest('hex') };
}
const json = (text, what) => { try { return JSON.parse(text); } catch (e) { return fail(`${what}이(가) 올바른 JSON이 아닙니다.`); } };

// GitHub 폴더·파일 주소 → 파일을 바로 받을 수 있는 주소
function rawBase(u) {
  let m = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:tree|blob)\/([^/]+)\/(.+?)\/?$/.exec(u);
  if (m) {
    const p = m[4].replace(/\/plugin\.json$/, '');
    return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}/${p}/`;
  }
  m = /^(.*\/)plugin\.json$/.exec(u);
  if (m) return m[1];
  return u.endsWith('/') ? u : u + '/';
}
/** 카탈로그 주소 → index.json 주소(GitHub 저장소·폴더 주소도 받음) */
function catalogIndex(u) {
  const m = /^https:\/\/github\.com\/([^/]+)\/([^/#?]+?)(?:\.git)?\/?$/.exec(u);
  if (m) return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/HEAD/index.json`;
  if (/\.json$/.test(u)) return rawBase(u).replace(/\/$/, '');
  return rawBase(u) + 'index.json';
}
function catalogFromToml() {
  try {
    const t = fs.readFileSync(path.join(ROOT, 'wrangler.toml'), 'utf8');
    const m = /^\s*PLUGIN_CATALOG\s*=\s*"([^"]*)"/m.exec(t);
    return m ? m[1].trim() : '';
  } catch (e) { return ''; }
}

const src = String(process.argv[2] || '').trim();
if (!src) fail('카탈로그 id나 플러그인 폴더 주소를 넣어 주세요.');
// all(또는 모두): 카탈로그의 코드 플러그인을 모두(tools/plugin-get-all.mjs). 예전에 만든 '플러그인 설치' 워크플로에서도 쓸 수 있게
if (/^(all|모두|\*)$/i.test(src)) {
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools/plugin-get-all.mjs'), ...process.argv.slice(3)], { cwd: ROOT, stdio: 'inherit' });
  process.exit(r.status == null ? 1 : r.status);
}
let base;
let cat = '', pid = '', want = null;
const hashed = /^(https?:\/\/[^\s#]+)#([a-z0-9][a-z0-9-]{1,38}[a-z0-9])$/.exec(src);
if (ID_RE.test(src)) { pid = src; cat = String(process.argv[3] || catalogFromToml()).trim(); }
else if (hashed) { cat = hashed[1]; pid = hashed[2]; }
if (pid) {
  if (!cat) fail(`'${src}'을(를) 찾을 카탈로그 주소가 없습니다. wrangler.toml의 PLUGIN_CATALOG에 카탈로그(index.json) 주소를 입력하거나, 플러그인 폴더 주소를 직접 입력해 주세요.`);
  cat = catalogIndex(cat.replace(/[?#].*$/, ''));
  const idx = json((await get(cat, '카탈로그')).text, '카탈로그');
  const ent = (Array.isArray(idx.plugins) ? idx.plugins : []).find(x => x && x.id === pid);
  if (!ent) fail(`카탈로그에 '${pid}' 플러그인이 없습니다.`);
  if (!/^[A-Za-z0-9._/-]{1,200}$/.test(String(ent.path || '')) || /\.\./.test(ent.path)) fail('카탈로그의 플러그인 경로가 올바르지 않습니다.');
  base = cat.replace(/[^/]*$/, '') + String(ent.path).replace(/^\/+|\/+$/g, '') + '/';
  if (ent.sha256 && typeof ent.sha256 === 'object') want = ent.sha256;
} else {
  base = rawBase(src);
}

const got = {};
const pj = await get(base + 'plugin.json', 'plugin.json');
got['plugin.json'] = pj.sha;
const m = json(pj.text, 'plugin.json');
if (pid && m.id !== pid) fail(`카탈로그의 '${pid}' 자리에 다른 플러그인(${m.id})이 있습니다.`);
if (Number(m.lychee) !== 1) fail(`이 리치가 지원하지 않는 플러그인 형식입니다(lychee: ${m.lychee}).`);
if (!ID_RE.test(String(m.id || ''))) fail('plugin.json의 id가 영문 소문자·숫자·- 3~40자가 아닙니다.');
if (m.kind !== 'code') fail(`'${m.name || m.id}'은(는) 설정형 플러그인입니다. 사이트의 설정 → 플러그인에서 설치해 주세요.`);
// 다른 플러그인이 있어야 동작하는 플러그인(requires): 그 플러그인을 먼저 설치했는지
const needs = (Array.isArray(m.requires) ? m.requires : []).map(String).filter(x => ID_RE.test(x));
const missing = needs.filter(x => !fs.existsSync(path.join(ROOT, 'plugins', x, 'plugin.json')));
if (missing.length) fail(`'${m.name || m.id}'은(는) ${missing.map(x => `'${x}'`).join(', ')} 플러그인이 있어야 설치할 수 있습니다. [플러그인 설치]에 ${missing.join(', ')}을(를) 먼저 넣어 설치해 주세요.`);
const files = { 'plugin.json': JSON.stringify(m, null, 2) + '\n' };
for (const k of ['server', 'client', 'style']) {
  if (m[k] == null || m[k] === '') continue;
  if (!FILE_RE.test(String(m[k]))) fail(`${k} 파일 이름이 올바르지 않습니다(${m[k]}).`);
  const f = await get(base + m[k], `${k} 파일(${m[k]})`);
  files[m[k]] = f.text;
  got[m[k]] = f.sha;
}
// 무결성 확인: 카탈로그에 적힌 sha256과 받은 파일이 하나라도 다르면 설치하지 않습니다(원래 판은 그대로)
if (want) {
  const bad = Object.keys(got).filter(n => String(want[n] || '').toLowerCase() !== got[n]);
  if (bad.length) fail(`카탈로그에 적힌 해시와 받은 파일이 다릅니다(${bad.join(', ')}). 파일이 바뀌었거나 카탈로그가 최신이 아닙니다. 설치하지 않았습니다.`);
}
const check = want ? '카탈로그에 적힌 해시(sha256)와 일치' : '확인하지 못함(카탈로그에 해시가 없거나 폴더 주소로 받음)';
// 받은 곳을 적어 둡니다([플러그인 모두 업데이트]가 같은 곳에서 새 판을 받음)
// (주소 뒤의 ?…·#…는 적지 않습니다. 저장소에 올라가므로 혹시 붙은 열쇠 값이 남지 않게)
const source = { from: String(src).replace(/[?#].*$/, ''), base: String(base).replace(/[?#].*$/, '') };
if (pid) Object.assign(source, { catalog: cat, id: pid });
Object.assign(source, { sha256: got, verified: !!want });
files['source.json'] = JSON.stringify(source, null, 2) + '\n';
const dir = path.join(ROOT, 'plugins', m.id);
const had = fs.existsSync(dir);
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
const perms = Array.isArray(m.permissions) && m.permissions.length ? m.permissions.join(', ') : '없음';
console.log(`${had ? '새 버전으로 업데이트했습니다' : '받았습니다'}: ${m.name || m.id} ${m.version || ''} (plugins/${m.id}/)`);
console.log(`만든 사람: ${m.author || '-'} · 권한: ${perms}${needs.length ? ' · 함께 필요: ' + needs.join(', ') : ''}`);
console.log(`무결성: ${check}`);
console.log('코드 플러그인은 사이트의 모든 글과 로그인 정보에 접근할 수 있습니다. 신뢰할 수 있는 곳에서 받은 것만 설치하세요.');
if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### 플러그인 ${had ? '업데이트' : '설치'}: ${m.name || m.id} ${m.version || ''}\n\n- id: \`${m.id}\`\n- 만든 사람: ${m.author || '-'}\n- 권한: ${perms}\n- 받은 곳: ${base}\n- 파일: ${Object.keys(files).join(', ')}\n- 무결성: ${check}\n`);
}
