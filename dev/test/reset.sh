#!/bin/bash
# 로컬 서버를 빈 DB로 다시 띄웁니다. 사용: ./reset.sh [포트]
#   R2=1 ./reset.sh  → 사진 저장소(R2 버킷 MEDIA)를 연결한 설정으로 띄움(wrangler.toml의 주석을 푼 사본)
#   OLDDB=1          → 이미지 칸·알림 삭제·북마크 표·프로필 항목 칸이 생기기 전의 옛 표로 시작(업데이트 받은 사이트 흉내)
PORT=${1:-8787}
cd /home/claude/rp-cf/worker
pkill -f "wrangler dev" 2>/dev/null; sleep 1
rm -rf .wrangler/state
CONF=wrangler.toml
if [ "$R2" = "1" ]; then
  sed -e 's/^# \[\[r2_buckets\]\]/[[r2_buckets]]/' -e 's/^# binding = "MEDIA"/binding = "MEDIA"/' -e 's/^# bucket_name = "lychee-media"/bucket_name = "lychee-media"/' wrangler.toml > .wrangler-r2.toml
  CONF=.wrangler-r2.toml
fi
# 시험은 바깥에 접속하지 않으므로 기본 카탈로그 주소(PLUGIN_CATALOG)를 빼고 띄웁니다(카탈로그는 시험마다 흉내 서버로)
sed -e 's/^PLUGIN_CATALOG = /# PLUGIN_CATALOG = /' $CONF > .wrangler-test.toml
# ACCOUNTS=3 ./reset.sh → 계정을 3개까지(세 사람 시험)
if [ -n "$ACCOUNTS" ]; then sed -i "s/^MAX_ACCOUNTS = \"[0-9]*\"/MAX_ACCOUNTS = \"$ACCOUNTS\"/" .wrangler-test.toml; fi
CONF=.wrangler-test.toml
if [ "$OLDDB" = "1" ]; then
  # 옛 표: media 칸, media_files·notif_hidden·bookmarks 표가 없는 0001
  rm -rf /tmp/olddb-mig
  mkdir -p /tmp/olddb-mig && python3 - <<'PY'
import re
s=open('migrations/0001_init.sql',encoding='utf-8').read()
# 마음 칸(likes)·대기열 표(mention_done)·좋아요 가져오기 표(import_likes)도 없던 때
s=re.sub(r"  media TEXT NOT NULL DEFAULT '',( +-- 붙인 사진 목록[^\n]*)\n  likes [^\n]*\n  npc [^\n]*\n  npc_enc [^\n]*\n  event [^\n]*\n  npc_to [^\n]*\n", lambda m: "  media TEXT NOT NULL DEFAULT '' " + m.group(1) + "\n", s)
s=re.sub(r"-- NPC 목록[\s\S]*?deleted INTEGER NOT NULL DEFAULT 0\n\);\n\n", "", s)
s=re.sub(r"-- 예약 글: [\s\S]*?CREATE INDEX IF NOT EXISTS scheduled_user ON scheduled \(user_id, at\);\n\n", "", s)
s=s.replace(", ('npc_seq', 0), ('sched_seq', 0)", "")
s=re.sub(r"\n-- 답하지 않은 멘션 대기열에서 직접 뺀 것[\s\S]*?PRIMARY KEY \(user_id, source_uri\)\n\);\n","\n",s)
s=s.replace("source_enc TEXT,                         -- 가져온 글: 원래 주소(암호문)\n  media TEXT NOT NULL DEFAULT ''           -- 붙인 사진 목록(암호문 JSON). 사진 파일 자체는 암호화하지 않음\n);","source_enc TEXT\n);")
s=re.sub(r"-- (사진|이미지)를 R2에 둘 때[\s\S]*?CREATE INDEX IF NOT EXISTS media_files_post ON media_files \(post_id, created_at\);\n\n","",s)
# 알림 삭제·북마크 표도 없던 때
s=re.sub(r"-- 알림창에서 삭제한 알림[\s\S]*?CREATE INDEX IF NOT EXISTS bookmarks_time ON bookmarks \(user_id, created_at\);\n","",s)
# 쓴 시각 순 색인·타래 보관 표도 없던 때
s=re.sub(r"-- 홈·구분·프로필 목록은 쓴 시각 순[\s\S]*?DROP INDEX IF EXISTS posts_au;\n","CREATE INDEX IF NOT EXISTS posts_user ON posts (user_id, id);\nCREATE INDEX IF NOT EXISTS posts_au ON posts (au, id);\n",s)
s=re.sub(r"\n-- 보관함: 사람마다 고른 타래[\s\S]*?CREATE INDEX IF NOT EXISTS thread_saves_time ON thread_saves \(user_id, created_at\);\n","",s)
# 프로필 항목 칸도 없던 때
s=s.replace("  fields TEXT NOT NULL DEFAULT '',         -- 프로필 항목(라벨·내용, 3개까지) 암호문 JSON\n","")
s=re.sub(r"\n-- 글 검색 색인[\s\S]*$","\n",s)
assert 'likes' not in s and 'npc' not in s and 'scheduled' not in s and 'sched_seq' not in s and 'mention_done' not in s and 'import_likes' not in s and 'media' not in s and 'bookmarks' not in s and 'notif_hidden' not in s and 'fields TEXT' not in s and 'thread_saves' not in s and 'posts_time' not in s and 'post_search' not in s
open('/tmp/olddb-mig/0001_init.sql','w',encoding='utf-8').write(s)
PY
  sed -e 's#^migrations_dir = "migrations"#migrations_dir = "/tmp/olddb-mig"#' $CONF > .wrangler-old.toml
  npx wrangler d1 migrations apply DB --local -c .wrangler-old.toml >/dev/null 2>&1
  rm -f .wrangler-old.toml
else
  npx wrangler d1 migrations apply DB --local -c $CONF >/dev/null 2>&1
fi
# SAVEMAX=6 ./reset.sh → 보관함 한도를 작게(시험용 DEV_SAVE_MAX)
EXTRA=""
if [ -n "$SAVEMAX" ]; then EXTRA="--var DEV_SAVE_MAX:$SAVEMAX"; fi
# SIDX=묶음,하루예전글,검색때새글,검색때예전글 ./reset.sh → 검색 색인 한도를 작게(시험용 DEV_SIDX_*)
if [ -n "$SIDX" ]; then IFS=, read sa sb sc sd <<< "$SIDX"; EXTRA="$EXTRA --var DEV_SIDX_CHUNK:$sa --var DEV_SIDX_BACK_DAY:$sb --var DEV_SIDX_LIVE:$sc --var DEV_SIDX_BACK:$sd"; fi
(npx wrangler dev -c $CONF --port $PORT --local --ip 127.0.0.1 --test-scheduled $EXTRA > /tmp/wrangler.log 2>&1 &)
for i in $(seq 1 60); do sleep 1; curl -s http://127.0.0.1:$PORT/ >/dev/null && exit 0; done
echo "wrangler dev가 뜨지 않았습니다"; exit 1
