/**
 * M6 P0 스모크 E2E: 임시 앱 루트(helpers/tempApp.ts)에서 sandbox 모드로 앱을 띄워 창이 열리는지만 봅니다.
 *
 * - env는 처음부터 새로 만듭니다(Playwright의 기본값은 process.env라서 물려받지 않게).
 *   HOME=<임시 루트>/home, PATH=<임시 루트>/dev/fakebin:/usr/bin:/bin, JAZZ_DESKTOP_MODE=sandbox. live 계열은 쓰지 않습니다.
 * - `--use-mock-keychain`: Chromium이 로그인 키체인("… Safe Storage")에 접근하지 않게 합니다.
 * - 측정: 실행 → 창 확인(제목 + h1), 실행 → 종료 완료(전체). 결과는 콘솔과 테스트 annotation에 남깁니다.
 * - 실행 전 `npm run build`로 out/을 만들어 두어야 합니다. 이 파일은 Vitest가 수집하지 않습니다(include: test/**\/*.test.ts).
 */
import { _electron as electron, expect, test } from '@playwright/test'
import type { ElectronApplication } from '@playwright/test'
import { join, sep } from 'node:path'
import { MODE_ENV, resolveMode } from '../src/main/safety'
import { electronExecutable, makeTempApp, removeTempApp, tempBase } from './helpers/tempApp'
import type { TempApp } from './helpers/tempApp'

const CLOSE_TIMEOUT_MS = 15_000

let tmp: TempApp | undefined

test.afterAll(() => {
  if (tmp) removeTempApp(tmp.root)
  tmp = undefined
})

/** 정상 종료(app.quit)를 기다리고, 시간 안에 안 끝나면 프로세스를 죽입니다. 정상 종료였는지 돌려줍니다. */
async function closeApp(e: ElectronApplication): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<'timeout'>((res) => {
    timer = setTimeout(() => res('timeout'), CLOSE_TIMEOUT_MS)
  })
  const r = await Promise.race([e.close().then(() => 'closed' as const), timeout])
  clearTimeout(timer)
  if (r === 'timeout') {
    e.process().kill('SIGKILL')
    return false
  }
  return true
}

test('sandbox: 임시 앱 루트에서 설정 창이 열린다', async () => {
  const executablePath = electronExecutable()
  const tPrep0 = performance.now()
  tmp = await makeTempApp()
  const tPrep = performance.now() - tPrep0
  const fakebin = join(tmp.root, 'dev', 'fakebin')
  const env: Record<string, string> = {
    HOME: tmp.home,
    PATH: `${tmp.fakebin}:/usr/bin:/bin`,
    [MODE_ENV]: 'sandbox',
  }

  // ---- 시작 전 단언 ----
  expect(tmp.root.startsWith(tempBase() + sep)).toBe(true)
  expect(env['HOME']?.startsWith(tmp.root + sep)).toBe(true)
  expect(env['PATH']?.split(':')[0]).toBe(fakebin)
  expect(env[MODE_ENV]).toBe('sandbox')
  expect(resolveMode({ packaged: false, envMode: env[MODE_ENV] })).toStrictEqual({ mode: 'sandbox' })
  expect(Object.keys(env).sort()).toStrictEqual(['HOME', MODE_ENV, 'PATH'].sort())

  const t0 = performance.now()
  const app = await electron.launch({
    executablePath,
    args: [tmp.root, '--use-mock-keychain'],
    env,
    cwd: tmp.root,
    timeout: 30_000,
  })
  let tWindow: number | undefined
  let graceful: boolean | undefined
  try {
    const win = await app.firstWindow()
    await expect(win).toHaveTitle('Autoplay Jazz')
    await expect(win.getByRole('heading', { level: 1, name: 'Autoplay Jazz' })).toBeVisible()
    tWindow = performance.now() - t0

    // ---- 앱 안에서도 같은 값인지 (main 프로세스) ----
    const inApp = await app.evaluate(({ app: a }) => ({
      home: process.env['HOME'],
      path: process.env['PATH'],
      mode: process.env['JAZZ_DESKTOP_MODE'],
      appPath: a.getAppPath(),
      userData: a.getPath('userData'),
      packaged: a.isPackaged,
      // npm run e2e로 돌면 러너에는 npm_* 변수가 있음 → 앱에 보이면 process.env를 물려받은 것
      inherited: Object.keys(process.env).filter((k) => k.startsWith('npm_')),
    }))
    expect(inApp.inherited).toStrictEqual([])
    expect(inApp.home).toBe(tmp.home)
    expect(inApp.path?.split(':')[0]).toBe(fakebin)
    expect(inApp.mode).toBe('sandbox')
    expect(inApp.packaged).toBe(false)
    expect(inApp.appPath).toBe(tmp.root)
    expect(inApp.userData).toBe(join(tmp.devHome, 'userData'))
  } finally {
    graceful = await closeApp(app)
  }
  const tTotal = performance.now() - t0

  const line = `[e2e smoke] 임시 루트 준비 ${tPrep.toFixed(0)} ms, launch→창 확인 ${tWindow === undefined ? '-' : tWindow.toFixed(0)} ms, launch→종료 ${tTotal.toFixed(0)} ms (종료: ${graceful ? '정상' : '강제'})`
  console.log(line)
  test.info().annotations.push({ type: 'timing', description: line })
  expect(graceful).toBe(true)
})
