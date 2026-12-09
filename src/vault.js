// 비밀 보관함: 암호화 키와 구글 도우미 연결 정보를 D1이 아닌 실시간 방(Durable Object)의 저장소에 둡니다.
// 그래서 데이터베이스 백업·내보내기 파일에는 키가 들어가지 않습니다(시트 버전에서 키를 '스크립트 속성'에 따로 둔 것과 같은 이유).
// 처음 쓸 때 키를 저절로 만들고, 서버 설정에 ENC_KEY 비밀값을 넣었다면 그것을 씁니다(다른 곳에서 되살릴 때).
let CACHE = null; // { at, v }
const TTL = 60000;

function stub(env) { return env.ROOM.get(env.ROOM.idFromName('main')); }

/** { encKey, helperUrl, helperSecret } (서버 설정의 비밀값이 있으면 그것이 먼저) */
export async function secrets(env) {
  if (env.ROOM && (!CACHE || Date.now() - CACHE.at > TTL)) CACHE = { at: Date.now(), v: await stub(env).vault() };
  if (!env.ROOM) CACHE = { at: 0, v: {} };
  const v = CACHE.v || {};
  return {
    encKey: String(env.ENC_KEY || v.encKey || ''),
    helperUrl: String(env.HELPER_URL || v.helperUrl || ''),
    helperSecret: String(env.HELPER_SECRET || v.helperSecret || ''),
    fromEnv: { encKey: !!env.ENC_KEY, helper: !!(env.HELPER_URL && env.HELPER_SECRET) },
  };
}
export function forget() { CACHE = null; }
export async function setHelper(env, url, secret) { await stub(env).setVault({ helperUrl: url, helperSecret: secret }); forget(); }
