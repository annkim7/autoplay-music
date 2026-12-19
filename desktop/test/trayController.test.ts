/**
 * TrayController (M5 2단계): API만으로 적용된 값(Q-M5-1 B), 메뉴·제목 갱신, 겹친 갱신, 분 타이머, 재생·정지 배선,
 * 적용 중 대기(Q-M5-4), Electron 메뉴 변환. Electron·사이드카 없이 가짜 포트로만 검사합니다.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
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

function setup(
  o: {
    mode?: Mode
    showTime?: boolean
    busy?: boolean
    kind?: string
    holdPlay?: boolean
    holdStop?: boolean
    config?: () => Promise<ApiResult<ConfigView>>
    status?: () => Promise<ApiResult<StatusView>>
    base?: string | undefined
  } = {},
) {
  const menus: Array<readonly TrayItem[]> = []
  const titles: string[] = []
  const states: TrayStateView[] = []
  const calls: string[] = []
  const timers: Array<{ fn: () => void; ms: number; cleared: boolean }> = []
  let busy = o.busy ?? false
  const waiters: Array<() => void> = []
  let releasePlay: () => void = () => {}
  let releaseStop: () => void = () => {}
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
    sessionKind: () => (busy ? o.kind : undefined),
    whenIdle: () => (busy ? new Promise<void>((r) => waiters.push(r)) : Promise.resolve()),
    testPlay: async (a: AlarmInput) => {
      calls.push(`testPlay:${a.id}:${a.start}`)
      if (!o.holdPlay) return postOk
      // Tray 자신이 시작한 재생 테스트 세션을 흉내: 끝날 때까지 쓰기 세션(kind 'test')이 진행 중
      busy = true
      o.kind = 'test'
      await new Promise<void>((r) => (releasePlay = r))
      busy = false
      for (const w of waiters.splice(0)) w()
      return postOk
    },
    testStop: async () => {
      calls.push('testStop')
      if (!o.holdStop) return postOk
      // Tray 자신이 시작한 정지 ① 세션을 흉내: 끝날 때까지 쓰기 세션(kind 'stop')이 진행 중
      busy = true
      o.kind = 'stop'
      await new Promise<void>((r) => (releaseStop = r))
      busy = false
      for (const w of waiters.splice(0)) w()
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
      if (!v) for (const w of waiters.splice(0)) w()
    },
    releasePlay: () => releasePlay(),
    releaseStop: () => releaseStop(),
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
    expect(t.states.at(-1)).toMatchObject({ nextAlarm: '화 08:00 아침 재즈', nextTime: '08:00', nextDayLetter: 'T', known: true, dirty: false })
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
    const t = setup({ busy: true, kind: 'apply' })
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

describe('TrayController: M5 3단계 (대기 이유·결과·a)', () => {
  it.each([
    ['apply', 'apply', '⏳ 적용이 끝나면 실행됩니다'],
    ['save', 'save', '⏳ 저장이 끝나면 실행됩니다'],
    ['test', 'test', '⏳ 재생 테스트가 끝나면 실행됩니다'],
    ['stop(설정 창의 재생 정지)', 'stop', '⏳ 진행 중인 작업이 끝나면 실행됩니다'],
    ['종류 모름', undefined, '⏳ 진행 중인 작업이 끝나면 실행됩니다'],
  ] as const)('설정 창 세션 %s 중에 누르면 → 메뉴와 renderer 상태 모두 그 이유', async (_n, kind, header) => {
    const t = setup({ busy: true, ...(kind ? { kind } : {}) })
    await t.ctl.refresh()
    t.ctl.onAction({ kind: 'stop' })
    expect(label(t.last(), 'pending')).toBe(header)
    expect(t.states.at(-1)?.pendingReason).toBe(kind === 'apply' || kind === 'save' || kind === 'test' ? kind : 'unknown')
    expect(t.calls).toEqual([])
  })

  it('Tray가 시작한 재생 테스트 세션 중에 정지 → "재생 테스트가 끝나면"(남경 님 결정 22:24)', async () => {
    const t = setup({ holdPlay: true })
    await t.ctl.refresh()
    t.ctl.onAction({ kind: 'play', alarmId: 'morning' })
    await flush()
    expect(t.calls).toEqual(['testPlay:morning:09:00']) // Tray의 재생이 세션을 잡고 있음
    t.ctl.onAction({ kind: 'stop' })
    expect(label(t.last(), 'pending')).toBe('⏳ 재생 테스트가 끝나면 실행됩니다')
    expect(t.states.at(-1)?.pendingReason).toBe('test')
    expect(t.ctl.state.pendingReason).toBe('test')
    t.releasePlay()
    await flush()
    expect(t.calls).toEqual(['testPlay:morning:09:00', 'testStop', 'stopAlarms:morning,sleep@/fake/scripts'])
  })

  it('Tray가 시작한 정지 세션(정지 ①) 중에 재생 → 그대로 "앞선 메뉴 막대 동작이 끝나면"', async () => {
    const t = setup({ holdStop: true })
    await t.ctl.refresh()
    t.ctl.onAction({ kind: 'stop' })
    await flush()
    expect(t.calls).toEqual(['testStop']) // Tray의 정지 ①이 세션(kind 'stop')을 잡고 있음
    t.ctl.onAction({ kind: 'play', alarmId: 'morning' })
    expect(label(t.last(), 'pending')).toBe('⏳ 앞선 메뉴 막대 동작이 끝나면 실행됩니다')
    expect(t.states.at(-1)?.pendingReason).toBe('tray')
    t.releaseStop()
    await flush()
    expect(t.calls).toEqual(['testStop', 'stopAlarms:morning,sleep@/fake/scripts', 'testPlay:morning:09:00'])
  })

  it('b: 재생·정지가 끝나면 ✓ HH:MM 결과(로컬 시각), actionSeq가 늘어남', async () => {
    const t = setup()
    await t.ctl.refresh()
    expect(t.ctl.state.actionSeq).toBe(0)
    t.ctl.onAction({ kind: 'play', alarmId: 'morning' })
    await flush()
    expect(label(t.last(), 'done')).toBe('✓ 07:00 재생 실행됨: 아침 재즈')
    expect(t.states.at(-1)).toMatchObject({ done: '07:00 재생 실행됨: 아침 재즈', actionSeq: 1 })
    t.ctl.onAction({ kind: 'stop' })
    await flush()
    expect(label(t.last(), 'done')).toBe('✓ 07:00 정지 실행됨')
    expect(t.states.at(-1)).toMatchObject({ done: '07:00 정지 실행됨', actionSeq: 2 })
  })

  it('b: 대기 뒤 실행돼도 결과가 남고, 실패는 ⚠만(✓ 없음)·actionSeq는 늘어남', async () => {
    const t = setup({ busy: true, kind: 'apply', base: undefined })
    await t.ctl.refresh()
    t.ctl.onAction({ kind: 'stop' })
    t.setBusy(false)
    await flush()
    expect(label(t.last(), 'notice')).toMatch(/^⚠ 정지: .*설치 폴더/)
    expect(t.last().some((i) => i.id === 'done')).toBe(false)
    expect(t.ctl.state.actionSeq).toBe(1)
  })

  it('결정 12-10 10:14: ✓ 결과는 갱신·다시 그리기(분 경계·상태 변화 등)로는 남고, 설정 창을 새로 열 때(onSettingsOpened)만 메뉴·renderer 상태에서 함께 지워짐', async () => {
    const t = setup()
    await t.ctl.refresh()
    t.ctl.onAction({ kind: 'stop' })
    await flush()
    expect(label(t.last(), 'done')).toBe('✓ 07:00 정지 실행됨')
    expect(t.states.at(-1)?.done).toBe('07:00 정지 실행됨')
    // 새로 열기 전: 매 분 갱신·다시 그리기를 거쳐도 그대로(창 포커스는 컨트롤러를 부르지 않음 — 아래 index.ts 배선 테스트)
    await t.ctl.refresh()
    t.ctl.render()
    expect(label(t.last(), 'done')).toBe('✓ 07:00 정지 실행됨')
    expect(t.ctl.state.done).toBe('07:00 정지 실행됨')
    const seq = t.ctl.state.actionSeq
    t.ctl.onSettingsOpened()
    expect(t.last().some((i) => i.id === 'done')).toBe(false)
    expect(t.states.at(-1)?.done).toBeUndefined()
    expect(t.ctl.state.done).toBeUndefined()
    expect(t.ctl.state.actionSeq).toBe(seq) // 지우기는 "동작이 끝남"이 아님(최근 로그를 다시 받지 않음)
    // 지울 것이 없으면 다시 그리지 않음(창을 여러 번 열어도 메뉴를 새로 만들지 않음)
    const n = t.menus.length
    t.ctl.onSettingsOpened()
    expect(t.menus.length).toBe(n)
  })

  it('결정 12-10 10:14: ⚠ 실패 알림은 설정 창을 새로 열어도 남고, 다음 Tray 동작 때 지워짐', async () => {
    const t = setup({ base: undefined })
    await t.ctl.refresh()
    t.ctl.onAction({ kind: 'stop' })
    await flush()
    expect(label(t.last(), 'notice')).toMatch(/^⚠ 정지: /)
    t.ctl.onSettingsOpened()
    expect(label(t.last(), 'notice')).toMatch(/^⚠ 정지: /)
    expect(t.states.at(-1)?.notice).toMatch(/^정지: /)
    t.ctl.onAction({ kind: 'play', alarmId: 'morning' })
    await flush()
    expect(t.last().some((i) => i.id === 'notice')).toBe(false)
    expect(label(t.last(), 'done')).toBe('✓ 07:00 재생 실행됨: 아침 재즈')
  })

  it('a: 등록된 시작 예약이 없으면 dirty여도 "⚠ 미적용 변경 있음"을 메뉴에 보이지 않음(renderer 상태의 dirty는 그대로)', async () => {
    const t = setup({ status: async () => status('등록된 예약 없음'), config: async () => cfg({ dirty: true }) })
    await t.ctl.refresh()
    expect(label(t.last(), 'next-alarm')).toBe('적용된 알람 없음')
    expect(t.last().some((i) => i.id === 'warn-dirty')).toBe(false)
    expect(t.states.at(-1)?.dirty).toBe(true)
  })

  it('a: 등록된 시작 예약이 있으면 dirty 경고를 보임, 상태를 아직 못 받았으면 예전대로 보임', async () => {
    const t = setup({ config: async () => cfg({ dirty: true }) })
    await t.ctl.refresh()
    expect(label(t.last(), 'warn-dirty')).toBe('⚠ 미적용 변경 있음')
    const u = setup({ config: async () => cfg({ dirty: true }), status: async () => fail() })
    await u.ctl.refresh()
    expect(label(u.last(), 'next-alarm')).toBe('다음 알람: 불러오는 중')
    expect(label(u.last(), 'warn-dirty')).toBe('⚠ 미적용 변경 있음')
  })
})

describe('index.ts 배선 (결정 12-10 10:14: 새로 열 때만 ✓ 지움, focus로는 지우지 않음)', () => {
  const src = readFileSync(resolve(__dirname, '../src/main/index.ts'), 'utf8')
  const body = (name: string): string => {
    const start = src.indexOf(`function ${name}(`)
    const end = src.indexOf('\n}\n', start)
    return src.slice(start, end)
  }
  it('createWindow: 창을 새로 만들 때 onSettingsOpened, focus 핸들러는 없음', () => {
    const cw = body('createWindow')
    expect(cw).toMatch(/\n\s*trayCtl\?\.onSettingsOpened\(\) \/\/ 창을 새로 엶/)
    expect(cw).not.toMatch(/on\(\s*'focus'/)
  })
  it('showSettingsWindow: 이미 있는 창이라도(Tray 설정 열기·두 번째 실행) onSettingsOpened', () => {
    const sw = body('showSettingsWindow')
    expect(sw).toContain('trayCtl?.onSettingsOpened()')
  })
  it('파일 전체: focus 이벤트가 ✓를 지우지 않음, 예전 이름 없음, 호출은 두 곳뿐, 새 타이머 없음', () => {
    expect(src).not.toMatch(/['"]focus['"][\s\S]{0,120}onSettingsOpened/)
    expect(src).not.toContain('onSettingsShown')
    expect(src.match(/trayCtl\?\.onSettingsOpened\(\)/g)).toHaveLength(2)
    expect(src).not.toMatch(/onSettingsOpened[\s\S]{0,80}setInterval|setInterval[\s\S]{0,80}onSettingsOpened/)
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
