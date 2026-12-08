/**
 * 사이드카 수명주기 관리 (ADR-0001 5절, 안전 규칙 S9·S11·S12·S16·S21).
 *
 * - 실행은 `spawnChild()`로만 합니다(S7). 테스트용으로 같은 시그니처의 함수를 주입할 수 있지만 기본값은 spawnChild입니다.
 * - sandbox인데 인자에 `--sandbox`가 없으면 예외로 거부합니다(S9).
 * - stdout 첫 줄 JSON 핸드셰이크(키 7개)를 검증합니다. 10초 안에 오지 않으면 실패(백오프 재시작).
 * - 종료 코드 10·20·21은 재시작하지 않고 상태로 구분해 알립니다(S11).
 * - 그 밖의 비정상 종료는 백오프 1→2→4→8→30초로 재시작하고, 5분 안에 5번 실패하면 멈춥니다.
 * - POST 진행 중(`beginRequest()`)에는 스스로 하는 재시작과 SIGTERM을 하지 않습니다(S12). 정지 요청은 끝날 때까지 미룹니다.
 *   진행 중에 자식이 실제로 죽으면 "적용 중 사망"으로 표시하고 재시작합니다(ADR-0001 5절).
 * - 정리는 **이 관리자가 띄운 자식**에만 합니다: stdin 닫기 → SIGTERM → 3초 → SIGKILL. pid·포트로 다른 프로세스를 찾지 않습니다.
 * - 토큰은 메모리에만 둡니다(S21). 핸드셰이크 줄·토큰은 로그·에러 메시지·상태 이벤트에 넣지 않고, stderr를 전달할 때도 가립니다.
 * - electron을 import하지 않습니다(Vitest에서 그대로 씀). 시계·타이머·realpath는 주입할 수 있습니다.
 */
import { realpathSync } from 'node:fs'
import { inspect } from 'node:util'
import { spawnChild } from './proc'
import type { ChildProcess } from './proc'
import { expectedHandshakeMode } from './safety'
import type { SidecarLaunch } from './safety'

export const PYTHON = '/usr/bin/python3'
export const HANDSHAKE_TIMEOUT_MS = 10_000
export const KILL_GRACE_MS = 3_000
export const BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 30_000] as const
export const CRASH_WINDOW_MS = 5 * 60_000
export const CRASH_LIMIT = 5
/** 준비 상태로 이만큼 버티면 백오프 단계를 처음(1초)으로 되돌립니다 */
export const STABLE_RESET_MS = CRASH_WINDOW_MS
const MAX_HANDSHAKE_BYTES = 64 * 1024
const STDERR_TAIL = 40
const REDACTED = '[REDACTED]'

/** 재시작하지 않는 종료 코드 (ADR-0001 3절) */
export const EXIT_OLD_INSTALL = 10
export const EXIT_UNSAFE = 20
export const EXIT_USAGE = 21

export type SidecarState = 'idle' | 'starting' | 'ready' | 'backoff' | 'stopping' | 'stopped' | 'failed'

/**
 * 멈춘 이유.
 * - old-install: 종료 10, 설치본이 구버전
 * - safety-failed: 종료 20, sandbox **안전장치 실패**(사용 오류가 아님. sandbox `--base`가 폴더가 아닌 경우도 여기)
 * - usage: 종료 21, 인자 오류(main의 버그)
 * - handshake-invalid: 핸드셰이크 형식·타입·pid·mode 불일치
 * - base-mismatch: 핸드셰이크 base가 기대와 다름(sandbox: 넘긴 --base, live: main 판정. S16)
 * - crash-loop: 5분 안에 5번 실패
 * - spawn-error: 실행 자체를 못 함(인자·env 준비 오류)
 */
export type FailureReason =
  | 'old-install'
  | 'safety-failed'
  | 'usage'
  | 'handshake-invalid'
  | 'base-mismatch'
  | 'crash-loop'
  | 'spawn-error'

export interface SidecarStatus {
  readonly state: SidecarState
  /** POST 진행 중 (바쁨) */
  readonly busy: boolean
  readonly reason?: FailureReason
  readonly message?: string
  readonly exitCode?: number | null
  readonly signal?: string | null
  /** backoff일 때 다음 시도까지 */
  readonly retryInMs?: number
  /** 직전 종료가 POST 진행 중에 일어났는지 (재시작 후 dirty·launchd_broken 확인 필요, ADR-0001 5절) */
  readonly diedDuringRequest?: boolean
  /** 최근 stderr 줄(토큰은 가림). 종료 20의 원인 표시용 */
  readonly stderrTail?: readonly string[]
}

export interface Location {
  readonly base: string
  readonly live: readonly string[]
  readonly is_live: boolean
}

/**
 * 준비된 사이드카의 접속 정보. 토큰은 private 필드에만 있고, `toJSON`·`inspect`·문자열 변환은 토큰을 가립니다(S21).
 * M3의 apiProxy가 `authHeaders()`로만 꺼내 씁니다.
 */
export class SidecarConnection {
  readonly #token: string
  constructor(
    readonly port: number,
    token: string,
    readonly base: string,
    readonly pid: number,
    readonly location: Location,
  ) {
    this.#token = token
  }
  authHeaders(): { 'X-Token': string } {
    return { 'X-Token': this.#token }
  }
  /** 로그·에러 메시지에서 토큰을 가립니다 */
  redact(s: string): string {
    return s.split(this.#token).join(REDACTED)
  }
  toJSON(): object {
    return { port: this.port, base: this.base, pid: this.pid, location: this.location, token: REDACTED }
  }
  toString(): string {
    return `SidecarConnection(port=${this.port}, pid=${this.pid})`
  }
  [inspect.custom](): string {
    return this.toString()
  }
}

export interface Clock {
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

const defaultClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
}

export type SpawnFn = typeof spawnChild

export interface SidecarManagerOptions {
  readonly launch: SidecarLaunch
  /** sidecar.py 절대경로 */
  readonly script: string
  readonly python?: string
  /** live 계열에서 main이 판정한 설치 위치(liveLocation, M3). 핸드셰이크 base와 realpath로 비교(S16) */
  readonly expectedLiveBase?: string
  readonly realpath?: (p: string) => string
  readonly spawn?: SpawnFn
  readonly clock?: Clock
  readonly handshakeTimeoutMs?: number
  /**
   * 핸드셰이크 검증 뒤 `ready` 전에 하는 확인(M3: `GET /api/ping`의 base 비교, ADR-0001 5절).
   * 'mismatch'면 base-mismatch로 중지(재시작 없음), 'unreachable'이면 실패 1회로 세고 백오프 재시작.
   * 확인이 끝날 때까지 상태는 `starting`이라 `connection`·`beginRequest()`를 쓸 수 없습니다.
   */
  readonly verifyReady?: (conn: SidecarConnection) => Promise<'ok' | 'mismatch' | 'unreachable'>
  /** 로그 출력. 넘기는 문자열에는 토큰이 없습니다(S21) */
  readonly log?: (line: string) => void
}

/** 핸드셰이크 검증 실패. 메시지에는 키 이름만 넣고 값은 넣지 않습니다(S21). */
class HandshakeError extends Error {
  constructor(
    readonly reason: 'handshake-invalid' | 'base-mismatch',
    message: string,
  ) {
    super(message)
  }
}

const HANDSHAKE_KEYS = ['port', 'token', 'base', 'pid', 'location', 'mode', 'readonly'] as const

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** JSON 파싱. 원래 SyntaxError는 입력 조각(토큰 포함 가능)을 메시지에 넣으므로 버립니다(S21). */
function parseJsonLine(line: string): unknown {
  try {
    return JSON.parse(line) as unknown
  } catch {
    throw new HandshakeError('handshake-invalid', '핸드셰이크가 JSON이 아닙니다')
  }
}

interface Handshake {
  port: number
  token: string
  base: string
  pid: number
  location: Location
  mode: 'sandbox' | 'live'
  readonly: boolean
}

/** 핸드셰이크 키 7개와 타입 검증 (값은 메시지에 넣지 않음) */
export function validateHandshake(v: unknown): Handshake {
  if (!isObj(v)) throw new HandshakeError('handshake-invalid', '핸드셰이크가 객체가 아닙니다')
  const missing = HANDSHAKE_KEYS.filter((k) => !(k in v))
  if (missing.length) throw new HandshakeError('handshake-invalid', `핸드셰이크 키 누락: ${missing.join(', ')}`)
  const extra = Object.keys(v).filter((k) => !(HANDSHAKE_KEYS as readonly string[]).includes(k))
  if (extra.length) throw new HandshakeError('handshake-invalid', `핸드셰이크에 모르는 키 ${extra.length}개`)
  const bad: string[] = []
  const { port, token, base, pid, location, mode, readonly } = v
  if (!Number.isInteger(port) || (port as number) < 1 || (port as number) > 65535) bad.push('port')
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{16,256}$/.test(token)) bad.push('token')
  if (typeof base !== 'string' || !base.startsWith('/')) bad.push('base')
  if (!Number.isInteger(pid) || (pid as number) < 1) bad.push('pid')
  if (
    !isObj(location) ||
    typeof location['base'] !== 'string' ||
    !Array.isArray(location['live']) ||
    !(location['live'] as unknown[]).every((x) => typeof x === 'string') ||
    typeof location['is_live'] !== 'boolean'
  )
    bad.push('location')
  if (mode !== 'sandbox' && mode !== 'live') bad.push('mode')
  if (typeof readonly !== 'boolean') bad.push('readonly')
  if (bad.length) throw new HandshakeError('handshake-invalid', `핸드셰이크 타입 오류: ${bad.join(', ')}`)
  const loc = location as unknown as Location
  if (loc.base !== base) throw new HandshakeError('base-mismatch', '핸드셰이크 base와 location.base가 다릅니다')
  return v as unknown as Handshake
}

const isAlive = (c: ChildProcess): boolean => c.exitCode === null && c.signalCode === null

/** 이 관리자가 띄운 자식 하나의 기록 */
interface Run {
  readonly child: ChildProcess
  stdoutBuf: string
  stderrBuf: string
  handshakeDone: boolean
  handshakeTimer?: unknown
  killTimer?: unknown
  /** 관리자가 의도적으로 끝내는 중: stop(정지) / restart(재시작 요청) / fail(검증 실패로 중지) */
  ending?: 'stop' | 'restart' | 'fail'
  failure?: { reason: FailureReason; message: string }
  /** 핸드셰이크 시간 초과로 끝냄 → 크래시로 셈(단, 종료 10·20·21이면 그 코드가 우선) */
  timedOut: boolean
  /** 핸드셰이크 줄에서 본 토큰(검증 실패여도). stderr 가림에만 씀(S21) */
  token?: string
  /** 준비 전 stderr 줄. 토큰을 아직 모르므로 로그로 바로 흘리지 않고, 준비되거나 끝난 뒤 가려서 내보냄 */
  preReady: string[]
}

export class SidecarManager {
  readonly #opts: SidecarManagerOptions
  readonly #clock: Clock
  readonly #spawn: SpawnFn
  readonly #realpath: (p: string) => string
  readonly #log: (line: string) => void
  readonly #listeners = new Set<(s: SidecarStatus) => void>()
  #run: Run | undefined
  #conn: SidecarConnection | undefined
  #status: SidecarStatus = { state: 'idle', busy: false }
  #inFlight = 0
  #pendingStop = false
  #stopWaiters: Array<() => void> = []
  #backoffTimer: unknown
  #failures: number[] = []
  #consecutive = 0
  #readyAt: number | undefined
  #stderrTail: string[] = []

  constructor(opts: SidecarManagerOptions) {
    const { launch } = opts
    // S9: sandbox인데 --sandbox가 빠진 실행은 예외로 거부합니다.
    if (launch.mode === 'sandbox') {
      if (!launch.args.includes('--sandbox')) throw new Error('S9: sandbox 모드에서 --sandbox 없는 사이드카 실행을 거부합니다')
      if (launch.args.includes('--live')) throw new Error('S9: sandbox 모드에서 --live를 줄 수 없습니다')
    } else {
      if (!launch.args.includes('--live') || launch.args.includes('--sandbox')) {
        throw new Error(`${launch.mode} 모드의 사이드카 인자가 올바르지 않습니다`)
      }
      if ((launch.mode === 'live-readonly') !== launch.args.includes('--readonly')) {
        throw new Error('live-readonly와 --readonly가 맞지 않습니다')
      }
      if (!opts.expectedLiveBase) throw new Error('live 계열에는 main이 판정한 expectedLiveBase가 필요합니다 (S16)')
    }
    const i = launch.args.indexOf('--base')
    if (i < 0 || launch.args[i + 1] !== launch.base) throw new Error('--base 인자가 launch.base와 다릅니다')
    if (!opts.script.startsWith('/')) throw new Error('sidecar.py 경로는 절대경로여야 합니다')
    this.#opts = opts
    this.#clock = opts.clock ?? defaultClock
    this.#spawn = opts.spawn ?? spawnChild
    this.#realpath = opts.realpath ?? ((p) => realpathSync(p))
    this.#log = opts.log ?? ((line) => console.error(line))
  }

  get status(): SidecarStatus {
    return this.#status
  }

  /** 준비 상태일 때의 접속 정보 (토큰은 메모리에만) */
  get connection(): SidecarConnection | undefined {
    return this.#status.state === 'ready' ? this.#conn : undefined
  }

  /** 이 관리자가 지금 띄워 둔 자식 pid (살아 있을 때만) */
  get childPid(): number | undefined {
    const c = this.#run?.child
    return c && isAlive(c) ? c.pid : undefined
  }

  onStatus(fn: (s: SidecarStatus) => void): () => void {
    this.#listeners.add(fn)
    return () => this.#listeners.delete(fn)
  }

  start(): void {
    const s = this.#status.state
    if (s === 'starting' || s === 'ready' || s === 'stopping') return
    this.#pendingStop = false
    this.#clearBackoff()
    this.#spawnOnce()
  }

  /** 멈춘 뒤(crash-loop 등) 사람이 "다시 시도"를 눌렀을 때. 실패 기록을 지우고 새로 띄웁니다. */
  retry(): void {
    this.#failures = []
    this.#consecutive = 0
    if (this.#status.state === 'failed' || this.#status.state === 'stopped' || this.#status.state === 'idle') {
      this.#setStatus({ state: 'idle' })
    }
    this.start()
  }

  /**
   * POST 진행 시작을 알립니다(S12). 돌려받은 함수를 POST가 끝나면(성공·실패 모두) 부르세요. 여러 번 불러도 한 번만 셉니다.
   * 진행 중에는 requestRestart()가 무시되고 stop()이 미뤄집니다.
   */
  beginRequest(): () => void {
    if (this.#status.state !== 'ready') throw new Error('사이드카가 준비 상태가 아닙니다')
    this.#inFlight++
    this.#emit()
    // 이 요청이 속한 자식. 그 자식이 죽어 카운터가 0으로 돌아간 뒤에 부른 end()는 새 자식의 카운터를 건드리지 않습니다.
    const owner = this.#run
    let done = false
    return () => {
      if (done) return
      done = true
      if (this.#run !== owner) return
      this.#inFlight--
      this.#emit()
      if (this.#inFlight === 0) this.#afterRequests()
    }
  }

  get busy(): boolean {
    return this.#inFlight > 0
  }

  /**
   * 헬스체크 실패 등으로 재시작을 요청합니다. POST 진행 중이면 "바쁨"으로 보고 아무것도 하지 않고 false를 돌려줍니다(S12).
   * 진행 중이 아니면 자식을 정리한 뒤 실패 한 번으로 세어 백오프로 다시 띄웁니다.
   */
  requestRestart(): boolean {
    if (this.#inFlight > 0) return false
    const run = this.#run
    if (!run || !isAlive(run.child)) return false
    this.#terminate(run, 'restart')
    return true
  }

  /**
   * 정지. 앱이 띄운 자식에게만 stdin 닫기 → SIGTERM → 3초 → SIGKILL.
   * POST 진행 중이면 끝날 때까지 미룹니다. `force`는 앱 종료 확인을 받은 뒤에만 씁니다(ADR-0001 5절 "앱 종료").
   */
  stop(opts: { force?: boolean } = {}): Promise<void> {
    this.#clearBackoff()
    const run = this.#run
    if (!run || !isAlive(run.child)) {
      this.#run = undefined
      this.#conn = undefined
      if (this.#status.state !== 'failed') this.#setStatus({ state: 'stopped' })
      return Promise.resolve()
    }
    const p = new Promise<void>((resolve) => this.#stopWaiters.push(resolve))
    if (this.#inFlight > 0 && !opts.force) {
      this.#pendingStop = true
      this.#setStatus({ state: 'stopping', message: 'POST 진행 중이라 끝난 뒤 정지합니다' })
      return p
    }
    this.#terminate(run, 'stop')
    return p
  }

  // ---------- 내부 ----------

  #afterRequests(): void {
    if (this.#pendingStop) {
      this.#pendingStop = false
      const run = this.#run
      if (run && isAlive(run.child)) this.#terminate(run, 'stop')
      else this.#resolveStop()
    }
  }

  #spawnOnce(): void {
    const { launch, script } = this.#opts
    this.#conn = undefined
    this.#readyAt = undefined
    this.#stderrTail = []
    let child: ChildProcess
    try {
      child = this.#spawn(launch.mode, this.#opts.python ?? PYTHON, ['-I', '-B', script, ...launch.args], {
        ctx: launch.envCtx,
        stdio: ['pipe', 'pipe', 'pipe'],
      })
    } catch (e) {
      this.#fail('spawn-error', `사이드카를 실행하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`)
      return
    }
    const run: Run = { child, stdoutBuf: '', stderrBuf: '', handshakeDone: false, timedOut: false, preReady: [] }
    this.#run = run
    this.#setStatus({ state: 'starting' })

    child.stdin?.on('error', () => {}) // EPIPE 등: 종료는 exit 이벤트로 처리
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => this.#onStdout(run, chunk))
    child.stderr?.on('data', (chunk: string) => this.#onStderr(run, chunk))
    child.on('error', (err) => {
      // 실행 파일 없음 등. exit 이벤트가 안 올 수 있으므로 여기서도 처리합니다.
      this.#log(`sidecar: 프로세스 오류: ${this.#redact(err.message)}`)
      if (child.pid === undefined) this.#onExit(run, null, null)
    })
    child.on('exit', (code, signal) => this.#onExit(run, code, signal))

    run.handshakeTimer = this.#clock.setTimeout(() => {
      if (run.handshakeDone || this.#run !== run) return
      this.#log(`sidecar: 핸드셰이크가 ${this.#handshakeTimeout() / 1000}초 안에 오지 않았습니다`)
      run.timedOut = true
      this.#terminate(run, 'restart')
    }, this.#handshakeTimeout())
  }

  #handshakeTimeout(): number {
    return this.#opts.handshakeTimeoutMs ?? HANDSHAKE_TIMEOUT_MS
  }

  #onStdout(run: Run, chunk: string): void {
    if (run.handshakeDone || run.ending) return // 핸드셰이크 뒤 stdout은 읽어 버림(로그에 남기지 않음)
    run.stdoutBuf += chunk
    const nl = run.stdoutBuf.indexOf('\n')
    if (nl < 0) {
      if (run.stdoutBuf.length > MAX_HANDSHAKE_BYTES) {
        run.stdoutBuf = ''
        this.#rejectRun(run, 'handshake-invalid', '핸드셰이크 줄이 너무 깁니다')
      }
      return
    }
    const line = run.stdoutBuf.slice(0, nl)
    run.stdoutBuf = '' // 핸드셰이크 줄(토큰 포함)을 더 들고 있지 않음
    run.handshakeDone = true
    this.#clock.clearTimeout(run.handshakeTimer)
    try {
      const parsed = parseJsonLine(line)
      // 검증 전에 토큰을 잡아 둡니다: 검증에 실패해도 준비 전 stderr를 이 토큰으로 가리기 위해(S21)
      if (isObj(parsed) && typeof parsed['token'] === 'string' && parsed['token'].length >= 8) run.token = parsed['token']
      const hs = validateHandshake(parsed)
      this.#checkHandshake(run, hs)
      const conn = new SidecarConnection(hs.port, hs.token, hs.base, hs.pid, hs.location)
      this.#flushPreReady(run)
      const verify = this.#opts.verifyReady
      if (!verify) {
        this.#becomeReady(run, conn)
        return
      }
      const settle = (r: 'ok' | 'mismatch' | 'unreachable'): void => {
        if (this.#run !== run || run.ending || !isAlive(run.child)) return
        if (r === 'ok') this.#becomeReady(run, conn)
        else if (r === 'mismatch') this.#rejectRun(run, 'base-mismatch', 'GET /api/ping의 base가 핸드셰이크 base와 다릅니다')
        else {
          this.#log('sidecar: 핸드셰이크 뒤 GET /api/ping에 응답이 없습니다')
          this.#terminate(run, 'restart')
        }
      }
      verify(conn).then(settle, () => settle('unreachable'))
    } catch (e) {
      this.#flushPreReady(run)
      if (e instanceof HandshakeError) this.#rejectRun(run, e.reason, e.message)
      else this.#rejectRun(run, 'handshake-invalid', '핸드셰이크 검증 중 오류')
    }
  }

  #becomeReady(run: Run, conn: SidecarConnection): void {
    this.#conn = conn
    this.#readyAt = this.#clock.now()
    this.#setStatus({ state: 'ready' })
    this.#log(`sidecar: 준비됨 (mode=${this.#opts.launch.mode}, pid=${run.child.pid ?? '?'})`)
  }

  #checkHandshake(run: Run, hs: Handshake): void {
    const { launch } = this.#opts
    if (hs.pid !== run.child.pid) throw new HandshakeError('handshake-invalid', '핸드셰이크 pid가 자식 pid와 다릅니다')
    const want = expectedHandshakeMode(launch.mode)
    if (hs.mode !== want.mode || hs.readonly !== want.readonly) {
      throw new HandshakeError('handshake-invalid', '핸드셰이크 mode·readonly가 요청과 다릅니다')
    }
    const rp = (p: string): string | undefined => {
      try {
        return this.#realpath(p)
      } catch {
        return undefined
      }
    }
    if (launch.mode === 'sandbox') {
      // 사이드카는 BASE.resolve() 값을 돌려주므로 넘긴 --base의 realpath와 비교합니다(macOS 임시 폴더의 /private 등).
      const want = rp(launch.base)
      if (want === undefined || hs.base !== want) {
        throw new HandshakeError('base-mismatch', '핸드셰이크 base가 넘긴 --base와 다릅니다')
      }
    } else {
      // S16: live에서 base가 main의 판정과 다르면 사이드카를 멈춥니다. 둘 다 realpath로 맞춰 비교(ADR-0001 2절).
      const want = rp(this.#opts.expectedLiveBase ?? '')
      const got = rp(hs.base)
      if (want === undefined || got === undefined || got !== want) {
        throw new HandshakeError('base-mismatch', '핸드셰이크 base가 main이 판정한 설치 위치와 다릅니다 (S16)')
      }
    }
  }

  #onStderr(run: Run, chunk: string): void {
    // 줄 단위로 모은 뒤 가립니다(청크 경계에서 토큰이 잘리는 경우 대비). 리스너는 항상 붙여 둬 파이프가 차지 않게 합니다.
    run.stderrBuf += chunk
    let nl: number
    while ((nl = run.stderrBuf.indexOf('\n')) >= 0) {
      const line = run.stderrBuf.slice(0, nl)
      run.stderrBuf = run.stderrBuf.slice(nl + 1)
      this.#pushStderr(run, line)
    }
    if (run.stderrBuf.length > 8192) {
      this.#pushStderr(run, run.stderrBuf)
      run.stderrBuf = ''
    }
  }

  /**
   * stderr 한 줄 처리 (S21).
   * 준비 전에는 토큰을 아직 모르므로 로그로 흘리지 않고 `preReady`에만 둡니다. 준비되면(또는 자식이 끝나면)
   * 핸드셰이크 줄에서 본 토큰으로 가려서 한꺼번에 내보냅니다. `stderrTail`도 내보낼 때 가린 값만 들어갑니다.
   * 끝날 때까지 핸드셰이크가 없었으면 토큰을 알 수 없지만, 그 프로세스는 이미 죽어 토큰도 쓸모가 없습니다.
   */
  #pushStderr(run: Run, line: string): void {
    const live = this.#run === run && !run.handshakeDone && run.preReady.length < 1000
    if (live) {
      run.preReady.push(line)
      return
    }
    this.#emitStderr(run, line)
  }

  #emitStderr(run: Run, raw: string): void {
    const line = this.#redactRun(run, raw)
    this.#stderrTail.push(line)
    if (this.#stderrTail.length > STDERR_TAIL) this.#stderrTail.shift()
    this.#log(`sidecar stderr: ${line}`)
  }

  #flushPreReady(run: Run): void {
    const lines = run.preReady
    run.preReady = []
    for (const l of lines) this.#emitStderr(run, l)
  }

  /** 이 자식의 핸드셰이크에서 본 토큰으로 가림 (검증에 실패한 줄의 토큰도 포함) */
  #redactRun(run: Run | undefined, s: string): string {
    const t = run?.token
    return t ? s.split(t).join(REDACTED) : s
  }

  #redact(s: string): string {
    return this.#redactRun(this.#run, s)
  }

  /** 핸드셰이크 검증 실패: 재시작하지 않고 자식을 정리 */
  #rejectRun(run: Run, reason: FailureReason, message: string): void {
    run.failure = { reason, message }
    this.#log(`sidecar: 중지 (${reason}): ${message}`)
    this.#terminate(run, 'fail')
  }

  /** stdin 닫기 → SIGTERM → 3초 → SIGKILL. 이 관리자가 띄운 ChildProcess에만 보냅니다. */
  #terminate(run: Run, why: 'stop' | 'restart' | 'fail'): void {
    run.ending ??= why
    if (why === 'stop') run.ending = 'stop'
    this.#clock.clearTimeout(run.handshakeTimer)
    const c = run.child
    if (why === 'stop') this.#setStatus({ state: 'stopping' })
    try {
      c.stdin?.end()
    } catch {
      // 이미 닫힘
    }
    if (isAlive(c)) c.kill('SIGTERM')
    if (run.killTimer === undefined) {
      run.killTimer = this.#clock.setTimeout(() => {
        if (isAlive(c)) {
          this.#log('sidecar: 3초 안에 끝나지 않아 SIGKILL')
          c.kill('SIGKILL')
        }
      }, KILL_GRACE_MS)
    }
  }

  #onExit(run: Run, code: number | null, signal: NodeJS.Signals | null): void {
    this.#clock.clearTimeout(run.handshakeTimer)
    this.#clock.clearTimeout(run.killTimer)
    if (this.#run !== run) return
    this.#run = undefined
    this.#conn = undefined
    // 끝나지 않은 마지막 줄과 준비 전에 모아 둔 stderr를 (아는 토큰이 있으면 가려서) 내보냅니다.
    this.#flushPreReady(run)
    if (run.stderrBuf) {
      this.#pushStderr(run, run.stderrBuf)
      run.stderrBuf = ''
    }
    const diedDuringRequest = this.#inFlight > 0
    // POST 진행 중이라 정지를 미뤄 둔 사이 자식이 죽었으면 정지가 끝난 것으로 봅니다(재시작하지 않음).
    const stopWanted = this.#pendingStop || this.#stopWaiters.length > 0
    this.#inFlight = 0
    this.#pendingStop = false
    const base = { exitCode: code, signal, stderrTail: [...this.#stderrTail] }

    if (run.failure) {
      this.#setStatus({ state: 'failed', reason: run.failure.reason, message: run.failure.message, ...base })
      this.#resolveStop()
      return
    }
    if (run.ending === 'stop' || stopWanted) {
      this.#setStatus({ state: 'stopped', ...base, ...(diedDuringRequest ? { diedDuringRequest } : {}) })
      this.#resolveStop()
      return
    }
    // S11: 10·20·21은 재시작하지 않음
    const fatal: Record<number, [FailureReason, string]> = {
      [EXIT_OLD_INSTALL]: ['old-install', '설치본이 구버전입니다 (종료 10)'],
      [EXIT_UNSAFE]: ['safety-failed', 'sandbox 안전장치가 실행을 막았습니다 (종료 20)'],
      [EXIT_USAGE]: ['usage', '사이드카 인자 오류입니다 (종료 21, main의 버그)'],
    }
    // 핸드셰이크 시간 초과로 SIGTERM을 보낸 뒤라도, 코드 10·20·21로 끝났으면 그 코드를 따릅니다(재시작 없음).
    const f = code === null ? undefined : fatal[code]
    if (f) {
      this.#log(`sidecar: 종료 ${code} — 재시작하지 않습니다`)
      this.#setStatus({ state: 'failed', reason: f[0], message: f[1], ...base })
      this.#resolveStop()
      return
    }
    this.#log(`sidecar: 비정상 종료 (code=${code}, signal=${signal})${diedDuringRequest ? ' — POST 진행 중' : ''}`)
    this.#scheduleRestart({ ...base, diedDuringRequest })
  }

  #scheduleRestart(extra: Partial<SidecarStatus>): void {
    const now = this.#clock.now()
    if (this.#readyAt !== undefined && now - this.#readyAt >= STABLE_RESET_MS) this.#consecutive = 0
    this.#readyAt = undefined
    this.#failures = this.#failures.filter((t) => now - t < CRASH_WINDOW_MS)
    this.#failures.push(now)
    this.#consecutive++
    if (this.#failures.length >= CRASH_LIMIT) {
      this.#setStatus({ state: 'failed', reason: 'crash-loop', message: '5분 안에 5번 실패해 멈췄습니다', ...extra })
      this.#resolveStop()
      return
    }
    const delay = BACKOFF_MS[Math.min(this.#consecutive, BACKOFF_MS.length) - 1] ?? 30_000
    this.#setStatus({ state: 'backoff', retryInMs: delay, ...extra })
    this.#backoffTimer = this.#clock.setTimeout(() => {
      this.#backoffTimer = undefined
      if (this.#status.state === 'backoff') this.#spawnOnce()
    }, delay)
  }

  #clearBackoff(): void {
    if (this.#backoffTimer !== undefined) {
      this.#clock.clearTimeout(this.#backoffTimer)
      this.#backoffTimer = undefined
    }
  }

  #fail(reason: FailureReason, message: string): void {
    this.#log(`sidecar: 중지 (${reason}): ${this.#redact(message)}`)
    this.#setStatus({ state: 'failed', reason, message })
  }

  #resolveStop(): void {
    const ws = this.#stopWaiters
    this.#stopWaiters = []
    for (const w of ws) w()
  }

  #setStatus(s: Omit<SidecarStatus, 'busy'>): void {
    this.#status = { ...s, busy: this.#inFlight > 0 }
    this.#emit()
  }

  #emit(): void {
    this.#status = { ...this.#status, busy: this.#inFlight > 0 }
    for (const fn of this.#listeners) fn(this.#status)
  }
}
