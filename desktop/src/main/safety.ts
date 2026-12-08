/**
 * 모드 판정과 사이드카 실행 인자 (안전 규칙 S5·S6, ADR-0002 2절·3절). 순수 함수만 둡니다.
 *
 * - electron을 import하지 않습니다. `app.isPackaged`·환경변수 값은 호출자(index.ts)가 넘깁니다.
 * - 파일시스템에 접근하지 않습니다. 경로는 문자열로만 정규화합니다.
 */
import { posix } from 'node:path'
import type { EnvContext, Mode } from './proc'

export const MODE_ENV = 'JAZZ_DESKTOP_MODE'

export interface ModeDecision {
  readonly mode: Mode
  /** 요청과 다른 모드로 정했을 때 그 이유(사람이 읽는 문장). 같으면 undefined */
  readonly forced?: string
}

/**
 * 모드 판정.
 * - 패키징 전(`!packaged`): 기본 `sandbox`(S5). 허용은 `sandbox`·`live-readonly` 둘뿐이고,
 *   `live`와 모르는 값은 모두 `sandbox`로 강제합니다(S6, fail-safe).
 * - 패키징 후: 기본 `live`. `live-readonly`는 그대로 허용. `sandbox`는 배포본에 fakebin·dev-home이 없으므로(S14)
 *   요청을 받아들이지 않고 `live-readonly`로 낮춥니다. 모르는 값도 `live-readonly`(쓰기 없는 쪽).
 */
export function resolveMode(input: { packaged: boolean; envMode: string | undefined }): ModeDecision {
  const raw = input.envMode?.trim() ?? ''
  if (!input.packaged) {
    if (raw === '' || raw === 'sandbox') return { mode: 'sandbox' }
    if (raw === 'live-readonly') return { mode: 'live-readonly' }
    return {
      mode: 'sandbox',
      forced: raw === 'live' ? '패키징 전에는 live를 쓸 수 없어 sandbox로 강제했습니다' : '알 수 없는 모드 값이라 sandbox로 강제했습니다',
    }
  }
  if (raw === '' || raw === 'live') return { mode: 'live' }
  if (raw === 'live-readonly') return { mode: 'live-readonly' }
  return {
    mode: 'live-readonly',
    forced: raw === 'sandbox' ? '배포 앱에는 sandbox 준비물이 없어 live-readonly로 낮췄습니다' : '알 수 없는 모드 값이라 live-readonly로 낮췄습니다',
  }
}

/** 절대경로를 문자열로만 정규화합니다(끝의 '/' 제거, '.'·'..' 접기). 링크는 풀지 않습니다. */
export function normalizeAbs(label: string, p: string): string {
  if (!posix.isAbsolute(p)) throw new Error(`${label}는 절대경로여야 합니다`)
  const n = posix.normalize(p)
  return n.length > 1 && n.endsWith('/') ? n.slice(0, -1) : n
}

export interface SandboxPaths {
  readonly devHome: string
  readonly fakebin: string
  /** 테스트 등에서 가짜 명령 기록 위치를 바꿀 때 */
  readonly fakeLog?: string
}

export interface LivePaths {
  /** 실제 설치 위치(--base). 앱에서는 M3의 liveLocation이 정함 */
  readonly liveBase: string
  readonly liveHome: string
  readonly liveUser: string
}

export interface SidecarLaunch {
  readonly mode: Mode
  /** sidecar.py 뒤에 붙는 인자 */
  readonly args: readonly string[]
  /** `--base` 값 (args 안의 값과 같은 문자열) */
  readonly base: string
  /** spawnChild에 넘길 env 재료 */
  readonly envCtx: EnvContext
}

/**
 * 모드별 사이드카 인자와 env 재료(ADR-0002 3절 표).
 *
 * sandbox: HOME과 `--base`를 **정규화한 dev-home 문자열 하나**에서 만듭니다(`<H>`와 `<H>/scripts`).
 * 사이드카 검사 3(옵션 B)은 `normpath(abspath(--base)) == normpath(abspath(HOME)) + "/scripts"`를
 * 정확한 문자열로 비교하므로, 한쪽만 realpath해 `/private` 접두가 붙거나 대소문자가 달라지면 종료 20이 됩니다.
 */
export function buildSidecarLaunch(
  mode: Mode,
  opts: { packaged: boolean; lang: string; sandbox?: SandboxPaths; live?: LivePaths },
): SidecarLaunch {
  if (mode === 'sandbox') {
    const s = opts.sandbox
    if (!s) throw new Error('sandbox에는 devHome·fakebin이 필요합니다')
    const home = normalizeAbs('devHome', s.devHome)
    if (home === '/') throw new Error('devHome이 / 입니다')
    const fakebin = normalizeAbs('fakebin', s.fakebin)
    const base = `${home}/scripts`
    const envCtx: EnvContext = {
      packaged: opts.packaged,
      lang: opts.lang,
      devHome: home,
      fakebin,
      ...(s.fakeLog === undefined ? {} : { fakeLog: normalizeAbs('fakeLog', s.fakeLog) }),
    }
    return { mode, args: ['--sandbox', '--fakebin', fakebin, '--base', base], base, envCtx }
  }
  if (mode === 'live' && !opts.packaged) throw new Error('live는 패키징된 앱에서만 허용됩니다 (S6)')
  const l = opts.live
  if (!l) throw new Error(`${mode}에는 liveBase·liveHome·liveUser가 필요합니다`)
  const base = normalizeAbs('liveBase', l.liveBase)
  const args = mode === 'live-readonly' ? ['--live', '--readonly', '--base', base] : ['--live', '--base', base]
  return {
    mode,
    args,
    base,
    envCtx: { packaged: opts.packaged, lang: opts.lang, liveHome: normalizeAbs('liveHome', l.liveHome), liveUser: l.liveUser },
  }
}

/** 핸드셰이크에서 기대하는 mode·readonly (live-readonly는 사이드카 입장에서 `--live --readonly`) */
export function expectedHandshakeMode(mode: Mode): { mode: 'sandbox' | 'live'; readonly: boolean } {
  if (mode === 'sandbox') return { mode: 'sandbox', readonly: false }
  return { mode: 'live', readonly: mode === 'live-readonly' }
}
