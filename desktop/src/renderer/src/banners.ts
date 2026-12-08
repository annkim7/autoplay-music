/**
 * 읽기 화면 배너 계산 (순수 함수, 테스트: test/schema.test.ts의 `banners (읽기 화면)`).
 * 앱 상태(main)와 설정(`/api/config`)에서 사람이 봐야 할 경고를 뽑습니다. 편집 기능은 없습니다(M4).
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

export function banners(app: AppStateView | undefined, cfg: ConfigView | undefined): Banner[] {
  const out: Banner[] = []
  if (app) {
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
        lines: [...app.live.notes, ...app.live.dirs.map((d) => `· ${d}`), '이 상태에서는 적용을 막습니다.'],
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
          ],
        })
    }
  }
  if (cfg) {
    if (!cfg.location.is_live) {
      out.push({
        id: 'copy',
        level: 'warn',
        title: '복사본에서 실행 중',
        lines: [`이 폴더: ${cfg.location.base}`, `지금 알람 예약이 실행하는 폴더: ${cfg.location.live.join(', ')}`, '적용하려면 확인이 필요합니다(M4).'],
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
