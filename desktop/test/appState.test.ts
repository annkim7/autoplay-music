/**
 * 앱 상태(배너 재료): 적용 중 사망 확인(ADR-0001 5절), 화면용 사이드카 상태에 포트·토큰 없음(S22),
 * 그리고 SidecarManager의 핸드셰이크 뒤 ping 확인(verifyReady).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppStateStore } from '../src/main/appState'
import { buildSidecarLaunch } from '../src/main/safety'
import { SidecarManager } from '../src/main/sidecarManager'
import type { SidecarConnection } from '../src/main/sidecarManager'
import type { ApiResult, ConfigView } from '../src/shared/schema'
import { FAKE_TOKEN, fakeSpawner } from './helpers/fakeChild'

const launch = () =>
  buildSidecarLaunch('sandbox', { packaged: false, lang: 'en_US.UTF-8', sandbox: { devHome: '/fake/dev-home', fakebin: '/fake/fakebin' } })

function cfg(over: Partial<ConfigView> = {}): ApiResult<ConfigView> {
  return {
    ok: true,
    value: {
      wake_lead_min: '5',
      alarms: [],
      warning: '',
      dirty: false,
      pmset_pending: false,
      launchd_broken: [],
      location: { base: '/b', live: ['/b'], is_live: true },
      ...over,
    },
  }
}

describe('AppStateStore', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('적용 중 사망: diedDuringRequest를 붙잡아 두었다가 다시 ready가 되면 dirty·launchd_broken 확인', async () => {
    const sp = fakeSpawner()
    const mgr = new SidecarManager({ launch: launch(), script: '/fake/sidecar.py', spawn: sp.spawn, realpath: (p) => p, log: () => {} })
    let configCalls = 0
    const store = new AppStateStore({
      mode: 'sandbox',
      getConfig: async () => (configCalls++, cfg({ dirty: true, launchd_broken: ['com.jazzdev.jazz.morning.start'] })),
    })
    store.attach(mgr)
    mgr.start()
    sp.children[0]?.handshake()
    expect(store.view.sidecar.state).toBe('ready')
    mgr.beginRequest()
    sp.children[0]?.exit(null, 'SIGKILL') // 적용 중 사망
    expect(store.view.sidecar.state).toBe('backoff')
    expect(store.view.interruptedApply).toStrictEqual({ checking: true })
    await vi.advanceTimersByTimeAsync(1_000)
    sp.children[1]?.handshake()
    expect(store.view.sidecar.state).toBe('ready') // 관리자 상태에서는 diedDuringRequest가 사라졌지만
    await vi.advanceTimersByTimeAsync(0)
    expect(configCalls).toBe(1)
    expect(store.view.interruptedApply).toStrictEqual({ checking: false, dirty: true, launchd_broken: ['com.jazzdev.jazz.morning.start'] })
  })

  it('확인 결과 문제가 없으면(dirty 아님·broken 없음) 표시를 지움 (latch 해제)', async () => {
    const sp = fakeSpawner()
    const mgr = new SidecarManager({ launch: launch(), script: '/fake/sidecar.py', spawn: sp.spawn, realpath: (p) => p, log: () => {} })
    const store = new AppStateStore({ mode: 'sandbox', getConfig: async () => cfg() })
    store.attach(mgr)
    mgr.start()
    sp.children[0]?.handshake()
    mgr.beginRequest()
    sp.children[0]?.exit(1)
    expect(store.view.interruptedApply).toStrictEqual({ checking: true })
    await vi.advanceTimersByTimeAsync(1_000)
    sp.children[1]?.handshake()
    await vi.advanceTimersByTimeAsync(0)
    expect(store.view.interruptedApply).toBeUndefined()
    expect(store.view).not.toHaveProperty('interruptedApply')
  })

  it('확인 중에 또 죽으면 오래된 확인 응답은 버리고 최신 세대 결과만 반영', async () => {
    const sp = fakeSpawner()
    const mgr = new SidecarManager({ launch: launch(), script: '/fake/sidecar.py', spawn: sp.spawn, realpath: (p) => p, log: () => {} })
    const pending: Array<(r: ApiResult<ConfigView>) => void> = []
    const store = new AppStateStore({ mode: 'sandbox', getConfig: () => new Promise((r) => pending.push(r)) })
    store.attach(mgr)
    mgr.start()
    sp.children[0]?.handshake()
    mgr.beginRequest()
    sp.children[0]?.exit(1) // 1세대 사망
    await vi.advanceTimersByTimeAsync(1_000)
    sp.children[1]?.handshake() // 1세대 확인 시작 (응답 대기)
    expect(pending).toHaveLength(1)
    mgr.beginRequest()
    sp.children[1]?.exit(1) // 확인 응답 전에 2세대 사망
    await vi.advanceTimersByTimeAsync(2_000)
    sp.children[2]?.handshake() // 2세대 확인 시작
    expect(pending).toHaveLength(2)
    pending[1]?.(cfg({ dirty: true })) // 최신 세대: 문제 있음
    await vi.advanceTimersByTimeAsync(0)
    expect(store.view.interruptedApply).toStrictEqual({ checking: false, dirty: true, launchd_broken: [] })
    pending[0]?.(cfg()) // 늦게 온 1세대 "문제 없음" 응답은 무시
    await vi.advanceTimersByTimeAsync(0)
    expect(store.view.interruptedApply).toStrictEqual({ checking: false, dirty: true, launchd_broken: [] })
  })

  it('확인에 실패하면 checkFailed', async () => {
    const sp = fakeSpawner()
    const mgr = new SidecarManager({ launch: launch(), script: '/fake/sidecar.py', spawn: sp.spawn, realpath: (p) => p, log: () => {} })
    const store = new AppStateStore({ mode: 'sandbox', getConfig: async () => ({ ok: false, error: { kind: 'network', message: 'x' } }) })
    store.attach(mgr)
    mgr.start()
    sp.children[0]?.handshake()
    mgr.beginRequest()
    sp.children[0]?.exit(1)
    await vi.advanceTimersByTimeAsync(1_000)
    sp.children[1]?.handshake()
    await vi.advanceTimersByTimeAsync(0)
    expect(store.view.interruptedApply).toStrictEqual({ checking: false, checkFailed: true })
  })

  it('화면용 상태에 포트·pid·토큰이 없음, 준비되지 않으면 쓰기 버튼 꺼짐', () => {
    const sp = fakeSpawner()
    const mgr = new SidecarManager({ launch: launch(), script: '/fake/sidecar.py', spawn: sp.spawn, realpath: (p) => p, log: () => {} })
    const seen: string[] = []
    const store = new AppStateStore({ mode: 'sandbox', getConfig: async () => cfg() })
    store.onChange((s) => seen.push(JSON.stringify(s)))
    store.attach(mgr)
    mgr.start()
    sp.children[0]?.stderr.write(`oops ${FAKE_TOKEN}\n`)
    sp.children[0]?.handshake()
    sp.children[0]?.exit(20)
    const all = seen.join('\n') + JSON.stringify(store.view)
    expect(all).not.toContain(FAKE_TOKEN)
    expect(all).not.toContain('54321') // 가짜 핸드셰이크 포트
    expect(all).not.toMatch(/"pid"|"port"/)
    expect(store.view.writes).toMatchObject({ save: false, apply: false })
  })

  it('사이드카를 띄우지 않을 때 이유를 보여 줌', () => {
    const store = new AppStateStore({ mode: 'live-readonly', getConfig: async () => cfg() })
    store.setNotStarted('섞인 상태')
    expect(store.view.sidecar).toStrictEqual({ state: 'not-started', busy: false, message: '섞인 상태' })
  })
})

describe('SidecarManager verifyReady (핸드셰이크 뒤 GET /api/ping)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  function mk(result: () => Promise<'ok' | 'mismatch' | 'unreachable'>) {
    const sp = fakeSpawner()
    const got: SidecarConnection[] = []
    const mgr = new SidecarManager({
      launch: launch(),
      script: '/fake/sidecar.py',
      spawn: sp.spawn,
      realpath: (p) => p,
      log: () => {},
      verifyReady: (c) => (got.push(c), result()),
    })
    mgr.start()
    sp.children[0]?.handshake()
    return { mgr, sp, got }
  }

  it('확인 전에는 starting(연결·beginRequest 불가), ok면 ready', async () => {
    let resolve: (v: 'ok') => void = () => {}
    const { mgr, got } = mk(() => new Promise((r) => (resolve = r)))
    expect(mgr.status.state).toBe('starting')
    expect(mgr.connection).toBeUndefined()
    expect(() => mgr.beginRequest()).toThrow()
    expect(got[0]?.base).toBe('/fake/dev-home/scripts')
    resolve('ok')
    await vi.advanceTimersByTimeAsync(0)
    expect(mgr.status.state).toBe('ready')
    expect(mgr.connection?.port).toBe(54321)
  })

  it('mismatch면 base-mismatch로 중지(재시작 없음)', async () => {
    const { mgr, sp } = mk(async () => 'mismatch')
    await vi.advanceTimersByTimeAsync(0)
    expect(mgr.status).toMatchObject({ state: 'failed', reason: 'base-mismatch' })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sp.calls).toHaveLength(1)
  })

  it('unreachable이면 실패 1회로 세고 백오프 재시작', async () => {
    const { mgr, sp } = mk(async () => 'unreachable')
    await vi.advanceTimersByTimeAsync(0)
    expect(mgr.status.state).toBe('backoff')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sp.calls).toHaveLength(2)
  })
})
