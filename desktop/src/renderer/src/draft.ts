/**
 * 편집 폼의 초안 모델 (순수 함수, 테스트: test/draft.test.ts).
 *
 * - "초안" = 폼에서 고치는 중인 값. "저장(초안)"하면 `alarms.json`에만 들어가고 실제 예약은 그대로입니다.
 *   "저장하고 적용"해야 실제 예약(launchd·pmset)이 바뀝니다. 화면 문구도 이 둘을 구분합니다(`draftStatus`).
 * - 의미 검증(시간 형식·요일·볼륨 범위 등)은 서버가 합니다. 여기서는 입력을 모으고 바뀌었는지만 봅니다.
 * - 이 파일에는 복사본 확인 값(서버 409용 키)을 만드는 코드가 없습니다. 그 확인은 main의 네이티브 대화상자만 합니다(S15).
 */
import { NO_ALARMS_MESSAGE } from '../../shared/schema'
import type { AlarmInput, AlarmView, ConfigView } from '../../shared/schema'
import { WAIT_PHRASE } from '../../shared/tray'
import type { TrayStateView } from '../../shared/tray'
import type { SettingsDraftPayload } from '../../preload/api'

export interface DraftAlarm extends AlarmInput {
  /** 화면 목록용 키(서버에 보내지 않음) */
  readonly key: string
}

export interface Draft {
  readonly wake_lead_min: string
  readonly alarms: readonly DraftAlarm[]
  /** 원본에서 읽을 수 없어 폼에 넣지 못한 항목 수(저장하면 사라짐을 알림) */
  readonly skipped: number
}

export const DAYS = 'MTWRFSU'
export const MAX_ALARMS = 20

let seq = 0
const nextKey = (): string => `k${++seq}`

function fromView(a: AlarmView): DraftAlarm {
  return {
    key: nextKey(),
    id: a.id,
    name: a.name,
    enabled: a.enabled,
    start: a.start,
    end: a.end,
    days: a.days,
    query: a.query,
    volume: a.volume,
    wake: a.wake,
  }
}

export function draftFromConfig(c: Pick<ConfigView, 'wake_lead_min' | 'alarms'>): Draft {
  return {
    wake_lead_min: c.wake_lead_min,
    alarms: c.alarms.filter((a) => !a.malformed).map(fromView),
    skipped: c.alarms.filter((a) => a.malformed).length,
  }
}

/** 새 알람: id는 비워 두면 서버가 붙입니다 */
export function newAlarm(): DraftAlarm {
  return { key: nextKey(), id: '', name: '새 알람', enabled: true, start: '07:00', end: '', days: 'MTWRF', query: 'jazz playlist', volume: '', wake: false }
}

function alarmInput(a: DraftAlarm): AlarmInput {
  return { id: a.id, name: a.name, enabled: a.enabled, start: a.start, end: a.end, days: a.days, query: a.query, volume: a.volume, wake: a.wake }
}

/** main에 보낼 값 (화면용 key 제외) */
export function toPayload(d: Draft): SettingsDraftPayload {
  return { wake_lead_min: d.wake_lead_min.trim(), alarms: d.alarms.map(alarmInput) }
}

export function toAlarmInput(a: DraftAlarm): AlarmInput {
  return alarmInput(a)
}

/** 초안이 기준(마지막으로 불러온 저장값)과 다른지 */
export function isDirty(d: Draft | undefined, baseline: Draft | undefined): boolean {
  if (!d || !baseline) return false
  return JSON.stringify(toPayload(d)) !== JSON.stringify(toPayload(baseline))
}

/** 화면이 처리 중인 쓰기 동작(App.tsx `working`) */
export type WorkingOp = 'save' | 'apply' | 'test' | 'stop'

/**
 * 저장(초안)·저장하고 적용을 처리 중인지. 이때 폼 값은 이미 main에 보냈으므로 "저장하지 않은 초안"이 아닙니다.
 * 재생 테스트·재생 정지는 초안을 저장하지 않으므로 여기에 넣지 않습니다.
 */
export function isStoring(op: WorkingOp | undefined): boolean {
  return op === 'save' || op === 'apply'
}

/**
 * main에 알릴 미저장 여부(`setDraftDirty`, 종료·창 닫기 확인용).
 * 저장·적용 처리 중에는 false — 그래야 종료할 때 "저장하지 않은 변경" 대신 "적용 중" 확인이 뜹니다(#60 실기기 10단계).
 * 처리가 끝나면 실제 값으로 돌아갑니다(성공: 새 기준값이라 false, 실패·취소: 초안이 남아 true).
 * 재생 테스트·정지 중에는 실제 값 그대로입니다(초안은 여전히 저장되지 않았음).
 */
export function reportedDirty(dirty: boolean, op: WorkingOp | undefined): boolean {
  return dirty && !isStoring(op)
}

/** 편집 입력 잠금: 읽기 전용 모드이거나, 어떤 쓰기 동작이든 처리 중이면(처리 중에 고친 값이 사라지지 않게) */
export function editorLocked(readOnlyMode: boolean, op: WorkingOp | undefined): boolean {
  return readOnlyMode || op !== undefined
}

export function toggleDay(days: string, c: string): string {
  const set = new Set(days.split(''))
  if (set.has(c)) set.delete(c)
  else set.add(c)
  return DAYS.split('')
    .filter((x) => set.has(x))
    .join('')
}

/**
 * 저장(초안)·저장하고 적용을 막는 이유(Q-M5-5 → 가). 알람이 0개면 main 검증과 같은 문장을 버튼 옆에 보여 줍니다.
 * 재생 테스트·재생 정지 버튼에는 쓰지 않습니다(알람 수와 무관). main 검증은 그대로 둡니다(이중).
 */
export function emptyDraftReason(d: Pick<Draft, 'alarms'> | undefined): string | undefined {
  return d && d.alarms.length === 0 ? NO_ALARMS_MESSAGE : undefined
}

/** Tray와 같은 기준(등록된 예약)의 다음 알람 문구. 폼의 "초안"과 구분해 "적용됨:"으로 시작합니다 */
export function appliedNextText(t: Pick<TrayStateView, 'nextAlarm'> | undefined): string {
  if (!t) return '적용됨: 불러오는 중'
  return t.nextAlarm ? `적용됨: ${t.nextAlarm}` : '적용됨: 다음 알람 없음'
}

/** 설정 창의 Tray 대기 줄. 메뉴 막대와 같은 문구표(`WAIT_PHRASE`), 이유가 없으면 unknown */
export function pendingText(t: Pick<TrayStateView, 'pending' | 'pendingReason'>): string {
  const what = t.pending.map((a) => (a.kind === 'play' ? `재생 ${a.label}` : '정지')).join(', ')
  return `메뉴 막대 동작 대기 중(${WAIT_PHRASE[t.pendingReason ?? 'unknown']}): ${what}`
}

/** 저장·적용 처리 중 초안 배지 문구 */
export const DRAFT_STORING = '초안: 저장·적용 처리 중…'

export interface DraftStatus {
  /** 폼 제목 옆: 초안 상태 */
  readonly draft: string
  /** 저장된 설정이 실제 예약에 적용됐는지 */
  readonly applied: string
  readonly appliedOk: boolean
}

/**
 * "초안"과 "적용됨" 문구 구분 (decisions.md M4 완료 조건).
 * - 초안: 폼에 저장하지 않은 변경이 있는지
 * - 적용: 저장된 설정(alarms.json)이 실제 예약과 같은지(서버의 dirty)
 * - `storing`(저장·적용 처리 중)이면 초안 문구는 "처리 중"입니다(`isStoring`). 기본값 false라 기존 호출은 그대로입니다.
 */
export function draftStatus(dirtyDraft: boolean, cfg: Pick<ConfigView, 'dirty'> | undefined, storing = false): DraftStatus {
  const draft = storing ? DRAFT_STORING : dirtyDraft ? '초안: 저장하지 않은 변경이 있습니다' : '초안: 저장된 설정과 같습니다'
  if (!cfg) return { draft, applied: '적용 상태: 알 수 없음', appliedOk: false }
  return cfg.dirty
    ? { draft, applied: '적용 안 됨: 저장된 설정이 아직 실제 예약에 적용되지 않았습니다', appliedOk: false }
    : { draft, applied: '적용됨: 저장된 설정이 실제 예약과 같습니다', appliedOk: true }
}
