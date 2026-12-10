/**
 * 로그인 항목 안전 (M5 2단계, Q-M5-2 → 가). 실제 시스템 API는 패키징 + live에서만, 그 밖은 메모리 모의.
 * 가짜 Electron app은 호출을 기록만 합니다(이 테스트는 실제 로그인 항목을 읽지도 바꾸지도 않음).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createLoginItemPort, MemoryLoginItemPort, onLoginItemChanged, syncAtStartup } from '../src/main/loginItem'
import type { LoginItemApi } from '../src/main/loginItem'
import type { Mode } from '../src/main/proc'

/** 실제 API 자리의 가짜: 불린 횟수·값만 기록 */
function fakeApi(): { api: LoginItemApi; calls: Array<{ openAtLogin: boolean }> } {
  const calls: Array<{ openAtLogin: boolean }> = []
  return { api: { setLoginItemSettings: (s) => void calls.push({ ...s }) }, calls }
}

const MODES: Mode[] = ['sandbox', 'live-readonly', 'live']

describe('createLoginItemPort', () => {
  it.each(MODES.map((m) => [m] as const))('패키징 전(%s): 모의 포트, 켜고 꺼도 실제 API 0회', (mode) => {
    const f = fakeApi()
    const port = createLoginItemPort({ packaged: false, mode, api: f.api })
    expect(port.real).toBe(false)
    expect(port).toBeInstanceOf(MemoryLoginItemPort)
    syncAtStartup(port, true)
    onLoginItemChanged(port, true, false)
    onLoginItemChanged(port, false, true)
    expect(f.calls).toEqual([])
    expect((port as MemoryLoginItemPort).calls).toEqual([true, false, true])
  })

  it.each([['sandbox'], ['live-readonly']] as const)('패키징 후에도 %s면 모의 포트, 실제 API 0회', (mode) => {
    const f = fakeApi()
    const port = createLoginItemPort({ packaged: true, mode, api: f.api })
    expect(port.real).toBe(false)
    onLoginItemChanged(port, false, true)
    expect(f.calls).toEqual([])
  })

  it('패키징 + live에서만 실제 API, 켤 때 정확히 1회', () => {
    const f = fakeApi()
    const port = createLoginItemPort({ packaged: true, mode: 'live', api: f.api })
    expect(port.real).toBe(true)
    onLoginItemChanged(port, false, true)
    expect(f.calls).toEqual([{ openAtLogin: true }])
  })

  it('packaged가 정확히 true가 아니면 실제가 아님', () => {
    const f = fakeApi()
    const port = createLoginItemPort({ packaged: 1 as unknown as boolean, mode: 'live', api: f.api })
    expect(port.real).toBe(false)
  })
})

describe('시작·변경 규칙', () => {
  it.each(MODES.flatMap((mode) => [true, false].map((packaged) => [mode, packaged] as const)))(
    '기본값(꺼짐)으로 시작하면 어느 모드에서도 호출 0회: %s, packaged=%s',
    (mode, packaged) => {
      const f = fakeApi()
      const port = createLoginItemPort({ packaged, mode, api: f.api })
      syncAtStartup(port, false)
      expect(f.calls).toEqual([])
      if (port instanceof MemoryLoginItemPort) expect(port.calls).toEqual([])
    },
  )

  it('켜진 채로 시작(패키징 + live)하면 켜짐으로 1회 맞춤', () => {
    const f = fakeApi()
    syncAtStartup(createLoginItemPort({ packaged: true, mode: 'live', api: f.api }), true)
    expect(f.calls).toEqual([{ openAtLogin: true }])
  })

  it('값이 같으면 다시 부르지 않음', () => {
    const f = fakeApi()
    const port = createLoginItemPort({ packaged: true, mode: 'live', api: f.api })
    onLoginItemChanged(port, true, true)
    onLoginItemChanged(port, false, false)
    expect(f.calls).toEqual([])
  })
})

describe('소스 규칙', () => {
  it('loginItem.ts는 읽기 API를 쓰지 않고, 실제 호출은 한 곳뿐', () => {
    const src = readFileSync(resolve(__dirname, '../src/main/loginItem.ts'), 'utf8')
    expect(src).not.toMatch(/getLoginItemSettings/)
    expect(src.match(/\.setLoginItemSettings\(/g)).toHaveLength(1)
    expect(src).not.toMatch(/from 'electron'/)
  })

  it('index.ts 배선: 실제 패키징 여부·실제 모드로 포트를 만들고, 시작 때는 저장된 설정 값으로만 맞춤', () => {
    const src = readFileSync(resolve(__dirname, '../src/main/index.ts'), 'utf8')
    expect(src).toContain('createLoginItemPort({ packaged: app.isPackaged, mode, api: app })')
    expect(src).toContain('syncAtStartup(loginPort, settings.value.loginItem)')
    expect(src.match(/createLoginItemPort\(/g)).toHaveLength(1)
    // 모드는 사이드카·프록시와 같은 실제 모드(섞인 상태면 live-readonly로 낮춘 값)
    expect(src).toContain('const mode = plan.effectiveMode')
  })
})
