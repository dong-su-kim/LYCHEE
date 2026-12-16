// 데이터베이스 표가 없으면 만듭니다(설치할 때 migrations가 돌지 않았어도 동작하게). 몇 번을 돌려도 같습니다.
// [업데이트 받기]로 새 버전을 받으면 migrations가 다시 돌지 않으므로, 새로 생긴 칸은 아래 UPGRADES로 그 자리에서 넣습니다.
import SCHEMA from '../migrations/0001_init.sql';

// 예전 판의 표에 나중에 더한 칸. 이미 있으면(duplicate column) 건너뜁니다
const UPGRADES = [
  "ALTER TABLE posts ADD COLUMN media TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE users ADD COLUMN fields TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE posts ADD COLUMN likes TEXT NOT NULL DEFAULT ''",
  'ALTER TABLE posts ADD COLUMN npc INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE posts ADD COLUMN npc_enc TEXT',
  "ALTER TABLE posts ADD COLUMN event TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE posts ADD COLUMN npc_to TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE thread_saves ADD COLUMN title TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE thread_saves ADD COLUMN memo TEXT NOT NULL DEFAULT ''",
];

let DONE = false;
export async function ensureSchema(env) {
  if (DONE) return;
  const stmts = SCHEMA.split('\n').filter(l => !/^\s*--/.test(l)).join('\n')
    .split(/;\s*(?:\n|$)/).map(s => s.trim()).filter(Boolean);
  await env.DB.batch(stmts.map(s => env.DB.prepare(s)));
  // ALTER는 하나씩(묶으면 하나가 실패할 때 전부 되돌려짐)
  for (const s of UPGRADES) {
    try { await env.DB.prepare(s).run(); } catch (e) {
      if (!/duplicate column/i.test(String((e && e.message) || e))) throw e;
    }
  }
  DONE = true;
}
/** 표나 칸이 없어서 난 오류(→ ensureSchema 후 한 번 더) */
export function isMissingTable(e) { return /no such (table|column)|has no column named/i.test(String((e && e.message) || e)); }

/** 표·칸이 없으면 만들고 한 번 더 */
export async function withSchema(env, fn) {
  try { return await fn(); } catch (e) {
    if (!isMissingTable(e)) throw e;
    await ensureSchema(env);
    return fn();
  }
}
