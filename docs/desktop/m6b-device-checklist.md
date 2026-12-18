# M6b 실기기 확인 체크리스트 (패키징된 앱)

이슈 [#60](https://github.com/annkim7/autoplay-music/issues/60) · 최종 계획(#60 댓글) · 2026-12-17 남경 님 결정 1~5([결정 기록](decisions.md#m6b-결정-2026-12-17-60)).
남경 님이 **직접** 위에서부터 차례대로 따라 합니다. 체크 칸은 #15 형식으로 이슈에 옮겨 적습니다.

> ⚠️ **6단계(응용 프로그램 폴더에서 더블클릭) 전까지는 앱을 더블클릭하거나 Dock·Spotlight·Finder·Launchpad로 열지 마세요.**
> 패키징된 앱은 아무 설정 없이 열면 **실제 알람에 연결된 모드(live)** 로 켜집니다.
> 6단계 전에 앱을 여는 곳은 **4단계뿐**이고, 그때는 터미널에서 "읽기 전용"을 붙여서만 엽니다.

- Claude와 AI 도구는 이 체크리스트의 어떤 명령도 실제 홈에서 실행하지 않습니다. 모든 명령은 남경 님이 붙여 넣습니다.
- 스냅숏(전후 비교)은 파일의 **수정 시각·크기·해시만** 봅니다. 파일 내용은 출력하지도 저장하지도 않습니다.
- 결과 파일에는 경로가 `~/…`로만 적힙니다. 그래도 이슈·PR에는 파일을 올리지 말고 "차이 없음 / 예상 변화만"처럼 결론만 적습니다.
- 명령은 모두 **저장소 루트**(`autoplay-music` 폴더)에서 실행한다고 가정합니다.
- 중간에 예상과 다른 결과가 나오면 **거기서 멈추고** Claude에게 알려 주세요.

## 0. 앱 만들기 (로컬)

- [ ] `npm --prefix desktop run package` → `desktop/dist/mac-arm64/Autoplay Jazz.app`이 생김
- [ ] `npm --prefix desktop run inspect:package` → 마지막 줄이 `결과: 통과`
  (앱 안에 가짜 명령 폴더·개발용 홈이 없고, `sidecar.py`가 앱 묶음(asar) 밖 `Resources/python`에 하나만 있음)

## 1. 수동 백업 (적용 전에 한 번)

```bash
mkdir ~/Desktop/jazz-backup-20261217
cp -Rp ~/scripts ~/Desktop/jazz-backup-20261217/scripts
cp -p ~/Library/LaunchAgents/*jazz*.plist ~/Desktop/jazz-backup-20261217/
pmset -g sched > ~/Desktop/jazz-backup-20261217/pmset-sched.txt
```

- [ ] 백업 폴더에 `scripts` 폴더, jazz plist 4개, `pmset-sched.txt`가 있음 (날짜는 실제 날짜로 바꿔도 됩니다)

## 2. `alarms.json` 검사 (읽기 전용)

앱은 깨진 `alarms.json`을 읽으면 그 파일을 `alarms.json.broken-시각`으로 옮깁니다(기존 동작). 그러면 읽기 전용 확인에서도 파일이 바뀌므로, 먼저 깨지지 않았는지 봅니다.

```bash
/usr/bin/python3 -c 'import json,os;d=json.load(open(os.path.expanduser("~/scripts/alarms.json")));assert isinstance(d,dict) and isinstance(d.get("alarms"),list);print("OK")'
```

- [ ] `OK`가 나옴 — **다른 결과(오류)가 나오면 여기서 멈추고 알려 주세요**

## 3. 스냅숏 ① "처음"

```bash
/usr/bin/python3 desktop/dev/m6b_snapshot.py snap ~/Desktop/m6b-1-start.json
```

- [ ] `저장했습니다: … (… pmset 확인)`이 나옴
- 결과 파일은 `~/scripts`·`~/Library`·저장소 안에는 만들 수 없게 되어 있습니다(거부). 이미 있는 파일 이름이면 덮어쓰지 않고 거부합니다.

## 4. 읽기 전용으로 열기 (빌드 폴더의 앱, 터미널에서)

```bash
JAZZ_DESKTOP_MODE=live-readonly JAZZ_E2E_TRAY_HOOK=1 "desktop/dist/mac-arm64/Autoplay Jazz.app/Contents/MacOS/Autoplay Jazz"
```

- [ ] 창에 "읽기 전용" 안내가 보이고, 저장·적용·재생 테스트 버튼을 쓸 수 없음
- [ ] 메뉴 막대 아이콘이 보이고, 메뉴의 재생·정지가 꺼져 있음
- [ ] 터미널에 `e2e: Tray 테스트 훅` 줄이 **없음** (테스트 전용 장치가 패키징본에서 꺼져 있는지 확인, D3)
- [ ] 화면 모양 기록: 설정 폼 / 메뉴 막대 메뉴 / 대화상자(뜨는 것이 있으면)
- [ ] Cmd+Q로 앱이 종료됨

Fuse(보안 스위치) 확인 — 앱이 Node처럼 실행되면 안 됩니다.

```bash
ELECTRON_RUN_AS_NODE=1 JAZZ_DESKTOP_MODE=live-readonly "desktop/dist/mac-arm64/Autoplay Jazz.app/Contents/MacOS/Autoplay Jazz"
```

- [ ] Node 입력 프롬프트(`>`)가 아니라 앱(읽기 전용)이 뜸 → Cmd+Q로 종료

## 5. 스냅숏 ② "읽기 전용 뒤" → 비교

```bash
/usr/bin/python3 desktop/dev/m6b_snapshot.py snap ~/Desktop/m6b-2-readonly.json
/usr/bin/python3 desktop/dev/m6b_snapshot.py compare ~/Desktop/m6b-1-start.json ~/Desktop/m6b-2-readonly.json
```

- [ ] `차이 없음` — **한 줄이라도 다르면 멈추고 알려 주세요**

## 6. `/Applications`로 옮기고 확인 (여기서부터 실제 설정)

1. Finder에서 `desktop/dist/mac-arm64/Autoplay Jazz.app`을 응용 프로그램 폴더로 **복사**합니다(아직 열지 않음).
2. 서명·격리·Fuse를 확인합니다(앱 파일만 읽음):

```bash
codesign -dv --verbose=2 "/Applications/Autoplay Jazz.app"
codesign --verify --deep --strict "/Applications/Autoplay Jazz.app"
xattr -l "/Applications/Autoplay Jazz.app"
desktop/node_modules/.bin/electron-fuses read --app "/Applications/Autoplay Jazz.app"
```

- [ ] 첫 명령 출력에 `Signature=adhoc`, `Identifier=com.annkim7.autoplayjazz`
- [ ] 두 번째 명령이 아무것도 출력하지 않고 끝남(서명 정상)
- [ ] 세 번째: `com.apple.quarantine` 있음 / 없음 (기록)
- [ ] 네 번째: RunAsNode·EnableNodeOptionsEnvironmentVariable·EnableNodeCliInspectArguments = Disabled, OnlyLoadAppFromAsar = Enabled

3. Finder에서 응용 프로그램의 Autoplay Jazz를 더블클릭합니다.

- [ ] Gatekeeper 경고: **없음** / **있음** → 있으면 시스템 설정 › 개인정보 보호 및 보안 › "그래도 열기"를 누르고 그 사실을 기록
  (결정 기록 Q1은 배포용 `.dmg` 기준으로 "안내 필요"를 가정했습니다. 같은 Mac에서 직접 만든 앱은 다를 수 있어 결과를 그대로 적습니다)
- [ ] 창에 "읽기 전용"·"복사본" 안내가 **없음**(실제 `~/scripts`에 연결됨). 섞인 상태 안내가 보이면 멈추고 알려 주세요

## 7. 재생 테스트와 권한 (TCC ①)

- [ ] 재생 테스트 → Brave에 탭이 열림 → 정지(또는 테스트 탭 닫기)
- [ ] 자동화 권한 창이 떴다면 **어느 앱 이름으로** 물었는지 기록: Autoplay Jazz / 그 밖(이름: ____) / 묻지 않음
- 이 단계에서 `~/scripts/state/`·`jazz.log`가 바뀌고 `~/scripts/alarms/test.conf`가 생기거나 바뀌는 것은 정상입니다(재생 기록·재생 테스트용 설정. 정지해도 `test.conf`는 지워지지 않음).

## 8. 로그인 항목

- [ ] 앱 설정에서 "로그인 시 자동 실행"을 켬 → 시스템 설정 › 일반 › 로그인 항목에 "Autoplay Jazz"가 나타남
- [ ] 다시 끔 → 목록에서 사라짐

## 9. 스냅숏 ③ "적용 전"

```bash
/usr/bin/python3 desktop/dev/m6b_snapshot.py snap ~/Desktop/m6b-3-before-apply.json
/usr/bin/python3 desktop/dev/m6b_snapshot.py compare ~/Desktop/m6b-2-readonly.json ~/Desktop/m6b-3-before-apply.json
```

- [ ] 차이가 `[state/]`·`[jazz.log]`·`[alarms/test.conf]` 줄뿐 (재생 테스트 흔적). `[LaunchAgents plist]`·`[alarms.json]`·`[alarms/*.conf]`·`[pmset -g sched]`·`[그 밖의 ~/scripts]` 줄이 있으면 멈추고 알려 주세요

## 10. 실제 적용 ① — 알람 하나의 시작 시각만 바꾸기

**"Mac 깨우기"가 켜진 알람** 하나의 **시작 시각**만 원래 값에서 **10분 뒤**로 바꿉니다(앱은 깨우기를 켜진 알람 하나에만 허용하므로 그 알람은 하나뿐입니다. 깨우기가 켜진 알람이 없으면 멈추고 알려 주세요). 끝 시각·요일·다른 알람은 건드리지 않습니다.
깨우기 시각(pmset)은 이 알람의 시작 시각에서 정해지므로 같이 바뀌고, 그래서 관리자 암호 창이 뜹니다.
⚠️ **끝 시각만 바꾸면 깨우기 시각이 그대로라 암호 창이 뜨지 않습니다.** 아래 암호 창 확인을 하려면 반드시 **시작 시각**을 바꾸세요(M7 #62 D7).
바꾼 알람의 이름과 원래 시작 시각을 적어 두세요: 이름 `______`, 원래 시각 `____:____`
알람이 실제로 울릴 시각과 겹치지 않게, 다음 알람까지 여유가 있을 때 하세요(12단계에서 바로 되돌립니다).

- [ ] 시각을 바꾼 뒤 저장하지 않은 채 Cmd+Q → "저장하지 않은 변경" 확인 창이 뜸
- [ ] 그 확인 창이 떠 있는 동안 Cmd+Q를 한 번 더 → 앱이 꺼지지 않음(보류) → 확인 창에서 "취소"를 골라 앱으로 돌아옴
- [ ] **"저장하고 적용"** 을 누름 → 확인 창들을 읽고 진행
- [ ] 관리자 암호 창이 뜨면 **암호는 아직 넣지 말고** 앱 화면을 봄 → 초안 배지가 **"초안: 저장·적용 처리 중…"** 이고, 편집 칸(시각·이름 등)과 "알람 추가" 버튼이 잠겨 있어 고칠 수 없음
- [ ] 암호 창이 떠 있는 동안 앱에서 Cmd+Q → **처음 뜨는 창이 "적용 중"** 종료 확인 창(버튼: **기다리기 / 강제 종료**)임. "저장하지 않은 변경" 창은 뜨지 않음
- [ ] **"기다리기"** 를 고름(**"강제 종료"는 고르지 않음**) → 앱이 바로 꺼지지 않고 적용이 끝나기를 기다림
- [ ] 암호를 넣어 적용을 끝냄 → **적용이 끝나면 앱이 스스로 종료됨**(기다리기를 골랐기 때문이며 정상입니다)
- [ ] `/Applications`의 Autoplay Jazz를 다시 엶 → 바꾼 시각이 폼에 보이고, 배지 **"적용됨: 저장된 설정이 실제 예약과 같습니다"** 가 보이며 오류 배너가 없음 (결과 패널 "저장하고 적용 완료"는 앱이 꺼지면서 사라지므로 여기서는 보이지 않습니다. 12단계에서 확인합니다)
- ⚠️ 암호 창에서 실수로 "취소"를 눌렀거나 "깨우기만 미적용" 같은 배너가 보이면: 알람 예약(plist·`.conf`)은 이미 새 시각으로 바뀌었고 깨우기(pmset)만 예전 값입니다(기존 동작). **여기서 멈추고** 알려 주세요. 혼자 계속하려면 같은 화면에서 "저장하고 적용"을 한 번 더 눌러 암호를 넣으면 깨우기까지 맞춰집니다.
- ⚠️ **"기다리기"를 고른 뒤에는 암호 창을 취소해도 적용이 끝나면 앱이 꺼집니다.** 다시 열어 "적용됨: …" 배지가 없거나 배너가 있으면 멈추고 알려 주세요.
- [ ] 앱이 만든 자동 백업 폴더가 있음: Finder에서 이동 › 폴더로 이동 → `~/Library/Application Support/Autoplay Jazz/backups/` (가장 새 폴더 하나, 안을 열어 볼 필요는 없음)

## 11. 스냅숏 ④ "적용 ① 뒤" → 비교

```bash
/usr/bin/python3 desktop/dev/m6b_snapshot.py snap ~/Desktop/m6b-4-after-apply1.json
/usr/bin/python3 desktop/dev/m6b_snapshot.py compare ~/Desktop/m6b-3-before-apply.json ~/Desktop/m6b-4-after-apply1.json
```

**이번에는 바뀌어야 정상입니다.** 기준:

| 줄 | 기대 |
|---|---|
| `[LaunchAgents plist]` 바꾼 알람의 **시작** plist(이름이 `….<알람 id>.start.plist`, 예: `morning.start`) | **바뀜(내용 해시 바뀜)** — 1개 |
| `[LaunchAgents plist]` 그 밖의 plist(같은 알람의 `.stop` 포함) | **시각만 바뀜** 또는 줄 없음 (같은 내용으로 다시 쓰임) |
| `[alarms.json]` | 바뀜 |
| `[alarms/*.conf]` 바꾼 알람의 `<알람 id>.conf` | **바뀜(내용 해시 바뀜)** — `START=` 값이 바뀜 |
| `[alarms/*.conf]` 그 밖의 `.conf` | **시각만 바뀜** 또는 줄 없음 (적용 때마다 다시 쓰임) |
| `[pmset -g sched]` | 출력이 달라짐 |
| `[state/]`(`applied.json`·`pmset_applied.txt` 등)·`[jazz.log]` | 바뀌어도 정상(적용 기록) |
| `[alarms/test.conf]` | 줄 없음 또는 시각만 바뀜 (적용은 `test.conf`를 건드리지 않음) |
| `[broken]`, plist·`.conf` 사라짐·새로 생김, `[그 밖의 ~/scripts]` | **없어야 함** |

- [ ] 위 기준과 같음 — 바꾼 알람의 시작 plist·`.conf`가 아닌 다른 plist·`.conf`의 **내용 해시가 바뀌었거나**, 사라지거나 새로 생긴 plist·`.conf`가 있으면 멈추고 알려 주세요
- [ ] `pmset -g sched`를 직접 실행해 바꾼 시각이 보임(눈으로만 확인)

## 12. 실제 적용 ② — 원래 시각으로 되돌리기

- [ ] 10단계에 적어 둔 원래 시각으로 되돌리고 **"저장하고 적용"** → 확인 창들을 읽고 진행 → 암호 입력 → 결과 패널 **"저장하고 적용 완료"** 와 배지 **"적용됨: 저장된 설정이 실제 예약과 같습니다"** 가 보이고 오류 배너가 없음

## 13. 스냅숏 ⑤ "되돌린 뒤" → 비교 (가장 중요한 비교)

```bash
/usr/bin/python3 desktop/dev/m6b_snapshot.py snap ~/Desktop/m6b-5-after-apply2.json
/usr/bin/python3 desktop/dev/m6b_snapshot.py compare ~/Desktop/m6b-3-before-apply.json ~/Desktop/m6b-5-after-apply2.json
```

"적용 전"(③)과 비교합니다. 원래대로 되돌렸으므로:

| 줄 | 기대 |
|---|---|
| `[LaunchAgents plist]` 4개 | **시각만 바뀜** 또는 줄 없음 — **내용 해시는 ③과 같아야 함** |
| `[pmset -g sched]` | **줄 없음**(③과 같음) |
| `[alarms.json]` | 줄 없음 또는 시각만 바뀜이 가장 좋음. 내용 해시가 다르면 **멈추지 말고 기록**만 하고 Claude에게 알려 주세요(저장 형식 차이일 수 있음. 앱 화면의 알람 값이 원래와 같은지 눈으로 확인) |
| `[alarms/*.conf]` 모든 `.conf` | **시각만 바뀜** 또는 줄 없음 — **내용 해시는 ③과 같아야 함** |
| `[alarms/test.conf]` | 줄 없음 또는 시각만 바뀜 |
| `[state/]`·`[jazz.log]` | 바뀌어도 정상 |
| `[broken]`, plist·`.conf` 사라짐·새로 생김, `[그 밖의 ~/scripts]` | **없어야 함** |

- [ ] plist 4개·`.conf` 내용 해시와 pmset이 ③과 같음 — 다르면 멈추고 알려 주세요(되돌리기는 아래 "되돌리는 방법")
- [ ] (참고) 처음(①)과도 비교: `compare ~/Desktop/m6b-1-start.json ~/Desktop/m6b-5-after-apply2.json` → 위와 같은 종류의 줄만

## 14. 다음 실제 알람 (TCC ②)

- [ ] 다음 예약 시각에 알람이 **전과 같이** 울림(Brave 탭 열림·재생). 권한 창이 새로 떴으면 어느 이름으로 물었는지 기록

## 15. 다시 빌드한 뒤 권한을 또 묻는지 (TCC ③)

1. 앱을 Cmd+Q로 끕니다.
2. `npm --prefix desktop run package` → `npm --prefix desktop run inspect:package` 통과
3. 새 `Autoplay Jazz.app`을 응용 프로그램 폴더에 복사해 **덮어씁니다**(맨 위 경고와 같은 이유로, 빌드 폴더의 새 앱은 더블클릭하지 않고 덮어쓴 뒤 응용 프로그램 폴더에서만 엽니다).
4. 응용 프로그램에서 열고 재생 테스트 → 정지

- [ ] 권한을 다시 물음 / 묻지 않음 (기록)
- [ ] 시스템 설정 › 개인정보 보호 및 보안 › 자동화에서 "Autoplay Jazz" 항목 모양 기록(보기만)

## 16. 스냅숏 ⑥ "끝" → 비교

```bash
/usr/bin/python3 desktop/dev/m6b_snapshot.py snap ~/Desktop/m6b-6-end.json
/usr/bin/python3 desktop/dev/m6b_snapshot.py compare ~/Desktop/m6b-5-after-apply2.json ~/Desktop/m6b-6-end.json
```

- [ ] 차이가 `[state/]`·`[jazz.log]`·`[alarms/test.conf]` 줄뿐 (14단계 실제 알람과 15단계 재생 테스트 흔적)

## 되돌리는 방법 (문제가 생겼을 때)

1. 앱을 끕니다(Cmd+Q). 필요하면 응용 프로그램 폴더에서 Autoplay Jazz를 휴지통으로 옮깁니다.
2. 1단계 백업의 `alarms.json`을 되돌립니다: `cp -p ~/Desktop/jazz-backup-20261217/scripts/alarms.json ~/scripts/alarms.json`
3. 기존에 쓰던 설정 도구(`jazz_settings.command`)로 열어 "저장하고 적용"을 누릅니다. plist와 깨우기 예약(pmset)이 다시 만들어집니다.
4. 로그인 항목이 남아 있으면 시스템 설정 › 일반 › 로그인 항목에서 지웁니다.
5. 그래도 이상하면 백업의 plist·`pmset-sched.txt`와 함께 Claude에게 알려 주세요(파일 내용은 붙이지 말고 증상만).

## 결과 기록 (이슈 댓글)

- 각 체크 칸 결과, Gatekeeper·격리 속성·TCC 3항목 기록
- 스냅숏 비교는 "② 차이 없음 / ③ 재생 흔적만 / ④ 기대대로 / ⑤ plist·pmset ③과 같음 / ⑥ 재생 흔적만"처럼 **결론만**
- 앱이 새로 만든 폴더(`~/Library/Application Support/Autoplay Jazz`, `~/Library/Preferences/com.annkim7.autoplayjazz.plist` 등)는 위반이 아니고 기록만 합니다

## 부록: M7 dmg 설치 확인

이슈 [#62](https://github.com/annkim7/autoplay-music/issues/62) · [M7 결정](decisions.md#m7-결정-2026-12-18-62). 위 체크리스트와 같은 원칙입니다: 남경 님이 **직접** 하고, 패키징된 앱은 아무 설정 없이 열면 **live**로 켜지므로 C단계 전에는 더블클릭하지 않습니다. 이미 응용 프로그램 폴더에 M6b 앱이 있으면 Cmd+Q로 끈 뒤 진행합니다.

### A. dmg 만들기와 검사 (저장소 루트, 로컬)

```bash
npm --prefix desktop run package:dmg
hdiutil attach -readonly -nobrowse -mountpoint desktop/dist/dmg-mnt desktop/dist/Autoplay-Jazz-5.0.0-arm64.dmg
npm --prefix desktop run inspect:package -- --dmg-root dist/dmg-mnt
plutil -p "desktop/dist/dmg-mnt/Autoplay Jazz.app/Contents/Info.plist"
hdiutil detach desktop/dist/dmg-mnt
```

- [ ] `desktop/dist/`에 `Autoplay-Jazz-5.0.0-arm64.dmg`가 **하나** 생김
- [ ] `inspect:package -- --dmg-root`의 마지막 줄이 `결과: 통과` (`--dmg-root` 경로는 `desktop/` 기준이라 `dist/dmg-mnt`)
- [ ] `plutil` 출력에 `"CFBundleIconFile" => "icon.icns"`, `"CFBundleShortVersionString" => "5.0.0"`, `"CFBundleIdentifier" => "com.annkim7.autoplayjazz"`
- [ ] `hdiutil detach`가 `"…" ejected`로 끝남

### B. dmg 창 모양

- [ ] Finder에서 `desktop/dist/Autoplay-Jazz-5.0.0-arm64.dmg`를 더블클릭 → 창에 **Autoplay Jazz**(왼쪽)와 **Applications**(오른쪽) 두 개만 보임
- [ ] 앱 아이콘이 남경 님이 준 그림으로 보임(Electron 기본 아이콘이 아님)

### C. 설치와 Dock 아이콘

1. 창의 Autoplay Jazz를 Applications로 끌어 넣습니다(같은 이름이 있으면 "대치"). dmg는 Finder 사이드바에서 꺼냅니다.
2. 서명·격리 속성을 확인합니다(앱 파일만 읽음):

```bash
codesign -dv --verbose=2 "/Applications/Autoplay Jazz.app"
xattr -l "/Applications/Autoplay Jazz.app"
```

- [ ] `Signature=adhoc`, `Identifier=com.annkim7.autoplayjazz`
- [ ] `com.apple.quarantine` 있음 / 없음 (기록. 직접 만든 dmg는 보통 없음)

3. 먼저 **읽기 전용**으로 열어 `~/scripts` 감지를 봅니다(M7 완료 조건 "같은 Mac에서 설치 → `~/scripts` 감지"):

```bash
JAZZ_DESKTOP_MODE=live-readonly "/Applications/Autoplay Jazz.app/Contents/MacOS/Autoplay Jazz"
```

- [ ] 창에 "읽기 전용" 안내가 보이고, 실제 알람 목록이 보임(`~/scripts`를 찾음). "복사본"·섞인 상태 안내가 보이면 멈추고 알려 주세요
- [ ] Dock에 남경 님 아이콘이 보임 → Cmd+Q로 종료

### D. Gatekeeper (릴리스 뒤, M7 D4)

같은 Mac에서 만든 dmg에는 격리 속성이 붙지 않아 경고가 안 뜰 수 있습니다. 그래서 **v5.0 릴리스를 올린 뒤** GitHub 릴리스 화면에서 dmg를 브라우저로 받아 확인합니다.

```bash
shasum -a 256 ~/Downloads/Autoplay-Jazz-5.0.0-arm64.dmg
xattr -l ~/Downloads/Autoplay-Jazz-5.0.0-arm64.dmg
```

- [ ] SHA-256이 릴리스에 적은 값과 같음
- [ ] 받은 dmg에 `com.apple.quarantine` 있음 / 없음 (기록)
- [ ] 받은 dmg에서 Applications로 옮긴 뒤 **처음 더블클릭**: 경고 문구, 열기까지 한 일(시스템 설정 › 개인정보 보호 및 보안 › "그래도 열기" 등), Control+클릭 → 열기가 되는지 기록
- [ ] 결과를 [결정 기록 "Gatekeeper 결과"](decisions.md#gatekeeper-결과-d4-릴리스-뒤-남경-님-기록) 표에 적음
- 이 단계에서 앱을 열면 live로 켜집니다(실제 `~/scripts` 연결). 적용은 하지 않고 화면만 확인한 뒤 Cmd+Q로 끕니다.
