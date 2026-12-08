/**
 * 안전 규칙 S7(스파이)·S8(env)·S19③(live-readonly의 jazz.sh 거부): src/main/proc.ts.
 *
 * `node:child_process`를 vi.mock으로 감싸 모든 호출의 스택을 기록합니다. 테스트 파일도 child_process를
 * import할 수 없으므로(S7 lint) 타입·함수는 proc.ts를 거쳐서만 씁니다.
 */
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { envFor, LIVE_PATH, spawnChild } from '../src/main/proc'
import type { EnvContext } from '../src/main/proc'
import { buildSidecarLaunch } from '../src/main/safety'
import { SidecarManager } from '../src/main/sidecarManager'
import { DESKTOP, REPO_FAKEBIN, tempRoot, waitExit, waitFor } from './helpers/sandbox'

/** child_process 함수 호출마다 남긴 스택 */
const spyCalls = vi.hoisted(() => [] as Array<{ fn: string; stack: string }>)

vi.mock('node:child_process', async (importOriginal) => {
  const orig = await importOriginal<Record<string, unknown>>()
  const wrapped: Record<string, unknown> = { ...orig }
  for (const fn of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
    const f = orig[fn]
    if (typeof f !== 'function') continue
    wrapped[fn] = (...a: unknown[]) => {
      spyCalls.push({ fn, stack: new Error().stack ?? '' })
      return (f as (...x: unknown[]) => unknown)(...a)
    }
  }
  return { ...wrapped, default: wrapped }
})

const SRC = resolve(DESKTOP, 'src')
const PROC = join(SRC, 'main', 'proc.ts')

function sandboxCtx(devHome: string, extra: Partial<EnvContext> = {}): EnvContext {
  return { packaged: false, lang: 'en_US.UTF-8', devHome, fakebin: REPO_FAKEBIN, ...extra }
}
const liveCtx = (extra: Partial<EnvContext> = {}): EnvContext => ({
  packaged: false,
  lang: 'en_US.UTF-8',
  liveHome: '/Users/someone',
  liveUser: 'someone',
  ...extra,
})

describe('S8: envFor', () => {
  it('envFor(sandbox) is exact', () => {
    expect(envFor('sandbox', sandboxCtx('/tmp/dh'))).toStrictEqual({
      HOME: '/tmp/dh',
      PATH: `${REPO_FAKEBIN}:/usr/bin:/bin`,
      LOGNAME: 'jazzdev',
      USER: 'jazzdev',
      LANG: 'en_US.UTF-8',
    })
    // 가짜 명령 기록 위치를 주면 그 키 하나만 더해짐 (sandbox 전용)
    expect(envFor('sandbox', sandboxCtx('/tmp/dh', { fakeLog: '/tmp/calls.log' }))).toStrictEqual({
      HOME: '/tmp/dh',
      PATH: `${REPO_FAKEBIN}:/usr/bin:/bin`,
      LOGNAME: 'jazzdev',
      USER: 'jazzdev',
      LANG: 'en_US.UTF-8',
      JAZZ_FAKE_LOG: '/tmp/calls.log',
    })
  })

  it('live-readonly·live env는 주입한 실제 값 + 고정 PATH', () => {
    const want = { HOME: '/Users/someone', PATH: LIVE_PATH, LOGNAME: 'someone', USER: 'someone', LANG: 'en_US.UTF-8' }
    expect(envFor('live-readonly', liveCtx())).toStrictEqual(want)
    expect(envFor('live', liveCtx({ packaged: true }))).toStrictEqual(want)
    expect(LIVE_PATH).toBe('/usr/bin:/bin:/usr/sbin')
  })

  it('live는 패키징 전 거부, fakebin·fakeLog는 live 계열에서 거부, 잘못된 값 거부', () => {
    expect(() => envFor('live', liveCtx())).toThrow(/패키징/)
    expect(() => envFor('live-readonly', liveCtx({ fakeLog: '/tmp/x' }))).toThrow(/sandbox에서만/)
    expect(() => envFor('live-readonly', liveCtx({ fakebin: REPO_FAKEBIN }))).toThrow(/sandbox에서만/)
    expect(() => envFor('sandbox', sandboxCtx('relative/dh'))).toThrow(/절대경로/)
    expect(() => envFor('sandbox', sandboxCtx('/tmp/a:b'))).toThrow(/절대경로/)
    expect(() => envFor('sandbox', { ...sandboxCtx('/tmp/dh'), lang: 'x;y' })).toThrow(/LANG/)
    expect(() => envFor('live-readonly', liveCtx({ liveUser: 'a b' }))).toThrow(/liveUser/)
  })

  it('does not inherit process.env', async () => {
    const dh = tempRoot('autoplay-jazz-proc-')
    process.env['JAZZ_TEST_MARKER_S8'] = 'leak'
    process.env['JAZZ_DESKTOP_MODE'] = 'live'
    try {
      const r = await waitExit(spawnChild('sandbox', '/usr/bin/env', [], { ctx: sandboxCtx(dh) }))
      expect(r.code).toBe(0)
      const env = Object.fromEntries(
        r.out
          .trim()
          .split('\n')
          .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
      )
      expect(env).toStrictEqual(envFor('sandbox', sandboxCtx(dh)))
    } finally {
      delete process.env['JAZZ_TEST_MARKER_S8']
      delete process.env['JAZZ_DESKTOP_MODE']
    }
  })

  it('cwd는 env의 HOME, 명령은 절대경로만', async () => {
    const dh = tempRoot('autoplay-jazz-proc-')
    const r = await waitExit(spawnChild('sandbox', '/bin/pwd', [], { ctx: sandboxCtx(dh) }))
    expect(r.out.trim()).toBe(dh)
    expect(() => spawnChild('sandbox', 'env', [], { ctx: sandboxCtx(dh) })).toThrow(/절대경로/)
  })
})

describe('S19③: live-readonly', () => {
  it('live-readonly refuses jazz.sh', () => {
    const before = spyCalls.length
    expect(() => spawnChild('live-readonly', '/bin/bash', ['/Users/someone/scripts/jazz.sh', 'stop', 'morning'], { ctx: liveCtx() })).toThrow(/jazz\.sh/)
    expect(() => spawnChild('live-readonly', '/Users/someone/scripts/jazz.sh', ['stop', 'x'], { ctx: liveCtx() })).toThrow(/jazz\.sh/)
    // macOS 기본 볼륨은 대소문자 무시: 같은 파일이므로 대소문자만 다른 이름도 거부
    for (const name of ['Jazz.sh', 'JAZZ.SH', 'jazz.SH']) {
      expect(() => spawnChild('live-readonly', '/bin/bash', [`/Users/someone/scripts/${name}`, 'stop', 'x'], { ctx: liveCtx() })).toThrow(/jazz\.sh/)
      expect(() => spawnChild('live-readonly', `/Users/someone/scripts/${name}`, [], { ctx: liveCtx() })).toThrow(/jazz\.sh/)
    }
    // 거부는 실행 전에: child_process 호출 0회
    expect(spyCalls.length).toBe(before)
  })

  it('sandbox에서는 jazz.sh 실행이 막히지 않음(대상은 dev-home 복사본)', async () => {
    const dh = tempRoot('autoplay-jazz-proc-')
    mkdirSync(join(dh, 'scripts'))
    // 실제 jazz.sh를 실행하지 않고, 이름만 jazz.sh인 인자를 /bin/echo에 넘겨 거부 여부만 봅니다.
    const r = await waitExit(spawnChild('sandbox', '/bin/echo', [join(dh, 'scripts', 'jazz.sh')], { ctx: sandboxCtx(dh) }))
    expect(r.code).toBe(0)
  })
})

describe('S7: 스파이로 호출 출처 확인', () => {
  afterEach(() => {
    spyCalls.length = 0
  })

  /** 스택에서 래퍼 바로 위(=child_process를 부른 곳)의 파일 */
  function callerFile(stack: string): string {
    const frames = stack.split('\n').slice(1)
    // frames[0]은 mock 래퍼(이 테스트 파일), frames[1]이 호출한 곳
    const m = /\(?(\/[^():]+\.ts)(?::\d+){1,2}\)?\s*$/.exec(frames[1] ?? '')
    return m?.[1] ?? `?? ${frames[1] ?? ''}`
  }

  it('every spawn goes through spawnChild', async () => {
    spyCalls.length = 0
    // ① 직접 spawnChild
    const dh = tempRoot('autoplay-jazz-proc-')
    await waitExit(spawnChild('sandbox', '/usr/bin/true', [], { ctx: sandboxCtx(dh) }))
    // ② 기본 설정의 SidecarManager(주입 없음): 사이드카가 종료 20으로 끝나는 경로(dev-home에 scripts 없음)
    const launch = buildSidecarLaunch('sandbox', {
      packaged: false,
      lang: 'en_US.UTF-8',
      sandbox: { devHome: dh, fakebin: REPO_FAKEBIN, fakeLog: join(dh, 'calls.log') },
    })
    const mgr = new SidecarManager({ launch, script: join(DESKTOP, 'python', 'sidecar.py'), log: () => {} })
    mgr.start()
    await waitFor(() => mgr.status.state === 'failed')
    expect(mgr.status.reason).toBe('safety-failed')

    expect(spyCalls.length).toBe(2)
    for (const c of spyCalls) {
      expect(c.fn).toBe('spawn')
      expect(relative(DESKTOP, callerFile(c.stack))).toBe(relative(DESKTOP, PROC))
      expect(c.stack).toMatch(/spawnChild/)
    }
  }, 20_000)

  it('src/ 안에서 child_process를 언급하는 파일은 proc.ts뿐', () => {
    const hits: string[] = []
    const walk = (d: string): void => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name)
        if (e.isDirectory()) walk(p)
        else if (/\.(ts|tsx)$/.test(e.name) && readFileSync(p, 'utf8').includes('child_process')) hits.push(relative(SRC, p))
      }
    }
    walk(SRC)
    expect(hits).toEqual(['main/proc.ts'])
  })
})
