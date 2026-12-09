// 투표 플러그인(서버)
// 글의 [투표](항목1, 항목2, …)를 읽어, 누가 몇 번을 골랐는지 플러그인 저장소에 둡니다(v:<글 번호>).
// 글을 고쳐 항목이 바뀌면 예전 표는 없던 것으로 봅니다(sig가 달라짐).
const POLL_RE = /\[\s*투표\s*\]\s*\(([^()\n]{1,600})\)/;

export function parsePoll(text) {
  const m = POLL_RE.exec(String(text || ''));
  if (!m) return null;
  const opts = m[1].split(/[,，、]/).map(s => s.trim()).filter(Boolean).slice(0, 10).map(s => s.slice(0, 40));
  return opts.length >= 2 ? opts : null;
}
const sig = opts => opts.join('\u0001');

export default {
  api: {
    /** choice: 고른 항목 번호(0부터), -1이면 내 표 취소. 돌려주는 것: { id, ext: { poll: { by } } } */
    async vote(ctx, postId, choice) {
      const p = await ctx.post(postId);
      if (!p || p.deleted) throw new Error('글을 찾을 수 없습니다.');
      const opts = parsePoll(p.content);
      if (!opts) throw new Error('투표가 있는 글이 아닙니다.');
      choice = Number(choice);
      if (!Number.isInteger(choice) || choice < -1 || choice >= opts.length) throw new Error('없는 항목입니다.');
      const key = 'v:' + p.id;
      const cur = await ctx.kv.get(key);
      const by = cur && cur.sig === sig(opts) ? Object.assign({}, cur.by) : {};
      if (choice === -1) delete by[ctx.me.id];
      else by[ctx.me.id] = choice;
      await ctx.kv.put(key, { sig: sig(opts), by });
      await ctx.touchPost(p.id); // 상대 화면에도 바로
      return { id: p.id, ext: { poll: { by } } };
    },
  },
  /** 화면으로 가는 글 가운데 투표가 있는 글에 집계를 붙입니다 */
  async decoratePosts(ctx, posts) {
    const polls = posts.filter(p => parsePoll(p.content));
    if (!polls.length) return;
    const got = await ctx.kv.getMany(polls.map(p => 'v:' + p.id));
    polls.forEach(p => {
      const v = got['v:' + p.id];
      ctx.setExt(p, { by: v && v.sig === sig(parsePoll(p.content)) ? v.by : {} });
    });
  },
};
