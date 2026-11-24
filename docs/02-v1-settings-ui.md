# 02. v1 — 설정 화면 + pmset 미리 깨우기 (2026-11-24)

## 요청
"pmset 설정을 추가하고 싶은데, 코드를 고치기보다 HTML에서 바로 수정할 수 있으면 좋겠다."

## 근거
로그상 08:00 예약의 시작 시각: 11/02 08:10, 11/04 08:12, 11/06~10 08:11~08:13.
Mac이 잠든 사이 놓친 `StartCalendarInterval` 작업을 launchd가 **깨어난 직후** 실행한 것으로 판단했습니다.

## 설계 결정
| 결정 | 이유 | 버린 대안 |
|---|---|---|
| 로컬 Python HTTP 서버 + HTML | 브라우저는 디스크에 쓸 수 없음. 표준 라이브러리만 사용 | File System Access API (Brave 기본 비활성), Electron (과함) |
| `127.0.0.1` 바인딩 + Host 검사 + 랜덤 X-Token | 다른 웹사이트가 localhost로 요청을 보내는 CSRF와 DNS 리바인딩 차단 | 인증 없음 |
| `pmset repeat wakeorpoweron <요일> <시각>` | 알람 N분 전에 잠자기 상태에서 깨움 | `caffeinate` 상시 실행 (배터리) |
| 관리자 권한은 `osascript … with administrator privileges` | 사용자가 macOS 암호 창에 직접 입력. 암호를 저장하지 않음 | sudoers 수정 |
| 기존 LaunchAgent를 찾아 `StartCalendarInterval`만 교체 | 기존 설정 보존 | 새 plist 추가 (중복 실행 위험) |

## 결과
- `jazz.conf`(shlex.quote로 저장) → `jazz.sh`가 읽음
- 화면: 알람 시간, 요일, 미리 깨우기, 검색어(한글), 볼륨

## 돌아보며 (v3에서 고친 것)
- `jazz.conf`를 `source`하는 방식은 파일이 수정되면 코드가 실행될 수 있었습니다. → v3에서 `KEY=VALUE` 파싱으로 변경
- "한글 지원 ✅"는 Linux bash 5에서만 확인한 결과였습니다. → [#7](https://github.com/annkim7/autoplay-music/issues/7)
