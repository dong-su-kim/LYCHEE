#!/bin/bash
# 기존 화면 시험을 새 서버로: ./run-ui.sh test-chat.js test-cw.js ...
cd /home/claude/rp-sns && node tools/build-site.js >/dev/null
for t in "$@"; do
  /home/claude/rp-cf/test/reset.sh 8790 || exit 1
  pkill -f cf-bridge.js; sleep 0.3
  (node /home/claude/rp-cf/test/cf-bridge.js > /tmp/bridge.log 2>&1 &); sleep 0.8
  echo "== $t"
  (cd /home/claude/rp-sns/harness && MODE=static timeout 400 node $t 2>&1 | grep -v "^통과\|^PASS" | tail -15)
done
pkill -f cf-bridge.js; pkill -f "wrangler dev"
