/**
 * M6 P1 E2E 기반 (#57): 시나리오 여러 개가 같이 쓰는 env·실행·단언·종료.
 *
 * 순서(시나리오마다): `test`(fixtures.ts)가 임시 앱 루트를 만듦 → `e2eEnv` → `assertBeforeLaunch`(러너 쪽)
 * → `launchApp` → `assertInApp`(main 프로세스 안) → 시나리오 → `closeApp` → 임시 루트 정리(fixtures.ts).
 *
 * env는 처음부터 새로 만듭니다(Playwright의 기본값이 process.env라 물려받지 않게, S4).
 * - HOME=<임시 루트>/home, PATH=<임시 루트>/dev/fakebin:/usr/bin:/bin, JAZZ_DESKTOP_MODE=sandbox
 * - JAZZ_TEST_RUN=1: 앱 안 live 가드(src/main/testGuards.ts)의 테스트 표시. live 계열은 이 도구에서 쓰지 않습니다.
 * - JAZZ_E2E_TRAY_HOOK=1: `trayHook: true`일 때만(D3)
 * CFFIXED_USER_HOME은 cfprefsd가 따르지 않아 쓰지 않습니다(2026-12-16 확인). com.github.Electron.plist 갱신은 알려진 예외입니다.
 * `--use-mock-keychain`: Chromium이 로그인 키체인에 접근하지 않게 합니다.
 */
import { _electron as electron, expect } from '@playwright/test'
import type { ElectronApplication } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { devPathOverrides } from '../../src/main/devPaths'
import { MODE_ENV, resolveMode } from '../../src/main/safety'
import { E2E_TRAY_HOOK_ENV, E2E_TRAY_HOOK_GLOBAL, e2eTrayHookEnabled, guardModeForTest, TEST_RUN_ENV } from '../../src/main/testGuards'
import { electronExecutable, tempBase } from './tempApp'
import type { TempApp } from './tempApp'

export const CLOSE_TIMEOUT_MS = 15_000

export interface LaunchOptions {
  /** D3 Tray 훅을 켤지(기본 false) */
  readonly trayHook?: boolean
}

/** 앱에 넘기는 env 전부(이 밖의 키는 없음) */
export function e2eEnv(tmp: TempApp, opts: LaunchOptions = {}): Record<string, string> {
  return {
    HOME: tmp.home,
    PATH: `${tmp.fakebin}:/usr/bin:/bin`,
    [MODE_ENV]: 'sandbox',
    [TEST_RUN_ENV]: '1',
    ...(opts.trayHook ? { [E2E_TRAY_HOOK_ENV]: '1' } : {}),
  }
}

/** 러너 쪽 단언: 임시 루트, HOME·PATH, 모드가 강제 없이 sandbox, env 키가 정해진 것뿐 */
export function assertBeforeLaunch(tmp: TempApp, env: Record<string, string>, opts: LaunchOptions = {}): void {
  expect(tmp.root.startsWith(tempBase() + sep)).toBe(true)
  expect(env['HOME']).toBe(tmp.home)
  expect(env['HOME']?.startsWith(tmp.root + sep)).toBe(true)
  expect(env['PATH']?.split(':')[0]).toBe(join(tmp.root, 'dev', 'fakebin'))
  expect(env[MODE_ENV]).toBe('sandbox')
  expect(resolveMode({ packaged: false, envMode: env[MODE_ENV] })).toStrictEqual({ mode: 'sandbox' })
  // 앱 안의 가드를 거쳐도 sandbox(가드는 live 계열만 건드림)
  expect(guardModeForTest({ mode: 'sandbox' }, { packaged: false, env, accountHome: '/' })).toStrictEqual({ mode: 'sandbox' })
  expect(e2eTrayHookEnabled({ packaged: false, mode: 'sandbox', env })).toBe(opts.trayHook === true)
  const keys = ['HOME', 'PATH', MODE_ENV, TEST_RUN_ENV, ...(opts.trayHook ? [E2E_TRAY_HOOK_ENV] : [])]
  expect(Object.keys(env).sort()).toStrictEqual(keys.sort())
}

/** 임시 앱 루트에서 Electron을 띄웁니다. 실행 파일은 node_modules/electron 것을 직접 지정(내려받지 않음) */
export async function launchApp(tmp: TempApp, env: Record<string, string>): Promise<ElectronApplication> {
  return electron.launch({
    executablePath: electronExecutable(),
    args: [tmp.root, '--use-mock-keychain'],
    env,
    cwd: tmp.root,
    timeout: 30_000,
  })
}

/** main 프로세스 안 사실들 */
export interface InAppFacts {
  home: string | undefined
  path: string | undefined
  mode: string | undefined
  testRun: string | undefined
  appPath: string
  userData: string
  crashDumps: string
  logs: string
  packaged: boolean
  hookInstalled: boolean
  inherited: string[]
}

export async function inAppFacts(app: ElectronApplication): Promise<InAppFacts> {
  return app.evaluate(
    ({ app: a }, k) => ({
      home: process.env['HOME'],
      path: process.env['PATH'],
      mode: process.env[k.mode],
      testRun: process.env[k.testRun],
      appPath: a.getAppPath(),
      userData: a.getPath('userData'),
      crashDumps: a.getPath('crashDumps'),
      logs: a.getPath('logs'),
      packaged: a.isPackaged,
      hookInstalled: k.hook in globalThis,
      // npm run e2e로 돌면 러너에는 npm_* 변수가 있음 → 앱에 보이면 process.env를 물려받은 것
      inherited: Object.keys(process.env).filter((n) => n.startsWith('npm_')),
    }),
    { mode: MODE_ENV, testRun: TEST_RUN_ENV, hook: E2E_TRAY_HOOK_GLOBAL },
  )
}

/** 앱 안 단언: env, 앱 경로, userData·crashDumps·logs가 임시 .dev-home 아래(결정 3), D3 훅 유무 */
export async function assertInApp(app: ElectronApplication, tmp: TempApp, opts: LaunchOptions = {}): Promise<InAppFacts> {
  const f = await inAppFacts(app)
  expect(f.inherited).toStrictEqual([])
  expect(f.home).toBe(tmp.home)
  expect(f.path?.split(':')[0]).toBe(tmp.fakebin)
  expect(f.mode).toBe('sandbox')
  expect(f.testRun).toBe('1')
  expect(f.packaged).toBe(false)
  expect(f.appPath).toBe(tmp.root)
  const want = Object.fromEntries(devPathOverrides({ packaged: false, appPath: tmp.root }))
  expect(f.userData).toBe(join(tmp.devHome, 'userData'))
  expect({ userData: f.userData, crashDumps: f.crashDumps, logs: f.logs }).toStrictEqual(want)
  for (const p of [f.userData, f.crashDumps, f.logs]) expect(p.startsWith(tmp.devHome + sep)).toBe(true)
  expect(f.hookInstalled).toBe(opts.trayHook === true)
  return f
}

/** 정상 종료(app.quit)를 기다리고, 시간 안에 안 끝나면 프로세스를 죽입니다. 정상 종료였는지 돌려줍니다. */
export async function closeApp(e: ElectronApplication): Promise<boolean> {
  if (hasExited(e)) return true // 시나리오가 이미 종료시킴(종료 흐름 E2E)
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<'timeout'>((res) => {
    timer = setTimeout(() => res('timeout'), CLOSE_TIMEOUT_MS)
  })
  const r = await Promise.race([e.close().then(() => 'closed' as const), timeout])
  clearTimeout(timer)
  if (r === 'timeout') {
    if (!hasExited(e)) e.process().kill('SIGKILL')
    return false
  }
  return true
}

/**
 * Electron 프로세스가 끝났는지.
 * 앱이 스스로 끝난 직후에는 Playwright가 ElectronApplication을 정리해 `process()`가
 * `TypeError (reading '_object')`를 던질 수 있습니다(2026-12-20 main CI, quit.spec 5c).
 * 그때는 이미 끝난 것으로 봅니다.
 */
export function hasExited(e: ElectronApplication): boolean {
  let p: ReturnType<ElectronApplication['process']>
  try {
    p = e.process()
  } catch {
    return true
  }
  return p.exitCode !== null || p.signalCode !== null
}

/** 앱이 스스로 끝날 때까지 기다림. 시간 안에 끝나면 종료 코드, 아니면 undefined(죽이지 않음, closeApp이 정리) */
export async function waitForExit(e: ElectronApplication, ms: number): Promise<number | null | undefined> {
  const p = e.process()
  if (hasExited(e)) return p.exitCode
  return new Promise((res) => {
    const timer = setTimeout(() => res(undefined), ms)
    p.once('exit', (code) => {
      clearTimeout(timer)
      res(code)
    })
  })
}

/** 가짜 명령 기록(<root>/.dev-home/calls.log). 없으면 빈 배열 */
export function readCalls(tmp: TempApp): string[] {
  const p = join(tmp.devHome, 'calls.log')
  return existsSync(p) ? readFileSync(p, 'utf8').split('\n').filter((l) => l !== '') : []
}
