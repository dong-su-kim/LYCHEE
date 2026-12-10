// 디데이 플러그인(서버)
// 구분마다 디데이 카드를 둡니다. 카드 하나가 저장소 값 하나(d:<구분>:<번호>)라서
// 두 사람이 동시에 다른 카드를 고쳐도 서로 덮어쓰지 않습니다. 값은 글처럼 암호화해 저장됩니다.
const MAX = 60;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const HEX_RE = /^#[0-9a-f]{6}$/i;
const ID_RE = /^[a-z0-9]{4,20}$/;

function line(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max); }
export function validDate(s) {
  const m = DATE_RE.exec(String(s || ''));
  if (!m) return '';
  const y = +m[1], mo = +m[2], d = +m[3];
  if (y < 1 || mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) return '';
  return m[0];
}
function imageUrl(v) {
  v = String(v == null ? '' : v).trim();
  if (!v) return '';
  if (v.length > 500 || !/^https:\/\/[^\s"'<>()\;{}`]+$/.test(v)) throw new Error('배경 이미지 주소는 https://로 시작하고 따옴표·괄호·공백이 없어야 합니다.');
  return v;
}
export function cleanItem(x) {
  x = x && typeof x === 'object' ? x : {};
  const title = line(x.title, 40);
  if (!title) throw new Error('디데이 이름을 입력해 주세요.');
  const date = validDate(x.date);
  if (!date) throw new Error('날짜를 확인해 주세요.');
  const s = x.style && typeof x.style === 'object' ? x.style : {};
  const dim = Math.round(Number(s.dim));
  return {
    title, note: line(x.note, 60), date,
    repeat: x.repeat === true, fromOne: x.fromOne === true,
    style: {
      bg: HEX_RE.test(s.bg || '') ? s.bg.toLowerCase() : '#f2e9e4',
      ink: HEX_RE.test(s.ink || '') ? s.ink.toLowerCase() : '#3a2e2c',
      image: imageUrl(s.image),
      dim: Number.isFinite(dim) ? Math.min(80, Math.max(0, dim)) : 0,
    },
  };
}
async function auArg(ctx, au) {
  au = Number(au);
  if (!(await ctx.auOk(au))) throw new Error('없는 구분입니다.');
  return au;
}
const keyOf = (au, id) => 'd:' + au + ':' + id;

export default {
  api: {
    /** 그 구분의 디데이 카드(만든 순서) */
    async list(ctx, au) {
      au = await auArg(ctx, au);
      const keys = await ctx.kv.list('d:' + au + ':');
      const got = await ctx.kv.getMany(keys);
      return { items: keys.map(k => got[k]).filter(Boolean).sort((a, b) => (a.at || 0) - (b.at || 0)) };
    },
    /** 새로 만들기(item.id 없음) 또는 고치기 */
    async save(ctx, au, item) {
      au = await auArg(ctx, au);
      const clean = cleanItem(item);
      let id = String((item && item.id) || '');
      let old = null;
      if (id) {
        if (!ID_RE.test(id) || !(old = await ctx.kv.get(keyOf(au, id)))) throw new Error('삭제된 디데이입니다.');
      } else {
        if ((await ctx.kv.list('d:' + au + ':')).length >= MAX) throw new Error(`디데이는 구분마다 ${MAX}개까지 만들 수 있습니다.`);
        id = ctx.now().toString(36) + ctx.randInt(1296).toString(36).padStart(2, '0');
      }
      const out = Object.assign({ id, by: old ? old.by : ctx.me.id, at: old ? old.at : ctx.now() }, clean, { editedBy: ctx.me.id, editedAt: ctx.now() });
      await ctx.kv.put(keyOf(au, id), out);
      await ctx.touch();
      return out;
    },
    async remove(ctx, au, id) {
      au = await auArg(ctx, au);
      id = String(id || '');
      if (!ID_RE.test(id)) throw new Error('삭제된 디데이입니다.');
      await ctx.kv.del(keyOf(au, id));
      await ctx.touch();
      return true;
    },
  },
};
