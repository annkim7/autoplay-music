# 데스크톱 앱 안전 규칙 체크리스트

Electron 데스크톱 앱(이슈 [#27](https://github.com/annkim7/autoplay-music/issues/27))을 구현하는 동안 **사람과 AI 모두** 지키는 규칙입니다. 목표는 하나입니다: **개발·테스트가 실제 알람(`~/scripts`, launchd, pmset, Brave)을 건드리지 않게 하는 것.** 2026-12-04에 개발용 복사본에서 적용해 실제 예약이 덮어쓰인 사고(#24)가 출발점입니다. 배경과 이유는 [ADR-0001](../adr/0001-electron-python-communication.md), [ADR-0002](../adr/0002-data-dir-and-safety-rules.md), [ADR-0003](../adr/0003-tray-play-stop.md)에 있습니다.

- 규칙마다 **검증 방법**과 **테스트 이름 후보**를 붙입니다. 체크 표시만으로 "완료"라고 하지 않기 위해서입니다([AI 협업 기록](../ai-collaboration.md) #9의 교훈).
- "시점"은 그 규칙을 자동 검사로 고정하는 마일스톤입니다. 그 전에는 리뷰와 사람이 확인합니다.
- 규칙을 바꾸거나 예외를 두려면 이 문서를 고치는 PR을 따로 열고 승인받습니다.

## A. 실제 시스템 보호

| # | 규칙 | 검증 방법 | 테스트 이름 후보 | 시점 |
|---|---|---|---|---|
| **S1** | 개발·테스트·자동화(사람의 셸, AI 에이전트, Vitest, E2E, CI)는 실제 `~/scripts`, `~/Library/LaunchAgents`, launchd(`launchctl`), `pmset`에 **쓰지 않는다**. `launchctl bootout`·`load`·`unload`·`bootstrap`도 금지. 실제 launchd **읽기**(`launchctl list`, `launchctl print`)는 사람과 AI 모두 테스트 러너 밖에서 할 수 있다(2026-12-07 결정). 같은 스냅샷의 `pmset -g sched`와 `stat`도 읽기 전용이므로 허용. 테스트 러너 안에서는 읽기도 하지 않는다(S4) | ① **자동(파일):** 전역 테스트 시작·종료 시 `~/Library/LaunchAgents/*jazz*.plist`의 **파일 목록과 mtime**, `~/scripts/alarms.json`, `~/scripts/state/`를 비교해 바뀌면 실패(새로 생기거나 지워진 plist도 잡음). 로컬에서만 의미가 있고, CI에는 해당 파일이 없어 그냥 통과. ② **로컬 한정(launchd 메모리·pmset):** 위험 표 2행처럼 디스크는 그대로 두고 launchd에 올라간 작업만 바꾸는 경우는 ①로 잡을 수 없음. 그래서 PR 작업 전후에 사람 또는 AI가 테스트 러너 **밖에서** 읽기 전용 스냅샷(아래 PR 템플릿)을 떠서 diff가 없음을 기록 | `globalSetup › realSystemUntouched` (①), PR 템플릿 "로컬 스냅샷" (②) | M2b |
| S1-예외 | ① 패키징된 앱의 `live` 모드가 Python API(`/api/apply` 등)를 거쳐 쓰는 것은 설계된 동작. ② M6 실기기 적용은 **백업 후 남경 님이 직접** 수행하고 plist·`pmset -g sched`를 전후 비교 기록. M6b는 알람 하나의 시각을 바꿔 적용 → 원래대로 되돌려 다시 적용(**2회**, 2026-12-17 결정 3). 스냅숏도 남경 님이 실행(`desktop/dev/m6b_snapshot.py`, 해시·시각·크기만) | M6 체크리스트 이슈, [M6b 체크리스트](m6b-device-checklist.md) | — | M6 |
| **S2** | 기존 파일 `jazz.sh`, `jazz_settings.py`, `jazz_settings.html`, `jazz_app.py`, `*.command`, `tests/`를 **바꾸지 않는다**. 예외는 ① 사이드카의 `j.PORT` 런타임 덮어쓰기(파일 변경 아님), ② #47에서 승인한 `jazz.sh`·`tests/test_jazz.sh`(볼트 노트 기록 제거, 2026-12-10 결정). ②의 두 파일은 승인된 내용 그대로여야 하며, 다시 바꾸려면 새 PR에서 승인받고 해시를 갱신한다 | CI(main push와 pull_request)의 ubuntu `safety` job에서 `git diff --exit-code d48489a -- jazz_settings.py jazz_settings.html jazz_app.py jazz_settings.command jazz_app.command tests/ ':(exclude)tests/test_jazz.sh'` (checkout은 `fetch-depth: 0`). 같은 step에서 `jazz.sh`·`tests/test_jazz.sh`는 `git hash-object`가 워크플로에 적힌 승인 해시와 같고 권한이 `100755`인지 확인하며, 다르면 기대값·실제값을 출력하고 실패. 이 job은 조건 없이 항상 돌며, 문서만 바뀐 변경에서도 실행. `workflows.test.ts`가 워크플로의 해시와 실제 파일을 로컬에서도 맞춰 봄 | CI step `legacy-unchanged` | M1 |
| **S3** | 기존 `test.yml`의 `test` job은 `steps:`와 ubuntu 항목을 그대로 둔다. 허용되는 변경은 다음뿐이다: `on:`을 `push: branches: [main]` + `pull_request`로 바꾸기, `needs: changes`, 매트릭스 `os`를 `changes` 출력으로 받기(문서 전용 docs·docdata 변경에서만 macOS 항목을 만들지 않음), `changes`·`test-ok` job과 `permissions: contents: read` 추가. `desktop` job은 **추가만** 한다 | `test/workflows.test.ts`가 `test` job의 `steps:` 원문·macOS 주석·`on:`을 고정. 그 밖의 `test.yml` 변경은 리뷰 | `workflows.test.ts › S3: test.yml의 test job steps와 macOS 주석은 원문 그대로` | M1 (#52 개정) |
| **S4** | CI와 로컬의 테스트 러너(Vitest, E2E, unittest)는 실제 `launchctl`·`pmset`·`osascript`를 **읽기 목적이라도** 실행하지 않는다(M6부터 jazz.sh 재생이 부르는 `caffeinate`도 fakebin의 가짜로만, D8). 모든 desktop 테스트는 sandbox 모드와 `desktop/dev/fakebin`으로만 돈다. Playwright E2E의 격리 방식과 알려진 예외는 아래 [E2E 격리](#e2e-격리-s4-m6) 절. ("실제 명령 호출 0회"는 grep으로 감사할 수 있다. `print`만 허용하면 인자 단위로 감사해야 한다) 이 금지는 테스트 러너와 CI에만 해당한다. AI 세션의 읽기 전용 `launchctl list`·`print`는 S1이 허용한다 | **M1:** 워크플로(`.github/workflows`)와 워크플로 스크립트(`.github/scripts`, #52)에서 명령 이름 검색 0건(검색어는 조각으로 조립). CI step은 ubuntu `safety` job에서 항상 돌고 grep 종료 코드 1(0건)만 통과(폴더가 없거나 읽기 실패인 2도 실패). `setupFiles`가 `HOME`을 임시 폴더로 바꾸고, 실제 홈이 아님을 단언. **M2a:** PATH 첫 항목이 `desktop/dev/fakebin`인지 단언. 테스트 실행 인자(spawn·exec 첫 인자)에 `/bin/launchctl`·`/usr/bin/pmset`·`/usr/bin/osascript` 절대경로 0건(`calls.log` 단언 속 문자열은 제외). **M6(E2E):** 모든 E2E가 공통 헬퍼로 시작 전·앱 안 단언(HOME·PATH 첫 항목·모드·`JAZZ_TEST_RUN`·userData·crashDumps·logs가 임시 앱 루트 안), 테스트 중 live 가드는 `testGuards.test.ts` 단위 테스트 | `setup › isolatedEnv`, `testGuards.test.ts`(결정 2·D3), E2E 헬퍼 `assertBeforeLaunch`·`assertInApp` | M1(워크플로 grep·HOME 격리) · M2a(PATH 첫 항목 fakebin) · M6(E2E 격리·live 가드) |

## B. 모드와 프로세스

| # | 규칙 | 검증 방법 | 테스트 이름 후보 | 시점 |
|---|---|---|---|---|
| **S5** | 개발 빌드(`!app.isPackaged`)의 기본 모드는 `sandbox` | 모드 판정 순수 함수 단위 테스트 | `safety.test.ts › defaults to sandbox when unpackaged` | M2b |
| **S6** | `live`는 `app.isPackaged === true`일 때만. 패키징 전에는 `JAZZ_DESKTOP_MODE=live`여도 `sandbox`로 강제. 패키징 전 허용 모드는 `sandbox`·`live-readonly` 둘뿐 | 단위 테스트 (env 조합 표) | `safety.test.ts › forces sandbox when env=live and unpackaged` | M2b |
| **S7** | main이 띄우는 **모든** 자식 프로세스는 `src/main/proc.ts`의 `spawnChild(mode, cmd, args)`로만 실행. 다른 파일에서 `child_process`·`node:child_process` import 금지 | ESLint `no-restricted-imports` (위반 시 lint 실패). Vitest에서 `child_process`를 스파이로 감싸 호출 출처 확인 | `npm run lint`, `proc.test.ts › every spawn goes through spawnChild` | M1(lint) · M2b(test) |
| **S8** | `spawnChild`는 `envFor(mode)`의 env만 명시적으로 넘기고 `process.env`를 물려주지 않는다. sandbox env = `HOME=<dev-home>`, `PATH=<fakebin>:/usr/bin:/bin`, `LOGNAME=USER=jazzdev`, `LANG` | 단위 테스트로 env 전체를 스냅샷 비교 | `proc.test.ts › envFor(sandbox) is exact`, `› does not inherit process.env` | M2b |
| **S9** | `mode=sandbox`이면 `--sandbox`가 빠진 사이드카 실행을 **예외로 거부** | 단위 테스트 | `sidecarManager.test.ts › rejects spawn without --sandbox` | M2b |
| **S10** | 사이드카는 import **전에** 안전장치(HOME≠실제 홈이고 HOME이 실제 `~/scripts` 안이 아님(대소문자 무시), 명령 4개(`launchctl`·`pmset`·`osascript`·`caffeinate`, `caffeinate`는 M6 D8로 추가)가 fakebin 안, **옵션 B**: sandbox `--base`=`$HOME/scripts`이고 `$HOME/scripts` 트리 안에 심볼릭 링크 없음, `LOGNAME`·`USER`=`jazzdev`)를, import **후에** `j.AGENTS`·`j.PREFIX`를 검사. 하나라도 어긋나면 종료 20 | unittest: ADR-0002 위험 시나리오 표의 우회 시도 4종이 모두 종료 20, 서버 미기동 | `test_sidecar.py › TestTripwire.test_real_home_real_path` / `test_fake_home_real_path` / `test_real_home_fake_path` / `test_real_logname` / `test_prefix_recheck_after_import` / `test_symlinked_real_scripts_closed` / `test_other_install_dir_blocked_before_import` / `test_file_symlink_inside_base_blocked` / `test_inner_symlinks_rejected_without_following` / `test_home_inside_real_scripts_rejected` / `test_home_case_variant_of_real_home_rejected` / `test_fakebin_without_caffeinate_real_one_on_path` / `test_fakebin_without_caffeinate_not_on_path` | M2a · M6(`caffeinate`) |
| **S11** | 모드 인자(`--sandbox`·`--live`)가 없으면 종료 21, 구버전 설치본이면 종료 10. 10·20·21은 재시작하지 않음 | unittest + Vitest | `test_sidecar.py › test_missing_mode_exits_21`, `› test_old_install_exits_10`, `sidecarManager.test.ts › no restart on exit 10/20/21` | M2a · M2b |
| **S12** | 적용(POST)이 진행 중이면 사이드카 재시작·SIGTERM 금지. 앱 종료 시 **앱이 띄운 자식 pid만** 정리(stdin 닫기 → SIGTERM → 3초 → SIGKILL). 8765의 외부 서버는 건드리지 않음. **적용 세션 전체**(사라지는 예약 확인·백업·409 확인 대기 포함, POST가 나가 있지 않은 구간)도 적용 중으로 보아, 종료 시 확인을 받고(강제 종료는 사람이 고른 뒤에만) 헬스체크 실패로 재시작하지 않음(M4) | Vitest 통합: 가짜 `osascript`가 `sleep 30`인 동안 재시작 없음. 종료 후 `process.kill(pid, 0)`로 고아 0 (테스트도 `child_process`를 쓸 수 없음, S7) | `sidecarManager.test.ts › no restart while POST in flight`, `› no orphans after quit` | M2b |
| **S13** | sandbox 대상 폴더(`desktop/.dev-home/scripts`)는 **복사본**. 심볼릭 링크 금지(`BASE`가 `resolve()`로 worktree가 됨). `.dev-home`은 gitignore | 준비 스크립트 테스트(실제 홈 거부 시 생성 없음, `dev_home` 아래에는 `scripts`만 만듦 포함) | `test_sidecar.py › TestDevHome` | M2a |
| **S14** | 배포 앱에 `dev/fakebin`·`.dev-home`이 들어가지 않는다 | `npx asar list` + `ls Contents/Resources`에서 0건. M6b부터 로컬 `npm run inspect:package`(`scripts/inspectPackage.ts`, @electron/asar API, 자식 프로세스 없음)가 같은 검사와 asar 안 `python/`·`dev/`·`e2e/`·`test/`·`src/` 0건, `Resources/python`에 `sidecar.py` 하나만을 확인. **M7부터** 같은 스크립트가 asar 최상위 `tests/`와 어느 깊이든 `tests`·`__pycache__`도 0건임을 보고, 배포용 `.dmg`는 사람이 `hdiutil attach -readonly -nobrowse -mountpoint <경로> <dmg>`로 마운트한 뒤 `npm run inspect:package -- --dmg-root <경로>`로 검사(최상위에 `Autoplay Jazz.app`과 `Applications` 링크(대상 `/Applications`), 허용 숨김 항목 밖 항목 0건, 그 안의 앱에 위 검사 전체) → `hdiutil detach`. dir 앱과 dmg 안 앱 모두 "결과: 통과"여야 함. 판정 로직은 `inspectPackage.test.ts`(임시 폴더 픽스처, 가짜 마운트 구조 포함). CI는 패키징하지 않음 | M7 패키징 검사, `inspectPackage.test.ts` | M6b(로컬 검사) · M7 |

## C. 적용 흐름 (12/4 재발 방지)

| # | 규칙 | 검증 방법 | 테스트 이름 후보 | 시점 |
|---|---|---|---|---|
| **S15** | renderer가 보낸 payload의 `confirm_copy`는 main이 **항상 제거**한다. 409를 받으면 main의 **네이티브 대화상자**(`dialog.showMessageBox`)에서 base·live 경로를 확인받은 뒤에만 main이 `confirm_copy`를 붙여 다시 보낸다 | 단위 테스트 + sandbox E2E(PR 필수 스모크): 복사본 base → 409 → 취소 → `calls.log`의 launchctl 0줄. PR 필수 스모크는 E2E 이름의 Vitest 통합 테스트(`applySmoke.test.ts`, 실제 sandbox 사이드카 + 가짜 대화상자). M6부터 같은 이름의 실제 창 Playwright E2E(`e2e/apply.spec.ts`, 대화상자는 main에서 스텁)도 있고 `main` push에서만 CI로 돎(2026-12-16 #57 D4) | `apiProxy.test.ts › strips confirm_copy from renderer`, `› adds confirm_copy only after native confirm`, E2E `smoke: 409 cancel changes nothing` | M3 · M4 · M6(Playwright) |
| **S16** | live 위치가 여러 폴더("섞인 상태")면 적용을 막는다. `live`에서 핸드셰이크의 `location.base`가 main의 판정과 다르면 사이드카를 멈춘다. `is_live`가 거짓이면 복사본 배너를 띄우고 409 → 네이티브 확인 흐름만 허용한다(사이드카 종료 22는 두지 않음, ADR-0001). 섞인 상태는 사이드카를 `--readonly`로 띄우고 main 프록시도 `live-readonly`로 낮춰 모든 POST를 막으며 이유를 배너로 보여 준다(2026-12-08) | plist 파싱 단위 테스트 + 핸드셰이크 검증 단위 테스트 | `liveLocation.test.ts › mixed dirs block apply`, `sidecarManager.test.ts › live handshake base mismatch stops sidecar` | M2b · M3 |
| **S17** | 적용 전, 사라지는 예약이 있으면 네이티브 확인을 받는다 | sandbox E2E: 알람 삭제 후 적용 → 경고 → 취소 → launchctl 0줄. PR 필수는 같은 이름의 Vitest 통합 테스트(`applySmoke.test.ts`). M6부터 실제 창 Playwright E2E(`e2e/apply.spec.ts`: POST·백업·바꾸는 명령 0)도 있고 `main` push에서만 CI로 돎 | E2E `delete warning cancel` | M4 · M6(Playwright) |
| **S18** | 적용 전 자동 백업(`~/Library/Application Support/Autoplay Jazz/backups/<시각>/`, 20개 보관). **백업 루트는 모드를 따른다**: 패키징 전에는 `app.setPath('userData', …)`로 `.dev-home` 아래로 분리해, sandbox 백업이 실제 백업 폴더에 섞이지 않게 한다. 복구는 안내만 하고 앱이 `launchctl`을 직접 실행하지 않는다. 409(복사본) 확인에서 취소하면(대화상자 오류 포함) 그 적용을 위해 만든 백업 하나만 지운다(2026-12-08 결정) | 백업 폴더 생성·보관 개수·루트 경로 단위 테스트 | `backup.test.ts › creates snapshot before apply`, `› keeps 20`, `› sandbox backups stay under dev-home` | M4 |
| **S19** | `live-readonly`에서는 세 겹으로 막는다: ① main 프록시가 `save`·`apply`·`test`·`stop`을 **모두 거부**, ② 사이드카 `--readonly`가 모든 POST를 403으로 거부(`ReadOnlyH`), ③ `spawnChild`가 `jazz.sh` 실행을 **거부**(Tray 재생·정지 비활성). ③의 이름 비교는 **대소문자를 무시**한다(macOS 기본 볼륨은 대소문자를 구분하지 않으므로 `Jazz.sh`·`JAZZ.SH`도 같은 파일). 실제 HOME·PATH라 정지만 해도 실제 `state/`·`jazz.log`·Brave 탭이 바뀌기 때문(Tray 정지는 대상 id마다 실행하므로 탭 기록이 없는 id도 `jazz.log`에 한 줄씩 남김(`jazz.sh:111-112`). `jazz.sh stop`의 Obsidian 볼트 로그 기록은 #47에서 뺐음). 참고: GET `/api/config`도 깨진 `alarms.json`의 이름을 바꿀 수 있음(기존 동작, ADR-0002 "감수할 점") | 단위 테스트 + unittest + 메뉴 템플릿 스냅샷 | `apiProxy.test.ts › live-readonly rejects all POST`, `test_sidecar.py › test_readonly_rejects_post`, `proc.test.ts › live-readonly refuses jazz.sh`, `tray.test.ts › play/stop disabled in live-readonly` | M2a · M3 · M5 |
| **S20** | 앱은 `~/scripts`의 파일을 **직접 쓰지 않는다**(설치·복사·업데이트 안 함). 바뀌는 것은 Python API를 거친 결과뿐 | main 코드의 fs 쓰기 경로가 모드별 `userData`(패키징 전에는 `.dev-home` 아래)·`.dev-home`·임시 폴더뿐인지 리뷰. 쓰기 함수를 한 모듈로 모으고 경로 단언 | `fsGuard.test.ts › writes only under allowed roots` | M3 |

## D. 토큰과 renderer

| # | 규칙 | 검증 방법 | 테스트 이름 후보 | 시점 |
|---|---|---|---|---|
| **S21** | 사이드카 토큰은 main 메모리에만. 핸드셰이크 줄과 토큰을 로그에 남기지 않는다 | 로그 캡처 후 토큰 문자열 검색 0건 | `sidecar.test.ts › token never logged` | M2b |
| **S22** | renderer 번들에 토큰·`X-Token`·Python 포트 접속 코드가 없다. renderer는 `contextBridge` 함수만 쓴다 | 테스트가 임시 폴더에 직접 빌드한 renderer·preload에서 `X-Token`·`127.0.0.1`·`authHeaders` 0건(CI가 테스트를 빌드보다 먼저 돌림) | `bundle.test.ts › renderer has no token plumbing` | M3 |
| **S23** | BrowserWindow 보안 기본값(`contextIsolation`, `sandbox`, `nodeIntegration: false`, 내비게이션·새 창·권한 요청 거부, CSP `connect-src 'none'`), Fuses 설정 | 설정 스냅샷 테스트, E2E에서 CSP 위반 0건(M6: `e2e/display.spec.ts`가 콘솔 메시지와 창 안 `securitypolicyviolation`을 모두 봄, `main` push CI) | `window.test.ts › secure defaults`, E2E `no CSP violations` | M1 · M6(Playwright) |

## E. Tray

| # | 규칙 | 검증 방법 | 테스트 이름 후보 | 시점 |
|---|---|---|---|---|
| **S24** | Tray 정지의 `jazz.sh stop <id>`도 `spawnChild()`로 실행하고, id는 `^[a-z0-9_-]{1,32}$`로 검증한다 | sandbox 통합(Vitest): 임시 dev-home에 `.tab` 픽스처(24시간 안 2개·지난 것 1개)와 conf를 만든 뒤 실제 `spawnChild('sandbox')`로 **정지만** 실행 → `fakebin/osascript` 기록 수가 기대값(2)과 같고, 모든 spawn이 `spawnChild`를 거치며 PATH 첫 항목이 `desktop/dev/fakebin`이라 **fakebin 밖 `osascript`는 0회**. 이름 열의 E2E `stop uses fakebin only`는 같은 이름의 Vitest 통합 테스트(`tray.test.ts`, 정지만)가 PR에서 계속 맡음. M6부터 재생까지 포함한 실제 창 Playwright E2E(`e2e/trayPlayStop.spec.ts`, D3 테스트 훅으로 Tray 재생 → 정지)도 있고 `main` push에서만 CI로 돎: 가짜 `caffeinate` 기록, 모든 명령 기록이 fakebin 가짜뿐, 띄운 jazz.sh가 모두 끝까지 실행됨(잠금·로그 기준. 끝난 start는 사이드카가 거두지 않아 앱 종료 때까지 좀비로 남을 수 있음) | `tray.test.ts › rejects invalid id`, E2E `stop uses fakebin only` | M5 · M6(Playwright) |

## 승인

- [x] 위 규칙 S1~S24를 승인합니다. — 남경 님 (날짜: 2026-12-07)
- 리뷰 반영으로 바뀐 S1, S4, S16, S19도 같은 날 승인했습니다.
- 같은 날 추가 결정: AI가 실제 launchd를 `launchctl list`와 `launchctl print`로 **읽기 전용** 확인할 수 있음. 쓰기와 `bootout`·`load`(및 `unload`·`bootstrap`)는 계속 금지. 사람이 `sidecar.py --live`를 직접 실행하는 것은 범위 밖([ADR-0001](../adr/0001-electron-python-communication.md#7-신뢰-경계), [결정 기록](decisions.md)).
- [x] S2·S3·S4 개정(#52: 문서만 바뀐 변경에서 macOS CI 건너뛰기, 트리거를 main push + pull_request로)을 승인합니다. — 남경 님 (날짜: 2026-12-15). 승인 전에는 이전 S3 문구를 기준으로 봅니다.
- [x] S4·S10·S15·S17·S23·S24 개정(#57 M6: E2E 격리·알려진 예외, 가짜 `caffeinate`, Playwright E2E는 `main` push에서만)을 승인합니다. — 남경 님 (날짜: 2026-12-16). 승인 전에는 이전 문구를 기준으로 봅니다.
- [ ] S14 개정(#62 M7: 검증 방법에 `tests`·`__pycache__` 금지와 dmg 마운트 검사 `--dmg-root` 추가, 규칙 문장 그대로)을 승인합니다. — 남경 님 (날짜: ____). 승인 전에는 이전 문구를 기준으로 봅니다.
- 승인 뒤 규칙을 바꾸면 아래 표에 바꾼 날짜와 PR 번호를 적습니다.

| 날짜 | 바뀐 규칙 | 내용 | PR |
|---|---|---|---|
| 2026-12-07 | S1, S4 | AI의 읽기 전용 `launchctl list`·`print` 허용. 쓰기·bootout·load는 금지. S4는 테스트 러너 금지 범위를 명확히 함 | #28 |
| 2026-12-07 | S4 | 시점을 `M1(워크플로 grep·HOME 격리) · M2a(PATH 첫 항목 fakebin)`으로 나눔 | #29 |
| 2026-12-08 | S10 | 조건을 옵션 B로 갱신: sandbox `--base`=`$HOME/scripts`·트리 안에 링크 없음, HOME이 실제 홈이나 실제 `~/scripts` 안이 아님(대소문자 무시) | #30 |
| 2026-12-08 | S16 | 섞인 상태는 사이드카를 `--readonly`로 띄우고 main 프록시도 `live-readonly`로 낮춰 모든 POST를 막고 배너로 이유 표시(적용 차단은 그대로). 이전: 사이드카를 띄우지 않음 | #36 |
| 2026-12-08 | S22 | 검증 방법을 "빌드 후 rg"에서 "테스트가 임시 폴더에 직접 빌드한 결과 검사"로 정정(테스트 이름·시점은 그대로) | #36 |
| 2026-12-08 | S12 | 적용 세션 전체(확인·백업·409 확인 대기)도 적용 중으로 보아 종료 확인·재시작 억제 | #44 |
| 2026-12-08 | S15, S17 | E2E 이름의 테스트를 M4에서는 Vitest 통합 테스트(`applySmoke.test.ts`)로 실행, Playwright E2E는 M6에서 CI 필수(테스트 이름은 그대로) | #44 |
| 2026-12-08 | S18 | 409 확인 취소 시 그 적용의 백업 하나만 삭제 | #44 |
| 2026-12-10 | S13 | 준비 스크립트가 sandbox 볼트 로그 폴더(빈 폴더)도 만들고 경로 중간 링크를 거부함을 규칙·검증 방법에 반영(구현은 #46, 테스트 이름 그대로) | 이슈 #48 |
| 2026-12-10 | S19 | 근거에 `jazz.sh stop`의 Obsidian 볼트 로그 기록과 sandbox에서의 기록 위치를 추가(규칙·테스트 그대로) | 이슈 #48 |
| 2026-12-10 | S24 | 검증 방법을 실제 테스트에 맞게 정정: "재생 → 정지"가 아니라 `.tab` 픽스처를 만든 뒤 정지만 실행. 재생 포함 E2E는 M6(테스트 이름 그대로) | 이슈 #48 |
| 2026-12-10 | S2 | 예외 ② 추가: `jazz.sh`·`tests/test_jazz.sh`는 d48489a 대신 #47 승인 blob 해시·권한 `100755`로 고정(나머지 기존 파일은 d48489a와 차이 0 그대로). 해시는 `.github/workflows/desktop.yml` 주석에 기록 | 이슈 #47 |
| 2026-12-15 | S2, S3, S4 | 트리거를 main push + pull_request로 한정(같은 커밋 이중 실행 방지). S2·S4 step을 macOS `desktop` job에서 항상 도는 ubuntu `safety` job으로 옮김. 문서 전용 변경은 macOS job·`test (macos-latest)`를 건너뜀(판별 `.github/scripts/classify-changes.sh`, 실패하면 실행). S3는 `test` job의 `steps:`·ubuntu 항목 보존과 허용 변경 목록으로 개정. S4 검색 범위에 `.github/scripts` 추가. 이전 S3: "기존 CI `test` job은 그대로 둔다. `desktop` job은 추가만 한다"(검증: `test.yml`의 `test:` 블록 변경 0줄, 리뷰) | 이슈 #52 |
| 2026-12-15 | S13 | 준비 스크립트가 sandbox 볼트 로그 폴더를 더 이상 만들지 않음(#47로 볼트 쓰기가 사라짐). 그 폴더 경로의 중간 링크 검사도 함께 제거. 규칙 칸은 2026-12-10 이전 문구로 되돌림. 실제 홈·실제 `~/scripts`·대상 링크 거부는 그대로. 검증 방법을 "`dev_home` 아래에는 `scripts`만 만듦"으로 갱신(테스트 이름 `TestDevHome` 그대로) | 이슈 #55 |
| 2026-12-15 | S19 | 근거에서 볼트 로그 기록 설명을 "#47에서 뺐음"으로 정리하고 `jazz.sh` 줄 번호를 현재 파일에 맞춤(규칙·테스트 그대로) | 이슈 #55 |
| 2026-12-16 | S4, S10, S15, S17, S23, S24 | M6 Playwright E2E. S4: E2E 격리 절 추가(env를 처음부터 만듦·`JAZZ_TEST_RUN`·임시 앱 루트·테스트 중 live 가드·패키징 전 crashDumps·logs), 알려진 예외 4곳과 배경 변화 정책, `CFFIXED_USER_HOME` 미사용, `caffeinate`도 가짜로만. S10: fakebin 검사 명령 3개 → 4개(`caffeinate`, D8). S15·S17·S23·S24: 같은 이름의 실제 창 Playwright E2E가 생김, `main` push에서만 CI(D4=B), PR 필수는 Vitest 그대로(테스트 이름 그대로). 이전 S15·S17 문구: "Playwright E2E는 M6에서 CI 필수" | 이슈 #57 |
| 2026-12-17 | S1-예외, S14 | M6b(남경 님 결정 3·5). S1-예외 ②: 실기기 적용 "1회" → 시각 변경 적용 + 되돌림 적용 **2회**, 스냅숏은 남경 님이 `desktop/dev/m6b_snapshot.py`로 실행. S14: 로컬 `npm run inspect:package` 검사를 M6b로 앞당김(시점 `M7` → `M6b(로컬 검사) · M7`, 테스트 `inspectPackage.test.ts`). 규칙 문장은 그대로. 이전 S1-예외 ②: "M6 실기기 적용 1회는 백업 후 남경 님이 직접 수행하고 plist·`pmset -g sched`를 전후 비교 기록" | 이슈 #60 |
| 2026-12-18 | S14 | M7(#62 D6). 검증 방법에 asar 최상위 `tests/`·어느 깊이든 `tests`·`__pycache__` 0건과, 배포용 `.dmg`를 읽기 전용으로 마운트해 `npm run inspect:package -- --dmg-root <경로>`로 최상위(앱·`Applications` 링크·허용 숨김 항목만)와 그 안의 앱을 검사하는 절차를 추가. 규칙 문장·테스트 이름·시점은 그대로. 이전 검증 방법은 "M6b부터 … `Resources/python`에 `sidecar.py` 하나만을 확인"까지 | 이슈 #62 |

---

## E2E 격리 (S4, M6)

Playwright E2E(`desktop/e2e/`, #57)는 패키징 전 앱(`out/` + node_modules의 Electron)을 sandbox에서만 띄웁니다. 패키징본은 Fuse(`EnableNodeCliInspectArguments: false`) 때문에 Playwright로 띄울 수 없습니다.

- **임시 앱 루트:** 테스트마다 임시 폴더(`autoplay-jazz-e2e-*`)에 `out/`·`python/sidecar.py`·`dev/fakebin`·`package.json`을 복사하고 dev-home을 준비해 그 폴더를 앱 경로로 띄웁니다. `.dev-home`·userData·백업·`calls.log`·단일 인스턴스 잠금이 모두 그 안에 생기고, 끝나면 지웁니다(`e2e/helpers/tempApp.ts`, `fixtures.ts`). 동시에 하나만(`workers: 1`).
- **env는 처음부터 만듭니다**(Playwright 기본값은 `process.env`): `HOME=<임시>/home`, `PATH=<임시 fakebin>:/usr/bin:/bin`, `JAZZ_DESKTOP_MODE=sandbox`, `JAZZ_TEST_RUN=1`, Tray 훅이 필요한 테스트만 `JAZZ_E2E_TRAY_HOOK=1`. 이 밖의 키는 없음을 실행 전에 단언하고, 앱 안에서도 같은 값·`npm_*` 상속 0·userData·crashDumps·logs가 임시 `.dev-home` 아래임을 단언합니다. Chromium이 로그인 키체인에 접근하지 않게 `--use-mock-keychain`을 줍니다.
- **테스트 중 live 가드(결정 2):** 패키징 전 + 테스트 표시(`JAZZ_TEST_RUN`·`VITEST`·`VITEST_WORKER_ID`·`TEST_WORKER_INDEX`·`NODE_ENV=test`) 또는 HOME≠계정 홈이면 live 계열을 sandbox로 강제하고, 실제 LaunchAgents를 읽기 직전에 다시 확인합니다(`src/main/testGuards.ts`). live 계열은 HOME이 아니라 계정 홈(passwd)을 쓰므로 HOME 교체만으로는 막히지 않기 때문입니다. 패키징된 앱에서는 아무것도 하지 않습니다.
- **D3 Tray 훅:** `JAZZ_E2E_TRAY_HOOK=1` **그리고** 패키징 전 **그리고** 모드 sandbox일 때만 main에 걸리고, 메뉴에 켜진 재생·정지만 실행합니다.
- **패키징 전 Chromium 부가 폴더(결정 3):** `crashDumps`·`logs`도 `userData`와 같은 시점(app ready·단일 인스턴스 잠금 전)에 `.dev-home` 아래로 둡니다(`src/main/devPaths.ts`). 패키징된 앱은 그대로입니다.
- **대화상자:** 네이티브 대화상자는 Playwright가 가로채지 못하므로 main에서 `dialog.showMessageBox`·`showErrorBox`를 스텁으로 바꾸고 호출을 기록합니다. 응답을 정하지 않은 대화상자는 취소 쪽을 고르고 실패로 기록합니다.
- **알려진 예외(2026-12-16):** E2E와 패키징 전 Electron 실행 때 macOS가 실제 계정 홈의 다음 파일을 갱신합니다. 앱 데이터가 아니고 앱이 쓰는 것이 아닙니다.
  - `~/Library/Preferences/com.github.Electron.plist` (cfprefsd, Electron 기본 도메인)
  - `~/Library/Caches/com.apple.storekitagent/Cache.db-shm`·`Cache.db-wal`
  - `~/Library/Preferences/com.apple.amsengagementd.plist`
  - `~/Library/Preferences/com.apple.MenuBarAgent.plist`
- **`CFFIXED_USER_HOME`은 쓰지 않습니다.** cfprefsd가 HOME이 아니라 계정 홈을 쓰고 이 변수도 따르지 않아 위 첫 항목을 막지 못했습니다(2026-12-16 확인).
- **배경 변화 정책(2026-12-16 20:41 결정):** 위 예외 밖의 실제 홈 경로는 E2E 실행마다 전후 스냅숏(이름·mtime·크기, `~/Library/LaunchAgents`·`~/scripts`는 해시)으로 감시합니다. 테스트 러너는 실제 홈을 읽지 않으므로(S4) 스냅숏은 러너 밖에서 뜹니다(S1 ②와 같은 방식). 관련 없는 다른 앱의 배경 변화는 기록만 합니다. LaunchAgents·`~/scripts`·`alarms.json`·`state/`의 변화는 예외 없이 위반입니다.
- **CI:** 기존 macOS `desktop` job(등급 `full`)에 step으로 넣고 `main` push에서만 돌립니다. 브라우저는 내려받지 않고(`PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`), 실패할 때만 결과를 7일 보관합니다(D4=B, [결정 기록](decisions.md)).

## 로컬 스냅샷 (S1 ②)

desktop PR 작업을 **시작하기 전과 끝낸 뒤**에 사람 또는 AI가 테스트 러너 밖에서 한 번씩 실행해 두 결과를 `diff`합니다. 읽기 전용 명령만 씁니다. 테스트 러너와 CI에서는 실행하지 않습니다(S4). AI는 아래 스냅샷에 적힌 `launchctl list`·`launchctl print`와 같은 스냅샷의 `pmset -g sched`·`stat`만 실행할 수 있습니다. `bootout`·`load`·`unload`·`bootstrap`과 쓰기 명령은 금지입니다(2026-12-07 결정). M0에서는 레포에 스크립트를 두지 않으므로, 아래 내용을 레포 밖 파일(예: `/tmp/jazz-snap.sh`)에 저장하고 `bash /tmp/jazz-snap.sh > /tmp/jazz-snap-before.txt`로 실행합니다. 작업 뒤에는 `after.txt`로 저장한 다음 `diff`합니다.

```bash
launchctl list | awk '$3 ~ /\.jazz\./ {print $3}' | sort | while read -r l; do
  echo "== $l"
  launchctl print "gui/$(id -u)/$l" | grep -E '^[[:space:]]*(program|path) = '
  launchctl print "gui/$(id -u)/$l" | sed -n '/arguments = {/,/}/p'
done
pmset -g sched
stat -f '%m %N' ~/Library/LaunchAgents/*jazz*.plist ~/scripts/alarms.json
```

- 라벨 목록에 `com.jazzdev.jazz.*`가 나타나도 위반입니다. sandbox 라벨이 실제 launchd에 올라갔다는 뜻입니다.
- `launchctl print`의 필드 이름(`program`, `arguments`, `path`)은 **읽기 전용 스냅샷으로 4개 작업 모두에서 확인했습니다**(2026-12-08).
- 결과 파일에는 실제 사용자 이름과 경로가 들어 있으므로 PR에는 "diff 없음"만 적고 파일은 올리지 않습니다.

## PR 체크리스트 템플릿

desktop PR 본문에 아래를 붙여 넣고 채웁니다. 해당 없는 항목은 지우지 말고 "해당 없음"이라고 적습니다.

```markdown
### 안전 규칙 확인 (docs/desktop/safety-rules.md)
- [ ] S1 실제 `~/scripts`·LaunchAgents·launchd·pmset을 바꾸지 않았음
      — 로컬 스냅샷(launchd 라벨·program·arguments, `pmset -g sched`, mtime) 작업 전후 diff 없음
- [ ] S2 기존 파일 무변경: `git diff --exit-code d48489a -- jazz_settings.py jazz_settings.html jazz_app.py jazz_settings.command jazz_app.command tests/ ':(exclude)tests/test_jazz.sh'` 통과, `git hash-object jazz.sh tests/test_jazz.sh`가 `desktop.yml`의 승인 해시와 같음
- [ ] S3 기존 CI `test` job의 `steps:`·ubuntu 항목 변경 없음(허용된 변경만, `npm test`의 `workflows.test.ts` 통과)
- [ ] S7 `child_process` 직접 import 없음 (`npm run lint` 통과)
- [ ] 이번 PR이 고정한 규칙 번호와 테스트 이름: S__ → `____`
- [ ] 새 [가정]이 있으면 ADR 또는 이 PR 본문에 적고, 확인할 마일스톤을 명시

### 테스트
- [ ] `bash tests/test_jazz.sh`
- [ ] `/usr/bin/python3 -m unittest tests/test_settings.py tests/test_app.py`
- [ ] (M1 이후) `cd desktop && npm run typecheck && npm run lint && npm test && npm run build`
- [ ] (M2a 이후) `/usr/bin/python3 -m unittest -v desktop/python/tests/test_sidecar.py`
- [ ] (M4 이후) E2E 스모크: 409 취소 → `calls.log`의 launchctl 0줄
- [ ] (M6 이후, 로컬) `cd desktop && npm run build && npm run e2e` — 실행 전후 실제 홈 스냅숏 diff는 알려진 예외만(S4 "E2E 격리")

### 리뷰
- [ ] 🤖 Claude 구현 → 🔍 Cursor 리뷰 → 🤖 반영·반론 댓글
- [ ] 실기기에서 사람이 확인해야 하는 항목 (없으면 "없음"):
```
