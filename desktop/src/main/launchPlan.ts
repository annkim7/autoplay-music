/**
 * live 계열 사이드카 실행 계획 (ADR-0002 5절, 안전 규칙 S16). **순수 함수**입니다.
 *
 * - electron·`node:fs`를 import하지 않습니다. 파일 존재 확인(`exists`)과 realpath는 호출자(index.ts)가 넣습니다.
 *   테스트는 임시 폴더만 넣으므로 실제 `~/scripts`·LaunchAgents를 열거나 stat하지 않습니다(S1·S4).
 * - single·none: 판정한 `live.base`에 `jazz_settings.py`·`jazz.sh`가 있으면 요청한 모드 그대로 띄웁니다.
 * - **mixed(섞인 상태, 2026-12-08 결정)**: 설정을 화면에 보여 주기 위해 사이드카를 **읽기 전용**
 *   (`--live --readonly --base <기준 폴더>`)으로 띄웁니다. 사용자가 `live`를 골랐어도 `live-readonly`로 낮춥니다.
 *   그래서 사이드카(`--readonly`, 모든 POST 403)와 main 프록시(`live-readonly`는 모든 POST 거부)가 이중으로 막고,
 *   판정의 `applyBlocked`로 apply는 한 번 더 막힙니다.
 *   기준 폴더 규칙은 `pickMixedBase`를 보세요. `live.base`는 mixed에서 계속 비워 둡니다(실제 설치 위치가 아니므로).
 */
import { posix } from 'node:path'
import type { AppMode } from '../shared/schema'
import type { LiveLocation } from './liveLocation'
import { buildSidecarLaunch } from './safety'
import type { SidecarLaunch } from './safety'

/** 사이드카가 쓰는 설치본 파일. 앱은 이 파일들을 설치하거나 복사하지 않습니다. */
export const INSTALL_FILES = ['jazz_settings.py', 'jazz.sh'] as const

export interface LivePlanEnv {
  readonly packaged: boolean
  readonly lang: string
  /** 실제 사용자 홈(앱: 계정 정보, 테스트: 임시 폴더) */
  readonly home: string
  readonly user: string
  readonly exists: (p: string) => boolean
  /** `live.dirs`와 같은 방식의 정규화(앱: realpathNearest). `<home>/scripts` 우선 비교에 씁니다 */
  readonly realpath?: (p: string) => string
}

export interface LivePlan {
  readonly launch?: SidecarLaunch
  readonly live: LiveLocation
  /** 프록시·앱 상태에 쓰는 실제 모드. mixed면 `live-readonly` */
  readonly effectiveMode: AppMode
  /** SidecarManager에 넘길 기대 base(S16). single·none은 `live.base`, mixed는 고른 기준 폴더 */
  readonly expectedLiveBase?: string
  /** 요청한 모드에서 낮춘 이유(화면 표시용) */
  readonly modeNotice?: string
  /** 띄우지 않았을 때 이유(화면 표시용) */
  readonly notStarted?: string
}

const hasInstall = (dir: string, exists: (p: string) => boolean): boolean => INSTALL_FILES.every((f) => exists(posix.join(dir, f)))

/**
 * 섞인 상태에서 읽기 전용으로 띄울 기준 폴더 (결정적 규칙).
 * 1. `dirs` 중 `jazz_settings.py`·`jazz.sh`가 **둘 다** 있는 폴더만 후보
 * 2. 후보 중 realpath가 `<home>/scripts`의 realpath와 같은 폴더가 있으면 그 폴더 —`jazz_settings.py`의 `LIVE_DEFAULT`, 즉 정식 설치 위치
 * 3. 아니면 이름순 첫 번째(`dirs`는 `live_dirs()`처럼 정렬돼 있지만 여기서도 정렬)
 * 4. 후보가 없으면 undefined(띄우지 않음)
 */
export function pickMixedBase(
  dirs: readonly string[],
  opts: { home: string; exists: (p: string) => boolean; realpath?: (p: string) => string },
): string | undefined {
  const rp = opts.realpath ?? ((p: string) => p)
  const candidates = dirs.filter((d) => hasInstall(d, opts.exists)).sort()
  const preferred = rp(posix.join(opts.home, 'scripts'))
  // dirs가 이미 realpath라는 전제에 기대지 않도록 후보마다 같은 정규화를 거쳐 비교합니다. 돌려주는 값은 후보 원문
  // (사이드카 --base와 expectedLiveBase는 SidecarManager가 다시 realpath로 맞춰 비교).
  return candidates.find((d) => rp(d) === preferred) ?? candidates[0]
}

/** live 계열(`live`·`live-readonly`) 실행 계획 */
export function planLiveLaunch(mode: 'live' | 'live-readonly', live: LiveLocation, env: LivePlanEnv): LivePlan {
  const build = (m: 'live' | 'live-readonly', base: string): SidecarLaunch =>
    buildSidecarLaunch(m, { packaged: env.packaged, lang: env.lang, live: { liveBase: base, liveHome: env.home, liveUser: env.user } })

  if (live.kind === 'mixed') {
    const notice = mode === 'live' ? '알람 예약이 여러 폴더를 가리켜(섞인 상태) live 대신 읽기 전용(live-readonly)으로 낮췄습니다' : undefined
    const base = pickMixedBase(live.dirs, env)
    const common = { live, effectiveMode: 'live-readonly' as const, ...(notice ? { modeNotice: notice } : {}) }
    if (!base) {
      return {
        ...common,
        notStarted: `알람 예약이 가리키는 어느 폴더에도 ${INSTALL_FILES.join('·')}가 함께 있지 않아 설정 서버를 띄우지 않았습니다(섞인 상태). 앱은 파일을 설치하거나 복사하지 않습니다`,
      }
    }
    return { ...common, live: { ...live, shownBase: base }, launch: build('live-readonly', base), expectedLiveBase: base }
  }

  const base = live.base
  if (!base) return { live, effectiveMode: mode, notStarted: '설치 위치를 정하지 못해 설정 서버를 띄우지 않았습니다' }
  const missing = INSTALL_FILES.filter((f) => !env.exists(posix.join(base, f)))
  if (missing.length) {
    return { live, effectiveMode: mode, notStarted: `설치 위치에 ${missing.join(', ')}이(가) 없습니다. 앱은 파일을 설치하거나 복사하지 않습니다` }
  }
  return { live, effectiveMode: mode, launch: build(mode, base), expectedLiveBase: base }
}
