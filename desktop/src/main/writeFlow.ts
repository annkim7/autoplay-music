/**
 * 쓰기 흐름: 저장(초안)·저장하고 적용·재생 테스트·정지 (M4, ADR-0001 6절, 안전 규칙 S15·S16·S17·S18·S19①).
 *
 * 적용 순서 (어느 단계든 실패·취소면 그 뒤로 가지 않음)
 * 1. 모드·적용 차단 확인: live-readonly(S19①)·섞인 상태 등 적용 차단(S16)이면 **대화상자도 백업도 없이** 거부
 * 2. payload 검증(손으로 쓴 모양·타입 검사, 아는 키만 새 객체로 → renderer의 `confirm_copy`는 여기서 사라짐)
 * 3. 지금 값 다시 받기: GET /api/config·/api/status. 하나라도 실패하면 중단(사라지는 예약을 판정할 수 없고 백업도 못 함)
 * 4. S17: 사라지는 예약이 있으면 네이티브 확인. 취소 → 백업·POST 없음
 * 5. S18: 적용 전 자동 백업(FsGuard). 실패 → POST 없음(fail-closed)
 * 6. POST /api/apply. 409면 프록시가 네이티브 확인(S15) 뒤에만 confirm_copy를 붙여 한 번 재전송
 *
 * - 확인 함수(대화상자)와 백업은 주입합니다(테스트에서 가짜로).
 * - 쓰기 작업은 한 번에 하나만(두 번 눌러 대화상자·백업이 두 번 생기지 않게). 사이드카 쪽 LOCK과는 별개입니다.
 * - 복사본(409) 확인에서 취소하면(대화상자 오류 포함) 5단계에서 만든 백업 **하나만** 지웁니다(2026-12-08 결정,
 *   아무것도 바뀌지 않았으므로). 지우지 못해도 결과는 "취소" 그대로이고 남은 폴더를 결과·로그에 남깁니다.
 *   확인 뒤 재전송한 경우와 그 밖의 실패(400·네트워크·500 등)는 백업을 남깁니다(요청이 서버에 닿았거나 닿았을 수
 *   있어 복구 재료가 필요). S17 취소는 백업 전이라 지울 것이 없습니다.
 * - electron을 import하지 않습니다.
 */
import { parseAlarmInput, parseSettingsInput } from '../shared/schema'
import type { ApiError, ApiResult, AppMode, ConfigView, Location, PostOpName, PostView, SettingsInput, StatusView } from '../shared/schema'
import type { PostOp, PostOptions } from './apiProxy'
import { selectJazzPlists } from './backup'
import type { BackupSnapshot } from './backup'
import type { PlistFile } from './liveLocation'
import { findVanishing, parseAgentLabels } from './vanishing'
import type { VanishingItem } from './vanishing'

export interface WriteProxy {
  get(op: 'config'): Promise<ApiResult<ConfigView>>
  get(op: 'status'): Promise<ApiResult<StatusView>>
  post(op: PostOp, payload: unknown, opts?: PostOptions): Promise<ApiResult<PostView>>
}

export interface WriteFlowDeps {
  readonly proxy: WriteProxy
  readonly mode: AppMode
  /** launchd 라벨 접두사(`com.<user>.jazz.`) — S17 판정용 */
  readonly labelPrefix: string
  readonly applyBlockedReason?: () => string | undefined
  /** S17 네이티브 확인. true = 계속 */
  readonly confirmVanishing: (items: readonly VanishingItem[]) => Promise<boolean>
  /** S15 네이티브 확인(409의 base·live 표시). true = 복사본으로 적용 */
  readonly confirmCopy: (loc: Location) => Promise<boolean>
  /** S18 백업. 폴더 경로를 돌려주고 실패하면 예외 */
  readonly backup: (s: BackupSnapshot) => string
  /**
   * 백업에 담을 LaunchAgents plist 읽기(ADR-0002 8절, 읽기 전용·엄격: 실패하면 예외 → 적용하지 않음).
   * index.ts가 모드별 HOME(sandbox는 `.dev-home`)의 LaunchAgents로 묶어 넘깁니다. 없으면 수집하지 않고 meta에 기록.
   */
  readonly readLaunchAgents?: () => readonly PlistFile[]
  /** 백업을 만들었을 때(앱 상태의 lastBackup) */
  readonly onBackup?: (dir: string) => void
  /**
   * 409 확인에서 취소했을 때 방금 만든 백업 폴더 하나를 지움(2026-12-08 결정). 실패하면 예외.
   * 없으면 지우지 않습니다.
   */
  readonly removeBackup?: (dir: string) => void
  /** 백업을 지웠을 때(앱 상태의 lastBackup 정리) */
  readonly onBackupRemoved?: (dir: string) => void
  readonly log?: (s: string) => void
}

const fail = (kind: ApiError['kind'], message: string, extra: Partial<ApiError> = {}): { ok: false; error: ApiError } => ({
  ok: false,
  error: { kind, message, ...extra },
})

export class WriteFlow {
  readonly #d: WriteFlowDeps
  #running = false
  #kind: PostOpName | undefined
  #idleWaiters: Array<() => void> = []

  constructor(deps: WriteFlowDeps) {
    this.#d = deps
  }

  /**
   * 진행 중인 쓰기 세션의 종류(M5 3단계: Tray 대기 문구를 경우별로 나누기 위해). 진행 중이 아니면 undefined.
   * `apply`는 S17 확인·백업·409 확인·POST를 모두 포함합니다(세션 전체).
   */
  get kind(): PostOpName | undefined {
    return this.#kind
  }

  /**
   * 쓰기 세션(확인 대화상자 대기·백업·409 확인 대기·POST 전부)이 진행 중인지. POST가 실제로 나가 있는 구간
   * (`SidecarManager.busy`)보다 넓습니다. 앱 종료 확인과 헬스체크 재시작 억제가 이 값을 함께 봅니다(Cursor M4 리뷰 1).
   */
  get running(): boolean {
    return this.#running
  }

  /** 진행 중인 쓰기 세션이 끝나면 풀리는 Promise(진행 중이 아니면 바로). 종료의 "기다리기"가 씁니다. */
  whenIdle(): Promise<void> {
    if (!this.#running) return Promise.resolve()
    return new Promise((r) => this.#idleWaiters.push(r))
  }

  save(payload: unknown): Promise<ApiResult<PostView>> {
    return this.#exclusive('save', async () => {
      const ro = this.#readonly()
      if (ro) return ro
      const p = parseSettingsInput(payload)
      if (!p.ok) return fail('bad-request', p.error)
      return this.#d.proxy.post('save', p.value)
    })
  }

  testPlay(alarm: unknown): Promise<ApiResult<PostView>> {
    return this.#exclusive('test', async () => {
      const ro = this.#readonly()
      if (ro) return ro
      const p = parseAlarmInput(alarm)
      if (!p.ok) return fail('bad-request', p.error)
      return this.#d.proxy.post('test', { alarm: p.value })
    })
  }

  testStop(): Promise<ApiResult<PostView>> {
    return this.#exclusive('stop', async () => {
      const ro = this.#readonly()
      if (ro) return ro
      return this.#d.proxy.post('stop', {})
    })
  }

  apply(payload: unknown): Promise<ApiResult<PostView>> {
    return this.#exclusive('apply', async () => {
      // 1. 대화상자·백업보다 먼저 거부할 것들
      const ro = this.#readonly()
      if (ro) return ro
      const why = this.#d.applyBlockedReason?.()
      if (why) return fail('blocked', why)
      // 2. 모양 검증
      const p = parseSettingsInput(payload)
      if (!p.ok) return fail('bad-request', p.error)
      const next: SettingsInput = p.value
      // 3. 지금 값 (fail-closed)
      const cfg = await this.#d.proxy.get('config')
      if (!cfg.ok) return fail(cfg.error.kind, `적용 전 현재 설정을 읽지 못해 적용하지 않았습니다: ${cfg.error.message}`)
      const st = await this.#d.proxy.get('status')
      if (!st.ok) return fail(st.error.kind, `적용 전 예약 상태를 읽지 못해 적용하지 않았습니다: ${st.error.message}`)
      // 4. S17 사라지는 예약
      const gone = findVanishing(parseAgentLabels(st.value.agent), this.#d.labelPrefix, next, cfg.value.alarms)
      if (gone.length > 0) {
        let go: boolean
        try {
          go = await this.#d.confirmVanishing(gone)
        } catch {
          go = false
        }
        if (!go) return fail('cancelled', '사라지는 예약 확인에서 취소했습니다. 아무것도 바뀌지 않았습니다')
      }
      // 5. S18 백업 (fail-closed). jazz plist 원문 수집도 백업의 일부라, 읽지 못하면 적용하지 않습니다.
      let dir: string
      try {
        const read = this.#d.readLaunchAgents
        const launchAgents = read ? selectJazzPlists(read(), this.#d.labelPrefix) : undefined
        dir = this.#d.backup({ mode: this.#d.mode, config: cfg.value, status: st.value, next, ...(launchAgents ? { launchAgents } : {}) })
      } catch (e) {
        return fail('backup-failed', `적용 전 자동 백업에 실패해 적용하지 않았습니다: ${e instanceof Error ? e.message : String(e)}`)
      }
      this.#d.onBackup?.(dir)
      // 6. 적용 (409 → 네이티브 확인 → 한 번 재전송은 프록시)
      // 취소가 409 확인에서 나왔는지 직접 기록합니다(대화상자 오류로 인한 fail-closed 취소 포함).
      let copyCancelled = false
      const confirmCopy = async (loc: Location): Promise<boolean> => {
        try {
          const ok = await this.#d.confirmCopy(loc)
          if (!ok) copyCancelled = true
          return ok
        } catch (e) {
          copyCancelled = true
          throw e
        }
      }
      const r = await this.#d.proxy.post('apply', next, { confirmCopy })
      if (!r.ok && r.error.kind === 'cancelled' && copyCancelled) return this.#dropBackup(dir, r.error)
      return r.ok ? { ok: true, value: { ...r.value, backup: dir } } : { ok: false, error: { ...r.error, backup: dir } }
    })
  }

  /**
   * 409 확인 취소: 아무것도 바뀌지 않았으므로 이 적용을 위해 만든 백업 하나를 지웁니다(2026-12-08 결정).
   * 지우지 못해도 결과는 "취소" 그대로 두고(적용은 일어나지 않았음) 남은 폴더와 이유를 결과·로그에 남깁니다.
   */
  #dropBackup(dir: string, err: ApiError): { ok: false; error: ApiError } {
    if (!this.#d.removeBackup) return { ok: false, error: { ...err, backup: dir } }
    try {
      this.#d.removeBackup(dir)
      this.#d.onBackupRemoved?.(dir)
      return { ok: false, error: err }
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e)
      ;(this.#d.log ?? ((s: string) => console.error(s)))(`writeFlow: 409 취소 뒤 백업을 지우지 못했습니다: ${why}`)
      return { ok: false, error: { ...err, message: `${err.message} (적용 전 백업을 지우지 못해 남아 있습니다: ${why})`, backup: dir } }
    }
  }

  #readonly(): { ok: false; error: ApiError } | undefined {
    // 프록시도 같은 이유로 거부하지만(S19①), 여기서 먼저 막아 대화상자·백업이 생기지 않게 합니다.
    if (this.#d.mode === 'live-readonly') {
      return fail('readonly', '읽기 전용 모드(live-readonly)에서는 저장·적용·재생 테스트·종료 테스트를 할 수 없습니다')
    }
    return undefined
  }

  async #exclusive(kind: PostOpName, fn: () => Promise<ApiResult<PostView>>): Promise<ApiResult<PostView>> {
    if (this.#running) return fail('busy', '다른 저장·적용 작업이 진행 중입니다')
    this.#running = true
    this.#kind = kind
    try {
      return await fn()
    } finally {
      this.#running = false
      this.#kind = undefined
      const ws = this.#idleWaiters
      this.#idleWaiters = []
      for (const w of ws) w()
    }
  }
}
