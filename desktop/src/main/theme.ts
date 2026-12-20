/**
 * 화면 모드 반영 (#67). 앱 설정의 `theme`을 Electron `nativeTheme.themeSource`에 넣으면 renderer의
 * `prefers-color-scheme`이 그대로 따라 바뀌어, CSS·포스터 색·연기 배경(<picture>)이 고치지 않아도 바뀝니다.
 * 네이티브 대화상자·메뉴도 같은 모드로 그려집니다(의도). 메뉴 막대 아이콘은 템플릿 이미지라 상관없습니다.
 * electron은 타입만 씁니다(테스트에서 가짜 객체로 확인).
 */
import type { NativeTheme } from 'electron'
import type { ThemeChoice } from '../shared/tray'

export type ThemeTarget = Pick<NativeTheme, 'themeSource'>

/** 같은 값이면 건드리지 않습니다(불필요한 'updated' 이벤트 방지). 바꿨으면 true */
export function applyTheme(nt: ThemeTarget, choice: ThemeChoice): boolean {
  if (nt.themeSource === choice) return false
  nt.themeSource = choice
  return true
}
