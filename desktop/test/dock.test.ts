/** Dock 숨김/표시 (M5 2단계, ADR-0003 5절): Tray가 있을 때만 숨기고, 창을 열면 보임. app.dock은 가짜. */
import { describe, expect, it } from 'vitest'
import { DockController } from '../src/main/dock'

function setup(o: { windows?: number; tray?: boolean; noDock?: boolean } = {}) {
  const calls: string[] = []
  let windows = o.windows ?? 0
  const ctl = new DockController({
    dock: o.noDock ? undefined : { show: () => void calls.push('show'), hide: () => void calls.push('hide') },
    windowCount: () => windows,
    trayReady: () => o.tray ?? true,
  })
  return { ctl, calls, setWindows: (n: number) => (windows = n) }
}

describe('DockController', () => {
  it('창이 모두 닫히면 숨기고, 창을 열면 보임(한 번씩)', () => {
    const t = setup({ windows: 0 })
    t.ctl.onNoWindowMaybe()
    t.ctl.onNoWindowMaybe()
    expect(t.ctl.hidden).toBe(true)
    t.ctl.onWindowOpening()
    t.ctl.onWindowOpening()
    expect(t.calls).toEqual(['hide', 'show'])
  })

  it('창이 남아 있으면 숨기지 않음', () => {
    const t = setup({ windows: 1 })
    t.ctl.onNoWindowMaybe()
    expect(t.calls).toEqual([])
  })

  it('Tray가 없으면 숨기지 않음(앱에 다시 들어갈 길이 없어지므로)', () => {
    const t = setup({ windows: 0, tray: false })
    t.ctl.onNoWindowMaybe()
    expect(t.calls).toEqual([])
    expect(t.ctl.hidden).toBe(false)
  })

  it('Dock이 없는 플랫폼에서는 아무것도 하지 않음', () => {
    const t = setup({ windows: 0, noDock: true })
    t.ctl.onNoWindowMaybe()
    t.ctl.onWindowOpening()
    expect(t.ctl.hidden).toBe(false)
  })

  it('숨기지 않은 상태에서 창을 열면 show를 부르지 않음', () => {
    const t = setup({ windows: 0 })
    t.ctl.onWindowOpening()
    expect(t.calls).toEqual([])
  })
})
