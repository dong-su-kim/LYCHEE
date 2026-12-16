// Minimal in-memory imitation of the Apps Script services Code.gs uses.
// Behaviours mirrored on purpose: setValues parses strings like typed input
// (numbers/dates/booleans converted, leading ' kept as text, '=' would be a formula),
// getRange beyond max rows throws, CacheService value/key limits, Properties 9KB limit.
(function (G) {
  'use strict';
  const MOCK = G.__MOCK = { log: [], formulaWrites: 0, maxRowsDefault: 6 };

  // ---------- SHA-256 ----------
  const Kc = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
  function sha256(bytes) {
    const l = bytes.length, bitLen = l * 8;
    const withPad = ((l + 9 + 63) >> 6) << 6;
    const m = new Uint8Array(withPad);
    m.set(bytes); m[l] = 0x80;
    const dv = new DataView(m.buffer);
    dv.setUint32(withPad - 4, bitLen >>> 0); dv.setUint32(withPad - 8, Math.floor(bitLen / 2 ** 32));
    const H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
    const W = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let o = 0; o < withPad; o += 64) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(o + i * 4);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(W[i-15], 7) ^ rotr(W[i-15], 18) ^ (W[i-15] >>> 3);
        const s1 = rotr(W[i-2], 17) ^ rotr(W[i-2], 19) ^ (W[i-2] >>> 10);
        W[i] = (W[i-16] + s0 + W[i-7] + s1) >>> 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + Kc[i] + W[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const mj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + mj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
    }
    const out = [];
    for (let i = 0; i < 8; i++) out.push(H[i] >>> 24, (H[i] >>> 16) & 255, (H[i] >>> 8) & 255, H[i] & 255);
    return out;
  }
  const utf8 = s => Array.from(new TextEncoder().encode(s));
  const signed = arr => arr.map(b => (b > 127 ? b - 256 : b));

  // ---------- Sheets ----------
  function parseIn(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number' || typeof v === 'boolean' || v instanceof Date) return v;
    const s = String(v);
    if (s === '') return '';
    if (s[0] === "'") return s.slice(1);
    if (s[0] === '=') { MOCK.formulaWrites++; return '#FORMULA(' + s + ')'; }
    if (/^\s*[+-]?\d+(\.\d+)?([eE][+-]?\d+)?\s*$/.test(s)) return Number(s);
    if (/^(true|false)$/i.test(s)) return s.toLowerCase() === 'true';
    if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(s)) return new Date(s);
    return s;
  }
  function display(v) {
    if (v === true) return 'TRUE';
    if (v === false) return 'FALSE';
    if (v instanceof Date) return v.toISOString();
    return String(v);
  }
  class Range {
    constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
    getRow() { return this.r; }
    getColumn() { return this.c; }
    getValues() {
      const out = [];
      for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) row.push(this.sh._get(this.r + i, this.c + j)); out.push(row); }
      return out;
    }
    getValue() { return this.sh._get(this.r, this.c); }
    setValues(vals) {
      if (vals.length !== this.nr || vals.some(r => r.length !== this.nc)) throw new Error('The number of rows/columns in the data does not match the range.');
      vals.forEach((row, i) => row.forEach((v, j) => this.sh._set(this.r + i, this.c + j, parseIn(v))));
      return this;
    }
    setValue(v) { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) this.sh._set(this.r + i, this.c + j, parseIn(v)); return this; }
    setFontWeight() { return this; }
    clearContent() { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) this.sh._set(this.r + i, this.c + j, ''); return this; }
    createTextFinder(text) {
      const range = this;
      const f = {
        entire: false,
        matchEntireCell(b) { f.entire = !!b; return f; },
        findAll() {
          const t = String(text).toLowerCase(), hits = [];
          for (let i = 0; i < range.nr; i++) for (let j = 0; j < range.nc; j++) {
            const v = range.sh._get(range.r + i, range.c + j);
            if (v === '') continue;
            const d = display(v).toLowerCase();
            if (f.entire ? d === t : d.indexOf(t) >= 0) hits.push(new Range(range.sh, range.r + i, range.c + j, 1, 1));
          }
          return hits;
        },
        findNext() { return f.findAll()[0] || null; },
      };
      return f;
    }
  }
  class Sheet {
    constructor(name, maxRows) { this.name = name; this.data = []; this.maxRows = maxRows || 1000; this.maxCols = 26; }
    getMaxColumns() { return this.maxCols; }
    insertColumnsAfter(after, n) { this.maxCols += n; }
    getLastColumn() {
      let m = 0;
      this.data.forEach(row => { if (row) for (let j = row.length; j > m; j--) if (row[j - 1] !== '' && row[j - 1] !== undefined) { m = j; break; } });
      return m;
    }
    deleteColumns(from, n) {
      if (from + n - 1 > this.maxCols) throw new Error('Those columns are out of bounds.');
      this.data.forEach(row => { if (row) row.splice(from - 1, n); });
      this.maxCols -= n;
    }
    getName() { return this.name; }
    setName(n) { this.name = n; return this; }
    copyTo(dst) {
      const c = new Sheet('Copy of ' + this.name, this.maxRows);
      c.data = this.data.map(r => r.slice());
      dst.sheets.push(c);
      return c;
    }
    getLastRow() {
      for (let r = this.data.length; r > 0; r--) { const row = this.data[r - 1]; if (row && row.some(v => v !== '' && v !== undefined)) return r; }
      return 0;
    }
    getMaxRows() { return this.maxRows; }
    insertRowsAfter(after, n) {
      if (after < this.data.length) this.data.splice(after, 0, ...Array.from({ length: n }, () => []));
      this.maxRows += n;
    }
    getRange(r, c, nr, nc) {
      if (typeof r === 'string') throw new Error('mock: A1 notation not supported');
      nr = nr == null ? 1 : nr; nc = nc == null ? 1 : nc;
      if (!(r >= 1 && c >= 1 && nr >= 1 && nc >= 1)) throw new Error('The starting row/col of the range is too small or count is 0. (' + [r, c, nr, nc] + ')');
      if (r + nr - 1 > this.maxRows || c + nc - 1 > this.maxCols) throw new Error('The coordinates of the range are outside the dimensions of the sheet.');
      return new Range(this, r, c, nr, nc);
    }
    setFrozenRows() { return this; }
    deleteRow(r) { this.data.splice(r - 1, 1); this.maxRows--; }
    deleteRows(r, n) { this.data.splice(r - 1, n); this.maxRows -= n; }
    _get(r, c) { const row = this.data[r - 1]; const v = row ? row[c - 1] : undefined; return v === undefined ? '' : v; }
    _set(r, c, v) { while (this.data.length < r) this.data.push([]); const row = this.data[r - 1]; while (row.length < c) row.push(''); row[c - 1] = v; }
  }
  let ssSeq = 0;
  class Spreadsheet {
    constructor(name) { this.id = 'ss' + (++ssSeq); this.name = name; this.sheets = [new Sheet('Sheet1', MOCK.maxRowsDefault)]; }
    getId() { return this.id; }
    getUrl() { return 'https://docs.google.com/spreadsheets/d/' + this.id; }
    getSheetByName(n) { return this.sheets.find(s => s.name === n) || null; }
    insertSheet(n) { const s = new Sheet(n, MOCK.maxRowsDefault); this.sheets.push(s); return s; }
    getSheets() { return this.sheets.slice(); }
    deleteSheet(s) { this.sheets = this.sheets.filter(x => x !== s); }
  }
  const spreadsheets = {};
  const active = new Spreadsheet('bound');
  spreadsheets[active.id] = active;
  MOCK.ss = active;
  G.SpreadsheetApp = {
    getActiveSpreadsheet: () => active,
    openById: id => spreadsheets[id] || (() => { throw new Error('not found'); })(),
    create: n => {
      const s = new Spreadsheet(n);
      spreadsheets[s.id] = s;
      const f = mkFile(n, 'spreadsheet', '', null);
      f.ss = s;
      files[s.id] = f;
      return s;
    },
    flush: () => {},
    getUi: () => { throw new Error('mock: no UI'); },
  };

  // ---------- Cache / Properties / Lock ----------
  const cacheStore = new Map();
  MOCK.cache = cacheStore;
  const cache = {
    get(k) { const e = cacheStore.get(k); if (!e) return null; if (e.exp < Date.now()) { cacheStore.delete(k); return null; } return e.v; },
    put(k, v, ttl) {
      if (typeof v !== 'string') throw new Error('cache value must be string');
      if (k.length > 250) throw new Error('cache key too long');
      if (v.length > 100 * 1024) throw new Error('Argument too large: value');
      cacheStore.set(k, { v, exp: Date.now() + Math.min(ttl == null ? 600 : ttl, 21600) * 1000 });
    },
    putAll(o, ttl) { Object.keys(o).forEach(k => cache.put(k, o[k], ttl)); },
    getAll(keys) { const o = {}; keys.forEach(k => { const v = cache.get(k); if (v !== null) o[k] = v; }); return o; },
    remove(k) { cacheStore.delete(k); },
    removeAll(keys) { keys.forEach(k => cacheStore.delete(k)); },
  };
  G.CacheService = { getScriptCache: () => cache };

  const propStore = {};
  MOCK.props = propStore;
  const props = {
    getProperty: k => (k in propStore ? propStore[k] : null),
    setProperty(k, v) { if (String(v).length > 9 * 1024) throw new Error('property too large'); propStore[k] = String(v); return props; },
    setProperties(o) { Object.keys(o).forEach(k => props.setProperty(k, o[k])); return props; },
    getProperties: () => Object.assign({}, propStore),
    deleteProperty(k) { delete propStore[k]; return props; },
  };
  G.PropertiesService = { getScriptProperties: () => props };
  G.LockService = { getScriptLock: () => ({ tryLock: () => true, waitLock() {}, releaseLock() {}, hasLock: () => true }) };

  // ---------- Utilities / misc ----------
  G.Utilities = {
    DigestAlgorithm: { SHA_256: 'SHA_256' },
    Charset: { UTF_8: 'UTF_8' },
    computeDigest: (alg, s) => signed(sha256(utf8(String(s)))),
    getUuid: () => G.crypto.randomUUID(),
    base64Decode: s => signed(Array.from(Buffer.from(s, 'base64'))),
    base64Encode: b => (typeof b === 'string' ? Buffer.from(b, 'utf8') : Buffer.from(b.map(x => x & 255))).toString('base64'),
    newBlob: (data, mime, name) => ({ data, mime, name, getName: () => name }),
    formatDate: (d, tz, fmt) => {
      const p = n => String(n).padStart(2, '0');
      return fmt.replace('yyyy', d.getFullYear()).replace('MM', p(d.getMonth() + 1)).replace('dd', p(d.getDate()))
        .replace('HH', p(d.getHours())).replace('mm', p(d.getMinutes()));
    },
  };
  MOCK.owner = 'owner@example.com';
  MOCK.activeEmail = '';   // 웹 앱 방문자(익명)
  G.Session = {
    getScriptTimeZone: () => 'Asia/Seoul',
    getActiveUser: () => ({ getEmail: () => MOCK.activeEmail }),
    getEffectiveUser: () => ({ getEmail: () => MOCK.owner }),
  };
  G.Logger = { log: (...a) => { MOCK.log.push(a.join(' ')); } };

  // ---------- Drive ----------
  let seq = 0;
  const files = {}, folders = {};
  MOCK.files = files;
  function mkFile(name, mime, content, folderId) {
    const id = 'f' + (++seq);
    const f = {
      id, name, mime, content, folderId, created: new Date(), trashed: false, sharing: null,
      getId: () => id, getName: () => f.name, getUrl: () => 'https://drive.google.com/file/d/' + id + '/view',
      getDateCreated: () => f.created, setTrashed: t => { f.trashed = t; }, isTrashed: () => f.trashed,
      setSharing: (a, p) => { f.sharing = [a, p]; },
      // 파일 내용(올린 이미지는 base64Decode가 만든 바이트 배열 그대로)
      getBlob: () => ({ getBytes: () => (Array.isArray(f.content) ? f.content.slice() : signed(Array.from(Buffer.from(String(f.content || ''))))), getContentType: () => f.mime }),
      getParents: () => { const list = f.folderId && folders[f.folderId] ? [folders[f.folderId]] : []; let i = 0; return { hasNext: () => i < list.length, next: () => list[i++] }; },
      moveTo: folder => { f.folderId = folder.getId(); return f; },
      makeCopy: (n, folder) => mkFile(n, f.mime, JSON.stringify(active.sheets.map(s => [s.name, s.data])), folder.getId()),
    };
    files[id] = f;
    return f;
  }
  function mkFolder(name) {
    const id = 'd' + (++seq);
    const d = {
      id, name, trashed: false,
      getId: () => id, getName: () => name, isTrashed: () => d.trashed,
      createFile: blob => mkFile(blob.name, blob.mime, blob.data, id),
      getFiles: () => {
        const list = Array.from(new Set(Object.values(files))).filter(f => f.folderId === id && !f.trashed); // 시트 파일은 두 이름으로 들어 있음
        let i = 0;
        return { hasNext: () => i < list.length, next: () => list[i++] };
      },
    };
    folders[id] = d;
    return d;
  }
  files[active.id] = Object.assign(mkFile('bound', 'sheet', '', null), {});
  files[active.id] = files['f' + seq]; // alias the bound sheet as a Drive file
  G.DriveApp = {
    Access: { ANYONE_WITH_LINK: 'ANYONE_WITH_LINK', PRIVATE: 'PRIVATE' },
    Permission: { VIEW: 'VIEW', NONE: 'NONE' },
    getRootFolder: () => ({}),
    createFolder: mkFolder,
    getFolderById: id => folders[id] || (() => { throw new Error('no folder'); })(),
    getFileById: id => files[id] || (() => { throw new Error('no file ' + id); })(),
  };
  // ---------- 메일·외부 요청·웹 앱 (보내지 않고 기록만) ----------
  MOCK.mails = [];
  MOCK.fetches = [];
  MOCK.fetchCode = 200;
  G.MailApp = {
    sendEmail: o => { if (MOCK.mailFail) throw new Error('메일 한도 초과(흉내)'); MOCK.mails.push(o); },
    getRemainingDailyQuota: () => 100 - MOCK.mails.length,
  };
  G.UrlFetchApp = {
    fetch: (url, opt) => {
      MOCK.fetches.push({ url, method: opt && opt.method, contentType: opt && opt.contentType, payload: opt && opt.payload, headers: opt && opt.headers });
      // 드라이브 파일 영구 삭제(Drive API)
      const dm = String(url).match(/^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/([A-Za-z0-9_-]+)$/);
      if (dm && opt && String(opt.method).toLowerCase() === 'delete') {
        if (MOCK.driveDeleteFails) return { getResponseCode: () => 403, getContentText: () => '{}' };
        const target = files[dm[1]];
        const ok = !!target;
        Object.keys(files).forEach(k => { if (files[k] === target) delete files[k]; }); // 같은 파일의 다른 이름(시트 id)도
        return { getResponseCode: () => (ok ? 204 : 404), getContentText: () => '' };
      }
      const hit = Object.keys(MOCK.fetchCodes || {}).find(k => url.indexOf(k) === 0);
      const code = hit ? MOCK.fetchCodes[hit] : MOCK.fetchCode;
      const bodyHit = Object.keys(MOCK.fetchBodies || {}).find(k => url.indexOf(k) === 0);
      return { getResponseCode: () => code, getContentText: () => (bodyHit ? MOCK.fetchBodies[bodyHit] : '{}') };
    },
    // 여러 요청을 한꺼번에(실제로는 동시에) 보냅니다. 요청마다 url이 들어 있습니다
    fetchAll: reqs => {
      MOCK.fetchAllCalls = (MOCK.fetchAllCalls || 0) + 1;
      if (MOCK.fetchAllThrows) throw new Error('Address unavailable');
      return reqs.map(r => G.UrlFetchApp.fetch(r.url, r));
    },
  };
  G.ContentService = {
    MimeType: { JSON: 'application/json', TEXT: 'text/plain' },
    createTextOutput: text => {
      const out = { text, mime: 'text/plain' };
      out.setMimeType = m => { out.mime = m; return out; };
      out.getContent = () => out.text;
      return out;
    },
  };
  G.HtmlService = {
    createHtmlOutput: html => {
      const out = { html, meta: [], title: '' };
      out.setTitle = x => { out.title = x; return out; };
      out.addMetaTag = (n, c) => { out.meta.push([n, c]); return out; };
      out.getContent = () => out.html;
      MOCK.lastHtml = out;
      return out;
    },
    createHtmlOutputFromFile: () => ({ getContent: () => '' }),
    createTemplateFromFile: () => {
      const t = {
        evaluate: () => {
          const out = { meta: [], title: '', favicon: '' };
          out.setTitle = x => { out.title = x; return out; };
          out.addMetaTag = (n, c) => { out.meta.push([n, c]); return out; };
          out.setFaviconUrl = u => { out.favicon = u; return out; };
          MOCK.lastHtml = out;
          return out;
        },
      };
      return t;
    },
  };
  const triggers = [];
  G.ScriptApp = {
    getOAuthToken: () => 'test-oauth-token',
    getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/TESTID/exec' }),
    getProjectTriggers: () => triggers.slice(),
    deleteTrigger: t => { triggers.splice(triggers.indexOf(t), 1); },
    newTrigger: fn => {
      const make = extra => () => { const t = Object.assign({ getHandlerFunction: () => fn }, extra || {}); triggers.push(t); return t; };
      return { timeBased: () => ({
        everyDays: () => ({ atHour: () => ({ create: make() }) }),
        at: d => ({ create: make({ at: +d }) }),          // 예약 글: 정한 시각 한 번
        after: ms => ({ create: make({ at: Date.now() + ms }) }),
      }) };
    },
  };
  MOCK.triggers = triggers;
})(globalThis);
