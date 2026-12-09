// 링크 미리보기 서버 코드만 따로: 미리보기 태그 읽기·하루 기억·글에 붙이기(바깥 접속 없이 ctx를 흉내)
import { pathToFileURL } from 'url';
const mod = await import(pathToFileURL(process.argv[2] || '/tmp/lp/server.mjs').href);
const P = mod.default;
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const store = new Map(); let now = 1_000_000; const fetched = [];
const pages = {
  'https://a.example/x': { type: 'text/html; charset=utf-8', url: 'https://a.example/x', text: `<html><head><title>예비 제목</title>
    <meta content="성문 &amp; 시장 &#x2764;" property="og:title"><meta property="og:description" content="석 달 만에&nbsp;다시"><meta property="og:image" content="/img/m.png"><meta property="og:site_name" content="뉴스"></head></html>` },
  'https://b.example/': { type: 'text/html', url: 'https://www.b.example/home', text: '<title>B 홈</title><meta name="twitter:image" content="http://insecure.example/i.png">' },
  'https://c.example/f.pdf': { type: 'application/pdf', url: 'https://c.example/f.pdf', text: '%PDF' },
};
const ctx = {
  now: () => now,
  kv: { async get(k) { return store.get(k) ?? null; }, async put(k, v) { store.set(k, JSON.parse(JSON.stringify(v))); }, async getMany(ks) { const o = {}; for (const k of ks) if (store.has(k)) o[k] = store.get(k); return o; } },
  async fetch(url) { fetched.push(url); const p = pages[url]; return p ? Object.assign({ ok: true, status: 200 }, p) : { ok: false, status: 0, url, type: '', text: '' }; },
  setExt(post, data) { post.ext = Object.assign({}, post.ext, { 'link-preview': data }); },
};
check('firstLink: 끝 문장부호·괄호 떼기', mod.firstLink('봐요(https://a.example/x?y=1).') === 'https://a.example/x?y=1' && mod.firstLink('http://no.example') === '');
let c = await P.api.preview(ctx, 'https://a.example/x');
check('og 태그(속성 순서 무관)·문자 참조 풀기', c.title === '성문 & 시장 ❤' && c.desc === '석 달 만에 다시' && c.site === '뉴스', c);
check('그림 상대 주소 → 절대 주소', c.img === 'https://a.example/img/m.png', c);
c = await P.api.preview(ctx, 'https://b.example/');
check('og 없으면 <title>, 사이트 이름은 최종 주소의 호스트, http 그림은 버림', c.title === 'B 홈' && c.site === 'b.example' && c.img === '', c);
c = await P.api.preview(ctx, 'https://c.example/f.pdf');
check('html이 아니면 빈 카드', c.empty === true, c);
c = await P.api.preview(ctx, 'https://down.example/');
check('연결 실패도 빈 카드(오류 아님)', c.empty === true, c);
const n = fetched.length;
await P.api.preview(ctx, 'https://a.example/x');
check('하루 안에는 다시 받지 않음', fetched.length === n);
now += 864e5 + 1;
await P.api.preview(ctx, 'https://a.example/x');
check('하루 지나면 다시 받음', fetched.length === n + 1);
await P.api.preview(ctx, 'https://down.example/');
check('연결 실패는 1시간만 기억(그 뒤엔 다시 시도)', fetched.filter(u => u === 'https://down.example/').length === 2);
let bad = ''; try { await P.api.preview(ctx, 'https://a.example/x 다른 글자'); } catch (e) { bad = e.message; }
check('주소 하나가 아니면 거절', /미리 볼 수 없는/.test(bad));
const posts = [{ id: 1, content: '봐요 https://a.example/x' }, { id: 2, content: '링크 없음' }, { id: 3, content: 'https://new.example/' }];
await P.decoratePosts(ctx, posts);
check('decoratePosts: 기억해 둔 카드만 붙이고, 처음 보는 주소는 받으러 가지 않음', posts[0].ext['link-preview'].title === '성문 & 시장 ❤' && !posts[1].ext && !posts[2].ext && fetched.length === n + 2, posts);
const pass = results.filter(Boolean).length;
console.log(`\n${pass}/${results.length} 통과`);
process.exit(pass === results.length ? 0 : 1);
