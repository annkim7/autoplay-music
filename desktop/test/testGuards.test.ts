/**
 * M6 P1 (#57): 테스트 중 live 경로 가드(결정 2)와 E2E 전용 Tray 훅(D3). src/main/testGuards.ts는 순수 함수입니다.
 * 마지막 describe는 index.ts 원문을 읽어 배선 위치(조건 안에서만 훅을 걺, live 경로를 읽기 전에 확인)를 봅니다.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AppMode } from '../src/shared/schema'
import {
  assertLiveAllowed,
  createE2ETrayHook,
  E2E_TRAY_HOOK_ENV,
  E2E_TRAY_HOOK_GLOBAL,
  e2eTrayHookEnabled,
  guardModeForTest,
  liveBlockedForTest,
  TEST_RUN_ENV,
  testMarkers,
} from '../src/main/testGuards'
import type { TrayAction, TrayItem } from '../src/main/trayMenu'

const HOME = '/Users/someone'
/** 사람이 터미널에서 띄운 개발 실행: 테스트 표시 없음, HOME = 계정 홈 */
const humanEnv = { HOME, PATH: '/usr/bin:/bin' }

describe('testMarkers', () => {
  it('없으면 빈 배열, 빈 문자열은 표시가 아님', () => {
    expect(testMarkers({})).toStrictEqual([])
    expect(testMarkers({ [TEST_RUN_ENV]: '', VITEST: '', NODE_ENV: 'production' })).toStrictEqual([])
  })

  it('명시 표시와 러너 변수를 모두 찾음', () => {
    expect(
      testMarkers({ [TEST_RUN_ENV]: '1', VITEST: 'true', VITEST_WORKER_ID: '1', TEST_WORKER_INDEX: '0', NODE_ENV: 'test' }),
    ).toStrictEqual([TEST_RUN_ENV, 'VITEST', 'VITEST_WORKER_ID', 'TEST_WORKER_INDEX', 'NODE_ENV=test'])
  })
})

describe('결정 2: liveBlockedForTest', () => {
  const modes: AppMode[] = ['sandbox', 'live', 'live-readonly']

  it('패키징된 앱은 어떤 env여도 막지 않음(운영 동작 불변)', () => {
    for (const mode of modes) {
      const env = { [TEST_RUN_ENV]: '1', VITEST: 'true', HOME: '/tmp/x' }
      expect(liveBlockedForTest({ packaged: true, mode, env, accountHome: HOME })).toBeUndefined()
    }
  })

  it('sandbox는 실제 경로를 쓰지 않으므로 대상이 아님', () => {
    expect(liveBlockedForTest({ packaged: false, mode: 'sandbox', env: { [TEST_RUN_ENV]: '1' }, accountHome: HOME })).toBeUndefined()
  })

  it('패키징 전 live-readonly: 사람이 띄운 개발 실행은 허용', () => {
    expect(liveBlockedForTest({ packaged: false, mode: 'live-readonly', env: humanEnv, accountHome: HOME })).toBeUndefined()
    expect(liveBlockedForTest({ packaged: false, mode: 'live-readonly', env: { HOME: `${HOME}/` }, accountHome: HOME })).toBeUndefined()
  })

  it.each([TEST_RUN_ENV, 'VITEST', 'VITEST_WORKER_ID', 'TEST_WORKER_INDEX'])('패키징 전 live-readonly + %s → 막음', (k) => {
    const why = liveBlockedForTest({ packaged: false, mode: 'live-readonly', env: { ...humanEnv, [k]: '1' }, accountHome: HOME })
    expect(why).toContain(k)
    expect(why).toContain('sandbox')
  })

  it('패키징 전 live-readonly + NODE_ENV=test → 막음', () => {
    expect(liveBlockedForTest({ packaged: false, mode: 'live-readonly', env: { ...humanEnv, NODE_ENV: 'test' }, accountHome: HOME })).toContain(
      'NODE_ENV=test',
    )
  })

  it.each([
    ['임시 폴더', '/tmp/autoplay-jazz-e2e-x/home'],
    ['없음', undefined],
    ['빈 값', ''],
    ['상대경로', 'Users/someone'],
    ['접두사만 같음', `${HOME}-evil`],
  ])('패키징 전 live-readonly + HOME이 %s → 표시가 없어도 막음', (_, home) => {
    const env = home === undefined ? {} : { HOME: home }
    expect(liveBlockedForTest({ packaged: false, mode: 'live-readonly', env, accountHome: HOME })).toContain('HOME')
  })

  it('패키징 전 live(가상의 입력)도 같은 규칙', () => {
    expect(liveBlockedForTest({ packaged: false, mode: 'live', env: { ...humanEnv, [TEST_RUN_ENV]: '1' }, accountHome: HOME })).toBeDefined()
  })
})

describe('결정 2: guardModeForTest', () => {
  const ctxTest = { packaged: false, env: { ...humanEnv, [TEST_RUN_ENV]: '1' }, accountHome: HOME }

  it('막히면 sandbox로 강제하고 이유를 forced에 붙임(기존 forced 유지)', () => {
    const g = guardModeForTest({ mode: 'live-readonly' }, ctxTest)
    expect(g.mode).toBe('sandbox')
    expect(g.forced).toContain(TEST_RUN_ENV)
    const g2 = guardModeForTest({ mode: 'live-readonly', forced: '앞 이유' }, ctxTest)
    expect(g2.forced?.startsWith('앞 이유 / ')).toBe(true)
  })

  it('막히지 않으면 입력 그대로(패키징된 앱 live·live-readonly, 패키징 전 sandbox, 사람의 live-readonly)', () => {
    expect(guardModeForTest({ mode: 'live' }, { ...ctxTest, packaged: true })).toStrictEqual({ mode: 'live' })
    expect(guardModeForTest({ mode: 'live-readonly', forced: 'x' }, { ...ctxTest, packaged: true })).toStrictEqual({
      mode: 'live-readonly',
      forced: 'x',
    })
    expect(guardModeForTest({ mode: 'sandbox' }, ctxTest)).toStrictEqual({ mode: 'sandbox' })
    expect(guardModeForTest({ mode: 'live-readonly' }, { packaged: false, env: humanEnv, accountHome: HOME })).toStrictEqual({
      mode: 'live-readonly',
    })
  })
})

describe('결정 2: assertLiveAllowed', () => {
  it('막히면 던지고, 아니면 통과', () => {
    expect(() =>
      assertLiveAllowed({ packaged: false, mode: 'live-readonly', env: { ...humanEnv, VITEST: 'true' }, accountHome: HOME }),
    ).toThrow(/sandbox/)
    expect(() => assertLiveAllowed({ packaged: true, mode: 'live', env: { VITEST: 'true' }, accountHome: HOME })).not.toThrow()
    expect(() => assertLiveAllowed({ packaged: false, mode: 'live-readonly', env: humanEnv, accountHome: HOME })).not.toThrow()
  })
})

describe('D3: e2eTrayHookEnabled (네 경우)', () => {
  const on = { [E2E_TRAY_HOOK_ENV]: '1' }

  it('패키징됨 → 꺼짐(플래그·sandbox여도)', () => {
    expect(e2eTrayHookEnabled({ packaged: true, mode: 'sandbox', env: on })).toBe(false)
    expect(e2eTrayHookEnabled({ packaged: true, mode: 'live', env: on })).toBe(false)
  })

  it('sandbox 아님 → 꺼짐', () => {
    expect(e2eTrayHookEnabled({ packaged: false, mode: 'live-readonly', env: on })).toBe(false)
    expect(e2eTrayHookEnabled({ packaged: false, mode: 'live', env: on })).toBe(false)
  })

  it('플래그 없음(또는 정확히 1이 아님) → 꺼짐', () => {
    for (const v of [undefined, '', '0', 'true', ' 1', '1 ']) {
      const env = v === undefined ? {} : { [E2E_TRAY_HOOK_ENV]: v }
      expect(e2eTrayHookEnabled({ packaged: false, mode: 'sandbox', env })).toBe(false)
    }
  })

  it('셋 다 맞을 때만 켜짐', () => {
    expect(e2eTrayHookEnabled({ packaged: false, mode: 'sandbox', env: on })).toBe(true)
  })
})

describe('D3: createE2ETrayHook', () => {
  const play = (id: string, enabled: boolean): TrayItem => ({ id: `play:${id}`, label: id, enabled, action: { kind: 'play', alarmId: id } })
  const menu = (opts: { parent: boolean; child: boolean; stop: boolean }): TrayItem[] => [
    { id: 'open', label: '설정 열기', enabled: true, action: { kind: 'open-settings' } },
    { id: 'play', label: '재생', enabled: opts.parent, type: 'submenu', submenu: [play('a', opts.child), play('b', opts.child)] },
    { id: 'stop', label: '정지', enabled: opts.stop, action: { kind: 'stop' } },
    { id: 'quit', label: '종료', enabled: true, action: { kind: 'quit' } },
  ]
  const target = (items: TrayItem[]) => {
    const calls: TrayAction[] = []
    return { calls, ctl: { items, onAction: (a: TrayAction) => void calls.push(a) } }
  }

  it('켜진 재생·정지만 onAction으로 넘김', () => {
    const t = target(menu({ parent: true, child: true, stop: true }))
    const hook = createE2ETrayHook(() => t.ctl)
    expect(hook.act({ kind: 'play', alarmId: 'b' })).toStrictEqual({ ok: true })
    expect(hook.act({ kind: 'stop' })).toStrictEqual({ ok: true })
    expect(t.calls).toStrictEqual([{ kind: 'play', alarmId: 'b' }, { kind: 'stop' }])
  })

  it('다른 동작·잘못된 값은 거부(호출 0)', () => {
    const t = target(menu({ parent: true, child: true, stop: true }))
    const hook = createE2ETrayHook(() => t.ctl)
    for (const raw of [{ kind: 'quit' }, { kind: 'open-settings' }, { kind: 'play' }, { kind: 'play', alarmId: 1 }, null, 'stop', undefined]) {
      expect(hook.act(raw).ok).toBe(false)
    }
    expect(hook.act({ kind: 'play', alarmId: 'zzz' })).toStrictEqual({ ok: false, reason: '메뉴에 켜진 항목이 없음' })
    expect(t.calls).toStrictEqual([])
  })

  it('꺼진 항목, 꺼진 부모의 하위 항목은 거부', () => {
    const t = target(menu({ parent: false, child: true, stop: false }))
    const hook = createE2ETrayHook(() => t.ctl)
    expect(hook.act({ kind: 'play', alarmId: 'a' }).ok).toBe(false)
    expect(hook.act({ kind: 'stop' }).ok).toBe(false)
    const t2 = target(menu({ parent: true, child: false, stop: true }))
    expect(createE2ETrayHook(() => t2.ctl).act({ kind: 'play', alarmId: 'a' }).ok).toBe(false)
    expect(t.calls).toStrictEqual([])
    expect(t2.calls).toStrictEqual([])
  })

  it('컨트롤러가 없으면 거부, menu()는 복사본', () => {
    expect(createE2ETrayHook(() => undefined).act({ kind: 'stop' })).toStrictEqual({ ok: false, reason: 'Tray 컨트롤러 없음' })
    expect(createE2ETrayHook(() => undefined).menu()).toStrictEqual([])
    const items = menu({ parent: true, child: true, stop: true })
    const got = createE2ETrayHook(() => target(items).ctl).menu()
    expect(got).toStrictEqual(items)
    expect(got).not.toBe(items)
  })
})

describe('index.ts 배선 (원문 확인)', () => {
  const src = readFileSync(join(__dirname, '../src/main/index.ts'), 'utf8')

  it('D3: 훅 전역은 e2eTrayHookEnabled 조건 블록 안에서 한 번만 걺', () => {
    const uses = src.split('E2E_TRAY_HOOK_GLOBAL').length - 1
    expect(uses).toBe(2) // import 1 + 대입 1
    expect(src).not.toContain(`'${E2E_TRAY_HOOK_GLOBAL}'`)
    const m = /if \(e2eTrayHookEnabled\(\{ packaged: app\.isPackaged, mode, env: process\.env \}\)\) \{\n([^}]*)\}/.exec(src)
    expect(m?.[1]).toContain('[E2E_TRAY_HOOK_GLOBAL] = createE2ETrayHook(')
    expect(src.split('createE2ETrayHook(').length - 1).toBe(1)
  })

  it('결정 2: 모드는 guardModeForTest를 거치고, live 계정 경로를 읽기 전에 assertLiveAllowed', () => {
    expect(src).toMatch(/const decision = guardModeForTest\(resolveMode\(/)
    const plan = src.slice(src.indexOf('function planLaunch('), src.indexOf('function createTrayView('))
    expect(plan.indexOf('assertLiveAllowed(')).toBeGreaterThan(-1)
    expect(plan.indexOf('assertLiveAllowed(')).toBeLessThan(plan.indexOf('readLaunchAgents('))
    const strict = src.lastIndexOf("readLaunchAgentsStrict(join(home, 'Library', 'LaunchAgents'))")
    expect(strict).toBeGreaterThan(-1)
    expect(src.lastIndexOf('assertLiveAllowed(', strict)).toBeGreaterThan(src.lastIndexOf('readLaunchAgents: () =>', strict))
  })
})
