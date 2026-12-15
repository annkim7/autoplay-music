/**
 * Tray 정지 ② — 알람마다 `jazz.sh stop <id>` (ADR-0003 1절, 안전 규칙 S19·S24, M5).
 *
 * - 실행은 주입된 `spawn`(앱에서는 `spawnChildStopper(ctx)` = proc.ts의 spawnChild)으로만 합니다.
 *   sandbox env(가짜 osascript, 가짜 HOME, LOGNAME=jazzdev)를 빠뜨리지 않기 위해서입니다(S7·S24).
 * - id는 `^[a-z0-9_-]{1,32}$`로 검증합니다(서버 ID_RE jazz_settings.py:37. jazz.sh:21보다 좁음). 어긋나면 실행하지 않고 결과에 남깁니다.
 * - `test`는 정지 ①(`POST /api/stop`)이 처리하므로 여기서는 건너뜁니다(ADR-0003 1절).
 * - `live-readonly`에서는 아무것도 실행하지 않습니다. spawnChild도 이 모드에서 jazz.sh를 거부하므로(S19③) 두 겹입니다.
 * - 정지 대상 id는 이 모듈 밖에서 정합니다. 결정 Q-M5-1 B: 등록된 예약 라벨의 id ∪ `/api/config` 알람 id
 *   (`agentSchedule.stopTargetIds`). 설치 폴더의 상태 파일은 읽지 않고, 24시간 판단은 jazz.sh에 맡깁니다.
 *   참고: jazz.sh는 `alarms/<id>.conf`가 없으면 morning 외 id를 stop 전에 exit 1 합니다(jazz.sh:26-34).
 */
import { isAbsolute, join } from 'node:path'
import { spawnChild } from './proc'
import type { ChildProcess, EnvContext, Mode } from './proc'

export const STOP_ID_RE = /^[a-z0-9_-]{1,32}$/
/** 정지 ①(`/api/stop`)이 맡는 id */
export const TEST_ID = 'test'
export const BASH = '/bin/bash'

export function isValidStopId(id: unknown): id is string {
  return typeof id === 'string' && STOP_ID_RE.test(id)
}

export type StopSpawn = (mode: Mode, cmd: string, args: readonly string[]) => ChildProcess

export interface StopDeps {
  readonly mode: Mode
  /** 대상 폴더(jazz.sh가 있는 곳)의 절대경로. sandbox는 <dev-home>/scripts */
  readonly scriptsDir: string
  readonly spawn: StopSpawn
}

export type StopResult =
  | { readonly id: string; readonly status: 'invalid' }
  | { readonly id: string; readonly status: 'skipped-test' }
  | { readonly id: string; readonly status: 'refused-readonly' }
  | { readonly id: string; readonly status: 'exited'; readonly code: number | null }
  | { readonly id: string; readonly status: 'failed'; readonly error: string }

/** spawnChild로 실행하는 기본 spawn. 출력은 jazz.sh가 jazz.log로 보내므로 stdio는 모두 무시합니다. */
export function spawnChildStopper(ctx: EnvContext): StopSpawn {
  return (mode, cmd, args) => spawnChild(mode, cmd, args, { ctx, stdio: ['ignore', 'ignore', 'ignore'] })
}

function waitClose(child: ChildProcess): Promise<number | null> {
  return new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (code) => resolve(code))
  })
}

async function stopOne(id: string, deps: StopDeps): Promise<StopResult> {
  try {
    const child = deps.spawn(deps.mode, BASH, [join(deps.scriptsDir, 'jazz.sh'), 'stop', id])
    return { id, status: 'exited', code: await waitClose(child) }
  } catch (e) {
    return { id, status: 'failed', error: e instanceof Error ? e.message : String(e) }
  }
}

/**
 * id마다 `jazz.sh stop <id>`를 실행하고 끝날 때까지 기다립니다(병렬. jazz.sh 잠금은 id별, jazz.sh:42).
 * 결과는 입력 순서(중복 제거 후)입니다. id·실행 실패는 결과에 담고 예외로 던지지 않습니다
 * (scriptsDir가 절대경로가 아닐 때만 거부).
 */
export async function stopAlarms(ids: readonly unknown[], deps: StopDeps): Promise<StopResult[]> {
  if (!isAbsolute(deps.scriptsDir)) throw new Error('stopAlarms: scriptsDir는 절대경로여야 합니다')
  const done = (r: StopResult): Promise<StopResult> => Promise.resolve(r)
  const seen = new Set<string>()
  const jobs: Array<Promise<StopResult>> = []
  for (const raw of ids) {
    // 문자열이 아니면 형 변환하지 않고 거부합니다(fail-closed: 숫자 42를 "42"로 바꿔 실행하지 않음).
    // 중복 확인(seen)은 문자열에만 적용해, 숫자 42가 먼저 와도 뒤의 유효한 "42"가 중복으로 빠지지 않게 합니다.
    if (typeof raw !== 'string') {
      jobs.push(done({ id: String(raw), status: 'invalid' }))
      continue
    }
    const id = raw
    if (seen.has(id)) continue
    seen.add(id)
    if (!isValidStopId(id)) jobs.push(done({ id, status: 'invalid' }))
    else if (id === TEST_ID) jobs.push(done({ id, status: 'skipped-test' }))
    else if (deps.mode === 'live-readonly') jobs.push(done({ id, status: 'refused-readonly' }))
    else jobs.push(stopOne(id, deps))
  }
  return Promise.all(jobs)
}
