/**
 * 안전 규칙 S21: 사이드카 토큰은 main 메모리에만. 핸드셰이크 줄과 토큰을 로그·에러·상태 이벤트에 남기지 않습니다.
 * 이 파일 이름은 safety-rules.md 표(`sidecar.test.ts › token never logged`)를 따릅니다.
 */
import { inspect } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildSidecarLaunch } from '../src/main/safety'
import { SidecarManager } from '../src/main/sidecarManager'
import { FAKE_TOKEN, fakeSpawner } from './helpers/fakeChild'
import { makeSandbox, SIDECAR, waitFor } from './helpers/sandbox'

/** console.* 전부와 관리자 log, 상태 이벤트를 한곳에 모읍니다 */
function capture() {
  const out: string[] = []
  for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, m).mockImplementation((...a: unknown[]) => {
      out.push(a.map((x) => (typeof x === 'string' ? x : inspect(x, { depth: 10 }))).join(' '))
    })
  }
  return out
}

const count = (hay: readonly string[], needle: string): number => hay.join('\n').split(needle).length - 1

describe('S21', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('token never logged', async () => {
    const out = capture()
    const sb = await makeSandbox()
    // log를 주입하지 않아 기본 로거(console.error)를 씀
    const mgr = new SidecarManager({ launch: sb.launch, script: SIDECAR })
    mgr.onStatus((s) => out.push(JSON.stringify(s), inspect(s, { depth: 10 })))
    mgr.start()
    await waitFor(() => mgr.status.state === 'ready')
    const conn = mgr.connection
    if (!conn) throw new Error('no connection')
    const token = conn.authHeaders()['X-Token']
    expect(token).toMatch(/^[0-9a-f]{32}$/)
    // 연결 객체를 문자열화·직렬화·inspect해도 토큰이 나오지 않음
    out.push(String(conn), JSON.stringify(conn), inspect(conn, { depth: 10 }), JSON.stringify(mgr.status), inspect(mgr, { depth: 10 }))
    await mgr.stop()
    expect(out.length).toBeGreaterThan(3)
    expect(out.join('\n')).toMatch(/준비됨/) // 로그가 실제로 잡혔음
    expect(count(out, token)).toBe(0)
  }, 30_000)

  it('토큰이 든 깨진 핸드셰이크 줄: 에러 메시지·로그·상태에 토큰 없음', () => {
    vi.useFakeTimers()
    try {
      const { spawn, children } = fakeSpawner()
      const logs: string[] = []
      const launch = buildSidecarLaunch('sandbox', { packaged: false, lang: 'en_US.UTF-8', sandbox: { devHome: '/f/dh', fakebin: '/f/fb' } })
      const mgr = new SidecarManager({ launch, script: '/f/s.py', spawn, realpath: (p) => p, log: (l) => logs.push(l) })
      mgr.onStatus((s) => logs.push(JSON.stringify(s)))
      mgr.start()
      // JSON.parse의 SyntaxError는 입력 조각을 메시지에 넣으므로 그대로 쓰면 토큰이 샘
      children[0]?.stdout.write(`{"port": 1, "token": "${FAKE_TOKEN}", "base": \n`)
      expect(mgr.status.reason).toBe('handshake-invalid')
      // 타입 오류 메시지에도 값은 넣지 않음
      const { spawn: spawn2, children: c2 } = fakeSpawner()
      const mgr2 = new SidecarManager({ launch, script: '/f/s.py', spawn: spawn2, realpath: (p) => p, log: (l) => logs.push(l) })
      mgr2.onStatus((s) => logs.push(JSON.stringify(s)))
      mgr2.start()
      c2[0]?.handshake({ port: FAKE_TOKEN })
      expect(mgr2.status.reason).toBe('handshake-invalid')
      expect(count(logs, FAKE_TOKEN)).toBe(0)
      expect(count(logs, FAKE_TOKEN.slice(0, 12))).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  function unit() {
    const { spawn, children } = fakeSpawner()
    const logs: string[] = []
    const launch = buildSidecarLaunch('sandbox', { packaged: false, lang: 'en_US.UTF-8', sandbox: { devHome: '/f/dh', fakebin: '/f/fb' } })
    const mgr = new SidecarManager({ launch, script: '/f/s.py', spawn, realpath: (p) => p, log: (l) => logs.push(l) })
    mgr.onStatus((s) => logs.push(JSON.stringify(s)))
    mgr.start()
    const c = children[0]
    if (!c) throw new Error('no child')
    return { mgr, c, logs }
  }

  it('핸드셰이크 전 stderr의 토큰: 준비 전에는 로그로 흘리지 않고, 준비 뒤 가려서 내보냄', () => {
    const { mgr, c, logs } = unit()
    c.stderr.write(`early ${FAKE_TOKEN} line\n`)
    expect(logs.join('\n')).not.toMatch(/early/)
    c.handshake({}, '/f/dh/scripts')
    expect(mgr.status.state).toBe('ready')
    expect(logs.join('\n')).toMatch(/early \[REDACTED\] line/)
    expect(count(logs, FAKE_TOKEN)).toBe(0)
    c.exit(1)
    expect(count(mgr.status.stderrTail ?? [], FAKE_TOKEN)).toBe(0)
    expect(mgr.status.stderrTail).toContain('early [REDACTED] line')
  })

  it('핸드셰이크 전 stderr의 토큰: 검증에 실패한 핸드셰이크의 토큰으로도 가림', () => {
    const { mgr, c, logs } = unit()
    c.stderr.write(`early ${FAKE_TOKEN}\n`)
    c.handshake({ pid: 1 }, '/f/dh/scripts') // pid 불일치 → 중지
    c.stderr.write(`late ${FAKE_TOKEN}\n`) // 끝나기 직전·직후에 온 줄
    expect(mgr.status.reason).toBe('handshake-invalid')
    expect(count(logs, FAKE_TOKEN)).toBe(0)
    expect(logs.join('\n')).toMatch(/early \[REDACTED\]/)
    expect(logs.join('\n')).toMatch(/late \[REDACTED\]/)
  })

  it('핸드셰이크 없이 끝나면 모아 둔 stderr를 그때 내보냄 (종료 20 원인 표시)', () => {
    const { mgr, c, logs } = unit()
    c.stderr.write('sidecar: 안전장치(import 전) 실패: 예시\nno newline tail')
    expect(logs.join('\n')).not.toMatch(/안전장치/)
    c.exit(20)
    expect(logs.join('\n')).toMatch(/안전장치/)
    expect(mgr.status.stderrTail).toStrictEqual(['sidecar: 안전장치(import 전) 실패: 예시', 'no newline tail'])
  })

  it('stderr 전달: 준비 후 토큰은 가림 (청크 경계에서 잘려도)', () => {
    const { spawn, children } = fakeSpawner()
    const logs: string[] = []
    const launch = buildSidecarLaunch('sandbox', { packaged: false, lang: 'en_US.UTF-8', sandbox: { devHome: '/f/dh', fakebin: '/f/fb' } })
    const mgr = new SidecarManager({ launch, script: '/f/s.py', spawn, realpath: (p) => p, log: (l) => logs.push(l) })
    mgr.start()
    const c = children[0]
    if (!c) throw new Error('no child')
    c.handshake({}, '/f/dh/scripts')
    expect(mgr.status.state).toBe('ready')
    c.stderr.write(`oops token=${FAKE_TOKEN.slice(0, 10)}`)
    c.stderr.write(`${FAKE_TOKEN.slice(10)} end\n`)
    expect(count(logs, FAKE_TOKEN)).toBe(0)
    expect(logs.join('\n')).toMatch(/oops token=\[REDACTED\] end/)
    c.exit(1)
    expect(count(mgr.status.stderrTail ?? [], FAKE_TOKEN)).toBe(0)
  })
})
