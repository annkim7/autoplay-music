# ADR-0003: 메뉴 막대 Tray — 재생 / 정지 / 다음 알람

- **상태:** 제안됨
- **날짜:** 2026-12-07 (M5 구현에 맞춰 정정: 2026-12-10, [#48](https://github.com/annkim7/autoplay-music/issues/48))
- **줄 번호 기준:** `jazz.sh`·`jazz_settings.py`는 `main` @ `d48489a` (v4.0. `jazz.sh`는 #47에서 볼트 노트 기록을 빼 줄 번호가 밀렸으므로, 이 문서의 `jazz.sh` 줄 번호는 d48489a 기준으로 읽음). `desktop/` 코드는 `main` @ `151f801` (#46 머지 직후)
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
| ■ 정지 | ① `POST /api/stop`으로 테스트 탭을 닫음. ② 이어서 정지 대상 id(아래)마다 `spawnChild(mode, '/bin/bash', [<대상>/jazz.sh, 'stop', id])`를 실행 | 없음 (공개 CLI만 호출) |
| 다음 알람: 화 08:00 아침 재즈 (적용됨) | 등록된 예약(2절)으로 만든 입력을 TS 순수 함수 `nextAlarm(alarms, now)`에 넘김 | 없음 |
| (경고) ⚠ 미적용 변경 있음 / ⚠ 예약 누락: <id> | `/api/config`의 `dirty`·`launchd_broken`(`:418-419`)을 표시 | 없음 |
| 설정 열기 / 종료 | 창을 보여 주거나 `app.quit()` | — |

- **정지의 ②는 반드시 `spawnChild()`로** 실행합니다. main이 `jazz.sh`를 직접 띄우는 유일한 경로라, sandbox env(가짜 `osascript`, 가짜 HOME, `LOGNAME=jazzdev`)를 빠뜨리면 개발 중에 실제 Brave 탭을 닫게 됩니다(#27 리뷰 🔴1, [ADR-0002](0002-data-dir-and-safety-rules.md) 3절).
- 정지에 넘기는 id는 main에서 `^[a-z0-9_-]{1,32}$`로 검증합니다. 이 길이 제한의 근거는 서버의 `ID_RE`(`jazz_settings.py:37`)입니다. `jazz.sh:21`은 문자 종류와 빈 값만 검사하고 길이 제한은 없으므로, Electron 쪽이 더 좁게 막습니다.
- ②의 대상은 **`/api/status`에 등록된 예약 라벨 `<PREFIX><id>.start|stop`의 id ∪ `/api/config` 알람 id**입니다(중복 제거, 형식에 맞는 id만). `test`는 ①에서 처리하므로 ②에서 뺍니다. 설치 폴더의 `state/*.tab`은 main이 읽지 않으며(2026-12-09 결정 Q-M5-1 B, 2절), 24시간 안의 기록인지는 `jazz.sh`가 판단합니다(`jazz.sh:119-121`). 근거: `desktop/src/main/agentSchedule.ts:202-213`(`stopTargetIds`), `trayController.ts:324-335`.
  - 대상은 정지를 누른 시점에 `/api/config`·`/api/status`를 다시 받아 정하고, 받지 못하면 마지막 갱신 때 목록으로 정지한 뒤 메뉴에 알립니다(`trayController.ts:325-327`).
  - `<PREFIX>`가 아닌 예전 이름의 예약(`com.user.jazz` 등)은 대상에서 뺍니다. `/api/status`의 `agent` 텍스트에는 라벨과 시각만 있어(`jazz_settings.py:406`) 어느 id인지 알 수 없기 때문입니다. 이런 예약은 첫 적용 때 사라지는 예약(S17)으로 경고한 뒤 백업 후 지워지는 대상입니다(`vanishing.ts`).
  - 설정에서 **삭제하고 적용까지 끝낸 알람의 탭은 정지 ②로 닫히지 않습니다.** 적용하면 그 알람의 예약과 `alarms/<id>.conf`가 지워지고(`jazz_settings.py:120-124`), `jazz.sh`는 conf가 없으면 `morning` 외 id를 `stop` 전에 끝냅니다(`jazz.sh:35-36`). 또 config에도 등록된 예약에도 없으니 대상에 들지 않습니다. 삭제를 저장만 하고 적용하지 않았다면 예약과 conf가 남아 있어 정지됩니다.
- 정지 ②의 부작용: `jazz.sh stop <id>`는 `.cancel`·잠금을 만들고 지우며(`jazz.sh:111-113`), `jazz.log`에 한 줄씩 씁니다. 대상 id마다 실행하므로 **탭 기록이 없는 id도** "종료: 이 알람이 연 탭 기록이 없음"을 한 줄씩 남깁니다(`jazz.sh:116-117`). d48489a에서는 같은 줄을 **Obsidian 볼트 로그**(`$HOME/Documents/Obsidian/rules/로그/재즈 자동재생 로그.md`, `jazz.sh:23-24,39-42`)에도 썼지만 #47에서 뺐습니다. sandbox에서는 HOME이 dev-home이라 이 기록이 dev-home의 `scripts/jazz.log`에 쌓입니다([ADR-0002](0002-data-dir-and-safety-rules.md) 1절).
- **`live-readonly` 모드에서는 재생·정지 메뉴를 비활성화합니다.** 이 모드는 실제 HOME·PATH를 쓰므로 정지 ②만으로도 실제 `state/`·`jazz.log`·Brave 탭이 바뀝니다. main 프록시 거부와 별도로 `spawnChild`도 이 모드에서 `jazz.sh` 실행을 거부합니다([ADR-0002](0002-data-dir-and-safety-rules.md) 3절). Tray 대기열도 이 모드에서는 동작을 받지 않습니다(`trayActions.ts:80`).

### 2. "다음 알람"의 기준은 `/api/status`의 등록된 예약

> 처음 제안은 `state/applied.json`이었으나, M5에서 **API만 쓰기**로 정했습니다(2026-12-09 결정 Q-M5-1 B, #45). main은 설치 폴더의 `state/applied.json`·`state/*.tab`을 읽지 않고 파일 감시도 하지 않습니다.

- 기준: `/api/status`의 `agent`(서버가 LaunchAgents의 plist **파일**을 읽어 `"<Label>\n   <StartCalendarInterval>"`로 돌려줌, `jazz_settings.py:171-177, 405-407`)에서 **`<PREFIX><id>.start` 라벨**만 씁니다. `.stop`은 종료 시간이 시작보다 이르면 요일을 하루 민 값이라(`:143-145`) 쓰지 않습니다. 꺼진 알람은 등록되지 않으므로(`:141`) 자연히 빠집니다. 근거: `desktop/src/main/agentSchedule.ts:172-187`(`appliedAlarmsFromAgent`).
- 시각 해석: `StartCalendarInterval`의 Python repr(dict 또는 dict 목록)을 엄격하게 읽습니다(`agentSchedule.ts:80`). `Weekday`는 `LAUNCHD_WEEKDAY`(`jazz_settings.py:35`)의 역방향(0·7=일), `Weekday`가 없으면 매일(`:135`). 모르는 모양이면 그 예약은 건너뜁니다.
- 이름: `/api/config`의 같은 id에서 빌리고, 없거나 비면 id를 씁니다(config는 초안이라 시각·요일은 쓰지 않음).
- 계산: `now` 이후 가장 가까운 "요일 + HH:MM". 자정 넘김·요일 순환을 처리하고, 같은 분은 이미 울린 것으로 보며, 로컬 벽시계 분으로 비교합니다(`nextAlarm.ts`).
- 표시 문구(`trayMenu.ts:74-76, 101-107`)
  - 등록된 예약을 아직 한 번도 받지 못함: "다음 알람: 불러오는 중"
  - 받았는데 다음 알람이 없음: "적용된 알람 없음". **켜진 알람이 0개**이면 적용해도 `.start` 예약이 등록되지 않으므로 같은 문구입니다.
  - 받기에 실패하면 마지막으로 받은 값을 유지합니다.
- 반영하지 못하는 것
  - Mac 잠자기로 늦게 실행되거나 건너뛰는 경우(`jazz.sh:168-190`)
  - plist 파일과 launchd에 실제로 올라간 상태가 다른 경우(서버는 파일을 읽음)
  - `<PREFIX>`가 아닌 예전 이름의 예약(1절과 같은 이유)

### 3. dirty / broken UX (#27 반론 2-G)

- **dirty**(저장했지만 아직 적용 안 함): Tray는 "다음 알람: 화 08:00 아침 재즈 (적용됨)" 아래에 "⚠ 미적용 변경 있음"을 보여 줍니다. 값은 `/api/config`의 `dirty` 그대로입니다.
  - 단, **등록된 시작 예약(`<PREFIX><id>.start`)이 하나도 없어** 첫 줄이 "적용된 알람 없음"이면 Tray에서는 이 경고를 따로 보이지 않습니다(첫 줄이 같은 뜻). 등록된 예약을 아직 받지 못했으면("불러오는 중") 경고를 그대로 보입니다. 설정 창 배너와 renderer로 보내는 `dirty` 값은 바뀌지 않습니다(`trayMenu.ts:111-112`, `trayController.ts:172`, 2026-12-09 화면 확인 후속).
- **broken**(`launchd_broken`이 비어 있지 않음): "⚠ 예약 누락: sleep"을 보여 주고, 누르면 설정 창을 엽니다.
- 폼과 Tray의 기준을 화면 문구로 구분합니다. 폼은 "초안", Tray는 문구 끝에 "**(적용됨)**"을 붙이고(`trayMenu.ts:74`), 설정 창도 같은 기준을 "적용됨: 화 08:00 아침 재즈"로 보여 줍니다(IPC `onTrayState`, `renderer/src/draft.ts:98-101`). 메뉴 템플릿 스냅샷 테스트로 확인합니다(`desktop/test/trayMenu.test.ts`).

### 4. 메뉴 갱신 시점

갱신은 `/api/config`·`/api/status` GET(기존 프록시)으로만 합니다. 겹친 갱신은 세대 번호로 마지막 것만 반영합니다.

- 매 정각 분마다(`setTimeout`으로 다음 분 0초 직후에 맞춤, `trayController.ts:275-284`)
- `powerMonitor`의 `resume`·`unlock-screen` 이벤트(`index.ts:322-323`)
- 적용이나 저장이 성공한 직후(`index.ts:328-332`)
- 사이드카 상태가 바뀔 때(`index.ts:382`)
- **`fs.watch`는 쓰지 않습니다.** main이 설치 폴더 `state/`를 읽지 않기 때문입니다(2절, Q-M5-1 B).
- 설정 창의 "최근 로그"(`/api/status`의 `log`)는 Tray 동작이 끝날 때마다 늘어나는 `actionSeq`(IPC `onTrayState`)를 신호로 다시 받습니다. 설정 창의 저장·적용이 취소·실패로 끝나거나 재생 테스트·재생 정지 뒤에도 상태만 다시 받습니다. 새 타이머·폴링은 없습니다(`renderer/src/App.tsx:126-130, 167-174`).
- Tray 제목에 다음 알람 시각(`08:00`)을 표시할지는 앱 설정 "메뉴 막대에 다음 알람 시각 표시"로 둡니다(기본 꺼짐, 5절).

### 5. 상주 방식

- 창을 닫아도 앱은 꺼지지 않습니다(macOS에서 `window-all-closed`에 quit하지 않음, `index.ts:440-442`).
- 창이 하나도 없으면 `app.dock.hide()`, 창을 열면 `app.dock.show()`. 단 **Tray가 실제로 만들어졌을 때만** 숨깁니다. Tray 없이 Dock까지 숨기면 앱에 다시 들어갈 길이 없기 때문입니다. 판단은 창이 실제로 닫힌 뒤(`closed`)에 합니다(`dock.ts:38`, `index.ts:84-89`).
- "설정 열기"·두 번째 실행은 창이 있으면 앞으로 가져오고, 없으면 새로 만듭니다(`index.ts:103-119`).
- 앱 설정 3개를 제공하고 **모두 기본 꺼짐**입니다(2026-12-09 결정 Q-M5-2, `shared/tray.ts:66`): 로그인 시 자동 실행, **창 없이 시작**(시작할 때 창을 만들지 않음. Tray를 만들지 못했으면 창을 만듦, `index.ts:363, 430-432`), 메뉴 막대에 다음 알람 시각 표시.
- 로그인 항목은 `app.isPackaged && mode === 'live'`일 때만 실제 시스템 API를 부르고, 그 밖(개발·sandbox·live-readonly·테스트)은 메모리에만 기록합니다(`loginItem.ts:46-47`). 설정이 꺼져 있으면 시작할 때 아무것도 부르지 않습니다.

### 6. 쓰기 작업 중 재생·정지 대기와 결과 표시 (M5)

쓰기 세션(설정 창의 저장·적용·재생 테스트·재생 정지. 적용은 S17 확인·백업·409 확인·POST 전체) 중에도 Tray 재생·정지는 누를 수 있고, 메뉴에 대기 이유 한 줄과 대기 동작을 보인 뒤 세션이 끝나면 실행합니다(2026-12-09 결정 Q-M5-4 → 나). 정지 ①·② 모두 대기 뒤 실행합니다.

대기 문구는 `WAIT_PHRASE`(`desktop/src/shared/tray.ts:21-27`) 하나를 메뉴와 설정 창이 함께 씁니다. `WAIT_PHRASE` 값에는 `⏳`가 없고, 메뉴는 앞에 `⏳ `(`pendingPrefix`)를 붙여 "`⏳ ` + `WAIT_PHRASE`"로 보이며(`trayMenu.ts:83, 141`), 설정 창은 "메뉴 막대 동작 대기 중(`WAIT_PHRASE`): …"로 보입니다(`renderer/src/draft.ts:104`). 아래 표는 메뉴에 보이는 모양입니다.

| 지금 앞을 막고 있는 것 | 문구 |
|---|---|
| 적용 세션 | ⏳ 적용이 끝나면 실행됩니다 |
| 저장 세션 | ⏳ 저장이 끝나면 실행됩니다 |
| 재생 테스트 세션 (설정 창, 또는 Tray "지금 재생"이 시작한 것) | ⏳ 재생 테스트가 끝나면 실행됩니다 |
| 앞선 Tray 동작 (Tray 정지 ① 세션, 세션 밖 구간, 대기열이 다음 동작으로 넘어가는 순간) | ⏳ 앞선 메뉴 막대 동작이 끝나면 실행됩니다 |
| 무엇인지 모름 (설정 창의 "재생 정지" 세션 등) | ⏳ 진행 중인 작업이 끝나면 실행됩니다 |

- 판단 순서(`trayController.ts:242-247`): 쓰기 세션이 없으면 "앞선 메뉴 막대 동작". 있으면 Tray 자신이 시작한 재생 테스트 → "재생 테스트", Tray 자신이 시작한 정지 ① → "앞선 메뉴 막대 동작", 설정 창이 시작한 세션 → 그 종류(재생 정지·모르는 종류는 "진행 중인 작업"). 세션 종류는 `WriteFlow.kind`로 main이 추적합니다. 대기 동작이 여러 개여도 차례로 실행되므로 이유 줄은 하나입니다.
- 대기열 규칙(`trayActions.ts`): 같은 동작은 한 번만. 재생 대기 중 정지를 누르면 아직 시작하지 않은 재생은 버림(`:84`). 적용이 실패·취소로 끝나도 대기 동작은 실행. 앱 종료가 결정되면(미저장 확인 통과 직후) 대기 동작을 버림(`quitGuard.ts:140`). live-readonly는 대기 없이 거부.
- **결과 표시:** 동작이 끝나면 메뉴와 설정 창에 `✓ HH:MM 정지 실행됨` / `✓ HH:MM 재생 실행됨: <이름>`(로컬 시각)을 보입니다(`trayController.ts:298, 337`). "실행됨"은 서버·`jazz.sh`가 실행을 끝냈다는 뜻까지입니다(탭 기록이 없어도 `jazz.sh stop`은 exit 0). 정지에서 한 부분이라도 실패하면 ✓ 없이 ⚠ 한 줄에 모아 보입니다.
- **✓를 지우는 때:** 설정 창을 **새로 열 때**만 지웁니다. 새 창을 만들 때(`index.ts:95`), 창이 이미 있어도 Tray "설정 열기"·두 번째 실행(`index.ts:110`). 창의 포커스(다른 앱에 갔다 돌아옴)로는 지우지 않고, 최소화한 창을 Dock에서 복원하는 것도 새로 여는 것이 아니라 ✓가 남습니다(남경 님 결정 2026-12-10 10:14·11:01. 2026-12-09 22:24의 "포커스하면 지움" 결정을 대체). ⚠는 다음 Tray 동작 때 지웁니다.

## 기각한 대안

| 대안 | 기각 이유 |
|---|---|
| 알람 id를 받는 `/api/stop`을 Python에 추가 | 기존 파일 불변 원칙에 어긋납니다([ADR-0001](0001-electron-python-communication.md)). `jazz.sh stop <id>`가 이미 공개 CLI라 그것을 부르면 됩니다. |
| 정지를 `execFile('/bin/bash', …, {detached:true})`로 직접 실행 (초안) | sandbox env가 빠집니다(리뷰 🔴1). `spawnChild()`로 바꿨습니다. |
| 재생을 `jazz.sh start <id>`로 직접 실행 | `--force` 없이 실행하면 요일·늦은 실행 검사(`jazz.sh:168-190`)에 걸려 "지금 재생"이 조용히 건너뛰어집니다. `/api/test`는 `test` id와 `--force`로 이 의미에 맞고, conf 생성·검증도 서버가 합니다. |
| "다음 알람"을 main이 plist를 직접 읽거나 `launchctl print`로 계산 | 이름·검색어가 없고, `launchctl` 호출은 sandbox에서 의미가 없으며 live에서는 불필요한 외부 명령입니다. M5는 서버가 이미 돌려주는 `/api/status`의 등록된 예약을 쓰고 이름은 `/api/config`에서 빌립니다(2절). |
| "다음 알람"을 `state/applied.json` 기준으로 계산 (처음 제안) | main이 설치 폴더 파일을 직접 읽어야 합니다. API만 쓰기로 정했습니다(2026-12-09 결정 Q-M5-1 B). |
| "다음 알람"을 `alarms.json`(초안) 기준으로 계산 | 저장만 하고 적용하지 않은 값이 Tray에 보여 실제로 울리지 않는 시각을 안내하게 됩니다(v3 #10의 "설정만 저장" 문제와 같은 종류). |

## 결과

**좋은 점**
- Python·bash 변경 없이 Tray 세 기능을 만듭니다.
- `nextAlarm`이 순수 함수라 표 기반 테스트(20개 이상: 자정 넘김, 요일, 꺼진 알람, 알람 없음)로 고정할 수 있습니다(M5).
- 정지가 `spawnChild()`를 거치므로 sandbox E2E에서 "fakebin 밖 `osascript` 0회"를 증명할 수 있습니다.

**감수할 점**
- `/api/test`·`/api/stop`도 POST라 `LOCK`(`:453`) 안에서 처리됩니다. 적용 중에 관리자 암호 창이 시간제한 없이 떠 있으면(`:330-331`) 그동안 재생·정지를 실행할 수 없습니다. M5에서는 앱 안의 쓰기 세션이 끝날 때까지 Tray 동작 **전체(재생, 정지 ①·②)를 main에서 기다렸다가** 실행하고, 기다리는 동안 메뉴에 이유를 보입니다(6절). 그래서 사람이 누른 정지가 세션 끝까지 미뤄집니다.
- "지금 재생"은 `test` id로 실행되므로, 같은 알람이 launchd로 이미 울리고 있으면 탭이 하나 더 열릴 수 있습니다(잠금은 id별, `jazz.sh:47`).
- "다음 알람"은 잠자기로 인한 지연, plist 파일과 launchd에 실제로 올라간 상태의 차이, `<PREFIX>`가 아닌 예약을 반영하지 못합니다(2절).
- 앱이 실행한 재생·정지는 앱 번들이 책임 프로세스가 되어 자동화 권한(TCC)을 새로 물을 수 있고, ad-hoc 빌드는 빌드마다 다시 물을 수 있습니다 **[가정, M6 확인]**. launchd 알람에는 영향이 없을 것으로 봅니다 **[가정, M6 확인]**.

## 관련 이슈

- [#27](https://github.com/annkim7/autoplay-music/issues/27) — 리뷰 🔴1(정지 env), 🟡5(dirty UX), 정정 10(id 검증 인용), 반론 2-A·2-G·2-H
- [#10](https://github.com/annkim7/autoplay-music/issues/10) — 저장(초안)과 적용 분리
- [#45](https://github.com/annkim7/autoplay-music/issues/45) — M5 구현과 남경 님 결정(Q-M5-1~5, 대기 문구, 결과 표시)
- [#48](https://github.com/annkim7/autoplay-music/issues/48) — 이 문서의 M5 정정
