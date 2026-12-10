// 투표 플러그인(화면)
const POLL_RE = /\[\s*투표\s*\]\s*\(([^()\n]{1,600})\)/;
function parsePoll(text) {
  const m = POLL_RE.exec(String(text || ''));
  if (!m) return null;
  const opts = m[1].split(/[,，、]/).map(s => s.trim()).filter(Boolean).slice(0, 10).map(s => s.slice(0, 40));
  return opts.length >= 2 ? opts : null;
}

lychee.plugin('poll', api => ({
  composerTools: [{ label: '투표', title: '글에 투표 넣기', insert: '[투표](항목1, 항목2)' }],

  postExtra(post) {
    const opts = parsePoll(post.content);
    if (!opts) return '';
    const by = (post.ext && post.ext.poll && post.ext.poll.by) || {};
    const me = api.me();
    const voters = opts.map(() => []);
    Object.keys(by).forEach(uid => { if (voters[by[uid]]) voters[by[uid]].push(Number(uid)); });
    const total = Object.keys(by).length;
    const mine = me && by[me.id] != null ? Number(by[me.id]) : -1;
    return `<div class="poll" role="group" aria-label="투표">${opts.map((o, i) => {
      const n = voters[i].length;
      const pct = total ? Math.round((n / total) * 100) : 0;
      return `<button type="button" class="poll-opt${mine === i ? ' is-mine' : ''}" data-plugin-act="vote" data-choice="${i}" aria-pressed="${mine === i}">
        <span class="poll-bar" style="width:${pct}%"></span>
        <span class="poll-label">${api.esc(o)}</span>
        <span class="poll-who">${voters[i].map(uid => api.esc(api.user(uid).displayName)).join(', ')}${n ? ` · ${pct}%` : ''}</span>
      </button>`;
    }).join('')}
      <p class="poll-foot">${total ? `${total}명 투표` : '아직 투표한 사람이 없습니다'}${mine >= 0 ? ' · <button type="button" class="link-btn" data-plugin-act="unvote">내 표 취소</button>' : ''}</p>
    </div>`;
  },

  actions: {
    async vote(el, post) { api.applyPost(await api.call('vote', post.id, Number(el.dataset.choice))); },
    async unvote(el, post) { api.applyPost(await api.call('vote', post.id, -1)); },
  },
}));
