/**
 * 자식 프로세스 실행의 유일한 통로 (안전 규칙 S7·S8·S19③, ADR-0002 3절).
 *
 * main이 띄우는 **모든** 자식 프로세스(사이드카, Tray 정지의 `jazz.sh stop <id>` 등)는
 * `spawnChild()`로만 실행합니다. 이 파일만 `child_process`(와 Electron `utilityProcess`)를
 * 쓸 수 있고, 다른 파일은 ESLint(eslint.config.mjs)가 막습니다. lint는 실수 방지이고,
 * 우회 방지의 본 방어선은 스파이 테스트(`proc.test.ts › every spawn goes through spawnChild`)입니다.
 *
 * - env는 `envFor(mode, ctx)`가 만든 값만 넘깁니다. `process.env`는 물려주지 않습니다(S8).
 *   - sandbox: HOME=<dev-home>, PATH=<fakebin>:/usr/bin:/bin, LOGNAME=USER=jazzdev, LANG
 *     (+ 선택 `JAZZ_FAKE_LOG`: 가짜 명령의 기록 위치. sandbox에서만 받음. 테스트가 임시 폴더로 돌리는 용도)
 *   - live-readonly·live: 실제 HOME·LOGNAME·USER(ctx로 주입), PATH=/usr/bin:/bin:/usr/sbin, LANG
 * - `live`는 `ctx.packaged`일 때만 허용합니다(S6의 두 번째 겹. 모드 판정 자체는 safety.ts).
 * - `live-readonly`에서는 `jazz.sh` 실행을 거부합니다(S19③). 실제 HOME·PATH라서 정지만 해도
 *   실제 `state/`·`jazz.log`·Brave 탭이 바뀌기 때문입니다.
 * - 명령은 절대경로만 받습니다(PATH 검색을 하지 않음). shell은 쓰지 않습니다.
 * - stdio는 호출자가 정합니다. 사이드카는 stdin을 **파이프**로 줘야 합니다(`/dev/null`이면 바로 종료).
 * - 이 파일은 electron을 import하지 않습니다(Vitest에서 그대로 쓰기 위해). 경로·패키징 여부는 ctx로 받습니다.
 */
import { spawn } from 'node:child_process'
import type { ChildProcess, StdioOptions } from 'node:child_process'
import { basename, isAbsolute } from 'node:path'

/** 다른 파일이 child_process 타입을 직접 import하지 않도록 여기서 다시 내보냅니다. */
export type { ChildProcess, StdioOptions }

/** 실행 모드 (ADR-0002 1절). 패키징 전에는 sandbox·live-readonly만 허용(safety.ts). */
export type Mode = 'sandbox' | 'live-readonly' | 'live'

export const SANDBOX_USER = 'jazzdev'
export const SANDBOX_PATH_TAIL = ['/usr/bin', '/bin'] as const
export const LIVE_PATH = '/usr/bin:/bin:/usr/sbin'

/** 자식 프로세스에 넘기는 env. 허용 목록에 있는 키만 담습니다. */
export interface ChildEnv {
  readonly HOME: string
  readonly PATH: string
  readonly LOGNAME: string
  readonly USER: string
  readonly LANG: string
  /** sandbox 전용, 선택 */
  readonly JAZZ_FAKE_LOG?: string
}

/**
 * env를 만드는 데 필요한 값. 호출자(index.ts, 테스트)가 주입합니다.
 * - sandbox: `devHome`·`fakebin` 필수(절대경로). safety.ts의 `buildSidecarLaunch()`가 같은 문자열로 만듭니다.
 * - live 계열: `liveHome`·`liveUser` 필수. 앱에서는 계정 정보에서, 테스트에서는 임시 값으로.
 */
export interface EnvContext {
  readonly packaged: boolean
  readonly lang: string
  readonly devHome?: string
  readonly fakebin?: string
  readonly fakeLog?: string
  readonly liveHome?: string
  readonly liveUser?: string
}

const LANG_RE = /^[A-Za-z0-9_.@-]{1,64}$/
const USER_RE = /^[A-Za-z0-9_.-]{1,64}$/

function needAbs(label: string, p: string | undefined): string {
  if (!p || !isAbsolute(p) || p.includes(':') || p.includes('\n') || p.includes('\0')) {
    throw new Error(`envFor: ${label}는 ':'·줄바꿈이 없는 절대경로여야 합니다`)
  }
  return p
}

export function envFor(mode: Mode, ctx: EnvContext): ChildEnv {
  if (!LANG_RE.test(ctx.lang)) throw new Error('envFor: LANG 값이 올바르지 않습니다')
  if (mode === 'sandbox') {
    const home = needAbs('devHome', ctx.devHome)
    const fakebin = needAbs('fakebin', ctx.fakebin)
    const env: ChildEnv = {
      HOME: home,
      PATH: [fakebin, ...SANDBOX_PATH_TAIL].join(':'),
      LOGNAME: SANDBOX_USER,
      USER: SANDBOX_USER,
      LANG: ctx.lang,
    }
    return ctx.fakeLog === undefined ? env : { ...env, JAZZ_FAKE_LOG: needAbs('fakeLog', ctx.fakeLog) }
  }
  if (mode === 'live' && !ctx.packaged) {
    throw new Error('envFor: live는 패키징된 앱에서만 허용됩니다 (S6)')
  }
  if (ctx.fakeLog !== undefined || ctx.fakebin !== undefined) {
    throw new Error(`envFor(${mode}): fakebin·fakeLog는 sandbox에서만 씁니다`)
  }
  const user = ctx.liveUser ?? ''
  if (!USER_RE.test(user)) throw new Error('envFor: liveUser 값이 올바르지 않습니다')
  return { HOME: needAbs('liveHome', ctx.liveHome), PATH: LIVE_PATH, LOGNAME: user, USER: user, LANG: ctx.lang }
}

export interface SpawnOptions {
  readonly ctx: EnvContext
  /** 기본값 ['ignore', 'pipe', 'pipe']. 사이드카는 ['pipe', 'pipe', 'pipe'] */
  readonly stdio?: StdioOptions
}

/**
 * live-readonly에서 거부하는 실행 (S19③): 명령이나 인자 중 이름이 jazz.sh인 것.
 * macOS 기본 볼륨은 대소문자를 구분하지 않아 `Jazz.sh`·`JAZZ.SH`도 같은 파일이므로 대소문자를 무시합니다(거부 쪽 비교라 fail-closed).
 */
function runsJazzSh(cmd: string, args: readonly string[]): boolean {
  return [cmd, ...args].some((a) => basename(a).toLowerCase() === 'jazz.sh')
}

export function spawnChild(mode: Mode, cmd: string, args: readonly string[], opts: SpawnOptions): ChildProcess {
  if (!isAbsolute(cmd)) throw new Error('spawnChild: 명령은 절대경로여야 합니다')
  if (mode === 'live-readonly' && runsJazzSh(cmd, args)) {
    throw new Error('spawnChild: live-readonly에서는 jazz.sh를 실행하지 않습니다 (S19③)')
  }
  const env = envFor(mode, opts.ctx)
  return spawn(cmd, [...args], {
    env: { ...env },
    cwd: env.HOME,
    stdio: opts.stdio ?? ['ignore', 'pipe', 'pipe'],
    shell: false,
    detached: false,
    windowsHide: true,
  })
}
