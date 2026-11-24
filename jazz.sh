#!/bin/bash
# 모든 출력과 오류를 ~/scripts/jazz.log 에 남김
exec >> "$HOME/scripts/jazz.log" 2>&1

echo "===== $(date '+%Y-%m-%d %H:%M:%S') 실행 시작 ====="

# 설정 불러오기 (jazz_settings.html 화면에서 편집 → jazz.conf)
ENABLED=1; SEARCH_QUERY="jazz playlist"; VOLUME=""
CONF="$(dirname "$0")/jazz.conf"
[ -f "$CONF" ] && . "$CONF"
if [ "$ENABLED" != "1" ]; then
  echo "알람이 꺼져 있어 종료"; echo "===== 실행 종료 ====="; exit 0
fi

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

VAULT="$HOME/Documents/Obsidian/rules"
VLOG="$VAULT/로그/재즈 자동재생 로그.md"
vlog() {
  echo "$1"
  echo "- $(date '+%Y-%m-%d %H:%M:%S') $1" >> "$VLOG" 2>/dev/null || echo "볼트 기록 실패"
}

# Brave 활성 탭에서 JavaScript 실행 (코드는 argv로 전달해 따옴표 문제를 피함)
js() {
  osascript -e 'on run argv' \
            -e 'tell application "Brave Browser" to tell active tab of front window to return execute javascript (item 1 of argv)' \
            -e 'end run' "$1" 2>&1
}

# 1. 검색 결과 열기
# 볼륨 설정 (설정값이 있을 때만)
if [ -n "$VOLUME" ]; then
  osascript -e "set volume output volume $VOLUME without output muted"
  vlog "볼륨 $VOLUME 으로 설정"
fi

open -a "Brave Browser" "https://www.youtube.com/results?search_query=$(urlencode "$SEARCH_QUERY")"
vlog "검색 결과 페이지 열기 ($SEARCH_QUERY)"

# 2. 검색 결과에 실제 영상 링크가 뜰 때까지 기다린 뒤 첫 영상 클릭 (최대 40초)
CLICK=""
for i in $(seq 1 20); do
  sleep 2
  CLICK=$(js "var a=[...document.querySelectorAll('a')].find(x=>x.href.includes('/watch?v=') && x.offsetParent!==null); if(a){a.click(); 'clicked'} else {''}")
  [ "$CLICK" = "clicked" ] && break
done
[ -n "$CLICK" ] || CLICK="not found"
vlog "첫 영상 클릭: $CLICK"

# 3. 영상 페이지(/watch)로 이동했는지 확인 (최대 30초)
LOC=""
for i in $(seq 1 15); do
  sleep 2
  LOC=$(js "location.href")
  case "$LOC" in *"/watch"*) break ;; esac
done
vlog "현재 주소: $LOC"

# 4. 영상 페이지에서만 재생
# 소리 있는 자동재생은 막히는 경우가 많으므로 음소거로 먼저 시작한 뒤 소리를 켬
if [[ "$LOC" == *"/watch"* ]]; then
  sleep 3
  PLAY=$(js "var v=document.querySelector('video'); if(v){v.muted=true; v.play().catch(()=>{}); 'started muted'} else {'no video'}")
  sleep 3
  STATE=$(js "var v=document.querySelector('video'); if(v){v.muted=false; v.play().catch(()=>{}); 'paused=' + v.paused + ' muted=' + v.muted + ' time=' + v.currentTime} else {'no video'}")
  vlog "재생 시도: $PLAY / 상태: $STATE"
else
  vlog "영상 페이지가 아니라서 재생 안 함"
fi
echo "===== 실행 종료 ====="
