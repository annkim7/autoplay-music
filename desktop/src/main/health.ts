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
  }) {
    this.#mgr = opts.mgr
    this.#ping = opts.ping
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
    if (alive || !this.#running || this.#mgr.status.state !== 'ready') return
    const restarted = this.#mgr.requestRestart()
    this.#log(restarted ? 'health: ping 실패 — 사이드카를 다시 띄웁니다' : 'health: ping 실패 — POST 진행 중이라 재시작하지 않습니다')
  }
}
