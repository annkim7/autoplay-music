# ADR-0002: 데이터 폴더 3모드와 안전 규칙 (12/4 사고 대응)

- **상태:** 제안됨
- **날짜:** 2026-12-07
- **줄 번호 기준:** `main` @ `e5857c7` (#47 머지 후. `jazz_settings.py`는 v4.0 `d48489a`와 같음). 문장에서 "d48489a에서는"·"d48489a의 `jazz.sh`"라고 밝힌 인용은 d48489a의 옛 줄 번호입니다
- **관련:** [#27](https://github.com/annkim7/autoplay-music/issues/27), [ADR-0001](0001-electron-python-communication.md), [안전 규칙 체크리스트](../desktop/safety-rules.md), [결정 기록](../desktop/decisions.md)

## 배경

### 12/4 사고 요약

v4.0 pywebview 작업(#24) 중, 개발용 worktree 복사본에서 앱을 띄워 "저장하고 적용"을 눌렀습니다.

1. worktree에는 `alarms.json`이 없어서(`.gitignore` 대상) 화면에 기본값(아침 재즈 하나)만 보였습니다(`read_data()`, `jazz_settings.py:51-53`).
2. 적용하자 실제 launchd 예약 `com.<user>.jazz.*`가 worktree 기준으로 다시 쓰였습니다. `morning.start`가 worktree의 `jazz.sh`를 가리키게 됐고(`:142`), worktree 설정에 없는 **수면 재즈 예약은 삭제**됐습니다(정리 루프 `:275-280`).
3. `~/scripts`에서 다시 적용해 복구했고, 후속으로 "복사본 감지(`location()`, `:197-200`) + `/api/apply` 409 확인(`:461-465`)" 가드를 넣었습니다(PR #25, v4.0 릴리스 노트).

### 구조적 원인

409 가드는 "사람이 확인 창을 보고 판단한다"는 화면 단계입니다(README `:125`: 보안 경계가 아님). Electron 개발에서는 사람이 확인 창을 보기 전에 **자동화(테스트·HMR 재시작·스크립트)가 서버를 띄우고 적용을 호출**할 수 있으므로, 더 아래에서 막아야 합니다. 그런데 `jazz_settings.py`가 실제 시스템을 건드리는 경로는 세 가지이고, 모두 **프로세스 환경**에서 결정됩니다 **[확인]**.

| 경로 | 결정 시점 | 근거 |
|---|---|---|
| plist 파일을 쓰는 폴더 `AGENTS` = `Path.home()/Library/LaunchAgents` | import 시점의 `HOME` | `:26`, 쓰기 `:241`, `:252` |
| `launchctl`·`pmset`·`osascript` 실행 파일 | 호출 시점의 `PATH` (이름으로 찾음) | `:159`, `:293`, `:330`. `jazz.sh`도 `osascript`를 이름으로 부름(`jazz.sh:79`, `:119`, `:195`, `:201`) |
| launchd 라벨 접두사 `PREFIX` = `com.<getuser()>.jazz.` | import 시점의 사용자 이름 | `:28`, bootout·bootstrap 대상 `gui/<uid>/<label>` `:240`, `:253-254` |

### 위험 시나리오 (#27 반론 댓글 2-B)

개발 중 사이드카가 **실제 사용자 홈의 설정 없이** 다른 폴더(`--base`)를 대상으로 떠 있을 때, 적용 한 번의 결과입니다.

| HOME | PATH | LOGNAME·USER | 결과 | 근거 |
|---|---|---|---|---|
| 실제 | 실제 | 실제 | **12/4와 같음.** 실제 `~/Library/LaunchAgents`에 개발 폴더 `jazz.sh`를 가리키는 plist를 쓰고 bootout·bootstrap. 정리 루프가 개발 설정에 없는 실제 `com.<user>.jazz.*`를 bootout하고 **plist 파일까지 삭제**. pmset도 실제로 바뀜(암호 창) | `:142`, `:241-254`, `:275-280`, `:351` |
| 가짜 | 실제 | 실제 | plist 파일은 가짜 폴더에 써지지만 **실제 `launchctl`이 실제 라벨**(`gui/<uid>/com.<user>.jazz.<id>.start`)을 bootout하고, 같은 라벨로 sandbox plist를 bootstrap. 디스크의 실제 plist는 그대로인데 launchd에 올라간 작업은 개발 폴더 `jazz.sh`를 가리킴(다음 로그인 때 원래대로 돌아가 원인을 찾기 어려움). pmset도 실제 `osascript` 암호 창으로 실제로 바뀜 | `:28`, `:253-254`, `:351` |
| 실제 | 가짜 | 실제 | `launchctl`은 기록만 하지만 `atomic_write`가 **실제 `~/Library/LaunchAgents`에 plist 파일을 씀** → 다음 로그인 때 로드됨. 정리 루프의 `p.unlink()`도 실제 파일을 지움 | `:241`, `:252`, `:275-280` |
| 가짜 | 가짜 | `jazzdev` | **안전.** 파일은 sandbox 폴더에만, 명령은 가짜 명령이 기록만, 라벨도 `com.jazzdev.jazz.`로 실제와 겹치지 않음 | — |

표에 없는 조합도 안전하지 않습니다. 예를 들어 HOME과 LOGNAME만 바꾸고 PATH가 실제면, 실제 uid의 `gui/<uid>`(`:240`)에 `com.jazzdev.jazz.*`가 **진짜로 올라가** sandbox `jazz.sh`가 정해진 시각에 실제 Brave에서 울리고, pmset도 실제로 바뀝니다. 그래서 **HOME·PATH·LOGNAME 세 가지를 모두 바꾸고, 사이드카가 import 전에 셋 다 검사**합니다.

## 결정

### 1. 데이터 폴더 3모드

| 모드 | 대상 폴더(`--base`) | HOME / PATH / 사용자 | launchd·pmset | 진입 조건 |
|---|---|---|---|---|
| `sandbox` (개발 기본) | `desktop/.dev-home/scripts/` (gitignore). worktree의 Python·bash·HTML 파일을 **복사**해 둠. 심볼릭 링크는 `resolve()`하면 worktree를 가리키므로(`:15`) 쓰지 않음 | `HOME=desktop/.dev-home`, `PATH=desktop/dev/fakebin:/usr/bin:/bin`, `LOGNAME=USER=jazzdev` | 가짜 `launchctl`·`pmset`·`osascript`·`caffeinate`가 `.dev-home/calls.log`에 기록만 함(`caffeinate`는 M6 D8로 추가: jazz.sh 재생의 `caffeinate -i -w $$`를 기록하고 기다리지 않고 바로 끝남) | `!app.isPackaged`이면 기본 |
| `live-readonly` (개발 중 실제 데이터 보기) | 실제 설치 위치 | 실제 값 | main 프록시가 `save`·`apply`·`test`·`stop`을 **모두 거부**, 사이드카 `--readonly`도 POST를 403으로 거부, `spawnChild`는 `jazz.sh` 실행 자체를 거부(Tray 재생·정지 비활성) | 개발 빌드 + `JAZZ_DESKTOP_MODE=live-readonly` |
| `live` (배포) | 실제 설치 위치 (아래 4절) | 실제 값 | 실제로 실행 | **`app.isPackaged === true`일 때만** |

- sandbox에서는 HOME이 바뀌므로 `jazz.sh`의 로그(`$HOME/scripts/jazz.log`, `jazz.sh:7`)도 `.dev-home` 아래로 갑니다. 로그 경로가 `--base`와 같은 폴더가 되므로 상태 패널의 로그도 그대로 보입니다. d48489a의 `jazz.sh`는 Obsidian 볼트(`$HOME/Documents/Obsidian/rules/로그/재즈 자동재생 로그.md`, `jazz.sh:23-24,39-42`)에도 썼지만, #47에서 볼트 쓰기를 빼 지금은 `jazz.log`에만 남깁니다.
- 준비 스크립트(`desktop/dev/prepare_dev_home.py`)는 `scripts/`만 만듭니다. #46에서 sandbox 볼트 로그 폴더 `.dev-home/Documents/Obsidian/rules/로그/`(빈 폴더)와 그 경로의 중간 링크 검사를 넣었으나, #47 뒤에는 쓰는 곳이 없어 #55에서 함께 뺐습니다. 실제 홈·실제 `~/scripts`·대상 링크 거부(`check_target`)는 그대로이며, 거부되면 아무것도 만들지 않습니다.
- `tests/fakebin`은 **그대로 쓰지 않습니다** **[확인]**. `launchctl`·`pmset`이 없고, `osascript`는 `$FAKE_DIR`에 기록하며 Brave 흉내만 냅니다. `desktop/dev/fakebin/`을 새로 만들고, `pmset -g sched`는 마지막으로 기록한 값을 돌려주게 합니다(M2a). 기존 `tests/`는 건드리지 않습니다.

### 2. 모드 강제

- `mode=sandbox`이면 `SidecarManager`는 **`--sandbox`가 빠진 실행을 예외로 거부**합니다(리뷰 🔴2).
- `live`는 `app.isPackaged === true`일 때만 허용합니다. 패키징 전에는 `JAZZ_DESKTOP_MODE=live`로 설정해도 **`sandbox`로 강제**합니다. 패키징 전에 허용되는 모드는 `sandbox`와 `live-readonly` 두 가지뿐입니다.
- 사이드카는 `--sandbox`·`--live` 중 하나가 없으면 종료 21로 끝납니다([ADR-0001](0001-electron-python-communication.md)).
- 위 규칙은 `safety.ts`의 순수 함수로 두고 Vitest로 고정합니다(M2b).

### 3. 자식 프로세스는 `spawnChild()` 하나로만 (#27 반론 2-A)

- main이 띄우는 **모든** 자식 프로세스(사이드카, `jazz.sh`, `pmset -g`, `xcode-select` 등)는 `src/main/proc.ts`의 `spawnChild(mode, cmd, args)` 하나로만 실행합니다.
- `spawnChild`는 `envFor(mode)`가 만든 env를 **항상 명시적으로** 넘기고, `process.env`를 물려주지 않습니다.
- 다른 파일에서 `child_process`(그리고 `node:child_process`)를 import하는 것은 ESLint `no-restricted-imports`로 막습니다(M1).
- 이유: Tray 정지처럼 main이 `jazz.sh`를 **직접** 실행하는 경로는 사이드카의 env를 받지 못합니다. sandbox에서 실제 `osascript`가 실제 Brave를 제어하게 됩니다(리뷰 🔴1).
- **`live-readonly`에서는 `spawnChild`가 `jazz.sh` 실행을 거부합니다.** 이 모드의 env는 실제 HOME·PATH라서, 정지(`jazz.sh stop <id>`)만 해도 실제 `~/scripts/state/`에 `.cancel`·잠금을 만들고 지우며(`jazz.sh:106-108`), `.tab`을 지우고(`:116`, `:150`), 실제 `jazz.log`에 쓰고(`jazz.sh:7`. d48489a에서는 Obsidian 볼트 기록에도 썼으나(`:23-24`, `:41`) #47에서 뺌), 실제 Brave 탭을 닫습니다. 프록시 거부만으로는 이 경로를 막지 못합니다.

#### 모드별 실행 인자와 env (#27 반론 2-D)

| mode | 사이드카 인자 | env (이 값만 전달, `process.env` 상속 없음) |
|---|---|---|
| `sandbox` | `--sandbox --fakebin <f> --base <dev-home>/scripts` | `HOME=<dev-home>`, `PATH=<f>:/usr/bin:/bin`, `LOGNAME=jazzdev`, `USER=jazzdev`, `LANG`, 가짜 명령 기록 위치를 줄 때만 `JAZZ_FAKE_LOG`(선택, sandbox 전용, live 계열에서 주면 예외) |
| `live-readonly` | `--live --readonly --base <live>` | 실제 `HOME`·`LOGNAME`·`USER`, `PATH=/usr/bin:/bin:/usr/sbin`, `LANG` |
| `live` | `--live --base <live>` | `live-readonly`와 같음 |

`jazz.sh`를 직접 실행할 때도 같은 env를 씁니다. `<f>` = `desktop/dev/fakebin`, `<dev-home>` = `desktop/.dev-home`(모두 절대경로로 전달). `--readonly`이면 사이드카도 **모든 POST를 403으로 거부**합니다(`ReadOnlyH`, [ADR-0001](0001-electron-python-communication.md) 2절 ⑥, M2a 요구). main 프록시 거부, `spawnChild`의 `jazz.sh` 거부와 함께 세 겹입니다. 프록시에 버그가 있어도 사이드카가 막습니다.

### 4. 사이드카 안전장치 (sandbox, 서버를 띄우기 전)

[ADR-0001](0001-electron-python-communication.md)의 실행 순서 ②·⑤입니다. 하나라도 어긋나면 종료 20으로 끝나고 서버를 띄우지 않습니다.

**import 전 (환경변수와 경로로 검사. 파일시스템은 sandbox HOME 쪽만 봄)**
1. `shutil.which()`로 찾은 `launchctl`·`pmset`·`osascript`·`caffeinate`가 **모두** `--fakebin` 폴더 안에 있음(`sidecar.py`의 `FAKE_COMMANDS`. `caffeinate`는 2026-12-16 #57 D8로 추가: 없으면 재생할 때 실제 잠자기 방지가 걸리므로)
2. `os.environ["HOME"]`이 실제 홈(`pwd.getpwuid(os.getuid()).pw_dir`)과 다름 (stat 전 경로 문자열과 realpath로 두 번, **대소문자 무시**. realpath는 대소문자를 정규화하지 않아 `HOME=/Users/<대소문자만 다른 이름>`이 macOS 기본 볼륨에서 실제 홈을 가리키면서 통과할 수 있었음. `..` 구성요소가 있으면 거부). 또 HOME이 실제 `~/scripts`와 같거나 그 안이면 거부합니다. 먼저 stat 전에 경로 문자열로(대소문자 무시, 거부 쪽 비교라 fail-closed), 다음으로 HOME의 realpath로(링크를 거친 경우) 봅니다. 그래야 검사 3의 lstat·트리 검사가 실제 `~/scripts` 안을 보지 않습니다(옵션 B 리뷰 반영, 2026-12-08)
3. **`--base`가 sandbox HOME의 `$HOME/scripts`와 같고 심볼릭 링크가 아님** (옵션 B, 남경 님 결정 2026-12-08. 리뷰 #1·#3을 닫음)
   - 순서: 검사 2가 통과했을 때만 봅니다 → 먼저 **문자열로만** `normpath(abspath(--base)) == normpath(abspath(HOME)) + "/scripts"`를 비교 → 같을 때만 sandbox HOME과 `$HOME/scripts`를 `lstat`해 링크·폴더 아님·없음이면 거부합니다.
   - 끝의 `/`·`.`은 접혀서 통과합니다. `..` 구성요소는 거부합니다(`abspath`는 `..`를 문자열로 접지만 커널은 링크를 먼저 따라가므로 `$HOME/l/../scripts`가 `l`의 대상 쪽으로 갈 수 있음).
   - **검사 3은 실제 `~/scripts`(실제 홈 아래)에 stat·lstat·realpath를 하지 않습니다.** (검사 2는 HOME 자체를 stat·realpath합니다. HOME은 main이 dev-home으로 만듭니다.) 문자열이 다르면 `--base`에 접근하지 않고 거부하고, 검사 2가 실패하면(이때 `$HOME/scripts`가 실제 `~/scripts`일 수 있음) 검사 3을 건너뜁니다. 같은 이유로 sandbox에서는 ① 인자 검사도 `--base`가 폴더인지 보지 않습니다(없으면 검사 3이 종료 20).
   - **sandbox HOME 위쪽 조상 경로의 링크는 검사하지 않습니다.** macOS의 `/var`→`/private/var`, `/tmp`→`/private/tmp` 때문에 정상 임시 폴더까지 막히기 때문입니다. 그래도 안전한 이유: `$HOME/scripts`의 realpath가 실제 `~/scripts`가 되려면 ① realpath(HOME)이 실제 홈이거나(검사 2가 막음) ② HOME 자체나 `$HOME/scripts`가 링크여야(`lstat`이 막음) 합니다.
   - 대소문자: 정확히 같은 문자열만 통과합니다(fail-closed). macOS 기본 볼륨에서는 `$HOME/Scripts`도 같은 폴더지만 거부됩니다. M2b `SidecarManager`는 HOME과 `--base`를 **같은 dev-home 문자열에서** 만들어야 합니다(3절 env 표).
   - 폴더 lstat이 통과하면 **`$HOME/scripts` 아래 트리 전체에서 심볼릭 링크를 찾아** 하나라도 있으면 거부합니다(옵션 B 리뷰 #1). `jazz_settings.py`가 링크면 `BASE = Path(__file__).resolve().parent`가 대상 폴더가 되고, `alarms/`·`state/`·`X.tmp`가 링크면 쓰기(`atomic_write`의 `write_bytes`)가 대상 쪽으로 가기 때문입니다. 링크는 따라가지 않습니다(`os.walk` 대신 `scandir` + `follow_symlinks=False`). `jazz.sh`·`jazz_settings.py`는 링크를 만들지 않으므로(잠금은 폴더) 정상 사용 뒤에도 오탐이 없습니다.
   - 열린 한계: 검사와 import 사이(및 그 뒤)에 트리를 링크로 바꾸는 TOCTOU는 막지 않습니다. import 직전 재검사는 창만 좁히므로 넣지 않았습니다(위협 모델은 "개발 중 실수", `.dev-home`은 main 소유). 하드 링크는 보지 않습니다.
   - `--live`에는 적용하지 않습니다.
4. `LOGNAME`과 `USER`가 모두 `jazzdev`

**추가 종료 20 조건 유지 (남경 님 결정 2026-12-08 12:05):** 옵션 B 반영 과정에서 더한 종료 20 조건을 모두 그대로 둡니다. ① `$HOME/scripts` 트리 안 어디든 심볼릭 링크가 있으면 종료 20, ② HOME이 실제 `~/scripts`와 같거나 그 안이면 종료 20, ③ HOME이 실제 홈과 대소문자만 달라도 종료 20, ④ sandbox에서 `--base`가 폴더가 아니면 21이 아니라 종료 20.

**import 후 재확인**
5. `j.AGENTS`가 sandbox HOME 아래에 있음
6. `j.PREFIX == "com.jazzdev.jazz."`

`PREFIX` 분리는 `getpass.getuser()`가 환경변수 `LOGNAME` → `USER` → `LNAME` → `USERNAME` 순으로 읽고, 비어 있지 않은 첫 값을 쓴다는 동작에 기댑니다. 모두 비어 있을 때만 `pwd`를 씁니다. 이 Mac의 `/usr/bin/python3` 3.9.6 표준 라이브러리 `getpass.py` 소스에서 확인했습니다 **[확인]**. Python이 바뀌어도 깨지지 않도록 M2a 회귀 테스트로 고정하고, 6번 재확인을 그 안전망으로 둡니다.

### 5. 실제 설치 위치 결정 (TS, 읽기 전용)

`live_dirs()`(`:182-195`)와 같은 규칙을 TS로 구현해, 사이드카를 띄우기 **전에** `--base`를 정합니다.
- `~/Library/LaunchAgents/*.plist` 중 이름이 `jazz.sh`인 인자의 폴더를 모읍니다.
- 정확히 한 폴더면 그 폴더, 예약이 하나도 없으면 `~/scripts`.
- **여러 폴더면 "섞인 상태"로 보고 적용을 막습니다.** 사이드카는 띄우지 않는 대신 **읽기 전용(`--live --readonly`)으로 띄워** 설정을 보여 줍니다(2026-12-08 결정). 기준 폴더는 설치본(`jazz_settings.py`·`jazz.sh`)이 있는 폴더 중 `~/scripts`(realpath) 우선, 아니면 이름순 첫 번째이고, 그런 폴더가 없으면 띄우지 않고 이유를 표시합니다.
- 그 폴더에 `jazz_settings.py`와 `jazz.sh`가 있어야 합니다. 없거나 구버전(종료 10)이면 안내 화면만 보여 주고, 앱이 `~/scripts`에 파일을 복사하거나 설치하지 않습니다.
- 그래서 배포 앱에서는 보통 `BASE == live`가 되고, 409는 그사이 예약이 바뀐 경우에만 납니다.
- 참고: 실기기의 `~/scripts`는 git 체크아웃이 아닙니다(`.git` 없음 **[확인]**, README `:40`의 `git clone` 안내와 다름). 버전은 git이 아니라 기능 감지로 확인합니다.

### 6. 409는 main의 네이티브 대화상자만

- renderer가 보낸 payload의 `confirm_copy` 키는 main이 **항상 지웁니다**.
- 409(`needs_confirm`)를 받으면 main이 `dialog.showMessageBox`로 base·live 두 경로를 보여 주고, **확인했을 때만 main이** 서버가 돌려준 `location`의 base·live로 `confirm_copy`를 붙여 다시 보냅니다. 서버는 이 값이 지금 값과 같은지 다시 비교합니다(`:215-218`).
- 취소하면 아무것도 바뀌지 않습니다. sandbox E2E로 "409 취소 → `calls.log`의 launchctl 0줄"을 확인합니다(M4, PR 필수 스모크).

### 7. 예약 삭제 경고 (12/4의 "수면 재즈 삭제" 대응)

적용 전에 `/api/status`의 **등록된 예약**(`agent`: 이 설치 폴더의 `jazz.sh`를 실행하거나 라벨이 `<PREFIX>`로 시작하는 plist) 중 새 설정을 적용하면 없어지는 것(삭제·끔·종료 시간 지움, 예전 이름의 예약), 곧 **사라지는 예약**이 있으면 "수면 재즈(22:00) 예약이 삭제됩니다" 확인을 받습니다. 설치 폴더의 `state/applied.json`은 읽지 않고, 판정 기준으로는 `/api/status` 값만 씁니다. 설정·상태를 사이드카 API로 받은 값으로만 다루는 것은 [결정 기록](../desktop/decisions.md) "백업 범위 — ADR-0002 8절과 다른 점"의 설계 결정입니다(S20은 `~/scripts`에 직접 쓰지 않는다는 규칙). 초안(`alarms.json`)을 비교 기준으로 삼지 않는 이유는, 알람을 지우고 "저장(초안)"만 한 뒤 적용하면 초안과 새 설정이 같아 차이가 보이지 않기 때문입니다(`desktop/src/main/writeFlow.ts:143-146`, `desktop/src/main/vanishing.ts:4-12`, `main` `3b5033c` 기준). 이 확인도 main의 네이티브 대화상자입니다.

### 8. 적용 전 자동 백업

- 위치: `~/Library/Application Support/Autoplay Jazz/backups/<시각>/` (앱 이름 "Autoplay Jazz"의 Electron `userData` 폴더 아래, Q8 기본안).
- **백업 루트는 모드를 따릅니다.** 개발 빌드도 같은 앱 이름이면 같은 `userData`를 쓰게 되므로, 패키징 전에는 `app.setPath('userData', …)`로 `desktop/.dev-home` 아래로 분리합니다. sandbox 백업이 실제 백업 폴더에 섞이면, 나중에 `live`에서 "백업의 `alarms.json`으로 다시 적용"할 때 개발 데이터가 실제 예약으로 들어가 12/4가 다른 형태로 재발합니다.
- **패키징 전 경로 정리(M6, 2026-12-16 #57 결정 3):** 패키징 전에는 `<앱 경로>/.dev-home` 아래에 `userData`(`…/userData`), Chromium 부가 폴더 `crashDumps`(`…/crashDumps`)·`logs`(`…/logs`)를 모두 둡니다. 셋 다 app ready·단일 인스턴스 잠금 전에 `app.setPath`로 정합니다(`desktop/src/main/devPaths.ts`). 패키징된 앱은 기본 위치 그대로입니다.
- **알려진 예외(M6):** E2E와 패키징 전 Electron 실행 때 macOS가 실제 계정 홈의 `Preferences`(`com.github.Electron.plist`·`com.apple.amsengagementd.plist`·`com.apple.MenuBarAgent.plist`)와 `Caches/com.apple.storekitagent/Cache.db-shm`·`-wal`을 갱신합니다. 앱 데이터가 아니며 `CFFIXED_USER_HOME`으로도 막히지 않습니다(cfprefsd가 따르지 않음). 목록과 감시 정책은 [안전 규칙 S4 "E2E 격리"](../desktop/safety-rules.md#e2e-격리-s4-m6).
- 내용: jazz plist 전부(`com.<user>.jazz.*`와 `jazz.sh`를 실행하는 예전 라벨), `alarms.json`, `state/applied.json`·`pmset_applied.txt`, `alarms/*.conf`, `pmset -g sched` 출력.
- 최근 20개를 보관합니다.
- 복구는 화면에서 "백업의 `alarms.json`으로 다시 적용"을 안내합니다. **앱이 `launchctl`을 직접 실행하지는 않습니다.**
- `~/scripts.backup-…`처럼 홈 폴더에 두는 안은 홈을 어지럽혀서 기본안으로 택하지 않았습니다(Q8).
- 실제 M4 구현은 위 "내용" 목록 중 `state/applied.json`·`pmset_applied.txt`·`alarms/*.conf`를 담지 않습니다. 사이드카 API가 이 파일들을 돌려주지 않고, 백업은 설정·상태를 API로 받은 값만 쓰며 설치 폴더를 직접 읽어 담지 않기로 했기 때문입니다(이 줄 끝의 결정 기록. S20 자체는 `~/scripts`에 직접 쓰지 않는다는 규칙). 실제로 담는 파일은 `alarms.json`, `config.json`, `status.json`(`pmset`·`agent`만, 로그 제외), `request.json`, `pmset-sched.txt`, `launchagents/`+`launchagents.json`, `meta.json`, `README.txt`입니다(`desktop/src/main/backup.ts:7-11, 230-266`, `main` `3b5033c` 기준). 이 차이의 기록은 [결정 기록](../desktop/decisions.md) "M4 결정"의 "백업 범위 — ADR-0002 8절과 다른 점"입니다.

### 9. 앱 이름·번들 ID·sandbox 사용자 이름 (2026-12-07 결정)

| 항목 | 값 | 이 값이 정하는 것 |
|---|---|---|
| 앱 이름 | **Autoplay Jazz** | `userData` 폴더(`~/Library/Application Support/Autoplay Jazz/`), 백업 위치, Dock·메뉴 막대 표시 이름 |
| 번들 ID | **`com.annkim7.autoplayjazz`** | electron-builder `appId`, TCC(자동화 권한) 식별자, 이후 서명·업데이트 식별자 |
| sandbox 사용자 이름 | **`jazzdev`** | sandbox launchd 라벨 접두사 `com.jazzdev.jazz.` |

번들 ID는 `userData`·백업 폴더·TCC 식별자를 모두 정하므로, 바꾸면 기존 백업과 권한을 잃습니다. 그래서 M1 전에(M0에서) 고정합니다. 자세한 결정 기록은 [decisions.md](../desktop/decisions.md)에 있습니다.

### 10. 범위와 읽기 전용 확인 (2026-12-07 결정)

- 사람이 `sidecar.py --live`를 터미널에서 직접 실행하는 것은 **범위 밖**입니다. 앱이 `SidecarManager`로 `--live`를 띄우는 경우만 이 ADR이 다룹니다. 직접 실행은 `jazz_settings.py`를 직접 실행하는 것과 같은 신뢰 수준입니다([ADR-0001 신뢰 경계](0001-electron-python-communication.md#7-신뢰-경계)).
- 실제 launchd를 **읽기 전용**으로 확인하는 것(`launchctl list`, `launchctl print`)은 사람과 AI 모두 할 수 있습니다. 쓰기와 `bootout`·`load`·`unload`·`bootstrap`은 금지입니다. 테스트 러너 안에서는 읽기도 하지 않습니다([안전 규칙 S1·S4](../desktop/safety-rules.md)).

## 기각한 대안

| 대안 | 기각 이유 |
|---|---|
| HOME만 바꾸기 | 위 시나리오 표 2행. 실제 `launchctl`이 실제 라벨을 bootout·bootstrap합니다. |
| PATH만 바꾸기 (가짜 명령) | 위 표 3행. plist 파일이 실제 `~/Library/LaunchAgents`에 써집니다. |
| `j.AGENTS`·`j.PREFIX`를 import 후 덮어쓰기 | 기존 파일 불변 원칙의 예외가 늘어나고, import 시점 값(`LIVE_DEFAULT`, `:27`)이 남습니다. 대신 환경변수로 분리하고 import 후에는 **검사만** 합니다. |
| `jazz.sh`·`jazz_settings.py`에 `--data-dir`·`--dry-run` 같은 옵션 추가 | 기존 파일 불변 원칙에 어긋납니다([ADR-0001](0001-electron-python-communication.md)). |
| sandbox 대상 폴더를 worktree 심볼릭 링크로 만들기 | `BASE = Path(__file__).resolve().parent`(`:15`)라 링크가 풀려 worktree가 `BASE`가 됩니다. worktree에 `alarms.json`·`state/`가 생깁니다. |
| 개발 빌드에서도 env로 `live` 허용 | 실수 한 번(셸에 남은 환경변수)으로 12/4가 재발합니다. 실제 적용은 패키징된 앱과 M6 사람 확인으로만 합니다. |
| 409 확인을 renderer(React 모달)에서 처리 | renderer가 `confirm_copy`를 만들 수 있으면 renderer 버그나 주입 하나로 가드를 건너뜁니다. 네이티브 대화상자는 main만 띄웁니다. |
| 백업을 `~/scripts.backup-<시각>/`에 | 홈 폴더를 어지럽히고, `~/scripts` 이웃이라 실수로 그 폴더에서 서버를 띄울 위험이 생깁니다(Q8). |

## 결과

**좋은 점**
- 12/4 사고를 "사람이 확인 창을 본다"가 아니라 **구조로** 막습니다: 모드 분리 → `spawnChild` 단일 관문 → import 전 안전장치 → 409 네이티브 확인 → 삭제 경고 → 자동 백업.
- 개발·테스트에서 실제 launchd·pmset·Brave를 건드리지 않는다는 것을 `calls.log`와 mtime 비교로 **증명**할 수 있습니다.
- 위험 시나리오 표가 그대로 M2a 테스트 목록이 됩니다(우회 시도 4종이 모두 종료 20이어야 함).

**감수할 점**
- sandbox용 가짜 명령(`desktop/dev/fakebin`)과 `.dev-home` 준비 스크립트를 따로 유지해야 합니다. 배포 앱에는 넣지 않아야 합니다(M7 확인).
- sandbox는 실제 launchd·pmset·Brave 동작을 확인하지 못합니다. 이 부분은 M6 실기기 체크리스트(사람)가 맡습니다.
- 라벨 분리는 `getpass.getuser()`의 환경변수 우선 동작에 기댑니다. 3.9.6에서 **[확인]**했지만 Python이 바뀔 수 있으므로 M2a 회귀 테스트로 고정해야 합니다.
- 위험 표 2행(가짜 HOME + 실제 PATH)은 디스크 파일을 바꾸지 않고 launchd 메모리만 바꿉니다. 그래서 테스트의 mtime 가드로는 잡지 못합니다. 막는 것은 S8~S10이고, 증거는 로컬 한정 launchd 스냅샷입니다. 이 스냅샷은 사람 또는 AI가 테스트 러너 밖에서 `launchctl list`·`print`로 뜹니다(2026-12-07 결정, [안전 규칙 S1](../desktop/safety-rules.md)).
- 실제 launchd를 쓰는 사람은 한 명뿐이라, M6 실기기 적용 전에는 백업이 필수입니다.
- 브라우저 방식(8765)으로 실제 설정 화면을 동시에 열면 이 ADR의 장치 밖입니다. 감지 배너로만 알립니다.
- `live-readonly`의 GET도 완전한 읽기 전용은 아닙니다. 실제 `alarms.json`이 깨져 있으면 `/api/config`를 읽는 순간 `read_data()`가 그 파일을 `alarms.json.broken-<시각>`으로 이름을 바꿉니다(`jazz_settings.py:58-62`). 기존 동작이고 데이터는 보존되지만, "읽기만 했는데 파일이 바뀌었다"로 보일 수 있습니다.

## 관련 이슈

- [#27](https://github.com/annkim7/autoplay-music/issues/27) — 리뷰 🔴1(Tray 정지 env), 🔴2(`--sandbox` 없는 spawn), 🔴3(import 순서), 🟡4(env 열), 반론 2-A·2-B·2-D, Q7·Q8·Q9
- [#24](https://github.com/annkim7/autoplay-music/issues/24) / [PR #25](https://github.com/annkim7/autoplay-music/pull/25) — 12/4 사고와 409 가드
