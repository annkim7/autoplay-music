/**
 * 사이드카 응답 스키마 검증 (M3). decisions.md는 zod를 말하지만 zod는 설치돼 있지 않고 의존성 추가는 금지라,
 * 같은 역할을 하는 작은 검증 함수로 둡니다(zod 도입 여부는 남경 님 결정 사항).
 *
 * 원칙
 * - **서버가 만드는 필드는 엄격하게**: `dirty`·`pmset_pending`·`launchd_broken`·`warning`·`location` 등
 *   (`jazz_settings.py:415-419`, `:439`, `:457-496`). 모양이 다르면 실패로 보고 화면에 "응답 형식 오류"를 띄웁니다.
 * - **사용자 파일에서 온 값은 너그럽게**: `/api/config`는 `alarms.json`을 검증 없이 펼칩니다(`:416-418`).
 *   알람 항목·모르는 최상위 키 때문에 읽기 화면 전체가 깨지지 않도록, 알람은 보기용 값으로 바꿔 담기만 합니다.
 * - 이 파일은 main·preload·renderer가 함께 씁니다(DOM·Node API 없음).
 */

export interface Location {
  readonly base: string
  readonly live: readonly string[]
  readonly is_live: boolean
}

/** 화면 표시용 알람. 원본 값이 이상해도(사용자 파일) 문자열·불리언으로만 바꿔 담습니다. */
export interface AlarmView {
  readonly id: string
  readonly name: string
  readonly enabled: boolean
  readonly start: string
  readonly end: string
  readonly days: string
  readonly query: string
  readonly volume: string
  readonly wake: boolean
  /** 원본이 객체가 아니었음 */
  readonly malformed: boolean
}

export interface ConfigView {
  readonly wake_lead_min: string
  readonly alarms: readonly AlarmView[]
  readonly warning: string
  readonly dirty: boolean
  readonly pmset_pending: boolean
  readonly launchd_broken: readonly string[]
  readonly location: Location
}

export interface StatusView {
  readonly pmset: string
  readonly agent: string
  readonly log: string
}

export interface PingView {
  readonly app: 'jazz_settings'
  readonly base: string
}

/** POST 응답(`/api/save`·`/api/apply`·`/api/test`·`/api/stop`). 400·409·500도 같은 모양의 JSON입니다. */
export interface PostView {
  readonly httpStatus: number
  readonly ok: boolean
  readonly messages: readonly string[]
  readonly errors: readonly string[]
  readonly partial: boolean
  readonly needs_confirm: boolean
  /** 409일 때 서버가 돌려준 위치 */
  readonly location?: Location
  /** 저장·적용 뒤 서버가 돌려준 설정(있을 때만) */
  readonly data?: Omit<ConfigView, 'warning'>
}

export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string }

const MAX_STR = 1_000_000

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_STR
const isBool = (v: unknown): v is boolean => typeof v === 'boolean'
const isStrArr = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 1000 && v.every(isStr)

class SchemaError extends Error {}
function need(cond: boolean, field: string): asserts cond {
  if (!cond) throw new SchemaError(field)
}

function run<T>(fn: () => T): Parsed<T> {
  try {
    return { ok: true, value: fn() }
  } catch (e) {
    if (e instanceof SchemaError) return { ok: false, error: `응답 형식 오류: ${e.message}` }
    return { ok: false, error: '응답 형식 오류' }
  }
}

function location(v: unknown, field: string): Location {
  need(isObj(v), field)
  need(isStr(v['base']) && v['base'].startsWith('/'), `${field}.base`)
  need(isStrArr(v['live']), `${field}.live`)
  need(isBool(v['is_live']), `${field}.is_live`)
  return { base: v['base'], live: [...v['live']], is_live: v['is_live'] }
}

/** 사용자 파일 값 → 보기용 문자열 (너그럽게) */
function text(v: unknown, max = 1000): string {
  if (typeof v === 'string') return v.slice(0, max)
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  return ''
}

function alarm(v: unknown): AlarmView {
  if (!isObj(v)) {
    return { id: '', name: '', enabled: false, start: '', end: '', days: '', query: '', volume: '', wake: false, malformed: true }
  }
  return {
    id: text(v['id'], 64),
    name: text(v['name'], 80),
    enabled: v['enabled'] === true,
    start: text(v['start'], 16),
    end: text(v['end'], 16),
    days: text(v['days'], 16),
    query: text(v['query'], 400),
    volume: text(v['volume'], 8),
    wake: v['wake'] === true,
    malformed: false,
  }
}

/** 설정 본문(서버 필드 엄격, 알람 너그럽게) */
function configBody(v: Record<string, unknown>, field: string): Omit<ConfigView, 'warning'> {
  // alarms.json이 깨졌으면 서버가 기본값으로 바꿔 주므로 alarms는 항상 배열입니다(read_data, :51-62).
  need(Array.isArray(v['alarms']) && v['alarms'].length <= 1000, `${field}.alarms`)
  need(isBool(v['dirty']), `${field}.dirty`)
  need(isBool(v['pmset_pending']), `${field}.pmset_pending`)
  need(isStrArr(v['launchd_broken']), `${field}.launchd_broken`)
  return {
    wake_lead_min: text(v['wake_lead_min'], 8),
    alarms: (v['alarms'] as unknown[]).map(alarm),
    dirty: v['dirty'],
    pmset_pending: v['pmset_pending'],
    launchd_broken: [...v['launchd_broken']],
    location: location(v['location'], `${field}.location`),
  }
}

/** GET /api/config (`config_payload`, :415-419) */
export function parseConfig(v: unknown): Parsed<ConfigView> {
  return run(() => {
    need(isObj(v), 'config')
    need(isStr(v['warning']), 'config.warning')
    return { ...configBody(v, 'config'), warning: v['warning'] }
  })
}

/** GET /api/status (`status`, :405-413) */
export function parseStatus(v: unknown): Parsed<StatusView> {
  return run(() => {
    need(isObj(v), 'status')
    need(isStr(v['pmset']), 'status.pmset')
    need(isStr(v['agent']), 'status.agent')
    need(isStr(v['log']), 'status.log')
    return { pmset: v['pmset'], agent: v['agent'], log: v['log'] }
  })
}

/** GET /api/ping (:439) */
export function parsePing(v: unknown): Parsed<PingView> {
  return run(() => {
    need(isObj(v), 'ping')
    need(v['app'] === 'jazz_settings', 'ping.app')
    need(isStr(v['base']) && v['base'].startsWith('/'), 'ping.base')
    return { app: 'jazz_settings', base: v['base'] }
  })
}

/**
 * POST 응답 (:430, :457-496). 모양:
 * - 200 `{ok: true, messages[], data?}` / 200 `{ok: false, partial: true, errors[], data}`
 * - 400·403·404·500 `{ok: false, errors[], data?}` / 409 `{ok: false, needs_confirm: true, location, errors[]}`
 */
export function parsePost(httpStatus: number, v: unknown): Parsed<PostView> {
  return run(() => {
    need(isObj(v), 'post')
    need(isBool(v['ok']), 'post.ok')
    const messages = v['messages'] ?? []
    const errors = v['errors'] ?? []
    need(isStrArr(messages), 'post.messages')
    need(isStrArr(errors), 'post.errors')
    const partial = v['partial'] ?? false
    const needsConfirm = v['needs_confirm'] ?? false
    need(isBool(partial), 'post.partial')
    need(isBool(needsConfirm), 'post.needs_confirm')
    if (httpStatus === 409) need(needsConfirm && v['location'] !== undefined, 'post.needs_confirm')
    const out: PostView = {
      httpStatus,
      ok: v['ok'],
      messages: [...messages],
      errors: [...errors],
      partial,
      needs_confirm: needsConfirm,
      ...(v['location'] === undefined ? {} : { location: location(v['location'], 'post.location') }),
      ...(v['data'] === undefined
        ? {}
        : (() => {
            const d = v['data']
            need(isObj(d), 'post.data')
            return { data: configBody(d, 'post.data') }
          })()),
    }
    // ok와 HTTP 상태가 서로 맞아야 합니다(200이 아닌데 ok: true면 이상한 응답).
    need(!(out.ok && httpStatus !== 200), 'post.ok')
    return out
  })
}

// ---------- IPC로 renderer에 넘기는 결과 ----------

/** 실패 종류. 메시지는 main이 정한 고정 문장만 담습니다(포트·토큰·내부 예외 문구를 넣지 않음, S22). */
export type ApiErrorKind =
  | 'not-ready' // 사이드카가 준비 상태가 아님
  | 'readonly' // live-readonly: main 프록시가 POST를 거부(S19①)
  | 'blocked' // 적용 차단(섞인 상태 등, S16)
  | 'needs-confirm' // 409 복사본 확인 필요. 네이티브 확인·재전송은 M4
  | 'bad-request' // payload가 객체가 아니거나 너무 큼
  | 'unknown-op' // 허용 목록에 없는 작업
  | 'http' // 예상하지 못한 HTTP 상태
  | 'timeout' // GET 시간 초과
  | 'network' // 연결 실패
  | 'schema' // 응답 형식 오류

export interface ApiError {
  readonly kind: ApiErrorKind
  readonly message: string
  readonly httpStatus?: number
  /** needs-confirm일 때 서버가 돌려준 위치(화면 표시용) */
  readonly location?: Location
  /** needs-confirm·http일 때 서버 오류 문장 */
  readonly errors?: readonly string[]
}

export type ApiResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: ApiError }

// ---------- 앱 상태 (main → renderer) ----------

export type AppMode = 'sandbox' | 'live-readonly' | 'live'

export interface SidecarView {
  readonly state: 'idle' | 'starting' | 'ready' | 'backoff' | 'stopping' | 'stopped' | 'failed' | 'not-started'
  readonly busy: boolean
  readonly reason?: string
  readonly message?: string
  readonly retryInMs?: number
  readonly stderrTail?: readonly string[]
}

export interface LiveLocationView {
  readonly kind: 'single' | 'none' | 'mixed'
  readonly base?: string
  /**
   * 섞인 상태(mixed)에서 설정을 보여 주려고 읽기 전용으로 띄운 기준 폴더. `base`(실제 설치 위치)와 다릅니다:
   * mixed에는 실제 설치 위치가 하나로 정해지지 않으므로 `base`는 비워 둡니다.
   */
  readonly shownBase?: string
  readonly dirs: readonly string[]
  readonly applyBlocked: boolean
  readonly notes: readonly string[]
}

export interface InterruptedApplyView {
  /** 다시 뜬 뒤 /api/config를 확인 중 */
  readonly checking: boolean
  readonly dirty?: boolean
  readonly launchd_broken?: readonly string[]
  /** 확인에 실패함 */
  readonly checkFailed?: boolean
}

export interface AppStateView {
  readonly mode: AppMode
  /** 모드를 요청과 다르게 정한 이유(있을 때) */
  readonly modeNotice?: string
  readonly sidecar: SidecarView
  /** live 계열에서 main이 판정한 설치 위치(S16) */
  readonly live?: LiveLocationView
  /** 적용 중 사이드카가 죽은 뒤의 확인 결과(ADR-0001 5절) */
  readonly interruptedApply?: InterruptedApplyView
  /** M3는 읽기 화면만 있으므로 항상 false. M4에서 편집·적용을 켭니다. */
  readonly writesEnabled: boolean
}
