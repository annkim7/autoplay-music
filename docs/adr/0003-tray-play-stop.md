# ADR-0003: 메뉴 막대 Tray — 재생 / 정지 / 다음 알람

- **상태:** 제안됨
- **날짜:** 2026-12-07
- **줄 번호 기준:** `main` @ `d48489a` (v4.0)
- **관련:** [#27](https://github.com/annkim7/autoplay-music/issues/27), [ADR-0001](0001-electron-python-communication.md), [ADR-0002](0002-data-dir-and-safety-rules.md)

## 배경

데스크톱 앱의 메뉴 막대 Tray는 세 가지만 합니다: **지금 재생**, **정지**, **다음 알람 표시**. 알람을 실제로 울리는 쪽은 지금처럼 launchd → `jazz.sh`이고, Tray는 그 위의 편의 기능입니다.

기존 서버 API로 할 수 있는 것과 없는 것은 다음과 같습니다 **[확인]**.

| API | 하는 일 | 근거 |
|---|---|---|
| `POST /api/test {alarm}` | 받은 알람 값으로 `alarms/test.conf`를 만들고 `jazz.sh start test --force` 실행. `--force`라 요일·늦은 실행 검사를 건너뜀 | `jazz_settings.py:485-492`, `jazz.sh:168-190` |
| `POST /api/stop` | `jazz.sh stop test`만 실행 → 재생 테스트로 연 탭만 닫음. launchd가 연 `morning` 같은 탭은 못 닫음 | `:493-495` |
| `GET /api/config` | 초안 + `dirty`·`pmset_pending`·`launchd_broken`·`location` | `:415-419` |

"다음 알람"을 알려 주는 API는 없습니다. 그리고 기존 Python 파일은 바꾸지 않습니다([ADR-0001](0001-electron-python-communication.md)).

## 결정

### 1. 메뉴와 구현

| 메뉴 | 구현 | Python 변경 |
|---|---|---|
| ▶ 지금 재생 › (알람 목록) | `POST /api/test {alarm}` — 기존 기능 그대로. `test.conf` 생성 후 `jazz.sh start test --force` | 없음 |
| ■ 정지 | ① `POST /api/stop`으로 테스트 탭을 닫음. ② 이어서 `state/<id>.tab`(3번째 줄이 시작 epoch, `jazz.sh:46`)이 24시간 안의 기록인 알람마다 `spawnChild(mode, '/bin/bash', [<대상>/jazz.sh, 'stop', id])`를 실행 | 없음 (공개 CLI만 호출) |
| 다음 알람: 화 08:00 아침 재즈 | TS 순수 함수 `nextAlarm(applied, now)` | 없음 |
| (경고) ⚠ 미적용 변경 있음 / ⚠ 예약 누락: <id> | `/api/config`의 `dirty`·`launchd_broken`(`:418-419`)을 표시 | 없음 |
| 설정 열기 / 종료 | 창을 보여 주거나 `app.quit()` | — |

- **정지의 ②는 반드시 `spawnChild()`로** 실행합니다. main이 `jazz.sh`를 직접 띄우는 유일한 경로라, sandbox env(가짜 `osascript`, 가짜 HOME, `LOGNAME=jazzdev`)를 빠뜨리면 개발 중에 실제 Brave 탭을 닫게 됩니다(#27 리뷰 🔴1, [ADR-0002](0002-data-dir-and-safety-rules.md) 3절).
- 정지에 넘기는 id는 main에서 `^[a-z0-9_-]{1,32}$`로 검증합니다. 이 길이 제한의 근거는 서버의 `ID_RE`(`jazz_settings.py:37`)입니다. `jazz.sh:21`은 문자 종류와 빈 값만 검사하고 길이 제한은 없으므로, Electron 쪽이 더 좁게 막습니다.
- ②의 대상은 `state/*.tab` 중 24시간 안의 기록입니다. `test`는 ①에서 처리하므로 ②에서 뺍니다. 그 밖의 세부 규칙(예: 설정에서 삭제된 알람의 탭 처리)은 M5에서 정합니다.
- **`live-readonly` 모드에서는 재생·정지 메뉴를 비활성화합니다.** 이 모드는 실제 HOME·PATH를 쓰므로 정지 ②만으로도 실제 `state/`·`jazz.log`·Brave 탭이 바뀝니다. main 프록시 거부와 별도로 `spawnChild`도 이 모드에서 `jazz.sh` 실행을 거부합니다([ADR-0002](0002-data-dir-and-safety-rules.md) 3절).

### 2. "다음 알람"의 기준은 `state/applied.json`

- `applied.json`은 **마지막으로 적용에 성공한 값**입니다. launchd 등록이 성공한 뒤에만 기록됩니다(`:389`). plist보다 읽기 쉽고 알람 이름과 검색어가 들어 있어 기준으로 삼습니다.
- 계산: `enabled`인 알람의 `days`(`MTWRFSU`)와 `start`로 `now` 이후 가장 가까운 시각. 자정 넘김·요일 순환을 처리합니다.
- 반영하지 못하는 것 (화면에 "예정"으로만 표시)
  - 터미널에서 plist를 직접 바꾼 경우
  - Mac 잠자기로 늦게 실행되거나 건너뛰는 경우(`jazz.sh:168-190`)
- `applied.json`이 없으면 "적용된 알람 없음"을 표시합니다.

### 3. dirty / broken UX (#27 반론 2-G)

- **dirty**(저장했지만 아직 적용 안 함): Tray는 "다음 알람: 08:00 (적용된 값)" 아래에 "⚠ 미적용 변경 있음"을 보여 줍니다.
- **broken**(`launchd_broken`이 비어 있지 않음): "⚠ 예약 누락: sleep"을 보여 주고, 누르면 설정 창을 엽니다.
- 폼과 Tray의 기준을 화면 문구로 구분합니다. 폼은 "초안", Tray는 "적용됨"으로 표시하고 메뉴 템플릿 스냅샷 테스트로 확인합니다.

### 4. 메뉴 갱신 시점

- 매 정각 분마다(`setTimeout`으로 다음 분 경계에 맞춤)
- `powerMonitor`의 `resume`·`unlock-screen` 이벤트
- 적용이나 저장이 성공한 직후
- `fs.watch(<대상>/state)` 변경 (300ms 디바운스)
- Tray 제목에 `08:00`을 표시할지는 설정으로 둡니다.

### 5. 상주 방식

- 창을 닫아도 앱은 꺼지지 않습니다(`window-all-closed`에서 quit하지 않음).
- 창이 하나도 없으면 `app.dock.hide()`, 창을 열면 `app.dock.show()`.
- 로그인 항목(`app.setLoginItemSettings`)과 Tray 전용 시작은 설정으로 제공하고 **기본 꺼짐**입니다(Q4, 기본안).

## 기각한 대안

| 대안 | 기각 이유 |
|---|---|
| 알람 id를 받는 `/api/stop`을 Python에 추가 | 기존 파일 불변 원칙에 어긋납니다([ADR-0001](0001-electron-python-communication.md)). `jazz.sh stop <id>`가 이미 공개 CLI라 그것을 부르면 됩니다. |
| 정지를 `execFile('/bin/bash', …, {detached:true})`로 직접 실행 (초안) | sandbox env가 빠집니다(리뷰 🔴1). `spawnChild()`로 바꿨습니다. |
| 재생을 `jazz.sh start <id>`로 직접 실행 | `--force` 없이 실행하면 요일·늦은 실행 검사(`jazz.sh:168-190`)에 걸려 "지금 재생"이 조용히 건너뛰어집니다. `/api/test`는 `test` id와 `--force`로 이 의미에 맞고, conf 생성·검증도 서버가 합니다. |
| "다음 알람"을 plist나 `launchctl print`로 계산 | 이름·검색어가 없고, `launchctl` 호출은 sandbox에서 의미가 없으며 live에서는 불필요한 외부 명령입니다. |
| "다음 알람"을 `alarms.json`(초안) 기준으로 계산 | 저장만 하고 적용하지 않은 값이 Tray에 보여 실제로 울리지 않는 시각을 안내하게 됩니다(v3 #10의 "설정만 저장" 문제와 같은 종류). |

## 결과

**좋은 점**
- Python·bash 변경 없이 Tray 세 기능을 만듭니다.
- `nextAlarm`이 순수 함수라 표 기반 테스트(20개 이상: 자정 넘김, 요일, 꺼진 알람, 알람 없음)로 고정할 수 있습니다(M5).
- 정지가 `spawnChild()`를 거치므로 sandbox E2E에서 "fakebin 밖 `osascript` 0회"를 증명할 수 있습니다.

**감수할 점**
- `/api/test`·`/api/stop`도 POST라 `LOCK`(`:453`) 안에서 처리됩니다. 적용 중에 관리자 암호 창이 시간제한 없이 떠 있으면(`:330-331`) Tray 재생과 정지 ①이 그동안 기다립니다. 정지 ②(직접 실행하는 `jazz.sh stop <id>`)는 기다리지 않습니다. 이때 보여 줄 문구("적용이 끝나면 실행됩니다" 등)는 M5에서 정합니다.
- "지금 재생"은 `test` id로 실행되므로, 같은 알람이 launchd로 이미 울리고 있으면 탭이 하나 더 열릴 수 있습니다(잠금은 id별, `jazz.sh:47`).
- "다음 알람"은 터미널에서 바꾼 plist와 잠자기로 인한 지연을 반영하지 못합니다.
- 앱이 실행한 재생·정지는 앱 번들이 책임 프로세스가 되어 자동화 권한(TCC)을 새로 물을 수 있고, ad-hoc 빌드는 빌드마다 다시 물을 수 있습니다 **[가정, M6 확인]**. launchd 알람에는 영향이 없을 것으로 봅니다 **[가정, M6 확인]**.

## 관련 이슈

- [#27](https://github.com/annkim7/autoplay-music/issues/27) — 리뷰 🔴1(정지 env), 🟡5(dirty UX), 정정 10(id 검증 인용), 반론 2-A·2-G·2-H
- [#10](https://github.com/annkim7/autoplay-music/issues/10) — 저장(초안)과 적용 분리
