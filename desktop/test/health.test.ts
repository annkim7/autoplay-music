/** ADR-0001 5절 헬스체크: 15초마다 ping, 실패 = 죽음 → requestRestart(), POST 중이면 관리자가 무시(S12). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HEALTH_INTERVAL_MS, HealthMonitor } from '../src/main/health'
import { SidecarManager } from '../src/main/sidecarManager'
import { buildSidecarLaunch } from '../src/main/safety'
import { fakeSpawner } from './helpers/fakeChild'

function target(state = 'ready') {
  const t = { status: { state }, restarts: 0, requestRestart: () => (t.restarts++, true) }
  return t
}

describe('HealthMonitor', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('15초마다 ping, 성공이면 아무것도 안 함, 실패면 재시작 요청', async () => {
    expect(HEALTH_INTERVAL_MS).toBe(15_000)
    const t = target()
    let alive = true
    let pings = 0
    const h = new HealthMonitor({ mgr: t, ping: async () => (pings++, alive), log: () => {} })
    h.start()
    await vi.advanceTimersByTimeAsync(14_999)
    expect(pings).toBe(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(pings).toBe(1)
    expect(t.restarts).toBe(0)
    alive = false
    await vi.advanceTimersByTimeAsync(15_000)
    expect(pings).toBe(2)
    expect(t.restarts).toBe(1)
    h.stop()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(pings).toBe(2)
  })

  it('ready가 아니면 ping하지 않음, ping 예외도 실패로 봄', async () => {
    const t = target('backoff')
    let pings = 0
    const h = new HealthMonitor({ mgr: t, ping: async () => (pings++, true), log: () => {} })
    await h.tick()
    expect(pings).toBe(0)
    const t2 = target()
    const h2 = new HealthMonitor({
      mgr: t2,
      ping: async () => {
        throw new Error('x')
      },
      log: () => {},
    })
    h2.start()
    await h2.tick()
    expect(t2.restarts).toBe(1)
    h2.stop()
  })

  it('POST 진행 중이면 실제 관리자는 재시작하지 않음 (바쁨)', async () => {
    const sp = fakeSpawner()
    const launch = buildSidecarLaunch('sandbox', { packaged: false, lang: 'en_US.UTF-8', sandbox: { devHome: '/fake/dev-home', fakebin: '/fake/fakebin' } })
    const mgr = new SidecarManager({ launch, script: '/fake/sidecar.py', spawn: sp.spawn, realpath: (p) => p, log: () => {} })
    mgr.start()
    sp.children[0]?.handshake()
    expect(mgr.status.state).toBe('ready')
    const end = mgr.beginRequest()
    const logs: string[] = []
    const h = new HealthMonitor({ mgr, ping: async () => false, log: (l) => logs.push(l) })
    h.start()
    await h.tick()
    expect(sp.calls).toHaveLength(1)
    expect(sp.children[0]?.signals).toStrictEqual([])
    expect(logs.join()).toMatch(/POST 진행 중/)
    end()
    await h.tick()
    expect(sp.children[0]?.signals).toContain('SIGTERM')
    h.stop()
  })
})
