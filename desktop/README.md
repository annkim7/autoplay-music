# Autoplay Jazz 데스크톱 앱 (`desktop/`)

Electron + React(TypeScript) 앱입니다. 기존 `jazz_settings.py`를 고치지 않고 사이드카로 감싸는 구조이며, 설계는 [ADR 목록](../docs/adr/README.md)과 [안전 규칙](../docs/desktop/safety-rules.md)에 있습니다. 지금은 **M4(편집·적용)** 단계입니다. 창에서 알람을 편집하고 저장(초안)·적용·재생 테스트·정지를 할 수 있습니다. 적용 확인(복사본 409·사라지는 예약)과 자동 백업은 main이 맡습니다(아래 "편집·적용 (M4)").

## 실행

```bash
cd desktop
nvm use          # Node 24 (.nvmrc)
npm ci
npm run dev      # 개발 창 (Electron 바이너리는 첫 실행 때 내려받음)
```

| 스크립트 | 하는 일 |
|---|---|
| `npm run dev` | electron-vite 개발 서버 + Electron 창 |
| `npm run build` | `out/`에 main·preload·renderer 빌드 |
| `npm run preview` | 빌드 결과(`out/`)로 창 실행. CSP가 켜진 상태로 확인할 때 |
| `npm run typecheck` | `tsc` (node용·web용 tsconfig 각각, strict) |
| `npm run lint` | ESLint (경고도 실패) |
| `npm test` | Vitest |

의존성 버전은 정확한 값으로 고정합니다(`.npmrc`의 `save-exact=true` + `package-lock.json`).

## 보안 기본값 (안전 규칙 S7·S23)

- BrowserWindow: `contextIsolation`·`sandbox` 켬, `nodeIntegration` 끔, `webSecurity` 켬 (`src/main/window.ts`, `test/window.test.ts`)
- 페이지 이동·새 창·`<webview>`·권한 요청은 모두 거부
- CSP(`src/shared/csp.ts`, ADR-0001 6절 원문): 빌드된 `index.html`에 meta 태그로 들어갑니다(주 경로). 개발 서버가 아닐 때는 응답 헤더로도 붙이지만, `file://`에서 이 훅이 불리는지는 아직 확인 전입니다(M4 E2E/M7). **개발 서버(`npm run dev`)에는 M3부터 개발 서버 전용 완화 CSP**가 응답 헤더로 붙습니다(아래 "M3"). CSP 확인은 `npm run build && npm run preview`로 하고, DevTools 콘솔에 CSP 경고가 0건인지 봅니다
- IPC는 발신 프레임이 앱 페이지일 때만 응답합니다. preload는 읽기 함수(M3)와 쓰기 함수 4개·초안 상태 함수(M4)만 노출합니다
- Electron Fuses 값은 `src/shared/fuses.ts`에 고정돼 있고, 바이너리에는 M6b 패키징부터 적용합니다(electron-builder `electronFuses`, 아래 "패키징")
- 자식 프로세스는 `src/main/proc.ts`의 `spawnChild()`로만 실행합니다(S7). 자세한 내용은 아래 "S7 lint의 범위"와 "사이드카 관리자 (M2b)"
- 개발 실행의 `userData`는 `desktop/.dev-home/userData`로 분리됩니다(gitignore)

## S7 lint의 범위

**lint는 실수 방지, 스파이 테스트가 우회 방지입니다.** 정적 분석은 런타임에 만든 값이나 `eslint-disable`을 완전히 막지 못하므로, 본 방어선은 `proc.test.ts › every spawn goes through spawnChild`(M2b, child_process를 `vi.mock`으로 감싸 호출 스택의 바로 위 프레임이 `proc.ts`인지 확인)입니다.

| 묶음 | 막는 것 | `proc.ts` |
|---|---|---|
| 자식 프로세스 | `child_process`·`node:child_process`의 정적·type·re-export·동적 `import()`·`require()`·`import = require()`·`process.getBuiltinModule()`, Electron `utilityProcess`(import, 멤버 접근, 구조 분해) | 허용 |
| 모듈 로딩 우회 | `createRequire`(`module`·`node:module`), `worker_threads`, `cluster`, 리터럴이 아닌 `import()`·`require()`·`getBuiltinModule()`, `process.binding`·`_linkedBinding`·`dlopen` | **적용** |

- `obj.name`과 `obj['name']`(계산된 멤버 접근)을 모두 잡습니다. 변수에 담은 간접 접근(`electron[k]`)은 못 잡습니다(M2b 스파이 테스트 몫).
- `src/`·`test/`·설정 파일에서 인라인 주석(`eslint-disable`, `/* eslint 규칙: "off" */`)으로 위 규칙을 끄면 테스트가 실패합니다. `test/lint.test.ts`가 `allowInlineConfig: false`로 실제 파일을 다시 lint합니다.
- `utilityProcess`는 막습니다(2026-12-07 승인, 현재 쓰는 곳 없음). 쓰게 되면 `proc.ts`에만 넣습니다.
- 규칙을 추가할 때는 어느 묶음인지 정하고(`eslint.config.mjs`의 `PROCESS_*`/`GENERAL_*`) lint 테스트 케이스를 같이 넣습니다.

## 테스트 env 격리 (S4)

안전 규칙 S4의 시점은 `M1(워크플로 grep·HOME 격리) · M2a(PATH 첫 항목 fakebin)`입니다(2026-12-07 승인).

- **M1:** `test/setup.ts`가 테스트마다 `HOME`을 임시 폴더로 바꾸고, `test/env.test.ts`가 이를 단언합니다. 워크플로에 실제 시스템 명령 이름이 없는지는 CI와 `workflows.test.ts`가 확인합니다.
- **M2a:** `test/setup.ts`가 PATH를 `desktop/dev/fakebin:/usr/bin:/bin`으로 바꾸고, `test/env.test.ts`가 첫 항목이 fakebin인지, 가짜로 바꿔야 하는 명령 3개가 PATH에서 fakebin 것이 먼저 찾아지는지 단언합니다(실행하지 않고 파일만 확인).

## 사이드카 (M2a)

`python/sidecar.py`가 기존 `jazz_settings.py`를 import해 **임의 포트**로 띄우고, 접속 정보를 stdout JSON 한 줄로 알립니다([ADR-0001](../docs/adr/0001-electron-python-communication.md)). Python 3.9 표준 라이브러리만 씁니다.

```bash
# 저장소 루트에서. sandbox 대상 폴더 준비(코드 파일 복사, 예제 데이터는 없을 때만)
/usr/bin/python3 desktop/dev/prepare_dev_home.py

# sandbox로 사이드카 수동 실행 (env는 ADR-0002 3절 표 그대로, 상속 없음). Ctrl+D(stdin EOF)로 종료
env -i HOME="$PWD/desktop/.dev-home" PATH="$PWD/desktop/dev/fakebin:/usr/bin:/bin" \
  LOGNAME=jazzdev USER=jazzdev LANG=en_US.UTF-8 \
  /usr/bin/python3 -I -B desktop/python/sidecar.py \
  --sandbox --fakebin "$PWD/desktop/dev/fakebin" --base "$PWD/desktop/.dev-home/scripts"
```

핸드셰이크 줄에는 토큰이 들어 있으므로 화면 녹화·로그에 남기지 마세요(S21).

| 항목 | 내용 |
|---|---|
| 인자 | `--sandbox --fakebin <dir> --base <dir>` 또는 `--live --base <dir>`, 선택 `--readonly`. `--sandbox`·`--live` 중 **정확히 하나** |
| 종료 코드 | `0` stdin EOF로 정상 종료 · `10` 구버전 설치본(`location`·`apply_confirmed`·`H` 등 없음) · `20` sandbox 안전장치 실패(import 전·후) · `21` 인자 오류(모드 없음, **둘 다 줌**, `--base` 없음, live에서 `--base`가 폴더 아님, sandbox에 `--fakebin` 없음, live에 `--fakebin` 있음, 모르는 인자·중복). sandbox에서 `--base`가 폴더 아님은 검사 3의 `20`(① 단계에서 실제 `~/scripts`를 stat하지 않으려고. M2b는 이를 사용 오류가 아니라 안전장치 실패로 표시) |
| import 전 검사 (sandbox) | HOME≠실제 홈(stat 전 문자열과 realpath, 대소문자 무시. `..` 있으면 거부), HOME이 실제 `~/scripts` 안이 아님(stat 전 문자열·대소문자 무시, 그다음 realpath), `launchctl`·`pmset`·`osascript`가 모두 `--fakebin` 안, **`--base`=`$HOME/scripts`이고 링크 아님**(옵션 B, 2026-12-08), `LOGNAME`·`USER`=`jazzdev`. HOME·`--fakebin`·찾은 명령은 realpath 기준. `--base`는 **문자열로 먼저** `$HOME/scripts`와 비교하고(끝의 `/`·`.`은 통과, `..`·대소문자 차이는 거부), 같을 때만 sandbox HOME과 `$HOME/scripts`를 `lstat`해 링크면 거부. 그다음 `$HOME/scripts` 트리 안의 심볼릭 링크(`jazz_settings.py`·`alarms/`·`*.tmp` 등)도 따라가지 않고 찾아 거부. HOME 위쪽 조상의 링크(`/var`→`/private/var`)는 보지 않음. 실제 홈은 `pwd`에서만 읽고 바꾸는 훅이 없음. **검사 3은 실제 `~/scripts`를 stat·lstat·realpath하지 않음**(HOME이 검사 2에 걸리면 검사 3을 건너뜀). 검사 2는 HOME 자체를 stat·realpath함. HOME을 실제 `~/scripts` 안의 경로로 주면 문자열로 먼저 거부해 접근하지 않고, 링크를 거쳐 그쪽을 가리키면 HOME의 realpath만 하고 검사 3은 건너뜀 |
| import 후 검사 (sandbox) | `j.AGENTS`가 HOME 아래, `j.PREFIX == "com.jazzdev.jazz."` |
| 핸드셰이크 | `{"port", "token", "base", "pid", "location", "mode", "readonly"}` 한 줄. 그 뒤 stdout에는 아무것도 쓰지 않음. 토큰은 stderr에 쓰지 않음 |
| `--readonly` | `ReadOnlyH(j.H)`가 경로·토큰과 상관없이 **모든 POST를 403**. GET은 그대로(S19②) |
| 포트 | 항상 `127.0.0.1:0`. 8765에 붙거나 그 포트를 쓰지 않음. `j.PORT`만 실제 포트로 덮어씀(유일한 예외 R2) |
| 수명 | stdin이 EOF가 되면 서버를 끄고 종료 0. **stdin을 `/dev/null`로 주면 바로 끝납니다**(main은 파이프로 연결해야 함) |

### 알려진 한계 (M2a 리뷰)

| # | 한계 | 남는 영향 | 막는 다른 겹 / 결정 |
|---|---|---|---|
| ~~1~~ | **닫힘 (옵션 B, 2026-12-08).** 실제 `~/scripts`가 심볼릭 링크(대상 X)여도 `--base=X`는 `$HOME/scripts`가 아니므로 검사 3에서 종료 20. 실제 `~/scripts`와 X에는 접근하지 않음 | — | `test_symlinked_real_scripts_closed` |
| ~~3~~ | **닫힘 (옵션 B, 2026-12-08).** sandbox에서 `$HOME/scripts`가 아닌 다른 설치 폴더를 `--base`로 주면 import 전 종료 20 | — | `test_other_install_dir_blocked_before_import`. M2b `SidecarManager`는 HOME과 `--base`를 같은 dev-home 문자열에서 만들어야 함(대소문자·`/private` 차이도 거부되므로) |
| 7 | 검사 3과 import 사이(및 그 뒤)에 `$HOME/scripts`나 그 안을 링크로 바꾸는 TOCTOU는 막지 않음. 하드 링크도 보지 않음 | 바꾼 링크가 실제 설치본을 가리키면 1과 같은 영향 | 위협 모델은 "개발 중 실수"(ADR-0001 7절)이고 `.dev-home`은 main 소유. import 직전 재검사는 창만 좁혀서 넣지 않음 |
| 1′ | `prepare_dev_home.check_target`도 실제 `~/scripts`를 문자열로만 비교(같은 비대칭) | CLI에는 대상을 고르는 옵션이 없어 코드에서 `prepare(dev_home=…)`로 부를 때만 해당 | — |
| 4 | stdin이 `/dev/null`이면 바로 종료 | 사이드카가 뜨자마자 꺼짐 | M2b가 stdin을 파이프로 연결해야 함 |
| 6 | 서버는 `j.HOST`가 아니라 리터럴 `127.0.0.1`에 바인드 | 설치본의 `HOST`가 바뀌어도 루프백 밖으로 열리지 않음. Host 검사는 `j.HOST`·`localhost`를 그대로 씀 | ADR-0001 1절(`(j.HOST, 0)`) 문구 갱신 제안 |

### 가짜 명령 `dev/fakebin/` (ADR-0002)

| 명령 | 동작 |
|---|---|
| `launchctl` | 기록만. `print`는 113(로드 안 됨), 나머지는 0 |
| `pmset` | 기록만. `repeat …`은 상태 파일에 저장, `-g sched`는 마지막 값을 실제 출력 형식(`wakepoweron at 7:55AM every day`, 일부 요일은 `Some days`)으로 돌려줌 |
| `osascript` | 기록만. 관리자 `do shell script "/usr/bin/pmset repeat …"`은 **실행하지 않고** 인자만 꺼내 가짜 `pmset`에 넘김. 다른 관리자 명령은 실패(1) |
| `caffeinate` | 기록만 하고 바로 0으로 끝남(M6 D8). jazz.sh 재생의 `caffeinate -i -w $$`가 실제 잠자기 방지를 걸지 않게 함. 사이드카 시작 검사(`FAKE_COMMANDS`)에도 들어 있음 |

- 기록 위치: `$JAZZ_FAKE_LOG`, 없으면 `desktop/.dev-home/calls.log`(fakebin 위치 기준, HOME과 무관). pmset 상태는 기록 파일 옆 `fake_pmset_repeat.txt`
- `tests/fakebin`(기존 bash 테스트용)은 재사용하지 않고 건드리지 않습니다

### `.dev-home` (S13)

`dev/prepare_dev_home.py`가 `jazz.sh`·`jazz_settings.py`·`jazz_settings.html`을 `desktop/.dev-home/scripts/`로 **복사**합니다. 심볼릭 링크는 쓰지 않고, 대상에 링크가 있으면 지운 뒤 실제 파일로 바꿉니다(링크를 따라가 원본을 덮어쓰지 않게). 실제 홈·실제 `~/scripts`가 대상이면 거부합니다. `alarms.json` 예제(아침·수면 재즈)는 없을 때만 쓰고, `--reset-data`로 덮어씁니다. `.dev-home/`은 gitignore 대상입니다.

`scripts/` 밖에는 아무것도 만들지 않습니다. `jazz.sh`는 #47부터 실행 기록을 `jazz.log`에만 남기고 Obsidian 볼트에는 쓰지 않으므로, 예전에 만들던 sandbox 볼트 로그 폴더(`.dev-home/Documents/…`)는 #55에서 만들지 않게 했습니다. 이미 만들어진 폴더는 지우지 않으니 필요 없으면 직접 지우세요(gitignore 대상).

### 테스트

```bash
/usr/bin/python3 -m unittest -v desktop/python/tests/test_sidecar.py   # 저장소 루트에서
```

- 사이드카는 매번 env를 처음부터 만들어 띄웁니다: 임시 HOME, `PATH=<fakebin>:/usr/bin:/bin`, `LOGNAME=USER=jazzdev`, 임시 `JAZZ_FAKE_LOG`
- 실제 HOME·PATH·사용자를 흉내 내는 우회 시도는 `--base`를 canary 스텁으로 줍니다. 가드가 고장 나 import까지 가도 스텁이 마커만 남기고 종료 99로 끝나므로 실제 LaunchAgents를 읽지 않습니다
- sandbox의 `--base`·canary·스텁은 모두 임시 HOME의 `$HOME/scripts`에 둡니다(검사 3)
- `--base`=실제 `~/scripts`는 서브프로세스로 돌리지 않고 `preflight()`를 임시 "실제 홈"으로 단위 테스트합니다. `os.stat`·`lstat`·`access`·`listdir`를 감싸 그 경로에 접근하지 않았음도 확인합니다
- 409 복사본은 임시 HOME의 `Library/LaunchAgents`에 **다른 임시 폴더의 `jazz.sh`**를 실행하는 plist를 둬서 만듭니다(`live_dirs()`가 그 폴더를 돌려줌). launchctl은 가짜만 거칩니다
- live 경로는 임시 폴더의 가짜 설치본으로만, 적용(POST) 없이 확인합니다
- CI: `desktop.yml`의 `sidecar-unittest` step(저장소 루트, fakebin을 PATH 맨 앞에)

개발 서버 전용 완화 CSP는 **M3**에서 넣었습니다(2026-12-07 승인, 아래 "M3").

## 사이드카 관리자 (M2b)

### 구조

| 파일 | 하는 일 |
|---|---|
| `src/main/proc.ts` | `envFor(mode, ctx)`·`spawnChild(mode, cmd, args, {ctx, stdio})`. **이 파일만** `child_process`를 씁니다(S7). env는 허용 키만 만들어 넘기고 `process.env`를 물려주지 않습니다(S8). 명령은 절대경로만, shell 없음, cwd는 env의 HOME. `live`는 `ctx.packaged`일 때만, `live-readonly`에서는 명령·인자 중 이름이 `jazz.sh`(대소문자 무시: macOS 기본 볼륨에서 `Jazz.sh`도 같은 파일)인 것이 있으면 거부(S19③). electron을 import하지 않습니다 |
| `src/main/safety.ts` | 순수 함수. `resolveMode()`(S5·S6), `buildSidecarLaunch()`(ADR-0002 3절 표의 인자와 env 재료), `expectedHandshakeMode()` |
| `src/main/sidecarManager.ts` | `SidecarManager`: 실행·핸드셰이크 검증·재시작·정지·POST 진행 표시. 시계·타이머·realpath·spawn 함수 주입 가능(기본값은 실제 시계와 `spawnChild`) |
| `src/main/index.ts` | 배선(M3에서 확장, 아래 "M3"): sandbox는 `.dev-home`·`dev/fakebin`, live 계열은 `liveLocation` 판정 값으로 사이드카를 띄우고 `before-quit`에서 정리 |

env 키(ADR-0002 3절): sandbox는 `HOME`·`PATH`·`LOGNAME`·`USER`·`LANG` 5개, 가짜 명령 기록 위치를 줄 때만 `JAZZ_FAKE_LOG`가 더해져 6개(sandbox 전용, live 계열에서 주면 예외). 표에 없는 키이므로 문서 반영을 제안해 두었습니다.

**HOME과 `--base`는 같은 문자열에서.** `buildSidecarLaunch('sandbox')`는 dev-home을 문자열로만 정규화(끝의 `/`·`.`·`//` 접기, 링크는 풀지 않음)한 값 `<H>` 하나로 `HOME=<H>`, `--base <H>/scripts`를 만듭니다. 한쪽만 realpath하면 `/private` 접두나 대소문자 차이로 사이드카 검사 3(옵션 B)이 종료 20을 냅니다.

### 모드 판정 (`resolveMode`)

| `app.isPackaged` | `JAZZ_DESKTOP_MODE` | 결과 |
|---|---|---|
| false | 없음·`sandbox` | `sandbox` (S5) |
| false | `live-readonly` | `live-readonly` |
| false | `live`·그 밖의 값 | **`sandbox`로 강제** (S6, 이유를 경고로 남김) |
| true | 없음·`live` | `live` |
| true | `live-readonly` | `live-readonly` |
| true | `sandbox`·그 밖의 값 | `live-readonly`로 낮춤 (배포본에는 fakebin·dev-home이 없음, S14) |

### 상태와 종료 코드

| 상태 | 뜻 |
|---|---|
| `idle` → `starting` | 띄움. stdout 첫 줄 핸드셰이크를 10초 기다림 |
| `ready` | 핸드셰이크 검증 통과. `connection`(port·base·pid·location, 토큰은 `authHeaders()`로만)을 씀 |
| `backoff` | 비정상 종료 뒤 재시작 대기(`retryInMs`). `diedDuringRequest`가 참이면 적용 중 사망 → 다시 뜬 뒤 dirty·launchd_broken 확인(M3: `appState.ts`가 붙잡아 두고 확인) |
| `stopping` → `stopped` | 정지 중 / 정지됨. POST 진행 중이면 `stopping`에서 끝나길 기다림 |
| `failed` | 재시작하지 않음. `reason`으로 구분 |

| 종료·실패 | `reason` | 재시작 | 표시 |
|---|---|---|---|
| 종료 10 | `old-install` | 안 함 | 설치본이 구버전 |
| 종료 20 | `safety-failed` | 안 함 | **sandbox 안전장치 실패**(사용 오류가 아님). `stderrTail`에 어느 검사인지. sandbox `--base`가 폴더가 아님(dev-home 미준비)도 여기 |
| 종료 21 | `usage` | 안 함 | 인자 오류(main의 버그) |
| 핸드셰이크 키 누락·타입 오류·모르는 키·JSON 아님·pid 불일치·mode/readonly 불일치 | `handshake-invalid` | 안 함 | 자식 정리 |
| 핸드셰이크 base 불일치 | `base-mismatch` | 안 함 | sandbox: 넘긴 `--base`의 realpath와 다름. live: main이 판정한 위치(주입)와 realpath로 다름(S16). `location.base`도 `base`와 같아야 함 |
| 핸드셰이크 10초 초과 | — | 백오프 | 실패 1회로 셈. 단 SIGTERM 뒤 코드 10·20·21로 끝나면 그 코드를 따름(재시작 없음) |
| 그 밖의 종료(0 포함, 정지 중이 아닐 때)·시그널 | — | 백오프 | |
| 5분 안에 5번 실패 | `crash-loop` | 안 함 | `retry()`로 사람이 다시 시도 |
| 실행 자체 실패(env·인자 준비 오류) | `spawn-error` | 안 함 | |

핸드셰이크 검증: 키 7개(`port`·`token`·`base`·`pid`·`location`·`mode`·`readonly`)가 모두 있고 그 밖의 키가 없음, 타입(`location`은 `base` 문자열·`live` 문자열 배열·`is_live` 불리언), `pid`=자식 pid, `mode`·`readonly`가 요청과 같음(live-readonly는 `mode: "live", readonly: true`).

### 백오프

| 규칙 | 값 |
|---|---|
| 대기 순서 | 연속 실패 1→1초, 2→2초, 3→4초, 4→8초, 5번째부터 30초 |
| 중지 | 최근 5분 안의 실패가 5번이 되면 `crash-loop`로 멈춤 |
| 단계 초기화 | 준비 상태로 **5분 이상** 버틴 뒤 죽으면 연속 실패 수를 0으로 |
| 결과 | 곧바로 계속 죽으면 1·2·4·8초 뒤 다시 띄우고 5번째에서 중지. 몇 분씩 돌다 죽으면 5분 창에 5번이 안 차서 30초 상한까지 감 |

### POST 진행 중 (S12)

- 호출자(M3 apiProxy)가 `const end = mgr.beginRequest()` → POST가 끝나면 `end()`(여러 번 불러도 한 번만 셈).
- 진행 중 `requestRestart()`(헬스체크 실패 등)는 **바쁨**으로 보고 `false`를 돌려주며 아무것도 하지 않습니다. 진행 중이 아니면 자식을 정리하고 실패 1회로 세어 백오프로 다시 띄웁니다.
- 진행 중 `stop()`은 끝날 때까지 미룹니다(`stopping`). `stop({ force: true })`는 앱 종료 확인에서 사람이 "강제 종료"를 고른 뒤에만 씁니다(M4, `quitGuard.ts`).
- 진행 중에 자식이 **실제로** 죽으면 막을 수 없으므로 `diedDuringRequest: true`로 표시하고 재시작합니다. 단, 정지를 미뤄 둔 상태였으면 재시작하지 않고 `stopped`로 끝냅니다.
- `end()`는 자기가 시작된 자식에만 적용됩니다. 죽은 자식 시절의 `end()`가 늦게 불려도 새 자식의 진행 중 표시를 줄이지 않습니다.
- **종료 불가 구간 (M4에서 닫음):** M3까지는 `/api/apply`가 관리자 암호 창에서 멈춰 있는 동안 앱이 종료되지 않았습니다. M4부터는 "적용 중입니다 — 그래도 종료할까요?"(기다리기 기본 / 강제 종료)를 묻고, 강제 종료를 고르면 `stop({ force: true })`로 빠져나갑니다. force로 끊으면 사이드카가 띄운 손자 프로세스(`osascript` 등)는 정리 대상이 아니라 남을 수 있습니다(앱이 띄운 자식만 정리하는 원칙).

### 정리 순서

1. stdin 닫기(사이드카는 EOF면 스스로 종료 0)
2. SIGTERM (자식이 살아 있을 때만: `exitCode`·`signalCode`가 모두 null)
3. 3초 뒤에도 살아 있으면 SIGKILL

신호는 이 관리자가 띄운 `ChildProcess`에만 보냅니다. pid·포트·프로세스 그룹으로 다른 프로세스를 찾지 않으므로 8765의 브라우저 방식 서버는 건드리지 않습니다. 정지 중의 종료는 크래시로 세지 않습니다.

### 토큰 (S21)

- 토큰은 `SidecarConnection`의 private 필드에만 있습니다. `toJSON`·`toString`·`inspect`는 토큰을 가리고, 꺼내는 길은 `authHeaders()` 하나입니다.
- 핸드셰이크 줄은 검증 후 바로 버리고 로그에 남기지 않습니다. `JSON.parse`의 원래 오류(입력 조각이 들어감)는 버리고 일반 메시지로 바꿉니다. 검증 오류 메시지에는 키 이름만 넣습니다.
- stderr는 줄 단위로 모은 뒤 토큰을 `[REDACTED]`로 가려 전달합니다(청크 경계에서 잘린 토큰도 가림). 핸드셰이크 뒤 stdout은 읽어 버립니다.
- **핸드셰이크 전 stderr는 로그로 바로 흘리지 않습니다.** 토큰을 아직 모르기 때문입니다. 자식별로 모아 두었다가 준비되면(또는 검증 실패·종료 때) 핸드셰이크 줄에서 본 토큰(검증에 실패한 줄의 토큰 포함)으로 가려 한꺼번에 내보냅니다. 핸드셰이크 없이 끝난 경우(종료 20 등)는 그 프로세스의 토큰이 이미 쓸모없으므로 그대로 내보냅니다.

### 테스트

| 파일 | 내용 |
|---|---|
| `test/proc.test.ts` | S8 env 정확히 일치, `/usr/bin/env`로 실제 자식 env가 `envFor`와 같음(부모에 표식 키를 넣어도), S19③, S7 스파이(`vi.mock('node:child_process')`로 모든 호출의 바로 위 프레임이 `proc.ts`), `src/`에서 `child_process` 언급은 `proc.ts`뿐 |
| `test/safety.test.ts` | S5·S6 env 조합 표, HOME·`--base` 같은 문자열 |
| `test/sidecarManager.test.ts` | 단위(가짜 자식 + 가짜 타이머): S9, 종료 10/20/21, 백오프 두 경우, 핸드셰이크 오류·시간 초과, POST 중 재시작·정지 미룸, SIGTERM→3초→SIGKILL. 통합: 임시 dev-home의 실제 sandbox 사이드카(고아 0, POST 중 재시작 없음), live는 임시 폴더의 가짜 사이드카 스크립트 |
| `test/sidecar.test.ts` | S21: 실제 사이드카 로그·상태·연결 객체를 모아 토큰 검색 0건, 깨진 JSON·stderr 가림 |
| `test/realSystemGuard.test.ts` | S1 ① 비교 함수(`test/helpers/realSystemGuard.ts`)를 임시 폴더로만 |
| `test/safetyDocs.test.ts` | safety-rules.md 표의 M2b 테스트 이름이 실제 테스트에 있는지 |

- 실제 사이드카 통합 테스트는 `prepare_dev_home.prepare(dev_home=<임시>)`를 `spawnChild`(sandbox)로 실행해 준비하고, 가짜 명령 기록은 임시 `JAZZ_FAKE_LOG`로 보냅니다.
- "POST 중 재시작 없음"은 **테스트 전용 fakebin 사본**에서 `osascript`만 3초 잔 뒤 원래 가짜 동작을 하게 바꿔 관리자 암호 창 대기를 흉내 냅니다. 레포 `dev/fakebin`은 바꾸지 않았습니다. 사본은 링크가 아니라 복사(링크면 사이드카 검사 1이 realpath로 레포 fakebin을 보고 종료 20).
- 고아 확인은 `process.kill(pid, 0)`으로 합니다(테스트 파일도 `child_process`를 쓸 수 없으므로 `ps`를 띄우지 않음).
- 테스트는 실제 `~/scripts`·`~/Library/LaunchAgents`를 열거나 stat하지 않고, 실제 launchd·전원·AppleScript 명령을 실행하지 않습니다(S4). live 경로는 실제 설치본 대신 핸드셰이크만 흉내 내는 임시 스크립트를 씁니다.

### S1 ① 가드 (배선 전)

`test/helpers/realSystemGuard.ts`의 `snapshot(roots)`·`diffSnapshots()`는 루트 경로를 주입받습니다(`*jazz*.plist` 목록·mtime, `alarms.json`, `state/` 하위). 실제 `~/Library/LaunchAgents`·`~/scripts`에 연결하는 Vitest `globalSetup`(`globalSetup › realSystemUntouched`)은 실제 경로를 stat하게 되므로 **아직 넣지 않았습니다**(남경 님 결정 사항).

## CI

`.github/workflows/desktop.yml`과 기존 `test.yml`은 **main push와 pull_request에서만** 돕니다(#52). PR 브랜치에 push해도 같은 커밋이 두 번 돌지 않고, main에 머지하면 머지 커밋으로 한 번 더 돕니다. PR이 없는 브랜치 push에서는 CI가 돌지 않으므로 필요하면 draft PR을 엽니다(draft도 `opened`·`synchronize`에서 돕니다).

`changes` job이 `.github/scripts/classify-changes.sh`로 바뀐 파일의 등급을 정합니다. 이름 변경은 옛 경로와 새 경로를 모두 보고, 판별할 수 없으면 `full`입니다.

| 등급 | 조건 | desktop.yml | test.yml |
|---|---|---|---|
| `docs` | `.md`(아래 예외 밖)와 `docs/images`의 이미지만 | `safety`만 | `test (ubuntu-latest)`만 |
| `docdata` | 위에 `docs/adr`·`docs/desktop`의 `.md`가 섞임(`test/csp.test.ts`·`test/safetyDocs.test.ts`가 읽음) | `safety` + `doc-tests`(ubuntu에서 문서를 읽는 테스트 3개) | `test (ubuntu-latest)`만 |
| `full` | 그 밖(`desktop/`·`.github/`·`tests/`·레거시 파일·스크립트 등) | `safety` + `desktop`(macOS 전체) | ubuntu + macOS |

- `safety`(ubuntu, 조건 없음): `legacy-unchanged`(기존 파일이 v4.0 `d48489a`와 같은지, `jazz.sh`·`tests/test_jazz.sh`는 #47 승인 해시·권한과 같은지, S2)와 워크플로·워크플로 스크립트에 실제 시스템 명령 이름이 없는지(S4)
- `desktop`(macOS): `sidecar-unittest`(저장소 루트에서 fakebin을 PATH 맨 앞에 두고 `test_sidecar.py` 실행, M2a, S10·S11·S13·S19②), typecheck·lint·test·build. **`main` push일 때만** 그 뒤에 `e2e-electron-binary`(Electron 실행 파일 복원)·`e2e`(Playwright, 브라우저 없음)·`e2e-artifacts`(실패할 때만 `test-results/`·`playwright-report/`, 7일) (M6, #57 D4=B)
- 게이트 `desktop-ok`·`test-ok`(`if: always()`): 건너뛴 job이 등급에 맞는지, 실패·취소가 없는지 확인. 나중에 브랜치 보호를 켜면 필수 체크는 `safety`·`desktop-ok`·`test-ok`만 지정합니다. 건너뛸 수 있는 `desktop`·`test (macos-latest)`를 필수로 두면 대기로 남거나 검증 없이 통과합니다
- `test/workflows.test.ts`가 트리거·job 배선·S2·S3·S4를, `test/classifyChanges.test.ts`가 판별 스크립트(임시 git 저장소, rename·삭제·공백·한글 경로)를 고정합니다

## 프록시·IPC·읽기 화면 (M3)

### 구조

| 파일 | 하는 일 |
|---|---|
| `src/main/apiProxy.ts` | main → 사이드카 HTTP. **작업 이름 허용 목록**(GET `config`·`status`·`ping`, POST `save`·`apply`·`test`·`stop`)만, 경로 문자열은 받지 않음(`GET /`는 토큰이 든 HTML이라 목록에 없음). 토큰은 `authHeaders()`로 POST에만. POST: `confirm_copy` 항상 제거(S15), `live-readonly`면 모두 거부(S19①), 적용 차단 판정이면 apply 거부(S16), `beginRequest()`/`end()`를 `finally`로 짝, **시간 제한 없음**. GET은 10초(`/api/status`가 안에서 `pmset -g sched`를 5초 제한으로 돌리므로). 409는 "확인 필요"(`needs-confirm`) 결과로만 돌려줌(재전송은 M4). 실패는 고정 문장으로 바꿔 포트·토큰·예외 원문을 넘기지 않음. 전송은 `node:http`(기본 시간 제한 없음) |
| `src/shared/schema.ts` | 응답 검증(zod 대신 의존성 없는 함수). 서버가 만드는 필드(`dirty`·`pmset_pending`·`launchd_broken`·`warning`·`location`)는 엄격, `alarms.json`에서 온 알람·모르는 키는 너그럽게(보기용 값으로 바꿔 담음). IPC 결과 타입(`ApiResult`)과 앱 상태 타입 |
| `src/main/liveLocation.ts` | `live_dirs()`(:182-195)와 같은 규칙의 **순수 함수** `decideLiveLocation(files, {home, realpath})`: 모든 `*.plist`의 `ProgramArguments`+`Program` 중 이름이 정확히 `jazz.sh`인 인자 → 부모 폴더(realpath) → 한 폴더 `single` / 없음 `none`(`~/scripts`) / 여럿 `mixed`(적용 차단). XML plist만 읽는 작은 파서. 바이너리·깨진 plist에 `jazz.sh`가 있으면 판정을 믿을 수 없으므로 적용 차단. 실제 폴더를 읽는 `readLaunchAgents(dir)`는 앱 런타임의 live 계열에서만 부름 |
| `src/main/fsGuard.ts` | main의 파일 쓰기 단일 관문(S20). 허용 루트(모드별 userData, 패키징 전 `.dev-home`, 임시 폴더)를 realpath로 맞춰 구분자 경계로 비교, `..`·상대경로·마지막 구성요소가 링크면 거부. 지금은 쓰는 곳이 없고 M4 자동 백업이 씀 |
| `src/main/health.ts` | 15초마다 `GET /api/ping`, 실패 = 죽음 → `requestRestart()`(POST 중이면 관리자가 바쁨으로 무시) |
| `src/main/appState.ts` | 화면 배너 재료: 모드, 사이드카 상태(포트·pid·토큰 없음), live 판정, **적용 중 사망 확인**(`diedDuringRequest`를 붙잡아 두었다가 다시 ready가 되면 `/api/config`의 `dirty`·`launchd_broken`을 확인. 둘 다 문제없으면 표시를 지우고, 확인 중 또 죽으면 세대 번호로 오래된 응답을 버림), 사이드카 `location.live`와 main 판정이 다르면 적용 차단 |
| `src/main/ipcHandlers.ts` | 읽기 채널 4개(`getVersion`·`getConfig`·`getStatus`·`getAppState`) 등록. 모든 핸들러가 먼저 발신 프레임 URL 확인 |
| `src/main/sidecarManager.ts` | `verifyReady` 옵션 추가: 핸드셰이크 뒤 `GET /api/ping`의 base가 같아야 `ready`(다르면 `base-mismatch`로 중지, 응답 없으면 백오프). 확인 전에는 `connection`·`beginRequest()`를 쓸 수 없음 |
| `src/main/launchPlan.ts` | live 계열 실행 계획 **순수 함수** `planLiveLaunch(mode, live, {home, user, exists, realpath, …})`(파일 존재 확인·realpath는 주입). single·none: 설치본(`jazz_settings.py`·`jazz.sh`)이 있으면 요청 모드 그대로, 없으면 띄우지 않고 이유 표시. **섞인 상태(mixed)는 설정을 보여 주려고 읽기 전용(`--live --readonly --base <기준 폴더>`)으로 띄우고**, `live`를 골랐어도 모드를 `live-readonly`로 낮춰 main 프록시도 모든 POST를 거부(사이드카 `--readonly` 403과 이중), 판정의 적용 차단도 유지. 기준 폴더 `pickMixedBase`: 설치본 두 파일이 다 있는 폴더 중 `<home>/scripts`(realpath) 우선, 아니면 이름순 첫 번째. 그런 폴더가 없으면 띄우지 않고 이유 표시. 판정의 `base`는 mixed에서 비워 두고 고른 폴더는 `shownBase`·`expectedLiveBase`로 따로 둠 |
| `src/main/index.ts` | `requestSingleInstanceLock()`, 모드별 계획(live 계열: 실제 LaunchAgents 판정 → `planLiveLaunch`), 프록시·앱 상태는 계획이 낸 실제 모드(`effectiveMode`)로, 낮춘 이유는 `modeNotice`. 헬스체크·IPC 배선, 세션 CSP는 `cspFor(devServerUrl)` |
| `src/preload/*` | `window.jazz`: `getVersion`·`getConfig`·`getStatus`·`getAppState`·`onAppState(cb)`(이벤트 객체는 넘기지 않고 해제 함수 반환) |
| `src/renderer/src/*` | 읽기 화면: 알람 표, pmset·launchd·로그, 배너(sandbox/읽기 전용, 사이드카 상태·`safety-failed` 원인, 섞인 상태(사이드카가 ready면 기준 폴더와 "보기만 가능·적용 차단", 실패·정지면 "띄우려 했으나 멈춤", 띄우는 중·재시도 중이면 "띄우는 중", 띄우지 않았으면 그 사실을 구분), 적용 중 사망, 복사본(`is_live` 거짓, 섞인 상태에서는 섞인 상태 배너로 대신함), 설정 파일 경고, dirty, pmset 미적용, 등록되지 않은 예약). 편집 없음 |

### 쓰기 IPC (M3에서는 막아 두었음)

M3에서는 쓰기 IPC를 노출하지 않았습니다. 적용은 409 → main 네이티브 확인(S15)·삭제 경고(S17)·자동 백업(S18)과 함께 들어와야 하고, IPC만 먼저 열면 확인 없는 쓰기 경로가 생기기 때문입니다. M4에서 이 셋과 함께 열었습니다(아래 "편집·적용 (M4)").

### 멈춘 POST와 암호 창 대기 (M4에서 구분 표시)

POST는 시간 제한이 없습니다(ADR-0001 5절·S12). M4는 이 상황을 **표시만** 하고 자동으로 끊지 않습니다. 클라이언트가 끊어도 사이드카의 작업은 LOCK 안에서 계속돼 상태만 어긋나기 때문입니다. 구분 방법은 아래 "편집·적용 (M4)"의 "진행 중 표시"에 있습니다. 사람이 확인한 뒤에만 강제 종료합니다.

### 개발 서버 CSP

`devRendererCsp(url)`은 빌드 CSP에서 두 가지만 풉니다: `script-src`에 `'unsafe-inline'`(React Refresh 프리앰블), `connect-src`에 `'self'`와 개발 서버 웹소켓 origin 하나. `'unsafe-eval'`·와일드카드는 없습니다. main이 개발 서버 응답 헤더로만 붙이고(`hardenSession(…, { csp: cspFor(devServerUrl) })`), 빌드 산출물 meta는 ADR 원문 그대로입니다(`bundle.test.ts`가 임시 빌드에서 확인). 실제 `npm run dev`에서 HMR이 이 CSP로 동작하는지는 **[가정, 사람이 확인]**입니다. 막히면 DevTools 콘솔의 CSP 위반 지시어를 이 함수에만 추가합니다.

### 테스트

| 파일 | 내용 |
|---|---|
| `test/apiProxy.test.ts` | S15 `strips confirm_copy from renderer`, S19① `live-readonly rejects all POST`, 허용 목록(`/`·`__proto__` 등 거부), POST 시간 제한 없음·GET 10초, begin/end 짝, 오류에 포트·토큰 없음, 409 → needs-confirm. **계약:** 임시 dev-home의 실제 sandbox 사이드카에 GET 3개 스키마 검증, save·apply(sandbox만), **복사본 base에서 renderer가 맞는 `confirm_copy`를 넣어도 409이고 `calls.log`에 launchctl 0줄**(임시 HOME의 LaunchAgents에 다른 임시 폴더 `jazz.sh` plist). `/api/test`·`/api/stop`은 `jazz.sh`를 `start_new_session`으로 띄워 정리 대상 밖이 되므로 계약 테스트에서 부르지 않음 |
| `test/liveLocation.test.ts` | S16 `mixed dirs block apply`(판정 → 프록시 apply 거부), single/none, `Program`·`~`·대소문자, 깨진·바이너리 plist, jazz.sh 링크, 임시 폴더 `readLaunchAgents`, 사이드카 목록 불일치 → 차단. 홈은 가짜 문자열이나 임시 폴더 |
| `test/launchPlan.test.ts` | 섞인 상태: `live` 요청 → `--live --readonly --base <기준 폴더>`·모드 `live-readonly`·핸드셰이크 기대 `live/readonly`, 기준 폴더 규칙(설치본 없는 폴더 제외·`<home>/scripts` 링크도 realpath로 우선·이름순), 어느 폴더에도 설치본이 없으면 안 띄움, 프록시가 apply 포함 모든 POST 거부(전송 0회)·적용 차단 이유 유지. **통합:** 임시 폴더의 가짜 live 사이드카(섞인 목록 보고)가 ready, 목록 일치/불일치. 임시 폴더만 씀 |
| `test/fsGuard.test.ts` | S20 `writes only under allowed roots`(밖·형제 이름·`..`·링크 탈출·끊어진 링크 거부), `/var`→`/private/var`, src/main의 fs 쓰기 경로는 `fsGuard.ts`뿐(소스 검사: `fs/promises` 전부·namespace/default import·쓰기 함수와 `promises` 이름 import·재내보내기·동적 `import()`·`require()`·`getBuiltinModule()`·쓰기 함수 맨 호출을 금지. 우회 사례마다 회귀 케이스와 대조군). 정적 검사라 변수에 담은 간접 접근은 원리상 못 잡으며, 리뷰로 보완 |
| `test/bundle.test.ts` | S22 `renderer has no token plumbing`: CI가 테스트를 빌드보다 먼저 돌리므로 **테스트가 직접** `electron-vite` `build()`로 임시 폴더에 빌드한 뒤 renderer·preload에서 `X-Token`·`127.0.0.1`·`localhost:<포트>`·`authHeaders`·`/api/…` 0건. 대조군: main 번들에서는 찾아짐. 로컬 `out/`이 있으면 그것도 검사. 빌드 meta CSP = ADR 원문 |
| `test/cspDev.test.ts` | 개발/빌드 CSP 분기, 완화 범위 고정 |
| `test/health.test.ts`·`appState.test.ts`·`ipcHandlers.test.ts`·`schema.test.ts` | 헬스체크, 적용 중 사망 확인, `verifyReady`, IPC 발신자 검증·읽기 채널만, 스키마·배너 |
| `test/lint.test.ts` | S22 보조: renderer에서 `fetch`·`XMLHttpRequest`·`WebSocket`·`EventSource`·`sendBeacon` 금지(ESLint) |

- 테스트는 실제 `~/Library/LaunchAgents`·`~/scripts`를 읽거나 stat하지 않습니다. live 판정은 문자열 픽스처와 임시 폴더만, 사이드카 계약은 sandbox(임시 HOME + fakebin + 임시 `JAZZ_FAKE_LOG`)만 씁니다.

## 편집·적용 (M4)

### 쓰기 흐름

```
renderer (편집 폼, window.jazz만)
  │  save(d) / apply(d) / testPlay(a) / testStop()        ← confirm_copy를 만들지 않음
  ▼
main ipcHandlers: 발신 프레임 URL 확인 · 인자 개수 확인
  ▼
main WriteFlow (writeFlow.ts)
  1. live-readonly(섞인 상태 포함) → 거부  /  적용 차단(S16) → apply 거부      ← 대화상자·백업보다 먼저
  2. payload 검증(schema.ts parseSettingsInput, 아는 키만 새 객체로)
  3. GET /api/config + /api/status (실패하면 중단)
  4. S17 사라지는 예약? ─ 있으면 네이티브 확인 ─ 취소 → 끝 (백업·POST 없음)
  5. S18 자동 백업 <userData>/backups/<시각>/ (FsGuard) ─ 실패 → 끝 (POST 없음)
  6. ApiProxy.post('apply')  ─ 200 → 완료(백업 경로 함께)
                              └ 409 needs_confirm → 네이티브 확인(base·live 경로)
                                   ├ 취소 → 5단계 백업 하나 삭제 → 끝 (재전송 없음)
                                   └ 확인 → 409의 location으로 confirm_copy를 붙여 한 번만 재전송
  ▼
사이드카(jazz_settings.py) — 검증·롤백·409 가드·LOCK은 그대로
```

### 구조

| 파일 | 하는 일 |
|---|---|
| `src/main/writeFlow.ts` | 위 1~6단계. 쓰기 작업은 한 번에 하나(`busy`). 확인 함수·백업은 주입 |
| `src/main/apiProxy.ts` | `post(op, payload, { confirmCopy })`: 409를 받으면 확인 뒤에만 서버가 준 `location`의 base·live로 `confirm_copy`를 붙여 **한 번** 재전송. 다시 409면 묻지 않고 `needs-confirm`. 대화상자 오류는 취소로 봄. `onPost` 관찰자로 진행 표시 |
| `src/main/vanishing.ts` | S17 순수 함수. **등록된 예약**(`/api/status`의 `agent` 라벨)과 새 설정이 등록할 라벨(`desired_agents`와 같은 규칙: 켜진 알람의 `.start`, 종료 시간이 있으면 `.stop`)을 비교. 삭제·끔·종료 시간 지움·예전 이름 예약을 구분. 초안(`/api/config`)과 비교하지 않는 이유: 지운 뒤 "저장(초안)"하고 적용하면 차이가 안 보임 |
| `src/main/backup.ts` | S18. `backupRoot()`(패키징 전에는 userData가 dev-home 아래가 아니면 예외), `BackupStore.create()`: `alarms.json`(복구용)·`config.json`·`status.json`(로그 제외)·`request.json`·**`pmset-sched.txt`**·**`launchagents/`(jazz plist 원문 바이트)**·**`launchagents.json`**(파일·라벨·담은 이유·크기)·`meta.json`(담은 항목 포함)·`README.txt`(복구 안내·공유 주의). ADR-0002 8절 기준. 설정·상태·pmset은 **API로 받은 값**(`pmset`은 `/api/status`의 pmset = 서버의 `pmset -g sched` 출력)이고, 실제 설치 폴더 파일을 읽어 복사하지 않음. plist는 main이 **사이드카와 같은 HOME의 LaunchAgents**를 `readLaunchAgentsStrict`(liveLocation.ts, 읽기 전용, 오류를 삼키지 않음)로 읽고 `selectJazzPlists`로 고름: Label이 `com.<user>.jazz.`로 시작하거나, 이름이 `jazz.sh`인 인자를 실행(`live_dirs()` 이름 규칙, 예전 라벨 포함)하거나, 읽지 못했지만 파일 이름이 접두사로 시작·원문에 `jazz.sh`가 있는 것. sandbox는 `.dev-home/Library/LaunchAgents`만 읽고(`confineTo: .dev-home`), 그 경로의 폴더나 plist가 **링크면 대상이 어디든 예외**(lstat만 해서 링크 대상은 stat조차 하지 않음). live는 launchd·`scan_agents`처럼 링크를 따라감. 크기(1MB)·종류(일반 파일)는 읽기 전에 stat으로 확인. **수집 실패(폴더 오류·plist 읽기 실패·일반 파일 아님·1MB 초과·sandbox 링크)면 백업 실패로 보고 적용하지 않음**(폴더가 없으면 예약 없음으로 빈 목록). **권한(2026-12-08 결정):** 백업 루트(`<userData>/backups`)·백업별 폴더·`launchagents/`는 0700, 그 안의 파일은 모두 0600(FsGuard mode + chmod). 루트의 조상(userData 등)은 건드리지 않고, 이미 있는 옛 루트(0755)는 create 때 0700으로 낮춤. 이미 있는 이전 백업 폴더는 다시 바꾸지 않음(루트 0700이 다른 계정의 접근을 막고, 매번 여러 폴더를 바꾸면 실패 지점만 늘어남). **잔여 위험:** 이 판단은 "루트가 0700"이라는 전제에 기댐 — 루트를 다른 곳으로 옮기거나 복사하거나 사람이 권한을 다시 느슨하게 하면, 권한 결정 이전에 만든 옛 백업(0755 폴더·0644 파일)의 내용이 드러날 수 있음. 권한 적용이 실패하면 쓰기 실패와 같이 만들던 폴더를 지우고 백업 실패(적용 안 함). **마스킹은 하지 않음**(홈 경로·환경변수 값 원문 그대로, 나중에 "내보내기" 기능을 만들 때 결정). 20개 보관(이름 규칙에 맞는 폴더만, 링크는 따라가지 않음). 쓰다 실패하면 만들던 폴더를 지우고 예외 |
| `src/main/fsGuard.ts` | `removeTree()` 추가: 허용 루트 **아래** 폴더만(루트 자체·링크·파일 거부). **권한(M4 백업):** `writeFile(p, d, { mode })`·`mkdir(p, { mode })`·`chmod(p, mode)`. mode를 주면 만들 때 mode + 명시적 `fchmod` 두 번(umask가 느슨해도, 이미 있던 0755·0644도 정확히 그 값). 파일은 `O_TRUNC` 없이 열어 **fchmod 먼저 → ftruncate → 쓰기**(새 내용은 권한을 좁힌 뒤에만). 권한 적용이 실패하면 이번에 새로 만든 파일·빈 폴더만 지우고 예외(있던 것은 그대로). 모두 `check()`(허용 루트·`..`·링크 거부)를 거친 뒤 `O_NOFOLLOW`로 열어 `fchmod`하므로 링크를 따라가지 않음. `mkdir`의 mode는 마지막 폴더에만(조상은 기본 권한). 특수 비트(0o777 밖) 거부. **mode를 주지 않으면 예전 그대로**(다른 호출자 회귀 없음) |
| `src/main/dialogs.ts` | 네이티브 대화상자 4개(복사본·사라지는 예약·적용 중 종료·미저장). 모두 기본(Enter)·취소(Esc) 버튼이 안전한 쪽. `showMessageBox` 주입 |
| `src/main/quitGuard.ts` | `QuitController`(종료)·`DraftGuard`(창 닫기). 아래 "종료" |
| `src/main/appState.ts` | `writes`(쓰기 버튼과 꺼진 이유), `pendingPost`(진행 중 POST·시작 시각·시작 뒤 마지막 ping), `lastBackup` |
| `src/main/health.ts` | `onResult` 콜백(ping 결과를 앱 상태로) |
| `src/shared/schema.ts` | 쓰기 payload 검증 `parseSettingsInput`·`parseAlarmInput`(모양·타입만. 시간·요일·볼륨 등 의미 검증은 서버 `validate()` 한 벌), 오류 종류 `cancelled`·`backup-failed`·`busy` |
| `src/renderer/src/draft.ts`·`App.tsx` | 편집 폼(추가·삭제·요일·깨우기 등), 저장(초안)·적용·행별 재생 테스트·재생 정지·변경 되돌리기. "초안: …"과 "적용됨/적용 안 됨: …"을 따로 표시. 쓰기 버튼은 `writes`에 따라 끄고 이유 표시 |

### 안전장치

| 규칙 | 구현 | 테스트 |
|---|---|---|
| S15 | renderer 값은 검증 단계와 프록시에서 두 번 지움. 409 → 네이티브 확인 → 서버 `location`으로 한 번 재전송 | `apiProxy.test.ts › adds confirm_copy only after native confirm`, `applySmoke.test.ts › smoke: 409 cancel changes nothing` |
| S17 | 등록된 예약 대비 사라지는 예약이 있으면 네이티브 확인. 취소 → 백업·POST 없음 | `vanishing.test.ts`, `applySmoke.test.ts › delete warning cancel` |
| S18 | 적용 직전 백업, 실패하면 적용 안 함. 20개. 패키징 전 dev-home 아래. **409 확인에서 취소하면(대화상자 오류 포함) 그 적용을 위해 만든 백업 하나만 지움**(2026-12-08 결정, `BackupStore.remove`: 이 루트 바로 아래·이름 규칙에 맞는 폴더만, FsGuard 경유). 지우지 못해도 결과는 "취소" 그대로이고 남은 폴더와 이유를 결과·로그에 남김. 확인 뒤 재전송·그 밖의 실패(400·네트워크·500)는 요청이 서버에 닿았거나 닿았을 수 있어 백업을 남김. 보관 개수 정리(prune)는 `create` 안에서 이미 끝나므로, 취소로 새 폴더를 지워도 그때 정리된 옛 백업은 돌아오지 않음(결정대로 "방금 만든 하나만" 지움) | `backup.test.ts › creates snapshot before apply` / `› keeps 20` / `› sandbox backups stay under dev-home` / `› remove: 이 루트 바로 아래의 백업 폴더 하나만 지움 (409 취소용), …`, `writeFlow.test.ts › 409 확인 취소 시 방금 만든 백업 삭제 (2026-12-08 결정)` 5건, `applySmoke.test.ts › smoke: 409 cancel changes nothing`(백업 0개) |
| S16·S19① | 섞인 상태 = 사이드카 `--readonly` + 프록시 `live-readonly`. 쓰기 흐름도 대화상자·백업 전에 거부, 폼 버튼은 꺼지고 이유 표시 | `writeFlow.test.ts`, `draft.test.ts`(쓰기 버튼), 기존 `live-readonly rejects all POST`·`mixed dirs block apply` |
| S12 | 아래 "종료" | `quitGuard.test.ts` |

### 종료와 창 닫기

- `before-quit`: ① 미저장 초안이 있으면 "버리고 닫을까요?"(취소하면 종료 취소, **사이드카는 멈추지 않음**) → ② **적용 세션** 중이면 "적용 중입니다 — 그래도 종료할까요?" — **기다리기(기본)**: 세션이 끝나길 기다린 뒤 `stop()`(POST가 남아 있으면 관리자가 끝날 때까지 미룸), 기다리는 동안 다시 종료하면 또 묻습니다 / **강제 종료**: `stop({ force: true })` → ③ 종료.
- **적용 세션 = `WriteFlow.running`**(Cursor M4 리뷰 1 반영): POST가 실제로 나가 있는 구간(`SidecarManager.busy`)만이 아니라 사라지는 예약 확인 대기·적용 전 백업·409 확인 대기까지 포함합니다. 종료 확인은 `mgr.busy || flow.running`으로 판단하고, 헬스체크도 이 동안 ping이 실패해도 재시작하지 않습니다(`isBusy`). 섞인 상태 규칙은 그대로입니다(읽기 전용이면 세션이 대화상자·백업 전에 거부되므로 세션이 열리지 않음).
- **네이티브 확인 대화상자가 떠 있는 동안의 Cmd+Q (sandbox 화면 확인, 2026-12-08):** macOS에서 409 복사본 확인·사라지는 예약(S17) 확인 대화상자가 떠 있는 동안 Cmd+Q는 **아무 반응 없이 보류**되고, 대화상자를 닫은 뒤에야 처리됩니다. 그때 위의 보통 종료 흐름이 돕니다: ① 미저장 초안이 있으면 "버리고 닫을까요?"(취소로 끝나면 폼 초안은 그대로 남으므로 보통 이것이 뜸) → ② 그때도 적용 세션이면(예: 대화상자에서 확인을 눌러 백업·POST가 이어지는 중) "적용 중입니다" → ③ 종료.
- **"적용 중입니다" 대화상자가 실제로 보이는 때:** POST가 진행 중일 때 Cmd+Q를 누르는 경우입니다. 예: live에서 관리자 암호 창(`osascript`, 앱의 네이티브 모달이 아님)을 기다리는 동안. 앱의 메뉴·키 입력이 막히지 않는 상태라 종료 요청이 바로 들어옵니다.
- 확인 대화상자 대기 중을 적용 세션으로 보는 코드(`quitGuard.ts`·`WriteFlow.running`)는 그대로 둡니다. 대화상자가 떠 있어도 Cmd+Q 말고 다른 경로(Dock의 "종료", 시스템 로그아웃·재시동, 다른 코드의 `app.quit()`)로 `before-quit`이 들어올 수 있어, 그때 확인 없이 사이드카를 멈추지 않게 하는 대비입니다.
- live-readonly(섞인 상태 포함)에서는 폼 입력 전체를 `<fieldset disabled>`로 읽기 전용으로 두고 미저장 상태도 보고하지 않습니다(저장할 수 없는 변경에 닫기 확인이 뜨지 않게, 리뷰 3). M3는 사이드카를 먼저 멈춘 뒤 다시 `app.quit()`했기 때문에, 그 뒤 종료가 취소되면 앱이 죽은 사이드카로 남을 수 있었습니다. 그래서 확인을 모두 앞으로 옮겼습니다.
- **닫기 전 미저장 확인은 renderer `beforeunload` 대신 IPC + main 네이티브 확인**으로 했습니다. Electron은 `beforeunload`에서 값을 돌려주면 대화상자 없이 닫기를 조용히 취소하므로, 결국 main(`will-prevent-unload`)에서 다시 처리해야 합니다. 또 renderer는 CSP·sandbox 아래에서 상태만 알리고, 확인은 S15·S17과 같은 방식(main 네이티브, 안전한 기본 버튼)으로 통일하는 편이 일관됩니다. renderer는 `setDraftDirty(boolean)`만 보내고, main의 `DraftGuard`가 창 `close`와 종료에서 묻습니다(macOS는 창을 닫아도 앱이 끝나지 않으므로 둘 다).

### 진행 중 표시 (멈춤 vs 암호 창 대기)

- 프록시가 POST를 보낼 때마다 `pendingPost`(작업·시작 시각)를 앱 상태에 올리고, 끝나면 내립니다.
- POST 중에도 사이드카 상태는 `ready`(바쁨)라 15초 헬스체크 ping(GET, LOCK 밖)이 계속됩니다. **시작 뒤의** ping 결과를 `lastPing`으로 붙입니다.
- 화면(3초 넘으면): ping 성공 → "응답 대기 중 (N초) — 설정 서버는 살아 있습니다. 관리자 암호 창이 떠 있으면 입력하거나 취소하세요", ping 실패 → "응답 없음 (N초) — 멈췄을 수 있습니다", 아직 결과 없음 → "진행 중 · 확인 중".
- 헬스체크와의 관계(테스트로 고정): POST 중 ping이 실패해도 `requestRestart()`는 바쁨으로 `false`(재시작·신호 없음), 앱이 요청을 끊지 않음, POST가 끝난 뒤의 실패는 원래대로 재시작. POST 밖의 적용 세션(확인 대화상자·백업 대기) 중에도 재시작 요청 자체를 하지 않음(`pendingPost.test.ts`).
- 진행 배너(`pendingPost`)는 POST가 나가 있는 구간만 보여 줍니다. 확인 대화상자 대기 중에는 그 대화상자가 화면에 떠 있으므로 따로 표시하지 않습니다.

### 409 취소 스모크 (Vitest 통합)

Playwright가 없으므로 `test/applySmoke.test.ts`가 **실제 sandbox 사이드카**(임시 dev-home + fakebin + 임시 `JAZZ_FAKE_LOG`)와 main 쪽 흐름(ApiProxy + WriteFlow + 가짜 대화상자 + 실제 BackupStore)을 돌립니다.
- `smoke: 409 cancel changes nothing`: 복사본 base(임시 HOME의 LaunchAgents에 다른 임시 폴더 `jazz.sh`) → 409 → 취소 → `calls.log`의 launchctl 0줄, `alarms.json` 바이트 그대로, `applied.json` 없음, **백업 0개**(첫 POST 전에 만든 백업을 취소 뒤 지움).
- `delete warning cancel`: 이미 등록된 예약(임시 HOME plist) 중 하나를 지우고 적용 → 경고 → 취소 → POST·백업·launchctl 모두 0.
- 확인: 백업 폴더가 생긴 뒤 409 → 확인 → 재전송, launchctl 기록은 모두 `com.jazzdev.jazz.*`, plist는 임시 HOME 안.
- `/api/test`·`/api/stop`은 `jazz.sh`를 정리 대상 밖으로 띄우므로 통합 테스트에서 부르지 않고 `writeFlow.test.ts`(가짜 프록시)로만 확인합니다.
- 실제 Electron 창을 띄우는 E2E(Playwright)는 M6에서 생겼습니다(아래 "E2E (M6, Playwright)"). PR 필수 스모크는 계속 이 Vitest 테스트입니다.

### 알려진 한계 (M4)

| 한계 | 영향 | 비고 |
|---|---|---|
| ping 주기가 15초 | 응답 대기/없음 구분이 최대 15초 늦음 | 표시 전용이라 헬스체크 주기를 그대로 씀 |
| 사라지는 예약 판정은 `/api/status`의 `agent` 텍스트 형식에 기댐 | 형식이 바뀌면 경고가 빠질 수 있음 | 기존 파일 0줄 변경 원칙 때문에 서버에 새 필드를 넣지 않음. `parseAgentLabels` 테스트로 형식 고정 |
| 저장(초안)에는 백업이 없음 | 저장 전 `alarms.json` 초안은 남지 않음 | S18은 "적용 전"만. 필요하면 결정 |
| 브라우저 방식(8765)과 동시 적용 | LOCK이 프로세스마다 따로 | ADR-0001 "감수할 점" 그대로 |
| 진짜 창에서의 동작(대화상자 모양, 창 닫기, Cmd+Q) | sandbox는 사람이 화면에서 확인함(2026-12-08 21:48–22:15). 네이티브 확인 대화상자 중 Cmd+Q는 대화상자가 닫힐 때까지 보류된 뒤 보통 종료 흐름(① 미저장 초안 → ② 그때도 적용 세션이면 "적용 중" → ③ 종료)으로 처리되는 것을 봄. "적용 중" 대화상자(POST 진행 중, 예: live 관리자 암호 창 대기)는 아직 화면에서 보지 못함 | live 암호 창 대기 중 종료는 M6 실기기 확인, 자동화는 M6 E2E |

## Tray (M5)

M5는 두 단계입니다. **1단계**는 결정과 무관한 순수 모듈, **2단계**는 남경 님 결정(Q-M5-1~5)에 따라 `index.ts`에 Tray·Dock·앱 설정·IPC `onTrayState`를 연결했습니다(#45).

### 1단계에서 만든 것

| 파일 | 하는 일 |
|---|---|
| `src/main/nextAlarm.ts` | `nextAlarm(alarms, now)` → 켜진 알람 중 `now` 이후 가장 가까운 "요일 + HH:MM". `formatNextAlarm()` → `화 08:00 아침 재즈` |
| `src/main/trayMenu.ts` | `buildTrayMenu(state)` → Electron 없이 순수 데이터 템플릿(`{id, label, enabled, type?, submenu?, action?}`) |
| `src/main/trayStop.ts` | `isValidStopId`(`^[a-z0-9_-]{1,32}$`), `stopAlarms(ids, deps)` → id마다 `spawnChild`로 `/bin/bash <대상>/jazz.sh stop <id>` |

- **nextAlarm 규칙:** 요일 문자 `MTWRFSU` = 월~일(`jazz.sh:180-182`). 같은 분은 이미 울린 것으로 보고 다음 주기로 넘깁니다. 벽시계 분으로 비교해 TZ·DST와 무관합니다. 잘못된 `start`·`days`는 건너뛰고, 동시각이면 입력 순서로 모두 담습니다(표시는 ` 외 N개`).
- **메뉴:** "다음 알람: … (적용됨)" / "적용된 알람 없음", dirty면 "⚠ 미적용 변경 있음", broken id마다 "⚠ 예약 누락: <id>"(누르면 설정 창). `live-readonly`는 재생·정지 비활성 + 이유, 사이드카 미준비는 재생만 비활성(정지 ②는 사이드카 없이 동작).
- **정지(S19·S24):** 잘못된 id는 실행하지 않고 결과에 `invalid`, `test`는 정지 ①(`/api/stop`) 몫이라 `skipped-test`, `live-readonly`는 spawn 0회(`refused-readonly`). 앞단 차단과 별개로 `spawnChild`의 jazz.sh 거부(S19③)도 그대로입니다.
- `jazz.sh`는 `alarms/<id>.conf`가 없으면 morning 외 id를 stop 전에 종료합니다(`jazz.sh:26-34`). 설정에서 지운 알람의 탭은 정지 ②로 닫히지 않습니다.

### 테스트

- `nextAlarm.test.ts`: 표 기반(같은 분 경계, 자정·연말 넘김, 요일 순환, 꺼짐, 잘못된 값, 동시각, 요일 문자 7개, DST 전환일 2건). now는 로컬 `Date` 생성자로 고정.
- `trayMenu.test.ts`: 인라인 스냅샷 7개(기본/dirty/broken/dirty+broken/알람 없음/live-readonly/사이드카 미준비). `[x]`는 비활성.
- `tray.test.ts`: `rejects invalid id`, `play/stop disabled in live-readonly`, `stop uses fakebin only`(sandbox 통합: 임시 dev-home의 `jazz.sh` 복사본을 실제 `spawnChild('sandbox')`로 정지. 모든 spawn의 PATH 첫 항목이 `dev/fakebin`이고 spawnChild를 거쳤는지 스파이로 확인, 가짜 osascript 기록은 24시간 안의 `.tab`이 있는 2개만).

### 결정 (2026-12-09, #45 "남경 님 결정")

| 질문 | 결정 | 구현 |
|---|---|---|
| Q-M5-1 적용된 값·열린 탭 | **B: API만** | 설치 폴더의 상태 파일을 읽지 않고 파일 감시도 없음. 다음 알람은 `/api/status`의 등록된 예약(`<PREFIX><id>.start` + `StartCalendarInterval`)과 `/api/config`의 이름. 정지 ② 대상은 등록된 예약 라벨의 id ∪ config id(`test` 제외), 24시간 판단은 `jazz.sh` |
| Q-M5-2 앱 설정 | **가: 3개, 모두 기본 꺼짐** | 로그인 시 자동 실행 · 창 없이 시작 · 메뉴 막대에 시각. userData의 `app-settings.json`(쓰기는 FsGuard, 0600) |
| Q-M5-3 아이콘 | **가: 코드로 만든 음표** | `trayIcon.ts`가 `zlib`으로 16·32px PNG를 만들고 템플릿 이미지로 씀(트레이 아이콘은 레포에 바이너리 없음. M7의 **앱 아이콘**은 별도로 `build/icon/`의 PNG·`.icns`를 커밋, 아래 "패키징") |
| Q-M5-4 적용 중 재생·정지 | **나: 대기 후 실행** | `trayActions.ts` (아래 규칙) |
| Q-M5-5 알람 0개 | **가: 저장·적용 비활성 + 이유** | 버튼 옆 "알람은 하나 이상 있어야 합니다"(main 검증 문구와 같은 상수). Tray의 "지금 재생"도 0개면 비활성 |

### 구조

```
index.ts ── Tray·Menu·nativeImage·powerMonitor·app.dock (Electron, 얇게)
   │  TrayViewPort / DockPort / LoginItemApi
   ▼
TrayController (trayController.ts) ── refresh(): GET /api/config + /api/status (기존 프록시)
   │   ├─ agentSchedule.ts  등록된 예약 → 적용된 알람·정지 대상 id (엄격한 repr 파서)
   │   ├─ nextAlarm.ts      다음 알람
   │   ├─ trayMenu.ts       메뉴 템플릿(순수) → trayElectron.ts → Menu.buildFromTemplate
   │   └─ trayActions.ts    재생·정지 대기열 → WriteFlow.testPlay/testStop(①) + trayStop.ts stopAlarms(②, spawnChild)
DockController (dock.ts) · AppSettingsStore (appSettings.ts) · loginItem.ts
```

- 재생 = `/api/test {alarm}`(지금 `/api/config` 값, 기존 쓰기 흐름), 정지 = ① `/api/stop` → ② 알람별 `jazz.sh stop <id>`(`spawnChild`, 대상 폴더는 확인된 사이드카 연결의 base).
- 정지 ② 대상은 누른 시점에 다시 받고, 받지 못하면 마지막 갱신 때 목록으로 정지하고 메뉴에 알립니다.
- **범위: `<PREFIX><id>.start|stop` 라벨만.** `/api/status`에 함께 나오는 예전 이름의 예약(`com.user.jazz` 등, `jazz.sh`를 실행하지만 PREFIX가 아님)은 다음 알람·정지 대상에서 뺍니다. agent 텍스트에는 라벨과 시각만 있고 실행 인자(어느 id인지)가 없어 id를 알 수 없고, 이런 예약은 M4 S17에서 "예전 이름의 예약(legacy)"으로 경고한 뒤 첫 적용 때 백업 후 지워지는 대상입니다(`vanishing.ts`). 그 사이 정지는 config id(보통 `morning` 포함)로 보완됩니다.
- "지금 재생" 목록은 `/api/config`(초안)의 읽을 수 있는 알람 전부(꺼진 알람 포함)입니다. 화면의 "재생 테스트"와 같은 의미(그 알람 값으로 지금 한 번 재생)라 적용·켜짐으로 거르지 않습니다.
- renderer: `onTrayState`로 "적용됨: 화 08:00 아침 재즈"(폼의 "초안"과 구분), 앱 설정 카드(체크박스 3개), 대기 동작·알림.

### 갱신 시점과 상주

- 갱신: 매 분 경계(`setTimeout`, 다음 분 0초 직후), `powerMonitor`의 `resume`·`unlock-screen`, 저장·적용 성공 직후, 사이드카 상태 변화. 겹친 갱신은 세대 번호로 마지막 것만 반영. 받기에 실패하면 마지막 값을 유지.
- 창을 모두 닫아도 앱은 Tray로 남고(macOS), **Tray가 실제로 만들어졌을 때만** 창이 0개면 Dock을 숨기고, 창을 열면 보입니다(판단은 창의 `closed`에서). "설정 열기"·두 번째 실행은 창을 만들거나 앞으로.
- "종료"는 기존 종료 흐름(미저장 확인 → 적용 중 확인, S12) 그대로. "창 없이 시작"이 켜져 있으면 시작할 때 창을 만들지 않습니다(Tray를 못 만들었으면 창을 만듦).

### 적용 중 대기 규칙 (Q-M5-4)

- 쓰기 세션(저장·적용·재생 테스트·정지, 관리자 암호 창 대기 포함) 중에 누르면 메뉴에 대기 이유 머리 줄과 대기 동작을 보이고, 세션이 끝나면 실행합니다. 정지 ①·② 모두 대기 후.
- 같은 동작을 여러 번 → 한 번. 재생 대기 뒤 정지 → 대기 재생은 버리고 정지만. 정지 대기 뒤 재생 → 정지 다음 재생.
- 적용이 실패·취소돼도 대기 동작은 실행(사람이 따로 누른 동작이고, 실패한 적용은 예약을 바꾸지 않았으므로 의미가 같음).
- 종료가 결정되면(미저장 확인 통과 직후, `QuitController.onQuitDecided`) 대기 동작은 버립니다. 종료가 취소되면 유지.
- live-readonly는 대기 없이 비활성(S19). 실행은 한 번에 하나, 세션 확인과 실행 시작은 같은 tick.
- **대기 문구(남경 님 결정 2026-12-09 19:51·20:09, `shared/tray.ts` `WAIT_PHRASE`)** — 메뉴 막대와 설정 창이 같은 표를 씁니다.

  | 경우 | 문구 |
  |---|---|
  | 적용 중(S17 확인·409 확인·백업·POST 포함) | ⏳ 적용이 끝나면 실행됩니다 |
  | 저장 중 | ⏳ 저장이 끝나면 실행됩니다 |
  | 재생 테스트 실행 중 | ⏳ 재생 테스트가 끝나면 실행됩니다 |
  | 앞선 Tray 동작(재생·정지)이 실행 중 | ⏳ 앞선 메뉴 막대 동작이 끝나면 실행됩니다 |
  | 무엇이 실행 중인지 모를 때(설정 창의 "재생 정지" 세션 등) | ⏳ 진행 중인 작업이 끝나면 실행됩니다 |

  세션 종류는 `WriteFlow.kind`(save·apply·test·stop)로 main이 추적합니다. 우선순위는 설정 창이 시작한 쓰기 세션(동시에 하나뿐) → 앞선 Tray 동작입니다. Tray 자신이 시작한 **재생 테스트** 세션은 "재생 테스트가 끝나면"으로 봅니다(남경 님 결정 22:24). 다만 `/api/test`는 `jazz.sh`를 띄우고 바로 응답하므로(`jazz_settings.py:491`) 이 세션은 아주 짧아 화면에서 보기 어렵습니다. Tray 자신이 시작한 **정지 ①** 세션은 그대로 "앞선 메뉴 막대 동작"으로 봅니다. 대기 동작이 여러 개여도 차례로 실행되므로 이유 머리 줄은 하나(지금 앞을 막고 있는 것)이고, 동작은 그 아래에 순서대로 보입니다. 대기열이 다음 동작으로 막 넘어가는 순간(막는 것이 없음)은 "앞선 메뉴 막대 동작"으로 봅니다.
- **결과 표시(3단계 b):** 동작이 끝나면(즉시·대기 뒤 모두) 메뉴와 설정 창에 `✓ HH:MM 정지 실행됨` / `✓ HH:MM 재생 실행됨: <이름>`(로컬 시각). 실패는 ⚠ 알림만. "실행됨"은 서버·`jazz.sh`가 실행을 끝냈다는 뜻까지입니다(`jazz.sh stop`은 탭 기록이 없어도 exit 0이라 "탭을 닫음"을 알 수 없음, 세부는 최근 로그). 정지에서 한 부분이라도 문제가 있으면(① 재생 테스트 탭 정지 실패, 예약 목록 재수신 실패, 알람별 정지 실패·설치 폴더 미확인) ✓ 없이 ⚠ 한 줄에 그 내용을 모아 보입니다(의도: 일부만 된 정지를 ✓로 보이지 않음). 이때도 `actionSeq`는 늘어 최근 로그는 다시 받습니다.
- **✓ 결과를 지우는 때(남경 님 결정 2026-12-10 10:14, 12-09 22:24 결정을 대체):** 설정 창을 "새로 열 때"만 지웁니다 — 창을 새로 만들 때(`createWindow`), 창이 이미 있어도 Tray "설정 열기"·두 번째 실행(`showSettingsWindow`, 둘이 같은 함수라 함께). 창의 `focus`(다른 앱에 갔다 돌아옴)로는 지우지 않습니다. 같은 상태(`done`)라 메뉴의 ✓ 줄과 설정 창의 "메뉴 막대: ✓ …"가 함께 사라집니다. ⚠ 실패 알림은 그대로 두고 다음 Tray 동작 때 지웁니다. 새 타이머는 없습니다.
- **최근 로그 다시 받기:** Tray 동작이 끝날 때마다 `onTrayState`의 `actionSeq`가 늘고, 설정 창이 `/api/status`만 다시 받습니다. 설정 창의 저장·적용이 취소·실패로 끝났을 때와 재생 테스트·재생 정지 뒤에도 상태만 다시 받습니다(초안은 그대로). 새 타이머·폴링은 없고, main은 설치 폴더 파일을 읽지 않습니다(B안).
- **3단계 a:** 등록된 시작 예약이 하나도 없어 "적용된 알람 없음"이면 메뉴의 "⚠ 미적용 변경 있음"을 따로 보이지 않습니다(첫 줄이 같은 뜻). 예약 상태를 아직 못 받았으면(불러오는 중) 예전대로 보입니다. 설정 창 배너는 그대로입니다.
- "재생 대기 뒤 정지 → 재생 버림"은 **아직 시작하지 않은** 재생에만 적용됩니다. 이미 실행 중인 재생(POST가 나간 뒤)은 취소하지 않고, 끝난 뒤 정지가 실행되므로 탭이 잠깐 열렸다 닫힐 수 있습니다(진행 중 취소는 WriteFlow·사이드카에 취소 계약이 없어 범위 밖).

### 로그인 항목 (모의)

- 실제 API는 `loginItem.ts`의 `RealLoginItemPort`만 부르고, **`app.isPackaged && mode === 'live'`일 때만** 만들어집니다. 그 밖(개발·sandbox·live-readonly·테스트·CI)은 `MemoryLoginItemPort`(메모리 기록만). 읽기 API는 쓰지 않습니다.
- 시작할 때 설정이 꺼져 있으면 호출 0회. 바뀔 때만 1회.
- ESLint `LOGIN_SYNTAX`가 로그인 항목 API 멤버 접근을 `loginItem.ts` 밖에서 막습니다(`lint.test.ts`). 실제 포트가 아니면(패키징 전, 또는 패키징된 앱이라도 live-readonly·섞인 상태) 설정 화면에 "이 실행에서는 실제 로그인 항목을 바꾸지 않습니다(패키징된 앱의 live 모드에서만 바꿉니다)"를 보여 줍니다. 모드는 사이드카·프록시와 같은 실제 모드(`plan.effectiveMode`)입니다.

### 2단계 테스트

`agentSchedule.test.ts`(repr 표 27행 + 매핑), `loginItem.test.ts`(모드×패키징 별 실제 호출 0/1회), `appSettings.test.ts`(기본값·깨진 파일·FsGuard·0600·엄격한 변경), `trayIcon.test.ts`(PNG 서명·크기·투명·결정적), `trayActions.test.ts`(대기 규칙), `trayController.test.ts`(적용된 값 기준·겹친 갱신·타이머·정지 ② 대상·Electron 템플릿 변환), `dock.test.ts`, `quitGuard.test.ts`(onQuitDecided), `ipcHandlers.test.ts`(새 채널·엄격 검증), `draftTray.test.ts`(0개 이유), `trayMenu.test.ts`(대기·알림·불러오는 중·0개 스냅샷).

### 3단계 테스트

`writeFlowKind.test.ts`(세션 종류·`waitReasonForSession`), `trayMenu.test.ts`(대기 이유 5가지·여러 대기·✓ 결과·a 스냅샷), `trayController.test.ts`(설정 창 세션별 이유, Tray 자신의 세션은 "앞선 메뉴 막대 동작", ✓ 결과·`actionSeq`, a), `trayActions.test.ts`(done·seq·executing), `draftTray.test.ts`(설정 창 대기 줄 5가지, 최근 로그 다시 받기 배선).

### 수동 확인 (남경 님 화면, sandbox)

1. `python3 dev/prepare_dev_home.py` 후 앱 실행 → 메뉴 막대에 음표(라이트/다크 둘 다), 메뉴에 "다음 알람: 불러오는 중" → 잠시 뒤 "적용된 알람 없음"(sandbox는 적용 전).
2. 설정 창에서 적용 → 메뉴가 "다음 알람: … (적용됨)"으로 바뀜. 폼만 고치고 저장하면 "⚠ 미적용 변경 있음".
3. 앱 설정의 "메뉴 막대에 시각 표시"를 켜면 음표 옆에 "08:00", 끄면 사라짐.
4. 창을 닫으면 Dock 아이콘이 사라지고 메뉴의 "설정 열기"로 다시 열면 Dock이 돌아옴. "종료"는 기존 확인 흐름.
5. 적용 중(확인 대화상자가 떠 있을 때) 정지를 누르면 "⏳ 적용이 끝나면 실행됩니다" → 대화상자를 닫은 뒤 실행되고 "✓ HH:MM 정지 실행됨", 설정 창 "최근 로그"에 `stop [...]` 줄. 증거는 `.dev-home/scripts/jazz.log`(탭 기록이 없으면 `jazz.sh`가 osascript를 부르지 않아 `calls.log`에는 남지 않음).
6. "창 없이 시작"을 켜고 다시 실행 → 창 없이 메뉴 막대만.

## 포스터 화면 (#65, 최종 디자인 P8·P10)

설정 창은 1440×900으로 설계한 한 장짜리 포스터이고, 처음 창은 그 80%인 1152×720으로 열립니다(창 크기에 맞춰 통째로 축소). 알람 하나를 크게 보여 주고, 아래 24시간 타임라인으로 다른 알람을 고릅니다. 결정은 [결정 기록 "#65 결정"](../docs/desktop/decisions.md).

| 디자인 요소 | 데이터·동작 |
|---|---|
| 제목 | 선택한 알람의 이름(눌러서 바로 고침) |
| start / end 큰 숫자 + ± | ± 한 번에 5분, 24시간을 넘으면 돎. 숫자를 누르면 직접 입력. end가 비면 "—"와 +(시작 + 30분) |
| ONE HOUR OF JAZZ | 끝 − 시작(자정을 넘기면 다음 날), 끝이 없으면 `JAZZ UNTIL STOPPED` |
| wake / THE MAC WAKES AT | 깨우기가 켜졌을 때만, 시작 − 미리 깨우기(분) |
| NOW · NEXT IN | 지금 시각 · 메뉴 막대와 같은 "적용된 예약" 기준 남은 시간 |
| 요일·검색어 | `days`·`query` |
| 지금 재생해 보기 / 적용 | 재생 테스트 / 예전 "저장하고 적용"(같은 확인 대화상자·자동 백업) |
| 타임라인 | 모든 알람 막대 + 지금 선, 막대를 누르면 그 알람 선택 |
| SETTINGS · 설정 | 오른쪽 설정 패널(#67, 탭 3개). **알람:** 저장·적용 알림 카드(지금 적용·되돌리기), 미리 깨우기 −/+, 알람 카드(이름·켜짐·볼륨·Mac 깨우기·재생 테스트·삭제), 알람 추가. **앱 설정:** 화면 모드(시스템·라이트·다크), 메뉴 막대 스위치 3개. **상태:** Mac 깨우기(pmset)·launchd 예약·최근 로그·실행 환경·버전·새로고침. 바닥: 재생 정지, ⌘S 저장(초안) |

- 배너·결과 문구는 포스터 위쪽 가운데, 초안 상태 배지는 적용 버튼 아래에 있습니다.
- 화면 모드는 설정 패널 › 앱 설정에서 고릅니다. 기본 "시스템"은 macOS 화면 모드를 따르고, 라이트·다크는 고정합니다(`nativeTheme.themeSource`, 다시 켜도 유지).
- 파일: `src/renderer/src/{Stage,Backdrop,SettingsPanel}.tsx`, `src/renderer/src/poster/*`, `src/renderer/src/panel/*`, 계산은 `draft.ts`·`statusView.ts`(테스트 `test/draft.test.ts`·`test/panel.test.ts`).
- 글꼴: Noto Sans KR · Outfit · Cormorant Garamond · Michroma(`@fontsource/*`, SIL Open Font License 1.1). 빌드할 때 `out/renderer/assets/`로 복사되어 오프라인에서도 보입니다. CSP에 `font-src`가 없어 `data:` 글꼴은 막히므로 `assetsInlineLimit: 0`입니다.
- 배경 이미지 `src/renderer/src/assets/smoke-{light,dark}.webp`: P8·P10 최종 배경 이미지(2880×1800, 연기·가로줄·필름 질감 포함)를 `cwebp -q 80`으로 변환. CSS로 위치를 옮기거나 질감을 덧그리지 않습니다.

## E2E (M6, Playwright)

패키징 전 앱(`out/` + node_modules의 Electron)을 테스트마다 임시 앱 루트에서 sandbox로 띄웁니다. 격리 방식·알려진 예외는 [안전 규칙 S4 "E2E 격리"](../docs/desktop/safety-rules.md#e2e-격리-s4-m6).

### 로컬 실행 (`desktop/`에서)

1. `npm run build` — E2E는 `out/`을 씁니다. 코드를 바꿨으면 다시 빌드하세요.
2. Electron 실행 파일이 없으면 복원합니다: `node node_modules/electron/install.js` (`npm ci`가 설치 스크립트를 건너뛰면 `node_modules/electron/dist`·`path.txt`가 없습니다. 테스트는 내려받지 않고 이유를 말한 뒤 실패합니다)
3. `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm run e2e` — 브라우저는 쓰지 않고 내려받지 않습니다(`npx playwright install`도 하지 않음).

- 시간: 11개 약 17초(로컬, 2026-12-16).
- `test-results/`·`playwright-report/`는 gitignore입니다.
- 실행 전후로 실제 홈 스냅숏을 비교하면 macOS가 갱신하는 아래 파일만 바뀌어야 합니다(앱 데이터 아님): `~/Library/Preferences/com.github.Electron.plist`, `~/Library/Caches/com.apple.storekitagent/Cache.db-shm`·`-wal`, `~/Library/Preferences/com.apple.amsengagementd.plist`, `~/Library/Preferences/com.apple.MenuBarAgent.plist`. `CFFIXED_USER_HOME`은 cfprefsd가 따르지 않아 쓰지 않습니다.

### 구성

| 파일 | 내용 |
|---|---|
| `e2e/helpers/tempApp.ts` | 임시 앱 루트 만들기·지우기(접두사·tmpdir 확인) |
| `e2e/helpers/fixtures.ts` | `test`: 테스트마다 임시 앱 루트, 실패해도 정리 |
| `e2e/helpers/app.ts` | env를 처음부터 만듦(`HOME`·`PATH`·`JAZZ_DESKTOP_MODE=sandbox`·`JAZZ_TEST_RUN=1`, 필요하면 `JAZZ_E2E_TRAY_HOOK=1`), 시작 전·앱 안 단언, 실행·종료 |
| `e2e/helpers/dialogStub.ts` | main에서 `dialog.showMessageBox`·`showErrorBox`를 스텁으로 바꾸고 호출 기록 |
| `e2e/helpers/trayHook.ts` | D3 테스트 훅(패키징 전 + sandbox + 플래그일 때만)으로 Tray 재생·정지 |
| `e2e/helpers/scenario.ts` | dev-home 픽스처(복사본·적용된 예약·broken·앱 설정), 신호로 푸는 osascript, UI 대기, CSP 수집 |
| `e2e/smoke.spec.ts` | 창이 열림 |
| `e2e/apply.spec.ts` | 1 `smoke: 409 cancel changes nothing`, 2 `delete warning cancel`, 3 409 확인 → 다시 전송·백업 |
| `e2e/dialogs.spec.ts` | 4 대화상자 계약 |
| `e2e/quit.spec.ts` | 5a 미저장 종료 취소, 5b 적용 중 종료 → 기다리기 |
| `e2e/display.spec.ts` | 6a `no CSP violations`·초안/적용됨 표시, 6b broken 배너 |
| `e2e/trayOnly.spec.ts` | 7 창 없이 시작 |
| `e2e/trayPlayStop.spec.ts` | 8 `stop uses fakebin only`: Tray 재생 → 정지 |

### CI

기존 `desktop` job(등급 `full`)의 step으로 **`main` push에서만** 돕니다(PR에서는 돌지 않음, 2026-12-16 #57 D4=B). 실패할 때만 `test-results/`·`playwright-report/`를 7일 보관합니다. PR 필수 스모크는 Vitest `applySmoke.test.ts`입니다.

## 패키징 (M6b·M7, 로컬 전용)

electron-builder 26.18.0(2026-12-17 승인)으로 **같은 Mac에서 쓰는 ad-hoc 서명 `.app`** 과 배포용 **`.dmg`**(M7, #62)를 만듭니다. Apple Silicon(arm64) 전용입니다(Q5). CI는 패키징하지 않습니다(워크플로 변경 없음).

```bash
# desktop/에서
npm run package          # electron-vite build → electron-builder (macOS arm64, 대상 dir)
npm run inspect:package  # 산출물 검사(읽기만). 실패하면 종료 코드 1
npm run package:dmg      # (M7) 같은 빌드 → dist/Autoplay-Jazz-<버전>-arm64.dmg
```

- 산출물: `dist/mac-arm64/Autoplay Jazz.app`, `dist/Autoplay-Jazz-5.0.0-arm64.dmg` (`dist/`는 gitignore)
- 앱 버전: `package.json`의 `version`(5.0.0, M7 D2). 앱 정보와 dmg 이름에 나옴
- 설정: `electron-builder.config.ts`
  - `appId` `com.annkim7.autoplayjazz`, ad-hoc 서명(`identity: '-'`), 공증 없음
  - `mac.target`은 `dir` 하나. dmg는 `package:dmg`의 `--mac dmg`가 고름(CLI 대상이 먼저 적용)
  - `dmg`(상수 `DMG`): 파일 이름 `Autoplay-Jazz-${version}-${arch}.${ext}`(공백 없음), 창 540×380에 앱과 `/Applications` 링크, `writeUpdateInfo: false`(자동 업데이트 없음)
  - 앱 아이콘 `mac.icon: 'build/icon/icon.icns'`(M7 D1). 원본은 남경 님이 준 `build/icon/icon-1024.png`(1024×1024)이고, `.icns`는 `sips`+`iconutil`로 만들어 **둘 다 커밋**합니다. 패키징 때 `Contents/Resources/icon.icns`로 복사되고 기본 `electron.icns`는 지워짐. 그림을 바꾸면 `.icns`를 다시 만들어 함께 커밋
  - asar 안에는 `out/**`·`package.json`만. electron-builder가 따로 넣는 production dependencies(react 등)는 `files` 맨 앞의 `'!**/*'`로 뺍니다(번들에 이미 포함, 이유는 설정 파일 `FILES` 주석. `bundle.test.ts`가 main·preload가 electron·node 내장 모듈만 require함을 확인)
  - `sidecar.py`는 asar 밖 `Contents/Resources/python/sidecar.py`(`extraResources`). 앱은 `src/main/appPaths.ts`로 이 위치를 찾음
  - Fuse 값은 `src/shared/fuses.ts`에서 가져옴(app-builder-lib이 서명 직전에 적용)
  - Electron은 `node_modules/electron/dist`를 복사(내려받지 않음). Electron 실행 파일이 없으면 위 E2E 절 2번처럼 복원
- 검사(`scripts/inspectPackage.ts`, 자식 프로세스 없음):
  - asar 안 최상위 `python/`·`dev/`·`e2e/`·`test/`·`tests/`·`src/` 0건, `fakebin`·`.dev-home`·`tests`·`__pycache__`·`node_modules` 0건, `out/`·`package.json` 밖 항목 0건, `out/main/index.js` 있음
  - `Resources/python`에는 `sidecar.py` 하나만
  - `Resources`에 `fakebin`·`.dev-home`·`tests`·`__pycache__` 0건
  - `Resources/icon.icns`(icns 형식) 있음, `electron.icns` 없음
- dmg 검사(M7): 마운트·해제는 사람이 합니다(TS에서 `hdiutil`을 부르지 않음, S7). 마운트 위치는 저장소 안(`dist/`)으로 둡니다.

  ```bash
  # desktop/에서
  hdiutil attach -readonly -nobrowse -mountpoint dist/dmg-mnt dist/Autoplay-Jazz-5.0.0-arm64.dmg
  npm run inspect:package -- --dmg-root dist/dmg-mnt
  plutil -p "dist/dmg-mnt/Autoplay Jazz.app/Contents/Info.plist"   # CFBundleIconFile = icon.icns, 버전 5.0.0
  hdiutil detach dist/dmg-mnt
  ```

  - 최상위에 `Autoplay Jazz.app`(폴더)과 `Applications`(링크, 대상 `/Applications`)가 있고, 그 밖에는 허용 숨김 항목(`DMG_ALLOWED_HIDDEN`)만. 앱에는 위 검사 전체를 돌림
  - 실기기 설치 확인은 [M6b 체크리스트 부록](../docs/desktop/m6b-device-checklist.md#부록-m7-dmg-설치-확인)
- 릴리스: `release-notes/create-releases.sh <v5.0 대상 커밋 40자>`가 dmg 하나를 v5.0 릴리스에 올립니다. 실행은 머지 뒤 남경 님이 별도 승인하고 직접 합니다([결정 기록 M7 D5](../docs/desktop/decisions.md#m7-결정-2026-12-18-62))
- 패키징된 앱은 아무 설정 없이 열면 **live**(실제 `~/scripts`)입니다. 실기기 확인은 [M6b 체크리스트](../docs/desktop/m6b-device-checklist.md) 순서대로 하고, 처음에는 `JAZZ_DESKTOP_MODE=live-readonly`로 터미널에서만 엽니다.
- 전후 스냅숏: `dev/m6b_snapshot.py`(사람이 실행, 해시·시각·크기만)
  - 테스트: `/usr/bin/python3 -m unittest -v desktop/dev/tests/test_m6b_snapshot.py`(저장소 루트, 임시 HOME·가짜 pmset)

### 빌드 때 worktree 밖에 생길 수 있는 것

- `npm`이 의존성 목록을 읽을 때 `~/.npm/_logs`에 로그를 남길 수 있습니다(npm 기본 동작).
- 서명 단계가 `security find-identity`로 키체인의 서명 인증서 **목록**을 조회합니다(ad-hoc이라 인증서는 쓰지 않음, 읽기만).
- 설정 파일(`.ts`)을 읽는 jiti가 변환 캐시를 `node_modules/.cache` 또는 임시 폴더에 둘 수 있습니다.
- 업데이트 알림(네트워크)은 `NO_UPDATE_NOTIFIER=1`로 끕니다(`package`·`package:dmg` 스크립트).
- **dmg 빌드(`package:dmg`)는 네트워크에서 dmgbuild 도구 묶음을 내려받습니다**(`dmg-builder@1.2.5`의 `dmgbuild-bundle-arm64-75c8a6c.tar.gz`, SHA-256 고정, M7 D8 허용). 캐시는 `ELECTRON_BUILDER_CACHE="$(pwd)/.builder-cache"`로 저장소 안 `desktop/.builder-cache/`(gitignore)에 둡니다. 이 변수는 절대경로여야 합니다(상대경로면 `~/Library/Caches/electron-builder`로 감). 출처·버전은 [결정 기록 M7](../docs/desktop/decisions.md#dmg-빌드-때-내려받는-것-d8)
- dmg를 만들고 마운트하는 동안 `hdiutil`이 시스템의 디스크 이미지 서비스를 씁니다(마운트 위치는 저장소 안).

## 다음 마일스톤

- **M5:** 남경 님 화면 확인(위 수동 확인), 리뷰 반영
- **M6:** M6a(Playwright E2E·CI·문서, 위 절)는 구현됨. M6b는 패키징(위 절)과 [실기기 체크리스트](../docs/desktop/m6b-device-checklist.md)
- **M7:** `.dmg`·앱 아이콘·버전 5.0.0·`release-notes/v5.0.md`·릴리스 스크립트(#62, 위 "패키징"). 남은 것은 실기기 설치 확인과 릴리스(남경 님)
- **최종 디자인(#65):** 포스터 화면(위 절). 그다음 M8 포트폴리오(#64)
- 전체 계획은 [결정 기록과 마일스톤](../docs/desktop/decisions.md)
