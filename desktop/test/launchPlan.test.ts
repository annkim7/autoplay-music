/**
 * 섞인 상태(mixed) 처리 (2026-12-08 결정, 안전 규칙 S16·S19①): 읽기 전용으로 띄우고 적용·쓰기를 막음.
 * - 계획(launchPlan.ts)은 순수 함수: 가짜 홈 문자열이나 **임시 폴더**만 넣습니다.
 *   실제 `~/Library/LaunchAgents`·`~/scripts`는 열거나 stat하지 않습니다(S1·S4).
 * - 통합: 임시 폴더의 가짜 live 사이드카(핸드셰이크만 흉내, 실제 설치본·명령 실행 없음)를 SidecarManager로 띄움.
 */
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ApiProxy, POST_OPS } from '../src/main/apiProxy'
import type { PostOp } from '../src/main/apiProxy'
import { AppStateStore } from '../src/main/appState'
import { realpathNearest } from '../src/main/fsGuard'
import { INSTALL_FILES, pickMixedBase, planLiveLaunch } from '../src/main/launchPlan'
import type { LivePlanEnv } from '../src/main/launchPlan'
import type { LiveLocation } from '../src/main/liveLocation'
import { SidecarManager } from '../src/main/sidecarManager'
import { expectedHandshakeMode } from '../src/main/safety'
import type { ApiResult, ConfigView } from '../src/shared/schema'
import { tempRoot, waitFor } from './helpers/sandbox'

const lang = 'en_US.UTF-8'
const notReady = async (): Promise<ApiResult<ConfigView>> => ({ ok: false, error: { kind: 'not-ready', message: '' } })

function mixed(dirs: string[]): LiveLocation {
  return { kind: 'mixed', dirs: [...dirs].sort(), applyBlocked: true, notes: ['알람 예약이 여러 폴더의 jazz.sh를 실행합니다(섞인 상태)'] }
}

/** 임시 폴더에 가짜 설치본(빈 파일)을 만듭니다. files를 줄이면 일부만 */
function install(dir: string, files: readonly string[] = INSTALL_FILES): string {
  mkdirSync(dir, { recursive: true })
  for (const f of files) writeFileSync(join(dir, f), '')
  return dir
}

function env(home: string, over: Partial<LivePlanEnv> = {}): LivePlanEnv {
  return { packaged: true, lang, home, user: 'jazzdev', exists: (p) => existsSync(p), realpath: (p) => realpathNearest(p), ...over }
}

describe('launchPlan: 섞인 상태 → 읽기 전용으로 띄움', () => {
  it('mixed는 live를 요청해도 live-readonly 인자(--live --readonly --base <기준 폴더>)로 띄우고 모드를 낮춤', () => {
    const home = tempRoot('autoplay-jazz-plan-')
    const a = install(join(home, 'copy-a'))
    const s = install(join(home, 'scripts'))
    const plan = planLiveLaunch('live', mixed([a, s]), env(home))
    expect(plan.launch?.mode).toBe('live-readonly')
    expect(plan.launch?.args).toStrictEqual(['--live', '--readonly', '--base', s])
    expect(plan.effectiveMode).toBe('live-readonly')
    expect(plan.expectedLiveBase).toBe(s)
    expect(plan.modeNotice).toMatch(/섞인 상태.*읽기 전용/)
    expect(plan.notStarted).toBeUndefined()
    // 판정의 base(실제 설치 위치)는 계속 비워 두고, 보여 주는 기준 폴더만 따로
    expect(plan.live.base).toBeUndefined()
    expect(plan.live.shownBase).toBe(s)
    expect(plan.live.applyBlocked).toBe(true)
    // 핸드셰이크 기대값: mode live, readonly true
    expect(expectedHandshakeMode(plan.launch?.mode ?? 'live')).toStrictEqual({ mode: 'live', readonly: true })
    // 이미 live-readonly를 골랐으면 낮춘 알림은 없음
    const ro = planLiveLaunch('live-readonly', mixed([a, s]), env(home))
    expect(ro.launch?.args).toStrictEqual(['--live', '--readonly', '--base', s])
    expect(ro.modeNotice).toBeUndefined()
  })

  it('기준 폴더 규칙: 설치본이 있는 폴더만 → <home>/scripts(realpath) 우선 → 이름순 첫 번째', () => {
    const home = tempRoot('autoplay-jazz-pick-')
    const b = install(join(home, 'b-copy'))
    const c = install(join(home, 'c-copy'))
    const onlySh = install(join(home, 'a-only-sh'), ['jazz.sh']) // jazz_settings.py 없음 → 후보 아님
    const o = { home, exists: (p: string) => existsSync(p), realpath: (p: string) => realpathNearest(p) }
    expect(pickMixedBase([onlySh, b, c], o)).toBe(b) // 이름순 첫 번째(설치본 없는 a-only-sh는 건너뜀)

    // <home>/scripts가 링크여도 realpath로 비교해 우선 (dirs는 realpath를 거친 값)
    const real = install(join(home, 'z-real-scripts'))
    symlinkSync(real, join(home, 'scripts'))
    expect(pickMixedBase([b, c, real], o)).toBe(real)
    // dirs에 realpath가 아닌 원문(링크 경로)이 들어와도 후보마다 realpath로 비교해 우선 (전제에 기대지 않음)
    const link = join(home, 'scripts')
    expect(pickMixedBase([b, c, link], o)).toBe(link)
    // 정규화를 주입하지 않으면 문자열 그대로 비교: 링크 원문이 아니면 우선하지 않음
    expect(pickMixedBase([b, c, real], { home, exists: o.exists })).toBe(b)
    // <home>/scripts에 설치본이 없으면 우선하지 않음
    const home2 = tempRoot('autoplay-jazz-pick2-')
    const s2 = install(join(home2, 'scripts'), ['jazz.sh'])
    const y = install(join(home2, 'y'))
    expect(pickMixedBase([s2, y], { ...o, home: home2 })).toBe(y)
  })

  it('어느 폴더에도 jazz_settings.py가 없으면 띄우지 않고 이유를 남김 (모드는 낮춘 채)', () => {
    const home = tempRoot('autoplay-jazz-none-')
    const a = install(join(home, 'a'), ['jazz.sh'])
    const s = install(join(home, 'scripts'), ['jazz.sh'])
    const plan = planLiveLaunch('live', mixed([a, s]), env(home))
    expect(plan.launch).toBeUndefined()
    expect(plan.expectedLiveBase).toBeUndefined()
    expect(plan.effectiveMode).toBe('live-readonly')
    expect(plan.notStarted).toMatch(/jazz_settings\.py[\s\S]*띄우지 않았습니다/)
    expect(plan.live.shownBase).toBeUndefined()
  })

  it('single·none은 지금처럼: 요청 모드 그대로, 설치본이 없으면 띄우지 않음', () => {
    const home = tempRoot('autoplay-jazz-single-')
    const s = install(join(home, 'scripts'))
    const single: LiveLocation = { kind: 'single', base: s, dirs: [s], applyBlocked: false, notes: [] }
    const p = planLiveLaunch('live', single, env(home))
    expect(p.launch?.args).toStrictEqual(['--live', '--base', s])
    expect(p.effectiveMode).toBe('live')
    expect(p.expectedLiveBase).toBe(s)
    expect(p.modeNotice).toBeUndefined()
    const none: LiveLocation = { kind: 'none', base: join(home, 'missing'), dirs: [], applyBlocked: false, notes: [] }
    const q = planLiveLaunch('live-readonly', none, env(home))
    expect(q.launch).toBeUndefined()
    expect(q.notStarted).toMatch(/jazz_settings\.py, jazz\.sh/)
    // 패키징 전 live는 여전히 거부(S6) — mixed가 아니면 낮추지 않음
    expect(() => planLiveLaunch('live', single, env(home, { packaged: false }))).toThrow(/S6/)
    // mixed는 live-readonly로 띄우므로 패키징 전에도 계획 가능
    const t = install(join(home, 't'))
    expect(planLiveLaunch('live', mixed([s, t]), env(home, { packaged: false })).launch?.mode).toBe('live-readonly')
  })

  it('mixed에서는 apply를 포함한 모든 POST를 main 프록시가 거부 (사이드카에 닿지 않음), 적용 차단 이유도 유지', async () => {
    const home = tempRoot('autoplay-jazz-proxy-')
    const plan = planLiveLaunch('live', mixed([install(join(home, 'a')), install(join(home, 'scripts'))]), env(home))
    const store = new AppStateStore({ mode: plan.effectiveMode, live: plan.live, getConfig: notReady })
    let sent = 0
    let begun = 0
    const mgr = { connection: { port: 1 } as never, beginRequest: () => (begun++, () => {}) }
    const transport = async () => (sent++, { status: 200, body: '{"ok": true}' })
    const proxy = new ApiProxy({ mode: plan.effectiveMode, mgr, transport, applyBlockedReason: () => store.applyBlockedReason() })
    for (const op of Object.keys(POST_OPS) as PostOp[]) {
      const r = await proxy.post(op, { alarms: [] })
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.error.kind).toBe('readonly')
    }
    expect(sent).toBe(0)
    expect(begun).toBe(0)
    // 두 번째 겹: 모드가 live였더라도 apply는 섞인 상태 이유로 막힘
    expect(store.applyBlockedReason()).toMatch(/섞인 상태/)
    const asLive = new ApiProxy({ mode: 'live', mgr, transport, applyBlockedReason: () => store.applyBlockedReason() })
    const r = await asLive.post('apply', { alarms: [] })
    expect(r.ok === false && r.error.kind).toBe('blocked')
    expect(sent).toBe(0)
    // 앱 상태: 화면 모드는 live-readonly
    expect(store.view.mode).toBe('live-readonly')
  })
})

describe('launchPlan 통합: 섞인 상태의 가짜 live 사이드카 (임시 폴더)', () => {
  /** 핸드셰이크만 흉내. location.live는 섞인 두 폴더 목록(실제 사이드카의 live_dirs()처럼 정렬)을 보고합니다. */
  function fakeMixedSidecar(root: string, liveDirs: readonly string[]): string {
    const p = join(root, 'fake_mixed_sidecar.py')
    writeFileSync(
      p,
      [
        'import json, os, sys',
        'a = sys.argv[1:]',
        "base = os.path.realpath(a[a.index('--base') + 1])",
        `live = sorted(${JSON.stringify(liveDirs)})`,
        "hs = {'port': 40001, 'token': 'f' * 32, 'base': base, 'pid': os.getpid(),",
        "      'location': {'base': base, 'live': live, 'is_live': live == [base]}, 'mode': 'live', 'readonly': '--readonly' in a}",
        'sys.stdout.write(json.dumps(hs) + "\\n"); sys.stdout.flush()',
        'sys.stdin.read()',
        '',
      ].join('\n'),
    )
    return p
  }

  async function run(reported: (dirs: string[]) => string[]) {
    const home = tempRoot('autoplay-jazz-mixed-')
    const a = install(join(home, 'copy'))
    const s = install(join(home, 'scripts'))
    const plan = planLiveLaunch('live', mixed([a, s]), env(home, { packaged: false }))
    if (!plan.launch || !plan.expectedLiveBase) throw new Error('계획이 띄우지 않음')
    const mgr = new SidecarManager({
      launch: plan.launch,
      script: fakeMixedSidecar(home, reported(plan.live.dirs as string[])),
      expectedLiveBase: plan.expectedLiveBase,
      log: () => {},
    })
    const store = new AppStateStore({ mode: plan.effectiveMode, live: plan.live, getConfig: notReady })
    store.attach(mgr)
    mgr.start()
    await waitFor(() => mgr.status.state === 'ready' || mgr.status.state === 'failed')
    return { mgr, store, plan, s }
  }

  it('mixed: --readonly로 뜬 사이드카가 ready, 사이드카 location.live = main 판정이면 목록 불일치 없음', async () => {
    const { mgr, store, plan, s } = await run((d) => d)
    expect(plan.launch?.args).toStrictEqual(['--live', '--readonly', '--base', s])
    expect(mgr.status.state).toBe('ready')
    expect(mgr.connection?.location.live).toStrictEqual(plan.live.dirs)
    expect(mgr.connection?.location.is_live).toBe(false)
    expect(store.view.sidecar.state).toBe('ready')
    expect(store.view.live).toMatchObject({ kind: 'mixed', shownBase: s, applyBlocked: true })
    expect(store.view.live?.notes.join()).not.toMatch(/다릅니다/)
    await mgr.stop()
  }, 20_000)

  it('mixed: 사이드카가 본 목록이 main 판정과 다르면 불일치 메모를 붙임', async () => {
    const { mgr, store } = await run((d) => d.slice(0, 1))
    expect(mgr.status.state).toBe('ready')
    expect(store.view.live?.notes.join()).toMatch(/앱의 판정과 다릅니다/)
    await mgr.stop()
  }, 20_000)
})
