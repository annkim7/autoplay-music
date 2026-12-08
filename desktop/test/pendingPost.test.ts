/**
 * 멈춘 POST와 관리자 암호 창 대기 구분 (README "알려진 한계" 절의 M4 계획).
 * - POST 경과 시간을 앱 상태(`pendingPost`)에 노출
 * - 진행 중에도 헬스체크 ping(GET, LOCK 밖)은 계속되고, 그 결과로 "응답 대기(살아 있음)"/"응답 없음(멈춤 의심)" 구분
 * - 헬스체크와의 관계: ping이 실패해도 POST 중에는 재시작하지 않음(S12), 자동으로 끊지 않음
 * 가짜 자식·가짜 전송·가짜 ping. 실제 프로세스·네트워크 없음.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiProxy } from '../src/main/apiProxy'
import type { HttpResponse } from '../src/main/apiProxy'
import { AppStateStore } from '../src/main/appState'
import { HealthMonitor } from '../src/main/health'
import { buildSidecarLaunch } from '../src/main/safety'
import { SidecarManager } from '../src/main/sidecarManager'
import { WriteFlow } from '../src/main/writeFlow'
import type { WriteProxy } from '../src/main/writeFlow'
import { banners, pendingBanner } from '../src/renderer/src/banners'
import { fakeSpawner } from './helpers/fakeChild'
import { EXAMPLE_DATA } from './helpers/sandbox'

describe('진행 중 POST 표시 (멈춤 vs 암호 창 대기)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('POST 중 ping 결과로 응답 대기/응답 없음을 구분하고, 재시작·자동 중단은 하지 않음', async () => {
    let now = 1_000_000
    const sp = fakeSpawner()
    const launch = buildSidecarLaunch('sandbox', { packaged: false, lang: 'en_US.UTF-8', sandbox: { devHome: '/fake/dev-home', fakebin: '/fake/fakebin' } })
    const mgr = new SidecarManager({ launch, script: '/fake/sidecar.py', spawn: sp.spawn, realpath: (p) => p, log: () => {} })
    const store = new AppStateStore({ mode: 'sandbox', getConfig: async () => ({ ok: false, error: { kind: 'network', message: '' } }), now: () => now })
    store.attach(mgr)
    let alive = true
    const restarts: boolean[] = []
    const health = new HealthMonitor({
      mgr: {
        get status() {
          return mgr.status
        },
        requestRestart: () => {
          const r = mgr.requestRestart()
          restarts.push(r)
          return r
        },
      },
      ping: async () => alive,
      onResult: (a) => store.notePing(a),
      log: () => {},
      // 실행 중(running)이어야 실패 시 재시작을 요청함. 주기 ping은 끄고(24시간) 아래에서 tick()으로만 부름
      intervalMs: 24 * 60 * 60_000,
    })
    health.start()
    // 응답하지 않는 POST(관리자 암호 창 대기 또는 멈춤). 시간 제한 없음
    let respond: (r: HttpResponse) => void = () => {}
    let aborted = false
    const proxy = new ApiProxy({
      mode: 'sandbox',
      mgr,
      transport: () =>
        new Promise<HttpResponse>((res) => {
          respond = res // 실패시키는 곳 없음: 앱이 끊지 않는 것을 확인
        }),
      onPost: (op) => store.beginPost(op),
    })
    mgr.start()
    sp.children[0]?.handshake()
    expect(mgr.status.state).toBe('ready')

    const pending = proxy.post('apply', EXAMPLE_DATA).then((r) => {
      aborted = !r.ok
      return r
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(mgr.busy).toBe(true)
    expect(store.view.pendingPost).toStrictEqual({ op: 'apply', startedAt: 1_000_000 })
    // 3초 전에는 배너 없음, 그 뒤 ping 결과 전에는 "확인 중"
    expect(pendingBanner(store.view, now + 1_000)).toBeUndefined()
    now += 5_000
    expect(pendingBanner(store.view, now)?.title).toBe('적용 진행 중 (5초)')

    // ping 살아 있음 → 응답 대기 중(암호 창 등)
    await health.tick()
    expect(store.view.pendingPost?.lastPing).toStrictEqual({ at: now, alive: true })
    expect(pendingBanner(store.view, now)).toMatchObject({ level: 'info', title: '적용 응답 대기 중 (5초)' })

    // ping 실패 → 응답 없음(멈춤 의심). 그래도 POST 중이라 재시작하지 않음(S12)
    alive = false
    now += 60_000
    await health.tick()
    expect(restarts).toStrictEqual([false])
    expect(sp.children).toHaveLength(1)
    expect(sp.children[0]?.signals).toStrictEqual([])
    expect(mgr.status.state).toBe('ready')
    const b = banners(store.view, undefined, now).find((x) => x.id === 'pending')
    expect(b).toMatchObject({ level: 'error', title: '적용 응답 없음 (65초)' })
    expect(b?.lines.join(' ')).toContain('자동으로 끊지 않습니다')

    // 오래 지나도 앱이 스스로 끊지 않음
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(aborted).toBe(false)
    expect(mgr.busy).toBe(true)

    // 응답이 오면 표시가 사라지고, 그 뒤 ping 결과는 기록하지 않음
    respond({ status: 200, body: JSON.stringify({ ok: true, messages: ['적용'] }) })
    expect((await pending).ok).toBe(true)
    expect(store.view.pendingPost).toBeUndefined()
    expect(mgr.busy).toBe(false)
    store.notePing(true)
    expect(store.view.pendingPost).toBeUndefined()
    // POST가 끝난 뒤의 ping 실패는 원래대로 재시작
    alive = false
    await health.tick()
    expect(restarts).toStrictEqual([false, true])
    health.stop()
  })

  it('POST 밖 적용 세션(확인 대화상자 대기) 중 ping 실패 → 재시작 요청 자체를 하지 않음, 세션이 끝나면 원래대로', async () => {
    const sp = fakeSpawner()
    const launch = buildSidecarLaunch('sandbox', { packaged: false, lang: 'en_US.UTF-8', sandbox: { devHome: '/fake/dev-home', fakebin: '/fake/fakebin' } })
    const mgr = new SidecarManager({ launch, script: '/fake/sidecar.py', spawn: sp.spawn, realpath: (p) => p, log: () => {} })
    mgr.start()
    sp.children[0]?.handshake()
    let answer: (v: boolean) => void = () => {}
    const P = 'com.jazzdev.jazz.'
    const flow = new WriteFlow({
      proxy: {
        get: (async (op: 'config' | 'status') =>
          op === 'config'
            ? { ok: true, value: { wake_lead_min: '5', alarms: [], warning: '', dirty: false, pmset_pending: false, launchd_broken: [], location: { base: '/b', live: ['/b'], is_live: true } } }
            : { ok: true, value: { pmset: '', agent: `${P}sleep.start\n   {}`, log: '' } }) as WriteProxy['get'],
        post: async () => ({ ok: true, value: { httpStatus: 200, ok: true, messages: [], errors: [], partial: false, needs_confirm: false } }),
      },
      mode: 'sandbox',
      labelPrefix: P,
      confirmVanishing: () => new Promise<boolean>((r) => (answer = r)),
      confirmCopy: async () => false,
      backup: () => '/tmp/x',
    })
    const restarts: boolean[] = []
    const logs: string[] = []
    const health = new HealthMonitor({
      mgr: {
        get status() {
          return mgr.status
        },
        requestRestart: () => {
          const r = mgr.requestRestart()
          restarts.push(r)
          return r
        },
      },
      ping: async () => false, // 계속 실패
      isBusy: () => flow.running,
      log: (s) => logs.push(s),
      intervalMs: 24 * 60 * 60_000,
    })
    health.start()
    const applying = flow.apply({ ...EXAMPLE_DATA, alarms: [EXAMPLE_DATA.alarms[0]] })
    await vi.advanceTimersByTimeAsync(0)
    expect(flow.running).toBe(true)
    expect(mgr.busy).toBe(false) // POST는 아직 나가지 않음
    await health.tick()
    expect(restarts).toStrictEqual([]) // 재시작 요청 없음
    expect(sp.children[0]?.signals).toStrictEqual([])
    expect(logs.at(-1)).toContain('적용 세션 진행 중')
    answer(false) // 취소 → 세션 끝
    await applying
    await health.tick()
    expect(restarts).toStrictEqual([true]) // 세션 밖에서는 원래대로 재시작
    health.stop()
  })

  it('POST 시작 전의 ping 결과는 새 POST에 붙이지 않음', () => {
    let now = 10
    const store = new AppStateStore({ mode: 'sandbox', getConfig: async () => ({ ok: false, error: { kind: 'network', message: '' } }), now: () => now })
    const end1 = store.beginPost('save')
    store.notePing(false)
    end1()
    now = 20
    store.beginPost('apply')
    expect(store.view.pendingPost).toStrictEqual({ op: 'apply', startedAt: 20 })
  })
})
