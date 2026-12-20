/** 편집 폼 초안 모델(renderer 순수 함수)과 화면 문구: "초안" / "적용됨" 구분, 쓰기 버튼 이유. */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AppStateStore } from '../src/main/appState'
import type { LiveLocation } from '../src/main/liveLocation'
import type { ConfigView } from '../src/shared/schema'
import {
  DRAFT_STORING,
  draftFromConfig,
  draftStatus,
  editorLocked,
  isDirty,
  isStoring,
  newAlarm,
  reportedDirty,
  toggleDay,
  toPayload,
  daysPhrase,
  defaultEnd,
  durationMin,
  durationPhrase,
  MIN_BAR_MIN,
  minutesUntil,
  nextInPhrase,
  nextSelection,
  nowPhrase,
  numberWord,
  resolveSelection,
  shiftTime,
  spacedTime,
  statusPhrase,
  TIME_STEP_MIN,
  timelineBars,
  timelineLabels,
  stageScale,
  wakeAt,
} from '../src/renderer/src/draft'
import { EXAMPLE_DATA } from './helpers/sandbox'

const CFG: ConfigView = {
  wake_lead_min: '5',
  alarms: [...EXAMPLE_DATA.alarms.map((a) => ({ ...a, malformed: false })), { id: '', name: '', enabled: false, start: '', end: '', days: '', query: '', volume: '', wake: false, malformed: true }],
  warning: '',
  dirty: true,
  pmset_pending: false,
  launchd_broken: [],
  location: { base: '/b', live: ['/b'], is_live: true },
}

describe('draft (편집 폼)', () => {
  it('설정 → 초안 → payload: 읽을 수 없는 항목은 빼고 개수를 알림, 화면용 key는 보내지 않음', () => {
    const d = draftFromConfig(CFG)
    expect(d.skipped).toBe(1)
    expect(toPayload(d)).toStrictEqual({ wake_lead_min: '5', alarms: EXAMPLE_DATA.alarms })
    expect(JSON.stringify(toPayload(d))).not.toContain('"key"')
  })

  it('isDirty: 값이 바뀌었을 때만, 되돌리면 깨끗', () => {
    const base = draftFromConfig(CFG)
    const same = draftFromConfig(CFG) // key는 달라도 값이 같으면 깨끗
    expect(isDirty(same, base)).toBe(false)
    const changed = { ...same, alarms: same.alarms.map((a, i) => (i === 0 ? { ...a, start: '07:30' } : a)) }
    expect(isDirty(changed, base)).toBe(true)
    expect(isDirty({ ...same, alarms: [...same.alarms, newAlarm()] }, base)).toBe(true)
    expect(isDirty(undefined, base)).toBe(false)
  })

  it('새 알람은 id를 비워 서버가 붙이게 함, 요일 토글은 MTWRFSU 순서 유지', () => {
    expect(newAlarm().id).toBe('')
    expect(toggleDay('MWF', 'T')).toBe('MTWF')
    expect(toggleDay('MTWF', 'M')).toBe('TWF')
  })

  it('"초안"과 "적용됨" 문구를 구분', () => {
    expect(draftStatus(true, { dirty: false })).toStrictEqual({
      draft: '초안: 저장하지 않은 변경이 있습니다',
      applied: '적용됨: 저장된 설정이 실제 예약과 같습니다',
      appliedOk: true,
    })
    const s = draftStatus(false, { dirty: true })
    expect(s.draft).toBe('초안: 저장된 설정과 같습니다')
    expect(s.applied).toContain('적용 안 됨')
    expect(s.appliedOk).toBe(false)
  })

  it('저장·적용 처리 중에는 main에 미저장을 알리지 않음, 재생 테스트·정지 중에는 실제 값 (#60)', () => {
    expect(isStoring('save')).toBe(true)
    expect(isStoring('apply')).toBe(true)
    expect(isStoring('test')).toBe(false)
    expect(isStoring('stop')).toBe(false)
    expect(isStoring(undefined)).toBe(false)
    // 저장·적용 처리 중: 고친 초안이어도 false → 종료 때 "적용 중" 확인이 먼저
    expect(reportedDirty(true, 'apply')).toBe(false)
    expect(reportedDirty(true, 'save')).toBe(false)
    // 끝남(실패·취소로 초안이 남음): 실제 값으로 돌아감
    expect(reportedDirty(true, undefined)).toBe(true)
    expect(reportedDirty(false, undefined)).toBe(false)
    // 재생 테스트·정지는 초안을 저장하지 않음 → 실제 값 그대로
    expect(reportedDirty(true, 'test')).toBe(true)
    expect(reportedDirty(true, 'stop')).toBe(true)
    expect(reportedDirty(false, 'test')).toBe(false)
  })

  it('편집 입력 잠금: 읽기 전용 모드이거나 처리 중이면', () => {
    expect(editorLocked(false, undefined)).toBe(false)
    expect(editorLocked(true, undefined)).toBe(true)
    for (const op of ['save', 'apply', 'test', 'stop'] as const) expect(editorLocked(false, op), op).toBe(true)
  })

  it('저장·적용 처리 중 초안 배지는 "처리 중", 적용 상태 문구는 그대로', () => {
    expect(DRAFT_STORING).toBe('초안: 저장·적용 처리 중…')
    const s = draftStatus(false, { dirty: true }, true)
    expect(s.draft).toBe(DRAFT_STORING)
    expect(s.applied).toContain('적용 안 됨')
    // 기존 문구와 겹치지 않음(E2E가 문구로 구분)
    expect(DRAFT_STORING).not.toBe(draftStatus(true, undefined).draft)
    expect(DRAFT_STORING).not.toBe(draftStatus(false, undefined).draft)
    // 세 번째 인자를 생략하면 예전과 같음
    expect(draftStatus(true, { dirty: false }).draft).toBe('초안: 저장하지 않은 변경이 있습니다')
  })

  it('renderer 소스는 복사본 확인 키를 만들지 않음 (S15: main 네이티브 확인만)', () => {
    const dir = resolve(__dirname, '../src/renderer/src')
    for (const f of readdirSync(dir).filter((n) => /\.(ts|tsx)$/.test(n))) {
      expect(readFileSync(join(dir, f), 'utf8'), f).not.toContain('confirm_copy')
    }
  })
})

describe('쓰기 버튼 (AppStateStore.writes)', () => {
  const getConfig = async () => ({ ok: false as const, error: { kind: 'network' as const, message: '' } })
  const ready = { status: { state: 'ready' as const, busy: false }, connection: undefined, onStatus: () => () => {} }

  it('sandbox·ready: 저장·적용 모두 켬', () => {
    const s = new AppStateStore({ mode: 'sandbox', getConfig })
    s.attach(ready)
    expect(s.view.writes).toStrictEqual({ save: true, apply: true })
  })

  it('live-readonly·섞인 상태: 모두 끄고 이유를 보여 줌', () => {
    const mixed: LiveLocation = { kind: 'mixed', dirs: ['/a', '/b'], applyBlocked: true, notes: ['섞인 상태'], shownBase: '/a' }
    const s = new AppStateStore({ mode: 'live-readonly', live: mixed, getConfig })
    s.attach(ready)
    expect(s.view.writes).toMatchObject({ save: false, apply: false, reason: expect.stringContaining('섞인 상태') as string })
    const ro = new AppStateStore({ mode: 'live-readonly', getConfig })
    ro.attach(ready)
    expect(ro.view.writes).toMatchObject({ save: false, apply: false, reason: expect.stringContaining('live-readonly') as string })
  })

  it('적용 차단(설치 위치 불확실)이면 저장은 켜고 적용만 끔', () => {
    const blocked: LiveLocation = { kind: 'single', base: '/a', dirs: ['/a'], applyBlocked: true, notes: ['판정 불가'] }
    const s = new AppStateStore({ mode: 'live', live: blocked, getConfig })
    s.attach(ready)
    expect(s.view.writes).toStrictEqual({ save: true, apply: false, reason: '판정 불가' })
  })

  it('사이드카가 준비되지 않으면 모두 끔', () => {
    const s = new AppStateStore({ mode: 'sandbox', getConfig })
    expect(s.view.writes).toMatchObject({ save: false, apply: false })
  })
})

describe('포스터 화면 계산 (#65)', () => {
  const at = (y: number, mo: number, d: number, h: number, mi: number) => new Date(y, mo - 1, d, h, mi)

  it('shiftTime: 5분씩, 24시간을 넘으면 돌고, 형식이 아니면 그대로', () => {
    expect(shiftTime('08:00', 5)).toBe('08:05')
    expect(shiftTime('08:00', -5)).toBe('07:55')
    expect(shiftTime('23:55', 5)).toBe('00:00')
    expect(shiftTime('00:00', -5)).toBe('23:55')
    expect(shiftTime('', 5)).toBe('')
    expect(shiftTime('8:00', 5)).toBe('8:00')
    expect(defaultEnd('23:50')).toBe('00:20')
    expect(TIME_STEP_MIN).toBe(5)
  })

  it('durationMin: 자정 넘김 +1440, 같으면 24시간, 끝이 비면 null', () => {
    expect(durationMin('08:00', '08:30')).toBe(30)
    expect(durationMin('22:00', '00:00')).toBe(120)
    expect(durationMin('08:00', '08:00')).toBe(1440)
    expect(durationMin('08:00', '')).toBeNull()
    expect(durationMin('xx', '08:00')).toBeNull()
  })

  it('durationPhrase: 영어 대문자 문장', () => {
    expect(durationPhrase(30)).toBe('THIRTY MINUTES OF JAZZ')
    expect(durationPhrase(60)).toBe('ONE HOUR OF JAZZ')
    expect(durationPhrase(90)).toBe('ONE HOUR THIRTY MINUTES OF JAZZ')
    expect(durationPhrase(125)).toBe('TWO HOURS FIVE MINUTES OF JAZZ')
    expect(durationPhrase(1)).toBe('ONE MINUTE OF JAZZ')
    expect(durationPhrase(45)).toBe('FORTY-FIVE MINUTES OF JAZZ')
    expect(durationPhrase(1440)).toBe('TWENTY-FOUR HOURS OF JAZZ')
    expect(durationPhrase(null)).toBe('JAZZ UNTIL STOPPED')
    expect(numberWord(0)).toBe('ZERO')
    expect(numberWord(60)).toBe('60')
  })

  it('wakeAt: 시작 − 미리 깨우기, 콜론 양옆 공백, 자정 전으로 넘어감', () => {
    expect(wakeAt('08:00', '5')).toBe('07 : 55')
    expect(wakeAt('00:02', '5')).toBe('23 : 57')
    expect(wakeAt('08:00', ' 10 ')).toBe('07 : 50')
    expect(wakeAt('08:00', 'abc')).toBeNull()
    expect(wakeAt('08:00', '')).toBeNull()
    expect(wakeAt('', '5')).toBeNull()
    expect(spacedTime('21:14')).toBe('21 : 14')
  })

  it('daysPhrase·statusPhrase (#65-D8)', () => {
    expect(daysPhrase('MTWRF')).toBe('EVERY WEEKDAY')
    expect(daysPhrase('FRWTM')).toBe('EVERY WEEKDAY')
    expect(daysPhrase('MTWRFSU')).toBe('EVERY DAY')
    expect(daysPhrase('SU')).toBe('WEEKENDS')
    expect(daysPhrase('')).toBe('NO DAYS')
    expect(daysPhrase('MW')).toBe('SELECTED DAYS')
    expect(statusPhrase({ enabled: true, volume: '40' })).toBe('SCHEDULED · YOUTUBE · VOLUME 40')
    expect(statusPhrase({ enabled: true, volume: '' })).toBe('SCHEDULED · YOUTUBE')
    expect(statusPhrase({ enabled: true, volume: '120' })).toBe('SCHEDULED · YOUTUBE')
    expect(statusPhrase({ enabled: false, volume: '' })).toBe('PAUSED · YOUTUBE')
    expect(statusPhrase({ enabled: false, volume: '7' })).toBe('PAUSED · YOUTUBE · VOLUME 7')
  })

  it('minutesUntil·nextInPhrase: 벽시계 기준, 오늘 지난 시각은 다음 주', () => {
    // 2026-12-19는 토요일(S). 21:14 → 일요일(U) 08:00까지 10시간 46분
    const now = at(2026, 12, 19, 21, 14)
    expect(minutesUntil('U', '08:00', now)).toBe(10 * 60 + 46)
    expect(nextInPhrase(minutesUntil('U', '08:00', now))).toBe('NEXT IN 10H 46M')
    expect(minutesUntil('S', '21:30', now)).toBe(16)
    // 오늘(토) 이미 지난 시각, 또는 지금 → 다음 주 토요일
    expect(minutesUntil('S', '21:00', now)).toBe(7 * 1440 - 14)
    expect(minutesUntil('S', '21:14', now)).toBe(7 * 1440)
    expect(minutesUntil('M', '08:00', now)).toBe(1440 + 10 * 60 + 46)
    expect(nextInPhrase(1440 + 10 * 60 + 46)).toBe('NEXT IN 1D 10H 46M')
    expect(minutesUntil(undefined, '08:00', now)).toBeNull()
    expect(minutesUntil('X', '08:00', now)).toBeNull()
    expect(minutesUntil('M', '8:00', now)).toBeNull()
    expect(nextInPhrase(null)).toBe('NO NEXT ALARM')
    expect(nowPhrase(now)).toBe('NOW 21 : 14')
  })

  it('minutesUntil: DST 전환일에도 벽시계 분으로 계산(Date의 시차를 쓰지 않음)', () => {
    // 어느 시간대든 같은 결과: 요일·시·분만 씀
    const now = at(2026, 3, 8, 1, 30) // 일요일
    expect(minutesUntil('U', '02:30', now)).toBe(60)
  })

  it('timelineBars: left·width %, 자정 넘김은 두 조각, 끝이 비면 최소 길이', () => {
    const bars = timelineBars(
      [
        { key: 'a', name: '아침 재즈', start: '08:00', end: '08:30' },
        { key: 'b', name: '밤', start: '23:00', end: '01:00' },
        { key: 'c', name: '끝 없음', start: '12:00', end: '' },
        { key: 'd', name: '잘못', start: 'xx', end: '' },
      ],
      'a',
    )
    expect(bars).toHaveLength(4)
    expect(bars[0]).toMatchObject({ key: 'a', selected: true, continued: false })
    expect(bars[0]?.left).toBeCloseTo(33.333, 3)
    expect(bars[0]?.width).toBeCloseTo(2.083, 3)
    expect(bars[1]).toMatchObject({ key: 'b', continued: false, selected: false })
    expect(bars[1]?.left).toBeCloseTo((23 * 60 * 100) / 1440, 6)
    expect(bars[1]?.width).toBeCloseTo((60 * 100) / 1440, 6)
    expect(bars[2]).toMatchObject({ key: 'b', continued: true, left: 0 })
    expect(bars[2]?.width).toBeCloseTo((60 * 100) / 1440, 6)
    expect(bars[3]).toMatchObject({ key: 'c', continued: false })
    expect(bars[3]?.width).toBeCloseTo((MIN_BAR_MIN * 100) / 1440, 6)
    // 막대가 100%를 넘지 않음
    for (const b of bars) expect(b.left + b.width).toBeLessThanOrEqual(100 + 1e-9)
  })

  it('timelineLabels: P8처럼 알람 이름·지금·시각, 24에 닿으면 "이름·24"', () => {
    const bars = timelineBars(
      [
        { key: 'a', name: '아침 재즈', start: '08:00', end: '08:30' },
        { key: 'b', name: '수면 재즈', start: '22:30', end: '00:00' },
      ],
      'a',
    )
    const labels = timelineLabels(bars, 21 * 60 + 14)
    expect(labels.map((l) => l.text)).toEqual(['00', '06', '아침 재즈', '12', '18', '지금', '수면 재즈·24'])
    expect(labels.find((l) => l.text === '지금')).toMatchObject({ align: 'right', kind: 'now' })
    expect(labels.find((l) => l.text === '수면 재즈·24')).toMatchObject({ pos: 100, align: 'right' })
    expect(labels.find((l) => l.text === '아침 재즈')).toMatchObject({ selected: true, align: 'left' })
  })

  it('timelineLabels: 겹치면 선택한 알람이 이기고 시각 숫자가 빠짐', () => {
    const bars = timelineBars([{ key: 'a', name: '새벽', start: '06:00', end: '06:30' }], 'a')
    const texts = timelineLabels(bars, null).map((l) => l.text)
    expect(texts).toContain('새벽')
    expect(texts).not.toContain('06')
    expect(texts).toEqual(['00', '새벽', '12', '18', '24'])
  })

  it('nextSelection·resolveSelection: 지운 알람의 뒤 → 앞, 없으면 undefined', () => {
    expect(nextSelection(['a', 'b', 'c'], 'b', 'b')).toBe('c')
    expect(nextSelection(['a', 'b', 'c'], 'c', 'c')).toBe('b')
    expect(nextSelection(['a'], 'a', 'a')).toBeUndefined()
    expect(nextSelection(['a', 'b', 'c'], 'c', 'a')).toBe('a')
    expect(resolveSelection(['x', 'y'], 'y')).toBe('y')
    expect(resolveSelection(['x', 'y'], 'gone', 1)).toBe('y')
    expect(resolveSelection(['x', 'y'], 'gone', 5)).toBe('y')
    expect(resolveSelection(['x', 'y'], undefined)).toBe('x')
    expect(resolveSelection([], 'x')).toBeUndefined()
  })
})

describe('무대 배율 (#65)', () => {
  it('비율을 지켜 창에 맞춤', () => {
    expect(stageScale(1440, 900)).toBe(1)
    expect(stageScale(960, 600)).toBeCloseTo(2 / 3, 6)
    expect(stageScale(1440, 600)).toBeCloseTo(2 / 3, 6)
    expect(stageScale(2880, 1800)).toBe(2)
    expect(stageScale(0, 900)).toBe(1)
  })
})
