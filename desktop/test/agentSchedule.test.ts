/**
 * 등록된 예약(`/api/status`의 agent) → 적용된 알람·정지 대상 (M5 2단계, Q-M5-1 B).
 * repr 문자열은 `jazz_settings.py`의 `calendar()`(:133-136)가 만들고 `status()`(:405-407)가 찍는 모양 그대로입니다.
 */
import { describe, expect, it } from 'vitest'
import {
  appliedAlarmsFromAgent,
  labelId,
  parseAgentEntries,
  parseCalendarInterval,
  registeredStartIds,
  stopTargetIds,
} from '../src/main/agentSchedule'
import type { CalendarSlot } from '../src/main/agentSchedule'
import { formatNextAlarm, nextAlarm } from '../src/main/nextAlarm'

const P = 'com.jazzdev.jazz.'

describe('parseCalendarInterval', () => {
  it.each<[string, string, CalendarSlot[] | null]>([
    ['매일 dict', "{'Hour': 8, 'Minute': 0}", [{ hour: 8, minute: 0 }]],
    ['키 순서 무관', "{'Minute': 30, 'Hour': 22}", [{ hour: 22, minute: 30 }]],
    ['요일 목록', "[{'Hour': 8, 'Minute': 0, 'Weekday': 1}, {'Hour': 8, 'Minute': 0, 'Weekday': 5}]", [
      { hour: 8, minute: 0, weekday: 1 },
      { hour: 8, minute: 0, weekday: 5 },
    ]],
    ['한 칸짜리 목록', "[{'Weekday': 0, 'Hour': 7, 'Minute': 5}]", [{ hour: 7, minute: 5, weekday: 0 }]],
    ['Weekday 7(일)', "{'Hour': 7, 'Minute': 5, 'Weekday': 7}", [{ hour: 7, minute: 5, weekday: 7 }]],
    ['공백 없는 모양', "{'Hour':0,'Minute':0}", [{ hour: 0, minute: 0 }]],
    ['None', 'None', null],
    ['빈 문자열', '', null],
    ['빈 dict', '{}', null],
    ['빈 목록', '[]', null],
    ['Hour 없음(매시 와일드카드)', "{'Minute': 0}", null],
    ['Minute 없음', "{'Hour': 8}", null],
    ['모르는 키 Day', "{'Day': 1, 'Hour': 8, 'Minute': 0}", null],
    ['모르는 키 Month', "[{'Month': 1, 'Hour': 8, 'Minute': 0}]", null],
    ['목록 중 하나만 이상해도 전체 거부', "[{'Hour': 8, 'Minute': 0, 'Weekday': 1}, {'Hour': 8}]", null],
    ['Hour 24', "{'Hour': 24, 'Minute': 0}", null],
    ['Minute 60', "{'Hour': 8, 'Minute': 60}", null],
    ['음수', "{'Hour': -1, 'Minute': 0}", null],
    ['Weekday 8', "{'Hour': 8, 'Minute': 0, 'Weekday': 8}", null],
    ['불리언 값', "{'Hour': True, 'Minute': 0}", null],
    ['문자열 값', "{'Hour': '8', 'Minute': 0}", null],
    ['실수 값', "{'Hour': 8.5, 'Minute': 0}", null],
    ['키 중복', "{'Hour': 8, 'Hour': 9, 'Minute': 0}", null],
    ['뒤에 남는 글자', "{'Hour': 8, 'Minute': 0} x", null],
    ['닫히지 않음', "{'Hour': 8, 'Minute': 0", null],
    ['중첩 목록', "[[{'Hour': 8, 'Minute': 0}]]", null],
    ['큰따옴표 키', '{"Hour": 8, "Minute": 0}', null],
  ])('%s', (_n, repr, want) => {
    expect(parseCalendarInterval(repr)).toEqual(want)
  })

  it('너무 긴 입력은 거부', () => {
    expect(parseCalendarInterval(`[${Array(400).fill("{'Hour': 8, 'Minute': 0}").join(', ')}]`)).toBeNull()
  })
})

describe('parseAgentEntries / labelId', () => {
  it('라벨과 다음 들여쓴 줄을 짝지음, 없음 문구는 빈 목록', () => {
    const agent = `${P}morning.start\n   {'Hour': 8, 'Minute': 0}\n${P}morning.stop\n   {'Hour': 9, 'Minute': 0}\ncom.user.jazz\n   None`
    expect(parseAgentEntries(agent)).toEqual([
      { label: `${P}morning.start`, interval: "{'Hour': 8, 'Minute': 0}" },
      { label: `${P}morning.stop`, interval: "{'Hour': 9, 'Minute': 0}" },
      { label: 'com.user.jazz', interval: 'None' },
    ])
    expect(parseAgentEntries('등록된 예약 없음')).toEqual([])
    expect(parseAgentEntries(`${P}a.start`)).toEqual([{ label: `${P}a.start`, interval: '' }])
  })

  it.each<[string, ReturnType<typeof labelId>]>([
    [`${P}morning.start`, { id: 'morning', kind: 'start' }],
    [`${P}a-b_1.stop`, { id: 'a-b_1', kind: 'stop' }],
    [`${P}Morning.start`, null],
    [`${P}morning.run`, null],
    ['com.other.jazz.morning.start', null],
    ['com.user.jazz', null],
    [`${P}${'x'.repeat(33)}.start`, null],
  ])('labelId(%s)', (label, want) => {
    expect(labelId(label, P)).toEqual(want)
  })
})

describe('appliedAlarmsFromAgent', () => {
  const names = [
    { id: 'morning', name: '아침 재즈' },
    { id: 'sleep', name: '  ' },
  ]

  it('매일·요일별·이름 빌리기·.stop과 다른 접두사·test는 무시', () => {
    const agent = [
      `${P}morning.start`,
      "   [{'Hour': 8, 'Minute': 0, 'Weekday': 1}, {'Hour': 8, 'Minute': 0, 'Weekday': 2}, {'Hour': 8, 'Minute': 0, 'Weekday': 0}]",
      `${P}morning.stop`,
      "   [{'Hour': 9, 'Minute': 0, 'Weekday': 1}]",
      `${P}sleep.start`,
      "   {'Hour': 22, 'Minute': 30}",
      `${P}ghost.start`,
      "   {'Hour': 6, 'Minute': 0}",
      `${P}test.start`,
      "   {'Hour': 5, 'Minute': 0}",
      'com.user.jazz',
      "   {'Hour': 7, 'Minute': 0}",
      `${P}weird.start`,
      '   None',
    ].join('\n')
    expect(appliedAlarmsFromAgent(agent, P, names)).toEqual([
      { id: 'morning', name: '아침 재즈', enabled: true, start: '08:00', days: 'MTU' },
      { id: 'sleep', name: 'sleep', enabled: true, start: '22:30', days: 'MTWRFSU' },
      { id: 'ghost', name: 'ghost', enabled: true, start: '06:00', days: 'MTWRFSU' },
    ])
  })

  it('요일 번호 매핑: 1~6 → M~S, 0·7 → U', () => {
    const slots = [0, 1, 2, 3, 4, 5, 6, 7].map((w) => `{'Hour': 8, 'Minute': 0, 'Weekday': ${w}}`).join(', ')
    const r = appliedAlarmsFromAgent(`${P}a.start\n   [${slots}]`, P)
    expect(r.map((a) => a.days)).toEqual(['MTWRFSU'])
    for (const [w, letter] of [[1, 'M'], [2, 'T'], [3, 'W'], [4, 'R'], [5, 'F'], [6, 'S'], [0, 'U'], [7, 'U']] as const) {
      expect(appliedAlarmsFromAgent(`${P}a.start\n   [{'Hour': 8, 'Minute': 0, 'Weekday': ${w}}]`, P)[0]?.days).toBe(letter)
    }
  })

  it('시각이 서로 다른 칸은 입력을 나눔(서버는 만들지 않는 모양이지만 버리지 않음)', () => {
    const r = appliedAlarmsFromAgent(`${P}a.start\n   [{'Hour': 8, 'Minute': 0, 'Weekday': 1}, {'Hour': 9, 'Minute': 0, 'Weekday': 2}]`, P)
    expect(r.map((a) => `${a.start}/${a.days}`)).toEqual(['08:00/M', '09:00/T'])
  })

  it('없음·빈 텍스트 → 빈 목록', () => {
    expect(appliedAlarmsFromAgent('등록된 예약 없음', P)).toEqual([])
    expect(appliedAlarmsFromAgent('', P)).toEqual([])
  })

  it('nextAlarm과 이어서: 화 07:00 기준 → 화 08:00 아침 재즈', () => {
    const agent = `${P}morning.start\n   {'Hour': 8, 'Minute': 0}`
    const n = nextAlarm(appliedAlarmsFromAgent(agent, P, names), new Date(2026, 11, 8, 7, 0))
    expect(n && formatNextAlarm(n)).toBe('화 08:00 아침 재즈')
  })
})

describe('registeredStartIds (M5 3단계 a)', () => {
  it.each<[string, string, string[]]>([
    ['시각을 읽을 수 없는 .start도 셈', `${P}weird.start\n   None`, ['weird']],
    ['시각 줄이 없어도 셈', `${P}bare.start`, ['bare']],
    ['.stop만 있으면 세지 않음', `${P}morning.stop\n   {'Hour': 9, 'Minute': 0}`, []],
    ['test 제외', `${P}test.start\n   {'Hour': 5, 'Minute': 0}`, []],
    ['다른 접두사·예전 라벨 제외', `com.user.jazz\n   {'Hour': 7, 'Minute': 0}\ncom.other.jazz.a.start\n   x`, []],
    ['잘못된 id 제외', `${P}Bad.start\n   {'Hour': 7, 'Minute': 0}`, []],
    ['예약 없음', '등록된 예약 없음', []],
    [
      '여러 개·순서 유지·중복 없음',
      `${P}sleep.start\n   {'Hour': 22, 'Minute': 0}\n${P}morning.start\n   None\n${P}morning.stop\n   x`,
      ['sleep', 'morning'],
    ],
  ])('%s', (_n, agent, want) => {
    expect(registeredStartIds(agent, P)).toEqual(want)
  })
})

describe('stopTargetIds', () => {
  it('라벨 id(.start·.stop) ∪ config id, test·잘못된 id 제외, 중복 제거', () => {
    const agent = `${P}morning.start\n   x\n${P}old.stop\n   x\n${P}test.start\n   x\ncom.user.jazz\n   x`
    expect(stopTargetIds(agent, P, ['sleep', 'morning', 'test', 'Bad!', ''])).toEqual(['morning', 'old', 'sleep'])
  })

  it('예약이 없어도 config id는 대상', () => {
    expect(stopTargetIds('등록된 예약 없음', P, ['a'])).toEqual(['a'])
  })
})
