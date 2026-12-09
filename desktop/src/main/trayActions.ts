/**
 * Tray 재생·정지 대기열 (M5 2단계, Q-M5-4 → 나, #45). electron을 쓰지 않습니다.
 *
 * 규칙 (test/trayActions.test.ts가 고정)
 * - 쓰기 세션(WriteFlow.running: 저장·적용·재생 테스트·정지, 관리자 암호 창 대기 포함) 중에 누르면 **대기**하고,
 *   메뉴에 대기 이유(shared/tray.ts `WAIT_PHRASE`, 세션 종류별)를 보여 준 뒤 세션이 끝나면 실행합니다. 정지 ①·② 모두 대기 뒤 실행.
 * - 동작이 끝나면 결과를 남깁니다: 성공은 `done`(✓, "실행됨" 수준), 실패는 `notice`(⚠). 끝날 때마다 `seq`가 늘어납니다.
 * - 대기 중 같은 동작(같은 알람 재생, 정지)을 여러 번 누르면 한 번만.
 * - **재생 대기 뒤 정지를 누르면 대기 중인 재생을 버리고 정지만** 남깁니다(사람의 마지막 뜻이 "멈춤"이므로, 탭을 열었다
 *   바로 닫는 일을 만들지 않음). 정지 대기 뒤 재생을 누르면 정지 → 재생 순서(다시 틀기).
 * - **적용이 실패·취소돼도 대기한 동작은 실행합니다.** 재생 테스트·정지는 적용 결과와 무관하게 사람이 따로 누른 동작이고,
 *   실패한 적용은 예약을 바꾸지 않았거나(취소) 서버가 되돌린 상태라 재생·정지의 의미가 달라지지 않기 때문입니다.
 * - 앱 종료가 결정되면(`clear`) 대기 동작은 버립니다. 종료가 취소되면 대기열은 그대로입니다(quitGuard의 onQuitDecided).
 * - live-readonly에서는 대기도 하지 않고 거부합니다(메뉴도 비활성, S19).
 * - 실행은 한 번에 하나씩(Tray 자신의 동작끼리도 순서대로). 쓰기 세션 확인과 실행 시작은 같은 tick에서 하고,
 *   그래도 실행 쪽이 `busy`를 돌려주면(사이에 다른 세션이 시작됨) 맨 앞에 다시 넣고 기다립니다.
 */
import type { PendingTrayAction } from '../shared/tray'
import type { Mode } from './proc'

/** 실행 결과: 'busy'면 다시 대기. notice = 실패 알림(⚠), done = 실행됨 문장(✓, notice가 있으면 무시) */
export type ActionOutcome = 'busy' | { readonly notice?: string; readonly done?: string }

export interface TrayActionDeps {
  readonly mode: Mode
  isBusy(): boolean
  whenIdle(): Promise<void>
  play(alarmId: string): Promise<ActionOutcome>
  stop(): Promise<ActionOutcome>
  onChange(): void
  log?(s: string): void
}

const MAX_BUSY_RETRIES = 5

export type RequestResult ='started' | 'queued' | 'ignored' | 'refused'

export class TrayActionQueue {
  readonly #d: TrayActionDeps
  #pending: PendingTrayAction[] = []
  #running = false
  #disposed = false
  #notice: string | undefined
  #done: string | undefined
  #executing = false
  #seq = 0

  constructor(deps: TrayActionDeps) {
    this.#d = deps
  }

  get pending(): readonly PendingTrayAction[] {
    return this.#pending
  }

  get notice(): string | undefined {
    return this.#notice
  }

  /** 마지막 동작이 실행됨(성공) 문장. 실패면 undefined(notice 쪽) */
  get done(): string | undefined {
    return this.#done
  }

  /** 지금 Tray 동작(재생·정지)을 실행하는 중 */
  get executing(): boolean {
    return this.#executing
  }

  /** 끝난 동작 수(성공·실패 모두) */
  get seq(): number {
    return this.#seq
  }

  get running(): boolean {
    return this.#running
  }

  request(action: PendingTrayAction): RequestResult {
    if (this.#disposed || this.#d.mode === 'live-readonly') return 'refused'
    const waiting = this.#running || this.#pending.length > 0 || this.#d.isBusy()
    if (action.kind === 'stop') {
      const hadPlay = this.#pending.some((a) => a.kind === 'play')
      this.#pending = this.#pending.filter((a) => a.kind !== 'play')
      if (this.#pending.some((a) => a.kind === 'stop')) {
        if (hadPlay) this.#d.onChange()
        return 'ignored'
      }
    } else if (this.#pending.some((a) => a.kind === 'play' && a.alarmId === action.alarmId)) {
      return 'ignored'
    }
    this.#pending.push(action)
    this.#notice = undefined
    this.#done = undefined
    if (waiting) this.#d.onChange()
    void this.#drain()
    return waiting ? 'queued' : 'started'
  }

  /** ✓ 결과(done)만 지움(설정 창을 열거나 포커스했을 때). ⚠ notice·seq는 그대로. 지울 것이 없으면 다시 그리지 않음 */
  clearDone(): void {
    if (this.#done === undefined) return
    this.#done = undefined
    this.#d.onChange()
  }

  /** 앱 종료가 결정됨: 대기 동작을 버림(실행 중인 것은 그대로 끝남) */
  clear(): void {
    if (this.#pending.length === 0) return
    this.#pending = []
    this.#d.onChange()
  }

  dispose(): void {
    this.#disposed = true
    this.#pending = []
  }

  async #drain(): Promise<void> {
    if (this.#running) return
    this.#running = true
    let busyRetries = 0
    try {
      while (!this.#disposed && this.#pending.length > 0) {
        if (this.#d.isBusy()) {
          await this.#d.whenIdle()
          this.#d.onChange() // 기다리던 세션이 끝남: 대기 이유 다시 그리기
          continue
        }
        const a = this.#pending.shift() as PendingTrayAction
        let out: ActionOutcome
        this.#executing = true
        if (this.#pending.length > 0) this.#d.onChange() // 남은 대기의 이유가 "앞선 메뉴 막대 동작"으로 바뀜
        try {
          out = a.kind === 'play' ? await this.#d.play(a.alarmId) : await this.#d.stop()
        } catch (e) {
          out = { notice: `${a.kind === 'play' ? '재생' : '정지'}하지 못함: 앱 내부 오류` }
          this.#d.log?.(`trayActions: ${e instanceof Error ? e.message : String(e)}`)
        } finally {
          this.#executing = false
        }
        if (this.#disposed) return
        if (out === 'busy') {
          // 다른 세션이 막 시작됨: 끝날 때까지 기다림(바로 끝났으면 다음 바퀴에서 실행).
          // 세션 표시와 실행 결과가 계속 어긋나면(이론상) 무한 반복하지 않도록 몇 번 뒤 포기하고 알립니다.
          if (++busyRetries > MAX_BUSY_RETRIES) {
            this.#finish({ notice: `${a.kind === 'play' ? '재생' : '정지'}하지 못함: 다른 작업이 계속 진행 중입니다` })
            busyRetries = 0
            continue
          }
          this.#pending.unshift(a)
          this.#d.onChange()
          if (this.#d.isBusy()) await this.#d.whenIdle()
          else await new Promise((r) => setTimeout(r, 0))
          continue
        }
        busyRetries = 0
        this.#finish(out)
      }
    } finally {
      this.#running = false
    }
  }

  /** 동작 하나가 끝남(성공 done·실패 notice). 끝날 때마다 seq를 늘려 설정 창이 최근 로그를 다시 받게 합니다 */
  #finish(out: { readonly notice?: string; readonly done?: string }): void {
    this.#notice = out.notice
    this.#done = out.notice ? undefined : out.done
    this.#seq++
    this.#d.onChange()
  }
}
