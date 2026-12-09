/**
 * 적용 중 종료 확인(ADR-0001 5절 "앱 종료", S12)과 미저장 초안 확인. 대화상자·관리자는 가짜.
 * 통합: 실제 SidecarManager(가짜 자식)로 강제 종료가 이 관리자가 띄운 자식에게만 신호를 보내는지.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DraftGuard, QuitController } from '../src/main/quitGuard'
import type { BusyQuitChoice, QuitTarget } from '../src/main/quitGuard'
import { buildSidecarLaunch } from '../src/main/safety'
import { SidecarManager } from '../src/main/sidecarManager'
import { WriteFlow } from '../src/main/writeFlow'
import type { WriteProxy } from '../src/main/writeFlow'
import { fakeSpawner } from './helpers/fakeChild'
import { EXAMPLE_DATA } from './helpers/sandbox'

const flush = () => new Promise((r) => setTimeout(r, 0))

function fakeMgr(busy: boolean) {
  const calls: Array<{ force?: boolean }> = []
  let resolveStop: () => void = () => {}
  const m: QuitTarget & { calls: typeof calls; finish(): void; busy: boolean } = {
    busy,
    calls,
    stop(o = {}) {
      calls.push(o)
      if (o.force || !m.busy) return Promise.resolve()
      return new Promise<void>((r) => (resolveStop = r))
    },
    finish() {
      m.busy = false
      resolveStop()
    },
  }
  return m
}

function setup(opts: { busy?: boolean; dirty?: boolean; discard?: boolean; choices?: BusyQuitChoice[]; noMgr?: boolean } = {}) {
  const log: string[] = []
  const mgr = fakeMgr(opts.busy ?? false)
  const draft = new DraftGuard(async () => (log.push('ask discard'), opts.discard ?? true))
  draft.setDirty(opts.dirty ?? false)
  const choices = [...(opts.choices ?? ['wait'])]
  const q = new QuitController({
    mgr: () => (opts.noMgr ? undefined : mgr),
    draft,
    confirmQuitWhileBusy: async () => (log.push('ask busy'), choices.shift() ?? 'wait'),
    beforeStop: () => log.push('health stop'),
    quit: () => log.push('quit'),
  })
  const ev = () => {
    const e = { prevented: false, preventDefault: () => (e.prevented = true) }
    return e
  }
  return { q, mgr, log, draft, ev }
}

describe('QuitController (적용 중 종료)', () => {
  it('진행 중이 아니면 묻지 않고 stop() → 종료, 마지막 before-quit은 통과', async () => {
    const { q, mgr, log, ev } = setup()
    const e = ev()
    q.onBeforeQuit(e)
    expect(e.prevented).toBe(true)
    await flush()
    expect(mgr.calls).toStrictEqual([{}])
    expect(log).toStrictEqual(['health stop', 'quit'])
    const last = ev()
    q.onBeforeQuit(last)
    expect(last.prevented).toBe(false)
  })

  it('적용 중 + 기다리기(기본): force 없이 stop() — POST가 끝난 뒤에 종료', async () => {
    const { q, mgr, log, ev } = setup({ busy: true, choices: ['wait'] })
    q.onBeforeQuit(ev())
    await flush()
    expect(log).toStrictEqual(['ask busy', 'health stop'])
    expect(mgr.calls).toStrictEqual([{}])
    expect(q.phase).toBe('waiting')
    mgr.finish()
    await flush()
    expect(log.at(-1)).toBe('quit')
  })

  it('적용 중 + 강제 종료: 사람이 고른 뒤에만 stop({ force: true })', async () => {
    const { q, mgr, log, ev } = setup({ busy: true, choices: ['force'] })
    q.onBeforeQuit(ev())
    await flush()
    expect(mgr.calls).toStrictEqual([{ force: true }])
    expect(log).toStrictEqual(['ask busy', 'health stop', 'quit'])
  })

  it('기다리는 중 다시 종료(두 번째 Cmd+Q): 다시 묻고, 강제를 고르면 그때 force', async () => {
    const { q, mgr, log, ev } = setup({ busy: true, choices: ['wait', 'force'] })
    q.onBeforeQuit(ev())
    await flush()
    expect(q.phase).toBe('waiting')
    const second = ev()
    q.onBeforeQuit(second)
    expect(second.prevented).toBe(true)
    await flush()
    expect(mgr.calls).toStrictEqual([{}, { force: true }])
    expect(log.filter((l) => l === 'quit')).toHaveLength(1)
  })

  it('묻는 중에 또 종료를 눌러도 대화상자가 겹치지 않음', async () => {
    let answer: (c: BusyQuitChoice) => void = () => {}
    const mgr = fakeMgr(true)
    let asks = 0
    const q = new QuitController({
      mgr: () => mgr,
      draft: new DraftGuard(async () => true),
      confirmQuitWhileBusy: () => (asks++, new Promise<BusyQuitChoice>((r) => (answer = r))),
      quit: () => {},
    })
    const e = { preventDefault: () => {} }
    q.onBeforeQuit(e)
    await flush()
    q.onBeforeQuit(e)
    q.onBeforeQuit(e)
    await flush()
    expect(asks).toBe(1)
    answer('force')
    await flush()
    expect(mgr.calls).toStrictEqual([{ force: true }])
  })

  it('미저장 초안: 먼저 묻고, 취소하면 종료 취소 — 사이드카는 멈추지 않음', async () => {
    const { q, mgr, log, ev } = setup({ busy: true, dirty: true, discard: false })
    q.onBeforeQuit(ev())
    await flush()
    expect(log).toStrictEqual(['ask discard'])
    expect(mgr.calls).toStrictEqual([])
    expect(q.phase).toBe('idle')
  })

  it('미저장 초안을 버리면 그다음 적용 중 확인, 창 닫기에서는 다시 묻지 않음', async () => {
    const { q, log, ev, draft } = setup({ busy: true, dirty: true, discard: true, choices: ['force'] })
    q.onBeforeQuit(ev())
    await flush()
    expect(log).toStrictEqual(['ask discard', 'ask busy', 'health stop', 'quit'])
    const close = { prevented: false, preventDefault() {
      this.prevented = true
    } }
    draft.onWindowClose(close, () => {})
    expect(close.prevented).toBe(false)
  })

  it('사이드카가 없으면 바로 종료', async () => {
    const { q, log, ev } = setup({ noMgr: true })
    q.onBeforeQuit(ev())
    await flush()
    expect(log).toStrictEqual(['quit'])
  })
})

/**
 * Cursor M4 리뷰 1: 확인 대화상자·백업·409 확인 대기처럼 POST가 나가 있지 않은(mgr.busy=false) 적용 세션 구간도
 * "적용 중"으로 봄. 실제 WriteFlow(가짜 프록시)를 사라지는 예약 확인에서 멈춰 둔 채 종료를 시도합니다.
 */
describe('QuitController (POST 밖 적용 세션 구간)', () => {
  const P = 'com.jazzdev.jazz.'
  async function sessionSetup(choices: BusyQuitChoice[]) {
    let answerVanish: (v: boolean) => void = () => {}
    const posts: string[] = []
    const flow = new WriteFlow({
      proxy: {
        get: (async (op: 'config' | 'status') =>
          op === 'config'
            ? { ok: true, value: { wake_lead_min: '5', alarms: [], warning: '', dirty: false, pmset_pending: false, launchd_broken: [], location: { base: '/b', live: ['/b'], is_live: true } } }
            : { ok: true, value: { pmset: '', agent: `${P}sleep.start\n   {}`, log: '' } }) as WriteProxy['get'],
        post: async (op) => (posts.push(op), { ok: true, value: { httpStatus: 200, ok: true, messages: [], errors: [], partial: false, needs_confirm: false } }),
      },
      mode: 'sandbox',
      labelPrefix: P,
      confirmVanishing: () => new Promise<boolean>((r) => (answerVanish = r)),
      confirmCopy: async () => false,
      backup: () => '/tmp/x',
    })
    const mgr = fakeMgr(false) // POST는 아직 나가지 않음
    const log: string[] = []
    const q = new QuitController({
      mgr: () => mgr,
      session: () => flow,
      draft: new DraftGuard(async () => true),
      confirmQuitWhileBusy: async () => (log.push('ask busy'), choices.shift() ?? 'wait'),
      beforeStop: () => log.push('health stop'),
      quit: () => log.push('quit'),
    })
    const applying = flow.apply({ ...EXAMPLE_DATA, alarms: [EXAMPLE_DATA.alarms[0]] })
    await flush()
    return { flow, mgr, log, q, posts, applying, answerVanish: (v: boolean) => answerVanish(v) }
  }

  it('확인 대화상자 대기 중(mgr.busy=false)에도 적용 중 확인을 묻고, 기다리기면 세션이 끝난 뒤에야 stop()', async () => {
    const t = await sessionSetup(['wait'])
    expect(t.flow.running).toBe(true)
    expect(t.mgr.busy).toBe(false)
    t.q.onBeforeQuit({ preventDefault: () => {} })
    await flush()
    expect(t.log).toStrictEqual(['ask busy'])
    expect(t.mgr.calls).toStrictEqual([]) // 아직 멈추지 않음
    expect(t.q.phase).toBe('waiting')
    t.answerVanish(true) // 사람이 확인 → 백업 → POST → 세션 끝
    await t.applying
    await flush()
    expect(t.posts).toStrictEqual(['apply'])
    expect(t.mgr.calls).toStrictEqual([{}]) // force 없이
    expect(t.log).toStrictEqual(['ask busy', 'health stop', 'quit'])
  })

  it('세션 중 강제 종료: 사람이 고른 뒤에만 force, 그 뒤 세션이 끝나도 다시 stop하지 않음', async () => {
    const t = await sessionSetup(['force'])
    t.q.onBeforeQuit({ preventDefault: () => {} })
    await flush()
    expect(t.mgr.calls).toStrictEqual([{ force: true }])
    t.answerVanish(false)
    await t.applying
    await flush()
    expect(t.mgr.calls).toStrictEqual([{ force: true }])
    expect(t.log.filter((l) => l === 'quit')).toHaveLength(1)
  })

  it('기다리는 중 다시 종료 → 강제를 고르면 그때 force, 세션이 끝난 뒤 중복 stop 없음', async () => {
    const t = await sessionSetup(['wait', 'force'])
    t.q.onBeforeQuit({ preventDefault: () => {} })
    await flush()
    expect(t.mgr.calls).toStrictEqual([])
    t.q.onBeforeQuit({ preventDefault: () => {} })
    await flush()
    expect(t.mgr.calls).toStrictEqual([{ force: true }])
    t.answerVanish(false)
    await t.applying
    await flush()
    expect(t.mgr.calls).toStrictEqual([{ force: true }])
    expect(t.log.filter((l) => l === 'quit')).toHaveLength(1)
  })

  it('세션이 없으면(진행 중 아님) 묻지 않음', async () => {
    const t = await sessionSetup([])
    t.answerVanish(false)
    await t.applying
    expect(t.flow.running).toBe(false)
    t.q.onBeforeQuit({ preventDefault: () => {} })
    await flush()
    expect(t.log).toStrictEqual(['health stop', 'quit'])
  })
})

describe('QuitController onQuitDecided (M5: Tray 대기 동작 버리기)', () => {
  function make(opts: { busy?: boolean; dirty?: boolean; discard?: boolean; choice?: BusyQuitChoice }) {
    const log: string[] = []
    const draft = new DraftGuard(async () => (log.push('ask discard'), opts.discard ?? true))
    draft.setDirty(opts.dirty ?? false)
    let idle: () => void = () => {}
    let running = opts.busy ?? false
    const q = new QuitController({
      mgr: () => fakeMgr(false),
      session: () => ({
        get running() {
          return running
        },
        whenIdle: () => (running ? new Promise<void>((r) => (idle = () => ((running = false), r()))) : Promise.resolve()),
      }),
      draft,
      confirmQuitWhileBusy: async () => (log.push('ask busy'), opts.choice ?? 'wait'),
      onQuitDecided: () => log.push('decided'),
      beforeStop: () => log.push('before stop'),
      quit: () => log.push('quit'),
    })
    const ev = { preventDefault: () => {} }
    return { q, log, ev, endSession: () => idle() }
  }

  it('미저장 확인에서 취소하면 부르지 않음(대기 동작 유지)', async () => {
    const t = make({ dirty: true, discard: false })
    t.q.onBeforeQuit(t.ev)
    await flush()
    expect(t.log).toEqual(['ask discard'])
  })

  it('적용 중 + 기다리기: 묻기 전에 먼저 부름(세션이 끝나 대기 동작이 실행되기 전)', async () => {
    const t = make({ busy: true, choice: 'wait' })
    t.q.onBeforeQuit(t.ev)
    await flush()
    expect(t.log).toEqual(['decided', 'ask busy'])
    t.endSession()
    await flush()
    await flush()
    expect(t.log).toEqual(['decided', 'ask busy', 'before stop', 'quit'])
  })

  it('적용 중이 아니어도 종료 전에 한 번', async () => {
    const t = make({})
    t.q.onBeforeQuit(t.ev)
    await flush()
    await flush()
    expect(t.log).toEqual(['decided', 'before stop', 'quit'])
  })
})

describe('DraftGuard (창 닫기 전 미저장 확인)', () => {
  it('변경이 없으면 막지 않음, 있으면 막고 물은 뒤 버리면 다시 닫음', async () => {
    let answer = false
    const g = new DraftGuard(async () => answer)
    const ev = () => {
      const e = { prevented: false, preventDefault: () => (e.prevented = true) }
      return e
    }
    let closed = 0
    const e0 = ev()
    g.onWindowClose(e0, () => closed++)
    expect(e0.prevented).toBe(false)

    g.setDirty(true)
    const e1 = ev()
    g.onWindowClose(e1, () => closed++)
    expect(e1.prevented).toBe(true)
    await flush()
    expect(closed).toBe(0) // 취소

    answer = true
    const e2 = ev()
    g.onWindowClose(e2, () => closed++)
    const e3 = ev() // 묻는 중 또 닫기: 막기만
    g.onWindowClose(e3, () => closed++)
    expect(e3.prevented).toBe(true)
    await flush()
    expect(closed).toBe(1)
    const e4 = ev() // 다시 닫힐 때는 통과
    g.onWindowClose(e4, () => closed++)
    expect(e4.prevented).toBe(false)

    // 다시 고치기 시작하면 앞선 "버림" 확인은 무효
    g.setDirty(false)
    g.setDirty(true)
    const e5 = ev()
    g.onWindowClose(e5, () => closed++)
    expect(e5.prevented).toBe(true)
  })
})

describe('강제 종료와 실제 SidecarManager (S12: 앱이 띄운 자식만)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('기다리기면 POST 중 신호 없음, 강제 종료를 고른 뒤에만 이 관리자의 자식에게 SIGTERM', async () => {
    const sp = fakeSpawner()
    const launch = buildSidecarLaunch('sandbox', { packaged: false, lang: 'en_US.UTF-8', sandbox: { devHome: '/fake/dev-home', fakebin: '/fake/fakebin' } })
    const mgr = new SidecarManager({ launch, script: '/fake/sidecar.py', spawn: sp.spawn, realpath: (p) => p, log: () => {} })
    mgr.start()
    sp.children[0]?.handshake()
    expect(mgr.status.state).toBe('ready')
    const end = mgr.beginRequest() // 적용 POST가 암호 창에서 기다리는 중
    const choices: BusyQuitChoice[] = ['wait', 'force']
    let quit = 0
    const q = new QuitController({
      mgr: () => mgr,
      draft: new DraftGuard(async () => true),
      confirmQuitWhileBusy: async () => choices.shift() ?? 'wait',
      quit: () => quit++,
    })
    q.onBeforeQuit({ preventDefault: () => {} })
    await vi.advanceTimersByTimeAsync(10_000)
    const child = sp.children[0]
    expect(child?.signals).toStrictEqual([]) // 기다리기: 아무 신호도 보내지 않음
    expect(quit).toBe(0)
    q.onBeforeQuit({ preventDefault: () => {} }) // 다시 종료 → 강제
    await vi.advanceTimersByTimeAsync(0)
    expect(child?.signals).toStrictEqual(['SIGTERM'])
    child?.exit(null, 'SIGTERM')
    await vi.advanceTimersByTimeAsync(0)
    expect(quit).toBe(1)
    expect(mgr.status.state).toBe('stopped')
    expect(sp.children).toHaveLength(1) // 재시작하지 않음
    end() // 늦게 끝난 end()는 무해
  })
})
