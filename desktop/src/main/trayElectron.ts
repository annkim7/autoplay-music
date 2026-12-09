/**
 * Tray 메뉴 템플릿 → Electron 메뉴 옵션 (M5 2단계). 얇은 어댑터: 모양만 바꾸고 판단하지 않습니다.
 * electron은 type으로만 참조합니다(Vitest에서 그대로 검사). 실제 `Menu.buildFromTemplate`·`Tray`는 index.ts.
 */
import type { MenuItemConstructorOptions } from 'electron'
import type { TrayAction, TrayItem } from './trayMenu'

export function toElectronTemplate(items: readonly TrayItem[], onAction: (a: TrayAction) => void): MenuItemConstructorOptions[] {
  return items.map((i): MenuItemConstructorOptions => {
    if (i.type === 'separator') return { id: i.id, type: 'separator' }
    const action = i.action
    return {
      id: i.id,
      label: i.label,
      enabled: i.enabled,
      ...(i.submenu ? { submenu: toElectronTemplate(i.submenu, onAction) } : {}),
      ...(action && !i.submenu ? { click: () => onAction(action) } : {}),
    }
  })
}

/** Electron 객체를 감싼 포트(테스트에서 가짜로 바꿈) */
export interface TrayViewPort {
  setMenu(items: readonly TrayItem[]): void
  setTitle(title: string): void
}
