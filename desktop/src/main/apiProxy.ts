/**
 * main → 사이드카 HTTP 프록시 (ADR-0001 6절, 안전 규칙 S15·S16·S19①·S22).
 *
 * - **main만** 사이드카에 접속합니다. 토큰은 `SidecarConnection.authHeaders()`로만 꺼내 POST에 붙이고,
 *   renderer에는 포트·토큰·HTTP 오류 원문을 넘기지 않습니다(실패는 고정 문장으로 바꿈).
 * - 허용 목록(작업 이름 → 경로)만 프록시합니다. 호출자는 경로 문자열이 아니라 작업 이름을 넘깁니다.
 *   `GET /`·`/index.html`은 토큰을 치환한 HTML을 돌려주므로(`jazz_settings.py:436`) 목록에 없습니다.
 * - POST
 *   - renderer payload의 `confirm_copy`는 **항상 제거**합니다(S15). 409를 받으면 main이 주입한 네이티브 확인
 *     (`PostOptions.confirmCopy`)을 거친 뒤에만 서버가 준 위치로 `confirm_copy`를 붙여 한 번 다시 보냅니다(M4).
 *   - `live-readonly`에서는 save·apply·test·stop을 **모두** 여기서 거부합니다(S19①, 사이드카 `--readonly`와 이중).
 *   - 적용 차단 판정(섞인 상태 등, S16)이 있으면 apply를 거부합니다.
 *   - `mgr.beginRequest()`/`end()`로 감쌉니다(S12). **시간 제한이 없습니다**: `/api/apply`는 LOCK을 잡은 채
 *     관리자 암호 창을 시간 제한 없이 기다리고(`:326-331`), 다른 POST도 그 LOCK 뒤에 줄을 섭니다.
 *     클라이언트가 먼저 끊어도 서버 쪽 작업은 취소되지 않으므로 끊지 않습니다.
 * - GET은 10초 제한(`/api/status`가 안에서 `pmset -g sched`를 5초 제한으로 실행하므로 그보다 길게).
 * - 전송은 `node:http`(기본 시간 제한 없음, Host는 `127.0.0.1:<port>`로 자동 설정되어 `host_ok`(:431) 통과).
 *   테스트에서는 같은 시그니처의 가짜 전송을 주입합니다.
 * - electron을 import하지 않습니다(Vitest에서 그대로 씀).
 */
import { request } from 'node:http'
import {
  parseConfig,
  parsePing,
  parsePost,
  parseStatus,
} from '../shared/schema'
import type { ApiError, ApiResult, AppMode, ConfigView, Location, Parsed, PingView, PostView, StatusView } from '../shared/schema'
import type { SidecarConnection } from './sidecarManager'

export const GET_TIMEOUT_MS = 10_000
/** 사이드카의 MAX_BODY(:32)와 같은 값 */
export const MAX_POST_BODY = 64 * 1024
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024

/** 허용 목록. 이 밖의 경로·메서드는 프록시하지 않습니다. */
export const GET_OPS = {
  config: '/api/config',
  status: '/api/status',
  ping: '/api/ping',
} as const
export const POST_OPS = {
  save: '/api/save',
  apply: '/api/apply',
  test: '/api/test',
  stop: '/api/stop',
} as const
export type GetOp = keyof typeof GET_OPS
export type PostOp = keyof typeof POST_OPS

interface GetValues {
  config: ConfigView
  status: StatusView
  ping: PingView
}
const GET_PARSERS: { [K in GetOp]: (v: unknown) => Parsed<GetValues[K]> } = {
  config: parseConfig,
  status: parseStatus,
  ping: parsePing,
}

export interface HttpRequest {
  readonly port: number
  readonly method: 'GET' | 'POST'
  readonly path: string
  readonly headers: Readonly<Record<string, string>>
  readonly body?: string
  /** 없으면 시간 제한 없음 */
  readonly timeoutMs?: number
}
export interface HttpResponse {
  readonly status: number
  readonly body: string
}
export class TransportError extends Error {
  constructor(readonly kind: 'timeout' | 'network') {
    super(kind)
  }
}
export type Transport = (req: HttpRequest) => Promise<HttpResponse>

/** 기본 전송: 127.0.0.1에만 접속합니다. 오류는 종류만 남기고 원문(주소·포트 포함)은 버립니다. */
export const nodeHttpTransport: Transport = (req) =>
  new Promise((resolve, reject) => {
    const r = request(
      {
        host: '127.0.0.1',
        port: req.port,
        method: req.method,
        path: req.path,
        headers: req.body === undefined ? req.headers : { ...req.headers, 'Content-Length': String(Buffer.byteLength(req.body)) },
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (c: Buffer) => {
          size += c.length
          if (size > MAX_RESPONSE_BYTES) {
            res.destroy()
            reject(new TransportError('network'))
            return
          }
          chunks.push(c)
        })
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }))
        res.on('error', () => reject(new TransportError('network')))
      },
    )
    if (req.timeoutMs !== undefined) {
      r.setTimeout(req.timeoutMs, () => {
        r.destroy()
        reject(new TransportError('timeout'))
      })
    }
    r.on('error', () => reject(new TransportError('network')))
    if (req.body !== undefined) r.write(req.body)
    r.end()
  })

/** 프록시가 쓰는 SidecarManager의 일부 (테스트에서 가짜로 바꾸기 쉽게) */
export interface ProxyManager {
  readonly connection: SidecarConnection | undefined
  beginRequest(): () => void
}

export interface ApiProxyOptions {
  readonly mgr: ProxyManager
  readonly mode: AppMode
  readonly transport?: Transport
  readonly getTimeoutMs?: number
  /** apply를 막아야 하면 이유(사람이 읽는 문장)를, 아니면 undefined (S16 섞인 상태 등) */
  readonly applyBlockedReason?: () => string | undefined
  /**
   * POST가 사이드카로 나갈 때마다 부름(진행 표시용, M4). 돌려준 함수는 응답·실패 뒤에 부릅니다.
   * 경과 시간과 ping 결과로 "응답 대기"와 "응답 없음"을 구분하는 데 씁니다(appState).
   */
  readonly onPost?: (op: PostOp) => (() => void) | undefined
}

const fail = (kind: ApiError['kind'], message: string, extra: Partial<ApiError> = {}): { ok: false; error: ApiError } => ({
  ok: false,
  error: { kind, message, ...extra },
})

function parseJson(body: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(body) as unknown }
  } catch {
    return { ok: false }
  }
}

/**
 * renderer payload 정리 (S15): JSON으로 복제한 뒤 최상위 `confirm_copy`를 지웁니다.
 * 사이드카는 최상위 `data.get("confirm_copy")`만 읽습니다(:217). 객체가 아니면 undefined.
 */
export function sanitizePayload(payload: unknown): Record<string, unknown> | undefined {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined
  let copy: unknown
  try {
    copy = JSON.parse(JSON.stringify(payload)) as unknown
  } catch {
    return undefined
  }
  if (typeof copy !== 'object' || copy === null || Array.isArray(copy)) return undefined
  const out = copy as Record<string, unknown>
  delete out['confirm_copy']
  return out
}

export class ApiProxy {
  readonly #opts: ApiProxyOptions
  readonly #transport: Transport

  constructor(opts: ApiProxyOptions) {
    this.#opts = opts
    this.#transport = opts.transport ?? nodeHttpTransport
  }

  /** 허용 목록의 GET. 준비된 연결이 없으면 not-ready. */
  async get<K extends GetOp>(op: K): Promise<ApiResult<GetValues[K]>> {
    if (!Object.hasOwn(GET_OPS, op)) return fail('unknown-op', '허용되지 않은 작업입니다')
    const conn = this.#opts.mgr.connection
    if (!conn) return fail('not-ready', '설정 서버가 아직 준비되지 않았습니다')
    return getWith(conn, op, this.#transport, this.#opts.getTimeoutMs ?? GET_TIMEOUT_MS)
  }

  /**
   * 허용 목록의 POST. 규칙(S15·S19①·S16)은 여기서 고정합니다.
   *
   * S15 (M4): `apply`가 409(`needs_confirm`)를 받았고 `opts.confirmCopy`(main의 **네이티브** 확인)가 주어지면,
   * 서버가 409에 담아 보낸 `location`의 base·live를 보여 확인받은 뒤에만 그 값으로 `confirm_copy`를 붙여 **한 번** 다시
   * 보냅니다. 취소하면 아무것도 더 보내지 않고 `cancelled`. 다시 보낸 것도 409면(그사이 위치가 바뀜) 묻지 않고
   * `needs-confirm`으로 끝냅니다(무한 반복 없음). `confirmCopy` 없이 부르면 M3처럼 `needs-confirm`만 돌려줍니다.
   * renderer가 보낸 `confirm_copy`는 이와 상관없이 항상 지웁니다.
   */
  async post(op: PostOp, payload: unknown, opts: PostOptions = {}): Promise<ApiResult<PostView>> {
    if (!Object.hasOwn(POST_OPS, op)) return fail('unknown-op', '허용되지 않은 작업입니다')
    // S19①: live-readonly는 payload를 보기도 전에, 사이드카에 닿기 전에 거부합니다.
    if (this.#opts.mode === 'live-readonly') {
      return fail('readonly', '읽기 전용 모드(live-readonly)에서는 저장·적용·재생 테스트·종료 테스트를 할 수 없습니다')
    }
    if (op === 'apply') {
      const why = this.#opts.applyBlockedReason?.()
      if (why) return fail('blocked', why)
    }
    const clean = sanitizePayload(payload)
    if (!clean) return fail('bad-request', '요청 형식이 올바르지 않습니다')

    const first = await this.#send(op, clean)
    const loc = !first.ok && first.error.kind === 'needs-confirm' ? first.error.location : undefined
    if (op !== 'apply' || !loc || !opts.confirmCopy) return first
    let confirmed: boolean
    try {
      confirmed = await opts.confirmCopy(loc)
    } catch {
      confirmed = false // 대화상자 오류는 취소로 봅니다(fail-closed)
    }
    if (!confirmed) return fail('cancelled', '복사본 적용을 취소했습니다. 아무것도 바뀌지 않았습니다')
    // 서버가 409에 담아 보낸 값 그대로(apply_confirmed가 base·live를 정확히 비교, :215-218). renderer 값은 쓰지 않음.
    return this.#send(op, { ...clean, confirm_copy: { base: loc.base, live: [...loc.live] } })
  }

  /** POST 한 번. begin/end(S12)와 관찰자(진행 표시)를 짝 맞춰 부릅니다. 409는 needs-confirm으로 바꿉니다. */
  async #send(op: PostOp, bodyObj: Record<string, unknown>): Promise<ApiResult<PostView>> {
    const body = JSON.stringify(bodyObj)
    if (Buffer.byteLength(body) > MAX_POST_BODY) return fail('bad-request', '요청이 너무 큽니다')
    const mgr = this.#opts.mgr
    const conn = mgr.connection
    if (!conn) return fail('not-ready', '설정 서버가 아직 준비되지 않았습니다')
    let end: () => void
    try {
      end = mgr.beginRequest()
    } catch {
      return fail('not-ready', '설정 서버가 아직 준비되지 않았습니다')
    }
    let observed: (() => void) | undefined
    try {
      observed = this.#opts.onPost?.(op)
    } catch {
      observed = undefined
    }
    let res: HttpResponse
    try {
      // 시간 제한 없음 (위 설명). 토큰은 여기서만 붙습니다.
      res = await this.#transport({
        port: conn.port,
        method: 'POST',
        path: POST_OPS[op],
        headers: { 'Content-Type': 'application/json', ...conn.authHeaders() },
        body,
      })
    } catch (e) {
      return transportFail(e)
    } finally {
      end()
      observed?.()
    }
    const json = parseJson(res.body)
    if (!json.ok) return fail('schema', '응답 형식 오류: JSON이 아님', { httpStatus: res.status })
    const parsed = parsePost(res.status, json.value)
    if (!parsed.ok) return fail('schema', parsed.error, { httpStatus: res.status })
    const v = parsed.value
    if (res.status === 409 && v.needs_confirm) {
      return fail('needs-confirm', '복사본에서 적용하려면 확인이 필요합니다', {
        httpStatus: 409,
        errors: v.errors,
        ...(v.location ? { location: v.location } : {}),
      })
    }
    return { ok: true, value: v }
  }
}

export interface PostOptions {
  /**
   * S15: 409를 받았을 때 main의 네이티브 확인(base·live 경로 표시). true일 때만 confirm_copy를 붙여 한 번 재전송.
   * renderer에서 오는 값이 아니라 main이 주입합니다.
   */
  readonly confirmCopy?: (loc: Location) => Promise<boolean>
}

function transportFail(e: unknown): { ok: false; error: ApiError } {
  if (e instanceof TransportError && e.kind === 'timeout') return fail('timeout', '설정 서버 응답이 늦습니다')
  return fail('network', '설정 서버에 연결하지 못했습니다')
}

/**
 * 연결 객체를 직접 받아 GET합니다. 사이드카가 아직 `ready`가 되기 전(핸드셰이크 직후 ping 확인)에도 씁니다.
 * GET에는 토큰을 붙이지 않습니다(사이드카가 GET에서 토큰을 보지 않음, :433-440).
 */
export async function getWith<K extends GetOp>(
  conn: Pick<SidecarConnection, 'port'>,
  op: K,
  transport: Transport = nodeHttpTransport,
  timeoutMs: number = GET_TIMEOUT_MS,
): Promise<ApiResult<GetValues[K]>> {
  let res: HttpResponse
  try {
    res = await transport({ port: conn.port, method: 'GET', path: GET_OPS[op], headers: { Accept: 'application/json' }, timeoutMs })
  } catch (e) {
    return transportFail(e)
  }
  if (res.status !== 200) return fail('http', `설정 서버가 오류를 돌려줬습니다 (HTTP ${res.status})`, { httpStatus: res.status })
  const json = parseJson(res.body)
  if (!json.ok) return fail('schema', '응답 형식 오류: JSON이 아님')
  const parsed = GET_PARSERS[op](json.value)
  if (!parsed.ok) return fail('schema', parsed.error)
  return { ok: true, value: parsed.value as GetValues[K] }
}

/**
 * 핸드셰이크 직후 확인(ADR-0001 5절 "핸드셰이크"): `GET /api/ping`의 base가 핸드셰이크 base와 같은지.
 * SidecarManager의 `verifyReady`에 넘깁니다.
 */
export async function verifyPing(
  conn: Pick<SidecarConnection, 'port' | 'base'>,
  transport: Transport = nodeHttpTransport,
  timeoutMs: number = GET_TIMEOUT_MS,
): Promise<'ok' | 'mismatch' | 'unreachable'> {
  const r = await getWith(conn, 'ping', transport, timeoutMs)
  if (!r.ok) return r.error.kind === 'schema' ? 'mismatch' : 'unreachable'
  return r.value.base === conn.base ? 'ok' : 'mismatch'
}
