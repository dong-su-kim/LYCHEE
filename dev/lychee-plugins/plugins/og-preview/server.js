// 공개 링크 미리보기 플러그인(서버)
// 공개 링크(/p/번호-열쇠)를 SNS·메신저가 읽어 갈 때 보여 줄 제목·설명·이미지를 정합니다.
//   이미지형: 글에 붙은 첫 사진. 사진이 없거나 열람 주의(CW) 글이면 발췌형 카드로 대신합니다.
//   발췌형: 글쓴이의 브라우저가 공개 링크를 켤 때 그려 올린 카드(본문 앞부분·글쓴이 이름·프로필 사진).
// 저장: cfg = { mode, bg, ink }(사이트 기본값), l:<글 번호> = { mode(링크마다 고른 방식), card(카드 파일 이름), ed(카드를 그린 때의 수정 시각) }
// 카드 이미지는 플러그인 공개 파일(ctx.files)이라 링크 미리보기를 만드는 곳에서 바로 읽어 갈 수 있습니다.
const MODES = ['image', 'excerpt'];
const HEX_RE = /^#[0-9a-f]{6}$/i;
export const DEFAULTS = { mode: 'image', bg: '#f7f1f0', ink: '#2f2523' };
export const CARD = { w: 1200, h: 630 };

export function cleanCfg(v) {
  v = v && typeof v === 'object' ? v : {};
  return {
    mode: MODES.includes(v.mode) ? v.mode : DEFAULTS.mode,
    bg: HEX_RE.test(String(v.bg || '')) ? String(v.bg).toLowerCase() : DEFAULTS.bg,
    ink: HEX_RE.test(String(v.ink || '')) ? String(v.ink).toLowerCase() : DEFAULTS.ink,
  };
}
/** 설명 글: 공백을 하나로 줄이고 n자에서 자름 */
export function excerpt(text, n) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
}
async function cfgOf(ctx) { return cleanCfg(await ctx.kv.get('cfg')); }
async function linkOf(ctx, id) { const v = await ctx.kv.get('l:' + id); return v && typeof v === 'object' ? v : {}; }
async function postOf(ctx, postId) {
  const p = await ctx.post(Number(postId) || 0);
  if (!p || p.deleted) throw new Error('글을 찾을 수 없습니다.');
  return p;
}
async function myPost(ctx, postId) {
  const p = await postOf(ctx, postId);
  if (!ctx.me || p.userId !== ctx.me.id) throw new Error('공개 링크 미리보기는 글쓴이만 바꿀 수 있습니다.');
  return p;
}
function view(ctx, cfg, link, p) {
  return {
    cfg,
    mode: MODES.includes(link.mode) ? link.mode : '',
    card: link.card ? ctx.files.url(link.card) : '',
    fresh: !!link.card && link.ed === (p.editedAt || 0),
  };
}
async function saveLink(ctx, id, link) {
  if (link.mode || link.card) await ctx.kv.put('l:' + id, link);
  else await ctx.kv.del('l:' + id);
}
function randName() {
  const a = new Uint8Array(9);
  crypto.getRandomValues(a);
  return Array.from(a, b => (b % 36).toString(36)).join('');
}

export default {
  api: {
    /** 글 하나의 미리보기 상태: { cfg, mode(''=기본값), card(카드 주소), fresh(지금 글 내용으로 그린 카드인지) } */
    async get(ctx, postId) {
      const p = await postOf(ctx, postId);
      return view(ctx, await cfgOf(ctx), await linkOf(ctx, p.id), p);
    },
    /** 사이트 기본값 */
    async getCfg(ctx) { return cfgOf(ctx); },
    /** 사이트 기본값 바꾸기(두 사람 누구나) */
    async saveCfg(ctx, v) {
      const cfg = cleanCfg(v);
      await ctx.kv.put('cfg', cfg);
      return cfg;
    },
    /** 링크마다 방식 고르기(글쓴이만). mode: 'image' | 'excerpt' | ''(사이트 기본값) */
    async setMode(ctx, postId, mode) {
      const p = await myPost(ctx, postId);
      const link = await linkOf(ctx, p.id);
      link.mode = MODES.includes(mode) ? mode : '';
      if (!link.mode) delete link.mode;
      await saveLink(ctx, p.id, link);
      return view(ctx, await cfgOf(ctx), link, p);
    },
    /** 발췌형 카드 올리기(글쓴이만, 공개 링크가 켜진 글). data: 'data:image/jpeg;base64,…' */
    async saveCard(ctx, postId, data) {
      const p = await myPost(ctx, postId);
      if (!p.pub) throw new Error('공개 링크가 꺼진 글입니다.');
      const m = /^data:image\/(jpeg|png);base64,/.exec(String(data || '').slice(0, 40));
      if (!m) throw new Error('카드 이미지를 읽지 못했습니다.');
      const link = await linkOf(ctx, p.id);
      const name = 'c' + p.id + '-' + randName() + (m[1] === 'png' ? '.png' : '.jpg');
      await ctx.files.put(name, String(data));
      if (link.card) await ctx.files.del(link.card);
      link.card = name;
      link.ed = p.editedAt || 0;
      await saveLink(ctx, p.id, link);
      return view(ctx, await cfgOf(ctx), link, p);
    },
    /** 공개 링크를 끄면 카드를 지웁니다(글쓴이만). 고른 방식은 남겨 둡니다 */
    async dropCard(ctx, postId) {
      const p = await myPost(ctx, postId);
      const link = await linkOf(ctx, p.id);
      if (link.card) await ctx.files.del(link.card);
      delete link.card;
      delete link.ed;
      await saveLink(ctx, p.id, link);
      return view(ctx, await cfgOf(ctx), link, p);
    },
  },

  /** /p/번호-열쇠 를 SNS가 읽을 때(로그인 없음) */
  async sharePreview(ctx, info) {
    const p = info.post, a = info.author;
    const [cfg, link] = await Promise.all([cfgOf(ctx), linkOf(ctx, p.id)]);
    const mode = MODES.includes(link.mode) ? link.mode : cfg.mode;
    const title = `${a.displayName} 님의 글`;
    const description = p.cw ? `열람 주의: ${excerpt(p.cw, 120)}` : (excerpt(p.text, 140) || (p.media.length ? `사진 ${p.media.length}장` : ''));
    const card = link.card && link.ed === (p.editedAt || 0)
      ? { url: ctx.files.url(link.card), width: CARD.w, height: CARD.h, alt: `${a.displayName} 님의 글 일부` } : null;
    const m0 = !p.cw && p.media[0];
    const photo = m0 ? { url: m0.url, width: m0.width, height: m0.height, alt: m0.alt || `${a.displayName} 님이 올린 사진` } : null;
    const image = mode === 'image' ? (photo || card) : card;
    if (image) return { title, description, image, large: true };
    // 카드를 아직 만들지 못했으면 글쓴이 프로필 사진을 작은 미리보기로
    return { title, description, image: a.avatarUrl ? { url: a.avatarUrl, alt: a.displayName } : null, large: false };
  },
};
