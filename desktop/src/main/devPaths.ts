/**
 * 패키징 전 앱의 Electron 경로 덮어쓰기 (ADR-0002 8절, S18·S20, M6 P1 결정 3). 순수 함수입니다.
 *
 * 패키징 전에는 앱이 쓰는 폴더를 모두 `<앱 경로>/.dev-home` 아래로 모읍니다.
 * - `userData`: 기존 규칙(단일 인스턴스 잠금·앱 설정·백업)
 * - `crashDumps`·`logs`: Chromium 부가 폴더(결정 3, 2026-12-16 17:42). 기본값은 실제 계정의
 *   `~/Library/Application Support/<앱 이름>/Crashpad`·`~/Library/Logs/<앱 이름>`이라, E2E·개발 실행이 실제 홈에 남기지 않게 합니다.
 * 패키징된 앱은 빈 목록(아무것도 바꾸지 않음). index.ts가 app ready 전, 단일 인스턴스 잠금 전에 `app.setPath`로 적용합니다.
 */
import { join } from 'node:path'

export type DevPathName = 'userData' | 'crashDumps' | 'logs'

export function devHomeOf(appPath: string): string {
  return join(appPath, '.dev-home')
}

export function devPathOverrides(input: { packaged: boolean; appPath: string }): ReadonlyArray<readonly [DevPathName, string]> {
  if (input.packaged) return []
  const h = devHomeOf(input.appPath)
  return [
    ['userData', join(h, 'userData')],
    ['crashDumps', join(h, 'crashDumps')],
    ['logs', join(h, 'logs')],
  ]
}
