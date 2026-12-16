/**
 * M6 D3 Tray 훅 접근 (#57). 훅은 앱이 `JAZZ_E2E_TRAY_HOOK=1` + 패키징 전 + sandbox일 때만 main 프로세스 globalThis에 겁니다
 * (src/main/testGuards.ts). 앱을 `launchApp(tmp, e2eEnv(tmp, { trayHook: true }))`로 띄운 경우에만 씁니다.
 * 훅은 지금 메뉴에 켜진 재생·정지만 실행합니다(메뉴 클릭과 같은 조건).
 */
import type { ElectronApplication } from '@playwright/test'
import { E2E_TRAY_HOOK_GLOBAL } from '../../src/main/testGuards'
import type { TrayHookResult } from '../../src/main/testGuards'
import type { TrayItem } from '../../src/main/trayMenu'

type HookShape = { menu(): unknown; act(a: unknown): unknown }

/** 지금 그려진 메뉴. 훅이 없으면 던짐 */
export async function trayMenu(app: ElectronApplication): Promise<TrayItem[]> {
  return app.evaluate((_e, key) => {
    const h = (globalThis as unknown as Record<string, HookShape | undefined>)[key]
    if (!h) throw new Error('Tray 테스트 훅이 없습니다(JAZZ_E2E_TRAY_HOOK=1로 띄웠는지 확인)')
    return h.menu() as never
  }, E2E_TRAY_HOOK_GLOBAL)
}

/** 재생·정지 실행. 훅이 없으면 던짐 */
export async function trayAct(app: ElectronApplication, action: { kind: 'stop' } | { kind: 'play'; alarmId: string }): Promise<TrayHookResult> {
  return app.evaluate(
    (_e, arg) => {
      const h = (globalThis as unknown as Record<string, HookShape | undefined>)[arg.key]
      if (!h) throw new Error('Tray 테스트 훅이 없습니다(JAZZ_E2E_TRAY_HOOK=1로 띄웠는지 확인)')
      return h.act(arg.action) as never
    },
    { key: E2E_TRAY_HOOK_GLOBAL, action },
  )
}
