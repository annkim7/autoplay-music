# 05. v5 — Electron 데스크톱 앱 Autoplay Jazz (2026-12-07 ~ 12-20)

## 요청

v4.0에서 설정 화면을 pywebview 창으로 띄웠지만 Mac 앱답지 않은 점이 남았습니다([README "구 방식"](../README.md#구-방식-v40-pywebview)).

- `.app` 번들이 아니라 Dock에 Python 아이콘으로 보이고, 실행한 터미널 창도 같이 열림
- 앱 창을 쓰려면 가상환경(`.venv`)을 만들고 pywebview를 설치해야 함
- 메뉴 막대에서 다음 알람을 보거나 재생을 멈출 방법이 없음

그래서 Electron + React(TypeScript)로 메뉴 막대(트레이)까지 갖춘 앱을 만들기로 했습니다([#27](https://github.com/annkim7/autoplay-music/issues/27)). 조건은 두 가지였습니다.

1. **알람을 실제로 예약하는 코드(`jazz_settings.py`·`jazz.sh`)는 다시 짜지 않고 그대로 씁니다.** 같은 로직이 두 벌이 되면 사고 대응이 한쪽에만 들어가기 쉽습니다([ADR-0001](adr/0001-electron-python-communication.md) 배경).
2. **개발과 테스트가 실제 알람을 건드리지 못하게 구조로 막습니다.** 바로 아래 12/4 사고 때문입니다.

## 12/4 사고 사후 검토

비난 없는 형식으로 씁니다. 사람이나 AI의 실수를 찾기보다, 실수 한 번이 실제 예약까지 닿게 만든 구조를 봅니다. 사실은 [ADR-0002 "12/4 사고 요약"](adr/0002-data-dir-and-safety-rules.md#124-사고-요약)과 [#24](https://github.com/annkim7/autoplay-music/issues/24) 댓글을 따릅니다.

### 무슨 일이 있었나

2026-12-04, v4.0 pywebview 작업([#24](https://github.com/annkim7/autoplay-music/issues/24)) 중 개발용 worktree 복사본에서 앱을 띄워 "저장하고 적용"을 눌렀습니다.

1. worktree에는 `alarms.json`이 없어서(`.gitignore` 대상) 화면에는 기본값(아침 재즈 하나)만 보였습니다.
2. 적용하자 실제 launchd 예약이 worktree 기준으로 다시 쓰였습니다. 아침 알람이 worktree의 `jazz.sh`를 가리키게 됐고, worktree 설정에 없는 **수면 재즈 예약은 삭제**됐습니다.
3. `~/scripts`에서 다시 적용해 복구했습니다.

### 왜 일어났나

- **실제 시스템을 건드리는 경로가 모두 프로세스 환경으로 정해졌습니다.** plist를 쓰는 폴더는 import할 때의 `HOME`, `launchctl`·`pmset`은 실행할 때의 `PATH`, 예약 이름은 사용자 이름으로 정해집니다([ADR-0002 "구조적 원인"](adr/0002-data-dir-and-safety-rules.md#구조적-원인)). 그래서 어느 폴더에서 서버를 띄우든 적용하면 실제 예약이 바뀌었습니다.
- **"지금 어느 폴더의 설정인지"를 화면이 알려 주지 않았습니다.** 기본값 한 개만 보여도 처음 설치한 것처럼 보였습니다.

### 바로 한 대응 (v4.0)

복사본 감지와 `/api/apply`의 409 확인을 넣었습니다([PR #25](https://github.com/annkim7/autoplay-music/pull/25)). 복사본에서 적용하면 서버가 아무것도 바꾸지 않고 먼저 확인을 묻습니다. 다만 이것은 **사람이 확인 창을 보고 판단하는 화면 단계**입니다. Electron 개발에서는 테스트·핫 리로드·스크립트가 사람보다 먼저 서버를 띄우고 적용을 부를 수 있어서, 더 아래에서 막아야 했습니다([ADR-0002](adr/0002-data-dir-and-safety-rules.md#구조적-원인)).

### v5에서 구조로 막은 것

[ADR-0002 결과](adr/0002-data-dir-and-safety-rules.md#결과)의 여섯 겹입니다.

| 겹 | 하는 일 | 자세히 |
|---|---|---|
| 1. 모드 분리 | `sandbox`(가짜 홈·가짜 명령) / `live-readonly`(읽기만) / `live`(패키징된 앱에서만). 패키징 전에는 `live`를 고를 수 없음 | [안전 규칙](desktop/safety-rules.md) S5·S6, `desktop/src/main/safety.ts` |
| 2. 단일 관문 | 자식 프로세스는 `spawnChild` 한 곳에서만 띄우고(다른 곳의 `child_process`는 lint가 막음), 모드별 환경만 넘김(`process.env`를 물려주지 않음) | S7·S8 |
| 3. import 전 안전장치 | sandbox에서 사이드카가 `jazz_settings`를 import하기 **전에** 홈·명령 경로·사용자 이름을 검사하고 어긋나면 서버를 띄우지 않음 | S10, [ADR-0001](adr/0001-electron-python-communication.md) 2절 |
| 4. 409 네이티브 확인 | 복사본 적용은 Mac 기본 확인 창으로 묻고, 취소하면 설정과 예약은 바뀌지 않음 | S15 |
| 5. 삭제 경고 | 적용으로 사라지는 예약이 있으면 먼저 알림(12/4의 "수면 재즈 삭제" 대응) | S17 |
| 6. 자동 백업 | 적용 직전 설정·plist·pmset 상태를 백업(최근 20개) | S18, Q8 |

테스트도 같은 규칙을 따릅니다. 실제 `~/Library/LaunchAgents`·`~/scripts`·pmset을 바꾸는 테스트는 없고, 실제 적용은 패키징된 앱에서 **사람이 백업한 뒤 직접** 2회 해 봤습니다([M6b 체크리스트](desktop/m6b-device-checklist.md), [#60](https://github.com/annkim7/autoplay-music/issues/60)).

### 돌아보며

- **잘한 것:** 사고 당일 복구하고 409 가드를 넣었고([PR #25](https://github.com/annkim7/autoplay-music/pull/25), 2026-12-04 머지), 그 가드가 "화면 단계일 뿐"이라는 한계를 ADR에 적어 다음 설계의 출발점으로 삼았습니다([ADR-0002](adr/0002-data-dir-and-safety-rules.md#구조적-원인)).
- **아쉬운 것:** 개발용 복사본과 실제 설치가 같은 `HOME`·`PATH`·사용자 이름을 썼고, 이를 막는 장치가 없었습니다([ADR-0002](adr/0002-data-dir-and-safety-rules.md#구조적-원인)). 화면도 "어느 폴더의 설정인지"를 보여 주지 않았습니다.
- **앞으로:** 실제 시스템을 바꾸는 프로그램은 개발을 시작하기 전에 "테스트가 실제 시스템에 닿을 수 있는 경로"를 먼저 나열하고, 각 경로를 코드로 막은 뒤에 기능을 만듭니다. v5는 이 순서(M0에서 ADR과 안전 규칙 S1~S24부터 승인)로 진행했습니다.

## 설계

```mermaid
flowchart LR
  R["renderer<br/>React 화면"] -->|"window.jazz<br/>(preload)"| M["main<br/>IPC · 프록시 · 트레이"]
  M -->|"토큰 주입<br/>127.0.0.1 임의 포트"| S["sidecar.py<br/>jazz_settings를 import"]
  S -->|"적용: 예약 변경"| L["launchd<br/>예약"]
  S -->|"적용: 깨우기 변경"| P["pmset<br/>Mac 깨우기"]
  L -->|"예약 시각"| J["jazz.sh<br/>Brave 재생·종료"]
```

- **사이드카:** `desktop/python/sidecar.py`가 기존 `jazz_settings.py`를 import해서 임의 포트의 로컬 서버로 띄우고, 접속 정보(포트·토큰)를 표준 출력 한 줄로 main에 알립니다. renderer는 토큰을 모르고, 요청은 main이 토큰을 붙여 대신 보냅니다([ADR-0001](adr/0001-electron-python-communication.md)).
- **Python은 번들하지 않습니다.** 시스템 `/usr/bin/python3`(3.9)를 씁니다(Q2).
- **메뉴 막대:** 다음 알람 시각, 재생 테스트·정지, 설정 열기([ADR-0003](adr/0003-tray-play-stop.md)).
- **패키징:** Apple Silicon 전용 ad-hoc 서명 `.app`·`.dmg`. 패키지에 가짜 명령·개발용 홈·테스트 파일이 들어가지 않는지 `npm run inspect:package`가 검사합니다([desktop/README.md](../desktop/README.md#패키징-m6bm7-로컬-전용)).

## 진행

이슈·PR 번호는 [#27 진행 현황](https://github.com/annkim7/autoplay-music/issues/27)을 따릅니다(M0~M3은 #27 댓글에서 진행한 뒤 단계별 이슈로 옮겨 적은 `retro` 이슈). 마일스톤마다 계획 → 리뷰 → 반영 → 결정 승인 → 구현 → 리뷰 → PR 순서로 갔습니다(방식은 [AI 협업 기록](ai-collaboration.md#v4v5-paseo로-구현과-리뷰-나누기-2026-12-04--12-20)).

| 단계 | 내용 | 이슈 · PR |
|---|---|---|
| M0 | ADR 3개, 안전 규칙 S1~S24, 앱 이름·번들 ID | [#37](https://github.com/annkim7/autoplay-music/issues/37) · PR [#28](https://github.com/annkim7/autoplay-music/pull/28) |
| M1 | electron-vite 골격, 보안 기본값, desktop CI | [#38](https://github.com/annkim7/autoplay-music/issues/38) · PR [#29](https://github.com/annkim7/autoplay-music/pull/29) |
| M2a | 사이드카와 실행 전 안전장치, 가짜 명령(fakebin) | [#39](https://github.com/annkim7/autoplay-music/issues/39) · PR [#30](https://github.com/annkim7/autoplay-music/pull/30), [#31](https://github.com/annkim7/autoplay-music/pull/31), [#32](https://github.com/annkim7/autoplay-music/pull/32) |
| M2b | 사이드카 관리자, 모드 판정, `spawnChild` | [#40](https://github.com/annkim7/autoplay-music/issues/40) · PR [#33](https://github.com/annkim7/autoplay-music/pull/33), [#34](https://github.com/annkim7/autoplay-music/pull/34) |
| M3 | 프록시·IPC·읽기 화면, 섞인 상태 읽기 전용 | [#41](https://github.com/annkim7/autoplay-music/issues/41) · PR [#35](https://github.com/annkim7/autoplay-music/pull/35), [#36](https://github.com/annkim7/autoplay-music/pull/36) |
| M4 | 편집·저장·적용, 409 확인, 적용 전 백업 | [#42](https://github.com/annkim7/autoplay-music/issues/42) · PR [#43](https://github.com/annkim7/autoplay-music/pull/43), [#44](https://github.com/annkim7/autoplay-music/pull/44) |
| M5 | 메뉴 막대, 다음 알람, 재생·정지, 앱 설정 | [#45](https://github.com/annkim7/autoplay-music/issues/45) · PR [#46](https://github.com/annkim7/autoplay-music/pull/46), [#49](https://github.com/annkim7/autoplay-music/pull/49) |
| M6 | Playwright E2E(sandbox), CI 정리 | [#57](https://github.com/annkim7/autoplay-music/issues/57) · PR [#58](https://github.com/annkim7/autoplay-music/pull/58), [#59](https://github.com/annkim7/autoplay-music/pull/59) |
| M6b | 로컬 패키징(.app), 실기기 확인 | [#60](https://github.com/annkim7/autoplay-music/issues/60) · PR [#61](https://github.com/annkim7/autoplay-music/pull/61) |
| M7 | `.dmg`, 앱 아이콘, v5.0 릴리스 | [#62](https://github.com/annkim7/autoplay-music/issues/62) · PR [#63](https://github.com/annkim7/autoplay-music/pull/63) |
| 디자인 | 포스터 화면(P8·P10), 설정 패널 | [#65](https://github.com/annkim7/autoplay-music/issues/65) · PR [#66](https://github.com/annkim7/autoplay-music/pull/66), [#67](https://github.com/annkim7/autoplay-music/issues/67) · PR [#68](https://github.com/annkim7/autoplay-music/pull/68) |
| M8 | 이 문서, README, 스크린샷 | [#64](https://github.com/annkim7/autoplay-music/issues/64) |

디자인(#65·#67)은 v5.0 릴리스 뒤에 들어갔습니다. 그래서 [v5.0 릴리스](https://github.com/annkim7/autoplay-music/releases/tag/v5.0)의 dmg는 디자인 전 화면이고, README의 스크린샷은 `main` 기준입니다.

### 실기기에서 바로잡힌 가정

- **패키징하면 사이드카를 못 띄웁니다.** `sidecar.py`가 `app.asar` 안에 들어가면 시스템 Python이 읽지 못하고, 보안 스위치(Fuse) 때문에 asar를 끌 수도 없었습니다. `Contents/Resources/python/`으로 뺐습니다([#60](https://github.com/annkim7/autoplay-music/issues/60), decisions "M6b 결정").
- **dmg 배경은 폴더가 아니라 파일이었습니다.** 실제 dmg를 마운트해 보니 `.background` 폴더가 아니라 `.background.tiff` 파일이어서, 검사의 허용 목록을 실측대로 고쳤습니다([#62](https://github.com/annkim7/autoplay-music/issues/62), decisions "M7 결정").
- **같은 Mac에서 빌드한 앱에 Gatekeeper 경고가 뜨는지는 단정하지 않았습니다.** 처음 계획의 "경고 없이 열린다"를 리뷰가 지적해, 체크리스트에 기록 칸을 두고 실제 결과를 적게 했습니다([#60 리뷰 대응](https://github.com/annkim7/autoplay-music/issues/60)).

### 기존 알람 코드는 바뀌지 않았다

v5 작업은 `desktop/`·`.github/`·`release-notes/`·`docs/` 안에서 했습니다. 그 밖에서 `v4.0..v5.0` 사이에 바뀐 파일은 셋이고, 모두 따로 승인받은 [#47](https://github.com/annkim7/autoplay-music/issues/47)(볼트 노트 기록 끄기, 커밋 `d3f15b3`)입니다.

```
$ git diff --stat v4.0 v5.0 -- jazz_settings.py jazz_settings.html jazz_app.py
(출력 없음)

$ git diff --name-only v4.0 v5.0 | grep -v '^desktop/\|^\.github/\|^release-notes/\|^docs/'
README.md
jazz.sh
tests/test_jazz.sh

$ git log --oneline v4.0..v5.0 -- README.md jazz.sh tests/test_jazz.sh
d3f15b3 fix(jazz): 볼트 노트 기록을 끄고 jazz.log에만 남기기, legacy-unchanged는 승인 해시로 고정 (Closes #47)
```

CI의 `legacy-unchanged` 검사가 기존 알람 파일과 `tests/`를 매번 v4.0 기준(`d48489a`)과 비교하고, `jazz.sh`·`tests/test_jazz.sh`는 #47에서 승인한 해시로 고정합니다(안전 규칙 S2, `.github/workflows/desktop.yml`).

## 숫자

- 테스트: desktop Vitest 994개(48개 파일, M7 시점), 사이드카 unittest, Playwright E2E(sandbox, `main` push에서만), 기존 시나리오·설정 서버 테스트([v5.0 릴리스 노트](../release-notes/v5.0.md#테스트))
- 안전 규칙 S1~S24([safety-rules.md](desktop/safety-rules.md)), ADR 3개([목록](adr/README.md))
- 결정 기록: 열린 질문 Q1~Q9와 마일스톤별 결정([decisions.md](desktop/decisions.md))

## 남은 일

- M9(선택): Developer ID 서명·공증·자동 업데이트. Apple Developer Program 구매를 보류해서(Q1) 지금은 같은 Mac에서 쓰는 데모용입니다.
- pywebview 앱(`jazz_app.py`) 삭제 판단(Q3, M9/v5.1).
- 디자인이 들어간 새 릴리스.
- [#14](https://github.com/annkim7/autoplay-music/issues/14) 여러 알람에 Mac 깨우기(pmset 반복 예약 1개 제한).
