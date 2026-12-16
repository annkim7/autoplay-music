/**
 * 실제 사이드카를 띄우는 통합 테스트용 준비물. 모두 임시 폴더 안에서만 만듭니다.
 * - dev-home: `dev/prepare_dev_home.py`의 `prepare(dev_home=<임시>)`를 sandbox env로 실행해 준비
 * - 가짜 명령: 레포 `dev/fakebin`(기본) 또는 그 **복사본**(느린 osascript 변형). 기록은 임시 `JAZZ_FAKE_LOG`
 * - 실제 ~/scripts·~/Library/LaunchAgents 경로는 만들거나 열지 않습니다(S4).
 * 테스트 파일은 child_process를 쓸 수 없으므로(S7) 실행도 spawnChild로만 합니다.
 */
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnChild } from '../../src/main/proc'
import type { ChildProcess } from '../../src/main/proc'
import { buildSidecarLaunch } from '../../src/main/safety'
import type { SidecarLaunch } from '../../src/main/safety'

export const DESKTOP = resolve(__dirname, '../..')
export const REPO_FAKEBIN = join(DESKTOP, 'dev', 'fakebin')
export const SIDECAR = join(DESKTOP, 'python', 'sidecar.py')
export const PYTHON = '/usr/bin/python3'
export const LANG = 'en_US.UTF-8'

/** prepare_dev_home.py의 EXAMPLE_DATA와 같은 값 (wake: true가 있어 /api/apply가 osascript까지 감) */
export const EXAMPLE_DATA = {
  wake_lead_min: 5,
  alarms: [
    { id: 'morning', name: '아침 재즈', enabled: true, start: '08:00', end: '09:00', days: 'MTWRFSU', query: 'morning jazz playlist', volume: '30', wake: true },
    { id: 'sleep', name: '수면 재즈', enabled: true, start: '22:00', end: '23:00', days: 'MTWRFSU', query: 'sleep jazz playlist', volume: '15', wake: false },
  ],
}

export function tempRoot(prefix: string): string {
  // realpath: macOS의 /var → /private/var를 미리 풀어 둡니다(어느 쪽이든 HOME과 --base는 같은 문자열에서 만듦).
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)))
}

export function waitExit(child: ChildProcess): Promise<{ code: number | null; out: string; err: string }> {
  let out = ''
  let err = ''
  child.stdout?.setEncoding('utf8')
  child.stderr?.setEncoding('utf8')
  child.stdout?.on('data', (s: string) => (out += s))
  child.stderr?.on('data', (s: string) => (err += s))
  return new Promise((res, rej) => {
    child.on('error', rej)
    child.on('close', (code) => res({ code, out, err }))
  })
}

export const SLOW_MARK = 'slow-osascript-begin'

/** 레포 fakebin을 복사합니다. slowOsascriptSec를 주면 osascript가 그만큼 잔 뒤 원래 동작을 합니다. */
export function copyFakebin(root: string, slowOsascriptSec?: number): string {
  const dir = join(root, 'fakebin')
  mkdirSync(dir)
  // M6 D8: caffeinate도 복사(jazz.sh 재생이 실제 명령을 부르지 않게)
  for (const name of ['launchctl', 'pmset', 'osascript', 'caffeinate']) {
    const dst = join(dir, slowOsascriptSec !== undefined && name === 'osascript' ? 'osascript.real' : name)
    copyFileSync(join(REPO_FAKEBIN, name), dst)
    chmodSync(dst, 0o755)
  }
  if (slowOsascriptSec !== undefined) {
    const w = join(dir, 'osascript')
    // 잠들기 **전에** 표식을 남겨, 테스트가 "지금 적용이 osascript에서 기다리는 중"임을 알 수 있게 합니다.
    writeFileSync(
      w,
      `#!/bin/bash\n# 테스트 전용: 관리자 암호 창 대기를 흉내 냄\nprintf '${SLOW_MARK}\\n' >> "\${JAZZ_FAKE_LOG:?}"\nsleep ${slowOsascriptSec}\nexec "$(dirname "$0")/osascript.real" "$@"\n`,
    )
    chmodSync(w, 0o755)
  }
  return dir
}

export interface Sandbox {
  root: string
  devHome: string
  fakebin: string
  fakeLog: string
  launch: SidecarLaunch
}

/** 임시 dev-home을 prepare_dev_home.py로 준비하고 sandbox 실행 계획을 만듭니다. */
export async function makeSandbox(opts: { slowOsascriptSec?: number } = {}): Promise<Sandbox> {
  const root = tempRoot('autoplay-jazz-sbx-')
  const devHome = join(root, 'dev-home')
  mkdirSync(devHome)
  const fakebin = opts.slowOsascriptSec === undefined ? REPO_FAKEBIN : copyFakebin(root, opts.slowOsascriptSec)
  const fakeLog = join(root, 'calls.log')
  const launch = buildSidecarLaunch('sandbox', { packaged: false, lang: LANG, sandbox: { devHome, fakebin, fakeLog } })
  const code = 'import sys; sys.path.insert(0, sys.argv[1]); import prepare_dev_home as p; p.prepare(dev_home=sys.argv[2])'
  const r = await waitExit(
    spawnChild('sandbox', PYTHON, ['-I', '-B', '-c', code, join(DESKTOP, 'dev'), devHome], { ctx: launch.envCtx }),
  )
  if (r.code !== 0) throw new Error(`prepare_dev_home 실패: ${r.err}`)
  return { root, devHome, fakebin, fakeLog, launch }
}

/** pid가 살아 있는지 (신호 0: 확인만 하고 보내지 않음) */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export async function waitFor(cond: () => boolean, ms = 15_000, step = 50): Promise<void> {
  const until = Date.now() + ms
  while (!cond()) {
    if (Date.now() > until) throw new Error('waitFor: 시간 초과')
    await new Promise((r) => setTimeout(r, step))
  }
}
