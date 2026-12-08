/**
 * 안전 규칙 S9·S11·S12·S16: SidecarManager.
 * - 단위: 가짜 자식(test/helpers/fakeChild.ts) + 가짜 타이머
 * - 통합: 임시 dev-home(prepare_dev_home.py) + fakebin + 임시 JAZZ_FAKE_LOG로 실제 사이드카,
 *   live는 임시 폴더의 가짜 사이드카 스크립트(실제 설치본·실제 HOME을 쓰지 않음)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildSidecarLaunch } from '../src/main/safety'
import type { SidecarLaunch } from '../src/main/safety'
import { BACKOFF_MS, SidecarManager, validateHandshake } from '../src/main/sidecarManager'
import type { SidecarManagerOptions, SidecarStatus } from '../src/main/sidecarManager'
import { FAKE_TOKEN, fakeSpawner } from './helpers/fakeChild'
import { EXAMPLE_DATA, makeSandbox, pidAlive, SIDECAR, SLOW_MARK, tempRoot, waitFor } from './helpers/sandbox'

const lang = 'en_US.UTF-8'
const sandboxLaunch = (): SidecarLaunch =>
  buildSidecarLaunch('sandbox', { packaged: false, lang, sandbox: { devHome: '/fake/dev-home', fakebin: '/fake/fakebin' } })

function unitManager(extra: Partial<SidecarManagerOptions> = {}) {
  const sp = fakeSpawner()
  const states: SidecarStatus[] = []
  const logs: string[] = []
  const mgr = new SidecarManager({
    launch: sandboxLaunch(),
    script: '/fake/sidecar.py',
    spawn: sp.spawn,
    realpath: (p) => p,
    log: (l) => logs.push(l),
    ...extra,
  })
  mgr.onStatus((s) => states.push(s))
  return { mgr, ...sp, states, logs }
}

describe('SidecarManager (단위, 가짜 자식)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('rejects spawn without --sandbox', () => {
    const l = sandboxLaunch()
    const { spawn, calls } = fakeSpawner()
    const noSandbox = { ...l, args: l.args.filter((a) => a !== '--sandbox') }
    expect(() => new SidecarManager({ launch: noSandbox, script: '/fake/sidecar.py', spawn })).toThrow(/S9/)
    const swapped = { ...l, args: ['--live', ...l.args.slice(1)] }
    expect(() => new SidecarManager({ launch: swapped, script: '/fake/sidecar.py', spawn })).toThrow(/S9/)
    const both = { ...l, args: [...l.args, '--live'] }
    expect(() => new SidecarManager({ launch: both, script: '/fake/sidecar.py', spawn })).toThrow(/S9/)
    expect(calls).toHaveLength(0)
  })

  it('/usr/bin/python3 -I -B <sidecar.py> 인자, stdin은 파이프', () => {
    const { mgr, calls } = unitManager()
    mgr.start()
    expect(calls).toHaveLength(1)
    expect(calls[0]?.cmd).toBe('/usr/bin/python3')
    expect(calls[0]?.args).toStrictEqual(['-I', '-B', '/fake/sidecar.py', '--sandbox', '--fakebin', '/fake/fakebin', '--base', '/fake/dev-home/scripts'])
    expect(calls[0]?.stdio).toStrictEqual(['pipe', 'pipe', 'pipe'])
  })

  it('핸드셰이크가 맞으면 ready, 접속 정보는 연결 객체로만', () => {
    const { mgr, children } = unitManager()
    mgr.start()
    children[0]?.handshake()
    expect(mgr.status.state).toBe('ready')
    expect(mgr.connection?.port).toBe(54321)
    expect(mgr.connection?.authHeaders()).toStrictEqual({ 'X-Token': FAKE_TOKEN })
  })

  it('no restart on exit 10/20/21', () => {
    const want = { 10: 'old-install', 20: 'safety-failed', 21: 'usage' } as const
    for (const code of [10, 20, 21] as const) {
      const { mgr, children, calls } = unitManager()
      mgr.start()
      children[0]?.stderr.write('sidecar: 안전장치(import 전) 실패: 예시\n')
      children[0]?.exit(code)
      vi.advanceTimersByTime(10 * 60_000)
      expect(calls).toHaveLength(1)
      expect(mgr.status.state).toBe('failed')
      expect(mgr.status.reason).toBe(want[code])
      expect(mgr.status.exitCode).toBe(code)
      expect(mgr.status.stderrTail).toContain('sidecar: 안전장치(import 전) 실패: 예시')
    }
  })

  it('종료 20은 "안전장치 실패"로 표시 (사용 오류가 아님)', () => {
    const { mgr, children } = unitManager()
    mgr.start()
    children[0]?.exit(20)
    expect(mgr.status.reason).toBe('safety-failed')
    expect(mgr.status.message).toMatch(/안전장치/)
  })

  it('백오프: 곧바로 계속 죽으면 1→2→4→8초 뒤 다시 띄우고 5번째 실패에서 중지', () => {
    const { mgr, children, calls } = unitManager()
    mgr.start()
    const delays: number[] = []
    for (let i = 0; i < 4; i++) {
      children[i]?.exit(1)
      expect(mgr.status.state).toBe('backoff')
      const d = mgr.status.retryInMs ?? -1
      delays.push(d)
      vi.advanceTimersByTime(d - 1)
      expect(calls).toHaveLength(i + 1)
      vi.advanceTimersByTime(1)
      expect(calls).toHaveLength(i + 2)
    }
    expect(delays).toStrictEqual([1000, 2000, 4000, 8000])
    children[4]?.exit(1)
    expect(mgr.status.state).toBe('failed')
    expect(mgr.status.reason).toBe('crash-loop')
    vi.advanceTimersByTime(10 * 60_000)
    expect(calls).toHaveLength(5)
    // 사람이 "다시 시도"하면 새로 띄움
    mgr.retry()
    expect(calls).toHaveLength(6)
  })

  it('백오프: 실패 간격이 벌어지면 30초 상한까지 가고, 5분 넘게 준비 상태면 1초로 돌아감', () => {
    const { mgr, children } = unitManager()
    mgr.start()
    const delays: number[] = []
    for (let i = 0; i < 6; i++) {
      children[i]?.handshake({ pid: children[i]?.pid })
      expect(mgr.status.state).toBe('ready')
      vi.advanceTimersByTime(2 * 60_000) // 2분 동작 후 죽음 → 5분 창에는 최대 3번만 들어감
      children[i]?.exit(1)
      expect(mgr.status.state).toBe('backoff')
      delays.push(mgr.status.retryInMs ?? -1)
      vi.advanceTimersByTime(mgr.status.retryInMs ?? 0)
    }
    expect(delays).toStrictEqual([1000, 2000, 4000, 8000, 30000, 30000])
    expect(BACKOFF_MS).toStrictEqual([1000, 2000, 4000, 8000, 30000])
    // 5분 넘게 버틴 뒤 죽으면 단계 초기화
    children[6]?.handshake()
    vi.advanceTimersByTime(5 * 60_000)
    children[6]?.exit(1)
    expect(mgr.status.retryInMs).toBe(1000)
  })

  it('핸드셰이크 시간 초과(10초)는 실패로 세고 백오프 재시작', () => {
    const { mgr, children, calls } = unitManager()
    mgr.start()
    vi.advanceTimersByTime(9_999)
    expect(mgr.status.state).toBe('starting')
    vi.advanceTimersByTime(1)
    expect(children[0]?.stdin.ended).toBe(true)
    expect(children[0]?.signals).toStrictEqual(['SIGTERM'])
    expect(mgr.status.state).toBe('backoff')
    vi.advanceTimersByTime(1000)
    expect(calls).toHaveLength(2)
  })

  it.each([10, 20, 21])('핸드셰이크 시간 초과와 종료 %i가 겹쳐도 재시작하지 않음 (S11 우선)', (code) => {
    const { mgr, children, calls } = unitManager()
    mgr.start()
    const c = children[0]
    if (!c) throw new Error('no child')
    c.stubborn = true // SIGTERM을 받은 순간 스스로 코드로 끝나는 경쟁을 흉내: 시그널로 끝나지 않음
    vi.advanceTimersByTime(10_000)
    expect(c.signals).toStrictEqual(['SIGTERM'])
    c.exit(code)
    expect(mgr.status.state).toBe('failed')
    expect(mgr.status.exitCode).toBe(code)
    vi.advanceTimersByTime(10 * 60_000)
    expect(calls).toHaveLength(1)
  })

  it('핸드셰이크 시간 초과 후 시그널로 끝나면 백오프 (크래시로 셈)', () => {
    const { mgr, children, calls } = unitManager()
    mgr.start()
    vi.advanceTimersByTime(10_000)
    expect(children[0]?.signalCode).toBe('SIGTERM')
    expect(mgr.status.state).toBe('backoff')
    vi.advanceTimersByTime(1000)
    expect(calls).toHaveLength(2)
  })

  it.each([
    ['키 누락', (c: ReturnType<typeof unitManager>['children'][number]) => c.stdout.write(JSON.stringify({ port: 1, token: FAKE_TOKEN }) + '\n'), /키 누락/],
    ['타입 오류(port 문자열)', (c: ReturnType<typeof unitManager>['children'][number]) => c.handshake({ port: '1' }), /port/],
    ['타입 오류(location.live)', (c: ReturnType<typeof unitManager>['children'][number]) => c.handshake({ location: { base: '/fake/dev-home/scripts', live: 'x', is_live: true } }), /location/],
    ['모르는 키', (c: ReturnType<typeof unitManager>['children'][number]) => c.handshake({ extra: 1 }), /모르는 키/],
    ['JSON 아님', (c: ReturnType<typeof unitManager>['children'][number]) => c.stdout.write('not json\n'), /JSON/],
    ['pid 불일치', (c: ReturnType<typeof unitManager>['children'][number]) => c.handshake({ pid: 999999 }), /pid/],
    ['mode 불일치', (c: ReturnType<typeof unitManager>['children'][number]) => c.handshake({ mode: 'live' }), /mode/],
    ['readonly 불일치', (c: ReturnType<typeof unitManager>['children'][number]) => c.handshake({ readonly: true }), /readonly/],
  ])('핸드셰이크 %s → 재시작 없이 중지', (_label, send, msg) => {
    const { mgr, children, calls } = unitManager()
    mgr.start()
    const c = children[0]
    if (!c) throw new Error('no child')
    send(c)
    expect(mgr.status.state).toBe('failed')
    expect(mgr.status.reason).toBe('handshake-invalid')
    expect(mgr.status.message).toMatch(msg)
    expect(c.signals).toContain('SIGTERM')
    vi.advanceTimersByTime(10 * 60_000)
    expect(calls).toHaveLength(1)
  })

  it('sandbox 핸드셰이크 base가 넘긴 --base(realpath)와 다르면 중지', () => {
    const { mgr, children } = unitManager()
    mgr.start()
    children[0]?.handshake({}, '/somewhere/else/scripts')
    expect(mgr.status.reason).toBe('base-mismatch')
  })

  it('live handshake base mismatch stops sidecar', () => {
    const launch = buildSidecarLaunch('live-readonly', {
      packaged: false,
      lang,
      live: { liveBase: '/install/a', liveHome: '/home/u', liveUser: 'u' },
    })
    const { mgr, children, calls } = unitManager({ launch, expectedLiveBase: '/install/b' })
    mgr.start()
    children[0]?.handshake({ mode: 'live', readonly: true }, '/install/a')
    expect(mgr.status.state).toBe('failed')
    expect(mgr.status.reason).toBe('base-mismatch')
    expect(children[0]?.signals).toContain('SIGTERM')
    vi.advanceTimersByTime(10 * 60_000)
    expect(calls).toHaveLength(1)
  })

  it('live 계열은 expectedLiveBase 없이 만들 수 없음', () => {
    const launch = buildSidecarLaunch('live-readonly', { packaged: false, lang, live: { liveBase: '/i', liveHome: '/h', liveUser: 'u' } })
    expect(() => new SidecarManager({ launch, script: '/s.py', spawn: fakeSpawner().spawn })).toThrow(/S16/)
  })

  it('POST 진행 중에는 재시작 요청을 무시하고 정지를 미룸 (단위)', async () => {
    const { mgr, children, calls } = unitManager()
    mgr.start()
    const c = children[0]
    c?.handshake()
    const end = mgr.beginRequest()
    expect(mgr.status.busy).toBe(true)
    expect(mgr.requestRestart()).toBe(false)
    let stopped = false
    const p = mgr.stop().then(() => (stopped = true))
    vi.advanceTimersByTime(60_000)
    expect(c?.signals).toStrictEqual([])
    expect(c?.stdin.ended).toBe(false)
    expect(stopped).toBe(false)
    end()
    end() // 두 번 불러도 한 번만 셈
    expect(c?.stdin.ended).toBe(true)
    expect(c?.signals).toStrictEqual(['SIGTERM'])
    await p
    expect(stopped).toBe(true)
    expect(mgr.status.state).toBe('stopped')
    expect(calls).toHaveLength(1)
  })

  it('POST 진행 중이 아니면 재시작 요청은 정리 후 백오프로 다시 띄움', () => {
    const { mgr, children, calls } = unitManager()
    mgr.start()
    children[0]?.handshake()
    expect(mgr.requestRestart()).toBe(true)
    expect(children[0]?.signals).toStrictEqual(['SIGTERM'])
    vi.advanceTimersByTime(1000)
    expect(calls).toHaveLength(2)
  })

  it('POST 진행 중 실제로 죽으면 "적용 중 사망"으로 표시하고 재시작', () => {
    const { mgr, children, calls } = unitManager()
    mgr.start()
    children[0]?.handshake()
    mgr.beginRequest()
    children[0]?.exit(null, 'SIGSEGV')
    expect(mgr.status.state).toBe('backoff')
    expect(mgr.status.diedDuringRequest).toBe(true)
    expect(mgr.status.busy).toBe(false)
    vi.advanceTimersByTime(1000)
    expect(calls).toHaveLength(2)
  })

  it('죽은 자식 시절의 end()는 새 자식의 진행 중 표시를 건드리지 않음', () => {
    const { mgr, children } = unitManager()
    mgr.start()
    children[0]?.handshake()
    const oldEnd = mgr.beginRequest()
    children[0]?.exit(null, 'SIGSEGV')
    vi.advanceTimersByTime(1000)
    children[1]?.handshake()
    expect(mgr.status.state).toBe('ready')
    oldEnd() // 늦게 도착한 이전 POST의 끝
    const newEnd = mgr.beginRequest()
    expect(mgr.busy).toBe(true)
    expect(mgr.requestRestart()).toBe(false)
    expect(children[1]?.signals).toStrictEqual([])
    newEnd()
    expect(mgr.busy).toBe(false)
  })

  it('정지를 미뤄 둔 사이 자식이 죽으면 정지가 끝나고 재시작하지 않음', async () => {
    const { mgr, children, calls } = unitManager()
    mgr.start()
    children[0]?.handshake()
    const end = mgr.beginRequest()
    let stopped = false
    const p = mgr.stop().then(() => (stopped = true))
    children[0]?.exit(1)
    await p
    expect(stopped).toBe(true)
    expect(mgr.status.state).toBe('stopped')
    expect(mgr.status.diedDuringRequest).toBe(true)
    end()
    vi.advanceTimersByTime(10 * 60_000)
    expect(calls).toHaveLength(1)
  })

  it('정지: stdin 닫기 → SIGTERM → 3초 → SIGKILL, 정지 중 종료는 크래시로 세지 않음', async () => {
    const { mgr, children, calls } = unitManager()
    mgr.start()
    const c = children[0]
    if (!c) throw new Error('no child')
    c.handshake()
    c.stubborn = true
    const p = mgr.stop()
    expect(c.stdin.ended).toBe(true)
    expect(c.signals).toStrictEqual(['SIGTERM'])
    vi.advanceTimersByTime(2_999)
    expect(c.signals).toStrictEqual(['SIGTERM'])
    vi.advanceTimersByTime(1)
    expect(c.signals).toStrictEqual(['SIGTERM', 'SIGKILL'])
    await p
    expect(mgr.status.state).toBe('stopped')
    vi.advanceTimersByTime(10 * 60_000)
    expect(calls).toHaveLength(1)
  })

  it('이미 끝난 자식에는 신호를 보내지 않음 (pid 재사용 대비)', async () => {
    const { mgr, children } = unitManager()
    mgr.start()
    children[0]?.exit(21)
    await mgr.stop()
    expect(children[0]?.signals).toStrictEqual([])
  })

  it('backoff 중 정지하면 다시 띄우지 않음', async () => {
    const { mgr, children, calls } = unitManager()
    mgr.start()
    children[0]?.exit(1)
    await mgr.stop()
    vi.advanceTimersByTime(60_000)
    expect(calls).toHaveLength(1)
    expect(mgr.status.state).toBe('stopped')
  })

  it('validateHandshake는 키 7개를 모두 요구', () => {
    const ok = { port: 1, token: FAKE_TOKEN, base: '/b', pid: 2, location: { base: '/b', live: ['/b'], is_live: true }, mode: 'sandbox', readonly: false }
    expect(() => validateHandshake(ok)).not.toThrow()
    for (const k of Object.keys(ok)) {
      const v: Record<string, unknown> = { ...ok }
      delete v[k]
      expect(() => validateHandshake(v)).toThrow(new RegExp(`키 누락: ${k}`))
    }
  })
})

describe('SidecarManager (통합, 실제 사이드카 · 임시 dev-home)', () => {
  it('sandbox 사이드카가 뜨고 핸드셰이크 base가 임시 dev-home/scripts', async () => {
    const sb = await makeSandbox()
    const mgr = new SidecarManager({ launch: sb.launch, script: SIDECAR, log: () => {} })
    mgr.start()
    await waitFor(() => mgr.status.state === 'ready' || mgr.status.state === 'failed')
    expect(mgr.status.state).toBe('ready')
    expect(mgr.connection?.base).toBe(join(sb.devHome, 'scripts'))
    expect(mgr.connection?.location.is_live).toBe(true)
    await mgr.stop()
  }, 30_000)

  it('no orphans after quit', async () => {
    const sb = await makeSandbox()
    const mgr = new SidecarManager({ launch: sb.launch, script: SIDECAR, log: () => {} })
    mgr.start()
    await waitFor(() => mgr.status.state === 'ready')
    const pid = mgr.childPid
    expect(pid).toBeGreaterThan(0)
    expect(pidAlive(pid ?? 0)).toBe(true)
    await mgr.stop()
    expect(mgr.status.state).toBe('stopped')
    expect(mgr.childPid).toBeUndefined()
    expect(pidAlive(pid ?? 0)).toBe(false)
  }, 30_000)

  it('no restart while POST in flight', async () => {
    // 테스트 전용 fakebin 사본: osascript가 3초 잔 뒤 원래 가짜 동작(관리자 암호 창 대기 흉내)
    const sb = await makeSandbox({ slowOsascriptSec: 3 })
    const starts: number[] = []
    const mgr = new SidecarManager({ launch: sb.launch, script: SIDECAR, log: () => {} })
    mgr.onStatus((s) => {
      if (s.state === 'starting') starts.push(Date.now())
    })
    mgr.start()
    await waitFor(() => mgr.status.state === 'ready')
    const conn = mgr.connection
    if (!conn) throw new Error('no connection')
    const pid = mgr.childPid ?? 0

    const end = mgr.beginRequest()
    let postDone = false
    const post = fetch(`http://127.0.0.1:${conn.port}/api/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...conn.authHeaders() },
      body: JSON.stringify(EXAMPLE_DATA),
    }).then(async (r) => {
      const out = { status: r.status, body: (await r.json()) as { ok: boolean } }
      postDone = true
      return out
    })

    // 느린 osascript가 잠들기 직전에 남긴 표식 = 적용이 LOCK 안에서 암호 창을 기다리는 중
    await waitFor(() => existsSync(sb.fakeLog) && readFileSync(sb.fakeLog, 'utf8').includes(SLOW_MARK))
    expect(postDone).toBe(false)
    expect(mgr.requestRestart()).toBe(false)
    let stopped = false
    const stopP = mgr.stop().then(() => (stopped = true))
    await new Promise((r) => setTimeout(r, 1000))
    expect(postDone).toBe(false) // 아직 적용 중인 동안에
    expect(pidAlive(pid)).toBe(true)
    expect(stopped).toBe(false)
    expect(mgr.status.busy).toBe(true)
    expect(mgr.status.state).toBe('stopping')

    const res = await post
    expect(res.status).toBe(200)
    expect(res.body.ok).toBe(true)
    expect(pidAlive(pid)).toBe(true) // 적용은 끝났지만 아직 endRequest 전
    end()
    await stopP
    expect(pidAlive(pid)).toBe(false)
    expect(starts).toHaveLength(1) // 재시작 0회
    // 가짜 명령만 불렸음: 기록이 임시 JAZZ_FAKE_LOG에 있음
    const log = readFileSync(sb.fakeLog, 'utf8')
    expect(log).toMatch(/^launchctl /m)
    expect(log).toMatch(/^pmset repeat wakeorpoweron /m)
  }, 40_000)

  it('dev-home이 준비되지 않았으면 종료 20 → safety-failed, 재시작 없음', async () => {
    const root = tempRoot('autoplay-jazz-sbx-')
    const launch = buildSidecarLaunch('sandbox', {
      packaged: false,
      lang,
      sandbox: { devHome: root, fakebin: join(__dirname, '../dev/fakebin'), fakeLog: join(root, 'calls.log') },
    })
    const starts: string[] = []
    const mgr = new SidecarManager({ launch, script: SIDECAR, log: () => {} })
    mgr.onStatus((s) => starts.push(s.state))
    mgr.start()
    await waitFor(() => mgr.status.state === 'failed')
    expect(mgr.status.reason).toBe('safety-failed')
    expect(mgr.status.exitCode).toBe(20)
    expect(mgr.status.stderrTail?.join('\n')).toMatch(/안전장치/)
    await new Promise((r) => setTimeout(r, 1500))
    expect(starts.filter((s) => s === 'starting')).toHaveLength(1)
  }, 30_000)
})

describe('SidecarManager (통합, live 경로는 임시 폴더의 가짜 사이드카)', () => {
  /** 핸드셰이크만 흉내 내는 스크립트. 실제 설치본을 import하지 않고 아무 명령도 실행하지 않습니다. */
  function fakeLiveSidecar(root: string): string {
    const p = join(root, 'fake_sidecar.py')
    writeFileSync(
      p,
      [
        'import json, os, sys',
        'a = sys.argv[1:]',
        "base = os.path.realpath(a[a.index('--base') + 1])",
        "hs = {'port': 40000, 'token': 'f' * 32, 'base': base, 'pid': os.getpid(),",
        "      'location': {'base': base, 'live': [base], 'is_live': True}, 'mode': 'live', 'readonly': '--readonly' in a}",
        'sys.stdout.write(json.dumps(hs) + "\\n"); sys.stdout.flush()',
        'sys.stdin.read()',
        '',
      ].join('\n'),
    )
    return p
  }

  async function runLive(expectedSame: boolean) {
    const root = tempRoot('autoplay-jazz-live-')
    const install = join(root, 'install')
    const other = join(root, 'other')
    mkdirSync(install)
    mkdirSync(other)
    const launch = buildSidecarLaunch('live-readonly', {
      packaged: false,
      lang,
      live: { liveBase: install, liveHome: root, liveUser: 'jazzdev' },
    })
    const mgr = new SidecarManager({ launch, script: fakeLiveSidecar(root), expectedLiveBase: expectedSame ? install : other, log: () => {} })
    mgr.start()
    await waitFor(() => mgr.status.state === 'ready' || mgr.status.state === 'failed')
    return mgr
  }

  it('live-readonly: 기대 base와 같으면 ready', async () => {
    const mgr = await runLive(true)
    expect(mgr.status.state).toBe('ready')
    await mgr.stop()
  }, 20_000)

  it('live handshake base mismatch stops sidecar (실제 프로세스)', async () => {
    const mgr = await runLive(false)
    expect(mgr.status.state).toBe('failed')
    expect(mgr.status.reason).toBe('base-mismatch')
    await waitFor(() => mgr.childPid === undefined)
  }, 20_000)
})
