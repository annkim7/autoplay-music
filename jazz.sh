#!/bin/bash
# 재즈 알람 실행 스크립트 (v3)
# 사용법: jazz.sh [start|stop] [알람ID] [--force]
#   인자 없이 실행하면 "start morning" (기존 com.user.jazz 예약과 호환)
#   --force : 켜짐/요일/늦은 실행 검사를 건너뜀 (설정 화면의 테스트용)

LOGFILE="$HOME/scripts/jazz.log"
# 로그가 1MB를 넘으면 jazz.log.1 로 넘김
if [ -f "$LOGFILE" ] && [ "$(wc -c < "$LOGFILE")" -gt 1048576 ]; then
  mv -f "$LOGFILE" "$LOGFILE.1"
fi
exec >> "$LOGFILE" 2>&1

DIR="$(cd "$(dirname "$0")" && pwd)"
ACTION="${1:-start}"
ID="${2:-morning}"
FORCE="$3"

echo "===== $(date '+%Y-%m-%d %H:%M:%S') $ACTION [$ID] 실행 시작 ====="

case "$ID" in *[!a-z0-9_-]*|"") echo "잘못된 알람 ID: $ID"; exit 1 ;; esac

VAULT="${JAZZ_VAULT:-$HOME/Documents/Obsidian/rules}"   # Obsidian 볼트 (환경변수로 변경 가능)
VLOG="$VAULT/로그/재즈 자동재생 로그.md"

# ---------- 설정 읽기 ----------
# conf는 source 하지 않고 KEY=VALUE 로 파싱 (파일이 수정돼도 코드가 실행되지 않음)
NAME="$ID"; ENABLED=1; START=""; END=""; DAYS="MTWRFSU"; QUERY="jazz playlist"; VOLUME=""
CONF="$DIR/alarms/$ID.conf"
if [ -f "$CONF" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    k="${line%%=*}"; v="${line#*=}"
    case "$k" in NAME|ENABLED|START|END|DAYS|QUERY|VOLUME) printf -v "$k" '%s' "$v" ;; esac
  done < "$CONF"
elif [ "$ID" != "morning" ]; then
  echo "설정 파일 없음: $CONF"; echo "===== 실행 종료 ====="; exit 1
fi

vlog() {
  echo "$1"
  echo "- $(date '+%Y-%m-%d %H:%M:%S') [$NAME] $1" >> "$VLOG" 2>/dev/null || echo "볼트 기록 실패"
}

# ---------- 상태 파일 ----------
STATE="$DIR/state"; mkdir -p "$STATE"
TABFILE="$STATE/$ID.tab"      # 1줄: 탭 id, 2줄: 영상 id, 3줄: 시작 시각(epoch)
LOCK="$STATE/$ID.lock"        # 알람별 잠금 (디렉터리, 안에 pid)
CANCEL="$STATE/$ID.cancel"    # stop → 실행 중인 start 에 중단 요청

acquire_lock() {
  if mkdir "$LOCK" 2>/dev/null; then
    echo $$ > "$LOCK/pid"; trap 'rm -rf "$LOCK"' EXIT; return 0
  fi
  local p; p=$(cat "$LOCK/pid" 2>/dev/null)
  if [ -n "$p" ] && kill -0 "$p" 2>/dev/null; then return 1; fi          # 실행 중
  if [ -z "$p" ] && [ -z "$(find "$LOCK" -maxdepth 0 -mmin +5 2>/dev/null)" ]; then return 1; fi  # 막 만들어지는 중
  rm -rf "$LOCK"                                                          # 죽은 프로세스의 잠금
  mkdir "$LOCK" 2>/dev/null || return 1
  echo $$ > "$LOCK/pid"; trap 'rm -rf "$LOCK"' EXIT; return 0
}

write_record() { printf '%s\n%s\n%s\n' "$TAB" "$VID" "$EPOCH" > "$TABFILE"; }

# ---------- 도우미 ----------
# 검색어를 URL 형식으로 (한글 포함). bash 3.2는 0x80 이상 바이트를 음수로 주므로 & 255 로 마스킹
urlencode() {
  local LC_ALL=C s="$1" out="" c n i
  for ((i=0; i<${#s}; i++)); do
    c="${s:i:1}"
    case "$c" in
      [a-zA-Z0-9.~_-]) out+="$c" ;;
      " ") out+="+" ;;
      *) printf -v n '%d' "'$c"; out+=$(printf '%%%02X' $((n & 255))) ;;
    esac
  done
  echo "$out"
}

# HH:MM → 자정 이후 분
mins() { local h="${1%%:*}" m="${1##*:}"; echo $((10#$h * 60 + 10#$m)); }

# 기록한 탭(id)에서만 JavaScript 실행. 탭이 없으면 __NO_TAB__
tjs() {
  osascript -e 'on run argv' \
    -e 'set tid to item 1 of argv' \
    -e 'if application "Brave Browser" is not running then return "__NO_TAB__"' \
    -e 'tell application "Brave Browser"' \
    -e 'repeat with w in windows' \
    -e 'repeat with t in tabs of w' \
    -e 'if (id of t as text) is tid then' \
    -e 'tell t to return execute javascript (item 2 of argv)' \
    -e 'end if' \
    -e 'end repeat' \
    -e 'end repeat' \
    -e 'end tell' \
    -e 'return "__NO_TAB__"' \
    -e 'end run' "$TAB" "$1" 2>&1
}

# 중단 요청 / 탭 사라짐 확인 → 즉시 종료 (잠금은 trap 이 해제)
check_abort() {
  if [ -e "$CANCEL" ]; then vlog "종료 요청을 받아 시작을 중단"; echo "===== 실행 종료 ====="; exit 0; fi
  if [ "$1" = "__NO_TAB__" ]; then vlog "재생 탭이 닫혀 중단"; echo "===== 실행 종료 ====="; exit 0; fi
}

# =====================================================================
# 종료
# =====================================================================
if [ "$ACTION" = "stop" ]; then
  # 실행 중인 start 가 있으면 중단 요청 후 끝날 때까지 최대 60초 대기
  touch "$CANCEL"
  for i in $(seq 1 60); do acquire_lock && break; sleep 1; done
  rm -f "$CANCEL"
  [ -d "$LOCK" ] && [ "$(cat "$LOCK/pid" 2>/dev/null)" = "$$" ] || vlog "종료: start 가 60초 안에 끝나지 않아 그대로 진행"

  if [ ! -s "$TABFILE" ]; then
    vlog "종료: 이 알람이 연 탭 기록이 없음"; echo "===== 실행 종료 ====="; exit 0
  fi
  TAB=$(sed -n 1p "$TABFILE"); VID=$(sed -n 2p "$TABFILE"); EPOCH=$(sed -n 3p "$TABFILE")
  if [ -z "$EPOCH" ] || [ $(( $(date +%s) - EPOCH )) -gt 86400 ]; then
    rm -f "$TABFILE"; vlog "종료: 24시간 넘은 기록이라 버림 (id=$TAB)"; echo "===== 실행 종료 ====="; exit 0
  fi
  # 1순위: 탭 id (문자열 비교). 2순위: 이 알람의 영상/라디오 믹스(v=영상id 또는 list=RD영상id)가 열린 YouTube 탭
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
    -e 'set u to URL of t' \
    -e 'if u contains "youtube.com/watch" and (u contains ("list=RD" & vid) or u contains ("v=" & vid)) then' \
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
  echo "===== 실행 종료 ====="; exit 0
fi

# =====================================================================
# 시작
# =====================================================================
if ! acquire_lock; then
  # 잠금을 못 얻었으면 .cancel 은 건드리지 않음 — 실행 중인 start 에 대한 stop 의 요청일 수 있음 (#12)
  vlog "같은 알람이 이미 실행 중이라 건너뜀"; echo "===== 실행 종료 ====="; exit 0
fi
rm -f "$CANCEL"   # 잠금을 얻은 뒤에만, 지난번에 남은 중단 요청 제거

if [ "$FORCE" != "--force" ]; then
  if [ "$ENABLED" != "1" ]; then
    vlog "알람이 꺼져 있어 건너뜀"; echo "===== 실행 종료 ====="; exit 0
  fi
  if [ -n "$START" ]; then
    NOW=$(mins "$(date +%H:%M)"); S=$(mins "$START")
    LATE=$(( (NOW - S + 1440) % 1440 ))
    # 늦은 실행: 종료 시간이 지났거나(종료 없음이면 30분 초과) → 건너뜀
    if [ -n "$END" ]; then
      WIN=$(( ($(mins "$END") - S + 1440) % 1440 )); [ "$WIN" -eq 0 ] && WIN=1440
    else
      WIN=30
    fi
    if [ "$LATE" -ge "$WIN" ]; then
      vlog "예정 시각($START)보다 ${LATE}분 늦어 건너뜀"; echo "===== 실행 종료 ====="; exit 0
    fi
    # 요일: 자정을 넘겨 늦게 실행된 경우는 어제가 예정 요일이어야 함
    DOW=$(date +%u)                                   # 1=월 … 7=일
    [ "$NOW" -lt "$S" ] && DOW=$(( (DOW + 5) % 7 + 1 ))
    ALL="MTWRFSU"; L="${ALL:DOW-1:1}"
    case "$DAYS" in *"$L"*) ;; *) vlog "오늘은 예정 요일이 아니라 건너뜀 ($DAYS)"; echo "===== 실행 종료 ====="; exit 0 ;; esac
  fi
fi

# 실행 중에는 Mac이 잠들지 않도록 (이 스크립트가 끝나면 자동 해제)
command -v caffeinate >/dev/null && caffeinate -i -w $$ &

# 이전에 이 알람이 연 탭이 남아 있으면 기록은 덮어씀 (stop 은 이번 탭만 닫음)
VID=""; EPOCH=$(date +%s)

# 볼륨 설정 (설정값이 있을 때만)
if [ -n "$VOLUME" ]; then
  osascript -e 'on run argv' -e 'set volume output volume ((item 1 of argv) as integer) without output muted' -e 'end run' "$VOLUME"
  vlog "볼륨 $VOLUME 으로 설정"
fi

# 1. 새 탭을 직접 만들어 검색 결과 열기 → 그 탭의 id 를 즉시 기록
URL="https://www.youtube.com/results?search_query=$(urlencode "$QUERY")"
TAB=$(osascript -e 'on run argv' \
  -e 'if application "Brave Browser" is not running then' \
  -e 'tell application "Brave Browser" to activate' \
  -e 'delay 3' \
  -e 'end if' \
  -e 'tell application "Brave Browser"' \
  -e 'activate' \
  -e 'if (count of windows) = 0 then make new window' \
  -e 'set t to make new tab at end of tabs of front window with properties {URL:(item 1 of argv)}' \
  -e 'return (id of t) as text' \
  -e 'end tell' \
  -e 'end run' "$URL" 2>&1)
case "$TAB" in
  ''|*[!0-9]*) vlog "탭 만들기 실패: $TAB"; echo "===== 실행 종료 ====="; exit 1 ;;
esac
write_record
vlog "검색 결과 탭 열기 ($QUERY, 탭 id=$TAB)"

# 2. 검색 결과 페이지에서 실제 영상 링크가 뜰 때까지 기다린 뒤 첫 영상 클릭 (최대 40초)
CLICK=""
for i in $(seq 1 20); do
  sleep 2; check_abort
  CLICK=$(tjs "if(!location.href.includes('youtube.com/results')){'wrong page: '+location.href} else {var a=[...document.querySelectorAll('a')].find(x=>x.href.includes('/watch?v=') && x.offsetParent!==null); if(a){a.click(); 'clicked'} else {''}}")
  check_abort "$CLICK"
  [ "$CLICK" = "clicked" ] && break
done
[ -n "$CLICK" ] || CLICK="not found"
vlog "첫 영상 클릭: $CLICK"

# 3. 영상 페이지(/watch)로 이동했는지 확인 (최대 30초)
LOC=""
for i in $(seq 1 15); do
  sleep 2; check_abort
  LOC=$(tjs "location.href"); check_abort "$LOC"
  case "$LOC" in *"/watch"*) break ;; esac
done
vlog "현재 주소: $LOC"
VID=$(printf '%s' "$LOC" | sed -n 's/.*[?&]v=\([^&]*\).*/\1/p')
write_record

# 4. 영상 페이지에서만 재생
# 소리 있는 자동재생은 막히는 경우가 많으므로 음소거로 먼저 시작한 뒤 소리를 켬
if [[ "$LOC" == *"/watch"* ]]; then
  sleep 3; check_abort
  # <video> 가 늦게 생길 수 있어 2초 간격 최대 10번(약 20초) 기다림 (#21). 기다리는 동안에도 중단 요청 확인
  PLAY=""; TRY=0
  while [ "$TRY" -lt 10 ]; do
    TRY=$((TRY + 1))
    PLAY=$(tjs "var v=document.querySelector('video'); if(v){v.muted=true; v.play().catch(()=>{}); 'started muted'} else {'no video'}")
    check_abort "$PLAY"
    [ "$PLAY" = "started muted" ] && break
    sleep 2; check_abort
  done
  if [ "$PLAY" != "started muted" ]; then
    vlog "재생 시도: no video (대기 시간 초과, ${TRY}번 시도)"
  else
    [ "$TRY" -gt 1 ] && PLAY="$PLAY (영상 대기 $(( (TRY - 1) * 2 ))초)"
    sleep 3; check_abort
    STATE_MSG=$(tjs "var v=document.querySelector('video'); if(v){v.muted=false; v.play().catch(()=>{}); 'paused=' + v.paused + ' muted=' + v.muted + ' time=' + v.currentTime} else {'no video'}")
    check_abort "$STATE_MSG"
    vlog "재생 시도: $PLAY / 상태: $STATE_MSG"
  fi
else
  vlog "영상 페이지가 아니라서 재생 안 함"
fi
echo "===== 실행 종료 ====="
