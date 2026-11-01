#!/bin/bash
VAULT="$HOME/Documents/Obsidian/rules"
LOG="$VAULT/재즈 자동재생 로그.md"
log() {
  echo "- $(date '+%Y-%m-%d %H:%M:%S') $1" >> "$LOG"
}
[ -f "$LOG" ] || echo "# 재즈 자동재생 로그" > "$LOG"
log "실행 시작"

# 1. 검색 결과 열기
open -a "Brave Browser" "https://www.youtube.com/results?search_query=jazz+playlist"
log "검색 결과 페이지 열기"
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
log "첫 영상 클릭: $CLICK"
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
log "재생 시도: $PLAY"
log "실행 종료"
