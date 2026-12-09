/**
 * TrayController (M5 2단계): API만으로 적용된 값(Q-M5-1 B), 메뉴·제목 갱신, 겹친 갱신, 분 타이머, 재생·정지 배선,
 * 적용 중 대기(Q-M5-4), Electron 메뉴 변환. Electron·사이드카 없이 가짜 포트로만 검사합니다.
 */
import { describe, expect, it } from 'vitest'
import type { AlarmInput, AlarmView, ApiResult, ConfigView, PostView, StatusView } from '../src/shared/schema'
import type { TrayStateView } from '../src/shared/tray'
import { TrayController } from '../src/main/trayController'
import type { TrayControllerDeps, TrayTimers } from '../src/main/trayController'
import { toElectronTemplate } from '../src/main/trayElectron'
import type { TrayAction, TrayItem } from '../src/main/trayMenu'
import type { StopResult } from '../src/main/trayStop'
import type { Mode } from '../src/main/proc'

const P = 'com.jazzdev.jazz.'
const NOW = new Date(2026, 11, 8, 7, 0, 30) // 화 07:00:30 로컬

const view = (id: string, name: string, extra: Partial<AlarmView> = {}): AlarmView => ({
  id,
  name,
  enabled: true,
  start: '09:00',
  end: '',
  days: 'MTWRFSU',
  query: 'q',
  volume: '',
  wake: false,
  malformed: false,
  ...extra,
})

const cfg = (over: Partial<ConfigView> = {}): ApiResult<ConfigView> => ({
  ok: true,
  value: {
    wake_lead_min: '5',
    alarms: [view('morning', '아침 재즈'), view('sleep', '수면 재즈')],
    warning: '',
    dirty: false,
    pmset_pending: false,
    launchd_broken: [],
    location: { base: '/fake/scripts', live: [], is_live: true },
    ...over,
  },
})
// 등록된 예약: morning 08:00 매일(설정 초안의 09:00과 다름 → 적용된 값이 기준인지 확인), sleep 22:00
const AGENT = `${P}morning.start\n   {'Hour': 8, 'Minute': 0}\n${P}morning.stop\n   {'Hour': 9, 'Minute': 0}\n${P}sleep.start\n   {'Hour': 22, 'Minute': 0}`
const status = (agent = AGENT): ApiResult<StatusView> => ({ ok: true, value: { pmset: '', agent, log: '' } })
const fail = <T,>(): ApiResult<T> => ({ ok: false, error: { kind: 'not-ready', message: '설정 서버가 준비되지 않았습니다' } })
const postOk: ApiResult<PostView> = { ok: true, value: { httpStatus: 200, ok: true, messages: [], errors: [], partial: false, needs_confirm: false } }

function setup(o: { mode?: Mode; showTime?: boolean; busy?: boolean; config?: () => Promise<ApiResult<ConfigView>>; status?: () => Promise<ApiResult<StatusView>>; base?: string | undefined } = {}) {
  const menus: Array<readonly TrayItem[]> = []
  const titles: string[] = []
  const states: TrayStateView[] = []
  const calls: string[] = []
  const timers: Array<{ fn: () => void; ms: number; cleared: boolean }> = []
  let busy = o.busy ?? false
  let waiters: Array<() => void> = []
  const fakeTimers: TrayTimers = {
    setTimeout: (fn, ms) => {
      const t = { fn, ms, cleared: false }
      timers.push(t)
      return t
    },
    clearTimeout: (h) => {
      ;(h as { cleared: boolean }).cleared = true
    },
  }
  const deps: TrayControllerDeps = {
    mode: o.mode ?? 'sandbox',
    labelPrefix: P,
    getConfig: o.config ?? (async () => cfg()),
    getStatus: o.status ?? (async () => status()),
    sidecarReady: () => true,
    scriptsBase: () => ('base' in o ? o.base : '/fake/scripts'),
    isBusy: () => busy,
    whenIdle: () => (busy ? new Promise<void>((r) => waiters.push(r)) : Promise.resolve()),
    testPlay: async (a: AlarmInput) => {
      calls.push(`testPlay:${a.id}:${a.start}`)
      return postOk
    },
    testStop: async () => {
      calls.push('testStop')
      return postOk
    },
    stopAlarms: async (ids, dir): Promise<StopResult[]> => {
      calls.push(`stopAlarms:${ids.join(',')}@${dir}`)
      return ids.map((id) => ({ id, status: 'exited', code: 0 }))
    },
    view: { setMenu: (m) => void menus.push(m), setTitle: (t) => void titles.push(t) },
    showTime: () => o.showTime ?? false,
    openSettings: () => void calls.push('openSettings'),
    quit: () => void calls.push('quit'),
    onState: (s) => void states.push(s),
    now: () => NOW,
    timers: fakeTimers,
  }
  const ctl = new TrayController(deps)
  return {
    ctl,
    menus,
    titles,
    states,
    calls,
    timers,
    last: () => menus[menus.length - 1] ?? [],
    setBusy(v: boolean) {
      busy = v
      if (!v) {
        const ws = waiters
        waiters = []
        for (const w of ws) w()
      }
    },
  }
}

const label = (items: readonly TrayItem[], id: string): string | undefined => items.find((i) => i.id === id)?.label
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r))
}

describe('TrayController: 표시', () => {
  it('처음엔 "불러오는 중", 갱신 뒤 등록된 예약 기준 "화 08:00 아침 재즈 (적용됨)"(초안의 09:00이 아님)', async () => {
    const t = setup()
    t.ctl.start()
    expect(label(t.menus[0] ?? [], 'next-alarm')).toBe('다음 알람: 불러오는 중')
    await flush()
    expect(label(t.last(), 'next-alarm')).toBe('다음 알람: 화 08:00 아침 재즈 (적용됨)')
    expect(t.states.at(-1)).toMatchObject({ nextAlarm: '화 08:00 아침 재즈', nextTime: '08:00', known: true, dirty: false })
    expect(t.ctl.state.nextAlarm).toBe('화 08:00 아침 재즈')
  })

  it('dirty·broken은 /api/config 그대로', async () => {
    const t = setup({ config: async () => cfg({ dirty: true, launchd_broken: ['sleep'] }) })
    await t.ctl.refresh()
    expect(label(t.last(), 'warn-dirty')).toBe('⚠ 미적용 변경 있음')
    expect(label(t.last(), 'warn-broken:sleep')).toBe('⚠ 예약 누락: sleep')
    expect(t.states.at(-1)).toMatchObject({ dirty: true, launchdBroken: ['sleep'] })
  })

  it('등록된 예약이 없으면 "적용된 알람 없음"', async () => {
    const t = setup({ status: async () => status('등록된 예약 없음') })
    await t.ctl.refresh()
    expect(label(t.last(), 'next-alarm')).toBe('적용된 알람 없음')
    expect(t.states.at(-1)?.nextAlarm).toBeUndefined()
  })

  it('메뉴 막대 시각: 설정이 켜져 있으면 "08:00", 꺼져 있으면 빈 제목', async () => {
    const on = setup({ showTime: true })
    await on.ctl.refresh()
    expect(on.titles.at(-1)).toBe('08:00')
    const off = setup({ showTime: false })
    await off.ctl.refresh()
    expect(off.titles.at(-1)).toBe('')
  })

  it('받기에 실패하면 마지막으로 받은 값을 유지', async () => {
    let ok = true
    const t = setup({ config: async () => (ok ? cfg() : fail()), status: async () => (ok ? status() : fail()) })
    await t.ctl.refresh()
    ok = false
    await t.ctl.refresh()
    expect(label(t.last(), 'next-alarm')).toBe('다음 알람: 화 08:00 아침 재즈 (적용됨)')
  })

  it('겹친 갱신: 먼저 시작해 늦게 끝난 응답은 버림', async () => {
    const resolvers: Array<(r: ApiResult<StatusView>) => void> = []
    const t = setup({ status: () => new Promise((r) => resolvers.push(r)) })
    const a = t.ctl.refresh()
    const b = t.ctl.refresh()
    resolvers[1]?.(status(`${P}sleep.start\n   {'Hour': 22, 'Minute': 0}`))
    await b
    resolvers[0]?.(status())
    await a
    expect(label(t.last(), 'next-alarm')).toBe('다음 알람: 화 22:00 수면 재즈 (적용됨)')
  })

  it('renderer로 보내는 상태에 경로가 없음', async () => {
    const t = setup()
    await t.ctl.refresh()
    expect(JSON.stringify(t.states)).not.toContain('/fake')
  })
})

describe('TrayController: 타이머', () => {
  it('다음 분 경계(0초 직후)에 맞춰 갱신하고 다시 예약, dispose하면 해제', async () => {
    const t = setup()
    t.ctl.start()
    expect(t.timers).toHaveLength(1)
    expect(t.timers[0]?.ms).toBe(60_000 - 30_000 + 50)
    t.timers[0]?.fn()
    expect(t.timers).toHaveLength(2)
    t.ctl.dispose()
    expect(t.timers[1]?.cleared).toBe(true)
  })
})

describe('TrayController: 동작', () => {
  const act = (t: ReturnType<typeof setup>, a: TrayAction) => t.ctl.onAction(a)

  it('설정 열기·종료는 주입된 함수로', () => {
    const t = setup()
    act(t, { kind: 'open-settings' })
    act(t, { kind: 'quit' })
    expect(t.calls).toEqual(['openSettings', 'quit'])
  })

  it('재생: 지금 /api/config 값으로 testPlay', async () => {
    const t = setup()
    act(t, { kind: 'play', alarmId: 'morning' })
    await flush()
    expect(t.calls).toEqual(['testPlay:morning:09:00'])
  })

  it('정지: ① testStop → ② 등록된 예약 id ∪ config id를 확인된 base로', async () => {
    const t = setup()
    act(t, { kind: 'stop' })
    await flush()
    expect(t.calls).toEqual(['testStop', 'stopAlarms:morning,sleep@/fake/scripts'])
  })

  it('정지 ②: 지금 받지 못하면 마지막 갱신 때 목록 + 알림', async () => {
    let ok = true
    const t = setup({ config: async () => (ok ? cfg({ alarms: [view('extra', 'x')] }) : fail()), status: async () => (ok ? status() : fail()) })
    await t.ctl.refresh()
    ok = false
    act(t, { kind: 'stop' })
    await flush()
    expect(t.calls).toEqual(['testStop', 'stopAlarms:morning,sleep,extra@/fake/scripts'])
    expect(t.ctl.queue.notice).toMatch(/마지막으로 받은 목록/)
  })

  it('정지: 대상 폴더를 모르면 ②는 하지 않고 알림', async () => {
    const t = setup({ base: undefined })
    act(t, { kind: 'stop' })
    await flush()
    expect(t.calls).toEqual(['testStop'])
    expect(t.ctl.queue.notice).toMatch(/설치 폴더/)
  })

  it('적용 중이면 대기 항목을 보여 주고, 끝난 뒤 실행 (Q-M5-4)', async () => {
    const t = setup({ busy: true })
    await t.ctl.refresh()
    act(t, { kind: 'play', alarmId: 'morning' })
    act(t, { kind: 'play', alarmId: 'morning' })
    expect(label(t.last(), 'pending')).toBe('⏳ 적용이 끝나면 실행됩니다')
    expect(label(t.last(), 'pending:0')).toBe('    ▶ 재생: 아침 재즈')
    expect(t.last().some((i) => i.id === 'pending:1')).toBe(false)
    expect(t.states.at(-1)?.pending).toEqual([{ kind: 'play', alarmId: 'morning', label: '아침 재즈' }])
    expect(t.calls).toEqual([])
    t.setBusy(false)
    await flush()
    expect(t.calls).toEqual(['testPlay:morning:09:00'])
    expect(t.last().some((i) => i.id === 'pending')).toBe(false)
  })

  it('종료가 결정되면 대기 동작을 버림', async () => {
    const t = setup({ busy: true })
    act(t, { kind: 'stop' })
    t.ctl.onQuitDecided()
    t.setBusy(false)
    await flush()
    expect(t.calls).toEqual([])
  })

  it('live-readonly: 메뉴 비활성, 눌러도(가짜 클릭) 아무것도 실행·대기하지 않음 (S19)', async () => {
    const t = setup({ mode: 'live-readonly' })
    await t.ctl.refresh()
    expect(t.last().find((i) => i.id === 'stop')?.enabled).toBe(false)
    act(t, { kind: 'stop' })
    act(t, { kind: 'play', alarmId: 'morning' })
    await flush()
    expect(t.calls).toEqual([])
    expect(t.ctl.state.pending).toEqual([])
  })
})

describe('toElectronTemplate', () => {
  it('구분선·하위 메뉴·클릭 → 동작, 정보 항목은 클릭 없음', async () => {
    const t = setup({ config: async () => cfg({ launchd_broken: ['sleep'] }) })
    await t.ctl.refresh()
    const got: TrayAction[] = []
    const tpl = toElectronTemplate(t.last(), (a) => got.push(a))
    expect(tpl.find((i) => i.id === 'sep-1')).toEqual({ id: 'sep-1', type: 'separator' })
    expect(tpl.find((i) => i.id === 'next-alarm')?.click).toBeUndefined()
    const play = tpl.find((i) => i.id === 'play')
    expect(play?.click).toBeUndefined()
    const sub = play?.submenu as Array<{ id?: string; click?: () => void }>
    sub.find((i) => i.id === 'play:sleep')?.click?.()
    tpl.find((i) => i.id === 'warn-broken:sleep')?.click?.(undefined as never, undefined as never, undefined as never)
    tpl.find((i) => i.id === 'quit')?.click?.(undefined as never, undefined as never, undefined as never)
    expect(got).toEqual([{ kind: 'play', alarmId: 'sleep' }, { kind: 'open-settings' }, { kind: 'quit' }])
  })
})
