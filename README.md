# 🎷 jazz-alarm — macOS 재즈 알람 자동화

매일 정해진 시각에 Brave에서 YouTube 재즈를 찾아 재생하고, 정해진 시각에 끄는 개인 자동화 도구입니다.
`bash` + AppleScript + `launchd` + `pmset`으로 동작하고, 설정은 Mac 앱 **Autoplay Jazz**(v5, Electron) 또는 로컬 웹 화면에서 바꿉니다.

이 레포는 **완성된 도구**보다 **만들어진 과정**을 보여 주려고 정리했습니다.
한 줄짜리 파일럿 스크립트가 실행 로그를 근거로 개선되고, **구현 AI와 검수 AI를 분리한 협업**으로 실제 Mac에서만 드러나는 버그까지 잡아 가는 과정이 커밋, 이슈, PR에 그대로 남아 있습니다.

<p align="center"><img src="docs/images/v5/poster-light.jpg" width="720" alt="Autoplay Jazz 앱의 알람 화면"></p>
<p align="center"><sub>v5 데스크톱 앱 Autoplay Jazz. 알람마다 시작·종료 시각, 요일, 검색어를 정함 (개발용 sandbox의 예제 데이터)</sub></p>

**목차:** [한눈에 보기](#한눈에-보기) · [데스크톱 앱](#데스크톱-앱-autoplay-jazz-v5) · [설치](#설치-macos) · [사용법](#사용법) · [파일 구성](#파일-구성) · [테스트](#테스트) · [진행 과정](#진행-과정) · [기술적으로 흥미로웠던 문제](#기술적으로-흥미로웠던-문제) · [AI 협업 방식](#ai-협업-방식-요약) · [한계](#한계와-다음-할-일)

---

## 한눈에 보기

| | |
|---|---|
| **문제** | 아침마다 직접 음악을 트는 일을 자동화하고 싶었음. 이후 저녁 수면용 알람, 설정 화면 요구가 추가됨 |
| **기술** | Bash(macOS 3.2 호환), AppleScript, launchd, pmset, Python 표준 라이브러리 HTTP 서버, Vanilla JS / v5 앱: Electron, React(TypeScript), Vitest, Playwright |
| **기간** | 2026-11-01 파일럿 → 11-24 v3 (실사용 23일분 로그 기반) → 12-04 v4 → 12-18 v5 Electron 앱 |
| **역할 분담** | 나: 요구사항·판단·실기기 테스트·리뷰 조율 / Claude: 구현·문서 / 검수 AI: 독립 리뷰. v4부터는 Claude(계획·구현)와 Cursor(리뷰)를 나눔 ([자세히](docs/ai-collaboration.md)) |
| **테스트** | `jazz.sh` 시나리오 15개(검사 35개) + 설정 서버 단위·통합 테스트 52개 + 데스크톱 앱 진입점 테스트 19개(pywebview 미설치 시 3개 건너뜀). CI에서 Ubuntu와 **macOS(bash 3.2)** 모두 실행. v5 앱은 Vitest 994개(M7 시점)와 Playwright E2E를 따로 실행([desktop/README.md](desktop/README.md)) |

---

## 데스크톱 앱 Autoplay Jazz (v5)

설정 화면과 메뉴 막대(트레이)를 갖춘 Mac 앱입니다. Electron + React(TypeScript)로 만들었고, 기존 `jazz_settings.py`를 고치지 않고, 앱이 따로 띄우는 설정 서버(사이드카)로 감싸서 씁니다. 알람을 실제로 예약하는 방식(launchd·pmset·`jazz.sh`)은 v4.0과 같습니다. 만든 과정과 12/4 사고 사후 검토는 [05 문서](docs/05-v5-electron.md)에 있습니다.

<p align="center">
  <img src="docs/images/v5/poster-dark.jpg" width="49%" alt="다크 모드 알람 화면">
  <img src="docs/images/v5/panel.jpg" width="49%" alt="설정 패널 알람 탭">
</p>
<p align="center"><sub>왼쪽: 다크 모드. 오른쪽: 설정 패널(볼륨·Mac 깨우기·재생 테스트). 위쪽 "개발용 sandbox" 안내는 테스트 모드에서만 보입니다.</sub></p>

<p align="center"><img src="docs/images/v5/demo.gif" width="720" alt="시작 시각을 5분 늦추고 적용하는 데모"></p>
<p align="center"><sub>데모(10초): 시작 시각 +5분 → 적용 → 적용 결과(예약 등록)와 "적용됨" 표시. sandbox라 실제 예약은 바뀌지 않습니다.</sub></p>

> 화면은 `main` 기준입니다. 이 디자인([#65](https://github.com/annkim7/autoplay-music/issues/65)·[#67](https://github.com/annkim7/autoplay-music/issues/67))은 [v5.1](https://github.com/annkim7/autoplay-music/releases/tag/v5.1)부터 들어 있고, [v5.0 dmg](https://github.com/annkim7/autoplay-music/releases/tag/v5.0)는 이전 화면입니다.

**할 수 있는 일**
- **알람 편집:** 포스터 화면에서 시각·요일·검색어를 바꾸고, 오른쪽 설정 패널에서 볼륨·Mac 깨우기·켜고 끄기를 정합니다. 화면에는 초안과 적용된 설정이 구분되어 보입니다.
- **적용:** 적용 직전에 자동 백업을 만듭니다(최근 20개). 사라지는 예약이 있거나 복사본 폴더에서 적용하려 하면 Mac 기본 확인 창으로 먼저 묻습니다.
- **메뉴 막대:** 다음 알람 시각, 재생 테스트·정지, 설정 열기. 창을 닫으면 Dock 아이콘이 사라지고 메뉴 막대에 남습니다.
- **앱 설정:** 로그인 시 자동 실행, 창 없이 시작, 메뉴 막대에 다음 알람 시각 표시(모두 기본 꺼짐), 화면 모드(시스템·라이트·다크).

**설치**
1. 먼저 아래 [설치 (macOS)](#설치-macos)대로 `~/scripts`에 받아 둡니다. 앱은 이 폴더(지금 launchd 예약이 가리키는 `jazz.sh`의 폴더, 예약이 없으면 `~/scripts`)에 연결하고, 파일을 설치하거나 복사하지 않습니다. `jazz_settings.py`·`jazz.sh`가 없으면 설정 서버를 띄우지 않고 그 사실을 알려 줍니다. 예약이 여러 폴더를 가리키는 "섞인 상태"면 적용할 수 없게 읽기 전용으로 엽니다(안전 규칙 S16).
2. [Releases](https://github.com/annkim7/autoplay-music/releases)에서 `Autoplay-Jazz-<버전>-arm64.dmg`를 받아 열고, **Autoplay Jazz**를 응용 프로그램 폴더로 끌어 넣습니다.
3. **Apple Silicon(M1 이후) Mac 전용**입니다. Python은 들어 있지 않고 시스템 `/usr/bin/python3`를 씁니다.
4. **ad-hoc 서명**(Apple 공증 없음)이라 같은 Mac에서 쓰는 데모용입니다. 처음 열면 "'Autoplay Jazz'을(를) 열지 않음" 경고가 뜨고 버튼은 **완료**뿐입니다. 완료를 누른 뒤 **시스템 설정 › 개인정보 보호 및 보안** 맨 아래 "Mac을 보호하기 위해 'Autoplay Jazz'을(를) 차단했습니다." 옆의 **그래도 열기**를 누르고, 한 번 더 뜨는 확인 창에서 **그래도 열기**를 누릅니다. (macOS 27.3, v5.0 dmg로 확인)

**안전 설계** (자세히: [05 문서](docs/05-v5-electron.md#v5에서-구조로-막은-것), [안전 규칙](docs/desktop/safety-rules.md))
- 세 가지 모드: `sandbox`(개발·테스트, 가짜 홈과 가짜 `launchctl`·`pmset`·`osascript`), `live-readonly`(저장·적용·재생·정지를 막음), `live`(패키징된 앱에서만)
- 실제 예약은 **"적용"에서만** 바뀝니다. sandbox에서는 사이드카가 기존 모듈을 불러오기 전에 홈·명령 경로·사용자 이름을 검사하고, 어긋나면 서버를 띄우지 않습니다(S10).
- 패키지에 가짜 명령·개발용 홈·테스트 파일이 들어가지 않는지 `npm run inspect:package`로 검사합니다.
- v5 작업 동안 기존 알람 파일(`jazz_settings.py`·`jazz_settings.html`·`jazz_app.py`)은 바뀌지 않았습니다. `jazz.sh`는 따로 승인한 [#47](https://github.com/annkim7/autoplay-music/issues/47)만 바뀌었습니다([확인 명령](docs/05-v5-electron.md#기존-알람-코드는-바뀌지-않았다)).

개발·테스트 방법: [desktop/README.md](desktop/README.md)

---

## 설치 (macOS)

### 준비물

- **macOS** — 설정 서버는 macOS가 아니면 "macOS 전용입니다."를 출력하고 종료합니다.
- **Brave Browser** — 메뉴에서 **보기 > 개발자 > Apple Events의 자바스크립트 허용**을 켭니다. `jazz.sh`가 AppleScript로 탭 안에서 JavaScript를 실행하기 때문입니다.
- **`/usr/bin/python3`** — `jazz_settings.command`가 이 경로의 python3를 사용합니다. 없으면 `xcode-select --install`로 설치합니다. 표준 라이브러리만 쓰므로 `pip install`은 필요 없습니다. (구 방식인 [pywebview 창](#구-방식-v40-pywebview)만 가상환경과 pywebview가 필요합니다.)
- **자동화(Automation) 권한** — `jazz.sh`는 AppleScript(`osascript`)로 Brave를 제어합니다. 처음 Mac에서 실행하면 macOS가 Brave 제어를 허용할지 묻거나 막는 경우가 많습니다. 재생이 안 되거나 `jazz.log`에 `탭 만들기 실패: …`가 보이면 **시스템 설정 > 개인정보 보호 및 보안 > 자동화**에서 Brave 제어를 요청한 앱(터미널, python3, bash 등)에 Brave가 허용되어 있는지 확인하세요.

### 받기

```bash
git clone <this repo> ~/scripts
cd ~/scripts
```

> **왜 꼭 `~/scripts`인가요?**
> `jazz.sh`는 로그를 항상 `~/scripts/jazz.log`에 씁니다(경로 고정). 설정 화면의 "현재 상태" 패널은 **레포 폴더 안의** `jazz.log`를 읽습니다.
> 다른 위치에 받으면 알람은 동작해도 화면에 로그가 보이지 않습니다.
> `~/scripts` 폴더가 아예 없으면 `jazz.log`를 열지 못해 그 로그는 남지 않습니다. 스크립트는 멈추지 않고 계속 실행됩니다. 이때 출력은 터미널에서 직접 실행했다면 터미널로 가고, launchd 예약 실행이면 따로 저장되지 않습니다(LaunchAgent에 출력 경로를 지정하지 않음).

---

## 사용법

### 1. 설정 화면 열기

```bash
./jazz_settings.command        # Finder에서 더블클릭해도 됩니다
# 또는
python3 jazz_settings.py
```

- 브라우저에 `http://127.0.0.1:8765` 설정 화면이 열립니다.
- 이미 실행 중이면 새로 띄우지 않고 기존 화면만 엽니다. 포트 8765를 다른 프로그램이 쓰고 있으면 안내 문구를 출력하고 종료합니다.
- 터미널 창을 닫거나 `Ctrl+C`를 누르면 **설정 서버만** 꺼집니다. 이미 적용한 알람은 launchd가 실행하므로 서버 없이도 울립니다.

#### 구 방식 (v4.0 pywebview)

<p align="center"><img src="docs/images/settings.png" width="480" alt="v1~v4 설정 화면"></p>
<p align="center"><sub>v1~v4의 설정 화면(브라우저·pywebview 공통, 예시 데이터)</sub></p>

> v5부터는 [Autoplay Jazz 앱](#데스크톱-앱-autoplay-jazz-v5)을 쓰세요. 아래 pywebview 창은 v4.0 방식으로 남겨 둔 것이고, 정리 여부는 나중에 판단합니다([decisions.md Q3](docs/desktop/decisions.md#열린-질문-q1q9)).

브라우저 탭 대신 별도의 Mac 앱 창([pywebview](https://pywebview.flowrl.com/))에 같은 설정 화면을 띄울 수 있습니다. 화면과 기능(조회·저장·적용·재생/종료 테스트)은 브라우저 방식과 같습니다.

처음 한 번, 레포 폴더에서 가상환경을 만들고 pywebview를 설치합니다.

```bash
python3 -m venv .venv                          # Homebrew Python 3.13에서 확인
.venv/bin/pip install -r requirements-app.txt  # pywebview (+ macOS용 pyobjc)
```

그다음부터는 이렇게 실행합니다.

```bash
./jazz_app.command             # Finder에서 더블클릭해도 됩니다
# 또는
.venv/bin/python jazz_app.py
```

- 앱은 `jazz_settings.py`의 설정 서버를 백그라운드 스레드에서 띄우고, 앱 창에 `http://127.0.0.1:8765`를 불러옵니다. 토큰·Host 검사도 브라우저 방식과 같습니다.
- 설정 서버가 이미 떠 있으면(예: 브라우저 방식으로 연 상태) 새로 띄우지 않고 그 서버를 창에 표시합니다. 이때 창을 닫아도 그 서버는 꺼지지 않습니다.
- 포트 8765를 다른 프로그램이 쓰고 있으면 브라우저 방식과 같은 안내 문구를 출력하고 종료합니다.
- 창을 닫으면 **앱이 직접 띄운 설정 서버만** 꺼집니다. 이미 적용한 알람은 launchd가 계속 실행합니다.
- 앱은 **한 번만** 실행하는 것을 권장합니다. 앱을 두 번 띄우면 두 번째 창은 첫 번째 앱의 서버를 재사용하므로, 첫 번째 창을 닫으면 두 번째 창의 서버도 꺼집니다(브라우저 방식에서 터미널을 닫았을 때와 같음). 이때는 남은 창을 닫고 앱을 다시 실행하세요.
- 화면에서 바꾸고 저장하지 않은 채 창을 닫으면(`Cmd+W`, `Cmd+Q`) "저장하지 않은 변경이 있습니다. 창을 닫을까요?" 확인 창이 뜹니다. 앱 창에서는 브라우저의 닫기 경고(`beforeunload`)가 동작하지 않아 앱이 0.5초마다 화면의 변경 여부를 읽어 대신 띄웁니다. 그래서 바꾸자마자(0.5초 안에) 닫으면 확인 창 없이 닫힐 수 있습니다.
- 지원 Python: 앱 창은 `.venv`의 Python(Homebrew Python 3.13 + pywebview 6.2.1에서 확인)을 씁니다. 기본 `/usr/bin/python3`(3.9)에는 pywebview가 없고, 그 위에 설치하는 경우는 확인하지 않았습니다. `.venv`가 없으면 `jazz_app.command`가 설치 방법을 안내하고 종료합니다.
- `.app` 번들이 아니라서 Dock에는 Python 아이콘으로 보이고, 실행한 터미널 창도 함께 열립니다.

### 2. 알람 편집

알람마다 이름, 켜기/끄기, 시작·종료 시간(종료는 비워 둘 수 있음), 요일, YouTube 검색어, 볼륨(0~100, 비우면 그대로), **Mac 깨우기**를 정합니다.
화면 위쪽의 **미리 깨우기**(0~60분)는 "Mac 깨우기"를 켠 알람의 시작 몇 분 전에 Mac을 깨울지 정합니다.

- 알람은 최대 20개까지 만들 수 있습니다.
- "Mac 깨우기"는 **켜진 알람 중 하나에만** 지정할 수 있습니다 (pmset 반복 예약 제한, [#14](https://github.com/annkim7/autoplay-music/issues/14)).
- 종료 시간이 시작보다 이르면(예: 22:00 → 00:00) 다음 날 종료로 예약됩니다.
- 화면에는 알람 ID 입력 칸이 없습니다. ID가 없는 새 알람은 저장할 때 서버가 `a` + 무작위 16진수 8자리로 정합니다. ID `test`는 재생 테스트 전용으로 예약되어 있어서, `alarms.json`에 `"id": "test"`인 알람이 있으면 저장할 때 무작위 ID로 바뀝니다.

### 3. 저장과 적용

| 버튼 | 하는 일 |
|---|---|
| **설정만 저장** | `alarms.json`(초안)만 저장합니다. 실제 예약은 바뀌지 않습니다. |
| **저장하고 적용** | 초안 저장 + `alarms/<id>.conf` 생성 + LaunchAgent 등록 + pmset 깨우기 설정. pmset 값이 실제로 바뀔 때만 관리자 암호 창이 뜹니다. |
| **▶ 지금 재생 테스트** | 화면의 **현재 값**으로 `alarms/test.conf`를 만들고 `jazz.sh start test --force`를 실행합니다(저장하지 않아도 됨). |
| **■ 테스트 탭 닫기** | `jazz.sh stop test`를 실행해 재생 테스트로 연 탭을 닫습니다. |

- 적용 도중 launchd 등록이 실패하면 예약과 conf 파일을 적용 전 상태로 되돌립니다. pmset만 실패하면(예: 암호 창 취소) 예약은 적용된 채로 두고 경고를 보여 줍니다.
- **기존 예약 주의:** 적용하면 이 `jazz.sh`를 실행하는 다른 LaunchAgent(예: 예전 버전의 `com.user.jazz`)를 레포 폴더에 `launchagent_backup_<파일이름>`으로 백업한 뒤 제거합니다.

#### 복사본 폴더에서 적용할 때 (경고·확인)

> 이 절은 브라우저·pywebview 방식 기준입니다. v5 앱은 섞인 상태면 확인 후 적용 대신 읽기 전용으로 엽니다([데스크톱 앱](#데스크톱-앱-autoplay-jazz-v5)).

설정 서버는 **자기 폴더**의 `alarms.json`·`jazz.sh`를 씁니다. 그래서 개발용 worktree나 다른 곳에 받은 복사본에서 화면을 열면 실제 설정 대신 그 폴더의 설정(없으면 기본값)이 보입니다. 이 상태에서 적용하면 실제 알람 예약이 그 폴더 기준으로 다시 쓰이고, 그 폴더 설정에 없는 알람 예약은 삭제됩니다.
이를 막기 위해 서버는 다음과 같이 **실제 설치 위치**를 정하고, 자기 폴더와 비교합니다.

- 실제 설치 위치 = 지금 `~/Library/LaunchAgents`의 예약이 실행하는 `jazz.sh`의 폴더. `com.<사용자이름>.jazz.*`뿐 아니라 예전 이름의 예약(`com.user.jazz` 등)도 이름이 `jazz.sh`인 파일을 실행하면 포함합니다. 그런 예약이 하나도 없으면(처음 설치) `~/scripts`.
- 이 폴더가 실제 설치 위치와 **정확히 하나로 일치**할 때만 평소처럼 적용합니다. 예약들이 여러 폴더를 가리키는 섞인 상태라면 `~/scripts`에서 열어도 확인을 묻습니다.
- 일치하지 않으면 화면을 열 때부터 빨간 배너("복사본에서 실행 중")로 두 폴더 경로를 보여 줍니다. 터미널(브라우저 방식, 또는 앱이 직접 서버를 띄운 경우)에도 같은 경고를 출력합니다.
- 이때 **저장하고 적용**을 누르면 서버는 저장·conf·launchd·pmset 중 **아무것도 바꾸지 않고** 확인을 요청합니다(HTTP 409). 화면이 "이 폴더 / 지금 예약이 실행하는 폴더"를 보여 주는 확인 창을 띄우고, **확인**을 눌렀을 때만 화면이 본 두 경로를 함께 보내 적용합니다. 그사이 예약 상태가 바뀌었으면 다시 묻습니다. **취소**하면 아무것도 바뀌지 않습니다. 적용에 성공하면 이 폴더가 실제 위치가 되므로 배너는 바로 사라집니다.
- 확인하고 적용해도 **다른 폴더의 `jazz.sh`를 실행하는 예전 이름의 예약**(예: `com.user.jazz`)은 지우지 않습니다(파일 이름만으로 다른 폴더의 예약을 지우지 않기 위해). 그 예약은 폴더마다 `state/`가 달라 실행 잠금이 공유되지 않으므로 함께 울릴 수 있습니다. 확인 창과 README의 이 안내로만 알립니다.
- 이 확인은 실수를 막는 화면 단계이지 보안 경계가 아닙니다. 토큰을 아는 로컬 요청(curl 등)은 현재 경로를 그대로 보내 확인 창을 건너뛸 수 있습니다. 서버는 보낸 경로가 지금 값과 같은지만 검사합니다.
- **설정만 저장**은 그 폴더의 `alarms.json`만 바꾸고 예약에는 영향이 없으므로 막지 않습니다(배너는 그대로 보임). 재생 테스트도 그 폴더의 `jazz.sh`로 실행될 뿐 예약은 바꾸지 않습니다.
- 브라우저 방식과 데스크톱 앱은 같은 서버를 쓰므로 둘 다 이 확인을 거칩니다. 실제 알람을 바꿀 때는 `~/scripts`에서 연 화면을 쓰세요.

### 4. `jazz.sh` 직접 실행 (선택)

평소에는 launchd가 실행하지만, 터미널에서 직접 돌려 볼 수도 있습니다.

```bash
./jazz.sh start <알람ID>            # 재생 (켜짐·요일·늦은 실행 검사 후)
./jazz.sh start <알람ID> --force    # 위 검사를 건너뛰고 바로 재생
./jazz.sh stop  <알람ID>            # 이 알람이 연 탭 닫기
./jazz.sh                           # 인자 없음 = start morning (예전 예약과 호환)
```

- 알람ID는 영문 소문자·숫자·`_`·`-`만 쓸 수 있습니다.
- `morning`은 conf 파일이 없어도 기본값(`jazz playlist`, 매일)으로 실행됩니다. 다른 ID는 `alarms/<id>.conf`가 있어야 하므로 먼저 설정 화면에서 적용해야 합니다.
- 출력은 화면이 아니라 `~/scripts/jazz.log`에 쌓입니다.
- 실행 기록은 `jazz.log`에만 남습니다. 1MB가 넘으면 `jazz.log.1`로 한 번 넘기므로 최근 두 파일만 남습니다. 예전에는 Obsidian 볼트 노트에도 썼지만 #47에서 뺐고, 이미 쌓인 노트는 지우지 않고 그대로 둡니다.

---

## 파일 구성

### 레포에 들어 있는 파일

| 경로 | 설명 |
|---|---|
| [`jazz.sh`](jazz.sh) | 실제 재생·종료 스크립트. `start\|stop <id> [--force]`. 새 탭을 직접 만들어 그 탭 id에서만 JS를 실행하고, 알람별 잠금·중단 요청으로 start/stop 충돌을 막습니다. |
| [`jazz_settings.py`](jazz_settings.py) | `127.0.0.1:8765` 로컬 설정 서버(Python 표준 라이브러리). 입력 검증 → 저장/적용 → launchd·pmset 등록. |
| [`jazz_settings.html`](jazz_settings.html) | 설정 화면(Vanilla JS). 서버 API만 호출하며, 서버가 실행마다 바뀌는 토큰을 넣어 전달합니다. |
| [`jazz_settings.command`](jazz_settings.command) | 더블클릭 실행기. 레포 폴더로 이동해 `/usr/bin/python3 jazz_settings.py`를 실행합니다. |
| [`jazz_app.py`](jazz_app.py) | (구 방식) pywebview 앱 진입점. 같은 설정 서버를 띄우거나 재사용하고 pywebview 창에 표시합니다. |
| [`jazz_app.command`](jazz_app.command) | (구 방식) 앱 더블클릭 실행기. 레포 폴더의 `.venv/bin/python jazz_app.py`를 실행합니다. |
| [`requirements-app.txt`](requirements-app.txt) | pywebview 앱(구 방식) 전용 의존성. 브라우저 방식에는 필요 없습니다. |
| [`alarms.example.json`](alarms.example.json) | `alarms.json` 형식 예시(아침 알람 + 자정을 넘기는 수면 알람). 서버가 자동으로 읽지는 않으며, `alarms.json`이 없으면 서버는 아침 알람 하나만 있는 기본값을 보여 줍니다. 예시로 시작하려면 `cp alarms.example.json alarms.json` 후 설정 화면을 여세요. |
| [`tests/`](tests/) | `test_jazz.sh`(jazz.sh 시나리오), `test_settings.py`(설정 서버 단위·통합), `test_app.py`(앱 진입점, pywebview 없이 가짜 창으로), `fakebin/`(가짜 `osascript`·`date`·`sleep`·`caffeinate`) |
| [`desktop/`](desktop/) | v5 Electron 앱 Autoplay Jazz: `src/`(main·preload·renderer), `python/sidecar.py`(기존 `jazz_settings.py`를 감싸는 사이드카), 테스트·E2E·패키징 설정. 자세히: [desktop/README.md](desktop/README.md) |
| [`docs/`](docs/) | 단계별 기록(`01`~`05`), [ADR](docs/adr/README.md), [데스크톱 앱 결정·안전 규칙](docs/desktop/), [아키텍처](docs/architecture.md), [AI 협업](docs/ai-collaboration.md), [검수 원문](docs/review/), [로그 근거](docs/evidence/log-excerpts.md), 스크린샷(`images/`) |
| [`release-notes/`](release-notes/) | 버전별 릴리스 노트 `v0.1.md` ~ `v5.1.md`, 그리고 태그·GitHub 릴리스를 만드는 `create-releases.sh`(관리자용, `gh` 로그인 필요, 원본 레포 대상) |
| [`.github/workflows/test.yml`](.github/workflows/test.yml) | push·PR마다 Ubuntu와 macOS에서 테스트와 문법 검사 실행 |
| [`.github/workflows/desktop.yml`](.github/workflows/desktop.yml) | v5 앱의 typecheck·lint·Vitest·사이드카 테스트·빌드, 안전 검사(기존 파일 무변경 등), `main` push에서 E2E |

### 실행하면 생기는 파일

`alarms.json`, `alarms/`, `state/`, `jazz.log*`, `.venv/`는 `.gitignore`에 들어 있습니다. 단, `alarms.json.broken-*`와 `launchagent_backup_*.plist`는 무시 목록에 없어 `git status`에 새 파일로 보이니 커밋하지 않도록 주의하세요.

| 경로 | 설명 |
|---|---|
| `alarms.json` | 설정 초안. 화면이 읽고 씁니다. 깨져 있으면 `alarms.json.broken-<시각>`으로 보존하고 기본값을 보여 줍니다. |
| `alarms/<id>.conf` | 적용된 알람 설정. `jazz.sh`가 `source`하지 않고 `KEY=VALUE`로 읽습니다. `test.conf`는 재생 테스트용입니다. |
| `state/applied.json` | 마지막으로 적용한 설정. 초안과 다르면 화면에 "아직 예약에 적용되지 않은 변경이 있습니다. “저장하고 적용”을 눌러야 실제 알람이 바뀝니다." 배너가 뜹니다. |
| `state/pmset_applied.txt`, `state/launchd_broken.json` | 마지막 pmset 적용 값 / 롤백 중 재등록에 실패해 지금 예약되지 않은 항목 |
| `state/<id>.lock/`, `<id>.cancel`, `<id>.tab` | 실행 잠금 / 중단 요청 / 연 탭 기록(탭 id, 영상 id, 시작 시각) |
| `jazz.log`, `jazz.log.1` | 실행 로그. 1MB를 넘으면 `jazz.log.1`로 넘깁니다. |
| `launchagent_backup_*.plist` | 적용 시 제거한 기존 LaunchAgent의 백업 |
| `~/Library/LaunchAgents/com.<사용자이름>.jazz.<id>.start.plist` / `.stop.plist` | 알람별 launchd 예약 (레포 밖) |

### 구조

```mermaid
flowchart TB
  UI[jazz_settings.html] -- "fetch + X-Token" --> S[jazz_settings.py<br/>127.0.0.1:8765]
  S -- 저장 --> J[(alarms.json<br/>초안)]
  S -- 적용 --> C[(alarms/&lt;id&gt;.conf)]
  S -- 적용 --> L[LaunchAgents<br/>com.&lt;user&gt;.jazz.&lt;id&gt;.start/stop]
  S -- "적용 (관리자 암호)" --> P[pmset repeat wakeorpoweron]
  L -- 예약 시각 --> X[jazz.sh start/stop &lt;id&gt;]
  X -- 읽기 --> C
  X -- "AppleScript (탭 id 고정)" --> B[Brave / YouTube]
  X --> ST[(state/: 잠금·중단 요청·탭 기록)]
```
자세히: [docs/architecture.md](docs/architecture.md)

---

## 테스트

macOS나 Brave가 없어도 돌아갑니다. `tests/fakebin/`의 가짜 명령이 `osascript`·`date`·`sleep`·`caffeinate`를 대신합니다.

```bash
bash tests/test_jazz.sh                        # jazz.sh 시나리오 15개 (검사 35개)
python3 -m unittest -v tests/test_settings.py  # 설정 서버 단위·통합 테스트 52개 (복사본 적용 확인 포함)
python3 -m unittest -v tests/test_app.py       # 데스크톱 앱 진입점 19개 (가짜 창으로. pywebview가 없으면 실제 API 확인 3개는 건너뜀)
bash -n jazz.sh && python3 -m py_compile jazz_settings.py jazz_app.py && bash -n jazz_app.command   # 문법 검사 (CI와 동일)
```

- `test_jazz.sh`는 마지막에 `결과: 32 통과, 0 실패`처럼 요약을 출력합니다.
- `test_app.py`는 실제 창을 띄우지 않습니다. 빈 포트에서 서버 시작·창 닫으면 정리, 이미 떠 있는 설정 서버 재사용, 다른 프로그램이 포트를 쓸 때 종료, pywebview 미설치 안내, 저장 안 한 변경이 있을 때 닫기 확인(닫기 처리기가 메인 스레드에서 JS를 부르지 않는지 포함)을 확인합니다. `.venv`로 실행하면 실제 pywebview API와 맞는지도 확인합니다. 실제 창 표시는 수동으로 확인해야 합니다.
- CI는 `/bin/bash`로 실행하므로 macOS 러너에서는 **bash 3.2**로 돕니다. 한글 URL 인코딩 버그([#7](https://github.com/annkim7/autoplay-music/issues/7))는 bash 3.2에서만 재현되기 때문입니다. 로컬 Mac에서도 `/bin/bash tests/test_jazz.sh`로 같은 조건을 만들 수 있습니다.
- v3.0 시점의 테스트(시나리오 검사 21개 + 단위·통합 25개)를 v2.1 코드에 돌리면 18개가 실패했습니다. 테스트가 실제 버그를 잡는다는 확인입니다([v3.0 노트](release-notes/v3.0.md)).
- 가짜 명령으로 확인할 수 없는 실제 Brave, launchd, pmset 동작은 [#15 실기기 검증 체크리스트](https://github.com/annkim7/autoplay-music/issues/15)로 확인했습니다(9개 항목 완료, 2026-11-25). 검증 중 나온 수정 2건은 v3.2에 반영했습니다.

---

## 진행 과정

| 단계 | 발견한 문제 (근거) | 결정 | 기록 |
|---|---|---|---|
| **v0 파일럿** | 첫 실행에서 클릭 실패, 자동재생 차단 ([로그](docs/evidence/log-excerpts.md)) | 대기 루프, 음소거 후 소리 켜기 | [01-pilot](docs/01-pilot.md) · [#1](https://github.com/annkim7/autoplay-music/issues/1) [#2](https://github.com/annkim7/autoplay-music/issues/2) |
| **v1 설정 화면** | 08:00 예약이 10~13분 늦게 실행된 날 7번 ([로그](docs/evidence/log-excerpts.md)) | pmset 미리 깨우기, HTML 설정 화면 | [02-settings-ui](docs/02-v1-settings-ui.md) · [#3](https://github.com/annkim7/autoplay-music/issues/3) [#4](https://github.com/annkim7/autoplay-music/issues/4) |
| **v2 다중 알람** | 저녁 알람(22:00~00:00) 요청 | 알람별 start/stop 예약, 늦은 실행 건너뛰기 | [03-multi-alarm](docs/03-v2-multi-alarm.md) · [#5](https://github.com/annkim7/autoplay-music/issues/5) |
| **v2.1** | 종료 테스트 실패 (실기기 테스트) | 탭 id 문자열 비교 | [#6](https://github.com/annkim7/autoplay-music/issues/6) |
| **v3 외부 검수** | 레이스 컨디션, bash 3.2 한글 깨짐, 탭 가정 오류 등 | 잠금+중단 요청, 탭 고정, 저장/적용 분리 | [04-external-review](docs/04-v3-external-review.md) · [PR](https://github.com/annkim7/autoplay-music/pulls?q=is%3Apr) · [#7](https://github.com/annkim7/autoplay-music/issues/7)~[#13](https://github.com/annkim7/autoplay-music/issues/13) |
| **v3.1 2차 검수** | 적용 도중 실패하면 부분 적용 상태로 남음, pmset 비교가 일부만 반영됨, 중단 요청 유실 | 적용 롤백, pmset 실제 값 해석, 잠금 뒤 정리 | [04-external-review](docs/04-v3-external-review.md) · [#17](https://github.com/annkim7/autoplay-music/issues/17) [#12](https://github.com/annkim7/autoplay-music/issues/12) [#19](https://github.com/annkim7/autoplay-music/issues/19) |
| **v3.2 실기기 검증** | 요일 지정 pmset 출력이 `Some days`, 영상 요소가 늦게 생기면 음소거 시작을 건너뜀 | 실제 출력 기준 비교, 영상 대기 루프 | [#15](https://github.com/annkim7/autoplay-music/issues/15) · [#20](https://github.com/annkim7/autoplay-music/pull/20) [#22](https://github.com/annkim7/autoplay-music/pull/22) |
| **v4.0 데스크톱 앱** | 설정 화면을 앱 창으로 열고 싶었음. 복사본에서 적용하면 실제 예약이 덮어쓰임 | pywebview 데스크톱 창, 복사본 적용 전 경고·확인 | [#24](https://github.com/annkim7/autoplay-music/issues/24) · [PR #25](https://github.com/annkim7/autoplay-music/pull/25) [#23](https://github.com/annkim7/autoplay-music/pull/23) |
| **v5.0 Electron 앱** | pywebview 창은 Dock에 Python 아이콘·터미널 창. 12/4 사고: 확인 창은 자동화보다 늦음 | Electron + 사이드카, 3모드·import 전 안전장치·자동 백업, 메뉴 막대, dmg | [05-v5-electron](docs/05-v5-electron.md) · [#27](https://github.com/annkim7/autoplay-music/issues/27) (M0~M8) |
| **최종 디자인** | 앱 화면을 디자인 시안(포스터·설정 패널)으로 | 화면을 바꾸고 화면 모드·⌘S 저장을 더함. 안전 장치는 그대로 | [#65](https://github.com/annkim7/autoplay-music/issues/65) [#67](https://github.com/annkim7/autoplay-music/issues/67) |

버전별 변경 내용은 [Releases](https://github.com/annkim7/autoplay-music/releases)에서 볼 수 있습니다: `v0.1` → `v1.0` → `v2.0` → `v2.1` → `v3.0` → `v3.1` → `v3.2` → `v4.0` → `v5.0` → `v5.1` (노트 원문: [release-notes/](release-notes/))

## 기술적으로 흥미로웠던 문제

**1. 잠자기 + launchd = "늦은 알람"**
launchd는 Mac이 잠든 사이 놓친 예약을 깨어난 직후 실행합니다. 그래서 아침 알람은 10여 분 늦게 울렸고, 저녁 22:00 알람이라면 다음 날 아침에 울릴 수도 있었습니다.
→ `pmset repeat wakeorpoweron`으로 미리 깨우고, 실행할 때 "예정 구간(시작~종료, 종료가 없으면 30분)을 지났는지"와 "오늘이 예정 요일인지(자정을 넘긴 경우 어제)"를 검사합니다.

**2. 실기기에서만 드러난 레이스 컨디션** ([근거 로그](docs/evidence/log-excerpts.md))
재생(start) 도중 종료(stop)가 오면, stop이 탭을 닫은 뒤에도 start가 계속 진행해 **사용자가 보던 다른 탭에 JS를 실행**했습니다.
→ 알람별 잠금(`mkdir` + pid, 죽은 잠금 회수), stop의 중단 요청 파일, start의 단계별 확인으로 고쳤습니다. 테스트에서는 가짜 `sleep`으로 실행 간격을 늘려 재현합니다.

**3. "앞 창의 활성 탭"이라는 가정**
23번 중 4번은 새로 연 YouTube 탭이 아니라 `chrome://newtab/`이 활성 탭이었습니다.
→ AppleScript로 탭을 **직접 만들고 반환된 탭 id에서만** JS를 실행하고 종료합니다.

**4. macOS bash 3.2의 부호 확장**
`printf '%02X' "'$c"`가 0x80 이상 바이트를 음수로 읽어 한글이 `%FFFFFFFFFFFFFFEC`로 깨졌습니다. Linux(bash 5) 테스트로는 잡히지 않았습니다.
→ `$((n & 255))`로 마스킹했고, CI에 macOS 러너를 추가해 회귀를 막습니다.

**5. 로컬 설정 서버 보안**
- `127.0.0.1`에만 바인딩
- Host 헤더 검사(DNS 리바인딩 방지)
- 실행마다 바뀌는 X-Token(CSRF 방지)
- 관리자 권한 명령은 정규식 화이트리스트로만 허용
- conf 파일은 `source`하지 않고 `KEY=VALUE`로 파싱(코드 주입 방지)
- 저장은 원자적으로(`os.replace`), 저장과 적용 분리

**6. 실제 시스템을 건드리는 경로가 "환경"으로 정해질 때** ([ADR-0002](docs/adr/0002-data-dir-and-safety-rules.md))
`jazz_settings.py`가 plist를 쓰는 폴더는 import 시점의 `HOME`, `launchctl`·`pmset`은 실행 시점의 `PATH`, 예약 이름은 사용자 이름으로 정해집니다. 개발용 복사본에서 적용 한 번으로 실제 예약이 바뀐 12/4 사고의 원인입니다.
→ v5 사이드카는 sandbox에서 기존 모듈을 import하기 **전에** 이 세 가지를 검사하고(S10), 자식 프로세스에는 모드별 환경만 명시적으로 넘깁니다(`process.env`를 물려주지 않음).

**7. 패키징하면 사이드카를 못 읽는 문제** ([#60](https://github.com/annkim7/autoplay-music/issues/60))
Electron은 앱 코드를 `app.asar`로 묶는데, 시스템 Python은 asar 안의 `sidecar.py`를 읽지 못합니다. 보안 스위치(Fuse `OnlyLoadAppFromAsar`) 때문에 asar를 끌 수도 없었습니다.
→ `sidecar.py`만 asar 밖 `Contents/Resources/python/`에 두고, 패키지 검사가 그 폴더에 `sidecar.py` 하나만 있는지 확인합니다.

## AI 협업 방식 (요약)

v1~v3의 흐름입니다(v4부터는 아래 Paseo 흐름).

```mermaid
flowchart LR
  H[나<br/>요구사항·판단] -->|요청| C[Claude<br/>구현·문서]
  C -->|검수용 문서<br/>미검증 항목 표시| R[검수 AI<br/>독립 리뷰·실기기 읽기 확인]
  R -->|근거 있는 지적| H
  H -->|반영 지시| C
  H -->|실기기 테스트·로그| C
```

- **구현과 검수를 다른 AI에 맡겼습니다.** 구현한 쪽이 스스로 검증하면 같은 가정을 반복하기 때문입니다. 실제로 구현 쪽이 "한글 지원 ✅"라고 적은 부분은 Linux에서만 확인된 것이었고, 검수 쪽이 Mac의 bash 3.2에서 재현해 반박했습니다.
- **AI가 쓴 결과물은 로그로 확인했습니다.** 검수 지적은 모두 실행 로그로 재확인한 뒤에 반영했습니다. 구현 쪽의 원인 추정(탭 id가 정수 범위를 넘는다는 가설) 중 하나는 실제 id 값으로 반박되었습니다.
- **검수를 받기 쉬운 문서를 요구했습니다.** 테스트 표에서 "✅ 통과"와 "❌ 미검증(실기기 필요)"을 구분하게 했고, 그 경계가 곧 검수 범위가 되었습니다.

- **v4부터는 Paseo에서 Claude(계획·구현)와 Cursor(리뷰)를 나눠 띄웠습니다.** 마일스톤마다 이슈 댓글로 계획 → 리뷰 → 반영을 거치고, 결정(D1~Dn)은 내가 승인한 뒤에만 구현했습니다. 실제 적용, 전후 스냅숏, 릴리스 스크립트 실행은 내가 백업한 뒤 직접 했습니다. 대표 사례 10건 중 7건은 Cursor 리뷰가, 1건은 내가 실기기에서 잡았습니다([v5 기록](docs/ai-collaboration.md#ai가-틀린-것과-누가-잡았나-v5)).

자세한 내용: [docs/ai-collaboration.md](docs/ai-collaboration.md) · 검수 원문: [docs/review/](docs/review/2026-11-24-review-v2.1.md)

## 한계와 다음 할 일

- pmset 반복 깨우기는 1개만 저장되므로 "Mac 깨우기"는 알람 하나만 가능합니다. → [#14](https://github.com/annkim7/autoplay-music/issues/14)
- 같은 Mac의 다른 사용자도 `127.0.0.1:8765`에 접근할 수 있습니다(재생과 예약 변경 수준).
- 로그 경로가 `~/scripts/jazz.log`로 고정되어 있어 레포를 다른 위치에 두면 설정 화면에서 로그를 볼 수 없습니다.
- v5 앱은 ad-hoc 서명이라 같은 Mac에서 쓰는 데모용이고, Apple Silicon 전용입니다. Developer ID 서명·공증·자동 업데이트는 선택 단계(M9)로 남겨 두었습니다.
- 디자인(#65·#67)이 들어간 새 릴리스는 아직 없습니다.

## 이 레포를 정리한 방법

- **커밋 이력:** 작업할 때 남긴 백업 파일(`jazz.sh.bak` ~ `.prev7`)과 실행 로그 시각을 맞춰 재구성했습니다. 파일럿 원본은 줄바꿈이 사라진 채 백업되어 있어 줄바꿈만 복원했습니다.
- **이슈:** v0~v2.1 이슈는 로그와 커밋을 근거로 사후에 작성했습니다(`retro` 라벨). v3 이슈는 외부 검수 보고서의 항목입니다.
- **개인정보:** v3까지 정리할 때 개인 경로와 사용자 이름을 공개용으로 바꿨습니다. 이후 작업에 남은 것은 공개 전에 다시 점검합니다([#64](https://github.com/annkim7/autoplay-music/issues/64)).
