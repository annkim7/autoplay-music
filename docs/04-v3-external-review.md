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

---

## v3.1 — 2차 검수

v3 머지 후, 검수 쪽이 main(`1022119`)을 다시 읽고 이슈 1개와 댓글 1개를 남겼습니다.

| 출처 | 지적 | 코드 확인 | 해결 |
|---|---|---|---|
| [#17](https://github.com/annkim7/autoplay-music/issues/17) | `/api/apply`가 conf → launchd → pmset 순서로 실행되는데 중간에 실패하면 앞 단계를 되돌리지 않음. launchd 등록이 실패하면 새 conf + 기존 08:00 예약 → `1380분 늦어 건너뜀`(#10 재발). pmset 암호를 취소하면 예약은 새 값, 깨우기는 이전 값 | ✅ 맞음 | conf 스냅샷 + launchd 예약별 롤백(이번에 바꾼 것만 이전 plist로 복원·재등록). pmset은 분리해서 "예약 적용됨 / 깨우기만 미적용"(`pmset_pending`) 배너로 표시 |
| [#12 댓글](https://github.com/annkim7/autoplay-music/issues/12#issuecomment-7129094389) ① | v3에서 "pmset 실제 값 비교 ✅"로 표시했지만 실제로는 반복 깨우기가 **있는지만** 봄. 사용자가 시각을 바꾸면 되돌아오지 않음 | ✅ 맞음 | `parse_repeat_wake()`: 시각, `every day`/`weekdays only`/`weekends only`/요일 이름을 해석해 비교. 해석할 수 없으면 재적용. 이미 같으면 암호 창 없음 |
| #12 댓글 ② | start가 잠금 **전에** `.cancel`을 지워서, 두 번째 start가 stop의 중단 요청을 없앨 수 있음 | ✅ 맞음 | `.cancel` 삭제를 잠금 획득 뒤로 이동 |
| [#19](https://github.com/annkim7/autoplay-music/issues/19) (PR #18 검토 중) | #17을 고친 **롤백 경로 자체**가 재등록 결과를 확인하지 않아, 재등록까지 실패하면 예약이 빠진 상태인데도 "되돌렸습니다"로 표시 | ✅ 맞음 | 롤백도 `bootstrap()` 재시도 + 결과 확인. 실패하면 "예약 복구 실패: <id>" + `launchd_broken` 배너, 다음 적용이 성공하면 해제 |

### 진행 방식
1. **재현 테스트를 먼저 커밋했습니다** — 수정 전 코드에서 시나리오 2개 실패, 단위 테스트 4개 실패·오류.
2. 수정 커밋으로 모두 통과시켰습니다 (시나리오 24, 단위·통합 31 — #19 포함).
3. 기대값 하나를 바꿨습니다: "실제 값이 이미 같으면 암호 창 없음". 이전 테스트는 처음 적용할 때 암호 창이 한 번 뜨는 것을 기대했는데, 실제 값과 비교하는 지금은 기존 07:55를 그대로 인정합니다.

### 실기기에서 바로잡힌 가정 (2026-11-25)
`pmset -g sched`의 요일 지정 형식은 기억에 의존해 `Monday Wednesday Friday`처럼 요일 이름이 나온다고 가정했습니다. 실제 Mac에서 `MWF`로 걸어 보니 출력은 다음과 같았습니다.
```
wakepoweron at 7:55AM Some days
```
요일 정보가 없어서, 그대로 두면 요일 지정 알람은 적용할 때마다 암호 창이 떴을 것입니다. 지금은 "Some days"이면 시각을 비교하고, 요일은 앱이 마지막으로 적용한 값으로 판단합니다. 단, 터미널에서 요일만 바꾼 경우는 알아챌 수 없습니다(문서화된 한계). 매일 형식(`every day`)은 실제 출력으로 확인했습니다.

---

## v3.2 — 실기기 검증에서 나온 수정 (2026-11-25)

[#15](https://github.com/annkim7/autoplay-music/issues/15) 체크리스트를 실제 Mac에서 하나씩 확인하다가 두 가지가 나왔습니다. 둘 다 재현 테스트를 먼저 커밋해 실패를 확인한 뒤 고쳤습니다.

| PR | 발견 | 해결 |
|---|---|---|
| [#20](https://github.com/annkim7/autoplay-music/pull/20) | 요일 지정 반복 깨우기의 실제 출력이 `wakepoweron at 7:55AM Some days` (요일 이름 없음). 파서는 요일 이름을 가정 → 매번 암호 창 | `Some days`면 시각을 비교하고, 요일은 마지막으로 적용한 값으로 판단 |
| [#22](https://github.com/annkim7/autoplay-music/pull/22) ← [#21](https://github.com/annkim7/autoplay-music/issues/21) | 16:11:05 실행 `재생 시도: no video / 상태: paused=false` — `<video>`가 늦게 생겨 음소거 시작을 건너뜀 | 2초 간격 최대 10번 기다림(대기 중에도 중단 요청 확인), 끝까지 없으면 "대기 시간 초과"로 기록 |

### 실기기에서 확인된 것 (#15)
- 22:00 launchd 실행 → 00:00 종료(id 일치), 08:00 정시 재생, 08:30 아침 종료
- `pmset -g log`: 잠든 상태에서 07:55:01 예약 깨우기 → 08:00:03 정시 실행 (11/22)
- AppleScript `make new tab`이 숫자 탭 id를 반환
- 재생 직후 종료: 시작 6초 만의 stop → start 중단 → 탭 닫음
- 재생 도중 탭이 닫히면 다른 탭을 건드리지 않고 중단
- 한글 검색어(`크리스마스 재즈`)가 검색창에 그대로 표시 (bash 3.2)
- pmset 암호 창 취소 → "깨우기만 미적용" 배너, 되돌려 적용하면 암호 창 없이 해제
- `pmset -g sched` 매일 형식(`every day`)

남은 확인: 요일 지정 알람을 두 번 적용했을 때 두 번째에 암호 창이 없는지 (#20), 실제 실행에서 "영상 대기" 기록 (#22)
