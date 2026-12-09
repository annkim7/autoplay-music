/**
 * 앱 종료·창 닫기 확인 (M4, ADR-0001 5절 "앱 종료", 안전 규칙 S12).
 *
 * 종료(`before-quit`) 순서 — **아무것도 멈추기 전에** 사람에게 먼저 묻습니다.
 * 1. 폼에 저장하지 않은 변경(초안)이 있으면 "버리고 종료할까요?" — 취소하면 종료 자체를 취소(사이드카 그대로)
 * 2. 쓰기 세션(사라지는 예약 확인·백업·409 확인 대기 포함) 또는 POST(특히 apply)가 진행 중이면
 *    "적용 중입니다 — 그래도 종료할까요?"
 *    - **기다리기(기본)**: `stop()` — 진행 중인 POST가 끝난 뒤 정리·종료(S12). 기다리는 동안 다시 종료를 누르면 또 묻습니다.
 *    - **강제 종료**: 사람이 고른 뒤에만 `stop({ force: true })`. 앱이 띄운 자식(사이드카)만 정리하고, 사이드카가 띄운
 *      손자(`osascript` 등)는 정리 대상이 아닙니다(앱이 띄운 자식만 정리하는 원칙).
 * 3. 진행 중이 아니면 바로 `stop()` → 종료
 *
 * 예전(M3)에는 먼저 사이드카를 멈춘 뒤 `app.quit()`을 다시 불렀기 때문에, 그 뒤에 미저장 확인 등으로 종료가 취소되면
 * 앱이 죽은 사이드카로 남을 수 있었습니다. 그래서 확인을 모두 앞에 둡니다.
 *
 * 창 닫기: macOS에서는 창을 닫아도 앱이 끝나지 않으므로 창의 `close` 이벤트에서도 미저장 확인을 합니다
 * (`DraftGuard.onWindowClose`). renderer의 `beforeunload`를 쓰지 않는 이유는 README "닫기 전 미저장 확인".
 *
 * electron을 import하지 않습니다(대화상자·관리자·종료 함수는 주입).
 */

/** renderer가 알려 주는 초안 상태 */
export class DraftGuard {
  #dirty = false
  #discardConfirmed = false
  readonly #confirmDiscard: () => Promise<boolean>
  #asking = false

  constructor(confirmDiscard: () => Promise<boolean>) {
    this.#confirmDiscard = confirmDiscard
  }

  get dirty(): boolean {
    return this.#dirty
  }

  /** renderer IPC(`setDraftDirty`). 새로 dirty가 되면 앞서 받은 "버림" 확인은 무효 */
  setDirty(v: boolean): void {
    if (v && !this.#dirty) this.#discardConfirmed = false
    this.#dirty = v
  }

  /** 미저장 변경을 버려도 되는지. 변경이 없거나 이미 확인받았으면 묻지 않고 true */
  async ensureDiscardOk(): Promise<boolean> {
    if (!this.#dirty || this.#discardConfirmed) return true
    let ok: boolean
    try {
      ok = await this.#confirmDiscard()
    } catch {
      ok = false
    }
    if (ok) this.#discardConfirmed = true
    return ok
  }

  /**
   * BrowserWindow `close` 이벤트. 미저장 변경이 있으면 막고 물은 뒤, 버려도 되면 `close()`를 다시 부릅니다.
   * 묻는 중에 또 닫으려 하면(두 번 누름) 막기만 합니다.
   */
  onWindowClose(event: { preventDefault(): void }, close: () => void): void {
    if (!this.#dirty || this.#discardConfirmed) return
    event.preventDefault()
    if (this.#asking) return
    this.#asking = true
    void this.ensureDiscardOk().then((ok) => {
      this.#asking = false
      if (ok) close()
    })
  }
}

export interface QuitTarget {
  readonly busy: boolean
  stop(opts?: { force?: boolean }): Promise<void>
}

export type BusyQuitChoice = 'wait' | 'force'

/** 쓰기 세션(WriteFlow): 확인 대화상자·백업·409 확인 대기처럼 POST가 나가 있지 않은 구간도 "적용 중" */
export interface WriteSession {
  readonly running: boolean
  whenIdle(): Promise<void>
}

export interface QuitDeps {
  /** 사이드카 관리자(없으면 띄우지 않은 것) */
  readonly mgr: () => QuitTarget | undefined
  /** 쓰기 세션(없으면 POST 진행 중만 봄) */
  readonly session?: () => WriteSession | undefined
  readonly draft: Pick<DraftGuard, 'ensureDiscardOk'>
  /** "적용 중입니다 — 그래도 종료할까요?" 기본은 wait */
  readonly confirmQuitWhileBusy: () => Promise<BusyQuitChoice>
  /**
   * 종료가 결정된 때(미저장 확인을 통과한 직후, "적용 중" 확인보다 먼저). 기다리기를 골라도 이미 종료 쪽이므로
   * Tray 대기 동작을 여기서 버립니다(M5, Q-M5-4). 미저장 확인에서 취소하면 부르지 않습니다.
   */
  readonly onQuitDecided?: () => void
  /** 정지 직전(헬스체크 멈춤 등) */
  readonly beforeStop?: () => void
  /** 실제 종료(app.quit). 이때의 before-quit은 통과시킴 */
  readonly quit: () => void
}

type Phase = 'idle' | 'asking' | 'waiting' | 'stopping' | 'done'

export class QuitController {
  readonly #d: QuitDeps
  #phase: Phase = 'idle'
  #askingForce = false

  constructor(deps: QuitDeps) {
    this.#d = deps
  }

  get phase(): Phase {
    return this.#phase
  }

  /** app `before-quit` */
  onBeforeQuit(event: { preventDefault(): void }): void {
    if (this.#phase === 'done') return
    event.preventDefault()
    if (this.#phase === 'asking' || this.#phase === 'stopping') return
    if (this.#phase === 'waiting') {
      // 기다리는 중에 다시 종료를 누름: 아직 진행 중이면 강제 종료할지 다시 묻습니다.
      void this.#askForceAgain()
      return
    }
    void this.#run()
  }

  async #run(): Promise<void> {
    this.#phase = 'asking'
    const discardOk = await this.#d.draft.ensureDiscardOk()
    if (!discardOk) {
      this.#phase = 'idle' // 종료 취소. 아무것도 멈추지 않았음
      return
    }
    try {
      this.#d.onQuitDecided?.()
    } catch {
      // 종료 흐름은 계속
    }
    const mgr = this.#d.mgr()
    if (!mgr) return this.#finish()
    if (this.#busy(mgr)) {
      let choice: BusyQuitChoice
      try {
        choice = await this.#d.confirmQuitWhileBusy()
      } catch {
        choice = 'wait'
      }
      if (choice === 'force') return this.#stop(mgr, true)
      this.#phase = 'waiting'
      // 기다리기: 쓰기 세션(대화상자·백업·409 확인·POST)이 끝난 뒤 정지. 그사이 헬스체크는 계속(재시작은 세션이 막음)
      await this.#d.session?.()?.whenIdle()
      if (this.#phase !== 'waiting') return // 그사이 강제 종료를 고름
      this.#d.beforeStop?.()
      await mgr.stop() // POST가 아직 나가 있으면 관리자가 끝날 때까지 미룸(S12)
      return this.#finish()
    }
    return this.#stop(mgr, false)
  }

  /** POST가 나가 있거나(관리자) 쓰기 세션이 진행 중 */
  #busy(mgr: QuitTarget): boolean {
    return mgr.busy || this.#d.session?.()?.running === true
  }

  async #askForceAgain(): Promise<void> {
    const mgr = this.#d.mgr()
    if (!mgr || !this.#busy(mgr) || this.#askingForce) return
    this.#askingForce = true
    let choice: BusyQuitChoice
    try {
      choice = await this.#d.confirmQuitWhileBusy()
    } catch {
      choice = 'wait'
    } finally {
      this.#askingForce = false
    }
    if (choice === 'force' && this.#phase === 'waiting') await this.#stop(mgr, true)
  }

  async #stop(mgr: QuitTarget, force: boolean): Promise<void> {
    this.#phase = 'stopping'
    this.#d.beforeStop?.()
    await mgr.stop(force ? { force: true } : {})
    this.#finish()
  }

  #finish(): void {
    if (this.#phase === 'done') return
    this.#phase = 'done'
    this.#d.quit()
  }
}
