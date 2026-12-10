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
  /** 적용 전 자동 백업 폴더(S18). main의 적용 흐름이 붙입니다(서버 응답에는 없음) */
  readonly backup?: string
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
/**
 * 사람이 폼에서 그대로 만들 수 있는 상황(알람 0개·너무 많음)의 안내. "입력 형식 오류: 필드" 접두사 없이 문장 그대로
 * 화면에 보입니다(2026-12-08 화면 확인 후속). 그 밖의 모양·타입 오류는 SchemaError(접두사 있음) 그대로.
 */
class PlainMessage extends Error {}
function need(cond: boolean, field: string): asserts cond {
  if (!cond) throw new SchemaError(field)
}

function run<T>(fn: () => T, prefix = '응답 형식 오류'): Parsed<T> {
  try {
    return { ok: true, value: fn() }
  } catch (e) {
    if (e instanceof PlainMessage) return { ok: false, error: e.message }
    if (e instanceof SchemaError) return { ok: false, error: `${prefix}: ${e.message}` }
    return { ok: false, error: prefix }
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

// ---------- 쓰기 payload 검증 (renderer → main, M4) ----------
//
// 손으로 쓴 검증입니다(zod 도입 여부는 남경 님 결정 사항, 의존성 추가 없음).
// - **모양과 타입만** 봅니다. 시간 형식·요일·볼륨 범위·"깨우기는 하나만" 같은 의미 규칙은 서버의 `validate()`
//   (`jazz_settings.py:72-110`)가 한 벌로 갖고 있으므로 여기서 다시 짜지 않습니다(ADR-0001 "로직 두 벌 금지").
//   서버가 400으로 돌려준 문장을 폼이 그대로 보여 줍니다.
// - 아는 키만 새 객체로 옮겨 담습니다. `confirm_copy`를 비롯한 모르는 키는 여기서 이미 사라지고, 프록시도 한 번 더
//   지웁니다(S15 이중).
// - 길이 상한은 서버 상한보다 넉넉하게(잘라 내지 않고 거부) 둡니다. 서버가 자르는 값(name 40자)을 미리 자르지 않습니다.

export interface AlarmInput {
  /** 빈 문자열이면 서버가 새 id를 붙입니다(`validate_alarm`, :77-78) */
  readonly id: string
  readonly name: string
  readonly enabled: boolean
  readonly start: string
  readonly end: string
  readonly days: string
  readonly query: string
  readonly volume: string
  readonly wake: boolean
}

export interface SettingsInput {
  readonly wake_lead_min: number
  readonly alarms: readonly AlarmInput[]
}

const ALARM_LIMITS = { id: 64, name: 200, start: 16, end: 16, days: 16, query: 1000, volume: 8 } as const
export const MAX_ALARMS = 20
/** 알람 0개 안내. main 검증과 renderer 버튼 옆 이유가 같은 문장을 씁니다(Q-M5-5 → 가) */
export const NO_ALARMS_MESSAGE = '알람은 하나 이상 있어야 합니다'

function inputAlarm(v: unknown, field: string): AlarmInput {
  need(isObj(v), field)
  const s = (k: keyof typeof ALARM_LIMITS): string => {
    const x = v[k] ?? ''
    need(typeof x === 'string' && x.length <= ALARM_LIMITS[k], `${field}.${k}`)
    return x
  }
  const b = (k: 'enabled' | 'wake'): boolean => {
    const x = v[k] ?? false
    need(isBool(x), `${field}.${k}`)
    return x
  }
  return {
    id: s('id'),
    name: s('name'),
    enabled: b('enabled'),
    start: s('start'),
    end: s('end'),
    days: s('days'),
    query: s('query'),
    volume: s('volume'),
    wake: b('wake'),
  }
}

/** `save`·`apply` payload: `{wake_lead_min, alarms[1..20]}` */
export function parseSettingsInput(v: unknown): Parsed<SettingsInput> {
  return run(() => {
    need(isObj(v), 'settings')
    const lead = v['wake_lead_min']
    let n: number
    if (typeof lead === 'number') n = lead
    else if (typeof lead === 'string' && /^\d{1,2}$/.test(lead)) n = Number(lead)
    else n = NaN
    need(Number.isInteger(n) && n >= 0 && n <= 60, 'wake_lead_min (0~60 사이의 정수)')
    const alarms = v['alarms']
    need(Array.isArray(alarms), 'alarms (하나 이상)') // 배열이 아님: 폼에서는 생기지 않는 모양 오류(문구 그대로)
    // 마지막 알람을 지우고 저장·적용하는 경우 등: 사이드카 validate()(:103)의 문구와 맞춘 쉬운 문장
    if (alarms.length < 1) throw new PlainMessage(NO_ALARMS_MESSAGE)
    if (alarms.length > MAX_ALARMS) throw new PlainMessage(`알람은 최대 ${MAX_ALARMS}개까지 만들 수 있습니다`)
    return { wake_lead_min: n, alarms: alarms.map((a, i) => inputAlarm(a, `alarms[${i}]`)) }
  }, '입력 형식 오류')
}

/** `testPlay` payload: 알람 하나 */
export function parseAlarmInput(v: unknown): Parsed<AlarmInput> {
  return run(() => inputAlarm(v, 'alarm'), '입력 형식 오류')
}

// ---------- IPC로 renderer에 넘기는 결과 ----------

/** 실패 종류. 메시지는 main이 정한 고정 문장만 담습니다(포트·토큰·내부 예외 문구를 넣지 않음, S22). */
export type ApiErrorKind =
  | 'not-ready' // 사이드카가 준비 상태가 아님
  | 'readonly' // live-readonly: main 프록시가 POST를 거부(S19①)
  | 'blocked' // 적용 차단(섞인 상태 등, S16)
  | 'needs-confirm' // 409 복사본 확인 필요(확인 함수 없이 불렀거나, 확인 뒤 재전송도 409)
  | 'cancelled' // 사람이 네이티브 확인(복사본 409·사라지는 예약)에서 취소함. 아무것도 보내지 않음
  | 'backup-failed' // 적용 전 자동 백업 실패(S18 fail-closed). 적용하지 않음
  | 'busy' // 다른 쓰기 작업이 진행 중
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
  /** 백업을 만든 뒤 실패했으면 그 폴더(S18) */
  readonly backup?: string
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

/** 편집 폼의 쓰기 버튼을 켤지(main이 정함). 꺼진 버튼에는 이유를 보여 줍니다. main 프록시도 같은 규칙으로 거부합니다. */
export interface WritesView {
  /** 저장(초안)·재생 테스트·정지 */
  readonly save: boolean
  /** 저장하고 적용 */
  readonly apply: boolean
  /** 꺼진 이유(사람이 읽는 문장) */
  readonly reason?: string
}

export type PostOpName = 'save' | 'apply' | 'test' | 'stop'

/**
 * 진행 중인 POST (README "멈춘 POST와 암호 창 대기"). 시간 제한 없이 기다리므로, 경과 시간과 그동안의
 * `GET /api/ping`(LOCK 밖) 결과로 "응답 대기 중(사이드카 살아 있음)"과 "응답 없음(멈춤 의심)"을 구분해 보여 줍니다.
 * 자동으로 끊지 않습니다.
 */
export interface PendingPostView {
  readonly op: PostOpName
  /** 시작 시각(epoch ms). 경과 시간은 화면이 계산 */
  readonly startedAt: number
  /** 시작 뒤 마지막 ping 결과. 아직 없으면 undefined */
  readonly lastPing?: { readonly at: number; readonly alive: boolean }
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
  /** 편집 폼 쓰기 버튼 (M4) */
  readonly writes: WritesView
  /** 진행 중인 POST (M4) */
  readonly pendingPost?: PendingPostView
  /** 가장 최근 적용 전 자동 백업 폴더(S18). 적용 중단 배너에서 복구 안내에 씀 */
  readonly lastBackup?: string
}
