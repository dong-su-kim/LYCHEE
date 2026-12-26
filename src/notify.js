// 알림: 사이트를 닫아 두었을 때 앱 알림(웹 푸시)·이메일(구글 도우미)로 알려 줍니다.
// 설정과 기기 구독은 사람별로 암호화해 settings 표에 둡니다(시트 버전과 같은 암호문이라 그대로 옮겨짐).
import { q, all, batch, takeRate } from './db.js';
import { enc, dec } from './crypto.js';
import { auth, publicUser } from './accounts.js';
import { rowToAu, publicAu } from './aus.js';
import { parseTheme } from './theme.js';
import { normSite } from './util.js';
import { PUSH_HOSTS, PUSH_MAX, relayOk, vapid, validSub, pushId, sendPush } from './webpush.js';
import { helperReady, helperCall } from './helper.js';
import { roomStub } from './room.js';

/** 시험용(.dev.vars의 DEV_ALLOW_LOCAL=1): 내 컴퓨터 주소로도 보내 볼 수 있게 */
function localOk(env, url) { return !!env.DEV_ALLOW_LOCAL && /^http:\/\/127\.0\.0\.1:\d+\//.test(url); }

export function notifyDefault() {
  return { email: '', events: 'mentions', onlyAway: true, preview: false };
}

// 앱 알림 조건은 기기마다(이메일은 계정마다). 기기 구독에 세 글자로 붙여 둡니다:
// 알릴 글(m: 나를 부르거나 답글일 때, a: 모든 글), 보고 있을 때 보내지 않기(1/0), 글 앞부분 표시(1/0)
const PREFS_RE = /^[am][01][01]$/;
export function prefsCode(p) {
  p = p || {};
  return (p.events === 'all' ? 'a' : 'm') + (p.onlyAway === false ? '0' : '1') + (p.preview === true ? '1' : '0');
}
/** 기기의 조건(예전에 켠 기기처럼 없으면 계정 설정을 따름) */
export function devicePrefs(d, n) {
  n = n || notifyDefault();
  const c = d && PREFS_RE.test(d.p || '') ? d.p : prefsCode(n);
  return { events: c[0] === 'a' ? 'all' : 'mentions', onlyAway: c[1] === '1', preview: c[2] === '1' };
}

export function cleanEmail(v) {
  const email = String(v || '').trim();
  if (email && (email.length > 120 || !/^[^\s@<>()"',;:\\]+@[^\s@<>()"',;:\\]+\.[A-Za-z]{2,}$/.test(email))) {
    throw new Error('이메일 주소 형식이 맞지 않습니다.');
  }
  return email;
}

async function cleanNotify(env, f) {
  f = f || {};
  const out = notifyDefault();
  const email = cleanEmail(f.email);
  if (email && !(await helperReady(env))) throw new Error('이메일 알림은 구글 도우미를 연결해야 사용할 수 있습니다(설정 → 구글 도우미).');
  out.email = email;
  out.events = f.events === 'all' ? 'all' : 'mentions';
  out.onlyAway = f.onlyAway !== false;
  out.preview = f.preview === true;
  return out;
}

/** settings 행들 → { notify(없으면 null), push[] } */
async function readSettings(env, uid, rows) {
  const r = { notify: null, push: [] };
  for (const row of rows) {
    if (Number(row.user_id) !== uid) continue;
    try {
      if (row.k === 'notify') { const v = JSON.parse(await dec(env, row.v, 'notify:' + uid)); r.notify = notifyDefault(); for (const k in r.notify) if (k in v) r.notify[k] = v[k]; }
      if (row.k === 'push') { const v = JSON.parse(await dec(env, row.v, 'push:' + uid)); r.push = Array.isArray(v) ? v : []; }
    } catch (e) { /* 풀 수 없는 값은 없는 것으로 */ }
  }
  return r;
}
const SETTINGS_SQL = "SELECT user_id, k, v FROM settings WHERE user_id = ? AND k IN ('notify', 'push')";
/** 로그인 확인과 같은 왕복에 내 알림 설정·기기 구독을 함께 읽기 */
const mine = env => th => [q(env, "SELECT st.user_id, st.k, st.v FROM sessions s JOIN settings st ON st.user_id = s.user_id WHERE s.token_hash = ? AND st.k IN ('notify', 'push')", th)];
async function writePushStmt(env, uid, list) {
  return list.length
    ? q(env, "INSERT INTO settings (user_id, k, v) VALUES (?, 'push', ?) ON CONFLICT(user_id, k) DO UPDATE SET v = excluded.v", uid, await enc(env, JSON.stringify(list), 'push:' + uid))
    : q(env, "DELETE FROM settings WHERE user_id = ? AND k = 'push'", uid);
}

async function notifyForClient(env, n, push) {
  n = n || notifyDefault();
  const v = await vapid(env);
  return {
    email: n.email, events: n.events, onlyAway: n.onlyAway, preview: n.preview, mailQuota: null,
    mailReady: await helperReady(env),
    push: { key: v.pub, devices: await Promise.all(push.map(async x => Object.assign({ id: await pushId(x.endpoint), label: x.label || '', at: x.at || 0 }, devicePrefs(x, n)))) },
  };
}

export async function apiGetNotify(c, token) {
  const me = await auth(c, token, mine(c.env));
  const s = await readSettings(c.env, me.id, c.extra[0]);
  return notifyForClient(c.env, s.notify, s.push);
}

export async function apiSaveNotify(c, token, form) {
  const me = await auth(c, token, mine(c.env));
  const n = await cleanNotify(c.env, form);
  await q(c.env, "INSERT INTO settings (user_id, k, v) VALUES (?, 'notify', ?) ON CONFLICT(user_id, k) DO UPDATE SET v = excluded.v",
    me.id, await enc(c.env, JSON.stringify(n), 'notify:' + me.id)).run();
  const s = await readSettings(c.env, me.id, c.extra[0]);
  return notifyForClient(c.env, n, s.push);
}

export async function siteInfo(c) {
  const m = {};
  (await all(c.env, "SELECT k, v FROM meta WHERE k IN ('theme', 'site_url')")).forEach(r => { m[r.k] = r.v; });
  const site = c.conf.siteUrl || normSite(m.site_url);
  let origin = '';
  try { origin = c.req ? new URL(c.req.url).origin + '/' : ''; } catch (e) { origin = ''; }
  return { name: parseTheme(m.theme).siteTitle || c.conf.title, site, subject: (/^https:/.test(site) ? site : '') || (/^https:/.test(origin) ? origin : 'https://workers.dev/') };
}
const linkUrl = (info, postId) => (info.site ? info.site + (postId ? '#/post/' + postId : '') : '');

export async function apiTestNotify(c, token) {
  const me = await auth(c, token, mine(c.env));
  await takeRate(c.env, 'ntest_' + me.id, 5, 600);
  const s = await readSettings(c.env, me.id, c.extra[0]);
  const n = s.notify || notifyDefault();
  if (!(n.email || s.push.length)) throw new Error('알림 받을 곳을 먼저 저장해 주세요.');
  const info = await siteInfo(c);
  return sendNotify(c, { email: n.email, push: s.push.map(sub => ({ sub })) },
    { title: info.name, text: '시험 알림입니다. 이 알림이 보이면 알림 설정이 완료된 것입니다.', url: linkUrl(info, 0), tag: 'rp-test' }, me.id, info);
}

/** 이 기기에서 알림 켜기. sub: PushSubscription.toJSON() */
export async function apiSavePush(c, token, sub, label) {
  const me = await auth(c, token, mine(c.env));
  const env = c.env;
  sub = sub || {};
  const endpoint = String(sub.endpoint || '').trim();
  const keys = sub.keys || {};
  if (endpoint.length > 800 || !(PUSH_HOSTS.test(endpoint) || relayOk(env, endpoint) || localOk(env, endpoint))) throw new Error('지원하지 않는 알림 서비스 주소입니다.');
  const p256dh = String(keys.p256dh || '').trim();
  const authKey = String(keys.auth || '').trim();
  if (!(await validSub(p256dh, authKey))) throw new Error('알림 구독 정보가 올바르지 않습니다.');
  label = String(label || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 40);
  await takeRate(env, 'push_' + me.id, 40, 3600);
  await vapid(env);
  const s = await readSettings(env, me.id, c.extra[0]);
  const old = s.push.find(x => x.endpoint === endpoint);
  const list = s.push.filter(x => x.endpoint !== endpoint);
  // 다시 등록(사이트를 열 때마다)해도 이 기기의 조건은 그대로. 처음 켜는 기기는 지금 계정 설정으로 시작
  list.push({ endpoint, p256dh, auth: authKey, label, at: Date.now(), p: old && PREFS_RE.test(old.p || '') ? old.p : prefsCode(s.notify || notifyDefault()) });
  const keep = list.slice(-PUSH_MAX);
  await (await writePushStmt(env, me.id, keep)).run();
  return notifyForClient(env, s.notify, keep);
}

/** 이 기기 알림 끄기(endpoint) 또는 모든 기기 끄기('all') */
export async function apiDeletePush(c, token, endpoint) {
  const me = await auth(c, token, mine(c.env));
  endpoint = String(endpoint || '');
  const s = await readSettings(c.env, me.id, c.extra[0]);
  const keep = endpoint === 'all' ? [] : s.push.filter(x => x.endpoint !== endpoint);
  await (await writePushStmt(c.env, me.id, keep)).run();
  return notifyForClient(c.env, s.notify, keep);
}

/** 이 기기의 앱 알림 조건 저장. prefs: { events, onlyAway, preview } */
export async function apiSavePushPrefs(c, token, endpoint, prefs) {
  const me = await auth(c, token, mine(c.env));
  endpoint = String(endpoint || '');
  const s = await readSettings(c.env, me.id, c.extra[0]);
  const d = s.push.find(x => x.endpoint === endpoint);
  if (!d) throw new Error('이 기기의 앱 알림이 꺼져 있습니다. 먼저 이 기기에서 켜 주세요.');
  d.p = prefsCode({ events: prefs && prefs.events, onlyAway: !!(prefs && prefs.onlyAway), preview: !!(prefs && prefs.preview) });
  await (await writePushStmt(c.env, me.id, s.push)).run();
  return notifyForClient(c.env, s.notify, s.push);
}

/** 정해 둔 곳들로 한꺼번에 보냅니다. 받는 곳마다 성공 여부를 돌려줍니다.
 *  to: { email: 주소 또는 '', emailPreview, push: [{ sub, preview }] }, msg.more: 글 앞부분(받는 곳마다 표시 여부가 다름) */
async function sendNotify(c, to, msg, uid, info) {
  const env = c.env;
  const body = preview => msg.text + (preview && msg.more ? '\n\n' + msg.more : '');
  const jobs = [];
  const fail = via => e => ({ via, ok: false, error: String((e && e.message) || e) });
  if (to.email) {
    jobs.push(helperCall(env, 'mail', { to: to.email, subject: msg.title + ' 알림', body: body(to.emailPreview) + (msg.url ? '\n\n' + msg.url : ''), name: msg.title })
      .then(() => ({ via: 'email', ok: true }), fail('email')));
  }
  // 웹 푸시는 기기에서만 풀리게 암호화해 보냅니다. 누르면 그 글로 갑니다
  for (const { sub, preview } of to.push || []) {
    const data = { title: msg.title, body: body(preview), hash: msg.hash || (msg.postId ? '#/post/' + msg.postId : ''), tag: msg.tag || 'rp' };
    if (msg.me) data.me = 1; // 나를 부른 글(앱 아이콘의 안 읽음 숫자)
    // 알림을 준 사람(앱이 알림 오른쪽에 프로필 사진으로 보여 줌): n 이름, i 사진 주소(https), c 색
    if (msg.from && msg.from.n) data.from = { n: msg.from.n, i: msg.from.i || '', c: msg.from.c || '' };
    jobs.push(sendPush(env, sub, data, info.subject).then(
      r => ({ via: 'push', label: sub.label || '', ok: r.ok, error: r.ok ? '' : (r.gone ? '구독이 만료되어 삭제했습니다' : 'HTTP ' + r.status), gone: r.gone ? sub.endpoint : '' }),
      e => ({ via: 'push', label: sub.label || '', ok: false, error: String((e && e.message) || e) })));
  }
  const results = await Promise.all(jobs);
  const gone = new Set(results.filter(r => r.gone).map(r => r.gone));
  if (uid && gone.size) {
    // 기기에서 알림을 끈 구독(404·410)은 지웁니다. 그사이 새로 켠 기기가 있을 수 있어 다시 읽고 고칩니다
    const s = await readSettings(env, uid, await all(env, SETTINGS_SQL, uid));
    await (await writePushStmt(env, uid, s.push.filter(x => !gone.has(x.endpoint)))).run();
  }
  return results.map(r => { const o = Object.assign({}, r); delete o.gone; if (o.via !== 'push') delete o.label; return o; });
}

/** 알림 미리보기용: 굵게(**글자**)·기울임(__글자__) 기호 빼기. 화면 표시 규칙(JavaScript.html markEmphasis)과 같은 조건 */
export function plainEm(t) {
  return String(t || '')
    .replace(/\*\*(?=\S)((?:[^\n*]|\*(?!\*)|\n(?![ \t]*\n))*?[^\s*])\*\*/g, '$1')
    .replace(/(^|[^A-Za-z0-9_/@.=?&#:%~-])__(?=\S)((?:[^\n_]|_(?!_)|\n(?![ \t]*\n))*?[^\s_])__(?![A-Za-z0-9_])/g, '$1$2');
}

/** 세계관 속 이름(있으면). avatar·color: 그 구분에서 쓰는 프로필 사진·색(없으면 기본 프로필) */
export async function personaName(env, user, auRow) {
  const pu = await publicUser(env, user);
  const base = pu.displayName;
  if (!auRow) return { name: base, au: '', avatar: pu.avatarUrl || '', color: pu.color || '' };
  const pa = await publicAu(env, rowToAu(auRow));
  const p = pa.profiles[user.id];
  return { name: (p && p.name) || base, au: pa.name, avatar: (p && p.avatarUrl) || pu.avatarUrl || '', color: (p && p.color) || pu.color || '' };
}

/** 새 글이 올라오면: 받을 사람이 알림을 켜 두었고, 지금(또는 45초 안에) 사이트를 보고 있지 않으면 보냅니다. 같은 사람에게 5분에 한 번까지 */
export async function notifyNewPost(c, post, author, looking) {
  const env = c.env;
  const others = (c.users || []).filter(u => u.id !== author.id);
  if (!others.length) return;
  const rows = await all(env, `SELECT user_id, k, v FROM settings WHERE k IN ('notify', 'push') AND user_id IN (${others.map(() => '?').join(',')})`, ...others.map(u => u.id));
  const cands = [];
  for (const u of others) {
    const s = await readSettings(env, u.id, rows);
    const n = s.notify || notifyDefault();
    if (!(n.email || s.push.length)) continue;
    const mentioned = post.mentions.indexOf(u.id) >= 0;
    const away = !(looking && looking[u.id]);
    // 받는 곳(이메일, 기기마다)마다 자기 조건으로 거릅니다
    const wants = p => (p.events === 'all' || mentioned) && (!p.onlyAway || away);
    const email = n.email && wants(n) ? n.email : '';
    const push = s.push.map(sub => ({ sub, pr: devicePrefs(sub, n) })).filter(x => wants(x.pr)).map(x => ({ sub: x.sub, preview: x.pr.preview }));
    if (!email && !push.length) continue;
    cands.push({ u, n, to: { email, emailPreview: n.preview, push }, mentioned });
  }
  if (!cands.length) return;
  const gate = await roomStub(env).gate(cands.map(x => x.u.id));
  const go = cands.filter(x => gate[x.u.id] && gate[x.u.id].send);
  if (!go.length) return;
  const [info, auRows] = await Promise.all([siteInfo(c), post.au ? all(env, 'SELECT * FROM aus WHERE id = ? AND deleted = 0', post.au) : []]);
  const who = await personaName(env, author, auRows[0]);
  if (post.npcName) { // NPC 글: 쓴 멤버 대신 NPC 이름·사진
    who.name = post.npcName;
    who.avatar = (post.npcFace && post.npcFace.icon) || '';
    who.color = (post.npcFace && post.npcFace.color) || '';
  }
  const from = { n: who.name, i: who.avatar, c: who.color };
  await Promise.all(go.map(x => {
    const missed = gate[x.u.id].missed || 0;
    const what = x.mentioned && post.replyToId ? '답글을 달았습니다' : x.mentioned ? '나를 멘션했습니다' : '새 글을 올렸습니다';
    let text = (who.au ? '[' + who.au + '] ' : '') + who.name + ' 님이 ' + what + '.';
    if (missed) text += ' (그 전에 놓친 글 ' + missed + '개)';
    let more = '';
    if (post.cw) more = '[CW] ' + post.cw; // 내용 경고 글은 본문 대신 경고 문구만
    else if (post.content || post.media) {
      const t = plainEm(post.content || '');
      const pics = post.media && post.media.length ? '(이미지 ' + post.media.length + '장)' : '';
      more = [t.slice(0, 120) + (t.length > 120 ? '…' : ''), pics].filter(Boolean).join(' ');
    }
    return sendNotify(c, x.to, { title: info.name, text, more, url: linkUrl(info, post.id), postId: post.id, tag: 'rp-' + post.rootId, me: x.mentioned, from }, x.u.id, info)
      .catch(e => console.error('notify', e));
  }));
}

/**
 * 플러그인이 멤버 한 사람에게 보내는 앱 알림(콕 찌르기 등). 그 사람을 부른 것으로 보고 보냅니다.
 * - 기기마다 정한 '사이트를 보고 있을 때는 보내지 않기'를 따르고, 이메일은 보내지 않습니다(이메일 하루 한도 보호).
 * - 같은 플러그인이 같은 사람에게 1분에 한 번까지(글 알림의 5분 간격과는 따로 셉니다).
 * hash: 알림을 누르면 열 화면(#/x/<플러그인>/…). 돌려주는 것: 보낸 기기 수
 */
export async function notifyFromPlugin(c, pid, uid, text, hash, sender) {
  const env = c.env;
  const s = await readSettings(env, uid, await all(env, SETTINGS_SQL, uid));
  if (!s.push.length) return 0;
  const n = s.notify || notifyDefault();
  const room = roomStub(env);
  const looking = (await room.looking([uid])) || {};
  const push = s.push.map(sub => ({ sub, pr: devicePrefs(sub, n) }))
    .filter(x => !x.pr.onlyAway || !looking[uid])
    .map(x => ({ sub: x.sub, preview: true }));
  if (!push.length) return 0;
  const gate = await room.gate([uid], 'pl:' + pid + ':', 60000);
  if (!gate[uid] || !gate[uid].send) return 0;
  const info = await siteInfo(c);
  // 보낸 사람(플러그인 기능을 부른 멤버)의 프로필 사진
  let from = null;
  if (sender) { try { const pu = await publicUser(env, sender); from = { n: pu.displayName, i: pu.avatarUrl || '', c: pu.color || '' }; } catch (e) { from = null; } }
  const res = await sendNotify(c, { email: '', push }, { title: info.name, text, more: '', url: '', hash, tag: 'rp-pl-' + pid, from }, uid, info);
  return res.filter(r => r.ok).length;
}
