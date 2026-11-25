# 🎷 jazz-alarm — macOS 재즈 알람 자동화

매일 정해진 시각에 Brave에서 YouTube 재즈를 찾아 재생하고, 정해진 시각에 끄는 개인 자동화 도구입니다.
`bash` + AppleScript + `launchd` + `pmset`으로 동작하고, 설정은 로컬 웹 화면에서 바꿉니다.

이 레포는 **완성된 도구**보다 **만들어진 과정**을 보여 주려고 정리했습니다.
한 줄짜리 파일럿 스크립트가 실행 로그를 근거로 개선되고, **구현 AI와 검수 AI를 분리한 협업**으로 실제 Mac에서만 드러나는 버그까지 잡아 가는 과정이 커밋, 이슈, PR에 그대로 남아 있습니다.

<p align="center"><img src="docs/images/settings.png" width="560" alt="설정 화면"></p>
<p align="center"><sub>설정 화면. 알람마다 시작·종료 시간, 요일, 검색어, 볼륨, Mac 깨우기를 정함 (예시 데이터로 렌더링)</sub></p>

---

## 한눈에 보기

| | |
|---|---|
| **문제** | 아침마다 직접 음악을 트는 일을 자동화하고 싶었음. 이후 저녁 수면용 알람, 설정 화면 요구가 추가됨 |
| **기술** | Bash(macOS 3.2 호환), AppleScript, launchd, pmset, Python 표준 라이브러리 HTTP 서버, Vanilla JS |
| **기간** | 2026-11-01 파일럿 → 11-24 v3 (실사용 23일분 로그 기반) |
| **역할 분담** | 나: 요구사항·판단·실기기 테스트·리뷰 조율 / Claude: 구현·문서 / 검수 AI: 독립 리뷰 ([자세히](docs/ai-collaboration.md)) |
| **테스트** | 시나리오 32개 + 단위·통합 37개, CI에서 Ubuntu와 **macOS(bash 3.2)** 모두 실행 |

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

버전별 변경 내용은 [Releases](https://github.com/annkim7/autoplay-music/releases)에서 볼 수 있습니다: `v0.1` → `v1.0` → `v2.0` → `v2.1` → `v3.0` → `v3.1` → `v3.2` (노트 원문: [release-notes/](release-notes/))

## 기술적으로 흥미로웠던 문제

**1. 잠자기 + launchd = "늦은 알람"**
launchd는 Mac이 잠든 사이 놓친 예약을 깨어난 직후 실행합니다. 그래서 아침 알람은 10여 분 늦게 울렸고, 저녁 22:00 알람이라면 다음 날 아침에 울릴 수도 있었습니다.
→ `pmset repeat wakeorpoweron`으로 미리 깨우고, 실행할 때 "예정 구간(시작~종료)을 지났는지"와 "오늘이 예정 요일인지(자정을 넘긴 경우 어제)"를 검사합니다.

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

## AI 협업 방식 (요약)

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

자세한 내용: [docs/ai-collaboration.md](docs/ai-collaboration.md) · 검수 원문: [docs/review/](docs/review/2026-11-24-review-v2.1.md)

## 구조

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

## 실행 방법 (macOS)

1. Brave 메뉴에서 **보기 > 개발자 > Apple Events의 자바스크립트 허용**을 켭니다.
2. `python3`가 필요합니다(`xcode-select --install`).
3. 실행:
   ```bash
   git clone <this repo> ~/scripts && cd ~/scripts
   ./jazz_settings.command        # 브라우저에 설정 화면이 열림
   ```
4. 알람을 편집한 뒤 **저장하고 적용**을 누릅니다. launchd 예약이 등록되고, pmset 변경이 있을 때만 관리자 암호 창이 뜹니다.

> `jazz.sh`의 로그 경로는 `~/scripts/jazz.log`로 고정되어 있습니다. Obsidian 볼트 경로는 `JAZZ_VAULT`로 바꿀 수 있습니다.

## 테스트

```bash
bash tests/test_jazz.sh                       # 시나리오 32개 (가짜 osascript/date/sleep)
python3 -m unittest -v tests/test_settings.py  # 단위·통합 37개
```
macOS 없이도 돌아가도록 `tests/fakebin/`에 가짜 명령을 두었습니다. 같은 테스트를 v2.1 코드에 돌리면 18개가 실패합니다. 테스트가 실제 버그를 잡는다는 확인입니다.
실제 Brave, launchd, pmset 동작은 [#15 실기기 검증 체크리스트](https://github.com/annkim7/autoplay-music/issues/15)로 따로 관리합니다.

## 한계와 다음 할 일
- pmset 반복 깨우기는 1개만 저장되므로 "Mac 깨우기"는 알람 하나만 가능합니다. → [#14](https://github.com/annkim7/autoplay-music/issues/14)
- v3의 실기기 검증(검수 보고서 7장 절차)이 남아 있습니다. → [#15](https://github.com/annkim7/autoplay-music/issues/15)
- 같은 Mac의 다른 사용자도 `127.0.0.1:8765`에 접근할 수 있습니다(재생과 예약 변경 수준).

## 이 레포를 정리한 방법
- **커밋 이력:** 작업할 때 남긴 백업 파일(`jazz.sh.bak` ~ `.prev7`)과 실행 로그 시각을 맞춰 재구성했습니다. 파일럿 원본은 줄바꿈이 사라진 채 백업되어 있어 줄바꿈만 복원했습니다.
- **이슈:** v0~v2.1 이슈는 로그와 커밋을 근거로 사후에 작성했습니다(`retro` 라벨). v3 이슈는 외부 검수 보고서의 항목입니다.
- **개인정보:** 개인 경로와 사용자 이름은 공개용으로 바꿨습니다.

## 레포 구조
```
jazz.sh                   실행 스크립트 (start|stop <id> [--force])
jazz_settings.py          로컬 설정 서버
jazz_settings.html        설정 화면
jazz_settings.command     더블클릭 실행기
alarms.example.json       설정 예시
tests/                    시나리오·단위 테스트, 가짜 macOS 명령
docs/                     단계별 기록, 아키텍처, AI 협업, 검수 원문, 로그 근거
```
