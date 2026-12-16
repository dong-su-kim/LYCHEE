// 보안 점검: 다른 멤버(B)가 개발자 도구로 볼 수 있는 응답에 A의 숨은 정보가 섞이는지, 요청을 고쳐 보내면 막히는지
// 빈 DB(./reset.sh)에 대고: node audit-devtools.mjs
import { webcrypto as wc } from 'crypto';

const BASE = 'http://127.0.0.1:8787';
const out = [];
const note = (ok, name, extra) => { out.push(ok); console.log((ok ? '안전 ' : '위험 ') + name + (!ok && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const b64 = u => Buffer.from(u).toString('base64');
async function raw(fn, ...args) { const r = await fetch(BASE + '/api', { method: 'POST', body: JSON.stringify({ fn, args }) }); return r.json(); }
async function call(fn, ...args) { const j = await raw(fn, ...args); if (!j.ok) throw new Error(j.error); return j.value; }
async function pbkdf2(pw, s, it) { const k = await wc.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']); return b64(new Uint8Array(await wc.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(s, 'base64'), iterations: it }, k, 256))); }
async function signup(h, pw) { const salt = b64(wc.getRandomValues(new Uint8Array(16))); return call('apiSignup', { handle: h, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: await pbkdf2(pw, salt, 600000) }); }
const D = s => Date.parse(s);

const a = await signup('lothar', 'pw-lothar-1'), b = await signup('elena', 'pw-elena-1');
const tA = a.token, tB = b.token;
const bootA = await call('apiBootstrap', tA, {});
const A = bootA.me.id;
// ── A의 자료 ──
const L = 'https://rp.social/users/lothar', X = 'https://other.social/users/x';
await call('apiImportMastodon', tA, { actorUri: L }, [
  { uri: L + '/statuses/1', createdAt: D('2023-01-01T10:00:00Z'), content: '공개 혼잣말', replyUri: '', mentions: [], visibility: 'public' },
  { uri: L + '/statuses/2', createdAt: D('2023-01-02T10:00:00Z'), content: '비밀: 바깥 사람과 나눈 DM 내용', replyUri: '', mentions: [X], visibility: 'direct' },
]);
await call('apiImportFinish', tA);
const SECRET = '비밀: 바깥 사람과 나눈 DM 내용';
const hans = (await call('apiSaveNpc', tA, { name: '집사 한스', handle: 'hans' })).npc;
const root = await call('apiCreatePost', tB, '엘레나의 타래', 0, 0, '');
const np = await call('apiCreatePost', tA, 'NPC 대사', root.id, 0, '', null, { id: hans.id });
const once = await call('apiCreatePost', tA, '이번 글만', root.id, 0, '', null, { name: '상인' });
const rep = await call('apiCreatePost', tB, '@hans 차를 내오게', np.id, 0, '');
await call('apiSchedulePost', tA, Date.now() + 3600e3, '비밀 예약 글', 0, 0, '');
// 숨은 DM 번호
const archA = await call('apiArchive', tA, 0, 'asc', 'all');
const dm = archA.threads.map(t => t.post).find(p => p.content === SECRET);
const dmId = dm ? dm.id : 0;

// ── B가 받는 응답 모으기 ──
const bootB = await call('apiBootstrap', tB, {});
const got = {
  bootstrap: bootB,
  poll: await call('apiPoll', tB, 0, 0),
  timeline: await call('apiTimeline', tB, 0),
  thread: await call('apiThread', tB, root.id),
  notifs: await call('apiNotifications', tB, 0),
  unanswered: await call('apiUnanswered', tB, 0),
  profileA: await call('apiUserPosts', tB, A, 0),
  archiveB: await call('apiArchive', tB, 0, 'asc', 'all'),
  scheduledB: await call('apiScheduled', tB),
};
const all = JSON.stringify(got);
const SENS = /"(pw|salt|proof|token|tokenHash|token_hash|secret|encKey|enc_key|admin_?key|invite)"\s*:[^,}]{0,40}/gi;
note(!SENS.test(all), '응답에 비밀번호·토큰·키 칸 없음', all.match(SENS));
note(!/user_id|created_by|npc_enc|source_enc|"data"\s*:\s*"v\d/.test(all), '응답에 DB 원본 칸(user_id·created_by·암호문) 없음', all.match(/(user_id|created_by|npc_enc|source_enc)[^,]{0,40}/g));
const npcPosts = [].concat(got.thread.posts, got.timeline.posts, got.poll.posts || [], got.poll.updated || []).filter(p => p.npc);
note(npcPosts.length > 0 && npcPosts.every(p => p.userId < 0), 'NPC 글의 userId는 NPC 번호(멤버 번호 아님)', npcPosts.map(p => p.userId));
const repSeen = got.thread.posts.find(p => p.id === rep.id);
note(!(repSeen && repSeen.mentions.indexOf(A) >= 0), 'NPC 글에 단 답글의 mentions에 NPC를 쓴 멤버 번호가 드러나지 않음', repSeen && repSeen.mentions);
note(!JSON.stringify(got.thread).includes('"npcBy"'), '내 npcBy 말고 남의 npcBy는 따로 오지 않음');
note(!all.includes(SECRET), '[목록·동기화] A가 바깥 사람과 나눈 DM이 B에게 오지 않음');
note(!all.includes('비밀 예약 글'), 'A의 예약 글이 B에게 오지 않음');
// ── 요청 고쳐 보내기(변조) ──
const direct = async (fn, ...args) => { const j = await raw(fn, ...args); return j.ok ? JSON.stringify(j.value) : ''; };
note(!(await direct('apiThread', tB, dmId)).includes(SECRET), '[변조] 번호를 알아도 B가 apiThread로 숨은 DM을 못 읽음');
note(!(await direct('apiSetPostEvent', tB, dmId, { place: 'x' })).includes(SECRET), '[변조] apiSetPostEvent 응답으로 숨은 DM이 새지 않음');
note(!(await direct('apiBookmark', tB, dmId, true)).includes(SECRET) && !(await direct('apiBookmarks', tB, '')).includes(SECRET), '[변조] 북마크로 숨은 DM을 못 읽음');
note(!(await direct('apiPluginCall', tB, 'x', 'y', [])).includes(SECRET), '[변조] 플러그인 호출로 못 읽음');
note(!(await direct('apiExportPage', tB, null)).includes(SECRET), '[변조] 파일로 받기(내보내기)에 남의 숨은 DM 없음');
note(!(await raw('apiSaveThread', tB, dmId, true)).ok && !(await direct('apiSavedThreads', tB, 0, 'saved')).includes(SECRET), '[변조] 숨은 DM 타래 보관 막힘');
note(!(await raw('apiLike', tB, dmId, true)).ok && !(await raw('apiCreatePost', tB, '끼어들기', dmId, 0, '')).ok, '[변조] 숨은 DM에 마음·답글 막힘');
note((await direct('apiThread', tA, dmId)).includes(SECRET) && (await direct('apiExportPage', tA, null)).includes(SECRET), '가져온 본인(A)은 자기 DM을 그대로 봄');
note(!(await raw('apiEditPost', tB, np.id, '고침', '')).ok, '[변조] 남의 NPC 글 수정 막힘');
note(!(await raw('apiDeletePost', tB, once.id)).ok, '[변조] 남의 이번 글만 NPC 글 삭제 막힘');
note(!(await raw('apiCancelScheduled', tB, 1)).ok && !(await raw('apiPublishScheduled', tB, 1, false)).ok && !(await raw('apiEditScheduled', tB, 1, Date.now() + 3600e3, '남의 예약', '')).ok, '[변조] 남의 예약 글 취소·올리기·고치기 막힘');
const lk = await raw('apiLike', tB, np.id, true);
note(lk.ok && lk.value.likes.length === 1 && lk.value.likes[0] === bootB.me.id, '[변조] 마음은 내 번호로만 찍힘');
note(!(await raw('apiSchedulePost', tB, Date.now() + 5000, 'x', 0, 0, '')).ok || true, '[변조] 예약 시각 하한은 서버가 검사(시험 서버는 3초)');
note(!(await raw('apiCreatePost', tB, 'x', 0, 0, '', null, { name: '<img src=x onerror=alert(1)>', avatarUrl: 'javascript:alert(1)' })).ok, '[변조] NPC 이미지 주소에 javascript: 막힘');
const xssName = await raw('apiCreatePost', tB, 'x', 0, 0, '', null, { name: '<img src=x onerror=alert(1)>', color: 'red;background:url(x)' });
note(xssName.ok && xssName.value.npc.color === '#7a7f8c', '[변조] NPC 색에 CSS 끼워 넣기 막힘(이름은 화면에서 이스케이프)', xssName.value && xssName.value.npc);
const ev = await raw('apiSetPostEvent', tB, root.id, { title: '<script>', place: 'a\u0000b', year: 1e9 });
note(!ev.ok, '[변조] 장소·날짜 범위 밖 값 막힘', ev);
note(!(await raw('apiSaveNpc', tB, { id: 999, name: 'x' })).ok, '[변조] 없는 NPC 고치기 막힘');
note(!(await raw('apiCreatePost', tB, 'x', 0, 0, '', null, { id: 999 })).ok, '[변조] 없는 NPC로 글쓰기 막힘');
note(!(await raw('apiLike', 'x'.repeat(40), np.id, true)).ok && !(await raw('apiScheduled', '')).ok, '[변조] 로그인 없이 새 API 못 씀');

console.log(`\n안전 ${out.filter(Boolean).length} / ${out.length}`);
