#!/bin/bash
# 모든 출력과 오류를 ~/scripts/jazz.log 에 남김 (launchd는 Documents 쓰기 권한이 없을 수 있음)
exec >> "$HOME/scripts/jazz.log" 2>&1

echo "===== $(date '+%Y-%m-%d %H:%M:%S') 실행 시작 ====="

# Obsidian 볼트 쪽 로그 (실패해도 스크립트는 계속 진행)
VAULT="$HOME/Documents/Obsidian/rules"
VLOG="$VAULT/재즈 자동재생 로그.md"
vlog() {
  echo "- $(date '+%Y-%m-%d %H:%M:%S') $1" >> "$VLOG" 2>/dev/null || echo "볼트 기록 실패: $1"
  echo "$1"
}

# 1. 검색 결과 열기
open -a "Brave Browser" "https://www.youtube.com/results?search_query=jazz+playlist"
vlog "검색 결과 페이지 열기"
sleep 6

# 2. 첫 번째 영상 클릭
CLICK=$(osascript << 'APPLESCRIPT' 2>&1
tell application "Brave Browser"
  tell active tab of front window
    return execute javascript "var a = document.querySelector('ytd-video-renderer a#video-title'); a ? (a.click(), 'clicked') : 'not found';"
  end tell
end tell
APPLESCRIPT
)
vlog "첫 영상 클릭: $CLICK"
sleep 8

# 3. 재생
PLAY=$(osascript << 'APPLESCRIPT' 2>&1
tell application "Brave Browser"
  tell active tab of front window
    return execute javascript "var v = document.querySelector('video'); v ? (v.play(), 'playing') : 'no video';"
  end tell
end tell
APPLESCRIPT
)
vlog "재생 시도: $PLAY"
echo "===== 실행 종료 ====="
