// 설치한 코드 플러그인을 모두 새 판으로(GitHub Actions의 '플러그인 모두 업데이트'가 씁니다. 내 컴퓨터에서도 쓸 수 있어요)
// 쓰는 법: node tools/plugin-update.mjs [카탈로그 주소]
//   플러그인마다 받은 곳(plugins/<id>/source.json)에서 다시 받습니다. 카탈로그로 설치한 플러그인은 그 카탈로그에서 받아
//   카탈로그에 적힌 해시와 맞춰 봅니다. 받은 곳이 적혀 있지 않은(예전에 설치한) 플러그인은
//   카탈로그(wrangler.toml의 PLUGIN_CATALOG 또는 위의 카탈로그 주소)에서 같은 id로 찾습니다.
//   판(version)은 같은데 파일 내용이 바뀌었으면 따로 알립니다.
//   하나를 받지 못해도 나머지는 계속하고, 받지 못한 플러그인은 원래 판 그대로 둡니다.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PDIR = path.join(ROOT, 'plugins');
const ID_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const cat = String(process.argv[2] || '').trim();
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };

const list = fs.existsSync(PDIR) ? fs.readdirSync(PDIR).filter(d => ID_RE.test(d) && fs.existsSync(path.join(PDIR, d, 'plugin.json'))).sort() : [];
const code = list.filter(d => (readJson(path.join(PDIR, d, 'plugin.json')) || {}).kind === 'code');
if (!code.length) {
  console.log('설치한 코드 플러그인이 없습니다.');
  process.exit(0);
}
// 다른 플러그인을 넓히는 플러그인(requires)은 넓히는 플러그인 다음에
const req = d => ((readJson(path.join(PDIR, d, 'plugin.json')) || {}).requires || []).filter(r => code.includes(r));
const order = [];
const visit = (d, seen) => { if (order.includes(d) || seen.has(d)) return; seen.add(d); req(d).forEach(r => visit(r, seen)); order.push(d); };
code.forEach(d => visit(d, new Set()));

const done = { updated: [], same: [], failed: [] };
for (const id of order) {
  const before = readJson(path.join(PDIR, id, 'plugin.json')) || {};
  const source = readJson(path.join(PDIR, id, 'source.json'));
  // 카탈로그로 설치했으면 카탈로그#id로(해시 확인), 카탈로그 id로 설치했던 예전 기록이면 id로, 폴더 주소로 설치했으면 그 주소로
  const src = source && typeof source.catalog === 'string' && source.catalog && source.id === id ? source.catalog + '#' + id
    : source && ID_RE.test(String(source.from || '')) ? id
      : source && typeof source.base === 'string' && source.base ? source.base : id;
  const args = ['tools/plugin-get.mjs', src];
  if (src === id && cat) args.push(cat);
  const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', env: Object.assign({}, process.env, { GITHUB_STEP_SUMMARY: '' }) });
  if (r.status !== 0) {
    const why = String(r.stderr || r.stdout || '').trim().split('\n').pop().replace(/^플러그인을 받지 못했습니다: /, '');
    done.failed.push({ id, why });
    console.log(`× ${before.name || id}: 받지 못했습니다(원래 판 그대로) — ${why}`);
    continue;
  }
  const after = readJson(path.join(PDIR, id, 'plugin.json')) || {};
  const sa = readJson(path.join(PDIR, id, 'source.json')) || {};
  const changed = !!(source && source.sha256 && sa.sha256 && JSON.stringify(source.sha256) !== JSON.stringify(sa.sha256));
  const note = sa.verified ? '' : ' · 해시 확인 못 함';
  if (String(after.version || '') !== String(before.version || '')) {
    done.updated.push({ id, name: after.name || id, from: before.version || '', to: after.version || '', note });
    console.log(`↑ ${after.name || id}: ${before.version || '?'} → ${after.version || '?'}${note}`);
  } else if (changed) {
    done.updated.push({ id, name: after.name || id, from: before.version || '', to: (after.version || '') + '(같은 판, 내용 바뀜)', note });
    console.log(`! ${after.name || id}: ${after.version || ''} 같은 판인데 파일 내용이 바뀌었습니다${note}`);
  } else {
    done.same.push({ id, name: after.name || id, version: after.version || '', note });
    console.log(`= ${after.name || id}: ${after.version || ''} (같은 판)${note}`);
  }
}
console.log(`새 판 ${done.updated.length}개, 같은 판 ${done.same.length}개, 받지 못함 ${done.failed.length}개`);
if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = ['### 플러그인 모두 업데이트', ''];
  done.updated.forEach(x => lines.push(`- ${x.name}(\`${x.id}\`): ${x.from || '?'} → ${x.to || '?'}${x.note}`));
  done.same.forEach(x => lines.push(`- ${x.name}(\`${x.id}\`): ${x.version} 그대로${x.note}`));
  done.failed.forEach(x => lines.push(`- \`${x.id}\`: 받지 못했습니다(원래 판 그대로) — ${x.why}`));
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
}
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `updated=${done.updated.map(x => x.id).join(', ')}\n`);
