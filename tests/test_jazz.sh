#!/bin/bash
# jazz.sh 시나리오 테스트 — macOS 명령(osascript/date/sleep/caffeinate)을 가짜로 바꿔 실행
# 사용: bash tests/test_jazz.sh   (Linux bash 5, macOS bash 3.2 모두)
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FAKEBIN="$ROOT/tests/fakebin"
export REAL_DATE="$(command -v date)" REAL_SLEEP="$(command -v sleep)"
PASS=0; FAIL=0

setup() {
  T="$(mktemp -d)"; export FAKE_DIR="$T"
  mkdir -p "$T/scripts/alarms"; cp "$ROOT/jazz.sh" "$T/scripts/"
  conf sleep "수면 재즈" 22:00 00:00 MTWRFSU "sleep jazz"
}
teardown() { rm -rf "$T"; }
conf() { printf 'NAME=%s\nENABLED=1\nSTART=%s\nEND=%s\nDAYS=%s\nQUERY=%s\nVOLUME=\n' "$2" "$3" "$4" "$5" "$6" > "$T/scripts/alarms/$1.conf"; }
# run <HH:MM> <요일 1-7> <jazz.sh 인자...>
run() { FAKE_NOW="$1" FAKE_DOW="$2" HOME="$T" PATH="$FAKEBIN:$PATH" /bin/bash "$T/scripts/jazz.sh" "${@:3}"; }
log() { cat "$T/scripts/jazz.log"; }
ok()  { if eval "$2"; then PASS=$((PASS+1)); echo "  ✓ $1"; else FAIL=$((FAIL+1)); echo "  ✗ $1"; echo "----- log"; log | sed 's/^/    /'; fi; }

echo "1. 정상 start → stop"
setup
run 22:00 1 start sleep
ok "탭 id·영상 id 기록" '[ "$(sed -n 1p $T/scripts/state/sleep.tab)" = 389323006 ] && [ "$(sed -n 2p $T/scripts/state/sleep.tab)" = ARSq6GFSLGY ]'
run 00:00 2 stop sleep
ok "탭 닫음, 기록 삭제" 'log | grep -q "종료: 탭 닫음 (id 일치)" && [ ! -e $T/scripts/state/sleep.tab ]'
teardown

echo "2. 한글 검색어 URL 인코딩 (#7, bash 3.2 부호 확장)"
setup; conf k "한글" 22:00 "" MTWRFSU "수면 재즈 & lo-fi"
run 22:00 1 start k
ok "%EC%88%98%EB%A9%B4+%EC%9E%AC%EC%A6%88+%26+lo-fi" 'grep -q "OPENURL https://www.youtube.com/results?search_query=%EC%88%98%EB%A9%B4+%EC%9E%AC%EC%A6%88+%26+lo-fi$" $T/calls'
teardown

echo "3. start 도중 stop — start가 중단되고 다른 탭을 건드리지 않음 (#8)"
setup
# start 의 각 대기를 0.6초로 늘리고, 영상 클릭 직후(약 1초)에 stop
FAKE_SLEEP=0.6 run 22:00 1 start sleep & SP=$!
"$REAL_SLEEP" 1.0
run 22:01 1 stop sleep
wait $SP
ok "start 중단 로그" 'log | grep -q "종료 요청을 받아 시작을 중단"'
ok "중단 후 재생 시도 없음" '! log | grep -q "재생 시도"'
ok "stop이 탭 닫음, 상태 정리" 'log | grep -q "종료: 탭 닫음" && [ -z "$(ls -A $T/scripts/state)" ]'
teardown

echo "4. 재생 탭이 사라지면 즉시 중단 (#9)"
setup; touch "$T/notab"
run 22:00 1 start sleep
ok "재생 탭이 닫혀 중단" 'log | grep -q "재생 탭이 닫혀 중단"'
teardown

echo "5. 같은 알람 동시 실행 방지"
setup
FAKE_SLEEP=0.3 run 22:00 1 start sleep & SP=$!
"$REAL_SLEEP" 0.5; run 22:00 1 start sleep; wait $SP
ok "두 번째 start 건너뜀" 'log | grep -q "이미 실행 중"'
ok "재생은 한 번만" '[ "$(log | grep -c "재생 시도")" = 1 ]'
teardown

echo "6. 죽은 잠금 회수"
setup; mkdir -p "$T/scripts/state/sleep.lock"; echo 999999 > "$T/scripts/state/sleep.lock/pid"
run 22:00 1 start sleep
ok "정상 재생" 'log | grep -q "재생 시도"'
teardown

echo "7. 늦은 실행 · 요일 검사"
setup; conf fri "금요일" 22:00 01:00 F "jazz"
run 22:00 5 start fri; ok "금 22:00 실행" 'log | grep -q "탭 열기"'; : > "$T/scripts/jazz.log"
run 22:30 6 start fri; ok "토 22:30 요일 아님" 'log | grep -q "예정 요일이 아니라"'; : > "$T/scripts/jazz.log"
run 00:30 6 start fri; ok "토 00:30 = 금 회차로 실행" 'log | grep -q "탭 열기"'; : > "$T/scripts/jazz.log"
run 00:30 7 start fri; ok "일 00:30 건너뜀" 'log | grep -q "예정 요일이 아니라"'; : > "$T/scripts/jazz.log"
run 07:58 2 start sleep; ok "22:00 알람이 다음날 07:58에 늦게 실행되면 건너뜀" 'log | grep -q "늦어 건너뜀"'; : > "$T/scripts/jazz.log"
run 07:58 2 start sleep --force; ok "--force는 검사 생략" 'log | grep -q "탭 열기"'
teardown

echo "8. 오래된 기록 · 기록 없음"
setup; mkdir -p "$T/scripts/state"; printf '1\nx\n100\n' > "$T/scripts/state/sleep.tab"
run 00:00 1 stop sleep; ok "24시간 넘은 기록 버림" 'log | grep -q "24시간 넘은 기록"'
run 00:00 1 stop sleep; ok "기록 없음" 'log | grep -q "탭 기록이 없음"'
teardown

echo "9. conf 는 실행되지 않음 (source 대신 파싱)"
setup
printf 'NAME=$(touch %s/pwned)\nQUERY=a;b`id`\nSTART=\n' "$T" > "$T/scripts/alarms/evil.conf"
run 00:00 1 start evil --force
ok "명령 실행 안 됨" '[ ! -e $T/pwned ]'
ok "검색어로만 인코딩" 'grep -q "search_query=a%3Bb%60id%60" $T/calls'
teardown

echo "10. 잘못된 알람 ID 거부"
setup; run 00:00 1 start "../x"; ok "거부" 'log | grep -q "잘못된 알람 ID"'; teardown

echo "11. 실행 중 stop 과 두 번째 start 가 겹쳐도 중단 요청이 사라지지 않음 (#12)"
setup
FAKE_SLEEP=0.6 run 22:00 1 start sleep & SA=$!
"$REAL_SLEEP" 1.0
run 22:01 1 stop sleep & SS=$!
"$REAL_SLEEP" 0.1
run 22:01 1 start sleep          # 재생 테스트 연타 같은 두 번째 start
wait $SA $SS
ok "두 번째 start 는 건너뜀" 'log | grep -q "이미 실행 중"'
ok "첫 start 가 중단 요청을 받음" 'log | grep -q "종료 요청을 받아 시작을 중단"'
ok "중단 후 재생 시도 없음" '! log | grep -q "재생 시도"'
teardown

echo "12. <video> 가 늦게 생겨도 기다렸다가 음소거 재생 (#21)"
setup
FAKE_NOVIDEO=3 run 22:00 1 start sleep
ok "재시도 후 started muted" 'log | grep -q "재생 시도: started muted"'
ok "no video 로 건너뛰지 않음" '! log | grep -q "재생 시도: no video"'
ok "영상 대기 6초 후 재생 (없음 3번 → 4번째 성공)" 'log | grep -q "started muted (영상 대기 6초)" && [ "$(cat $T/novideo)" = 3 ]'
teardown

echo "13. 끝까지 <video> 가 없으면 대기 시간 초과로 기록"
setup
FAKE_NOVIDEO=100 run 22:00 1 start sleep
ok "대기 시간 초과 (10번 시도)" 'log | grep -q "no video (대기 시간 초과, 10번 시도)"'
ok "소리 켜기 단계는 실행 안 함" '! grep -q "muted=false" $T/calls'
teardown

echo "14. <video> 를 기다리는 중 stop 이 오면 중단 (#8 회귀)"
setup
FAKE_NOVIDEO=100 FAKE_SLEEP=0.3 run 22:00 1 start sleep & SA=$!
"$REAL_SLEEP" 2.5
run 22:01 1 stop sleep
wait $SA
ok "대기 중 중단" 'log | grep -q "종료 요청을 받아 시작을 중단"'
ok "재생 시도 기록 없음" '! log | grep -q "재생 시도"'
ok "탭 닫음" 'log | grep -q "종료: 탭 닫음"'
teardown

echo "15. 볼트 노트에 쓰지 않음, 기록은 jazz.log에만 (#47)"
setup; mkdir -p "$T/Documents/Obsidian/rules/로그"   # 예전 기본 볼트 경로(HOME=$T)를 미리 만들어 둠
run 22:00 1 start sleep
run 00:00 2 stop sleep
ok "start·stop 실행됨 (jazz.log에 기록)" 'log | grep -q "탭 열기" && log | grep -q "종료: 탭 닫음"'
ok "볼트 폴더가 비어 있음" '[ -z "$(ls -A "$T/Documents/Obsidian/rules/로그")" ]'
ok "\"볼트 기록 실패\" 없음" '! log | grep -q "볼트 기록 실패"'
teardown

echo; echo "결과: $PASS 통과, $FAIL 실패"
[ "$FAIL" = 0 ]
