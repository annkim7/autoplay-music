/**
 * 테스트 중 실제 시스템 경로를 막는 가드와 E2E 전용 Tray 훅 (M6 P1, #57 결정 2·D3). **순수 함수**만 둡니다.
 *
 * - electron을 import하지 않습니다. `app.isPackaged`·env·계정 홈은 호출자(index.ts)가 넘깁니다(safety.ts와 같은 방식).
 *
 * ## live 가드 (결정 2, 2026-12-16 17:42)
 * live 계열(`live`·`live-readonly`)은 `userInfo().homedir`(passwd 값이라 HOME을 바꿔도 소용없음)로 실제
 * `~/Library/LaunchAgents`를 읽고 실제 `~/scripts`에서 사이드카를 띄웁니다(index.ts planLaunch·WriteFlow).
 * 테스트(Vitest·Playwright E2E) 중에는 이 경로가 돌면 안 됩니다. 판단 근거:
 * 1. **패키징된 앱은 대상이 아닙니다(운영 동작 불변).** 테스트는 패키징 전 앱만 돌립니다. Vitest는 소스를 직접 import하고,
 *    E2E는 `out/` + node_modules의 Electron을 띄우며, 패키징본은 Fuse(`EnableNodeCliInspectArguments: false`) 때문에
 *    Playwright로 띄울 수 없습니다. 그래서 `packaged`면 이 가드는 아무것도 하지 않습니다.
 * 2. 패키징 전에는 S5·S6에 따라 `live`가 이미 sandbox로 강제되고, 남는 것은 `live-readonly`뿐입니다. 이것만 막으면 됩니다.
 * 3. **테스트 표시가 있으면 막습니다.** 명시 표시 `JAZZ_TEST_RUN`(E2E 헬퍼·Vitest setup이 넣음)과 러너가 스스로 넣는
 *    변수(`VITEST`·`VITEST_WORKER_ID`·Playwright 워커의 `TEST_WORKER_INDEX`, `NODE_ENV=test`).
 * 4. **HOME이 계정 홈(passwd)과 다르면 막습니다.** Vitest setup과 E2E는 HOME을 임시 폴더로 바꾸므로, 테스트가 표시를
 *    빠뜨려도 걸립니다. 사람이 터미널에서 띄우는 개발용 `live-readonly`(HOME = 계정 홈)는 그대로 허용합니다.
 * 막히면 S6과 같은 fail-safe로 **sandbox로 강제**합니다(`guardModeForTest`). planLaunch의 live 분기도 한 번 더 확인합니다
 * (`assertLiveAllowed`).
 *
 * ## E2E Tray 훅 (D3, 2026-12-16 17:19)
 * 메뉴 막대 메뉴는 Playwright로 열 수 없어, 테스트가 main 프로세스 안에서 메뉴 클릭과 같은 동작을 부르게 하는 훅입니다.
 * 켜지는 조건은 **셋 다**: env 플래그 `JAZZ_E2E_TRAY_HOOK=1` **그리고** `packaged === false` **그리고** 실제 모드 `sandbox`.
 * 훅은 지금 그려진 메뉴에 **켜진 항목으로 있는** 재생·정지만 `onAction`으로 넘깁니다(꺼진 항목·다른 동작은 거부).
 */
import { posix } from 'node:path'
import type { AppMode } from '../shared/schema'
import type { TrayAction, TrayItem } from './trayMenu'

/** E2E 헬퍼·Vitest setup이 넣는 테스트 표시 */
export const TEST_RUN_ENV = 'JAZZ_TEST_RUN'
/** D3 훅 플래그. 값이 정확히 '1'일 때만 켜짐 */
export const E2E_TRAY_HOOK_ENV = 'JAZZ_E2E_TRAY_HOOK'
/** 훅을 거는 전역 이름(main 프로세스의 globalThis) */
export const E2E_TRAY_HOOK_GLOBAL = '__jazzE2ETray'

type Env = Readonly<Record<string, string | undefined>>

/** 켜져 있는 테스트 표시 이름들(없으면 빈 배열) */
export function testMarkers(env: Env): string[] {
  const found: string[] = []
  for (const k of [TEST_RUN_ENV, 'VITEST', 'VITEST_WORKER_ID', 'TEST_WORKER_INDEX']) {
    if ((env[k] ?? '') !== '') found.push(k)
  }
  if (env['NODE_ENV'] === 'test') found.push('NODE_ENV=test')
  return found
}

const trimSlash = (p: string): string => (p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p)

/**
 * live 계열을 테스트 중이라 막아야 하면 그 이유, 아니면 undefined.
 * `packaged`면 항상 undefined(운영 동작 불변). sandbox는 실제 경로를 쓰지 않으므로 대상이 아닙니다.
 */
export function liveBlockedForTest(input: { packaged: boolean; mode: AppMode; env: Env; accountHome: string }): string | undefined {
  if (input.packaged || input.mode === 'sandbox') return undefined
  const reasons = testMarkers(input.env)
  const home = input.env['HOME']
  if (home === undefined || home === '' || !posix.isAbsolute(home) || posix.normalize(trimSlash(home)) !== posix.normalize(trimSlash(input.accountHome))) {
    reasons.push('HOME이 계정 홈과 다름')
  }
  if (reasons.length === 0) return undefined
  return `테스트 실행으로 보여(${reasons.join(', ')}) ${input.mode} 대신 sandbox로 강제했습니다(실제 LaunchAgents·~/scripts 접근 금지)`
}

/** resolveMode 결과에 live 가드를 씌웁니다. 막히면 sandbox + forced 문장(S6 fail-safe와 같은 방향) */
export function guardModeForTest<D extends { readonly mode: AppMode; readonly forced?: string }>(
  decision: D,
  ctx: { packaged: boolean; env: Env; accountHome: string },
): { mode: AppMode; forced?: string } {
  const why = liveBlockedForTest({ ...ctx, mode: decision.mode })
  if (!why) return decision.forced ? { mode: decision.mode, forced: decision.forced } : { mode: decision.mode }
  return { mode: 'sandbox', forced: [decision.forced, why].filter(Boolean).join(' / ') }
}

/** planLaunch live 분기의 두 번째 확인. 실제 계정 경로를 읽기 **전에** 부릅니다. 막히면 던집니다 */
export function assertLiveAllowed(input: { packaged: boolean; mode: AppMode; env: Env; accountHome: string }): void {
  const why = liveBlockedForTest(input)
  if (why) throw new Error(why)
}

/** D3: 셋 다 맞을 때만 true. 플래그는 정확히 '1' */
export function e2eTrayHookEnabled(input: { packaged: boolean; mode: AppMode; env: Env }): boolean {
  return input.env[E2E_TRAY_HOOK_ENV] === '1' && input.packaged === false && input.mode === 'sandbox'
}

export interface TrayHookTarget {
  readonly items: readonly TrayItem[]
  onAction(a: TrayAction): void
}

export type TrayHookResult = { ok: true } | { ok: false; reason: string }

export interface E2ETrayHook {
  /** 지금 그려진 메뉴(구조 복사본) */
  menu(): TrayItem[]
  /** 재생·정지만. 지금 메뉴에 켜진 항목으로 있어야 실행(메뉴 클릭과 같은 조건) */
  act(a: unknown): TrayHookResult
}

const sameAction = (x: TrayAction | undefined, a: TrayAction): boolean =>
  x !== undefined && x.kind === a.kind && (a.kind !== 'play' || (x.kind === 'play' && x.alarmId === a.alarmId))

/** 켜진 항목으로 있는지. 하위 메뉴는 부모도 켜져 있어야 함(Electron에서 꺼진 부모의 하위 항목은 누를 수 없음) */
function findEnabled(items: readonly TrayItem[], a: TrayAction): boolean {
  return items.some((i) => i.enabled && (i.submenu ? findEnabled(i.submenu, a) : sameAction(i.action, a)))
}

/** 훅 객체를 만듭니다(전역에 거는 것은 index.ts가 조건을 확인한 뒤에만) */
export function createE2ETrayHook(target: () => TrayHookTarget | undefined): E2ETrayHook {
  return {
    menu: () => JSON.parse(JSON.stringify(target()?.items ?? [])) as TrayItem[],
    act: (raw) => {
      const ctl = target()
      if (!ctl) return { ok: false, reason: 'Tray 컨트롤러 없음' }
      const r = raw as { kind?: unknown; alarmId?: unknown } | null
      let a: TrayAction
      if (r?.kind === 'stop') a = { kind: 'stop' }
      else if (r?.kind === 'play' && typeof r.alarmId === 'string') a = { kind: 'play', alarmId: r.alarmId }
      else return { ok: false, reason: '재생·정지만 허용' }
      if (!findEnabled(ctl.items, a)) return { ok: false, reason: '메뉴에 켜진 항목이 없음' }
      ctl.onAction(a)
      return { ok: true }
    },
  }
}
