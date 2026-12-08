/**
 * renderer에 보여 줄 앱 상태 (M3 읽기 화면의 배너 재료).
 *
 * - 사이드카 상태를 화면용으로 줄입니다. 포트·pid·토큰·연결 객체는 넣지 않습니다(S22).
 * - **적용 중 사망 확인** (ADR-0001 5절): 관리자 상태의 `diedDuringRequest`는 backoff 상태에만 실리고 다음
 *   `ready`에서 사라지므로 여기서 붙잡아 두었다가(latch), 다시 `ready`가 되면 `/api/config`의 `dirty`·
 *   `launchd_broken`을 확인해 `interruptedApply`로 노출합니다. 둘 다 문제없으면 표시를 지웁니다. 확인 중에 또 죽으면
 *   세대 번호로 오래된 응답을 버립니다.
 * - live 계열이면 main의 설치 위치 판정(S16)과 사이드카 `location.live`가 다를 때 적용을 막는 메모를 붙입니다.
 * - M4: 편집 폼 쓰기 버튼(`writes`), 진행 중인 POST와 그동안의 ping 결과(`pendingPost`, 멈춘 POST와 암호 창 대기 구분),
 *   가장 최근 적용 전 백업(`lastBackup`).
 * - electron을 import하지 않습니다.
 */
import type {
  AppMode,
  AppStateView,
  ApiResult,
  ConfigView,
  InterruptedApplyView,
  PendingPostView,
  PostOpName,
  SidecarView,
  WritesView,
} from '../shared/schema'
import { sameLiveDirs } from './liveLocation'
import type { LiveLocation } from './liveLocation'
import type { Location, SidecarStatus } from './sidecarManager'

export function sidecarView(s: SidecarStatus): SidecarView {
  return {
    state: s.state,
    busy: s.busy,
    ...(s.reason === undefined ? {} : { reason: s.reason }),
    ...(s.message === undefined ? {} : { message: s.message }),
    ...(s.retryInMs === undefined ? {} : { retryInMs: s.retryInMs }),
    // 종료 20 등의 원인 표시용. 토큰은 관리자가 이미 가렸습니다(S21).
    ...(s.state === 'failed' && s.stderrTail?.length ? { stderrTail: s.stderrTail.slice(-12) } : {}),
  }
}

export interface AppStateSource {
  readonly status: SidecarStatus
  readonly connection: { readonly location: Location } | undefined
  onStatus(fn: (s: SidecarStatus) => void): () => void
}

export class AppStateStore {
  readonly #mode: AppMode
  readonly #modeNotice: string | undefined
  #live: LiveLocation | undefined
  #sidecar: SidecarView
  #interrupted: InterruptedApplyView | undefined
  #pendingCheck = false
  /** 적용 중 사망 세대. 사망할 때마다 늘리고, 확인 응답은 자기 세대가 최신일 때만 반영합니다(오래된 응답 무시). */
  #deathGen = 0
  #locationMismatch = false
  readonly #getConfig: () => Promise<ApiResult<ConfigView>>
  readonly #listeners = new Set<(s: AppStateView) => void>()
  #src: AppStateSource | undefined
  readonly #now: () => number
  #posts: PendingPostView[] = []
  #pending: PendingPostView | undefined
  #pingResult: { at: number; alive: boolean } | undefined
  #lastBackup: string | undefined

  constructor(opts: {
    mode: AppMode
    modeNotice?: string
    live?: LiveLocation
    getConfig: () => Promise<ApiResult<ConfigView>>
    now?: () => number
  }) {
    this.#mode = opts.mode
    this.#modeNotice = opts.modeNotice
    this.#live = opts.live
    this.#getConfig = opts.getConfig
    this.#now = opts.now ?? (() => Date.now())
    this.#sidecar = { state: 'not-started', busy: false }
  }

  /** 사이드카를 띄우지 않을 때(설치본 파일 없음 등) 이유를 보여 줍니다. */
  setNotStarted(message: string): void {
    this.#sidecar = { state: 'not-started', busy: false, message }
    this.#emit()
  }

  attach(src: AppStateSource): void {
    this.#src = src
    this.#onStatus(src.status)
    src.onStatus((s) => this.#onStatus(s))
  }

  /** 적용을 막아야 하면 이유 (apiProxy의 applyBlockedReason) */
  applyBlockedReason(): string | undefined {
    if (this.#live?.applyBlocked) return this.#live.notes[0] ?? '설치 위치를 확정할 수 없어 적용을 막았습니다 (S16)'
    if (this.#locationMismatch) return '앱과 설정 서버의 설치 위치 판정이 달라 적용을 막았습니다 (S16)'
    return undefined
  }

  get view(): AppStateView {
    const live = this.#live
      ? {
          ...this.#live,
          applyBlocked: this.#live.applyBlocked || this.#locationMismatch,
          notes: this.#locationMismatch ? [...this.#live.notes, '설정 서버가 본 예약 폴더 목록이 앱의 판정과 다릅니다'] : this.#live.notes,
        }
      : undefined
    return {
      mode: this.#mode,
      ...(this.#modeNotice ? { modeNotice: this.#modeNotice } : {}),
      sidecar: this.#sidecar,
      ...(live ? { live } : {}),
      ...(this.#interrupted ? { interruptedApply: this.#interrupted } : {}),
      writes: this.#writes(),
      ...(this.#pending ? { pendingPost: this.#pending } : {}),
      ...(this.#lastBackup ? { lastBackup: this.#lastBackup } : {}),
    }
  }

  /**
   * 편집 폼 쓰기 버튼 (M4). main 프록시·쓰기 흐름의 거부 규칙과 같은 순서입니다(화면은 이유를 보여 주기만 하고,
   * 실제로 막는 것은 main).
   */
  #writes(): WritesView {
    if (this.#mode === 'live-readonly') {
      const reason =
        this.#live?.kind === 'mixed'
          ? '알람 예약이 여러 폴더를 가리켜(섞인 상태) 읽기 전용으로 띄웠습니다. 저장·적용·재생 테스트를 막습니다.'
          : '읽기 전용 모드(live-readonly)라 저장·적용·재생 테스트를 막습니다.'
      return { save: false, apply: false, reason }
    }
    if (this.#sidecar.state !== 'ready') return { save: false, apply: false, reason: '설정 서버가 준비되지 않았습니다.' }
    const blocked = this.applyBlockedReason()
    if (blocked) return { save: true, apply: false, reason: blocked }
    return { save: true, apply: true }
  }

  /**
   * POST 진행 표시 시작 (apiProxy의 `onPost`). 돌려준 함수로 끝냅니다. 동시에 여러 개면 가장 먼저 시작한 것을 보여 줍니다.
   */
  beginPost(op: PostOpName): () => void {
    const entry: PendingPostView = { op, startedAt: this.#now() }
    this.#posts.push(entry)
    this.#refreshPending()
    let done = false
    return () => {
      if (done) return
      done = true
      this.#posts = this.#posts.filter((p) => p !== entry)
      this.#refreshPending()
    }
  }

  /**
   * 헬스체크 ping 결과 (HealthMonitor의 `onResult`). POST 진행 중일 때만 기록해 "응답 대기(살아 있음)"와
   * "응답 없음(멈춤 의심)"을 구분합니다. 진행 중이 아니면 무시합니다.
   */
  notePing(alive: boolean): void {
    if (!this.#pending) return
    this.#pingResult = { at: this.#now(), alive }
    this.#refreshPending()
  }

  /** 적용 전 자동 백업을 만들었을 때(S18) */
  setLastBackup(dir: string): void {
    this.#lastBackup = dir
    this.#emit()
  }

  /** 그 백업을 지웠을 때(409 확인 취소). 지금 표시 중인 것이 그 폴더면 지웁니다 */
  clearLastBackup(dir: string): void {
    if (this.#lastBackup !== dir) return
    this.#lastBackup = undefined
    this.#emit()
  }

  #refreshPending(): void {
    const first = this.#posts[0]
    if (!first) {
      this.#pending = undefined
      this.#pingResult = undefined
    } else {
      const ping = this.#pingResult && this.#pingResult.at >= first.startedAt ? this.#pingResult : undefined
      this.#pending = { ...first, ...(ping ? { lastPing: ping } : {}) }
    }
    this.#emit()
  }

  onChange(fn: (s: AppStateView) => void): () => void {
    this.#listeners.add(fn)
    return () => this.#listeners.delete(fn)
  }

  #onStatus(s: SidecarStatus): void {
    this.#sidecar = sidecarView(s)
    if (s.diedDuringRequest) {
      this.#deathGen++
      this.#pendingCheck = true
      this.#interrupted = { checking: true }
    }
    if (s.state === 'ready') {
      const loc = this.#src?.connection?.location
      if (this.#live && loc) this.#locationMismatch = !sameLiveDirs(this.#live, loc.live)
      if (this.#pendingCheck) {
        this.#pendingCheck = false
        void this.#checkInterrupted(this.#deathGen)
      }
    }
    this.#emit()
  }

  /**
   * 다시 뜬 뒤 확인. 그사이 또 죽었으면(세대가 바뀜) 이 응답은 버립니다.
   * dirty도 아니고 등록 실패 예약도 없으면 문제가 없으므로 표시를 지웁니다(latch 해제).
   */
  async #checkInterrupted(gen: number): Promise<void> {
    let r: ApiResult<ConfigView>
    try {
      r = await this.#getConfig()
    } catch {
      r = { ok: false, error: { kind: 'network', message: '' } }
    }
    if (gen !== this.#deathGen) return
    if (!r.ok) {
      this.#interrupted = { checking: false, checkFailed: true }
    } else if (!r.value.dirty && r.value.launchd_broken.length === 0) {
      this.#interrupted = undefined
    } else {
      this.#interrupted = { checking: false, dirty: r.value.dirty, launchd_broken: r.value.launchd_broken }
    }
    this.#emit()
  }

  #emit(): void {
    const v = this.view
    for (const fn of this.#listeners) fn(v)
  }
}
