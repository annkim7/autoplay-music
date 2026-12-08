/** S17: 사라지는 예약 판정 (순수 함수). 등록된 예약 목록(/api/status agent) 대 새 설정이 등록할 라벨. */
import { describe, expect, it } from 'vitest'
import type { AlarmInput, SettingsInput } from '../src/shared/schema'
import { describeVanishing, desiredLabels, findVanishing, labelPrefix, parseAgentLabels } from '../src/main/vanishing'

const P = labelPrefix('jazzdev')
const alarm = (over: Partial<AlarmInput>): AlarmInput => ({
  id: 'morning',
  name: '아침',
  enabled: true,
  start: '08:00',
  end: '09:00',
  days: 'MTWRFSU',
  query: 'jazz',
  volume: '',
  wake: false,
  ...over,
})
const settings = (...alarms: AlarmInput[]): SettingsInput => ({ wake_lead_min: 5, alarms })

// jazz_settings.py status()의 agent 모양: "<Label>\n   <StartCalendarInterval>"을 "\n"으로 이음
const AGENT = [
  `${P}morning.start`,
  "   {'Hour': 8, 'Minute': 0}",
  `${P}morning.stop`,
  "   {'Hour': 9, 'Minute': 0}",
  `${P}sleep.start`,
  "   [{'Weekday': 1, 'Hour': 22, 'Minute': 0}]",
  `${P}sleep.stop`,
  "   {'Hour': 23, 'Minute': 0}",
].join('\n')

describe('vanishing (S17)', () => {
  it('labelPrefix는 jazz_settings.py PREFIX와 같은 모양', () => {
    expect(P).toBe('com.jazzdev.jazz.')
  })

  it('parseAgentLabels: 들여쓰지 않은 줄만 라벨, 예약 없음 문구는 빈 목록', () => {
    expect(parseAgentLabels(AGENT)).toStrictEqual([`${P}morning.start`, `${P}morning.stop`, `${P}sleep.start`, `${P}sleep.stop`])
    expect(parseAgentLabels('등록된 예약 없음')).toStrictEqual([])
    expect(parseAgentLabels('')).toStrictEqual([])
  })

  it('desiredLabels: 켜진 알람만 .start, 종료 시간이 있으면 .stop, 잘못된 id·test는 새 id라 제외', () => {
    const want = desiredLabels(P, settings(alarm({}), alarm({ id: 'nap', end: '' }), alarm({ id: 'off', enabled: false }), alarm({ id: 'Bad!' }), alarm({ id: 'test' })))
    expect([...want].sort()).toStrictEqual([`${P}morning.start`, `${P}morning.stop`, `${P}nap.start`])
  })

  it('같은 설정이면 사라지는 예약 없음', () => {
    const next = settings(alarm({}), alarm({ id: 'sleep', name: '수면', start: '22:00', end: '23:00' }))
    expect(findVanishing(parseAgentLabels(AGENT), P, next)).toStrictEqual([])
  })

  it('알람 삭제·끄기·종료 시간 지우기를 구분하고 이름을 붙임', () => {
    const current = [
      { id: 'morning', name: '아침', enabled: true, start: '', end: '', days: '', query: '', volume: '', wake: false, malformed: false },
      { id: 'sleep', name: '수면', enabled: true, start: '', end: '', days: '', query: '', volume: '', wake: false, malformed: false },
    ]
    // sleep 삭제
    expect(findVanishing(parseAgentLabels(AGENT), P, settings(alarm({})), current)).toStrictEqual([
      { label: `${P}sleep.start`, reason: 'deleted', id: 'sleep', name: '수면' },
      { label: `${P}sleep.stop`, reason: 'deleted', id: 'sleep', name: '수면' },
    ])
    // morning 끄기, sleep 종료 시간 지우기
    const next = settings(alarm({ enabled: false }), alarm({ id: 'sleep', name: '수면', start: '22:00', end: '' }))
    expect(findVanishing(parseAgentLabels(AGENT), P, next, current).map((v) => [v.label, v.reason])).toStrictEqual([
      [`${P}morning.start`, 'disabled'],
      [`${P}morning.stop`, 'disabled'],
      [`${P}sleep.stop`, 'end-cleared'],
    ])
  })

  it('예전 이름의 예약(접두사가 다름)은 적용 때 백업 후 제거되므로 legacy로 경고', () => {
    const v = findVanishing(['com.user.jazz', `${P}morning.start`], P, settings(alarm({ end: '' })))
    expect(v).toStrictEqual([{ label: 'com.user.jazz', reason: 'legacy' }])
    expect(describeVanishing(v)[0]).toContain('예전 이름')
  })

  it('저장(초안)한 뒤 적용해도 경고가 나옴: 초안이 아니라 등록된 예약과 비교', () => {
    // 초안(alarms.json)에서 이미 sleep을 지웠어도 등록된 예약에는 남아 있으므로 사라짐으로 봅니다.
    const draftOnly = [{ id: 'morning', name: '아침', enabled: true, start: '', end: '', days: '', query: '', volume: '', wake: false, malformed: false }]
    expect(findVanishing(parseAgentLabels(AGENT), P, settings(alarm({})), draftOnly).map((v) => v.label)).toStrictEqual([`${P}sleep.start`, `${P}sleep.stop`])
  })
})
