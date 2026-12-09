// 요청마다 쓰는 묶음(c)과, 무언가 바뀐 뒤 할 일(실시간 신호·알림)
import { conf } from './util.js';
import * as accounts from './accounts.js';
import { roomStub } from './room.js';
import { notifyNewPost } from './notify.js';

/** req: Request 또는 { url } (작업용 Durable Object 안에서) */
export function makeCtx(req, env, ctx) {
  const c = {
    env, ctx, req, conf: conf(env), rev: 0, newPost: null, me: null, users: null, extra: [],
    auth: (token, extra) => accounts.auth(c, token, extra),
    /** 무언가 바뀜: 응답을 보낸 뒤 실시간 방에 알리고(새 글이면) 알림을 보냅니다 */
    changed(rev, extra) {
      c.rev = Math.max(c.rev, Number(rev) || 0);
      if (extra && extra.newPost) c.newPost = extra.newPost;
    },
  };
  return c;
}

export async function afterWrite(c) {
  let looking = {};
  try { looking = (await roomStub(c.env).bump(c.rev, (c.users || []).map(u => u.id))) || {}; } catch (e) { console.error('room bump', e); }
  if (c.newPost) {
    try { await notifyNewPost(c, c.newPost, c.me, looking); } catch (e) { console.error('notify', e); }
  }
}
