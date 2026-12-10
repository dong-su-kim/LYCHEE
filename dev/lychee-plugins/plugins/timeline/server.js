// 연표 플러그인(서버)
// 구분마다 기본 수식어(t:<구분>:cfg)와 사건(t:<구분>:e:<번호>)을 둡니다.
// 사건 하나가 저장소 값 하나라서 두 사람이 동시에 다른 사건을 고쳐도 서로 덮어쓰지 않습니다. 값은 글처럼 암호화해 저장됩니다.
const MAX = 500;
const ID_RE = /^[a-z0-9]{4,20}$/;
const YEAR_MAX = 999999;

function line(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max); }
function text(v, max) {
  return String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, '').replace(/\n{4,}/g, '\n\n\n').trim().slice(0, max);
}
/** 사건 검사. memberIds: 이 사이트 멤버 번호 */
export function cleanEntry(x, memberIds) {
  x = x && typeof x === 'object' ? x : {};
  const title = line(x.title, 60);
  if (!title) throw new Error('사건 제목을 입력해 주세요.');
  const year = x.year === '' || x.year == null ? NaN : Number(x.year);
  if (!Number.isInteger(year) || Math.abs(year) > YEAR_MAX) throw new Error('연도는 숫자로 입력해 주세요.');
  const month = Number(x.month) || 0;
  if (!Number.isInteger(month) || month < 0 || month > 12) throw new Error('월을 확인해 주세요.');
  const ok = new Set(memberIds.map(Number));
  const members = Array.from(new Set((Array.isArray(x.members) ? x.members : []).map(Number).filter(id => ok.has(id)))).sort((a, b) => a - b);
  return { era: line(x.era, 12), year, month, title, subtitle: line(x.subtitle, 80), content: text(x.content, 3000), members };
}
async function auArg(ctx, au) {
  au = Number(au);
  if (!(await ctx.auOk(au))) throw new Error('없는 구분입니다.');
  return au;
}
const pre = au => 't:' + au + ':e:';

export default {
  api: {
    /** 그 구분의 기본 수식어와 사건(정렬은 화면에서) */
    async list(ctx, au) {
      au = await auArg(ctx, au);
      const keys = await ctx.kv.list(pre(au));
      const got = await ctx.kv.getMany(keys.concat('t:' + au + ':cfg'));
      const cfg = got['t:' + au + ':cfg'] || {};
      return { era: cfg.era || '', entries: keys.map(k => got[k]).filter(Boolean) };
    },
    /** 구분의 기본 수식어(예: 제국력). 빈 값이면 수식어 없음 */
    async saveEra(ctx, au, era) {
      au = await auArg(ctx, au);
      const v = line(era, 12);
      await ctx.kv.put('t:' + au + ':cfg', { era: v });
      await ctx.touch();
      return { era: v };
    },
    /** 새 사건(entry.id 없음) 또는 고치기 */
    async save(ctx, au, entry) {
      au = await auArg(ctx, au);
      const clean = cleanEntry(entry, ctx.users.map(u => u.id));
      let id = String((entry && entry.id) || '');
      let old = null;
      if (id) {
        if (!ID_RE.test(id) || !(old = await ctx.kv.get(pre(au) + id))) throw new Error('삭제된 사건입니다.');
      } else {
        if ((await ctx.kv.list(pre(au))).length >= MAX) throw new Error(`사건은 구분마다 ${MAX}개까지 만들 수 있습니다.`);
        id = ctx.now().toString(36) + ctx.randInt(1296).toString(36).padStart(2, '0');
      }
      const out = Object.assign({ id, by: old ? old.by : ctx.me.id, at: old ? old.at : ctx.now() }, clean, { editedBy: ctx.me.id, editedAt: ctx.now() });
      await ctx.kv.put(pre(au) + id, out);
      await ctx.touch();
      return out;
    },
    async remove(ctx, au, id) {
      au = await auArg(ctx, au);
      id = String(id || '');
      if (!ID_RE.test(id)) throw new Error('삭제된 사건입니다.');
      await ctx.kv.del(pre(au) + id);
      await ctx.touch();
      return true;
    },
  },
};
