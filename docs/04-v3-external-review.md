# 04. v3 — 외부 검수 반영 (2026-11-24)

## 검수 방식
- 구현(Claude)과 **분리된 검수 AI**에 문서 3개를 넘겼습니다: 작업 정리, 소스 코드 전체, 실행 로그.
- 검수자는 실제 Mac에서 **읽기 전용**으로 확인했습니다(bash 버전, LaunchAgents, `pmset -g sched`, 로그). 설정은 바꾸지 않았습니다.
- 결과: **조건부 통과** — 필수 수정 5개, 권장 개선 20여 개, 문서 불일치 12개. ([원문](review/2026-11-24-review-v2.1.md))

## 반영 원칙
1. **지적을 로그로 다시 확인한 뒤 반영했습니다.** (15:41:54 `no video`, `chrome://newtab/` 4회 → 일치)
2. **고친 버그마다 재현 테스트를 만들었습니다.** 같은 테스트를 v2.1에 돌리면 실패합니다.
3. **반영하지 않은 항목은 이유와 함께 남겼습니다.**

## 필수 수정
| 이슈 | 문제 | 해결 | 테스트 |
|---|---|---|---|
| [#7](https://github.com/annkim7/autoplay-music/issues/7) | bash 3.2에서 한글 URL 인코딩 깨짐 (`%FFFF…EC`) | `printf '%d'` 후 `& 255` | `test_jazz.sh` 2번, CI macOS |
| [#8](https://github.com/annkim7/autoplay-music/issues/8) | start 도중 stop → start가 다른 탭에 JS 실행 | 알람별 `mkdir` 잠금(pid, 죽은 잠금 회수) + stop의 `.cancel` 중단 요청 + 단계별 `check_abort` | 3번, 5번, 6번 |
| [#9](https://github.com/annkim7/autoplay-music/issues/9) | "앞 창 활성 탭" 가정 → newtab 실패, 엉뚱한 탭 닫힘 위험 | AppleScript `make new tab`으로 탭을 직접 만들고 **반환 id에서만** JS 실행 | 4번 |
| [#10](https://github.com/annkim7/autoplay-music/issues/10) | "설정만 저장" → conf만 바뀌고 예약은 그대로 → 알람이 조용히 건너뛰어짐 | 저장 = `alarms.json` 초안, conf·launchd·pmset은 적용할 때만. 미적용 배너 | `TestHTTP` |
| [#11](https://github.com/annkim7/autoplay-music/issues/11) | 라디오 믹스에서 곡이 바뀌면 `v=`가 달라져 대체 검색 실패 | `list=RD<영상id>`도 대체 조건에 포함, `youtube.com/watch` 탭으로 한정 | — |

## 권장 개선 ([#12](https://github.com/annkim7/autoplay-music/issues/12))
- **jazz.sh**
  - 요일 검사(자정 넘김 포함)
  - `caffeinate -i -w $$`
  - 볼륨을 argv로 전달
  - 로그 1MB 넘으면 교체
  - conf는 파싱만(`source` 안 함)
  - 기록에 시작 시각 + 24시간 만료
- **서버**
  - 새 예약을 먼저 등록한 뒤 옛 예약 삭제, bootstrap 재시도
  - 정확한 경로 비교
  - 실제 `pmset -g sched` 값과 비교, 관리자 명령 화이트리스트
  - Lock, 원자적 저장
  - 입력 검사(dict·크기·ASCII 숫자)
  - 깨진 JSON은 보존하고 경고
  - 포트 점유 확인
- **화면**
  - 403일 때 "새로고침" 안내
  - load 예외 처리
  - beforeunload 경고
  - 모든 값 이스케이프
  - 테스트는 저장 전 화면 값으로 실행

## 반영하지 않은 것
| 항목 | 이유 |
|---|---|
| stop의 "회차" 정밀 검사 | 24시간 만료로 대체. start·stop이 함께 밀려 실행되면 start가 늦은 실행 검사로 먼저 건너뛰므로 실제 영향이 작음 |
| 같은 Mac의 다른 계정 접근 | 검수에서도 참고 수준. 값 검증으로 임의 실행은 불가 |

## 검수 과정에서 드러난 구현 쪽 실수
- 테스트 환경(Linux)과 실제 환경(macOS)의 차이를 "✅"로 뭉뚱그렸습니다. → 지금은 테스트 표에 **실행 환경**을 함께 적습니다.
- 로그의 마지막 줄(`no video`)을 확인하지 않았습니다. → 테스트에서 "중단 후 재생 시도 없음"을 직접 검사합니다.
- 검수 도중 v3 파서로 바꾸면서 **기존 형식 conf에 따옴표가 섞이는 문제**를 새로 만들 뻔했습니다. 적용 전에 발견해 conf를 다시 만들었습니다.

## 남은 일
- [#15](https://github.com/annkim7/autoplay-music/issues/15) 실기기 검증: 한글 검색어, 재생 직후 종료, 다른 탭 보호, 적용 후 `launchctl print`·`pmset -g sched`, 22:00→00:00 실제 동작
