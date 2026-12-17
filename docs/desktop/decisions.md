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
| Q3 | pywebview 앱(`jazz_app.py`) 정리 시점 | 기본안(미결정) | v5.0에서는 README에 "구 방식"으로 표시만, 삭제 여부는 v5.1에서 판단 | — | M8 |
| **Q4** | 로그인 시 자동 실행, Tray 전용 모드 | **결정** | 앱 설정 3개(로그인 시 자동 실행, 창 없이 시작, 메뉴 막대에 다음 알람 시각 표시)로 제공하고 **모두 기본 꺼짐**. 로그인 항목은 패키징된 앱의 `live`에서만 실제로 바꾸고 그 밖에서는 메모리에만 기록(#45 Q-M5-2, [ADR-0003](../adr/0003-tray-play-stop.md) 5절) | 2026-12-09 | M6(실제 로그인 항목 확인) |
| Q5 | universal(x64 포함) 빌드 | 기본안(미결정) | arm64만 (사용 기기 arm64 **[확인]**) | — | M7 |
| Q6 | 포트폴리오용으로 레포 공개 | 기본안(미결정) | 공개 전 개인 경로·로그 잔여 점검을 한 뒤 결정 | — | M8 |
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
| **M7** 패키징 | 데모용 ad-hoc `.dmg`(arm64), `extraResources`에 `sidecar.py`(fakebin 제외), 아이콘, `release-notes/v5.0.md`, `release-notes/create-releases.sh`의 `RELEASES`(`:13-22`)에 v5.0 추가와 dmg 업로드 | 앱 안에 `fakebin`·`.dev-home` 없음(`npx asar list` + `ls Resources`). `sidecar.py`가 asar 밖에 있음 **[가정 확인]**. 같은 Mac에서 설치 → `~/scripts` 감지 | M6 |
| **M8** 포트폴리오 | README "데스크톱 앱" 절, `docs/05-v5-electron.md`(12/4 사후 검토 포함), 스크린샷·데모 GIF, `docs/ai-collaboration.md` v5 절 | README 링크 검사 통과. GIF ≤ 5MB. `git diff v4.0..v5.0 -- '*.py' '*.sh' '*.html'`이 비어 있음을 명시 | M7 |
| M9 (선택) | 서명·공증·자동 업데이트, pywebview 정리 | Q1·Q3 결정 후 | M7 |

### CI 도입 순서

- **PR 필수:** typecheck, lint, Vitest, `test_sidecar.py`, build, E2E 스모크 1개(409 취소 → launchctl 0줄). 이 스모크는 Vitest 통합 테스트 `applySmoke.test.ts`(`smoke: 409 cancel changes nothing`)입니다.
- **전체 Playwright:** 기존 macOS `desktop` job(등급 `full`일 때만 도는 job)에 step으로 넣고 **`main` push에서만** 돌립니다. nightly는 두지 않습니다(2026-12-16 #57 D4=B, 레포가 비공개라 macOS 분 과금 때문). 레포를 공개로 바꾸면 nightly를 다시 검토합니다(D9). 실패할 때만 `test-results/`와 HTML 리포트(`playwright-report/`, CI에서만 만듦)를 아티팩트로 올리고 7일 보관합니다. trace·스크린샷·영상은 끕니다(`playwright.config.ts`). 불안정한 테스트 비율이 2주 동안 2% 미만이면 PR 필수로 올립니다(D5, 기준 유지).
- 기존 `test` job(Ubuntu + macOS bash 3.2)은 그대로 둡니다.

### 진행 방식

각 마일스톤은 지금까지와 같은 흐름으로 진행합니다: 🤖 Claude 구현 → 🔍 Cursor 리뷰 → 🤖 반영·반론. 완료 조건에는 "실제 `~/scripts`·LaunchAgents·pmset을 바꾸지 않았음"을 파일 mtime과, 사람 또는 AI가 테스트 러너 밖에서 뜨는 읽기 전용 launchd 스냅샷으로 증명하는 항목을 넣습니다([안전 규칙 S1](safety-rules.md)).
