// 검색 색인 번호: '쓴 시각(초) × 2^21 + 글 번호 아래 21비트'(search.js). 다른 곳에서 색인을 건드릴 때 쓰는 것만 따로 둡니다
import { q } from './db.js';

export const MUL = 2097152;   // 2^21
export const MASK = 2097151;
export const KEY_SQL = a => `((${a}created_at / 1000) * ${MUL} + (${a}id & ${MASK}))`;
export function postKey(createdAt, id) { return Math.floor((Number(createdAt) || 0) / 1000) * MUL + ((Number(id) || 0) & MASK); }
/** 글을 고칠 때 같은 묶음에 넣는 문장: 색인에서 빼 두면 다음 색인 때 새 내용으로 다시 넣습니다. 조건은 고치는 문장과 같게 */
export function unindexStmt(env, postId, userId) {
  return q(env, `DELETE FROM post_search WHERE rowid = (SELECT ${KEY_SQL('')} FROM posts WHERE id = ? AND user_id = ? AND deleted = 0)`, postId, userId);
}
