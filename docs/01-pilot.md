# 01. 파일럿 (v0) — 2026-11-01 ~ 11-02

## 목표
매일 08:00 Brave에서 YouTube "jazz playlist"를 검색하고 첫 영상을 재생합니다.

## 첫 버전
- `open -a "Brave Browser" <검색 URL>` → `sleep 6` → AppleScript `execute javascript`로 `ytd-video-renderer a#video-title` 클릭 → `sleep 8` → `video.play()`
- launchd `StartCalendarInterval` 08:00, 결과는 Obsidian 볼트에 기록

## 디버깅 기록 (로그 기준, [발췌](evidence/log-excerpts.md))
| 시각 | 증상 | 원인 | 조치 | 커밋 |
|---|---|---|---|---|
| 17:39 | `AppleScript를 통한 자바스크립트 실행 기능이 꺼져 있습니다` | Brave 기본 설정 | 보기 > 개발자 > Apple Events의 자바스크립트 허용 (코드 변경 없음) | 로그 파일 추가 커밋에 기록 |
| 17:39 | 볼트 쓰기 실패 가능성 | launchd 환경의 Documents 접근 권한 | stdout·stderr 전체를 `~/scripts/jazz.log`로 | `chore: 실행 로그…` |
| 17:42 ×2 | `첫 영상 클릭: not found` | 고정 6초 대기, YouTube DOM 선택자 의존 | 보이는 `/watch?v=` 링크를 2초 간격 최대 40초 탐색, `/watch` 이동 확인 뒤 재생 | [#1](https://github.com/annkim7/autoplay-music/issues/1) |
| 17:47 | 클릭은 됐지만 `paused=true` | 브라우저의 소리 있는 자동재생 차단 | 음소거로 `play()` → 3초 뒤 소리 켜고 다시 `play()` | [#2](https://github.com/annkim7/autoplay-music/issues/2) |
| 17:48 | `paused=false muted=false` | — | 해결 | |

## 이 단계에서 배운 점
- **로그가 없으면 원인을 알 수 없다.** 첫 수정은 기능이 아니라 로그였습니다. 이후 모든 판단이 이 로그를 근거로 했습니다.
- **고정 대기(sleep)보다 상태 확인 루프.** "6초면 뜨겠지"가 아니라 "링크가 보일 때까지, 최대 40초"로 바꿨습니다.
- **JS를 AppleScript 문자열에 끼워 넣지 않는다.** `on run argv`로 넘겨 따옴표 이스케이프 문제를 없앴습니다. 이 방식은 이후 모든 버전에서 유지했습니다.

## 남은 문제 → v1로
- 아침 실행이 08:10~08:13으로 늦어지는 날이 있었습니다(Mac 잠자기). → [#3](https://github.com/annkim7/autoplay-music/issues/3)
- 검색어를 바꾸려면 코드를 고쳐야 했습니다. → [#4](https://github.com/annkim7/autoplay-music/issues/4)
