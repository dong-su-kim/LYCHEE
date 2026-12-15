// 실시간 방(Durable Object): 두 사람의 브라우저가 연결해 두면, 글이 바뀌는 순간 "바뀌었어요(rev)"를 알려 줍니다.
// 알림을 받은 브라우저가 바뀐 글만 받아 갑니다(내용은 이 방을 지나가지 않음).
// 연결은 잠들기(hibernation) 방식이라 조용할 때는 비용·시간이 들지 않고, ping/pong은 방을 깨우지 않고 답합니다.
import { DurableObject } from 'cloudflare:workers';
import { sessionUser } from './accounts.js';

const AUTH_CLOSE = 4001; // 로그인이 풀림: 브라우저는 다시 연결하지 않고 로그인 화면으로
const AUTH_TIMEOUT_CLOSE = 4008; // 열고 나서 로그인을 안 함: 브라우저는 다시 연결해 봄
const AUTH_WAIT_MS = 10000;   // 연결 뒤 이 시간 안에 로그인(auth)을 보내야 함
const MAX_SOCKETS = 30;
const AWAY_MS = 45000;          // 화면을 떠난 지 45초가 안 됐으면 아직 보고 있는 것으로(알림 건너뜀)
const THROTTLE_MS = 300000;     // 같은 사람에게 알림은 5분에 한 번까지

export function roomStub(env) { return env.ROOM.get(env.ROOM.idFromName('main')); }

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    try { ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); } catch (e) { /* 옛 런타임 */ }
  }

  async fetch(req) {
    if ((req.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return new Response('websocket only', { status: 426 });
    // 오래된 연결부터 정리(새로고침을 많이 해도 쌓이지 않게)
    const socks = this.ctx.getWebSockets();
    if (socks.length >= MAX_SOCKETS) {
      socks.map(ws => ({ ws, a: ws.deserializeAttachment() || {} }))
        .sort((x, y) => (x.a.uid ? 1 : 0) - (y.a.uid ? 1 : 0) || (x.a.t || 0) - (y.a.t || 0))
        .slice(0, socks.length - MAX_SOCKETS + 1)
        .forEach(x => { try { x.ws.close(1013, 'too many'); } catch (e) { /* noop */ } });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ uid: 0, vis: false, t: Date.now() });
    // 로그인 없이 열어 두기만 한 연결은 잠시 뒤 닫습니다(자리 차지 막기)
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + AUTH_WAIT_MS);
    return new Response(null, { status: 101, webSocket: client });
  }

  /** 예약 실행: 로그인하지 않은 채 AUTH_WAIT_MS가 지난 연결을 닫고, 아직 기다리는 연결이 있으면 다시 예약 */
  async alarm() {
    const now = Date.now();
    let next = 0;
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() || {};
      if (a.uid) continue;
      const due = (a.t || 0) + AUTH_WAIT_MS;
      if (due <= now) { try { ws.close(AUTH_TIMEOUT_CLOSE, 'auth timeout'); } catch (e) { /* 이미 닫힘 */ } }
      else next = next ? Math.min(next, due) : due;
    }
    if (next) await this.ctx.storage.setAlarm(next);
  }

  async webSocketMessage(ws, data) {
    let m;
    try { m = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data)); } catch (e) { m = null; }
    if (!m || typeof m !== 'object') { ws.close(1003, 'bad message'); return; }
    const a = ws.deserializeAttachment() || {};
    if (m.t === 'auth') {
      const uid = await sessionUser(this.env, m.token);
      if (!uid) { ws.close(AUTH_CLOSE, 'auth'); return; }
      a.uid = uid;
      a.vis = !!m.vis;
      ws.serializeAttachment(a);
      ws.send(JSON.stringify({ t: 'ok' }));
      return;
    }
    if (!a.uid) { ws.close(AUTH_CLOSE, 'auth'); return; }
    if (m.t === 'vis') {
      if (a.vis && !m.v) await this.leftAt(a.uid);
      a.vis = !!m.v;
      ws.serializeAttachment(a);
    }
  }

  /** 화면을 떠난 시각(알림을 보낼지 정할 때 씀) */
  async leftAt(uid) {
    if (uid) await this.ctx.storage.put('left:' + uid, Date.now());
  }

  async webSocketClose(ws, code, reason) {
    const a = ws.deserializeAttachment() || {};
    if (a.uid && a.vis) await this.leftAt(a.uid);
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code, reason); } catch (e) { /* 이미 닫힘 */ }
  }
  async webSocketError(ws) {
    const a = ws.deserializeAttachment() || {};
    if (a.uid && a.vis) await this.leftAt(a.uid);
    try { ws.close(1011, 'error'); } catch (e) { /* noop */ }
  }

  /** Worker가 글을 바꾼 뒤 부릅니다. 돌려주는 값: 지금(또는 45초 안에) 화면을 보고 있던 사람 { 번호: true } (알림 건너뛰기용) */
  async bump(rev, uids) {
    const msg = JSON.stringify({ t: 'rev', rev: Number(rev) || 0 });
    const looking = {};
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() || {};
      if (!a.uid) continue;
      try { ws.send(msg); } catch (e) { continue; }
      if (a.vis) looking[a.uid] = true;
    }
    return this.recentlyLooking(uids, looking);
  }

  /** 알리지 않고, 지금(또는 45초 안에) 화면을 보고 있는 사람만 { 번호: true } (플러그인 알림용) */
  async looking(uids) {
    const looking = {};
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() || {};
      if (a.uid && a.vis) looking[a.uid] = true;
    }
    return this.recentlyLooking(uids, looking);
  }

  /** 화면을 떠난 지 45초가 안 된 사람도 보고 있는 것으로 */
  async recentlyLooking(uids, looking) {
    const now = Date.now();
    const ask = (uids || []).map(Number).filter(u => u > 0 && !looking[u]).slice(0, 128);
    if (!ask.length) return looking;
    const left = await this.ctx.storage.get(ask.map(u => 'left:' + u));
    left.forEach((t, k) => { if (now - Number(t) < AWAY_MS) looking[Number(k.slice(5))] = true; });
    return looking;
  }

  /**
   * 알림 보내도 되는지(기본: 같은 사람에게 5분에 한 번). 막힌 동안 온 것은 세어 두었다가 다음 알림에 '놓친 글 n개'로.
   * prefix·ms: 플러그인 알림은 플러그인마다 따로, 짧은 간격으로(글 알림과 서로 막지 않게)
   */
  async gate(uids, prefix, ms) {
    const now = Date.now();
    const pre = typeof prefix === 'string' && /^[a-z0-9:-]{0,60}$/.test(prefix) ? prefix : '';
    const wait = Number(ms) > 0 ? Math.min(Number(ms), THROTTLE_MS) : THROTTLE_MS;
    const out = {};
    for (const uid of uids || []) {
      const k = 'ntf:' + pre + uid;
      const v = (await this.ctx.storage.get(k)) || { until: 0, missed: 0 };
      if (now < v.until) {
        v.missed = (v.missed || 0) + 1;
        await this.ctx.storage.put(k, v);
        out[uid] = { send: false };
      } else {
        await this.ctx.storage.put(k, { until: now + wait, missed: 0 });
        out[uid] = { send: true, missed: v.missed || 0 };
      }
    }
    return out;
  }

  // ───── 비밀 보관함(vault.js) ─────
  /** 처음 부르면 암호화 키(32바이트)를 만들어 둡니다 */
  async vault() {
    let v = (await this.ctx.storage.get('vault')) || {};
    if (!v.encKey) {
      const b = crypto.getRandomValues(new Uint8Array(32));
      let s = '';
      b.forEach(x => { s += String.fromCharCode(x); });
      v = Object.assign({}, v, { encKey: btoa(s), createdAt: Date.now() });
      await this.ctx.storage.put('vault', v);
    }
    return v;
  }
  async setVault(patch) {
    const v = Object.assign((await this.ctx.storage.get('vault')) || {}, patch || {});
    await this.ctx.storage.put('vault', v);
    return true;
  }

  /** 시험·관리용: 연결 수 */
  async stats() {
    const list = this.ctx.getWebSockets().map(ws => ws.deserializeAttachment() || {});
    return { sockets: list.length, authed: list.filter(a => a.uid).length, looking: list.filter(a => a.uid && a.vis).map(a => a.uid) };
  }
}
