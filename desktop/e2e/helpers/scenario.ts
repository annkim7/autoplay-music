/**
 * M6 P2 시나리오 공통 (#57). 모두 임시 앱 루트(tempApp.ts) 안만 읽고 씁니다.
 *
 * 앱(sandbox)의 사이드카는 HOME = `<root>/.dev-home`, base = `<root>/.dev-home/scripts`로 뜹니다(index.ts planLaunch).
 * 그래서 픽스처는 **앱을 띄우기 전에** 그 안에 만듭니다.
 * - LaunchAgents: `<devHome>/Library/LaunchAgents/com.jazzdev.jazz.*.plist` (test/applySmoke.test.ts와 같은 모양)
 *   - `copyLocation`: 다른 임시 폴더(`<root>/other/scripts`)의 jazz.sh를 실행하는 예약 → 복사본(409)
 *   - `registerExample`: 예제 알람 2개가 이 sandbox의 jazz.sh를 실행 → 적용된 상태(지우면 S17 경고)
 *   - 아무것도 없으면 live = `$HOME/scripts` = base → 409 없음
 * - `<devHome>/scripts/state/launchd_broken.json`: broken 배너 픽스처(jazz_settings.get_broken)
 * - `<devHome>/userData/app-settings.json`: 앱 설정(창 없이 시작)
 * - 붙잡는 osascript(`gateOsascript`): 앱은 JAZZ_FAKE_LOG를 넘기지 않으므로 test/helpers/sandbox.ts의 copyFakebin 변형
 *   (`${JAZZ_FAKE_LOG:?}`, 고정 sleep)을 그대로 못 씁니다. 기본 기록 위치(`fakebin/../../.dev-home/calls.log`)에 표식을 남기고
 *   테스트가 신호 파일을 만들 때까지(상한 있음) 기다리는 래퍼를 임시 fakebin에 둡니다.
 * 이 파일은 child_process를 쓰지 않습니다(S7). 프로세스 생존은 `process.kill(pid, 0)`(신호 0, 보내지 않음)으로만 봅니다.
 */
import { expect } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { APP_SETTINGS_FILE } from '../../src/main/appSettings'
import { labelPrefix } from '../../src/main/vanishing'
import { pidAlive } from '../../test/helpers/sandbox'
import { assertBeforeLaunch, assertInApp, closeApp, e2eEnv, hasExited, launchApp, readCalls } from './app'
import type { LaunchOptions } from './app'
import { dialogCalls, expectNoUnexpectedDialogs, installDialogStub } from './dialogStub'
import type { DialogCall } from './dialogStub'
import type { TempApp } from './tempApp'

/** sandbox launchd 라벨 접두사(com.jazzdev.jazz.) */
export const P = labelPrefix('jazzdev')
export const SLOW_MARK = 'slow-osascript-begin'

export const scriptsDir = (tmp: TempApp): string => join(tmp.devHome, 'scripts')
export const agentsDir = (tmp: TempApp): string => join(tmp.devHome, 'Library', 'LaunchAgents')
export const backupsDir = (tmp: TempApp): string => join(tmp.devHome, 'userData', 'backups')
export const jazzLog = (tmp: TempApp): string => join(scriptsDir(tmp), 'jazz.log')
export const stateDir = (tmp: TempApp): string => join(scriptsDir(tmp), 'state')

const plist = (label: string, script: string, verb: string, id: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>Label</key><string>${label}</string><key>ProgramArguments</key><array><string>/bin/bash</string><string>${script}</string><string>${verb}</string><string>${id}</string></array></dict></plist>\n`

function writeAgent(tmp: TempApp, label: string, script: string, verb: string, id: string): void {
  mkdirSync(agentsDir(tmp), { recursive: true })
  writeFileSync(join(agentsDir(tmp), `${label}.plist`), plist(label, script, verb, id))
}

/** 복사본 픽스처: 다른 임시 폴더의 jazz.sh를 실행하는 morning.start 예약. 그 폴더(live)를 돌려줌 */
export function copyLocation(tmp: TempApp): string {
  const other = join(tmp.root, 'other', 'scripts')
  mkdirSync(other, { recursive: true })
  writeFileSync(join(other, 'jazz.sh'), '#!/bin/bash\nexit 0\n')
  writeAgent(tmp, `${P}morning.start`, join(other, 'jazz.sh'), 'start', 'morning')
  return other
}

/** 적용된 상태 픽스처: 예제 알람 2개(morning·sleep)의 start·stop 예약이 이 sandbox의 jazz.sh를 실행 */
export function registerExample(tmp: TempApp): void {
  const sh = join(scriptsDir(tmp), 'jazz.sh')
  for (const id of ['morning', 'sleep']) {
    writeAgent(tmp, `${P}${id}.start`, sh, 'start', id)
    writeAgent(tmp, `${P}${id}.stop`, sh, 'stop', id)
  }
}

/** broken 배너 픽스처 */
export function markBroken(tmp: TempApp, labels: string[]): void {
  mkdirSync(stateDir(tmp), { recursive: true })
  writeFileSync(join(stateDir(tmp), 'launchd_broken.json'), `${JSON.stringify(labels)}\n`)
}

/** 앱 설정 픽스처(userData는 앱이 setPath로 쓰는 <devHome>/userData) */
export function writeAppSettings(tmp: TempApp, s: { trayOnly?: boolean; showTimeInTray?: boolean }): void {
  const dir = join(tmp.devHome, 'userData')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, APP_SETTINGS_FILE), `${JSON.stringify(s)}\n`)
}

/** 붙잡힌 osascript를 풀어 주는 신호 파일(임시 앱 루트 바로 아래) */
export const OSASCRIPT_RELEASE = '.e2e-osascript-release'

/**
 * 임시 fakebin의 osascript를 "표식을 남기고, 테스트가 신호 파일을 만들 때까지 기다린 뒤 원래 가짜로" 바꿈
 * (관리자 암호 창 대기 흉내). 고정 시간으로 자면 테스트가 확인하기 전에 풀릴 수 있어(레이스) 신호로 풉니다.
 * 신호가 끝내 오지 않아도 `maxSec` 뒤에는 풀려 프로세스가 남지 않습니다. 풀기: `releaseOsascript(tmp)`.
 */
export function gateOsascript(tmp: TempApp, maxSec = 120): void {
  const real = join(tmp.fakebin, 'osascript.real')
  copyFileSync(join(tmp.fakebin, 'osascript'), real)
  chmodSync(real, 0o755)
  const w = join(tmp.fakebin, 'osascript')
  writeFileSync(
    w,
    [
      '#!/bin/bash',
      '# E2E 전용(M6 P2): 관리자 암호 창 대기를 흉내 냄. 기록 위치는 다른 가짜 명령과 같음',
      'here=$(cd "$(dirname "$0")" && pwd)',
      'log="${JAZZ_FAKE_LOG:-$here/../../.dev-home/calls.log}"',
      `gate="$here/../../${OSASCRIPT_RELEASE}"`,
      'mkdir -p "$(dirname "$log")"',
      `printf '${SLOW_MARK}\\n' >> "$log"`,
      `for _ in $(seq 1 ${maxSec * 5}); do [ -e "$gate" ] && break; sleep 0.2; done`,
      'exec "$here/osascript.real" "$@"',
      '',
    ].join('\n'),
  )
  chmodSync(w, 0o755)
}

/** gateOsascript로 붙잡은 osascript를 풂 */
export function releaseOsascript(tmp: TempApp): void {
  writeFileSync(join(tmp.root, OSASCRIPT_RELEASE), '')
}

/** 설정 서버가 바꾸는 호출(상태 읽기 launchctl print·list, pmset -g 제외) */
export function changingCalls(tmp: TempApp): string[] {
  return readCalls(tmp).filter((l) => !/^(launchctl (print|list)|pmset -g) /.test(l))
}

export function listBackups(tmp: TempApp): string[] {
  return existsSync(backupsDir(tmp)) ? readdirSync(backupsDir(tmp)) : []
}

export function readText(p: string): string {
  return existsSync(p) ? readFileSync(p, 'utf8') : ''
}

export { pidAlive }

/** 포스터의 "적용" 버튼(예전 "저장하고 적용", #65-D6). 설정 패널의 "저장(초안)"·"변경 되돌리기"와 겹치지 않게 정확히 */
export const applyButton = (win: Page) => win.getByRole('button', { name: '적용', exact: true })
/** 포스터 제목(선택한 알람 = 처음엔 첫 알람)의 이름 입력 (#65-D7) */
export const nameInput = (win: Page) => win.getByLabel('알람 이름', { exact: true })

/** 첫 창을 받고 폼이 준비될 때까지(사이드카 ready → 설정 불러옴 → 적용 버튼 켜짐) 기다림 */
export async function openForm(app: ElectronApplication): Promise<Page> {
  const win = await app.firstWindow()
  await expect(win).toHaveTitle('Autoplay Jazz')
  await expect(applyButton(win)).toBeEnabled({ timeout: 45_000 })
  return win
}

/** 설정 패널(#65-D2) 열기·닫기. 알람 목록·추가·되돌리기·미리 깨우기·저장(초안)은 패널 안에 있습니다 */
export async function openSettings(win: Page): Promise<void> {
  await win.getByRole('button', { name: 'Settings · 설정' }).click()
  await expect(win.getByRole('dialog', { name: 'Settings · 설정' })).toBeVisible()
}
export async function closeSettings(win: Page): Promise<void> {
  await win.keyboard.press('Escape')
  await expect(win.getByRole('dialog')).toHaveCount(0)
}
/** 패널을 열어 "변경 되돌리기"를 누르고 닫음 */
export async function revertDraft(win: Page): Promise<void> {
  await openSettings(win)
  await win.getByRole('button', { name: '변경 되돌리기' }).click()
  await closeSettings(win)
}

/** 폼 상태 표시 3개(초안·적용 상태·적용됨 다음 알람) */
export const draftTags = (win: Page) => win.locator('.draft-status .tag')
export const banner = (win: Page, title: string) => win.locator('section.banner', { has: win.locator('strong', { hasText: title }) })
export const outcome = (win: Page) => win.locator('section.outcome')

/** renderer → main IPC가 앞서 보낸 것까지 처리됐음을 보장(invoke는 같은 창에서 순서대로 처리) */
export async function ipcBarrier(win: Page): Promise<void> {
  // 창 안에서 실행(이 tsconfig에는 DOM 타입이 없어 globalThis로 접근)
  await win.evaluate(() => (globalThis as unknown as { jazz: { getVersion(): Promise<string> } }).jazz.getVersion())
}

/** n번째(1부터) 대화상자 호출까지 기다림 */
export async function waitDialogs(app: ElectronApplication, n: number, timeout = 30_000): Promise<DialogCall[]> {
  await expect.poll(async () => (await dialogCalls(app)).length, { timeout }).toBeGreaterThanOrEqual(n)
  return dialogCalls(app)
}

/**
 * 확인 대화상자 계약(dialogs.ts, S15·S17): 창에 붙은 `(win, opts)` 호출, 제목·버튼, 기본(Enter)·취소(Esc)가 모두 0번
 * (안전한 쪽), 예상한 응답으로 소비됨
 */
export function expectSafeDialog(c: DialogCall | undefined, title: string, buttons: string[]): void {
  expect(c).toBeDefined()
  expect(c?.api).toBe('showMessageBox')
  expect(c?.withWindow).toBe(true)
  expect(c?.title).toBe(title)
  expect(c?.buttons).toStrictEqual(buttons)
  expect(c?.defaultId).toBe(0)
  expect(c?.cancelId).toBe(0)
  expect(c?.unexpected).toBe(false)
}

/**
 * CSP 위반 수집: 콘솔의 CSP 메시지 + 창 안 `securitypolicyviolation` 이벤트.
 * - `watchCsp(win)`은 `app.firstWindow()` 직후에 부릅니다. 콘솔 수신은 바로 시작해 첫 로드 때의 위반도 잡습니다.
 * - 창 안 리스너는 문서가 다 뜬 뒤(`openForm` 뒤) `arm()`으로 겁니다. 로드 전에 걸면 문서가 바뀌며 사라지기 때문입니다.
 */
export function watchCsp(win: Page): { arm(): Promise<void>; read(): Promise<string[]> } {
  const consoleHits: string[] = []
  win.on('console', (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) consoleHits.push(m.text())
  })
  return {
    arm: async () => {
      await win.evaluate(() => {
        type Violation = { violatedDirective: string; blockedURI: string }
        const w = globalThis as unknown as {
          __cspViolations?: string[]
          document: { addEventListener(type: string, f: (e: Violation) => void): void }
        }
        w.__cspViolations = []
        w.document.addEventListener('securitypolicyviolation', (e) => w.__cspViolations?.push(`${e.violatedDirective} ${e.blockedURI}`))
      })
    },
    read: async () => [
      ...consoleHits,
      ...(await win.evaluate(() => (globalThis as unknown as { __cspViolations?: string[] }).__cspViolations ?? ['(리스너 없음: arm()을 부르지 않음)'])),
    ],
  }
}

/** 메뉴에서 id로 항목 찾기(하위 메뉴 포함) */
export function findItem<T extends { id: string; submenu?: readonly T[] }>(items: readonly T[], id: string): T | undefined {
  for (const i of items) {
    if (i.id === id) return i
    const s = i.submenu ? findItem(i.submenu, id) : undefined
    if (s) return s
  }
  return undefined
}

/**
 * 시나리오 공통 흐름: 시작 전 단언 → 실행 → 대화상자 스텁(창보다 먼저) → 앱 안 단언 → 본문
 * → (앱이 살아 있으면) 예상 밖 대화상자 0 → 종료(정상 종료여야 함). 임시 루트 정리는 fixture가 합니다.
 * 본문이 초안을 고쳤으면 끝나기 전에 되돌려야 합니다(아니면 종료 때 미저장 확인이 예상 밖으로 뜸).
 */
export async function withApp(
  tmp: TempApp,
  opts: LaunchOptions & { dialogs?: number[] },
  body: (app: ElectronApplication) => Promise<void>,
): Promise<void> {
  const launchOpts: LaunchOptions = opts.trayHook ? { trayHook: true } : {}
  const env = e2eEnv(tmp, launchOpts)
  assertBeforeLaunch(tmp, env, launchOpts)
  const app = await launchApp(tmp, env)
  let graceful: boolean | undefined
  try {
    await installDialogStub(app, opts.dialogs ?? [])
    await assertInApp(app, tmp, launchOpts)
    await body(app)
    if (!hasExited(app)) await expectNoUnexpectedDialogs(app)
  } finally {
    graceful = await closeApp(app)
  }
  expect(graceful).toBe(true)
}

/** jazz.sh 잠금 폴더(<state>/<id>.lock) 목록 */
export function locks(tmp: TempApp): string[] {
  return existsSync(stateDir(tmp)) ? readdirSync(stateDir(tmp)).filter((n) => n.endsWith('.lock')) : []
}
