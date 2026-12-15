# ADR-0001: Electron ↔ Python 통신 — 사이드카 어댑터

- **상태:** 제안됨
- **날짜:** 2026-12-07
- **줄 번호 기준:** `main` @ `d48489a` (v4.0)
- **관련:** [#27](https://github.com/annkim7/autoplay-music/issues/27) (계획 초안 → Cursor 리뷰 → 반영·반론 댓글), [ADR-0002](0002-data-dir-and-safety-rules.md), [안전 규칙](../desktop/safety-rules.md)

## 배경

알람 설정의 검증·저장·적용 로직은 모두 `jazz_settings.py`에 있습니다. 이 모듈에는 v4.0까지 쌓인 장치가 들어 있습니다.

- 입력 검증 `validate()` (`jazz_settings.py:96-110`)
- 부분 적용을 막는 롤백 `apply_all()` (`:372-394`)
- 복사본 적용 가드: `location()` (`:197-200`)과 `/api/apply`의 409 응답 (`:461-465`), 확인값 비교 `apply_confirmed()` (`:215-218`)
- POST 직렬화: `do_POST`가 `route`를 `LOCK`으로 감쌉니다 (`:453-455`). GET은 LOCK 밖에서 처리됩니다 (`:433-440`).
- CSRF 방지 `X-Token` (`:444`)과 DNS 리바인딩 방지 Host 검사 (`:431`)

Electron 앱은 이 로직을 **다시 짜지 않고 그대로 써야** 합니다. 같은 로직이 두 벌이 되면 409 가드 같은 사고 대응이 한쪽에만 들어가기 쉽기 때문입니다. 그런데 `jazz_settings.py`를 그대로 실행하면 데스크톱 앱에 맞지 않는 점이 있습니다 **[확인]**.

| 문제 | 근거 |
|---|---|
| 직접 실행하면 브라우저가 열림 | `jazz_settings.py:520`, `:524` |
| 포트가 8765로 고정됨 | `:14` |
| Host 검사가 `PORT` 값과 묶여 있음 | `:431` |
| 토큰은 HTML의 `__TOKEN__`을 치환해서만 밖으로 나감 | `:436`, `jazz_settings.html:110` |

또 하나의 제약은 **기존 Python·bash·HTML 파일(`jazz.sh`, `jazz_settings.py`, `jazz_settings.html`, `jazz_app.py`)을 한 줄도 바꾸지 않는 것**입니다. launchd 예약은 `~/scripts/jazz.sh`를 바로 실행하므로, 이 파일들은 앱이 없어도 알람이 울리게 하는 "실제 운영 코드"입니다.

## 결정

### 1. 사이드카 어댑터 `desktop/python/sidecar.py`

새 Python 파일 하나가 기존 모듈을 import해서 **임의 포트**로 HTTP 서버를 띄우고, 접속 정보를 **stdout JSON 한 줄**로 Electron main에 알려 줍니다. Python 3.9 표준 라이브러리만 씁니다.

- **port 0:** `http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)`로 OS가 빈 포트를 고르게 합니다. 8765는 기존 브라우저 방식에 남겨 두므로 포트 충돌이 없습니다.
- **핸드셰이크:** 서버를 만든 뒤 stdout에 `{"port", "token": j.TOKEN, "base", "pid", "location": j.location(), "mode", "readonly"}`(키 7개)를 한 줄로 쓰고 `serve_forever()`를 실행합니다. 토큰은 HTML을 긁지 않고 모듈 변수(`:30`)에서 읽습니다.
- **고아 방지:** stdin 감시 스레드를 둡니다. stdin이 EOF가 되면(부모가 죽음) `srv.shutdown()`으로 끝냅니다.
- **브라우저가 열리지 않음:** import는 `if __name__ == "__main__":` 블록(`:515-526`)을 실행하지 않으므로 `webbrowser.open`이 불리지 않습니다.

### 2. 사이드카 실행 순서 (순서 자체가 결정의 일부)

리뷰에서 "import한 뒤에 검사하면 이미 늦다"는 지적을 받아(#27 리뷰 🔴3) 다음 순서로 고정합니다.

| 단계 | 하는 일 | 실패 시 |
|---|---|---|
| ① 인자·모드 검사 | `--sandbox` 또는 `--live` 중 **정확히 하나**가 있어야 함(둘 다 주면 종료 21). `--base`가 있어야 함 | 종료 21 |
| ② **import 전** 안전장치 (sandbox) | 환경변수와 경로로 검사(파일시스템은 sandbox HOME 쪽만 봄): `os.environ["HOME"]`이 실제 홈(`pwd.getpwuid(os.getuid()).pw_dir`)과 다르고 HOME이 실제 `~/scripts` 안이 아님(대소문자 무시), `shutil.which()`로 찾은 `launchctl`·`pmset`·`osascript`가 모두 `--fakebin` 안, **옵션 B**: `--base`가 sandbox HOME의 `$HOME/scripts`와 같고 `$HOME/scripts` 트리 안에 심볼릭 링크가 없음(남경 님 결정 2026-12-08), `LOGNAME`·`USER`가 `jazzdev`. 자세한 이유는 [ADR-0002](0002-data-dir-and-safety-rules.md) | 종료 20 |
| ③ import | `sys.path.insert(0, base)` 후 `import jazz_settings as j`. 모듈 위치가 곧 `BASE`이므로(`:15`) 대상 폴더의 `alarms.json`·`jazz.sh`가 쓰임 | (Python 예외 → 비정상 종료) |
| ④ 호환성 검사 | `hasattr`로 8개 확인: `location`, `apply_confirmed`, `H`, 그리고 사이드카가 직접 읽는 `TOKEN`, `PORT`, `BASE`, `AGENTS`, `PREFIX` (M2a, 2026-12-08) | 종료 10 |
| ⑤ **import 후** 재확인 (sandbox) | `j.AGENTS`가 sandbox HOME 아래인지, `j.PREFIX == "com.jazzdev.jazz."`인지 다시 확인. `AGENTS`·`PREFIX`는 import 시점에 정해지기 때문(`:26`, `:28`) | 종료 20 |
| ⑥ 서버 생성 | port 0으로 서버 생성 → `j.PORT` 덮어쓰기 → 핸드셰이크 출력 → `serve_forever()`. `--readonly`이면 `j.H` 대신 사이드카 안의 하위 클래스 `ReadOnlyH(j.H)`를 씀(`do_POST`가 경로와 상관없이 403) | — |

- `live` 모드에서는 ②⑤를 건너뜁니다. 대신 main이 `app.isPackaged`일 때만 `--live`로 실행합니다(`live-readonly`는 개발 빌드에서도 가능, [ADR-0002](0002-data-dir-and-safety-rules.md)).
- `live`에서는 사이드카가 `--base`의 위치를 판정하지 않습니다. 대신 main이 핸드셰이크의 `location`을 자기 판정(`liveLocation.ts`)과 비교합니다.
  - 두 `base`를 모두 realpath로 맞춘 뒤(`:439`가 `resolve()` 값을 돌려줌) 비교해, 다르면 main의 버그로 보고 사이드카를 멈춥니다.
  - `is_live`가 거짓이면(설치본 이동) 복사본 배너를 띄우고, 적용은 409 → 네이티브 확인 흐름으로만 진행합니다(아래 "기각한 대안"의 종료 22).
  - **섞인 상태**(알람이 여러 폴더를 가리킴)는 복사본 확인 흐름이 아니라 **읽기 전용 사이드카**로 다룹니다(2026-12-08 결정, M3). main이 `--live --readonly --base <기준 폴더>`로 띄워 모든 POST를 403으로 거부하고, `live`를 골랐어도 모드를 `live-readonly`로 낮춰 main 프록시도 모든 POST를 거부하며 적용을 막습니다. 이유는 화면 배너에 표시합니다. 이때 사이드카의 `is_live`는 항상 거짓이지만 복사본 배너 대신 섞인 상태 배너만 보여 줍니다.
- `ReadOnlyH`는 모듈 상태를 바꾸지 않는 **새 클래스**라 4절의 "유일한 예외"에 들어가지 않습니다. GET은 그대로 처리합니다.

### 3. 종료 코드

| 코드 | 뜻 | main의 처리 |
|---|---|---|
| 0 | stdin EOF 등으로 정상 종료 | 앱 종료 중이면 무시 |
| **10** | 구버전 설치본 (409 가드 없는 v4.0 미만) | 재시작하지 않음. "설치본이 구버전입니다" 안내 화면 |
| **20** | sandbox 안전장치 실패 (import 전 ② 또는 import 후 ⑤) | 재시작하지 않음. 어느 검사가 실패했는지 stderr 내용을 개발자 화면에 표시 |
| **21** | 모드 인자 없음 (`--sandbox`·`--live` 둘 다 없음), `--sandbox`와 `--live`를 함께 줌, 또는 그 밖의 인자 오류 | 재시작하지 않음. main의 버그이므로 테스트에서 잡혀야 함 |
| 그 외 | 예외·시그널 | 백오프 재시작 (아래 5절) |

`--sandbox`와 `--live`를 함께 준 경우는 M2a에서 **종료 21**로 정했습니다(구현·테스트로 고정).

### 4. "기존 Python 파일 0줄 변경" 원칙과 유일한 예외 (R2)

- 기존 파일은 바꾸지 않습니다. 계약 테스트가 `git diff --exit-code d48489a -- jazz_settings.py jazz_settings.html jazz_app.py jazz_settings.command jazz_app.command tests/ ':(exclude)tests/test_jazz.sh'`로 확인합니다([안전 규칙 S2](../desktop/safety-rules.md)). 예외로 `jazz.sh`·`tests/test_jazz.sh`는 #47(볼트 노트 기록 제거, 2026-12-10 결정)에서 승인한 blob 해시로 고정합니다(`.github/workflows/desktop.yml`).
- **유일한 예외:** 사이드카는 import한 모듈의 `j.PORT`를 **실행 중에** `srv.server_address[1]`로 바꿉니다. 파일은 그대로이고 메모리 속 값만 바꿉니다.
  - `host_ok`는 호출될 때마다 `PORT`를 읽으므로(`:431`) Host 검사가 새 포트에서 그대로 동작합니다.
  - 기존 테스트도 같은 방식으로 포트를 바꿉니다(`tests/test_app.py:53`).
  - 다른 모듈 변수(`TOKEN`, `AGENTS`, `PREFIX`, `BASE` 등)는 **덮어쓰지 않습니다**. sandbox 분리는 변수를 덮어쓰는 대신 import 전 환경변수로 합니다([ADR-0002](0002-data-dir-and-safety-rules.md)).
  - `test_sidecar.py`로 임의 포트에서 Host 검사·토큰·409가 그대로 동작함을 확인합니다(M2a).

### 5. 프로세스 수명주기 (main의 `SidecarManager`)

| 상황 | 동작 |
|---|---|
| 띄우기 | `/usr/bin/python3 -I -B <resources>/python/sidecar.py <모드 인자> --base <대상>`. `-I`는 사용자 site와 `PYTHON*` 환경변수를 무시하고, `-B`는 `__pycache__`를 만들지 않습니다(`~/scripts/__pycache__`가 이미 있음 **[확인]**). 실행은 반드시 `spawnChild()`를 거치고 env는 모드별로 명시합니다([ADR-0002](0002-data-dir-and-safety-rules.md)). |
| 핸드셰이크 | 10초 안에 JSON 한 줄이 없으면 실패. 받은 뒤 `GET /api/ping`의 `base`(`:439`)가 대상 폴더와 같은지 확인하고, **같을 때만 `ready`**입니다(M3의 `verifyReady`). 확인 전에는 연결 정보를 쓰거나 요청을 시작할 수 없고, 다르면 `base-mismatch`로 중지, 응답이 없으면 백오프합니다. |
| 재사용 | **하지 않습니다.** 8765에 브라우저 방식 서버가 떠 있으면 감지만 하고 "다른 설정 화면이 열려 있습니다 — 동시에 적용하지 마세요" 배너를 띄웁니다. 서버 재사용은 v4.0 pywebview에서 "첫 창을 닫으면 두 번째 창의 서버도 꺼지는" 소유권 문제를 만들었습니다(README `:85-88`). |
| 헬스체크 | 15초마다 `GET /api/ping`. GET은 LOCK 밖이라(`:433-440`) 적용 중에도 응답합니다. ping 실패 = "죽음", POST 진행 중 = "바쁨"으로 구분 |
| 비정상 종료 | 백오프 1→2→4→8→30초. 5분 안에 5번 실패하면 멈추고 Tray에 "설정 서버 중지됨 · 다시 시도" 표시. 종료 코드 10·20·21은 재시작하지 않음 |
| **적용 중 재시작 금지** | POST(특히 `/api/apply`)가 진행 중이면 재시작·SIGTERM을 모두 막습니다. `/api/apply`는 LOCK을 잡은 채 관리자 암호 창(`run_admin`, `:330-331`)을 시간제한 없이 기다리기 때문입니다. |
| 적용 중 사망 | 롤백(`:372-394`)이 실행되지 않았을 수 있습니다. 다시 띄운 뒤 `/api/config`의 `dirty`·`launchd_broken`(`:418-419`)을 확인해, 문제가 있으면 "적용이 중단됐습니다. 백업: <경로>" 화면을 띄웁니다. |
| 앱 종료 | `before-quit`에서 적용 중이면 확인을 받습니다. "적용 중"은 POST 진행 중뿐 아니라 **적용 세션 전체**(사라지는 예약 확인·백업·409 확인 대기 포함)입니다(M4). 세션 중에는 헬스체크 실패로도 재시작하지 않고, 강제 종료는 사람이 고른 뒤에만 합니다. 그다음 **앱이 띄운 자식 pid에만** stdin을 닫고 SIGTERM, 3초 뒤에도 살아 있으면 SIGKILL을 보냅니다. 8765의 외부 서버나 다른 프로세스에는 아무것도 하지 않습니다. `app.requestSingleInstanceLock()`으로 앱 중복 실행을 막습니다. |
| 알람과의 관계 | launchd → `/bin/bash ~/scripts/jazz.sh`로 바로 실행됩니다(실기기 plist 4개 **[확인]**). 앱·사이드카가 꺼져 있어도 알람은 울립니다. |

### 6. 토큰과 renderer 경계

- 토큰은 **main 프로세스 메모리에만** 둡니다. 핸드셰이크 줄은 로그에 남기지 않습니다.
- renderer는 Python에 직접 연결하지 않습니다. `preload`가 `contextBridge`로 정해진 함수만 노출합니다.
  - **M3(읽기 전용):** `getVersion()`, `getConfig()`, `getStatus()`, `getAppState()`, `onAppState(cb)`. `getAppState`·`onAppState`는 모드·사이드카 상태·live 판정·적용 중 사망 같은 배너 재료를 위해 M3에서 추가했습니다(토큰·포트·pid는 담지 않음). 쓰기 IPC는 아직 없습니다.
  - **M4(쓰기):** `save(d)`, `apply(d)`, `testPlay(a)`, `testStop()`, `setDraftDirty(dirty)`. `setDraftDirty`는 편집 폼의 미저장 여부를 main에 알려, 창 닫기·앱 종료 전 확인을 main의 네이티브 대화상자로 하기 위해 M4에서 추가했습니다(불리언만 받음).
  - **M5(Tray):** `onTrayState(cb)`.
- main의 IPC 핸들러
  - `event.senderFrame.url`이 앱 자체 페이지인지 확인
  - payload를 검증. 응답 검증(M3)과 쓰기 payload 검증(M4) 모두 **손으로 쓴 함수**입니다. zod는 쓰지 않습니다(2026-12-08 결정). 검증은 모양·타입만 보고, 시간·요일·볼륨 같은 의미 검증은 서버 `validate()` 한 곳에 둡니다.
  - payload의 `confirm_copy` 키는 **지움**. 복사본 적용 확인은 main의 네이티브 대화상자만 할 수 있습니다([ADR-0002](0002-data-dir-and-safety-rules.md)).
- BrowserWindow: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`. `will-navigate`·`setWindowOpenHandler`·권한 요청은 모두 거부.
- CSP: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'none'; img-src 'self' data:` — renderer는 네트워크를 쓰지 않습니다.
- Electron Fuses: `RunAsNode` 끔, `EnableNodeOptionsEnvironmentVariable` 끔, `EnableNodeCliInspectArguments` 끔, `OnlyLoadAppFromAsar` 켬.

### 7. 신뢰 경계

- `--base`의 `jazz_settings.py`는 **사용자가 설치한 코드**이고, import하면 그 코드가 실행됩니다. 앱은 이 코드를 **`jazz.sh`와 같은 신뢰 수준**으로 취급합니다. launchd가 이미 같은 폴더의 `jazz.sh`를 매일 실행하므로, 이 파일을 바꿀 수 있는 사람은 이미 알람을 통해 코드를 실행할 수 있습니다.
- 변조된 설치본을 막는 것은 **범위 밖**입니다(개인 도구).
- 호환성 검사(종료 10)는 실수로 구버전에 붙는 것을 막는 장치이지 **보안 장치가 아닙니다**. `hasattr`만 보므로 속이기 쉽고, 검사 시점에는 이미 import가 끝나 모듈 코드가 실행된 뒤입니다.
- import 전 안전장치(2절 ②)도 같은 이유로 "설치본이 악의적인 경우"가 아니라 "**개발 중 실수로 실제 예약을 건드리는 경우**"를 막는 장치입니다.
- 같은 Mac의 다른 사용자는 임의 포트에도 접근할 수 있습니다. 브라우저 방식의 한계(README `:280`)와 같은 수준이며, 토큰은 실행할 때마다 바뀌고 stdout으로만 전달됩니다.
- **사람이 `sidecar.py --live`를 터미널에서 직접 실행하는 것은 범위 밖입니다**(2026-12-07 결정). 이는 `jazz_settings.py`를 터미널에서 직접 실행하는 것과 같은 신뢰 수준입니다. 이 ADR이 다루는 것은 앱(main의 `SidecarManager`)이 `--live`로 사이드카를 띄우는 경로뿐입니다. 종료 22를 기각한 이유(아래 표)도 이 전제에 기대고 있습니다.

## 기각한 대안

| 대안 | 기각 이유 |
|---|---|
| **(a) `jazz_settings.py`를 그대로 실행하고 `127.0.0.1:8765`에 접속** | 실행하면 브라우저가 열리고(`:520`, `:524`) 포트가 8765로 고정됩니다(`:14`). 토큰을 얻으려면 HTML을 받아 `__TOKEN__` 자리(`:436`)를 긁어야 하는데, HTML이 바뀌면 조용히 깨집니다. 브라우저 방식과 같은 포트를 두고 다투게 되고, 서버 소유권이 섞이는 문제(README `:85-88`)도 그대로 따라옵니다. |
| **(b) `child_process` + stdio JSON-RPC** | 포트가 없고 소유권이 분명하다는 장점이 있습니다. 하지만 Python 쪽에 새 프로토콜을 만들어야 하고, `H.route`(`:457-496`)의 검증·409·응답 형식을 다시 짜거나 감싸야 합니다. 그러면 HTTP 경로(브라우저·pywebview)와 JSON-RPC 경로가 같은 규칙을 **두 벌**로 유지하게 됩니다. 409 가드처럼 사고 대응으로 들어간 로직이 한쪽에만 들어가는 위험이 이 프로젝트에서 가장 비쌉니다. |
| 8765 서버 재사용 (브라우저 방식이 떠 있으면 붙기) | 위 (a)와 같은 토큰 긁기 문제와 소유권 문제(README `:85-88`). 감지 배너만 띄웁니다. |
| `j.AGENTS`·`j.PREFIX` 등을 덮어써서 sandbox 분리 | "유일한 예외"가 늘어납니다. 또 `AGENTS`를 덮어써도 `LIVE_DEFAULT`(`:27`)·`getpass` 등 import 시점 값이 여기저기 남습니다. 환경변수로 import 전에 분리하는 쪽이 한곳에서 검사할 수 있습니다([ADR-0002](0002-data-dir-and-safety-rules.md)). |
| `live`에서 `is_live`도 아니고 `--base`∈`live_dirs()`도 아니면 사이드카 종료 22 (M0 리뷰 5) | ① 지키려는 위험은 이미 409 가드가 막습니다. 복사본 base에서 적용하면 서버가 아무것도 바꾸기 전에 409를 내고(`:461-465`), 확인은 main 네이티브 대화상자만 할 수 있습니다. "설정만 저장"은 그 폴더의 `alarms.json`만 바꿉니다. ② 정당한 경우를 막습니다. 설치본을 다른 폴더로 옮기면 예약은 옛 폴더를 가리키는데, 이를 바로잡는 정상 경로가 "새 폴더에서 열고 확인 후 적용"입니다. 종료 22는 앱이 이 복구를 할 수 없게 만듭니다. ③ 위치 판정을 사이드카(`live_dirs()`)와 main 두 곳에서 하면 규칙이 어긋날 때 원인을 찾기 어렵습니다. 대신 main이 핸드셰이크의 `location`을 검증합니다(2절). 사람이 `sidecar.py --live`를 직접 실행하는 경우는 `jazz_settings.py` 직접 실행과 같은 수준이라 범위 밖입니다. |

## 결과

**좋은 점**
- 검증·롤백·409 가드·LOCK·토큰·Host 검사를 **한 벌의 코드로** 브라우저, pywebview, Electron이 함께 씁니다.
- 포트 충돌이 없고, 앱이 띄운 프로세스만 정리하므로 소유권이 분명합니다.
- "기존 Python 파일 0줄 변경"을 `git diff`로 증명할 수 있습니다. 포트폴리오에서 "레거시를 보존한 채 새 셸을 얹었다"는 주장의 증거가 됩니다.

**감수할 점**
- 새 Python 파일 1개(`sidecar.py`)와 그 테스트를 유지해야 합니다.
- `j.PORT` 런타임 덮어쓰기라는 회색지대(R2)가 남습니다. `jazz_settings.py`가 나중에 `PORT`를 import 시점에 다른 값으로 굳히도록 바뀌면 Host 검사가 깨지므로, `test_sidecar.py`가 이를 잡아야 합니다.
- import = 설치본 코드 실행이라는 신뢰 경계를 받아들입니다.
- 브라우저 방식(8765)과 앱이 동시에 적용하면 `LOCK`이 프로세스마다 따로라(`:31`) 경쟁이 생길 수 있습니다. 지금은 감지 배너와 앱 안 적용 직렬화로만 대응합니다.
- `/usr/bin/python3`가 없는 Mac(Command Line Tools 미설치)에서는 동작하지 않습니다. 온보딩에서 `xcode-select --install`을 안내합니다(Q2: Python 번들 안 함).

## 관련 이슈

- [#27](https://github.com/annkim7/autoplay-music/issues/27) — Electron + React(TypeScript) 데스크톱 앱 계획 (리뷰 🔴3 → 실행 순서·신뢰 경계, 정정 11 → LOCK 표현)
- [#24](https://github.com/annkim7/autoplay-music/issues/24) / [PR #25](https://github.com/annkim7/autoplay-music/pull/25) — 409 복사본 적용 가드 (이 ADR이 재사용하는 장치)
