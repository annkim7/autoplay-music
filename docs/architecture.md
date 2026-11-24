# 아키텍처

## 구성 요소
| 구성 | 역할 |
|---|---|
| `jazz_settings.html` | 알람 편집 화면 (Vanilla JS). 서버 API만 호출 |
| `jazz_settings.py` | `127.0.0.1:8765` 로컬 서버. 검증 → 저장/적용 → launchd·pmset |
| `alarms.json` | 설정 초안 (화면이 읽고 씀) |
| `state/applied.json` | 마지막으로 적용한 설정. 초안과 다르면 "미적용" |
| `alarms/<id>.conf` | 적용된 알람 설정. `jazz.sh`가 `KEY=VALUE`로 파싱 |
| LaunchAgent | `com.<user>.jazz.<id>.start` / `.stop` — `StartCalendarInterval` |
| pmset | `repeat wakeorpoweron` — "Mac 깨우기" 알람 1개 |
| `jazz.sh` | 실제 재생·종료. Brave를 AppleScript로 제어 |
| `state/<id>.lock/`, `.cancel`, `.tab` | 실행 잠금 / 중단 요청 / 연 탭 기록(탭 id, 영상 id, 시작 epoch) |

## start / stop 순서
```mermaid
sequenceDiagram
  participant L as launchd
  participant S as jazz.sh start
  participant T as jazz.sh stop
  participant B as Brave
  L->>S: 22:00
  S->>S: 잠금 획득, 켜짐·늦은 실행·요일 검사
  S->>B: make new tab (검색 URL)
  B-->>S: 탭 id
  S->>S: state/sleep.tab 기록
  loop 단계마다
    S->>S: .cancel 있으면 중단
    S->>B: 탭 id 대상 JS (클릭 → 주소 확인 → 음소거 재생 → 소리 켜기)
  end
  S->>S: 잠금 해제
  L->>T: 00:00 (다음 날)
  T->>T: .cancel 생성, 잠금 대기(≤60초)
  T->>B: 탭 id로 close (없으면 list=RD<vid> / v=<vid>)
  T->>T: 성공 시 기록 삭제
```

## 저장 vs 적용
```mermaid
flowchart LR
  A[화면 편집] -->|설정만 저장| D[(alarms.json)]
  A -->|저장하고 적용| D
  D --> C[(alarms/*.conf)]
  D --> L[LaunchAgents<br/>새 예약 먼저 등록]
  L --> O[옛 예약 백업·삭제]
  D --> P[pmset<br/>실제 값과 다를 때만]
  P --> AP[(state/applied.json)]
```
"적용" 단계 중 하나라도 실패하면 `applied.json`을 갱신하지 않습니다. 그래서 화면에 미적용 상태가 그대로 남습니다.

## 보안 경계
| 위협 | 대응 |
|---|---|
| 다른 웹사이트의 localhost 요청 (CSRF) | POST에 실행마다 바뀌는 `X-Token` 필수. 사용자 정의 헤더라 사전 요청이 필요한데 서버가 OPTIONS를 지원하지 않음 |
| DNS 리바인딩 | `Host`가 `127.0.0.1:8765`/`localhost:8765`일 때만 응답 |
| 설정 파일을 통한 코드 실행 | conf `source` 금지, 허용된 키만 `printf -v`로 대입 |
| AppleScript/JS 주입 | 모든 값을 `on run argv`로 전달 |
| 관리자 권한 남용 | `pmset repeat (cancel|wakeorpoweron <요일> HH:MM:00)` 정규식만 허용 |
| 경로 조작 | 알람 id `[a-z0-9_-]{1,32}` (서버·스크립트 양쪽) |
