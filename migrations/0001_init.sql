-- 리치(lychee): D1 스키마
-- 글 번호: 사이트 글 1부터, 마스토돈에서 가져온 글 1000001부터(시트 버전과 같은 번호)
-- 번호표: rev(무언가 바뀔 때마다 1씩), post_seq(사이트 글), import_seq(가져온 글), user_seq, au_seq, theme_v(꾸미기 버전)
CREATE TABLE IF NOT EXISTS counters (k TEXT PRIMARY KEY, n INTEGER NOT NULL);
INSERT OR IGNORE INTO counters (k, n) VALUES ('rev', 0), ('post_seq', 0), ('import_seq', 1000000), ('user_seq', 0), ('au_seq', 0), ('npc_seq', 0), ('sched_seq', 0), ('theme_v', 0);
-- 사이트 전체 값: theme(꾸미기 JSON), site_url, vapid(앱 알림 키), masto_actors 등
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  handle TEXT NOT NULL,
  handle_lc TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',   -- 암호문
  bio TEXT NOT NULL DEFAULT '',            -- 암호문
  fields TEXT NOT NULL DEFAULT '',         -- 프로필 항목(라벨·내용, 3개까지) 암호문 JSON
  avatar_url TEXT NOT NULL DEFAULT '',     -- 암호문
  header_url TEXT NOT NULL DEFAULT '',     -- 암호문
  color TEXT NOT NULL DEFAULT '',
  pw TEXT NOT NULL,                        -- pbkdf2c$반복$솔트$SHA256(브라우저가 계산한 값)
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);

CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL,
  content TEXT NOT NULL DEFAULT '',        -- 암호문
  created_at INTEGER NOT NULL,
  reply_to INTEGER NOT NULL DEFAULT 0,
  root_id INTEGER NOT NULL,
  mentions TEXT NOT NULL DEFAULT '',       -- ,1,2,
  edited_at INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,
  au INTEGER NOT NULL DEFAULT 0,
  cw TEXT NOT NULL DEFAULT '',             -- 암호문
  pub INTEGER NOT NULL DEFAULT 0,          -- 공개 링크: 0 없음, 양수 켜짐(버전), 음수 꺼짐
  rev INTEGER NOT NULL DEFAULT 0,          -- 마지막으로 바뀐 때의 변경 번호(실시간 동기화)
  crev INTEGER NOT NULL DEFAULT 0,         -- 만든 때의 변경 번호(새 글인지 가리는 데 씀)
  imported INTEGER NOT NULL DEFAULT 0,     -- 1이면 마스토돈에서 가져온 글
  source_uri TEXT,                         -- 가져온 글: 원래 주소의 HMAC 색인
  source_reply TEXT,
  source_mentions TEXT,
  visibility TEXT,
  source_enc TEXT,                         -- 가져온 글: 원래 주소(암호문)
  media TEXT NOT NULL DEFAULT '',          -- 붙인 사진 목록(암호문 JSON). 사진 파일 자체는 암호화하지 않음
  likes TEXT NOT NULL DEFAULT '',          -- 마음을 찍은 멤버 ,1,2,
  npc INTEGER NOT NULL DEFAULT 0,          -- NPC로 올린 글: 함께 쓰는 NPC 번호, 이번 글만 쓴 이름이면 -1(user_id는 쓴 멤버 그대로)
  npc_enc TEXT,                            -- 이번 글만 쓴 NPC 이름·이미지·색(암호문 JSON)
  event TEXT NOT NULL DEFAULT '',          -- 타래 첫 글의 장소·날짜(사건, 암호문 JSON). 연표에 올라감
  npc_to TEXT NOT NULL DEFAULT ''          -- NPC 글 때문에 알림을 받는 멤버 ,1,2,(mentions와 달리 그 멤버에게만 보냄: NPC를 쓴 사람이 드러나지 않게)
);
CREATE INDEX IF NOT EXISTS posts_root ON posts (root_id, created_at);
CREATE INDEX IF NOT EXISTS posts_rev ON posts (rev);
CREATE INDEX IF NOT EXISTS posts_source ON posts (source_uri);
-- 홈·구분·프로필 목록은 쓴 시각 순(가져온 글이 원래 쓴 날짜 자리에 들어감)
CREATE INDEX IF NOT EXISTS posts_time ON posts (created_at, id);
CREATE INDEX IF NOT EXISTS posts_user_time ON posts (user_id, created_at, id);
CREATE INDEX IF NOT EXISTS posts_au_time ON posts (au, created_at, id);
-- 번호 순 색인은 쓴 시각 순 색인으로 바뀌었습니다(색인마다 글을 쓸 때 D1 쓰기 행이 하나씩 늘어서 지움)
DROP INDEX IF EXISTS posts_user;
DROP INDEX IF EXISTS posts_au;

CREATE TABLE IF NOT EXISTS mentions (
  user_id INTEGER NOT NULL,
  post_id INTEGER NOT NULL,
  PRIMARY KEY (user_id, post_id)
);

-- 알림창에서 삭제한 알림(글은 그대로)
CREATE TABLE IF NOT EXISTS notif_hidden (
  user_id INTEGER NOT NULL,
  post_id INTEGER NOT NULL,
  PRIMARY KEY (user_id, post_id)
);

-- 답하지 않은 멘션 대기열에서 직접 뺀 것(알림창의 알림은 그대로)
CREATE TABLE IF NOT EXISTS mention_done (
  user_id INTEGER NOT NULL,
  post_id INTEGER NOT NULL,
  PRIMARY KEY (user_id, post_id)
);

-- NPC 목록(멤버 모두가 함께 씀). data: 이름·이미지·색·소개(암호문 JSON). au가 0이 아니면 그 구분의 글에서만
CREATE TABLE IF NOT EXISTS npcs (
  id INTEGER PRIMARY KEY,
  au INTEGER NOT NULL DEFAULT 0,
  handle TEXT NOT NULL DEFAULT '',
  handle_lc TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL,
  created_by INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);

-- 예약 글: 정한 시각에 작업용 Durable Object가 올립니다. data: 본문·CW·사진·NPC(암호문 JSON). 사진은 media_files.post_id = -예약번호로 붙여 둠
-- state: wait(기다림) · busy(올리는 중) · fail(못 올림, error에 까닭)
CREATE TABLE IF NOT EXISTS scheduled (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL,
  at INTEGER NOT NULL,
  reply_to INTEGER NOT NULL DEFAULT 0,
  au INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'wait',
  error TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS scheduled_due ON scheduled (state, at);
CREATE INDEX IF NOT EXISTS scheduled_user ON scheduled (user_id, at);

-- 마스토돈 아카이브의 좋아요(likes.json): 원래 주소의 HMAC 색인. 상대 글을 나중에 가져와도 타래를 이을 때 마음으로 바꿉니다
CREATE TABLE IF NOT EXISTS import_likes (
  user_id INTEGER NOT NULL,
  source_uri TEXT NOT NULL,
  PRIMARY KEY (user_id, source_uri)
);

-- 북마크(사람마다)
CREATE TABLE IF NOT EXISTS bookmarks (
  user_id INTEGER NOT NULL,
  post_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, post_id)
);
CREATE INDEX IF NOT EXISTS bookmarks_time ON bookmarks (user_id, created_at);

-- 보관함: 사람마다 고른 타래(타래 첫 글 번호). 가져온 기록이 이어져 첫 글이 바뀌면 목록을 볼 때 고칩니다
CREATE TABLE IF NOT EXISTS thread_saves (
  user_id INTEGER NOT NULL,
  root_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '',  -- 보관한 사람만 보는 제목·메모(암호문)
  memo TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (user_id, root_id)
);
CREATE INDEX IF NOT EXISTS thread_saves_time ON thread_saves (user_id, created_at);

-- 프로필에 고정한 글(메인트): 내가 쓴 글만, 한 사람에 몇 개까지(posts.js PIN_MAX)
CREATE TABLE IF NOT EXISTS pins (
  post_id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pins_user ON pins (user_id, created_at);

CREATE TABLE IF NOT EXISTS aus (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,                      -- 암호문
  profiles TEXT NOT NULL DEFAULT '',       -- 암호문(JSON)
  created_by INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  view TEXT NOT NULL DEFAULT ''
);

-- 사람별 설정(알림 설정·앱 알림 구독 등, 값은 암호문)
CREATE TABLE IF NOT EXISTS settings (
  user_id INTEGER NOT NULL,
  k TEXT NOT NULL,
  v TEXT NOT NULL,
  PRIMARY KEY (user_id, k)
);

-- 이미지를 R2에 둘 때: 올린 파일과 붙은 글. post_id가 0이면 아직 글에 붙지 않은 것(하루 지나면 정리)
CREATE TABLE IF NOT EXISTS media_files (
  key TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  post_id INTEGER NOT NULL DEFAULT 0,
  size INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS media_files_post ON media_files (post_id, created_at);

-- 너무 잦은 시도 막기
CREATE TABLE IF NOT EXISTS rate (
  k TEXT PRIMARY KEY,
  n INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);

-- 글 검색 색인(search.js): 글 내용 대신 '두 글자 조각을 사이트 키로 바꾼 기호'만 넣습니다. 번호(rowid)는 쓴 시각(초) × 2^21 + 글 번호 아래 21비트.
-- 내용을 따로 두지 않고(content=''), 지울 수 있게(contentless_delete), 위치는 빼고(detail=none) 작게 둡니다
CREATE VIRTUAL TABLE IF NOT EXISTS post_search USING fts5(t, content='', contentless_delete=1, detail=none, tokenize='ascii');

-- 앱 연결(리치 앱 등): 앱마다 권한과 함께 발급한 토큰. 토큰 자체는 sessions에 오래 가는 로그인으로 들어가고, 여기에는 권한과 이름을 둡니다
CREATE TABLE IF NOT EXISTS app_grants (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  scopes TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS app_grants_user ON app_grants (user_id);
-- 앱 연결 화면에서 [허용]을 누르면 만드는 일회용 코드(5분)
CREATE TABLE IF NOT EXISTS app_codes (
  code_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  scopes TEXT NOT NULL,
  challenge TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

-- 글을 보낼 때 브라우저가 붙인 표: 답을 못 받아 같은 글을 다시 보내도 한 번만 올라가게(60일 뒤 정리)
CREATE TABLE IF NOT EXISTS post_nonces (
  user_id INTEGER NOT NULL,
  nonce TEXT NOT NULL,
  post_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, nonce)
) WITHOUT ROWID;
