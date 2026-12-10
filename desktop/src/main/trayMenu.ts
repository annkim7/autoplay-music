/**
 * Tray 메뉴 템플릿 (ADR-0003 1·3절, M5). 순수 함수: electron을 import하지 않고 데이터만 돌려줍니다.
 * Electron 메뉴로 바꾸는 얇은 어댑터는 trayElectron.ts, 동작 처리는 trayController.ts입니다.
 *
 * - "다음 알람"은 **적용된 값**(등록된 예약, Q-M5-1 B) 기준입니다. 문구 끝에 "(적용됨)"을 붙여 폼의 "초안"과 구분합니다.
 *   등록된 예약을 아직 한 번도 받지 못했으면 "다음 알람: 불러오는 중", 받았는데 없으면 "적용된 알람 없음".
 * - dirty: "⚠ 미적용 변경 있음"(정보 항목). broken: id마다 "⚠ 예약 누락: <id>", 누르면 설정 창 열기.
 * - `live-readonly`: 재생·정지 모두 비활성 + 이유 항목(S19, ADR-0003 1절). spawnChild의 jazz.sh 거부와 별개입니다.
 * - 사이드카 미준비: 재생(`POST /api/test`)만 비활성. 정지는 켜 두지만 ①(`/api/stop`)은 실패하고 ②만 동작합니다.
 * - 재생할 알람이 0개면 "지금 재생"을 비활성(Q-M5-5 → 가와 같은 방향: 할 수 없는 동작은 끔).
 * - 적용 중(쓰기 세션)에도 재생·정지는 누를 수 있고(Q-M5-4 → 나), 대기 중인 동작은 대기 이유 머리 줄
 *   ("⏳ 적용이 끝나면 실행됩니다" 등, shared/tray.ts `WAIT_PHRASE`) 아래에 보여 줍니다.
 * - 동작이 끝나면 "✓ HH:MM 정지 실행됨" 같은 결과(실패는 ⚠)를 보여 줍니다.
 * - 등록된 시작 예약이 없으면(받은 뒤) "적용된 알람 없음"만 보이고 dirty 경고는 숨깁니다.
 * 문구는 test/trayMenu.test.ts 스냅샷이 고정합니다.
 */
import { WAIT_PHRASE } from '../shared/tray'
import type { PendingTrayAction, WaitReason } from '../shared/tray'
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
  /** 등록된 예약을 아직 한 번도 받지 못함(기본 false = 받았음) */
  readonly loading?: boolean
  /** 저장했지만 아직 적용하지 않은 변경 (`/api/config`의 dirty) */
  readonly dirty: boolean
  /** `/api/config`의 launchd_broken */
  readonly launchdBroken: readonly string[]
  /** "지금 재생" 하위 메뉴에 보일 알람 */
  readonly playable: readonly TrayPlayable[]
  /**
   * 등록된 시작 예약(`<PREFIX><id>.start`)이 하나 이상 있는지. false이고 loading이 아니면 "적용된 알람 없음"이
   * 이미 같은 뜻이라 dirty 경고를 따로 보이지 않습니다(M5 3단계 a). 생략하면 `next !== null`로 봅니다.
   */
  readonly hasApplied?: boolean
  /** 쓰기 세션·앞선 동작이 끝나기를 기다리는 동작 */
  readonly pending?: readonly PendingTrayAction[]
  /** 대기 이유(하나). 생략하면 unknown */
  readonly pendingReason?: WaitReason
  /** 마지막 동작 실패 알림(⚠) */
  readonly notice?: string
  /** 마지막 동작 실행됨(✓). 예: "19:48 정지 실행됨" */
  readonly done?: string
}

export const TRAY_TEXT = {
  nextPrefix: '다음 알람: ',
  appliedSuffix: ' (적용됨)',
  loading: '다음 알람: 불러오는 중',
  noApplied: '적용된 알람 없음',
  dirty: '⚠ 미적용 변경 있음',
  brokenPrefix: '⚠ 예약 누락: ',
  play: '▶ 지금 재생',
  stop: '■ 정지',
  readonlyReason: '읽기 전용 모드라 재생·정지를 쓸 수 없음',
  sidecarReason: '설정 서버 준비 중이라 재생할 수 없음',
  pendingPrefix: '⏳ ',
  pendingPlay: '    ▶ 재생: ',
  pendingStop: '    ■ 정지',
  noticePrefix: '⚠ ',
  donePrefix: '✓ ',
  openSettings: '설정 열기',
  quit: '종료',
} as const

const sep = (id: string): TrayItem => ({ id, label: '', enabled: true, type: 'separator' })

export function buildTrayMenu(s: TrayState): TrayItem[] {
  const readOnly = s.mode === 'live-readonly'
  const playEnabled = !readOnly && s.sidecarReady && s.playable.length > 0
  const stopEnabled = !readOnly
  const items: TrayItem[] = []

  items.push({
    id: 'next-alarm',
    label: s.next
      ? `${TRAY_TEXT.nextPrefix}${formatNextAlarm(s.next)}${TRAY_TEXT.appliedSuffix}`
      : s.loading
        ? TRAY_TEXT.loading
        : TRAY_TEXT.noApplied,
    enabled: false,
  })
  // a: 등록된 시작 예약이 하나도 없으면 "적용된 알람 없음"이 이미 같은 뜻 → dirty 경고는 따로 보이지 않음.
  // 상태를 아직 못 받았으면(loading) 예전대로 보임.
  const noneApplied = !s.loading && !(s.hasApplied ?? s.next !== null)
  if (s.dirty && !noneApplied) items.push({ id: 'warn-dirty', label: TRAY_TEXT.dirty, enabled: false })
  for (const id of s.launchdBroken) {
    items.push({ id: `warn-broken:${id}`, label: `${TRAY_TEXT.brokenPrefix}${id}`, enabled: true, action: { kind: 'open-settings' } })
  }

  items.push(sep('sep-1'))
  items.push(
    s.playable.length === 0
      ? { id: 'play', label: TRAY_TEXT.play, enabled: false } // 빈 하위 메뉴 대신 비활성 항목
      : {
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
        },
  )
  items.push({ id: 'stop', label: TRAY_TEXT.stop, enabled: stopEnabled, action: { kind: 'stop' } })
  if (readOnly) items.push({ id: 'play-stop-reason', label: TRAY_TEXT.readonlyReason, enabled: false })
  else if (!s.sidecarReady) items.push({ id: 'play-reason', label: TRAY_TEXT.sidecarReason, enabled: false })

  const pending = readOnly ? [] : (s.pending ?? [])
  if (pending.length > 0) {
    // 대기 동작은 차례로 실행되므로 이유는 하나(지금 앞을 막고 있는 것)만 머리 줄에 보이고, 동작은 그 아래에 순서대로
    items.push({ id: 'pending', label: `${TRAY_TEXT.pendingPrefix}${WAIT_PHRASE[s.pendingReason ?? 'unknown']}`, enabled: false })
    pending.forEach((a, i) => {
      items.push({
        id: `pending:${i}`,
        label: a.kind === 'play' ? `${TRAY_TEXT.pendingPlay}${a.label}` : TRAY_TEXT.pendingStop,
        enabled: false,
      })
    })
  }
  if (s.notice) items.push({ id: 'notice', label: `${TRAY_TEXT.noticePrefix}${s.notice}`, enabled: false })
  else if (s.done) items.push({ id: 'done', label: `${TRAY_TEXT.donePrefix}${s.done}`, enabled: false })

  items.push(sep('sep-2'))
  items.push({ id: 'open-settings', label: TRAY_TEXT.openSettings, enabled: true, action: { kind: 'open-settings' } })
  items.push({ id: 'quit', label: TRAY_TEXT.quit, enabled: true, action: { kind: 'quit' } })
  return items
}
