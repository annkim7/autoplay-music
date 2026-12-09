/**
 * Tray 메뉴 템플릿 (ADR-0003 1·3절, M5). 순수 함수: electron을 import하지 않고 데이터만 돌려줍니다.
 * Electron `Menu.buildFromTemplate`로 바꾸는 일과 `action` 처리는 Tray 연결 단계(결정 대기, #45)에서 합니다.
 *
 * - "다음 알람"은 **적용된 값** 기준입니다. 그래서 문구 끝에 "(적용됨)"을 붙여 폼의 "초안"과 구분합니다(ADR-0003 3절).
 *   `next`를 어떤 값으로 계산할지(적용된 값의 출처)는 호출자가 정합니다.
 * - dirty: "⚠ 미적용 변경 있음"(정보 항목). broken: id마다 "⚠ 예약 누락: <id>", 누르면 설정 창 열기.
 * - `live-readonly`: 재생·정지 모두 비활성 + 이유 항목(S19, ADR-0003 1절). spawnChild의 jazz.sh 거부와 별개입니다.
 * - 사이드카 미준비: 재생(`POST /api/test`)만 비활성. 정지 ②(`jazz.sh stop <id>`)는 사이드카 없이도 됩니다.
 * - 알람이 0개일 때 재생을 비활성으로 할지는 결정 대기라 여기서는 정하지 않습니다(빈 하위 메뉴).
 * 문구는 test/trayMenu.test.ts 스냅샷이 고정합니다.
 */
import { formatNextAlarm } from './nextAlarm'
import type { NextAlarm } from './nextAlarm'
import type { Mode } from './proc'

export type TrayAction =
  | { readonly kind: 'open-settings' }
  | { readonly kind: 'quit' }
  | { readonly kind: 'stop' }
  | { readonly kind: 'play'; readonly alarmId: string }

export interface TrayItem {
  readonly id: string
  readonly label: string
  readonly enabled: boolean
  readonly type?: 'normal' | 'separator' | 'submenu'
  readonly submenu?: readonly TrayItem[]
  readonly action?: TrayAction
}

export interface TrayPlayable {
  readonly id: string
  readonly name: string
}

export interface TrayState {
  readonly mode: Mode
  /** 사이드카가 ready (재생은 `POST /api/test`라 필요) */
  readonly sidecarReady: boolean
  /** 적용된 값으로 계산한 다음 알람. 없으면 null */
  readonly next: NextAlarm | null
  /** 저장했지만 아직 적용하지 않은 변경 (`/api/config`의 dirty) */
  readonly dirty: boolean
  /** `/api/config`의 launchd_broken */
  readonly launchdBroken: readonly string[]
  /** "지금 재생" 하위 메뉴에 보일 알람 */
  readonly playable: readonly TrayPlayable[]
}

export const TRAY_TEXT = {
  nextPrefix: '다음 알람: ',
  appliedSuffix: ' (적용됨)',
  noApplied: '적용된 알람 없음',
  dirty: '⚠ 미적용 변경 있음',
  brokenPrefix: '⚠ 예약 누락: ',
  play: '▶ 지금 재생',
  stop: '■ 정지',
  readonlyReason: '읽기 전용 모드라 재생·정지를 쓸 수 없음',
  sidecarReason: '설정 서버 준비 중이라 재생할 수 없음',
  openSettings: '설정 열기',
  quit: '종료',
} as const

const sep = (id: string): TrayItem => ({ id, label: '', enabled: true, type: 'separator' })

export function buildTrayMenu(s: TrayState): TrayItem[] {
  const readOnly = s.mode === 'live-readonly'
  const playEnabled = !readOnly && s.sidecarReady
  const stopEnabled = !readOnly
  const items: TrayItem[] = []

  items.push({
    id: 'next-alarm',
    label: s.next ? `${TRAY_TEXT.nextPrefix}${formatNextAlarm(s.next)}${TRAY_TEXT.appliedSuffix}` : TRAY_TEXT.noApplied,
    enabled: false,
  })
  if (s.dirty) items.push({ id: 'warn-dirty', label: TRAY_TEXT.dirty, enabled: false })
  for (const id of s.launchdBroken) {
    items.push({ id: `warn-broken:${id}`, label: `${TRAY_TEXT.brokenPrefix}${id}`, enabled: true, action: { kind: 'open-settings' } })
  }

  items.push(sep('sep-1'))
  items.push({
    id: 'play',
    label: TRAY_TEXT.play,
    enabled: playEnabled,
    type: 'submenu',
    submenu: s.playable.map((a) => ({
      id: `play:${a.id}`,
      label: a.name.trim() || a.id,
      enabled: playEnabled,
      action: { kind: 'play', alarmId: a.id } as const,
    })),
  })
  items.push({ id: 'stop', label: TRAY_TEXT.stop, enabled: stopEnabled, action: { kind: 'stop' } })
  if (readOnly) items.push({ id: 'play-stop-reason', label: TRAY_TEXT.readonlyReason, enabled: false })
  else if (!s.sidecarReady) items.push({ id: 'play-reason', label: TRAY_TEXT.sidecarReason, enabled: false })

  items.push(sep('sep-2'))
  items.push({ id: 'open-settings', label: TRAY_TEXT.openSettings, enabled: true, action: { kind: 'open-settings' } })
  items.push({ id: 'quit', label: TRAY_TEXT.quit, enabled: true, action: { kind: 'quit' } })
  return items
}
