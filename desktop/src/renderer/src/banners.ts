/**
 * 화면 배너 계산 (순수 함수, 테스트: test/schema.test.ts의 `banners (읽기 화면)`, test/draft.test.ts의 진행 중 POST).
 * 앱 상태(main)와 설정(`/api/config`)에서 사람이 봐야 할 경고를 뽑습니다.
 */
import type { AppStateView, ConfigView } from '../../shared/schema'

export type BannerLevel = 'error' | 'warn' | 'info'

export interface Banner {
  readonly id: string
  readonly level: BannerLevel
  readonly title: string
  readonly lines: readonly string[]
}

const REASON_TEXT: Record<string, string> = {
  'old-install': '설치본이 구버전입니다(409 가드가 없는 v4.0 미만). 설치본을 업데이트하세요.',
  'safety-failed': 'sandbox 안전장치가 설정 서버 실행을 막았습니다(종료 20). 아래 원인을 확인하세요. dev-home이 준비되지 않았으면 `python3 dev/prepare_dev_home.py`를 실행하세요.',
  usage: '설정 서버 인자 오류입니다(종료 21, 앱의 버그).',
  'handshake-invalid': '설정 서버의 시작 응답 형식이 올바르지 않아 멈췄습니다.',
  'base-mismatch': '설정 서버의 폴더가 앱이 판정한 설치 위치와 달라 멈췄습니다(S16).',
  'crash-loop': '설정 서버가 5분 안에 5번 실패해 멈췄습니다.',
  'spawn-error': '설정 서버를 실행하지 못했습니다.',
}

export function sidecarBanner(app: AppStateView): Banner | undefined {
  const s = app.sidecar
  switch (s.state) {
    case 'ready':
      return undefined
    case 'failed':
      return {
        id: 'sidecar',
        level: 'error',
        title: '설정 서버 중지됨',
        lines: [(s.reason && REASON_TEXT[s.reason]) ?? s.message ?? '알 수 없는 이유', ...(s.stderrTail ?? [])],
      }
    case 'backoff':
      return {
        id: 'sidecar',
        level: 'warn',
        title: '설정 서버를 다시 띄우는 중',
        lines: [`${Math.round((s.retryInMs ?? 0) / 1000)}초 뒤 다시 시도합니다.`],
      }
    case 'not-started':
      return { id: 'sidecar', level: s.message ? 'error' : 'info', title: '설정 서버를 띄우지 않았습니다', lines: s.message ? [s.message] : [] }
    default:
      return { id: 'sidecar', level: 'info', title: '설정 서버 준비 중', lines: [] }
  }
}

/**
 * 섞인 상태 배너의 마지막 줄. 섞인 상태에서는 설정을 보여 주려고 사이드카를 **읽기 전용**으로 띄웁니다(2026-12-08 결정).
 * 띄운 경우(기준 폴더 있음)와 띄우지 못한 경우(어느 폴더에도 설치본 없음, 이유는 sidecar 배너)를 구분합니다.
 */
function mixedLines(app: AppStateView): string[] {
  const live = app.live
  if (!live || live.kind !== 'mixed') return ['이 상태에서는 적용을 막습니다.']
  const state = app.sidecar.state
  if (!live.shownBase || state === 'not-started') {
    return ['설정 서버를 띄우지 않아 설정을 보여 줄 수 없습니다. 이 상태에서는 적용을 막습니다.']
  }
  const blocked = '보기만 가능하고 저장·적용·재생 테스트는 막혀 있습니다. 섞인 상태가 풀릴 때까지 적용을 막습니다.'
  if (state === 'ready') {
    return [`설정을 보여 주려고 설정 서버를 읽기 전용으로 띄웠습니다(기준 폴더: ${live.shownBase}).`, blocked]
  }
  if (state === 'failed' || state === 'stopped') {
    // 이유는 sidecar 배너가 보여 줍니다.
    return [`설정 서버를 읽기 전용으로 띄우려 했으나 멈춰 설정을 보여 줄 수 없습니다(기준 폴더: ${live.shownBase}).`, blocked]
  }
  // idle·starting·backoff·stopping: 아직(또는 다시) 띄우는 중
  return [`설정 서버를 읽기 전용으로 띄우는 중입니다(기준 폴더: ${live.shownBase}). 준비되면 설정을 보여 줍니다.`, blocked]
}

const OP_TEXT: Record<string, string> = { save: '저장', apply: '적용', test: '재생 테스트', stop: '재생 정지' }
/** 이보다 오래 걸리면 "대기 중" 배너를 띄웁니다(짧은 저장마다 깜박이지 않게) */
export const PENDING_BANNER_AFTER_MS = 3_000

/**
 * 진행 중인 POST 배너 (README "멈춘 POST와 암호 창 대기"). 시간 제한 없이 기다리므로 사람이 상황을 판단할 재료를 줍니다.
 * - 시작 뒤 ping이 살아 있음 → "응답 대기 중": 설정 서버는 살아 있고 요청이 끝나길 기다리는 중(예: 관리자 암호 창)
 * - 시작 뒤 ping 실패 → "응답 없음": 설정 서버가 멈췄을 수 있음
 * - 아직 ping 결과 없음 → 확인 중
 * 어느 경우에도 앱은 자동으로 끊지 않습니다(끊어도 서버 작업은 LOCK 안에서 계속됨). 종료하면 확인 후 강제 종료할 수 있습니다.
 */
export function pendingBanner(app: AppStateView, now: number): Banner | undefined {
  const p = app.pendingPost
  if (!p) return undefined
  const elapsed = Math.max(0, now - p.startedAt)
  if (elapsed < PENDING_BANNER_AFTER_MS) return undefined
  const sec = Math.floor(elapsed / 1000)
  const what = OP_TEXT[p.op] ?? p.op
  const tail = '앱은 자동으로 끊지 않습니다. 앱을 종료하면 기다릴지 강제 종료할지 묻습니다.'
  if (!p.lastPing) {
    return { id: 'pending', level: 'info', title: `${what} 진행 중 (${sec}초)`, lines: ['설정 서버가 살아 있는지 확인하는 중입니다.', tail] }
  }
  if (p.lastPing.alive) {
    return {
      id: 'pending',
      level: 'info',
      title: `${what} 응답 대기 중 (${sec}초)`,
      lines: ['설정 서버는 살아 있습니다. 관리자 암호 창이 떠 있으면 입력하거나 취소하세요.', tail],
    }
  }
  return {
    id: 'pending',
    level: 'error',
    title: `${what} 응답 없음 (${sec}초)`,
    lines: ['설정 서버가 상태 확인에도 응답하지 않습니다. 멈췄을 수 있습니다.', tail],
  }
}

export function banners(app: AppStateView | undefined, cfg: ConfigView | undefined, now: number = Date.now()): Banner[] {
  const out: Banner[] = []
  if (app) {
    const pb = pendingBanner(app, now)
    if (pb) out.push(pb)
    if (app.mode === 'live-readonly') {
      out.push({ id: 'readonly', level: 'info', title: '읽기 전용 (live-readonly)', lines: ['실제 설정을 보기만 합니다. 저장·적용·재생 테스트는 막혀 있습니다.'] })
    } else if (app.mode === 'sandbox') {
      out.push({ id: 'sandbox', level: 'info', title: '개발용 sandbox', lines: ['가짜 명령(fakebin)과 .dev-home만 씁니다. 실제 알람에는 영향이 없습니다.'] })
    }
    if (app.modeNotice) out.push({ id: 'mode-notice', level: 'warn', title: '모드를 바꿨습니다', lines: [app.modeNotice] })
    const sb = sidecarBanner(app)
    if (sb) out.push(sb)
    if (app.live && (app.live.kind === 'mixed' || app.live.applyBlocked)) {
      out.push({
        id: 'live-mixed',
        level: 'error',
        title: app.live.kind === 'mixed' ? '알람 예약이 여러 폴더를 가리킵니다 (섞인 상태)' : '설치 위치를 확정할 수 없습니다',
        lines: [...app.live.notes, ...app.live.dirs.map((d) => `· ${d}`), ...mixedLines(app)],
      })
    }
    const ia = app.interruptedApply
    if (ia) {
      if (ia.checking) out.push({ id: 'interrupted', level: 'warn', title: '적용 중 설정 서버가 멈췄습니다', lines: ['다시 뜬 뒤 상태를 확인하는 중입니다.'] })
      else if (ia.checkFailed) out.push({ id: 'interrupted', level: 'error', title: '적용 중 설정 서버가 멈췄습니다', lines: ['상태를 확인하지 못했습니다. 예약 상태를 직접 확인하세요.'] })
      else if (ia.dirty || (ia.launchd_broken?.length ?? 0) > 0)
        out.push({
          id: 'interrupted',
          level: 'error',
          title: '적용이 중단됐습니다',
          lines: [
            ...(ia.dirty ? ['저장된 설정과 실제 예약이 다를 수 있습니다.'] : []),
            ...(ia.launchd_broken?.length ? [`복구되지 않은 예약: ${ia.launchd_broken.join(', ')}`] : []),
            ...(app.lastBackup ? [`적용 전 백업: ${app.lastBackup} (폴더 안 README.txt의 안내대로 복구)`] : []),
          ],
        })
    }
  }
  if (cfg) {
    // 섞인 상태에서는 사이드카의 is_live가 항상 거짓(live != [base])이지만 "복사본" 확인 흐름이 아니라
    // 적용 자체를 막는 상황이므로, 복사본 배너 대신 위의 섞인 상태 배너로만 알립니다.
    if (!cfg.location.is_live && app?.live?.kind !== 'mixed') {
      out.push({
        id: 'copy',
        level: 'warn',
        title: '복사본에서 실행 중',
        lines: [`이 폴더: ${cfg.location.base}`, `지금 알람 예약이 실행하는 폴더: ${cfg.location.live.join(', ')}`, '"저장하고 적용"하면 경로를 보여 주는 확인 창이 한 번 더 뜹니다.'],
      })
    }
    if (cfg.warning) out.push({ id: 'warning', level: 'warn', title: '설정 파일 경고', lines: [cfg.warning] })
    if (cfg.dirty) out.push({ id: 'dirty', level: 'warn', title: '적용되지 않은 변경', lines: ['저장된 설정이 아직 실제 예약에 적용되지 않았습니다.'] })
    if (cfg.pmset_pending) out.push({ id: 'pmset', level: 'warn', title: 'Mac 깨우기(pmset) 미적용', lines: ['마지막 적용에서 pmset이 적용되지 않았습니다(암호 취소 등).'] })
    if (cfg.launchd_broken.length) {
      out.push({ id: 'broken', level: 'error', title: '등록되지 않은 예약', lines: [`롤백 재등록까지 실패한 예약: ${cfg.launchd_broken.join(', ')}`] })
    }
  }
  return out
}
