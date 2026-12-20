/** 설정 패널(#67, 시안 S1~S4)의 순수 함수: 미리 깨우기 −/+, 볼륨 표시, Mac 깨우기 충돌, 상태 탭 문자열 나누기. */
import { describe, expect, it } from 'vitest'
import { rangePhrase, stepLead, volumeView, wakeConflicts } from '../src/renderer/src/draft'
import { parseAgents, parsePmset, plistName } from '../src/renderer/src/statusView'

describe('stepLead (미리 깨우기 −/+)', () => {
  it.each<[string, number, string]>([
    ['5', 1, '6'],
    ['5', -1, '4'],
    ['0', -1, '0'],
    ['60', 1, '60'],
    ['59', 1, '60'],
    [' 7 ', 1, '8'],
    ['', 1, '5'],
    ['abc', -1, '5'],
    ['-3', 1, '5'],
    ['99', 1, '60'],
  ])('%j %+d → %s', (v, d, want) => {
    expect(stepLead(v, d)).toBe(want)
  })
})

describe('volumeView', () => {
  it('빈 값은 "기본"(볼륨을 바꾸지 않음)', () => {
    expect(volumeView('')).toStrictEqual({ isDefault: true, slider: 50, label: '기본', invalid: false })
    expect(volumeView('  ')).toMatchObject({ isDefault: true })
  })
  it('0~100 정수는 그대로', () => {
    expect(volumeView('30')).toStrictEqual({ isDefault: false, slider: 30, label: '30', invalid: false })
    expect(volumeView('0')).toMatchObject({ slider: 0, label: '0' })
    expect(volumeView('100')).toMatchObject({ slider: 100 })
    expect(volumeView('007')).toMatchObject({ slider: 7, label: '7' })
  })
  it('범위 밖·숫자 아님은 잘못된 값으로 표시', () => {
    expect(volumeView('101')).toMatchObject({ invalid: true, label: '101' })
    expect(volumeView('loud')).toMatchObject({ invalid: true, label: 'loud', slider: 50 })
    expect(volumeView('-1')).toMatchObject({ invalid: true })
  })
})

describe('wakeConflicts', () => {
  const a = (key: string, enabled: boolean, wake: boolean) => ({ key, enabled, wake })
  it('켜진 알람 중 깨우기가 2개 이상일 때만', () => {
    expect(wakeConflicts([a('1', true, true), a('2', true, false)])).toStrictEqual([])
    expect(wakeConflicts([a('1', true, true), a('2', true, true)])).toStrictEqual(['1', '2'])
    expect(wakeConflicts([a('1', true, true), a('2', false, true)])).toStrictEqual([])
    expect(wakeConflicts([])).toStrictEqual([])
  })
})

describe('rangePhrase', () => {
  it('끝이 비면 시작만', () => {
    expect(rangePhrase('08:00', '08:30')).toBe('08:00 – 08:30')
    expect(rangePhrase('08:00', '')).toBe('08:00 –')
  })
})

describe('parsePmset', () => {
  it('사이드카의 "(예약 없음)"', () => {
    expect(parsePmset('(예약 없음)')).toStrictEqual({ state: 'none' })
    expect(parsePmset('')).toStrictEqual({ state: 'none' })
  })
  it('가짜 pmset 출력(반복 깨우기 한 줄)', () => {
    const text = 'Repeating power events:\n  wakepoweron at 7:55AM weekdays only\n'
    expect(parsePmset(text)).toStrictEqual({ state: 'set', line: 'wakepoweron at 7:55AM weekdays only' })
  })
  it('실제 pmset 모양: 반복 + 일회성 예약이 함께 있어도 반복 줄만', () => {
    const text = [
      'Repeating power events:',
      '  wakeorpoweron at 7:55AM every day',
      'Scheduled power events:',
      ' [0]  wake at 12/21/2026 07:00:00 by com.apple.alarm.user-invisible-com.apple.calaccessd',
    ].join('\n')
    expect(parsePmset(text)).toStrictEqual({ state: 'set', line: 'wakeorpoweron at 7:55AM every day' })
  })
  it('일회성 예약만 있고 반복 깨우기가 없으면 none', () => {
    const text = 'Scheduled power events:\n [0]  wake at 12/21/2026 07:00:00 by com.apple.alarm\n'
    expect(parsePmset(text)).toStrictEqual({ state: 'none' })
  })
  it('반복이 잠자기·종료뿐이면 none', () => {
    expect(parsePmset('Repeating power events:\n  sleep at 11:00PM every day\n')).toStrictEqual({ state: 'none' })
  })
})

describe('parseAgents', () => {
  it('"등록된 예약 없음"·빈 문자열', () => {
    expect(parseAgents('등록된 예약 없음')).toStrictEqual([])
    expect(parseAgents('')).toStrictEqual([])
  })
  it('사이드카 형식: 라벨 줄 + 들여쓴 일정 줄 (접두사는 sandbox든 계정 이름이든 상관없음)', () => {
    const text = [
      'com.jazzdev.jazz.morning.start',
      "   [{'Hour': 8, 'Minute': 0, 'Weekday': 1}, {'Hour': 8, 'Minute': 0, 'Weekday': 2}]",
      'com.annkim.jazz.sleep.start',
      "   {'Hour': 22, 'Minute': 0}",
    ].join('\n')
    expect(parseAgents(text)).toStrictEqual([
      { label: 'com.jazzdev.jazz.morning.start', schedule: "[{'Hour': 8, 'Minute': 0, 'Weekday': 1}, {'Hour': 8, 'Minute': 0, 'Weekday': 2}]" },
      { label: 'com.annkim.jazz.sleep.start', schedule: "{'Hour': 22, 'Minute': 0}" },
    ])
  })
  it('일정이 None이어도 라벨은 남김', () => {
    expect(parseAgents('com.x.jazz.a\n   None')).toStrictEqual([{ label: 'com.x.jazz.a', schedule: 'None' }])
  })
})

describe('plistName', () => {
  it('확장자를 회색 조각으로', () => {
    expect(plistName('com.jazzdev.jazz.morning.start')).toStrictEqual({ base: 'com.jazzdev.jazz.morning.start', ext: '.plist' })
    expect(plistName('a.plist')).toStrictEqual({ base: 'a', ext: '.plist' })
  })
})
