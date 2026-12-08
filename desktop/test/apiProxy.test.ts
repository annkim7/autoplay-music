/**
 * 안전 규칙 S15·S19①·S16(적용 차단)·S22(포트·토큰 비노출): main 프록시.
 * - 단위: 가짜 전송 + 가짜 관리자. 실제 프로세스·네트워크 없음
 * - 계약: 임시 dev-home(prepare_dev_home.py) + fakebin + 임시 JAZZ_FAKE_LOG의 **실제 sandbox 사이드카**에
 *   모든 GET 엔드포인트를 호출해 스키마 검증. POST는 sandbox에서만(실제 시스템 무접촉). `/api/test`·`/api/stop`은
 *   부르지 않음: jazz.sh를 start_new_session으로 띄워 앱이 정리하는 자식 밖이 되므로(단위 테스트로만 고정)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ApiProxy,
  GET_OPS,
  GET_TIMEOUT_MS,
  getWith,
  nodeHttpTransport,
  POST_OPS,
  sanitizePayload,
  TransportError,
  verifyPing,
} from '../src/main/apiProxy'
import type { HttpRequest, HttpResponse, PostOp, ProxyManager, Transport } from '../src/main/apiProxy'
import { SidecarConnection, SidecarManager } from '../src/main/sidecarManager'
import type { AppMode } from '../src/shared/schema'
import { FAKE_TOKEN } from './helpers/fakeChild'
import { EXAMPLE_DATA, makeSandbox, SIDECAR, tempRoot, waitFor } from './helpers/sandbox'

const PORT = 47_123
const conn = () => new SidecarConnection(PORT, FAKE_TOKEN, '/b/scripts', 4242, { base: '/b/scripts', live: ['/b/scripts'], is_live: true })

function fakeMgr(c: SidecarConnection | null = conn()) {
  const s = { begun: 0, ended: 0 }
  const mgr: ProxyManager & typeof s = Object.assign(s, {
    get connection() {
      return c ?? undefined
    },
    beginRequest() {
      s.begun++
      return () => {
        s.ended++
      }
    },
  })
  return mgr
}

const CONFIG_BODY = {
  wake_lead_min: 5,
  alarms: EXAMPLE_DATA.alarms,
  warning: '',
  dirty: false,
  pmset_pending: false,
  launchd_broken: [],
  location: { base: '/b/scripts', live: ['/b/scripts'], is_live: true },
}

function fakeTransport(reply: (r: HttpRequest) => HttpResponse | Promise<HttpResponse>) {
  const calls: HttpRequest[] = []
  const t: Transport = async (r) => {
    calls.push(r)
    return reply(r)
  }
  return { t, calls }
}
const json = (status: number, body: unknown): HttpResponse => ({ status, body: JSON.stringify(body) })

function proxy(mode: AppMode, t: Transport, mgr: ProxyManager = fakeMgr(), extra: { blocked?: string } = {}) {
  return new ApiProxy({ mode, mgr, transport: t, applyBlockedReason: () => extra.blocked })
}

describe('apiProxy (단위)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('strips confirm_copy from renderer', async () => {
    const { t, calls } = fakeTransport(() => json(200, { ok: true, messages: ['설정 저장'] }))
    const mgr = fakeMgr()
    const p = proxy('sandbox', t, mgr)
    const payload = { ...EXAMPLE_DATA, confirm_copy: { base: '/b/scripts', live: ['/x'] } }
    for (const op of ['save', 'apply'] as const) {
      const r = await p.post(op, payload)
      expect(r.ok).toBe(true)
    }
    expect(calls).toHaveLength(2)
    for (const c of calls) {
      const sent = JSON.parse(c.body ?? '') as Record<string, unknown>
      expect(sent).not.toHaveProperty('confirm_copy')
      expect(c.body).not.toContain('confirm_copy')
      expect(sent['alarms']).toStrictEqual(EXAMPLE_DATA.alarms)
    }
    // renderer가 준 객체 자체는 바꾸지 않음(복제 후 제거)
    expect(payload.confirm_copy).toBeDefined()
    expect(sanitizePayload({ a: 1, confirm_copy: 1 })).toStrictEqual({ a: 1 })
  })

  it('adds confirm_copy only after native confirm', async () => {
    const location = { base: '/copy/scripts', live: ['/real/scripts'], is_live: false }
    const reply409 = json(409, { ok: false, needs_confirm: true, location, errors: ['복사본'] })
    const seen: Array<Record<string, unknown>> = []
    const run = async (answer: boolean | 'throw', second: HttpResponse = json(200, { ok: true, messages: ['적용'] })) => {
      seen.length = 0
      let n = 0
      const { t, calls } = fakeTransport((r) => {
        seen.push(JSON.parse(r.body ?? '{}') as Record<string, unknown>)
        return ++n === 1 ? reply409 : second
      })
      const mgr = fakeMgr()
      const asked: unknown[] = []
      const confirmCopy = async (loc: unknown) => {
        asked.push(loc)
        if (answer === 'throw') throw new Error('dialog failed')
        return answer
      }
      // renderer가 위조한 confirm_copy(다른 값)를 넣어도 첫 전송에는 없고, 재전송에는 main(서버 409) 값만
      const forged = { ...EXAMPLE_DATA, confirm_copy: { base: '/forged', live: ['/forged'] } }
      const r = await proxy('sandbox', t, mgr).post('apply', forged, { confirmCopy })
      return { r, calls, mgr, asked }
    }

    // ① 취소 → 재전송 없음
    const c = await run(false)
    expect(c.r.ok === false && c.r.error.kind).toBe('cancelled')
    expect(c.calls).toHaveLength(1)
    expect(seen[0]).not.toHaveProperty('confirm_copy')
    expect(c.asked).toStrictEqual([location]) // 대화상자에는 서버가 준 base·live
    expect([c.mgr.begun, c.mgr.ended]).toStrictEqual([1, 1])

    // ② 대화상자 오류도 취소로 봄(fail-closed)
    const e = await run('throw')
    expect(e.r.ok === false && e.r.error.kind).toBe('cancelled')
    expect(e.calls).toHaveLength(1)

    // ③ 확인 → 한 번만 재전송, confirm_copy는 409 응답의 location 값 그대로
    const y = await run(true)
    expect(y.r.ok && y.r.value.ok).toBe(true)
    expect(y.calls).toHaveLength(2)
    expect(seen[0]).not.toHaveProperty('confirm_copy')
    expect(seen[1]?.['confirm_copy']).toStrictEqual({ base: location.base, live: location.live })
    expect(seen[1]?.['alarms']).toStrictEqual(EXAMPLE_DATA.alarms)
    expect([y.mgr.begun, y.mgr.ended]).toStrictEqual([2, 2])

    // ④ 재전송도 409(그사이 위치가 바뀜) → 다시 묻지 않고 needs-confirm으로 끝
    const again = await run(true, reply409)
    expect(again.r.ok === false && again.r.error.kind).toBe('needs-confirm')
    expect(again.calls).toHaveLength(2)
    expect(again.asked).toHaveLength(1)

    // ⑤ save는 409와 상관없음(확인 함수를 줘도 apply에만)
    const { t: t2, calls: c2 } = fakeTransport(() => reply409)
    const s = await proxy('sandbox', t2).post('save', EXAMPLE_DATA, { confirmCopy: async () => true })
    expect(s.ok === false && s.error.kind).toBe('needs-confirm')
    expect(c2).toHaveLength(1)
  })

  it('onPost 관찰자: 전송마다 시작·끝이 짝 맞게 불림 (진행 표시)', async () => {
    const log: string[] = []
    const { t } = fakeTransport(() => json(200, { ok: true }))
    const p = new ApiProxy({ mode: 'sandbox', mgr: fakeMgr(), transport: t, onPost: (op) => (log.push(`begin ${op}`), () => log.push(`end ${op}`)) })
    await p.post('save', {})
    await new ApiProxy({ mode: 'sandbox', mgr: fakeMgr(), transport: async () => Promise.reject(new TransportError('network')), onPost: (op) => (log.push(`begin ${op}`), () => log.push(`end ${op}`)) }).post('apply', {})
    expect(log).toStrictEqual(['begin save', 'end save', 'begin apply', 'end apply'])
    // live-readonly는 사이드카로 나가지 않으므로 관찰자도 불리지 않음
    await new ApiProxy({ mode: 'live-readonly', mgr: fakeMgr(), transport: t, onPost: () => (log.push('x'), undefined) }).post('save', {})
    expect(log).toHaveLength(4)
  })

  it('409는 확인 함수 없이 부르면 "확인 필요" 결과로만 돌려줌 (재전송 없음)', async () => {
    const location = { base: '/copy/scripts', live: ['/real/scripts'], is_live: false }
    const { t, calls } = fakeTransport(() => json(409, { ok: false, needs_confirm: true, location, errors: ['복사본'] }))
    const mgr = fakeMgr()
    const r = await proxy('sandbox', t, mgr).post('apply', EXAMPLE_DATA)
    expect(r).toStrictEqual({
      ok: false,
      error: { kind: 'needs-confirm', message: expect.any(String) as string, httpStatus: 409, errors: ['복사본'], location },
    })
    expect(calls).toHaveLength(1) // 재전송하지 않음
    expect(mgr.begun).toBe(1)
    expect(mgr.ended).toBe(1)
  })

  it('live-readonly rejects all POST', async () => {
    const { t, calls } = fakeTransport(() => json(200, { ok: true }))
    const mgr = fakeMgr()
    const p = proxy('live-readonly', t, mgr)
    for (const op of Object.keys(POST_OPS) as PostOp[]) {
      const r = await p.post(op, op === 'test' ? { alarm: EXAMPLE_DATA.alarms[0] } : EXAMPLE_DATA)
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.error.kind).toBe('readonly')
    }
    expect(calls).toHaveLength(0) // 사이드카에 닿지 않음
    expect(mgr.begun).toBe(0)
    // GET은 허용
    const g = await proxy('live-readonly', fakeTransport(() => json(200, CONFIG_BODY)).t).get('config')
    expect(g.ok).toBe(true)
  })

  it('live·sandbox에서는 POST가 사이드카로 감 (거부는 live-readonly만)', async () => {
    for (const mode of ['sandbox', 'live'] as const) {
      const { t, calls } = fakeTransport(() => json(200, { ok: true, messages: [] }))
      expect((await proxy(mode, t).post('save', EXAMPLE_DATA)).ok).toBe(true)
      expect(calls).toHaveLength(1)
    }
  })

  it('적용 차단 판정이 있으면 apply만 거부 (S16 섞인 상태)', async () => {
    const { t, calls } = fakeTransport(() => json(200, { ok: true, messages: [] }))
    const p = proxy('live', t, fakeMgr(), { blocked: '섞인 상태' })
    const r = await p.post('apply', EXAMPLE_DATA)
    expect(r.ok === false && r.error.kind).toBe('blocked')
    expect(calls).toHaveLength(0)
    expect((await p.post('save', EXAMPLE_DATA)).ok).toBe(true)
  })

  it('허용 목록만: 작업 이름 → 고정 경로, GET /·/index.html(토큰이 든 HTML)은 목록에 없음', async () => {
    expect(Object.values(GET_OPS)).toStrictEqual(['/api/config', '/api/status', '/api/ping'])
    expect(Object.values(POST_OPS)).toStrictEqual(['/api/save', '/api/apply', '/api/test', '/api/stop'])
    const all: string[] = [...Object.values(GET_OPS), ...Object.values(POST_OPS)]
    expect(all).not.toContain('/')
    expect(all).not.toContain('/index.html')
    const { t, calls } = fakeTransport(() => json(200, {}))
    const p = proxy('sandbox', t)
    for (const bad of ['/', '/index.html', '__proto__', 'toString', '../api/apply', 'constructor']) {
      const g = await p.get(bad as 'config')
      expect(g.ok === false && g.error.kind).toBe('unknown-op')
      const q = await p.post(bad as 'save', {})
      expect(q.ok === false && q.error.kind).toBe('unknown-op')
    }
    expect(calls).toHaveLength(0)
  })

  it('POST: 토큰은 POST 헤더에만, GET에는 붙이지 않음', async () => {
    const { t, calls } = fakeTransport((r) => (r.method === 'GET' ? json(200, CONFIG_BODY) : json(200, { ok: true })))
    const p = proxy('sandbox', t)
    await p.get('config')
    await p.post('stop', {})
    expect(calls[0]?.headers).not.toHaveProperty('X-Token')
    expect(calls[1]?.headers['X-Token']).toBe(FAKE_TOKEN)
    expect(calls[1]?.path).toBe('/api/stop')
    expect(calls[1]?.port).toBe(PORT)
  })

  it('POST는 시간 제한 없음(apply 암호 창 대기), GET은 10초', async () => {
    const { t, calls } = fakeTransport((r) => (r.method === 'GET' ? json(200, CONFIG_BODY) : json(200, { ok: true })))
    const p = proxy('sandbox', t)
    await p.get('config')
    for (const op of Object.keys(POST_OPS) as PostOp[]) await p.post(op, {})
    expect(GET_TIMEOUT_MS).toBe(10_000) // /api/status 안의 pmset -g sched 5초 제한보다 길게
    expect(calls[0]?.timeoutMs).toBe(GET_TIMEOUT_MS)
    for (const c of calls.slice(1)) expect(c).not.toHaveProperty('timeoutMs')
  })

  it('beginRequest()/end()는 성공·실패 모두 짝이 맞음, 준비 전이면 not-ready', async () => {
    const mgr = fakeMgr()
    const ok = proxy('sandbox', fakeTransport(() => json(200, { ok: true })).t, mgr)
    await ok.post('save', {})
    const bad = proxy('sandbox', async () => Promise.reject(new TransportError('network')), mgr)
    const r = await bad.post('apply', {})
    expect(r.ok === false && r.error.kind).toBe('network')
    const junk = proxy('sandbox', fakeTransport(() => ({ status: 200, body: 'not json' })).t, mgr)
    expect((await junk.post('save', {})).ok).toBe(false)
    expect(mgr.begun).toBe(3)
    expect(mgr.ended).toBe(3)

    const none = fakeMgr(null)
    const r2 = await proxy('sandbox', fakeTransport(() => json(200, {})).t, none).post('save', {})
    expect(r2.ok === false && r2.error.kind).toBe('not-ready')
    const throwing: ProxyManager = {
      connection: conn(),
      beginRequest: () => {
        throw new Error('사이드카가 준비 상태가 아닙니다')
      },
    }
    const r3 = await proxy('sandbox', fakeTransport(() => json(200, {})).t, throwing).post('save', {})
    expect(r3.ok === false && r3.error.kind).toBe('not-ready')
  })

  it('payload가 객체가 아니거나 너무 크면 bad-request (사이드카에 닿지 않음)', async () => {
    const { t, calls } = fakeTransport(() => json(200, { ok: true }))
    const p = proxy('sandbox', t)
    for (const bad of [null, 1, 'x', [1, 2], { big: 'x'.repeat(70 * 1024) }]) {
      const r = await p.post('save', bad)
      expect(r.ok === false && r.error.kind).toBe('bad-request')
    }
    expect(calls).toHaveLength(0)
  })

  it('오류 결과에 포트·토큰·내부 예외 문구가 없음 (S22)', async () => {
    const leaky: Transport = async () => {
      throw new Error(`connect ECONNREFUSED 127.0.0.1:${PORT} ${FAKE_TOKEN}`)
    }
    const p = proxy('sandbox', leaky)
    const results = [await p.get('config'), await p.get('status'), await p.post('save', {}), await p.post('apply', {})]
    const text = JSON.stringify(results)
    expect(text).not.toContain(String(PORT))
    expect(text).not.toContain('127.0.0.1')
    expect(text).not.toContain(FAKE_TOKEN)
    expect(text).not.toContain('ECONNREFUSED')
  })

  it('응답 스키마가 다르면 schema 오류', async () => {
    const p = proxy('sandbox', fakeTransport(() => json(200, { ...CONFIG_BODY, dirty: 'yes' })).t)
    const r = await p.get('config')
    expect(r.ok === false && r.error).toMatchObject({ kind: 'schema', message: expect.stringContaining('config.dirty') as string })
    const s = await proxy('sandbox', fakeTransport(() => json(500, { ok: false })).t).get('status')
    expect(s.ok === false && s.error.kind).toBe('http')
  })

  it('verifyPing: base가 같으면 ok, 다르면 mismatch, 연결 실패는 unreachable', async () => {
    const c = conn()
    expect(await verifyPing(c, fakeTransport(() => json(200, { app: 'jazz_settings', base: '/b/scripts' })).t)).toBe('ok')
    expect(await verifyPing(c, fakeTransport(() => json(200, { app: 'jazz_settings', base: '/other' })).t)).toBe('mismatch')
    expect(await verifyPing(c, fakeTransport(() => json(200, { app: 'other', base: '/b/scripts' })).t)).toBe('mismatch')
    expect(await verifyPing(c, async () => Promise.reject(new TransportError('timeout')))).toBe('unreachable')
  })

  it('nodeHttpTransport: GET 시간 제한이 지나면 timeout (실제 소켓, 응답하지 않는 로컬 서버)', async () => {
    const { createServer } = await import('node:http')
    const srv = createServer(() => {
      /* 응답하지 않음 */
    })
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    const addr = srv.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0
    try {
      const r = await getWith({ port }, 'ping', nodeHttpTransport, 200)
      expect(r.ok === false && r.error.kind).toBe('timeout')
    } finally {
      srv.closeAllConnections()
      srv.close()
    }
  })
})

describe('apiProxy 계약 (실제 sandbox 사이드카 · 임시 dev-home)', () => {
  async function ready(opts: { copyFrom?: boolean } = {}) {
    const sb = await makeSandbox()
    let other: string | undefined
    if (opts.copyFrom) {
      // 임시 HOME의 LaunchAgents에 **다른 임시 폴더의 jazz.sh**를 실행하는 plist를 둬서 is_live=false(복사본)를 만듦.
      // 실제 LaunchAgents는 건드리지 않음. launchctl은 가짜만 거침.
      other = join(tempRoot('autoplay-jazz-other-'), 'scripts')
      mkdirSync(other, { recursive: true })
      writeFileSync(join(other, 'jazz.sh'), '#!/bin/bash\nexit 0\n')
      const agents = join(sb.devHome, 'Library', 'LaunchAgents')
      mkdirSync(agents, { recursive: true })
      writeFileSync(
        join(agents, 'com.jazzdev.jazz.morning.start.plist'),
        `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>Label</key><string>com.jazzdev.jazz.morning.start</string><key>ProgramArguments</key><array><string>/bin/bash</string><string>${join(other, 'jazz.sh')}</string><string>start</string><string>morning</string></array></dict></plist>\n`,
      )
    }
    const mgr = new SidecarManager({ launch: sb.launch, script: SIDECAR, log: () => {}, verifyReady: (c) => verifyPing(c) })
    mgr.start()
    await waitFor(() => mgr.status.state === 'ready' || mgr.status.state === 'failed')
    expect(mgr.status.state).toBe('ready')
    const p = new ApiProxy({ mode: 'sandbox', mgr })
    return { sb, mgr, p, other }
  }

  const launchctlLines = (log: string): string[] => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((l) => l.startsWith('launchctl ')) : [])

  it('모든 GET 엔드포인트가 스키마 검증을 통과 (verifyReady로 ping base 확인 뒤 ready)', async () => {
    const { sb, mgr, p } = await ready()
    try {
      const cfg = await p.get('config')
      expect(cfg.ok).toBe(true)
      if (cfg.ok) {
        expect(cfg.value.location.base).toBe(join(sb.devHome, 'scripts'))
        expect(cfg.value.location.is_live).toBe(true)
        expect(cfg.value.alarms.map((a) => a.id)).toStrictEqual(['morning', 'sleep'])
        expect(typeof cfg.value.dirty).toBe('boolean')
      }
      const st = await p.get('status')
      expect(st.ok).toBe(true)
      const ping = await p.get('ping')
      expect(ping.ok && ping.value).toStrictEqual({ app: 'jazz_settings', base: join(sb.devHome, 'scripts') })
    } finally {
      await mgr.stop()
    }
  }, 40_000)

  it('POST save·apply (sandbox만): 응답 스키마 통과, 가짜 명령만 불림', async () => {
    const { sb, mgr, p } = await ready()
    try {
      const s = await p.post('save', EXAMPLE_DATA)
      expect(s.ok && s.value).toMatchObject({ httpStatus: 200, ok: true, data: { dirty: true } })
      const a = await p.post('apply', EXAMPLE_DATA)
      expect(a.ok && a.value).toMatchObject({ httpStatus: 200, ok: true, data: { dirty: false } })
      const bad = await p.post('save', { alarms: [] })
      expect(bad.ok && bad.value).toMatchObject({ httpStatus: 400, ok: false })
      expect(launchctlLines(sb.fakeLog).length).toBeGreaterThan(0) // 가짜 launchctl이 임시 기록에만
      expect(mgr.busy).toBe(false)
    } finally {
      await mgr.stop()
    }
  }, 60_000)

  it('S15 끝에서 끝: 복사본 base에서 renderer가 "맞는" confirm_copy를 넣어도 main이 지워 409 → launchctl 0줄', async () => {
    const { sb, mgr, p, other } = await ready({ copyFrom: true })
    try {
      const cfg = await p.get('config')
      if (!cfg.ok) throw new Error('config 실패')
      expect(cfg.value.location.is_live).toBe(false)
      expect(cfg.value.location.live).toStrictEqual([other])
      const forged = { ...EXAMPLE_DATA, confirm_copy: { base: cfg.value.location.base, live: cfg.value.location.live } }
      const r = await p.post('apply', forged)
      expect(r.ok).toBe(false)
      if (!r.ok) {
        expect(r.error.kind).toBe('needs-confirm')
        expect(r.error.location).toStrictEqual(cfg.value.location)
      }
      expect(launchctlLines(sb.fakeLog)).toStrictEqual([])
      expect(existsSync(join(sb.devHome, 'scripts', 'state', 'applied.json'))).toBe(false)
    } finally {
      await mgr.stop()
    }
  }, 40_000)
})
