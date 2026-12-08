/**
 * 주기 헬스체크 (ADR-0001 5절 "헬스체크").
 *
 * - 15초마다 `GET /api/ping`. GET은 사이드카의 LOCK 밖이라(`jazz_settings.py:433-440`) 적용 중에도 응답합니다.
 * - ping 실패 = "죽음" → `mgr.requestRestart()`. POST 진행 중이면 관리자가 "바쁨"으로 보고 무시합니다(S12).
 * - `ready`일 때만 ping합니다. 앞선 ping이 끝나지 않았으면 겹쳐 보내지 않습니다.
 * - 시계·ping 함수는 주입합니다(테스트는 가짜 타이머).
 */
import type { Clock } from './sidecarManager'

export const HEALTH_INTERVAL_MS = 15_000

export interface HealthTarget {
  readonly status: { readonly state: string }
  requestRestart(): boolean
}

export class HealthMonitor {
  readonly #mgr: HealthTarget
  readonly #ping: () => Promise<boolean>
  readonly #clock: Clock
  readonly #intervalMs: number
  readonly #log: (s: string) => void
  readonly #onResult: ((alive: boolean) => void) | undefined
  readonly #isBusy: (() => boolean) | undefined
  #timer: unknown
  #inFlight = false
  #running = false

  constructor(opts: {
    mgr: HealthTarget
    /** true = 살아 있음 */
    ping: () => Promise<boolean>
    clock?: Clock
    intervalMs?: number
    log?: (s: string) => void
    /**
     * ping 결과마다 부름(M4). POST 진행 중에도 ping은 계속되므로(상태는 ready, GET은 LOCK 밖) 앱 상태가 이 값으로
     * "응답 대기(살아 있음)"와 "응답 없음(멈춤 의심)"을 구분합니다. 재시작 여부는 여전히 관리자가 정합니다(바쁘면 안 함).
     */
    onResult?: (alive: boolean) => void
    /**
     * true면 ping이 실패해도 재시작을 요청하지 않음(M4 리뷰 1). 관리자의 "바쁨"(POST가 나가 있음)보다 넓은
     * 쓰기 세션(WriteFlow.running)을 넘깁니다.
     */
    isBusy?: () => boolean
  }) {
    this.#mgr = opts.mgr
    this.#ping = opts.ping
    this.#onResult = opts.onResult
    this.#isBusy = opts.isBusy
    this.#clock = opts.clock ?? {
      now: () => Date.now(),
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    }
    this.#intervalMs = opts.intervalMs ?? HEALTH_INTERVAL_MS
    this.#log = opts.log ?? ((s) => console.error(s))
  }

  start(): void {
    if (this.#running) return
    this.#running = true
    this.#schedule()
  }

  stop(): void {
    this.#running = false
    if (this.#timer !== undefined) this.#clock.clearTimeout(this.#timer)
    this.#timer = undefined
  }

  #schedule(): void {
    if (!this.#running) return
    this.#timer = this.#clock.setTimeout(() => {
      this.#timer = undefined
      void this.#tick().finally(() => this.#schedule())
    }, this.#intervalMs)
  }

  /** 테스트에서 직접 부를 수 있게 공개 */
  async tick(): Promise<void> {
    return this.#tick()
  }

  async #tick(): Promise<void> {
    if (this.#inFlight || this.#mgr.status.state !== 'ready') return
    this.#inFlight = true
    let alive: boolean
    try {
      alive = await this.#ping()
    } catch {
      alive = false
    } finally {
      this.#inFlight = false
    }
    try {
      this.#onResult?.(alive)
    } catch {
      // 표시용 콜백 오류는 헬스체크에 영향 없음
    }
    if (alive || !this.#running || this.#mgr.status.state !== 'ready') return
    if (this.#isBusy?.()) {
      // 쓰기 세션 중(확인 대화상자·백업·409 확인 대기 등 POST 밖 구간 포함)에는 재시작하지 않습니다.
      this.#log('health: ping 실패 — 적용 세션 진행 중이라 재시작하지 않습니다')
      return
    }
    const restarted = this.#mgr.requestRestart()
    this.#log(restarted ? 'health: ping 실패 — 사이드카를 다시 띄웁니다' : 'health: ping 실패 — POST 진행 중이라 재시작하지 않습니다')
  }
}
