/**
 * nextAlarm 표 기반 테스트 (ADR-0003 2절, decisions.md M5 "20개 이상").
 *
 * now는 로컬 Date 생성자로 만듭니다(`new Date(y, m, d, hh, mm)`). nextAlarm은 벽시계 분으로 비교하므로
 * 어느 TZ에서 돌려도 결과가 같습니다. 기준일 2026-12-08은 화요일입니다.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DAY_LETTERS, formatNextAlarm, nextAlarm } from '../src/main/nextAlarm'
import type { NextAlarm, NextAlarmInput } from '../src/main/nextAlarm'

const A = (id: string, start: string, days = 'MTWRFSU', enabled = true, name = id): NextAlarmInput => ({
  id,
  name,
  enabled,
  days,
  start,
})

/** 2026-12-?? 로컬 시각 (12월이라 DST 전환 없음) */
const dec = (d: number, h: number, m: number, s = 0, ms = 0): Date => new Date(2026, 11, d, h, m, s, ms)
const TUE = 8
const FRI = 11
const SUN = 13

type Expect = [dayLetter: string, start: string, offsetDays: number, ids: string[]] | null

const CASES: Array<[name: string, alarms: NextAlarmInput[], now: Date, expected: Expect]> = [
  ['매일 08:00, 1분 전', [A('a', '08:00')], dec(TUE, 7, 59), ['T', '08:00', 0, ['a']]],
  ['같은 분 0초 → 다음 날', [A('a', '08:00')], dec(TUE, 8, 0), ['W', '08:00', 1, ['a']]],
  ['같은 분 끝(59.999초) → 다음 날', [A('a', '08:00')], dec(TUE, 8, 0, 59, 999), ['W', '08:00', 1, ['a']]],
  ['직전 분 끝(07:59:59.999) → 오늘', [A('a', '08:00')], dec(TUE, 7, 59, 59, 999), ['T', '08:00', 0, ['a']]],
  ['1분 지남 → 다음 날', [A('a', '08:00')], dec(TUE, 8, 1), ['W', '08:00', 1, ['a']]],
  ['자정 넘김 00:00', [A('a', '00:00')], dec(TUE, 23, 59), ['W', '00:00', 1, ['a']]],
  ['자정 넘김 00:30', [A('a', '00:30')], dec(TUE, 23, 30), ['W', '00:30', 1, ['a']]],
  ['00:00 정각 같은 분 → 다음 날', [A('a', '00:00')], dec(TUE, 0, 0), ['W', '00:00', 1, ['a']]],
  ['00:00 같은 분 끝(00:00:59) → 다음 날', [A('a', '00:00')], dec(TUE, 0, 0, 59), ['W', '00:00', 1, ['a']]],
  ['23:59 알람, 23:58 → 오늘', [A('a', '23:59')], dec(TUE, 23, 58), ['T', '23:59', 0, ['a']]],
  ['23:59 같은 분(23:59:30) → 다음 날', [A('a', '23:59')], dec(TUE, 23, 59, 30), ['W', '23:59', 1, ['a']]],
  ['일요일만 00:00, 일 00:00 같은 분 → 7일 뒤', [A('a', '00:00', 'U')], dec(SUN, 0, 0), ['U', '00:00', 7, ['a']]],
  ['23:59 같은 분 + 00:00 알람 → 자정 쪽', [A('late', '23:59'), A('mid', '00:00')], dec(TUE, 23, 59), ['W', '00:00', 1, ['mid']]],
  ['요일 순환: 일 → 월', [A('a', '07:00', 'M')], dec(SUN, 22, 0), ['M', '07:00', 1, ['a']]],
  ['일요일만, 화요일 기준', [A('a', '07:00', 'U')], dec(TUE, 9, 0), ['U', '07:00', 5, ['a']]],
  ['같은 요일만, 오늘 지남 → 7일 뒤', [A('a', '07:00', 'T')], dec(TUE, 8, 0), ['T', '07:00', 7, ['a']]],
  ['같은 요일만, 같은 분 → 7일 뒤', [A('a', '08:00', 'T')], dec(TUE, 8, 0), ['T', '08:00', 7, ['a']]],
  ['평일만, 금 09:00 → 월', [A('a', '08:00', 'MTWRF')], dec(FRI, 9, 0), ['M', '08:00', 3, ['a']]],
  ['주말만, 화 → 토', [A('a', '10:00', 'SU')], dec(TUE, 9, 0), ['S', '10:00', 4, ['a']]],
  ['요일 다른 두 알람 중 가까운 것', [A('f', '07:00', 'F'), A('r', '23:00', 'R')], dec(TUE, 8, 0), ['R', '23:00', 2, ['r']]],
  ['입력 순서와 무관하게 가까운 것', [A('late', '22:00'), A('early', '08:30')], dec(TUE, 8, 0), ['T', '08:30', 0, ['early']]],
  ['꺼진 알람 건너뜀', [A('off', '08:00', 'MTWRFSU', false), A('on', '09:00')], dec(TUE, 7, 0), ['T', '09:00', 0, ['on']]],
  ['모두 꺼짐 → null', [A('a', '08:00', 'MTWRFSU', false), A('b', '09:00', 'T', false)], dec(TUE, 7, 0), null],
  ['알람 없음 → null', [], dec(TUE, 7, 0), null],
  ['잘못된 start 8:00 → 건너뜀', [A('a', '8:00')], dec(TUE, 7, 0), null],
  ['잘못된 start 24:00 → 건너뜀', [A('a', '24:00')], dec(TUE, 7, 0), null],
  ['잘못된 start 08:60 → 건너뜀', [A('a', '08:60')], dec(TUE, 7, 0), null],
  ['잘못된 start 앞 공백 → 건너뜀', [A('a', ' 08:00')], dec(TUE, 7, 0), null],
  ['빈 start → 건너뜀', [A('a', '')], dec(TUE, 7, 0), null],
  ['빈 days → 건너뜀', [A('a', '08:00', '')], dec(TUE, 7, 0), null],
  ['days에 모르는 문자 X → 건너뜀', [A('a', '08:00', 'X')], dec(TUE, 7, 0), null],
  ['days 소문자 → 건너뜀', [A('a', '08:00', 'mtw')], dec(TUE, 7, 0), null],
  ['days 일부만 잘못됨 MTWX → 건너뜀', [A('a', '08:00', 'MTWX')], dec(TUE, 7, 0), null],
  ['잘못된 알람은 건너뛰고 나머지로 계산', [A('bad', '8:00'), A('good', '10:00')], dec(TUE, 7, 0), ['T', '10:00', 0, ['good']]],
  ['동시각 여러 개 → 입력 순서', [A('b', '09:00'), A('a', '09:00', 'T'), A('c', '10:00')], dec(TUE, 7, 0), ['T', '09:00', 0, ['b', 'a']]],
  ['동시각이지만 요일이 달라 하나만', [A('b', '09:00', 'W'), A('a', '09:00', 'T')], dec(TUE, 7, 0), ['T', '09:00', 0, ['a']]],
  ['연말 넘김 12-31 → 1-1', [A('a', '06:00')], dec(31, 23, 0), ['F', '06:00', 1, ['a']]],
]

describe('nextAlarm', () => {
  it.each(CASES)('%s', (_name, alarms, now, expected) => {
    const n = nextAlarm(alarms, now)
    if (expected === null) {
      expect(n).toBeNull()
      return
    }
    const [dayLetter, start, offsetDays, ids] = expected
    expect(n).not.toBeNull()
    const r = n as NextAlarm
    expect({ dayLetter: r.dayLetter, start: r.start, offsetDays: r.offsetDays, ids: r.alarms.map((a) => a.id) }).toEqual({
      dayLetter,
      start,
      offsetDays,
      ids,
    })
    const hh = Number(start.slice(0, 2))
    const mm = Number(start.slice(3, 5))
    expect(r.at.getTime()).toBe(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays, hh, mm).getTime())
  })

  // 요일 문자 매핑(jazz.sh:185-187): 월요일 00:00 기준, 문자 i번째는 i일 뒤
  it.each([...DAY_LETTERS].map((l, i) => [l, i] as const))('요일 문자 %s → 월요일부터 %i일 뒤', (letter, i) => {
    const n = nextAlarm([A('a', '12:00', letter)], dec(7, 0, 0))
    expect(n?.dayLetter).toBe(letter)
    expect(n?.offsetDays).toBe(i)
    expect(n?.at.getDay()).toBe((i + 1) % 7)
  })

  it('입력 배열을 바꾸지 않음', () => {
    const list = [A('b', '09:00'), A('a', '08:00')]
    const copy = JSON.parse(JSON.stringify(list)) as unknown
    nextAlarm(list, dec(TUE, 7, 0))
    expect(list).toEqual(copy)
  })
})

describe('nextAlarm: DST 무관 (로컬 벽시계 기준)', () => {
  const saved = process.env['TZ']
  afterEach(() => {
    if (saved === undefined) delete process.env['TZ']
    else process.env['TZ'] = saved
  })

  // 아래 두 테스트는 TZ가 실제로 반영됐는지 먼저 확인합니다(전제 단언). 반영되지 않으면 실패하므로
  // 어떤 TZ의 머신에서 돌려도 "DST가 있는 TZ에서의 동작"을 검사합니다.
  it('봄 DST 전환일의 없는 시각(02:30): 표시는 02:30 그대로, at만 03:30으로 밀림', () => {
    process.env['TZ'] = 'America/New_York' // 2026-03-08(일) 02:00 → 03:00
    expect(new Date(2026, 2, 8, 2, 30).getHours()).toBe(3) // 전제: TZ 반영됨
    const n = nextAlarm([A('a', '02:30')], new Date(2026, 2, 7, 3, 0))
    expect(n && formatNextAlarm(n)).toBe('일 02:30 a')
    expect(n?.dayLetter).toBe('U')
    expect(n?.start).toBe('02:30')
    expect(n?.offsetDays).toBe(1)
    // at은 표시용이 아님: 없는 시각이라 JS가 03:30으로 민다(nextAlarm.ts의 at 주석)
    expect([n?.at.getHours(), n?.at.getMinutes()]).toEqual([3, 30])
  })

  it('가을 DST 전환일(하루 25시간)에도 다음 날 같은 벽시계 시각', () => {
    process.env['TZ'] = 'America/New_York' // 2026-11-01(일) 02:00 → 01:00
    const now = new Date(2026, 9, 31, 8, 0)
    const n = nextAlarm([A('a', '08:00', 'U')], now)
    expect(n?.dayLetter).toBe('U')
    expect(n?.offsetDays).toBe(1)
    expect(n?.at.getHours()).toBe(8)
    // 전제: TZ 반영됨 → 실제 경과는 25시간 (epoch으로 계산했다면 24시간 뒤 07:00이 됐을 것)
    expect(((n?.at.getTime() ?? 0) - now.getTime()) / 3_600_000).toBe(25)
  })
})

describe('formatNextAlarm', () => {
  const at = dec(TUE, 8, 0)
  const mk = (alarms: NextAlarmInput[], dayLetter = 'T'): NextAlarm => ({ dayLetter, start: '08:00', offsetDays: 0, alarms, at })

  it.each<[string, NextAlarm, string]>([
    ['기본', mk([A('morning', '08:00', 'T', true, '아침 재즈')]), '화 08:00 아침 재즈'],
    ['이름이 비면 id', mk([A('morning', '08:00', 'T', true, '')]), '화 08:00 morning'],
    ['이름이 공백뿐이면 id', mk([A('morning', '08:00', 'T', true, '  ')]), '화 08:00 morning'],
    ['동시각 2개', mk([A('a', '08:00', 'T', true, '아침'), A('b', '08:00')]), '화 08:00 아침 외 1개'],
    ['일요일', mk([A('a', '08:00', 'U', true, '주말')], 'U'), '일 08:00 주말'],
  ])('%s', (_n, input, want) => {
    expect(formatNextAlarm(input)).toBe(want)
  })

  it('nextAlarm 결과를 그대로 표시', () => {
    const n = nextAlarm([A('morning', '08:00', 'MTWRFSU', true, '아침 재즈')], dec(TUE, 7, 0))
    expect(n && formatNextAlarm(n)).toBe('화 08:00 아침 재즈')
  })
})
