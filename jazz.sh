#!/bin/bash
# 사용법: jazz.sh [start|stop] [알람ID] [--force]
#   인자 없이 실행하면 "start morning" (기존 아침 알람과 호환)
# 모든 출력과 오류를 ~/scripts/jazz.log 에 남김
exec >> "$HOME/scripts/jazz.log" 2>&1

DIR="$(cd "$(dirname "$0")" && pwd)"
ACTION="${1:-start}"
ID="${2:-morning}"
FORCE="$3"

echo "===== $(date '+%Y-%m-%d %H:%M:%S') $ACTION [$ID] 실행 시작 ====="

VAULT="$HOME/Documents/Obsidian/rules"
VLOG="$VAULT/로그/재즈 자동재생 로그.md"

# 알람 설정 불러오기 (jazz_settings.html 화면에서 편집 → alarms/<ID>.conf)
NAME="$ID"; ENABLED=1; START=""; END=""; QUERY="jazz playlist"; VOLUME=""
CONF="$DIR/alarms/$ID.conf"
if [ -f "$CONF" ]; then
  . "$CONF"
elif [ "$ID" != "morning" ]; then
  echo "설정 파일 없음: $CONF"; echo "===== 실행 종료 ====="; exit 1
fi

vlog() {
  echo "$1"
  echo "- $(date '+%Y-%m-%d %H:%M:%S') [$NAME] $1" >> "$VLOG" 2>/dev/null || echo "볼트 기록 실패"
}

# Brave 활성 탭에서 JavaScript 실행 (코드는 argv로 전달해 따옴표 문제를 피함)
js() {
  osascript -e 'on run argv' \
            -e 'tell application "Brave Browser" to tell active tab of front window to return execute javascript (item 1 of argv)' \
            -e 'end run' "$1" 2>&1
}

# 검색어를 URL 형식으로 변환 (한글 포함)
urlencode() {
  local LC_ALL=C s="$1" out="" c h i
  for ((i=0; i<${#s}; i++)); do
    c="${s:i:1}"
    case "$c" in
      [a-zA-Z0-9.~_-]) out+="$c" ;;
      " ") out+="+" ;;
      *) printf -v h '%%%02X' "'$c"; out+="$h" ;;
    esac
  done
  echo "$out"
}

# HH:MM → 자정 이후 분
mins() { local h="${1%%:*}" m="${1##*:}"; echo $((10#$h * 60 + 10#$m)); }

STATE="$DIR/state"; mkdir -p "$STATE"
TABFILE="$STATE/$ID.tab"

# ---------- 종료 ----------
# state/<ID>.tab : 1줄째 탭 id, 2줄째 영상 id(v=...)
if [ "$ACTION" = "stop" ]; then
  if [ ! -s "$TABFILE" ]; then
    vlog "종료: 이 알람이 연 탭 기록이 없음"
  else
    TAB=$(sed -n 1p "$TABFILE"); VID=$(sed -n 2p "$TABFILE")
    # 탭 id는 문자열로 비교 (Brave가 문자열로 주거나 AppleScript 정수 범위를 넘는 경우 대비)
    # id로 못 찾으면 이 알람이 재생한 영상 주소(v=영상id)로 한 번 더 찾음
    R=$(osascript -e 'on run argv' \
      -e 'set tid to item 1 of argv' \
      -e 'set vid to item 2 of argv' \
      -e 'if application "Brave Browser" is not running then return "Brave 꺼져 있음"' \
      -e 'tell application "Brave Browser"' \
      -e 'set seen to {}' \
      -e 'repeat with w in windows' \
      -e 'repeat with t in tabs of w' \
      -e 'set end of seen to (id of t as text)' \
      -e 'if (id of t as text) is tid then' \
      -e 'close t' \
      -e 'return "탭 닫음 (id 일치)"' \
      -e 'end if' \
      -e 'end repeat' \
      -e 'end repeat' \
      -e 'if vid is not "" then' \
      -e 'repeat with w in windows' \
      -e 'repeat with t in tabs of w' \
      -e 'if (URL of t) contains ("v=" & vid) then' \
      -e 'close t' \
      -e 'return "탭 닫음 (영상 주소 일치)"' \
      -e 'end if' \
      -e 'end repeat' \
      -e 'end repeat' \
      -e 'end if' \
      -e 'set AppleScript'"'"'s text item delimiters to ","' \
      -e 'return "탭을 찾지 못함 / 현재 탭 id: " & (seen as text)' \
      -e 'end tell' \
      -e 'end run' "$TAB" "$VID" 2>&1)
    vlog "종료: $R (기록된 id=$TAB, 영상=$VID)"
    case "$R" in "탭 닫음"*|"Brave 꺼져 있음") rm -f "$TABFILE" ;; esac
  fi
  echo "===== 실행 종료 ====="; exit 0
fi

# ---------- 시작 ----------
if [ "$FORCE" != "--force" ]; then
  if [ "$ENABLED" != "1" ]; then
    vlog "알람이 꺼져 있어 건너뜀"; echo "===== 실행 종료 ====="; exit 0
  fi
  # 잠자기 등으로 늦게 실행된 경우: 종료 시간이 지났거나(종료 없음이면 30분 초과) 늦으면 건너뜀
  if [ -n "$START" ]; then
    NOW=$(mins "$(date +%H:%M)"); S=$(mins "$START")
    LATE=$(( (NOW - S + 1440) % 1440 ))
    if [ -n "$END" ]; then
      WIN=$(( ($(mins "$END") - S + 1440) % 1440 )); [ "$WIN" -eq 0 ] && WIN=1440
    else
      WIN=30
    fi
    if [ "$LATE" -ge "$WIN" ]; then
      vlog "예정 시각($START)보다 ${LATE}분 늦어 건너뜀"; echo "===== 실행 종료 ====="; exit 0
    fi
  fi
fi

# 볼륨 설정 (설정값이 있을 때만)
if [ -n "$VOLUME" ]; then
  osascript -e "set volume output volume $VOLUME without output muted"
  vlog "볼륨 $VOLUME 으로 설정"
fi

# 1. 검색 결과 열기
open -a "Brave Browser" "https://www.youtube.com/results?search_query=$(urlencode "$QUERY")"
vlog "검색 결과 페이지 열기 ($QUERY)"

# 2. 검색 결과에 실제 영상 링크가 뜰 때까지 기다린 뒤 첫 영상 클릭 (최대 40초)
CLICK=""
for i in $(seq 1 20); do
  sleep 2
  CLICK=$(js "var a=[...document.querySelectorAll('a')].find(x=>x.href.includes('/watch?v=') && x.offsetParent!==null); if(a){a.click(); 'clicked'} else {''}")
  [ "$CLICK" = "clicked" ] && break
done
[ -n "$CLICK" ] || CLICK="not found"
vlog "첫 영상 클릭: $CLICK"

# 종료 시간에 닫을 수 있도록 이 탭의 id를 기록
TAB=$(osascript -e 'tell application "Brave Browser" to return (id of active tab of front window) as text' 2>/dev/null)
[ -n "$TAB" ] && echo "$TAB" > "$TABFILE"

# 3. 영상 페이지(/watch)로 이동했는지 확인 (최대 30초)
LOC=""
for i in $(seq 1 15); do
  sleep 2
  LOC=$(js "location.href")
  case "$LOC" in *"/watch"*) break ;; esac
done
vlog "현재 주소: $LOC"
VID=$(printf '%s' "$LOC" | sed -n 's/.*[?&]v=\([^&]*\).*/\1/p')
[ -n "$TAB" ] && printf '%s\n%s\n' "$TAB" "$VID" > "$TABFILE"

# 4. 영상 페이지에서만 재생
# 소리 있는 자동재생은 막히는 경우가 많으므로 음소거로 먼저 시작한 뒤 소리를 켬
if [[ "$LOC" == *"/watch"* ]]; then
  sleep 3
  PLAY=$(js "var v=document.querySelector('video'); if(v){v.muted=true; v.play().catch(()=>{}); 'started muted'} else {'no video'}")
  sleep 3
  STATE_MSG=$(js "var v=document.querySelector('video'); if(v){v.muted=false; v.play().catch(()=>{}); 'paused=' + v.paused + ' muted=' + v.muted + ' time=' + v.currentTime} else {'no video'}")
  vlog "재생 시도: $PLAY / 상태: $STATE_MSG"
else
  vlog "영상 페이지가 아니라서 재생 안 함"
fi
echo "===== 실행 종료 ====="
