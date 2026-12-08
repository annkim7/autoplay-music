/**
 * SidecarManager 단위 테스트용 가짜 자식 프로세스. 실제 프로세스를 띄우지 않습니다.
 * stdout·stderr의 'data'를 **동기로** 내보내 가짜 타이머와 섞어 쓰기 쉽게 합니다.
 */
import { EventEmitter } from 'node:events'
import type { ChildProcess } from '../../src/main/proc'
import type { SpawnFn } from '../../src/main/sidecarManager'

class FakeStream extends EventEmitter {
  setEncoding(): this {
    return this
  }
  write(s: string): void {
    this.emit('data', s)
  }
}

export class FakeChild extends EventEmitter {
  readonly stdout = new FakeStream()
  readonly stderr = new FakeStream()
  readonly stdin = Object.assign(new EventEmitter(), {
    ended: false,
    end: () => {
      this.stdin.ended = true
    },
  })
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  readonly signals: string[] = []
  /** true면 SIGTERM을 무시(SIGKILL만 듣는) 고집 센 자식 */
  stubborn = false

  constructor(readonly pid: number) {
    super()
  }

  kill(sig: NodeJS.Signals = 'SIGTERM'): boolean {
    this.signals.push(sig)
    if (sig === 'SIGKILL' || !this.stubborn) this.exit(null, sig)
    return true
  }

  exit(code: number | null, signal: NodeJS.Signals | null = null): void {
    if (this.exitCode !== null || this.signalCode !== null) return
    this.exitCode = code
    this.signalCode = signal
    this.emit('exit', code, signal)
  }

  handshake(over: Record<string, unknown> = {}, base = '/fake/dev-home/scripts'): void {
    const hs = {
      port: 54321,
      token: FAKE_TOKEN,
      base,
      pid: this.pid,
      location: { base, live: [base], is_live: true },
      mode: 'sandbox',
      readonly: false,
      ...over,
    }
    this.stdout.write(JSON.stringify(hs) + '\n')
  }
}

export const FAKE_TOKEN = '0123456789abcdef0123456789abcdef'

export interface SpawnCall {
  mode: string
  cmd: string
  args: readonly string[]
  stdio: unknown
}

/** 띄울 때마다 새 FakeChild를 돌려주는 spawn 함수 */
export function fakeSpawner(): { spawn: SpawnFn; children: FakeChild[]; calls: SpawnCall[] } {
  const children: FakeChild[] = []
  const calls: SpawnCall[] = []
  const spawn: SpawnFn = (mode, cmd, args, opts) => {
    calls.push({ mode, cmd, args, stdio: opts.stdio })
    const c = new FakeChild(4000 + children.length)
    children.push(c)
    return c as unknown as ChildProcess
  }
  return { spawn, children, calls }
}
