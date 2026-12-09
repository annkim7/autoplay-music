/**
 * Tray 제어 (M5 2단계, ADR-0003 1·4절, #45). electron을 import하지 않습니다 — 메뉴·제목은 `TrayViewPort`,
 * 타이머·시계는 주입(테스트에서 가짜). index.ts가 실제 Tray·Menu·powerMonitor를 연결합니다.
 *
 * 데이터 (Q-M5-1 → B, API만)
 * - 다음 알람(적용됨): `/api/status`의 등록된 예약(`agentSchedule.appliedAlarmsFromAgent`) + `/api/config`의 이름.
 *   설치 폴더의 파일을 읽지 않고 파일 감시도 하지 않습니다.
 * - dirty·launchd_broken: `/api/config` 값 그대로.
 * - 받기에 실패하면 마지막으로 받은 값을 유지합니다(예약은 launchd가 울리므로 사이드카가 잠시 없어도 표시 가치가 있음).
 *
 * 갱신 시점: `refresh()` — 매 분 경계(`setTimeout`으로 다음 분 0초 직후), `powerMonitor` resume·unlock-screen,
 * 저장·적용 성공 직후, 사이드카 상태 변화(index.ts가 부름). 겹친 갱신은 세대 번호로 마지막 것만 반영합니다.
 *
 * 동작: 재생 = `/api/test {alarm}`(WriteFlow.testPlay), 정지 = ① `/api/stop`(WriteFlow.testStop) + ② `stopAlarms`.
 * 정지 ② 대상은 실행 시점에 다시 받은 등록된 예약 id ∪ config id(실패하면 마지막 갱신 때 값). 대상 폴더는 확인된
 * 사이드카 연결의 base(`<base>/jazz.sh`만 씀). 적용 중 대기 규칙은 trayActions.ts.
 */
import type { AlarmInput, AlarmView, ApiResult, ConfigView, PostView, StatusView } from '../shared/schema'
import type { TrayStateView } from '../shared/tray'
import { appliedAlarmsFromAgent, stopTargetIds } from './agentSchedule'
import { formatNextAlarm, nextAlarm } from './nextAlarm'
import type { NextAlarm, NextAlarmInput } from './nextAlarm'
import type { Mode } from './proc'
import { TrayActionQueue } from './trayActions'
import type { ActionOutcome } from './trayActions'
import type { TrayViewPort } from './trayElectron'
import { buildTrayMenu } from './trayMenu'
import type { TrayAction, TrayItem } from './trayMenu'
import type { StopResult } from './trayStop'

const ID_RE = /^[a-z0-9_-]{1,32}$/

export interface TrayTimers {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(h: unknown): void
}

export interface TrayControllerDeps {
  readonly mode: Mode
  /** launchd 라벨 접두사 `com.<user>.jazz.` */
  readonly labelPrefix: string
  getConfig(): Promise<ApiResult<ConfigView>>
  getStatus(): Promise<ApiResult<StatusView>>
  sidecarReady(): boolean
  /** 확인된 사이드카 연결의 대상 폴더(없으면 undefined) */
  scriptsBase(): string | undefined
  /** 쓰기 세션(WriteFlow) */
  isBusy(): boolean
  whenIdle(): Promise<void>
  testPlay(alarm: AlarmInput): Promise<ApiResult<PostView>>
  testStop(): Promise<ApiResult<PostView>>
  stopAlarms(ids: readonly string[], scriptsDir: string): Promise<StopResult[]>
  readonly view: TrayViewPort
  /** 메뉴 막대에 시각 표시 설정 */
  showTime(): boolean
  openSettings(): void
  quit(): void
  /** renderer로 보낼 상태(onTrayState) */
  onState?(s: TrayStateView): void
  now?(): Date
  timers?: TrayTimers
  log?(s: string): void
}

const realTimers: TrayTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
}

function toAlarmInput(a: AlarmView): AlarmInput {
  return { id: a.id, name: a.name, enabled: a.enabled, start: a.start, end: a.end, days: a.days, query: a.query, volume: a.volume, wake: a.wake }
}

const errText = (r: ApiResult<PostView>): string | undefined => {
  if (!r.ok) return r.error.message
  if (!r.value.ok) return r.value.errors[0] ?? '실패'
  return undefined
}

export class TrayController {
  readonly #d: TrayControllerDeps
  readonly #timers: TrayTimers
  readonly #queue: TrayActionQueue
  #config: ConfigView | undefined
  #applied: NextAlarmInput[] = []
  #statusKnown = false
  #stopIds: string[] = []
  #base: string | undefined
  #gen = 0
  #timer: unknown
  #disposed = false
  #lastItems: readonly TrayItem[] = []
  #lastTitle = ''

  constructor(deps: TrayControllerDeps) {
    this.#d = deps
    this.#timers = deps.timers ?? realTimers
    this.#queue = new TrayActionQueue({
      mode: deps.mode,
      isBusy: () => deps.isBusy(),
      whenIdle: () => deps.whenIdle(),
      play: (id) => this.#play(id),
      stop: () => this.#stop(),
      onChange: () => this.render(),
      ...(deps.log ? { log: deps.log } : {}),
    })
  }

  /** 테스트·IPC용 */
  get items(): readonly TrayItem[] {
    return this.#lastItems
  }

  get title(): string {
    return this.#lastTitle
  }

  get queue(): TrayActionQueue {
    return this.#queue
  }

  /** 첫 그리기 + 갱신 + 분 타이머 시작 */
  start(): void {
    this.render()
    void this.refresh()
    this.#schedule()
  }

  dispose(): void {
    this.#disposed = true
    if (this.#timer !== undefined) this.#timers.clearTimeout(this.#timer)
    this.#timer = undefined
    this.#queue.dispose()
  }

  /** 앱 종료가 결정됨(quitGuard onQuitDecided): 대기 동작 버림 */
  onQuitDecided(): void {
    this.#queue.clear()
  }

  async refresh(): Promise<void> {
    if (this.#disposed) return
    const gen = ++this.#gen
    const [cfg, st] = await Promise.all([this.#d.getConfig(), this.#d.getStatus()])
    if (this.#disposed || gen !== this.#gen) return // 더 나중에 시작한 갱신이 있음
    this.#absorb(cfg, st)
    this.render()
  }

  #absorb(cfg: ApiResult<ConfigView>, st: ApiResult<StatusView>): void {
    if (cfg.ok) this.#config = cfg.value
    if (st.ok) {
      this.#applied = appliedAlarmsFromAgent(st.value.agent, this.#d.labelPrefix, this.#config?.alarms ?? [])
      this.#statusKnown = true
    }
    if (st.ok) {
      this.#stopIds = stopTargetIds(st.value.agent, this.#d.labelPrefix, (this.#config?.alarms ?? []).map((a) => a.id))
    }
    const base = this.#d.scriptsBase()
    if (base) this.#base = base
  }

  #playable(): { id: string; name: string }[] {
    return (this.#config?.alarms ?? []).filter((a) => !a.malformed && ID_RE.test(a.id) && a.id !== 'test').map((a) => ({ id: a.id, name: a.name }))
  }

  render(): void {
    if (this.#disposed) return
    const now = this.#d.now?.() ?? new Date()
    const next = nextAlarm(this.#applied, now)
    const cfg = this.#config
    const items = buildTrayMenu({
      mode: this.#d.mode,
      sidecarReady: this.#d.sidecarReady(),
      next,
      loading: !this.#statusKnown,
      dirty: cfg?.dirty ?? false,
      launchdBroken: cfg?.launchd_broken ?? [],
      playable: this.#playable(),
      pending: this.#queue.pending,
      ...(this.#queue.notice ? { notice: this.#queue.notice } : {}),
    })
    const title = this.#d.showTime() && next ? next.start : ''
    this.#lastItems = items
    this.#lastTitle = title
    this.#d.view.setMenu(items)
    this.#d.view.setTitle(title)
    this.#d.onState?.(this.#stateFor(next))
  }

  /** renderer용 상태(getTrayState) */
  get state(): TrayStateView {
    return this.#stateFor(nextAlarm(this.#applied, this.#d.now?.() ?? new Date()))
  }

  #stateFor(next: NextAlarm | null): TrayStateView {
    const cfg = this.#config
    return {
      ...(next ? { nextAlarm: formatNextAlarm(next), nextTime: next.start } : {}),
      known: cfg !== undefined,
      dirty: cfg?.dirty ?? false,
      launchdBroken: cfg?.launchd_broken ?? [],
      pending: this.#d.mode === 'live-readonly' ? [] : this.#queue.pending,
      ...(this.#queue.notice ? { notice: this.#queue.notice } : {}),
    }
  }

  onAction(a: TrayAction): void {
    if (this.#disposed) return
    switch (a.kind) {
      case 'open-settings':
        this.#d.openSettings()
        return
      case 'quit':
        this.#d.quit()
        return
      case 'play': {
        const name = this.#config?.alarms.find((x) => x.id === a.alarmId)?.name.trim() || a.alarmId
        this.#queue.request({ kind: 'play', alarmId: a.alarmId, label: name })
        return
      }
      case 'stop':
        this.#queue.request({ kind: 'stop' })
        return
    }
  }

  #schedule(): void {
    if (this.#disposed) return
    const now = this.#d.now?.() ?? new Date()
    const ms = 60_000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 50
    this.#timer = this.#timers.setTimeout(() => {
      this.#timer = undefined
      void this.refresh()
      this.#schedule()
    }, ms)
  }

  async #play(alarmId: string): Promise<ActionOutcome> {
    const cfg = await this.#d.getConfig()
    if (!cfg.ok) return { notice: `재생하지 못함: ${cfg.error.message}` }
    this.#config = cfg.value
    const a = cfg.value.alarms.find((x) => x.id === alarmId && !x.malformed)
    if (!a) return { notice: '재생하지 못함: 알람을 찾지 못했습니다' }
    // 세션 확인과 testPlay 시작은 같은 tick(WriteFlow는 첫 await 전에 running을 세움)
    if (this.#d.isBusy()) return 'busy'
    const r = await this.#d.testPlay(toAlarmInput(a))
    if (!r.ok && r.error.kind === 'busy') return 'busy'
    const why = errText(r)
    return why ? { notice: `재생하지 못함: ${why}` } : {}
  }

  async #stop(): Promise<ActionOutcome> {
    if (this.#d.isBusy()) return 'busy'
    // ① 재생 테스트 탭 (/api/stop). 사이드카가 없으면 실패하지만 ②는 계속
    const r1 = await this.#d.testStop()
    if (!r1.ok && r1.error.kind === 'busy') return 'busy'
    const notes: string[] = []
    const why1 = errText(r1)
    if (why1) notes.push(`재생 테스트 탭 정지 실패(${why1})`)
    // ② 알람별 jazz.sh stop. 대상은 지금 다시 받고, 실패하면 마지막 갱신 때 값
    const [cfg, st] = await Promise.all([this.#d.getConfig(), this.#d.getStatus()])
    if (cfg.ok && st.ok) this.#absorb(cfg, st)
    else notes.push('예약 목록을 새로 받지 못해 마지막으로 받은 목록으로 정지함')
    const base = this.#d.scriptsBase() ?? this.#base
    if (!base) {
      notes.push('설치 폴더를 아직 확인하지 못해 알람별 정지를 하지 못함')
    } else if (this.#stopIds.length > 0) {
      const results = await this.#d.stopAlarms(this.#stopIds, base)
      const failed = results.filter((x) => x.status === 'failed' || x.status === 'invalid').map((x) => x.id)
      if (failed.length > 0) notes.push(`정지하지 못한 알람: ${failed.join(', ')}`)
    }
    return notes.length > 0 ? { notice: `정지: ${notes.join(' / ')}` } : {}
  }
}
