# 데스크톱 앱 결정 기록과 마일스톤

이슈 [#27](https://github.com/annkim7/autoplay-music/issues/27)(Electron + React(TypeScript) 데스크톱 앱)의 열린 질문 Q1~Q9의 상태와 마일스톤을 한곳에 모읍니다. 설계 결정의 이유는 [ADR 목록](../adr/README.md)에, 구현 중 지키는 규칙은 [안전 규칙 체크리스트](safety-rules.md)에 있습니다.

## 상태 표기

| 상태 | 뜻 |
|---|---|
| **결정** | 남경 님이 승인함. 결정일을 적음 |
| **기본안(미결정)** | 계획의 기본 제안대로 진행하지만 아직 승인받지 않음. 해당 마일스톤 전에 다시 확인 |
| **미결정** | 기본안도 없음 |

## 열린 질문 Q1~Q9

| # | 질문 | 상태 | 내용 | 결정일 | 다시 볼 시점 |
|---|---|---|---|---|---|
| **Q1** | Apple Developer Program(연 99달러) 구매 | **결정 (보류)** | 구매를 보류합니다. **v5.0은 같은 Mac에서 쓰는 데모용 ad-hoc 서명 빌드**입니다. 외부 심사자는 설치하지 않고 README의 스크린샷·GIF·데모 영상으로 확인합니다. 공증·자동 업데이트·외부 배포는 M9(선택)에서 다룹니다 | 2026-12-07 | M9 |
| **Q2** | Python을 앱에 번들할까 | **결정** | Python을 **번들하지 않습니다**. 앱은 시스템 Python **`/usr/bin/python3` 3.9.6 [확인]**을 사용합니다. 없으면 `xcode-select --install`을 안내합니다 | 2026-12-08 | — |
| **Q3** | pywebview 앱(`jazz_app.py`) 정리 시점 | **결정** | README에 **"구 방식 (v4.0 pywebview)"**으로 표시만 하고 파일은 둡니다. 삭제 여부는 M9/v5.1에서 판단(#64 D6) | 2026-12-20 | M9 |
| **Q4** | 로그인 시 자동 실행, Tray 전용 모드 | **결정** | 앱 설정 3개(로그인 시 자동 실행, 창 없이 시작, 메뉴 막대에 다음 알람 시각 표시)로 제공하고 **모두 기본 꺼짐**. 로그인 항목은 패키징된 앱의 `live`에서만 실제로 바꾸고 그 밖에서는 메모리에만 기록(#45 Q-M5-2, [ADR-0003](../adr/0003-tray-play-stop.md) 5절) | 2026-12-09 | M6(실제 로그인 항목 확인) |
| **Q5** | universal(x64 포함) 빌드 | **결정** | **Apple Silicon(arm64) 전용.** universal·인텔 빌드는 만들지 않습니다(사용 기기 arm64 **[확인]**, #62 D3) | 2026-12-18 | — |
| Q6 | 포트폴리오용으로 레포 공개 | 기본안(미결정) | 공개 전 개인 경로·로그 잔여 점검을 한 뒤 결정. M8에서 점검 결과만 [#64](https://github.com/annkim7/autoplay-music/issues/64)에 남기고, 공개 여부(커밋 작성자 이메일 처리 포함)는 따로 정함(#64 D7) | — | M8 이후 |
| **Q7** | 앱 이름과 번들 ID | **결정** | 앱 이름 **"Autoplay Jazz"**, 번들 ID **`com.annkim7.autoplayjazz`** | 2026-12-07 | — |
| **Q8** | 적용 전 백업 위치 | **결정** | 기본안대로 `~/Library/Application Support/Autoplay Jazz/backups/<시각>/`, **최근 20개 보관** (홈 폴더의 `~/scripts.backup-…`은 택하지 않음). 패키징 전에는 `desktop/.dev-home/userData/backups/` | 2026-12-08 | — |
| **Q9** | sandbox 사용자 이름 `jazzdev` 고정 | **결정 (동의)** | `jazzdev`로 고정 | 2026-12-07 | — |

## 확정 기록 (2026-12-07)

### 앱 이름과 번들 ID (Q7)

| 항목 | 값 | 이 값이 정하는 것 |
|---|---|---|
| 앱 이름 | `Autoplay Jazz` | Electron `userData` 폴더 `~/Library/Application Support/Autoplay Jazz/`, 백업 위치, Dock·메뉴 막대·`.app` 이름 |
| 번들 ID | `com.annkim7.autoplayjazz` | electron-builder `appId`, macOS TCC(자동화 권한) 식별자, 이후 서명·업데이트 식별자 |

- **왜 M0에서 고정하나:** 리뷰는 M7 전 확정을 제안했지만, 번들 ID와 앱 이름은 `userData`·백업 폴더·TCC 식별자를 모두 정합니다. 개발 중에 바꾸면 백업 위치가 갈라지고 자동화 권한을 다시 받아야 하므로 M1(골격) 전에 정합니다.
- `annkim7`은 GitHub 계정 이름으로, 레포 URL에 이미 공개돼 있습니다.

### sandbox 사용자 이름 (Q9)

- sandbox에서 사이드카와 `jazz.sh`를 실행할 때 `HOME`·`PATH`와 함께 **`LOGNAME=USER=jazzdev`**로 바꿉니다.
- 그러면 `jazz_settings.py`의 라벨 접두사 `PREFIX`(`jazz_settings.py:28`)가 `com.jazzdev.jazz.`가 되어, 실수로 실제 `launchctl`이 실행되더라도 실제 예약 라벨 `com.<user>.jazz.*`와 겹치지 않습니다.
- 셋 중 하나라도 빠지면 안전하지 않습니다. 이유는 [ADR-0002 위험 시나리오 표](../adr/0002-data-dir-and-safety-rules.md#위험-시나리오-27-반론-댓글-2-b)에 있습니다.
- `getpass.getuser()`는 `LOGNAME` → `USER` → `LNAME` → `USERNAME` 순으로 환경변수를 먼저 읽습니다. `/usr/bin/python3` 3.9.6 소스에서 **[확인]**했고, M2a 회귀 테스트로 고정합니다.

### 배포 범위 (Q1)

- v5.0 = **같은 Mac에서 쓰는 데모용 ad-hoc 서명 빌드**(arm64, `.dmg`).
- 처음 실행할 때 Gatekeeper 안내("시스템 설정 › 개인정보 보호 및 보안 › 그래도 열기")가 필요합니다. 최근 macOS에서 Control+클릭 우회가 막혔는지는 **[가정, M7 확인]**입니다.
- 자동 업데이트(electron-updater)는 서명된 앱이 필요하고 레포가 private이라 v5.0에서는 넣지 않습니다. 앱에 GitHub 토큰을 넣는 방식은 금지합니다.
- ad-hoc 빌드는 빌드마다 자동화 권한을 다시 물을 수 있습니다 **[가정, M6 확인]**.

### 안전 규칙 승인과 launchd 읽기, 범위 (2026-12-07)

- [안전 규칙](safety-rules.md) S1~S24를 승인했습니다. 리뷰 반영으로 바뀐 S1, S4, S16, S19도 포함합니다.
- **AI의 실제 launchd 읽기:** `launchctl list`와 `launchctl print`는 허용합니다. 쓰기와 `bootout`·`load`(및 `unload`·`bootstrap`)는 계속 금지합니다. 테스트 러너와 CI 안에서는 읽기도 하지 않습니다(S4). 같은 스냅샷의 `pmset -g sched`와 `stat`는 읽기 전용이므로 함께 허용합니다.
- **범위:** 사람이 `sidecar.py --live`를 직접 실행하는 것은 범위 밖입니다. `jazz_settings.py`를 직접 실행하는 것과 같고, 앱이 띄운 `--live`만 안전 규칙과 ADR의 대상입니다([ADR-0001](../adr/0001-electron-python-communication.md#7-신뢰-경계), [ADR-0002](../adr/0002-data-dir-and-safety-rules.md#10-범위와-읽기-전용-확인-2026-12-07-결정)).

### M1 결정 (2026-12-07)

- **Electron `utilityProcess`:** S7에서 막는 것을 유지합니다. 현재 쓰는 곳이 없습니다. 나중에 쓰게 되면 sandbox env가 빠지지 않도록 `src/main/proc.ts`에만 넣습니다.
- **개발 서버 CSP:** M1에서는 넣지 않습니다. 확인은 `npm run build && npm run preview`로 합니다. 개발 서버 전용 완화 CSP는 **M3**에서 도입합니다(실제 renderer 의존성이 들어오는 시점).
- **S4 시점:** [안전 규칙 S4](safety-rules.md)의 시점을 `M1(워크플로 grep·HOME 격리) · M2a(PATH 첫 항목 fakebin)`으로 나눴습니다. `desktop/dev/fakebin`이 M2a 산출물이기 때문입니다.

### M2a 결정 (2026-12-08)

- **옵션 B (10:10):** sandbox에서 `--base`는 sandbox HOME의 `$HOME/scripts`와 같고 심볼릭 링크가 아니어야 합니다. 자세한 내용은 [ADR-0002 §4](../adr/0002-data-dir-and-safety-rules.md#4-사이드카-안전장치-sandbox-서버를-띄우기-전)에 있습니다.
- **추가 종료 20 조건 유지 (12:05):** `$HOME/scripts` 트리 안 심볼릭 링크, HOME이 실제 `~/scripts` 안, HOME이 실제 홈과 대소문자만 다름, sandbox에서 `--base`가 폴더 아님 → 모두 종료 20으로 유지합니다.
- **Q2:** 위 표대로 결정. Python은 번들하지 않고 시스템 `/usr/bin/python3` 3.9.6을 씁니다.

### M3 결정 (2026-12-08)

- **섞인 상태:** 알람이 여러 폴더를 가리키면 사이드카를 **읽기 전용(`--readonly`)으로 띄우고 적용을 차단**하며, 이유를 화면 배너에 표시합니다. 이전 안(사이드카를 띄우지 않음)은 화면에 읽을 내용이 없어 바꿨습니다.
  - `--readonly`는 apply만이 아니라 **save·test·stop을 포함한 모든 POST를 거부**합니다. 고른 기준 폴더(복사본일 수 있음)에 저장되면 설정이 갈라지기 때문입니다. main 프록시도 `live-readonly`로 낮춰 이중으로 막습니다.
  - 기준 폴더: 설치본이 있는 폴더 중 `~/scripts`(realpath) 우선, 없으면 이름순 첫 번째, 후보가 없으면 띄우지 않고 이유 표시.
  - 섞인 상태에서는 사이드카의 `is_live`가 항상 거짓이므로 "복사본" 배너 대신 섞인 상태 배너만 보여 줍니다.
- **zod:** M4에서 결정합니다. M3는 손으로 쓴 검증 함수를 그대로 둡니다(의존성 추가 없음).
- **IPC:** 읽기 전용 5개(`getVersion`·`getConfig`·`getStatus`·`getAppState`·`onAppState`). 쓰기 IPC는 M4.
- **ready 조건:** 핸드셰이크 뒤 `GET /api/ping`의 base가 기대값과 같을 때만 `ready`.
- **S22 검증 방법:** CI가 테스트를 빌드보다 먼저 돌리므로, 테스트가 임시 폴더에 직접 빌드한 결과를 검사합니다.

### M4 결정 (2026-12-08)

- **zod:** 쓰지 않습니다. 응답·쓰기 payload 모두 손으로 쓴 검증(모양·타입)을 유지하고, 의미 검증은 서버 `validate()` 한 곳에 둡니다. zod는 설치하지 않습니다.
- **Playwright E2E:** M6에서 도입합니다. 설치는 M6에서 따로 승인받습니다. 그때까지 S15·S17의 E2E 이름(`smoke: 409 cancel changes nothing`, `delete warning cancel`)은 Vitest 통합 테스트 `applySmoke.test.ts`(실제 sandbox 사이드카 + 가짜 대화상자)가 대신합니다. *(2026-12-16 #57 개정: "CI 필수"를 고침. PR 필수 스모크는 계속 Vitest `applySmoke.test.ts`이고, 전체 Playwright는 `main` push에서만 돕니다. 아래 "CI 도입 순서")*
- **Q8 백업 위치:** 기본안대로 결정했습니다. `~/Library/Application Support/Autoplay Jazz/backups/<시각>/`에 최근 20개를 보관합니다(개수 기준 정리, 기간 기준 정리 없음). 패키징 전에는 `userData`를 `desktop/.dev-home/userData`로 옮겨 sandbox 백업이 실제 백업 폴더에 섞이지 않게 합니다. 백업 내용은 [ADR-0002 8절](../adr/0002-data-dir-and-safety-rules.md#8-적용-전-자동-백업) 문구를 기준으로 하고, 구현을 그 문구에 맞춥니다(jazz plist 전체 내용과 `pmset -g sched` 출력 포함).
- **백업 범위 — ADR-0002 8절과 다른 점:** 적용 전 백업에는 `state/applied.json`·`pmset_applied.txt`·`alarms/*.conf`를 **담지 않습니다.** S20(앱은 `~/scripts`를 직접 다루지 않고 Python API를 거친 결과만 쓴다)을 지키기 위해서입니다. 사이드카 API(`/api/config`, `/api/status`)가 이 파일들을 돌려주지 않아, 담으려면 main이 `~/scripts`를 직접 읽어야 합니다(S20 문구는 쓰기 금지이지만, 설치 폴더를 직접 다루지 않는다는 설계와 어긋나서 택하지 않았습니다). 복구 경로는 `alarms.json`(API로 받은 값)을 앱에서 다시 적용하는 것입니다. 8절이 적은 나머지 항목(`alarms.json`, jazz plist 전체, `pmset -g sched` 출력)은 담습니다. **ADR-0002 8절 문구는 고치지 않고 두며**, 이 차이는 이 기록이 기준입니다. 나중에 담기로 하면 S20 예외 또는 사이드카 읽기 API를 따로 결정합니다.
- **백업 권한:** 백업 폴더(백업 루트, 백업별 폴더, `launchagents/`)는 **0700**, 백업 안의 파일은 **0600**으로 둡니다. 만들 때 mode를 주고 명시적으로 chmod도 해서 umask가 느슨해도 지켜집니다(모든 쓰기는 FsGuard 경유). 백업 루트의 상위 폴더 권한은 바꾸지 않습니다.
- **백업 마스킹:** 지금은 하지 않습니다. 백업은 복구 재료이므로 원문(홈 경로·계정 이름·plist 환경변수 값)을 그대로 두고, **내보내기(공유) 기능이 생길 때** 홈 경로를 `~`로 바꾸고 `EnvironmentVariables` 값을 가리는 방식으로 정합니다. 백업은 남경 님 Mac에만 있습니다.
- **409 취소 시 백업:** 409(복사본) 확인에서 취소하면(대화상자 오류 포함) **그 적용을 위해 만든 백업 폴더 하나만** 지웁니다(FsGuard 경유). 확인 뒤 재전송이나 그 밖의 실패(400·네트워크·500)에서는 요청이 서버에 닿았거나 닿았을 수 있어 백업을 남깁니다.
- **IPC:** 쓰기 `save`·`apply`·`testPlay`·`testStop`과 미저장 상태 `setDraftDirty`. `onTrayState`는 M5.
- **적용 중 종료(S12):** POST뿐 아니라 적용 세션 전체(확인·백업·409 확인 대기)를 "적용 중"으로 봅니다.

### M6 결정 (2026-12-16, #57)

- **나눔:** M6a = 패키징 전 앱(`out/` + node_modules의 Electron)을 sandbox에서 Playwright E2E로 확인 + CI·문서. M6b = 패키징된 앱으로 실기기 확인(D1: 최소 ad-hoc 패키징을 M6b로 당김, electron-builder 설치는 별도 승인). 패키징본은 Fuse(`EnableNodeCliInspectArguments: false`) 때문에 Playwright로 띄울 수 없습니다.
- **Playwright:** `@playwright/test` 1.66.0만 설치, 브라우저는 내려받지 않습니다(D7). E2E는 테스트마다 임시 앱 루트(`out/`·`python/`·`dev/fakebin`·`package.json` 복사)에서 sandbox로만 돌고, env를 처음부터 만듭니다(S4).
- **CI(D4=B·D5·D9):** 아래 "CI 도입 순서".
- **Tray 재생·정지 E2E(D3):** 운영 코드에 테스트 전용 훅을 둡니다. 켜지는 조건은 env 플래그 `JAZZ_E2E_TRAY_HOOK=1` **그리고** 패키징 전 **그리고** 모드 sandbox(`src/main/testGuards.ts`).
- **가짜 `caffeinate`(D8):** `desktop/dev/fakebin`에 두고 사이드카 시작 검사(`FAKE_COMMANDS`)에도 넣습니다.
- **테스트 중 live 가드(결정 2):** 패키징 전 + 테스트 표시(`JAZZ_TEST_RUN` 등) 또는 HOME≠계정 홈이면 live 계열을 sandbox로 강제하고, 실제 LaunchAgents를 읽기 직전에 다시 확인합니다. 패키징된 앱은 그대로입니다.
- **Chromium 부가 폴더(결정 3):** 패키징 전에는 `crashDumps`·`logs`도 `userData`와 함께 `.dev-home` 아래로 둡니다(`src/main/devPaths.ts`).
- **알려진 예외:** E2E·패키징 전 실행 때 macOS가 실제 계정 홈의 몇몇 파일을 갱신합니다(앱 데이터 아님). 목록과 감시 정책은 [안전 규칙 S4](safety-rules.md). `CFFIXED_USER_HOME`은 cfprefsd가 따르지 않아 쓰지 않습니다.
- **실제 앱의 재생 테스트 좀비:** 사이드카가 `/api/test`로 띄운 jazz.sh를 거두지 않아(레거시 `jazz_settings.py`의 Popen) 끝난 뒤 좀비로 남을 수 있습니다. 다음 Popen이나 앱 종료 때 정리됩니다. P2 범위 밖 후속 이슈 후보입니다.

### M6b 결정 (2026-12-17, #60)

최종 계획은 #60 댓글(Cursor 리뷰 반영 개정판)입니다. 2026-12-17 12:36 남경 님 결정:

1. **electron-builder 설치 승인:** `electron-builder` **26.18.0만**, 정확한 버전으로 devDependency에 설치(D1). 다른 새 패키지는 없음. zod는 계속 쓰지 않음(M4 결정).
2. **실제 설정 확인 위치:** 앱을 `/Applications`로 옮겨서 거기서 실행. 읽기 전용 확인은 그 전에 빌드 폴더의 앱을 터미널에서 `JAZZ_DESKTOP_MODE=live-readonly`로만 엶(패키징본은 설정 없이 열면 live, `safety.ts`).
3. **실제 적용:** 깨우기가 켜진 알람 하나의 시작 시각을 바꿔 적용 → 원래대로 되돌려 다시 적용(**적용 2회**, 사람이 직접, 백업 뒤).
4. **재빌드 뒤 권한 재요청(TCC ③):** 이번에 확인.
5. **전후 스냅숏:** 남경 님이 Claude가 준 명령(`desktop/dev/m6b_snapshot.py`)을 붙여 넣어 실행. Claude와 AI 도구는 실제 홈에서 스냅숏을 포함해 아무것도 실행하지 않음. 비교는 수정 시각·크기·해시만, 파일 내용은 읽어 출력하지 않음.

구현 요지:
- **패키징:** macOS arm64, 대상 `dir`(.app만), ad-hoc 서명, 공증 없음, 로컬 전용(CI 워크플로 변경 0). 설정 `desktop/electron-builder.config.ts`. `.dmg`·아이콘·릴리스는 M7 그대로.
- **사이드카 경로:** 패키징본은 `Contents/Resources/python/sidecar.py`(asar 밖, `extraResources`). 시스템 python3는 asar 안을 읽을 수 없고, Fuse `OnlyLoadAppFromAsar` 때문에 asar를 끌 수 없음. `src/main/appPaths.ts`의 `sidecarScriptPath`.
- **Fuse:** 값은 `src/shared/fuses.ts` 한 곳. electron-builder `electronFuses`로 넘기며, app-builder-lib이 서명 직전에 적용(`platformPackager.js`). 별도 `afterPack` 훅이나 `@electron/fuses` 직접 설치 없음(electron-builder에 딸려 옴). `fuses.ts` 주석의 "M7, afterPack 훅" 방식 대신 이 방식을 씀.
- **asar에 node_modules 없음:** electron-builder가 따로 넣는 production dependencies(react·react-dom·scheduler)를 `files` 맨 앞 `'!**/*'`로 뺌. main·preload 번들은 `electron`·`node:*`만 require하고 renderer는 react를 번들에 포함(2026-12-17 out/ 확인, `bundle.test.ts`로 고정). 패턴이 동작하는 이유는 설정 파일 `FILES` 주석(app-builder-lib 소스 기준).
- **S14 일부 앞당김:** `npm run inspect:package`가 asar 안 `python/`·`dev/`·`e2e/`·`test/`·`src/`·`fakebin`·`.dev-home`·`node_modules` 0건(그 밖에 `out/`·`package.json` 밖 항목도 0건)과 `Resources/python`에 `sidecar.py` 하나만 있음을 확인(로컬). M7 패키징 검사는 이 스크립트를 그대로 씀.
- **Gatekeeper([가정]):** 같은 Mac에서 직접 빌드한 앱에는 격리 속성이 붙지 않아 경고가 없을 수 있음. 위 Q1 "배포 범위"의 "처음 실행할 때 Gatekeeper 안내 필요"는 배포용 `.dmg` 기준 가정(M7 확인)이라 고치지 않고, M6b 결과(경고 있음/없음·격리 속성)는 체크리스트 기록으로 여기에 덧붙임.
- **실기기 체크리스트:** [M6b 체크리스트](m6b-device-checklist.md). 결과는 #60에 #15 형식으로 기록.

### M7 결정 (2026-12-18, #62)

최종 계획은 #62 댓글(Cursor 리뷰 반영 개정판)입니다. 남경 님 결정 D1~D9:

| # | 결정 |
|---|---|
| D1 | **앱 아이콘은 남경 님이 준 1024×1024 PNG.** 원본 `desktop/build/icon/icon-1024.png`와 `sips`+`iconutil`로 만든 `desktop/build/icon/icon.icns`를 **둘 다 커밋**합니다. 설정 `mac.icon: 'build/icon/icon.icns'`. 코드로 그리는 안(A, `makeAppIcon.ts`)은 만들지 않음. 트레이 아이콘은 그대로 코드로 만듭니다(Q-M5-3) |
| D2 | 앱 버전 **5.0.0**(`desktop/package.json`, `package-lock.json` 최상위·`packages[""]`). 앱 정보와 dmg 이름에 나옴 |
| D3 | Apple Silicon(arm64) 전용(위 Q5) |
| D4 | Gatekeeper 첫 실행 경고는 **릴리스 뒤 GitHub에서 dmg를 받아 열어 보고** 아래 "Gatekeeper 결과"에 기록(사람이 직접) |
| D5 | `release-notes/create-releases.sh`: v5.0 대상 커밋은 **실행할 때 첫 인자(40자 해시)**, `desktop/dist/Autoplay-Jazz-*-arm64.dmg`가 정확히 1개가 아니면 멈춤, v5.0 릴리스가 이미 있는데 dmg가 없으면 dmg만 올림(덮어쓰지 않음, `--clobber` 없음), "최신" 표시는 v5.0. 실행은 머지 뒤 남경 님이 별도 승인하고 직접 |
| D6 | [안전 규칙](safety-rules.md) S14의 확인 방법에 dmg 검사를 더함(규칙 문장 그대로, 승인 체크박스) |
| D7 | [M6b 체크리스트](m6b-device-checklist.md) 보완: 10단계 "시작 시각을 바꿔야 암호 창이 뜸", 끝에 "부록: M7 dmg 설치 확인" |
| D8 | dmg 빌드가 내려받는 도구를 **기록하고 허용**(아래 "dmg 빌드 때 내려받는 것"). 캐시는 저장소 안 `desktop/.builder-cache/`(gitignore) |
| D9 | 아래 마일스톤 표 M8 완료 조건 문구를 고침(`*.py`·`*.sh`·`*.html`은 M1~M6에서 이미 바뀌었음) |

구현 요지:
- **dmg 설정:** `electron-builder.config.ts`의 `dmg`(상수 `DMG`): `artifactName: 'Autoplay-Jazz-${version}-${arch}.${ext}'`(dmg 블록 안이라 dir 출력은 그대로, 공백 없음), 창 540×380에 앱과 `/Applications` 링크, `writeUpdateInfo: false`(자동 업데이트 없음). `writeUpdateInfo`는 타입(app-builder-lib `DmgOptions`)에 있지만 `@private`로 표시돼 있어, 버전을 올릴 때 다시 확인합니다. `mac.target`은 `dir` 그대로이고 dmg는 `npm run package:dmg`(`--mac dmg --arm64`)가 고릅니다.
- **캐시 위치:** `package:dmg`가 `ELECTRON_BUILDER_CACHE="$(pwd)/.builder-cache"`를 줍니다. app-builder-lib `getCacheDirectory`는 **루트가 있는(절대) 경로만** 받고, 상대경로면 `~/Library/Caches/electron-builder`로 갑니다(electronGet.js). 그래서 `$(pwd)`(npm이 스크립트를 `desktop/`에서 실행)로 절대경로를 만듭니다.
- **아이콘 확인:** electron-builder는 `mac.icon`을 `Contents/Resources/icon.icns`로 복사하고 기본 `electron.icns`를 지웁니다(macPackager.js `setIcnsFile`). `inspect:package`가 둘 다 확인합니다.
- **패키징 검사 보강:** asar 최상위 `tests/`, 어느 깊이든 `tests`·`__pycache__` 금지, 앱 아이콘, `--dmg-root <마운트 경로>`(최상위에 앱·`Applications` 링크와 허용 숨김 항목만, 앱에는 같은 검사). 마운트·해제는 사람이 `hdiutil`로 합니다(TS는 자식 프로세스 금지, S7 lint).
- **dmg 최상위 허용 숨김 항목(2026-12-18 확정):** 실제 `Autoplay-Jazz-5.0.0-arm64.dmg`를 `hdiutil attach -readonly -nobrowse`로 마운트한 최상위는 `Autoplay Jazz.app`, `Applications -> /Applications`, `.DS_Store`, `.VolumeIcon.icns`, `.background.tiff`였습니다(배경은 폴더 `.background`가 아니라 **파일 `.background.tiff`**). `DMG_ALLOWED_HIDDEN`은 이 3개에, 실측에는 없었지만 dmg 도구·macOS가 만들 수 있는 `.background`(폴더형 배경)·`.fseventsd`를 더한 5개입니다. 처음 목록(`.background` 폴더 기준)으로는 `--dmg-root`가 `.background.tiff` 1건만 실패했고 앱 검사는 통과했습니다. 목록을 고친 뒤의 재검증 결과는 #62에 기록합니다. 같은 날 dir 앱도 `inspect:package` 통과(asar 항목 11개), Info.plist `CFBundleIconFile=icon.icns`·`CFBundleShortVersionString=5.0.0`·`CFBundleVersion=5.0.0`.

#### dmg 빌드 때 내려받는 것 (D8)

`dmg-builder` 26.18.0(`node_modules/dmg-builder/out/dmgUtil.js:47-55`)은 dmg를 만들 때 dmgbuild 도구 묶음을 내려받습니다. electron-builder 26.18.0이 이미 끌어오는 패키지이고, 새 npm 패키지는 없습니다.

| 항목 | 값 |
|---|---|
| 출처 | `https://github.com/electron-userland/electron-builder-binaries/releases` |
| 릴리스 | `dmg-builder@1.2.5` |
| 파일 | `dmgbuild-bundle-arm64-75c8a6c.tar.gz` |
| SHA-256 | `793404d0c96687e27d5ee40a668d498c92e36a64d6c2906df511031adb33cbeb` (dmgUtil.js에 고정, 받은 뒤 검사됨) |
| 저장 위치 | `desktop/.builder-cache/dmg-builder@1.2.5/` (gitignore) |

다른 경로(`CUSTOM_DMGBUILD_PATH`)는 쓰지 않습니다. 버전을 올리면 이 표를 다시 확인합니다.

**실측(2026-12-18, 확정):** 실제 `npm run package:dmg`에서 내려받은 것은 위 `dmgbuild-bundle-arm64-75c8a6c.tar.gz`(22,995,919 bytes) **1건뿐**이었고, `desktop/.builder-cache/`에 저장됐습니다. 그 밖의 다운로드는 없었습니다.

#### Gatekeeper 결과 (D4, 릴리스 뒤 남경 님 기록)

GitHub 릴리스에서 받은 dmg 기준입니다.

| 항목 | 결과 |
|---|---|
| 받은 dmg의 격리 속성(`xattr -l`의 `com.apple.quarantine`) | 기록 안 함(경고가 떴으므로 붙어 있었던 것으로 봄) |
| 응용 프로그램으로 옮긴 앱의 격리 속성 | 옮기지 않고 dmg 안에서 바로 엶 |
| 처음 열 때 경고 문구 | "'Autoplay Jazz'을(를) 열지 않음" — "Apple은 'Autoplay Jazz'에 사용자의 Mac에 손상을 입히거나 사용자의 개인 정보에 침입할 수 있는 악성 코드가 없음을 확인할 수 없습니다." 버튼은 **완료**뿐(열기 버튼 없음) |
| 열기까지 한 일(시스템 설정 › 개인정보 보호 및 보안 › 그래도 열기 등) | ① 완료 → ② 시스템 설정 › 개인정보 보호 및 보안 맨 아래 "Mac을 보호하기 위해 'Autoplay Jazz'을(를) 차단했습니다." 옆 **그래도 열기** → ③ "'Autoplay Jazz'을(를) 열겠습니까?" 창에서 **그래도 열기** |
| Control+클릭 → 열기 우회가 되는지(Q1의 [가정]) | 확인 안 함. 첫 경고에 열기 버튼이 없어 시스템 설정을 거치는 것이 기본 경로 |
| 날짜·macOS 버전 | 2026-12-20, macOS 27.3, GitHub 릴리스 v5.0 arm64 dmg(남경 님이 직접 열고 화면 캡처로 확인) |

### #65 결정 — 최종 디자인 적용 (2026-12-19, M7과 M8 사이)

설정 창을 디자인 P8(라이트)·P10(다크) 포스터 화면으로 바꿨습니다. 기준 문서는 남경 님 옵시디언 「최종 디자인 적용 코드 작업 가이드」, 최종 계획은 #65 댓글(Cursor 리뷰 반영판)입니다. 남경 님: 2026-12-19 20:48 KST "그냥 모두 승인으로 합시다". M7의 D1~D9와 구분해 **#65-D1~D10**으로 적습니다.

| # | 결정 |
|---|---|
| #65-D1 | 글꼴 4개를 앱 안에: `@fontsource/noto-sans-kr` 5.3.2, `@fontsource/outfit` 5.3.1, `@fontsource/cormorant-garamond` 5.3.1, `@fontsource/michroma` 5.3.1(`devDependencies`, 정확한 버전, 모두 SIL OFL 1.1) |
| #65-D2 | 디자인에 없는 기능은 오른쪽 **설정 패널**(dialog: aria-modal, 열면 닫기 버튼에 포커스, Esc로 닫고 여는 버튼으로 복귀, Tab 가둠) |
| #65-D3 | 배경: 남경 님이 올린 P8·P10 최종 배경 이미지 `P8-final-background-light.png`·`P10-final-background-dark.png`(2880×1800). 처음엔 `smoke-bg-*.png`를 썼으나 최종 화면과 연기 모양이 달라 12/19 교체 |
| #65-D4 | webp 변환은 `cwebp -q 80`(`desktop/src/renderer/src/assets/smoke-*.webp`, 각 약 160KB) |
| #65-D5 | 알람 0개면 포스터에 "알람 추가" 버튼 하나. 누르면 새 알람을 고르고 이름에 포커스 |
| #65-D6 | 버튼·결과 문구·배너·**새** 백업 안내문의 "저장하고 적용" → "적용". 이미 만든 백업의 README는 그대로이므로 새 안내문에 "v5.0의 '저장하고 적용'과 같은 버튼"을 병기 |
| #65-D7 | 포스터 제목(알람 이름)을 눌러 바로 고침(`aria-label="알람 이름"`) |
| #65-D8 | 왼쪽 위 상태 문구: 볼륨이 0~100 숫자면 `VOLUME n`을 붙이고, 꺼진 알람은 첫 단어 `PAUSED`, 그 밖에는 `SCHEDULED · YOUTUBE`(같은 단어를 두 번 쓰지 않도록 승인안의 "SCHEDULED"를 이렇게 구현) |
| #65-D9 | 처음 창 크기는 1440×900을 작업 영역에 맞춰 비율대로 줄임(최소 960×600, `fitWindowSize`). **#67에서 1152×720(80%, 같은 16:10)으로 바꿈** — 남경 님 2026-12-20 "지금 크기에서 20%정도 작았으면". 무대는 1440×900 설계 그대로 0.8배로 축소되어 보임 |
| #65-D10 | #27 로드맵에 "최종 디자인 (#65)" 한 줄(M7과 M8 사이), 이 절 |

구현 요지:
- **창:** `titleBarStyle: 'hiddenInset'`, 신호등 (28, 24), 배경색 `#EEEDEA`/`#0B0B0B`(`nativeTheme.updated`에서 갱신). `window.ts`는 여전히 electron을 `import type`으로만 쓰고 다크 여부·작업 영역은 `index.ts`가 넘깁니다. 창 끌기는 축소되지 않는 창 셸 맨 위 40px 띠(`-webkit-app-region: drag`)
- **무대:** 1440×900을 `min(w/1440, h/900)`로 통째로 축소(`stageScale`). 배경은 최종 배경 이미지 한 장(연기·가로줄·필름 질감이 이미지에 들어 있어 CSS로 덧그리지 않음)이고 무대 밖
- **글꼴과 CSP:** CSP에 `font-src`가 없어 `data:` 글꼴은 막히므로 renderer 빌드에 `assetsInlineLimit: 0`. `bundle.test.ts`가 빌드된 CSS의 `url()`이 모두 파일(`data:` 0건)이고 네 글꼴 woff2가 있는지 봄. CSP 문자열은 그대로
- **NEXT IN:** Tray 상태에 `nextDayLetter`(벽시계 요일)만 더하고 renderer가 `nextTime`과 함께 남은 분을 계산(`minutesUntil`). `NextAlarm.at`(epoch)은 DST에서 밀리므로 싣지 않음. main이 매 분 상태를 보내므로 오늘 지난 시각의 7일 감싸기는 1분 미만만 보임
- **화면 계산:** `draft.ts`의 순수 함수(`shiftTime`·`durationMin`·`durationPhrase`·`wakeAt`·`daysPhrase`·`statusPhrase`·`minutesUntil`·`nextInPhrase`·`timelineBars`(자정 넘김은 두 조각, 끝이 비면 최소 20분)·`timelineLabels`(겹치면 선택 알람 → 지금 → 다른 알람 → 시각 숫자 순)·`nextSelection`·`resolveSelection`·`stageScale`)와 `test/draft.test.ts`
- **E2E:** 기능 시나리오는 그대로, 선택자만(`applyButton`·`nameInput`·`openSettings`·`closeSettings`·`revertDraft` 도우미). 새 시나리오 `e2e/poster.spec.ts`(±5분, 타임라인 선택, 패널 Esc·포커스 복귀)

### #67 결정 — 설정 패널 디자인 적용 (2026-12-20)

#65-D2의 설정 패널을 남경 님 시안 S1(알람·라이트)·S2(알람·다크)·S3(앱 설정)·S4(상태)로 다시 그렸습니다. 기준 문서는 옵시디언 「설정 패널 디자인 적용 코드 작업 가이드」, 계획은 #67 본문입니다. 없앤 기능은 없습니다.

| # | 결정 |
|---|---|
| #67-D1 | 패널 488px(`min(488px, 100vw − 40px)`), 머리말 + 알약 탭 3개(알람 · 앱 설정 · 상태, 좌우 화살표·Home·End) + 스크롤 본문 + 세 탭 공통 바닥(재생 정지 · ⌘S · 저장). 세 탭 내용은 모두 그려 두고 `hidden`으로만 숨겨 고치던 값이 남음 |
| #67-D2 | **화면 모드** 설정 추가: `AppSettings.theme`(`system`·`light`·`dark`, 기본 `system`, 잘못된 값은 `system`으로 읽음). main이 창을 만들기 전과 바뀔 때 `nativeTheme.themeSource`에 넣고(`src/main/theme.ts`), renderer는 그대로 `prefers-color-scheme`만 봄 → 연기 배경 `<picture>`도 따라 바뀜 |
| #67-D3 | ⌘S는 패널이 열려 있을 때만 저장(초안). 창 전체 keydown(Esc와 같은 곳), `canStore`일 때만. 앱 메뉴에 ⌘S 단축키는 없음 |
| #67-D4 | 알림 카드: 고친 초안이 있으면 "저장하지 않은 변경이 있어요"(지금 적용·되돌리기), 저장만 하고 적용 전이면 "적용되지 않은 변경이 있어요"(지금 적용). 지금 적용은 포스터의 "적용"과 같은 조건(`canStoreApply`)·같은 호출(확인 대화상자·자동 백업 그대로) |
| #67-D5 | 알람 카드의 시각·요일은 읽기 전용(고치기는 포스터). 카드 빈 곳을 누르거나 이름 칸에 포커스하면 그 알람을 포스터에 띄움 |
| #67-D6 | 볼륨은 0~100 슬라이더. 비어 있으면 "기본"(볼륨을 바꾸지 않음)으로 흐리게, 숫자일 때만 작은 "기본" 버튼으로 비움. 예전 파일의 잘못된 값은 그대로 글자로 보여 줌(서버 검증이 막음) |
| #67-D7 | 상태 탭은 사이드카 `/api/status` 원문을 화면에서만 해석(`statusView.ts`: pmset 반복 깨우기 줄, launchd 라벨). 원문은 "원문 보기"·"최근 로그"로 접어 둠. REGISTERED는 사이드카의 "등록된 예약"(LaunchAgents plist 목록)과 같은 뜻이고, `launchd_broken` 라벨은 목록에 없어도 BROKEN 행으로 더함. 실행 환경·버전·새로고침은 상태 조회가 실패해도 보임. pmset 카드는 가이드의 한 줄 대신 두 줄: "적용한 깨우기 설정이 아직 pmset에 반영되지 않았어요"(`pmset_pending`, 초안과 무관)와 "지금 설정으로 적용하면 HH:MM에…"(변경이 있고 깨우기 알람이 하나, 미리 깨우기 0~60일 때만) |
| #67-D8 | 색은 흑백 토큰(`--panel-*`, `--scrim`)만, 경고·오류 문장만 `--warn`·`--danger`. 아이콘은 인라인 SVG(`data:` URL 없음), 숫자는 Outfit 300(`@fontsource/outfit/300.css` 추가, 새 패키지 없음) |

구현 요지:
- **파일:** `SettingsPanel.tsx`(탭·바닥·세 탭), `panel/{Icons,Switch,SectionLabel,Pill,Segmented,Stepper}.tsx`, 계산 `draft.ts`(`stepLead`·`volumeView`·`wakeConflicts`·`rangePhrase`)·`statusView.ts`, 테스트 `test/panel.test.ts`·`test/appSettings.test.ts`
- **접근성:** 스위치는 `role="switch"`·`aria-checked`, 화면 모드는 `radiogroup`(화살표로 고름), 메뉴 막대 설명은 `aria-describedby`. Tab 가둠은 숨긴 탭 안 요소와 `tabindex=-1`을 뺌. 원 버튼·스위치는 `::before`로 누르는 영역 44px
- **E2E:** `apply.spec.ts`의 알람 행 선택자를 `.alarm-card`로. 새 `e2e/settingsPanel.spec.ts`: 탭 화살표·Tab 가둠·⌘S(열림 저장 / 닫힘 무반응), 화면 모드 다크 → `nativeTheme.themeSource`·`prefers-color-scheme`·배경 `smoke-dark` → 다시 켜도 유지 → 라이트

### M8 결정 (2026-12-20, #64)

최종 계획은 #64 댓글(Cursor 리뷰 반영판)입니다. 남경 님 2026-12-20 17:13 KST "m8 시작합시다"로 추천안 D1~D9로 진행합니다. M7의 D1~D9와 구분해 **#64-D1~D9**로 적습니다.

| # | 결정 |
|---|---|
| #64-D1 | 스크린샷은 남경 님이 sandbox 개발 앱(`prepare_dev_home.py --reset-data` 예제 데이터)에서 창 단위로 찍음. 패키징된 앱(live)은 쓰지 않음 |
| #64-D2 | 데모 GIF는 남경 님이 앱 창만 녹화한 `.mov`를 변환, ≤ 5MB. 처음 안은 `ffmpeg` 설치였으나, macOS 기본 프레임워크(AVFoundation·ImageIO)만 쓰는 일회용 Swift 변환(저장소 밖)으로 바꿔 **새 도구 설치 없이** 만듦: 960px·12fps·9.6초, 1.7MB(`docs/images/v5/demo.gif`) |
| #64-D3 | README 링크 검사는 저장소 밖 일회용 검사(Python 표준 라이브러리)로 하고 결과를 #64에 기록. 저장소에 검사 스크립트를 두지 않음 |
| #64-D4 | README 설치 안내의 Gatekeeper 문구는 위 "Gatekeeper 결과"가 채워지면 실제 문구로 → 2026-12-20 채우고 README 반영(PR #69) |
| #64-D5 | 아래 마일스톤 표 M8 완료 조건에 "`tests/test_jazz.sh`·`README.md`의 `v4.0..v5.0` 변경도 #47(`d3f15b3`)분"을 덧붙임(설명 보강, 판정은 기존 문구 기준) |
| #64-D6 | Q3: "구 방식" 표시만, 삭제 여부는 M9/v5.1에서 판단 |
| #64-D7 | Q6: 공개 전 점검 결과만 #64에 남기고 공개 여부는 따로 |
| #64-D8 | 문서는 한국어만 |
| #64-D9 | README 맨 위 이미지는 v5 앱 화면으로 바꾸고, v1 브라우저 화면은 "구 방식" 절 근처로 옮김 |

- 스크린샷은 `main`(디자인 #65·#67 포함) 기준입니다. 디자인은 v5.0 태그 뒤라 릴리스된 v5.0 dmg는 이전 화면이고, README에 그렇게 적습니다. 새 릴리스는 M8 범위 밖입니다.

## 마일스톤 (한 단계 = PR 하나)

#27 반론 댓글 3절의 갱신본입니다. M2는 리뷰 지적(🟡9)에 따라 M2a·M2b로 나눴습니다.

| # | 내용과 산출물 | 완료 조건 (검증 가능) | 의존 |
|---|---|---|---|
| **M0** 준비 | ADR 0001~0003, [안전 규칙](safety-rules.md), 이 문서. **Q7 번들 ID·Q9 확정** | ADR-0001에 신뢰 경계, ADR-0002에 위험 시나리오 표. 안전 규칙 S1~S24 승인됨(2026-12-07). 기존 파일 변경 0줄 | — |
| **M1** 골격 | electron-vite 골격, 보안 기본값, Fuses, CI `desktop` job, `src/main/proc.ts` 골격 | 빈 창이 뜸. `npm run typecheck && npm run lint && npm test && npm run build` 통과. ESLint의 `child_process` 제한 동작. CSP 위반 0건. 기존 `test` job 그대로 통과 | M0 |
| **M2a** 사이드카 | `desktop/python/sidecar.py`(모드 필수, import 전 안전장치, 호환성 검사, import 후 재확인, `--readonly`의 `ReadOnlyH`, 핸드셰이크, stdin 감시), `desktop/dev/fakebin`, `.dev-home` 준비 스크립트 | `test_sidecar.py`(unittest): 종료 10·20·21 / 우회 시도 4종 모두 종료 20 / import 후 재확인 / 임의 포트에서 Host 검사·토큰·409 동작 / `--readonly`면 모든 POST 403 / `getpass` 환경변수 우선 회귀 / stdin EOF → 종료. **S4:** PATH 첫 항목이 fakebin인지 단언 | M1 |
| **M2b** 관리자 | `SidecarManager`(백오프, 바쁨·죽음 구분, 자식만 정리, 모드 강제), `safety.ts` | Vitest: `--sandbox` 없으면 거부, 패키징 전 `live` 불가, POST 중 재시작 없음, 종료 후 고아 프로세스 0, live 핸드셰이크 `base` 불일치 시 중지, S1① 비교 함수만(루트 주입, 임시 폴더 테스트. 실제 경로 배선은 하지 않음, 2026-12-08 14:38–14:49 결정). 로컬 스냅샷 절차 확정(S1 ②) | M2a |
| **M3** 프록시·읽기 화면 | IPC 함수, `apiProxy`(토큰 주입·`confirm_copy` 제거·적용은 시간제한 없음), 응답 검증(손으로 쓴 함수, zod는 M4에서 결정), 설정·상태 읽기 화면과 배너(복사본·dirty·pmset·broken) | 계약 테스트(sandbox의 실제 `jazz_settings`에 모든 엔드포인트 호출 → zod 검사). renderer 번들에서 토큰 grep 0건 | M2b |
| **M4** 편집·적용 | 편집 폼, 저장·적용, 409 → 네이티브 대화상자, 예약 삭제 경고, 적용 전 자동 백업, 암호 창 대기 표시, dirty·broken 배너, 닫기 전 미저장 확인 | **E2E 스모크(PR 필수):** 409 취소 → `calls.log`의 launchctl 0줄. 삭제 경고 취소 → 0줄. 백업 폴더 생성. 폼 "초안" / "적용됨" 문구 구분 (Tray "적용됨" 표시는 M5). M4의 E2E 스모크는 Playwright가 없어 Vitest 통합 테스트(`applySmoke.test.ts`, 실제 sandbox 사이드카 + 가짜 대화상자)가 같은 이름으로 대신함(PR 필수는 계속 이것). 실제 창 Playwright E2E는 M6에서 도입해 `main` push에서만 돎(2026-12-16 #57) | M3 |
| **M5** Tray | Tray 메뉴(`spawnChild` 사용), `nextAlarm.ts`, 재생/정지, Dock 숨김, 갱신 시점, Tray "적용됨" 표시(`onTrayState`) | `nextAlarm` 표 기반 테스트 20개 이상. 메뉴 템플릿 스냅샷(dirty·broken 표시 포함). sandbox 정지 → fakebin 밖 `osascript` 0회 | M3 (M4와 병렬 가능) |
| **M6** E2E + 실기기 | 전체 Playwright(`main` push에서만, nightly 없음. 2026-12-16 #57 D4·D9), 수동 체크리스트 이슈(#15 형식), TCC 확인 3항목 | E2E 통과. 실기기에서 `live-readonly` 확인 → **백업 후 사람이** 실제 적용(M6b: 알람 하나의 시각을 바꿔 적용 → 되돌려 다시 적용, **2회**, 2026-12-17 결정 3) → plist 4개·`pmset -g sched` 전후 비교 기록([M6b 체크리스트](m6b-device-checklist.md)). TCC: 앱 재생 시 권한 요청 주체 / launchd 알람이 전과 같이 재생 / ad-hoc 재빌드 후 다시 묻는지 | M4, M5 |
| **M7** 패키징 | 데모용 ad-hoc `.dmg`(arm64), `extraResources`에 `sidecar.py`(fakebin 제외), 아이콘, `release-notes/v5.0.md`, `release-notes/create-releases.sh`의 `RELEASES`(`:13-22`)에 v5.0 추가와 dmg 업로드 | 앱 안에 `fakebin`·`.dev-home` 없음(`npx asar list` + `ls Resources`). `sidecar.py`가 asar 밖에 있음 **[가정 확인]**. 같은 Mac에서 설치 → `~/scripts` 감지. *(2026-12-18 #62: 확인은 `npm run inspect:package`를 dir 앱과 마운트한 dmg(`--dmg-root`)에 돌려 "결과: 통과", 설치·감지는 [M6b 체크리스트 부록](m6b-device-checklist.md#부록-m7-dmg-설치-확인). 위 "M7 결정")* | M6 |
| **최종 디자인** (#65) | 설정 창을 P8·P10 포스터 화면으로(위 "#65 결정") | typecheck·lint·Vitest·E2E 통과, 1440×900·960×600·다크 화면 확인, CSP 그대로, `inspect:package` 통과 | M7 |
| **M8** 포트폴리오 | README "데스크톱 앱" 절, `docs/05-v5-electron.md`(12/4 사후 검토 포함), 스크린샷·데모 GIF, `docs/ai-collaboration.md` v5 절 | README 링크 검사 통과. GIF ≤ 5MB. `v4.0..v5.0`에서 기존 알람 파일(`jazz_settings.py`·`jazz_settings.html`·`jazz_app.py`)은 변경 없음, `jazz.sh` 변경은 #47 승인분뿐, `desktop/`·`.github/`·`release-notes/`는 제외임을 명시. 그 밖에서 바뀐 `README.md`·`tests/test_jazz.sh`도 `jazz.sh`와 같은 #47(`d3f15b3`)분 *(2026-12-20 #64-D5 보강)* *(2026-12-18 #62 D9. 이전 문구: "`git diff v4.0..v5.0 -- '*.py' '*.sh' '*.html'`이 비어 있음을 명시" — M1~M6에서 데스크톱 앱·CI 스크립트·#47 `jazz.sh`가 이미 바뀌어 성립하지 않음)* | M7 |
| M9 (선택) | 서명·공증·자동 업데이트, pywebview 정리 | Q1·Q3 결정 후 | M7 |

### CI 도입 순서

- **PR 필수:** typecheck, lint, Vitest, `test_sidecar.py`, build, E2E 스모크 1개(409 취소 → launchctl 0줄). 이 스모크는 Vitest 통합 테스트 `applySmoke.test.ts`(`smoke: 409 cancel changes nothing`)입니다.
- **전체 Playwright:** 기존 macOS `desktop` job(등급 `full`일 때만 도는 job)에 step으로 넣고 **`main` push에서만** 돌립니다. nightly는 두지 않습니다(2026-12-16 #57 D4=B, 레포가 비공개라 macOS 분 과금 때문). 레포를 공개로 바꾸면 nightly를 다시 검토합니다(D9). 실패할 때만 `test-results/`와 HTML 리포트(`playwright-report/`, CI에서만 만듦)를 아티팩트로 올리고 7일 보관합니다. trace·스크린샷·영상은 끕니다(`playwright.config.ts`). 불안정한 테스트 비율이 2주 동안 2% 미만이면 PR 필수로 올립니다(D5, 기준 유지).
- 기존 `test` job(Ubuntu + macOS bash 3.2)은 그대로 둡니다.

### 진행 방식

각 마일스톤은 지금까지와 같은 흐름으로 진행합니다: 🤖 Claude 구현 → 🔍 Cursor 리뷰 → 🤖 반영·반론. 완료 조건에는 "실제 `~/scripts`·LaunchAgents·pmset을 바꾸지 않았음"을 파일 mtime과, 사람 또는 AI가 테스트 러너 밖에서 뜨는 읽기 전용 launchd 스냅샷으로 증명하는 항목을 넣습니다([안전 규칙 S1](safety-rules.md)).
