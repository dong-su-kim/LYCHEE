// 검색 색인용 조각(토큰). 글을 낱말로 나눈 뒤 낱말 안의 두 글자 조각마다 사이트 키로 SipHash-2-4를 계산해
// 6글자 기호로 바꿉니다. 색인에는 기호만 들어가므로 원문은 남지 않습니다(같은 조각은 같은 기호라 빈도는 드러납니다).
// 리치 lite(Code.gs)의 같은 이름 함수와 결과가 같아야 합니다.

const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
const WORD_RE = /[\p{L}\p{N}\p{M}]+/gu;
export const SEARCH_WORD_MAX = 8;   // 검색어 낱말 수
export const SEARCH_WORD_LEN = 40;  // 낱말 하나의 글자 수
const TOKENS_MAX = 6000;            // 글 하나의 조각 수(5천 자 글도 넉넉히)

/** 글을 검색용 낱말로: 호환 문자 정리(NFKC)·소문자, 글자·숫자가 아닌 것으로 나눔 */
export function searchWords(text) {
  return String(text == null ? '' : text).normalize('NFKC').toLowerCase().match(WORD_RE) || [];
}

/** 키(16바이트) → SipHash가 쓰는 32비트 낱개 넷(작은 쪽부터) */
export function sipKey(bytes) {
  const w = new Uint32Array(4);
  for (let i = 0; i < 4; i++) w[i] = (bytes[i * 4] | bytes[i * 4 + 1] << 8 | bytes[i * 4 + 2] << 16 | bytes[i * 4 + 3] << 24) >>> 0;
  return w;
}

/** SipHash-2-4(64비트 값을 32비트 둘로). 돌려주는 값: [위 32비트, 아래 32비트] */
export function sip24(k, m) {
  let v0h = (k[1] ^ 0x736f6d65) >>> 0, v0l = (k[0] ^ 0x70736575) >>> 0;
  let v1h = (k[3] ^ 0x646f7261) >>> 0, v1l = (k[2] ^ 0x6e646f6d) >>> 0;
  let v2h = (k[1] ^ 0x6c796765) >>> 0, v2l = (k[0] ^ 0x6e657261) >>> 0;
  let v3h = (k[3] ^ 0x74656462) >>> 0, v3l = (k[2] ^ 0x79746573) >>> 0;
  let t, h, l;
  const round = () => {
    // v0 += v1; v1 = rotl(v1, 13); v1 ^= v0; v0 = rotl(v0, 32)
    t = (v0l + v1l) >>> 0; v0h = (v0h + v1h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    h = v1h; l = v1l; v1h = ((h << 13) | (l >>> 19)) >>> 0; v1l = ((l << 13) | (h >>> 19)) >>> 0;
    v1h = (v1h ^ v0h) >>> 0; v1l = (v1l ^ v0l) >>> 0;
    t = v0h; v0h = v0l; v0l = t;
    // v2 += v3; v3 = rotl(v3, 16); v3 ^= v2
    t = (v2l + v3l) >>> 0; v2h = (v2h + v3h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    h = v3h; l = v3l; v3h = ((h << 16) | (l >>> 16)) >>> 0; v3l = ((l << 16) | (h >>> 16)) >>> 0;
    v3h = (v3h ^ v2h) >>> 0; v3l = (v3l ^ v2l) >>> 0;
    // v0 += v3; v3 = rotl(v3, 21); v3 ^= v0
    t = (v0l + v3l) >>> 0; v0h = (v0h + v3h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    h = v3h; l = v3l; v3h = ((h << 21) | (l >>> 11)) >>> 0; v3l = ((l << 21) | (h >>> 11)) >>> 0;
    v3h = (v3h ^ v0h) >>> 0; v3l = (v3l ^ v0l) >>> 0;
    // v2 += v1; v1 = rotl(v1, 17); v1 ^= v2; v2 = rotl(v2, 32)
    t = (v2l + v1l) >>> 0; v2h = (v2h + v1h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    h = v1h; l = v1l; v1h = ((h << 17) | (l >>> 15)) >>> 0; v1l = ((l << 17) | (h >>> 15)) >>> 0;
    v1h = (v1h ^ v2h) >>> 0; v1l = (v1l ^ v2l) >>> 0;
    t = v2h; v2h = v2l; v2l = t;
  };
  const n = m.length, end = n - (n % 8);
  const block = (mh, ml) => {
    v3h = (v3h ^ mh) >>> 0; v3l = (v3l ^ ml) >>> 0;
    round(); round();
    v0h = (v0h ^ mh) >>> 0; v0l = (v0l ^ ml) >>> 0;
  };
  for (let i = 0; i < end; i += 8) {
    block((m[i + 4] | m[i + 5] << 8 | m[i + 6] << 16 | m[i + 7] << 24) >>> 0, (m[i] | m[i + 1] << 8 | m[i + 2] << 16 | m[i + 3] << 24) >>> 0);
  }
  // 마지막 덩어리: 남은 바이트 + 맨 위 바이트에 길이
  let lh = (n & 0xff) << 24, ll = 0;
  for (let i = end, j = 0; i < n; i++, j++) {
    if (j < 4) ll |= m[i] << (8 * j); else lh |= m[i] << (8 * (j - 4));
  }
  block(lh >>> 0, ll >>> 0);
  v2l = (v2l ^ 0xff) >>> 0;
  round(); round(); round(); round();
  return [(v0h ^ v1h ^ v2h ^ v3h) >>> 0, (v0l ^ v1l ^ v2l ^ v3l) >>> 0];
}

const te = new TextEncoder();
/** 조각 하나 → 6글자 기호(아래 30비트) */
export function sipToken(k, piece) {
  const lo = sip24(k, te.encode('b' + piece))[1];
  let s = '';
  for (let i = 0; i < 6; i++) s += B32[(lo >>> (i * 5)) & 31];
  return s;
}

/** 낱말 안의 두 글자 조각들(겹치지 않게). 한 글자 낱말은 조각이 없습니다 */
export function wordPieces(w, out) {
  const cps = Array.from(w);
  for (let i = 0; i + 1 < cps.length; i++) out.add(cps[i] + cps[i + 1]);
  return out;
}

/** 글(본문·CW 등 여러 칸)의 색인 기호들을 공백으로 이은 문자열 */
export function textTokens(k, ...texts) {
  const pieces = new Set();
  for (const t of texts) for (const w of searchWords(t)) { wordPieces(w, pieces); if (pieces.size >= TOKENS_MAX) break; }
  const toks = new Set();
  for (const p of pieces) toks.add(sipToken(k, p));
  return Array.from(toks).join(' ');
}

/**
 * 검색어 → { words: 맞춰 볼 낱말(한 글자 포함), tokens: 색인에서 찾을 기호 }.
 * 두 글자 이상인 낱말이 하나도 없으면 tokens가 비어 있습니다
 */
export function queryTerms(k, q) {
  const words = [];
  for (const w of searchWords(String(q || '').slice(0, 400))) {
    const cut = Array.from(w).slice(0, SEARCH_WORD_LEN).join('');
    if (words.indexOf(cut) < 0) words.push(cut);
    if (words.length >= SEARCH_WORD_MAX) break;
  }
  const pieces = new Set();
  for (const w of words) wordPieces(w, pieces);
  return { words, tokens: Array.from(new Set(Array.from(pieces).map(p => sipToken(k, p)))).slice(0, 60) };
}

/** 풀어 본 글이 낱말을 모두 담고 있는지(색인은 조각만 보므로 마지막 확인) */
export function textHasAll(words, ...texts) {
  const s = texts.map(t => String(t == null ? '' : t)).join('\n').normalize('NFKC').toLowerCase();
  return words.every(w => s.indexOf(w) >= 0);
}
