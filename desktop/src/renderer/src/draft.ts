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

// ───────────────────────── 포스터 화면 계산 (#65, 최종 디자인 P8·P10) ─────────────────────────
// 화면에 보이는 계산은 모두 여기 순수 함수로 두고 test/draft.test.ts에서 검사합니다. 시각은 모두 로컬 벽시계 분입니다.

const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/
const DAY_MIN = 1440

/** `HH:MM` → 0~1439분. 형식이 아니면 null */
export function parseHHMM(s: string): number | null {
  const m = HHMM_RE.exec(s)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

/** 분 → `HH:MM` (24시간을 넘거나 음수면 돌림) */
export function formatHHMM(min: number): string {
  const m = ((Math.round(min) % DAY_MIN) + DAY_MIN) % DAY_MIN
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

/** 디자인의 작은 시각 표기: 콜론 양옆에 공백 (`07 : 55`). 큰 숫자(08:00)는 공백 없이 그대로 씁니다 */
export function spacedTime(hhmm: string): string {
  return hhmm.replace(':', ' : ')
}

/** ± 버튼 한 번에 바뀌는 분 */
export const TIME_STEP_MIN = 5

/** 시각을 deltaMin만큼 옮김. 24시간을 넘으면 돌고(`23:55`+5 → `00:00`), 형식이 아니면 그대로 둡니다 */
export function shiftTime(hhmm: string, deltaMin: number): string {
  const m = parseHHMM(hhmm)
  return m === null ? hhmm : formatHHMM(m + deltaMin)
}

/** 끝 시각이 빈 알람에서 end의 + 버튼을 누르면 넣을 값: 시작 + 30분 */
export function defaultEnd(start: string): string {
  return shiftTime(start, 30)
}

/** 재생 길이(분). 끝이 시작보다 이르거나 같으면 다음 날 끝(+1440, README "다음 날 종료"). 끝이 비었거나 형식이 아니면 null */
export function durationMin(start: string, end: string): number | null {
  const s = parseHHMM(start)
  const e = parseHHMM(end)
  if (s === null || e === null) return null
  const d = e - s
  return d > 0 ? d : d + DAY_MIN
}

const ONES = ['ZERO', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE', 'TEN', 'ELEVEN', 'TWELVE', 'THIRTEEN', 'FOURTEEN', 'FIFTEEN', 'SIXTEEN', 'SEVENTEEN', 'EIGHTEEN', 'NINETEEN']
const TENS = ['', '', 'TWENTY', 'THIRTY', 'FORTY', 'FIFTY']

/** 0~59 → 영어 대문자 (`TWENTY-FIVE`) */
export function numberWord(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 59) return String(n)
  if (n < 20) return ONES[n] ?? String(n)
  const t = TENS[Math.floor(n / 10)] ?? ''
  return n % 10 === 0 ? t : `${t}-${ONES[n % 10] ?? ''}`
}

/** 길이 문구: 30 → `THIRTY MINUTES OF JAZZ`, 60 → `ONE HOUR OF JAZZ`, 90 → `ONE HOUR THIRTY MINUTES OF JAZZ`. 끝이 없으면 `JAZZ UNTIL STOPPED` */
export function durationPhrase(min: number | null): string {
  if (min === null || !Number.isFinite(min) || min <= 0) return 'JAZZ UNTIL STOPPED'
  const h = Math.floor(min / 60)
  const m = min % 60
  const parts: string[] = []
  if (h > 0) parts.push(`${numberWord(h)} ${h === 1 ? 'HOUR' : 'HOURS'}`)
  if (m > 0) parts.push(`${numberWord(m)} ${m === 1 ? 'MINUTE' : 'MINUTES'}`)
  return `${parts.join(' ')} OF JAZZ`
}

/** Mac이 깨어나는 시각(`07 : 55`) = 시작 − 미리 깨우기(분). 시작이나 분이 올바르지 않으면 null */
export function wakeAt(start: string, leadMin: string): string | null {
  const s = parseHHMM(start)
  const t = leadMin.trim()
  if (s === null || !/^\d{1,4}$/.test(t)) return null
  return spacedTime(formatHHMM(s - Number(t)))
}

/** 요일 위 라벨: 월~금 `EVERY WEEKDAY`, 매일 `EVERY DAY`, 토·일 `WEEKENDS`, 없음 `NO DAYS`, 그 밖 `SELECTED DAYS` */
export function daysPhrase(days: string): string {
  const d = toggleDay(days, 'x').replace('x', '') // DAYS 순서로 정리(모르는 글자 제거)
  if (d === 'MTWRFSU') return 'EVERY DAY'
  if (d === 'MTWRF') return 'EVERY WEEKDAY'
  if (d === 'SU') return 'WEEKENDS'
  if (d === '') return 'NO DAYS'
  return 'SELECTED DAYS'
}

/**
 * 왼쪽 위 상태 문구 (#65-D8). 디자인의 `SCHEDULED · YOUTUBE · ONE HOUR` 중 마지막 자리:
 * 볼륨이 숫자면 `VOLUME 40`, 꺼진 알람이면 첫 단어가 `PAUSED`, 그 밖에는 `SCHEDULED · YOUTUBE`만(같은 단어를 두 번 쓰지 않음).
 */
export function statusPhrase(a: Pick<DraftAlarm, 'enabled' | 'volume'>): string {
  const parts = [a.enabled ? 'SCHEDULED' : 'PAUSED', 'YOUTUBE']
  const v = a.volume.trim()
  if (/^\d{1,3}$/.test(v) && Number(v) <= 100) parts.push(`VOLUME ${Number(v)}`)
  return parts.join(' · ')
}

/** 오른쪽 위 `NOW 21 : 14` */
export function nowPhrase(now: Date): string {
  return `NOW ${spacedTime(formatHHMM(now.getHours() * 60 + now.getMinutes()))}`
}

/**
 * 다음 알람까지 남은 분(로컬 벽시계). `dayLetter`(MTWRFSU)·`hhmm`은 Tray 상태(`nextDayLetter`·`nextTime`, 적용된 값).
 * 요일이 오늘이고 시각이 이미 지났거나 지금이면 다음 주 같은 요일로 봅니다(main이 매 분 새 상태를 보내므로 그 사이 1분 미만만 해당).
 */
export function minutesUntil(dayLetter: string | undefined, hhmm: string | undefined, now: Date): number | null {
  if (!dayLetter || !hhmm || dayLetter.length !== 1) return null
  const target = DAYS.indexOf(dayLetter)
  const t = parseHHMM(hhmm)
  if (target < 0 || t === null) return null
  const today = (now.getDay() + 6) % 7
  const nowMin = now.getHours() * 60 + now.getMinutes()
  let mins = ((target - today + 7) % 7) * DAY_MIN + t - nowMin
  if (mins <= 0) mins += 7 * DAY_MIN
  return mins
}

/** `NEXT IN 10H 46M`. 하루 이상이면 `NEXT IN 2D 3H 5M`, 다음 알람이 없으면 `NO NEXT ALARM` */
export function nextInPhrase(min: number | null): string {
  if (min === null || !Number.isFinite(min) || min <= 0) return 'NO NEXT ALARM'
  const d = Math.floor(min / DAY_MIN)
  const h = Math.floor((min % DAY_MIN) / 60)
  const m = min % 60
  return `NEXT IN ${d > 0 ? `${d}D ` : ''}${h}H ${m}M`
}

export interface TimelineBar {
  readonly key: string
  readonly name: string
  /** 0~100 (%) */
  readonly left: number
  readonly width: number
  readonly selected: boolean
  /** 자정을 넘는 알람의 두 번째 조각(0시~끝)이면 true. 라벨은 첫 조각에만 붙입니다 */
  readonly continued: boolean
}

/** 끝이 빈 알람이나 아주 짧은 알람도 보이고 누를 수 있게 하는 최소 막대 길이(분) */
export const MIN_BAR_MIN = 20

const pct = (min: number): number => (min / DAY_MIN) * 100

/**
 * 24시간 타임라인 막대. left·width = 분 ÷ 1440 × 100%.
 * - 자정을 넘는 알람은 막대 두 개(시작~24시, 0시~끝)
 * - 끝이 비면 `MIN_BAR_MIN` 길이 막대 하나(시작 위치 표시), 짧은 알람도 최소 이 길이
 * - 시작이 형식이 아니면 막대 없음
 */
export function timelineBars(alarms: readonly Pick<DraftAlarm, 'key' | 'name' | 'start' | 'end'>[], selectedKey?: string): TimelineBar[] {
  const out: TimelineBar[] = []
  for (const a of alarms) {
    const s = parseHHMM(a.start)
    if (s === null) continue
    const len = Math.max(durationMin(a.start, a.end) ?? 0, MIN_BAR_MIN)
    const base = { key: a.key, name: a.name, selected: a.key === selectedKey }
    const first = Math.min(len, DAY_MIN - s)
    out.push({ ...base, left: pct(s), width: pct(first), continued: false })
    if (len > first) out.push({ ...base, left: 0, width: pct(len - first), continued: true })
  }
  return out
}

export interface TimelineLabel {
  readonly text: string
  /** 0~100 (%) */
  readonly pos: number
  readonly align: 'left' | 'right'
  readonly kind: 'hour' | 'alarm' | 'now'
  readonly selected?: boolean
}

/** 13px 글자의 대략 폭(타임라인 1248px 기준 %). 라벨끼리 겹치는지만 볼 때 씁니다 */
function labelWidth(text: string): number {
  let px = 0
  for (const ch of text) px += /[가-힣]/.test(ch) ? 13 : /[\s·]/.test(ch) ? 4 : 8
  return (px / 1248) * 100
}

/**
 * 타임라인 아래 숫자 줄 (P8): `00 · 06 · 12 · 18 · 24`, 알람 이름(막대 왼쪽 끝에서 시작), `지금`(지금 선에서 끝남).
 * - 막대가 24시에 닿는 알람은 `수면 재즈·24`처럼 24와 합쳐 오른쪽 끝에 붙입니다
 * - 겹치면 선택한 알람 → 지금 → 다른 알람 → 시각 숫자 순으로 남기고 나머지는 생략
 */
export function timelineLabels(bars: readonly TimelineBar[], nowMin: number | null): TimelineLabel[] {
  type Cand = TimelineLabel & { from: number; to: number; rank: number }
  const cands: Cand[] = []
  const add = (l: TimelineLabel, rank: number) => {
    const w = labelWidth(l.text)
    const from = l.align === 'left' ? l.pos : l.pos - w
    cands.push({ ...l, from, to: from + w, rank })
  }
  let merged24 = false
  for (const b of bars) {
    if (b.continued) continue
    const name = b.name.trim() || '이름 없음'
    const touches24 = b.left + b.width >= 99.99 && !bars.some((x) => x.key === b.key && x.continued)
    if (touches24 && !merged24) {
      merged24 = true
      add({ text: `${name}·24`, pos: 100, align: 'right', kind: 'alarm', selected: b.selected }, b.selected ? 0 : 2)
    } else {
      add({ text: name, pos: b.left, align: 'left', kind: 'alarm', selected: b.selected }, b.selected ? 0 : 2)
    }
  }
  if (nowMin !== null) add({ text: '지금', pos: pct(nowMin), align: 'right', kind: 'now' }, 1)
  for (const h of [0, 6, 12, 18, 24]) {
    if (h === 24 && merged24) continue
    add({ text: String(h).padStart(2, '0'), pos: pct(h * 60), align: h === 24 ? 'right' : 'left', kind: 'hour' }, 3)
  }
  const placed: Cand[] = []
  for (const c of [...cands].sort((a, b) => a.rank - b.rank)) {
    if (placed.some((p) => c.from < p.to + 0.6 && p.from < c.to + 0.6)) continue
    placed.push(c)
  }
  return placed
    .sort((a, b) => a.from - b.from)
    .map((c): TimelineLabel => ({ text: c.text, pos: c.pos, align: c.align, kind: c.kind, ...(c.selected !== undefined ? { selected: c.selected } : {}) }))
}

/** 선택한 알람을 지운 뒤 고를 알람: 바로 뒤, 없으면 바로 앞, 알람이 없으면 undefined. 다른 알람을 지웠으면 그대로 */
export function nextSelection(keys: readonly string[], removedKey: string, selectedKey: string | undefined): string | undefined {
  if (selectedKey !== removedKey) return selectedKey !== undefined && keys.includes(selectedKey) ? selectedKey : keys.find((k) => k !== removedKey)
  const i = keys.indexOf(removedKey)
  const rest = keys.filter((k) => k !== removedKey)
  if (rest.length === 0) return undefined
  return rest[Math.min(Math.max(i, 0), rest.length - 1)]
}

/**
 * 선택 키가 지금 초안에 없으면(저장·적용 뒤 새로 불러옴, 되돌리기: 키가 새로 붙음) 같은 순서의 알람(`fallbackIndex`),
 * 그것도 없으면 마지막 알람. 알람이 없으면 undefined
 */
export function resolveSelection(keys: readonly string[], selectedKey: string | undefined, fallbackIndex = 0): string | undefined {
  if (selectedKey !== undefined && keys.includes(selectedKey)) return selectedKey
  if (keys.length === 0) return undefined
  return keys[Math.min(Math.max(fallbackIndex, 0), keys.length - 1)]
}

/** 포스터 무대 크기(디자인 원본 1440×900)와 창 크기에 맞춘 배율(비율 유지, 잘리지 않게) */
export const STAGE = { width: 1440, height: 900 } as const
export function stageScale(viewW: number, viewH: number): number {
  if (!(viewW > 0) || !(viewH > 0)) return 1
  return Math.min(viewW / STAGE.width, viewH / STAGE.height)
}

// ───────────────────────── 설정 패널 계산 (#67, 시안 S1~S4) ─────────────────────────

export const LEAD_MIN = 0
export const LEAD_MAX = 60
const LEAD_START = 5

/**
 * 미리 깨우기 −/+ (1분씩, 0~60에서 멈춤 = 서버 검증 범위). 숫자가 아니면 5에서 시작합니다(그 자체를 돌려줌).
 * 결과는 초안 형식 그대로 문자열.
 */
export function stepLead(v: string, delta: number): string {
  const t = v.trim()
  if (!/^\d{1,3}$/.test(t)) return String(LEAD_START)
  return String(Math.min(LEAD_MAX, Math.max(LEAD_MIN, Number(t) + delta)))
}

export interface VolumeView {
  /** 빈 값("볼륨을 바꾸지 않음") */
  readonly isDefault: boolean
  /** 슬라이더 위치 0~100 (빈 값·잘못된 값이면 50 가운데에 흐리게) */
  readonly slider: number
  /** 숫자 자리 글자: 빈 값이면 "기본", 잘못된 값이면 그대로 */
  readonly label: string
  /** 0~100 정수가 아닌 값(직접 고친 파일 등). 숫자 자리에 그대로 보여 저장 때 서버가 알려 줌 */
  readonly invalid: boolean
}

/** 알람 볼륨(문자열) → 슬라이더 표시. 서버 규칙: 빈 값 또는 0~100 정수 */
export function volumeView(v: string): VolumeView {
  const t = v.trim()
  if (t === '') return { isDefault: true, slider: 50, label: '기본', invalid: false }
  if (/^\d{1,3}$/.test(t) && Number(t) <= 100) return { isDefault: false, slider: Number(t), label: String(Number(t)), invalid: false }
  return { isDefault: false, slider: 50, label: t, invalid: true }
}

/** 켜진 알람 중 Mac 깨우기가 2개 이상이면 그 알람 key들(서버는 하나만 허용). 아니면 빈 배열 */
export function wakeConflicts(alarms: readonly Pick<DraftAlarm, 'key' | 'enabled' | 'wake'>[]): string[] {
  const keys = alarms.filter((a) => a.enabled && a.wake).map((a) => a.key)
  return keys.length > 1 ? keys : []
}

/** 알람 카드의 시각 줄: `08:00 – 08:30`, 끝이 비면 `08:00 –` */
export function rangePhrase(start: string, end: string): string {
  return end.trim() ? `${start} – ${end}` : `${start} –`
}
