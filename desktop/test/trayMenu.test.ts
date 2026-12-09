/**
 * Tray 메뉴 템플릿 스냅샷 (ADR-0003 3절, decisions.md M5 "메뉴 템플릿 스냅샷(dirty·broken 표시 포함)").
 * Tray는 "적용됨", 폼은 "초안"으로 기준을 구분하는지 문구로 확인합니다.
 *
 * 스냅샷은 사람이 읽기 쉬운 텍스트로 바꿔 비교합니다: `[x]` 비활성, `→ 동작`, 하위 메뉴는 들여쓰기.
 */
import { describe, expect, it } from 'vitest'
import { nextAlarm } from '../src/main/nextAlarm'
import { buildTrayMenu } from '../src/main/trayMenu'
import type { TrayItem, TrayState } from '../src/main/trayMenu'

function render(items: readonly TrayItem[], indent = ''): string {
  return items
    .map((i) => {
      if (i.type === 'separator') return `${indent}----`
      const act = i.action ? ` → ${i.action.kind === 'play' ? `play(${i.action.alarmId})` : i.action.kind}` : ''
      const line = `${indent}${i.enabled ? '[ ]' : '[x]'} ${i.label}${act}  #${i.id}`
      return i.submenu ? `${line}\n${render(i.submenu, `${indent}    `)}` : line
    })
    .join('\n')
}

const ALARMS = [
  { id: 'morning', name: '아침 재즈', enabled: true, days: 'MTWRFSU', start: '08:00' },
  { id: 'sleep', name: '수면 재즈', enabled: true, days: 'MTWRFSU', start: '22:00' },
]
/** 2026-12-08(화) 07:00 로컬 */
const NOW = new Date(2026, 11, 8, 7, 0)

const BASE: TrayState = {
  mode: 'sandbox',
  sidecarReady: true,
  next: nextAlarm(ALARMS, NOW),
  dirty: false,
  launchdBroken: [],
  playable: ALARMS,
}

const menu = (patch: Partial<TrayState> = {}): string => render(buildTrayMenu({ ...BASE, ...patch }))

describe('buildTrayMenu 스냅샷', () => {
  it('기본', () => {
    expect(menu()).toMatchInlineSnapshot(`
      "[x] 다음 알람: 화 08:00 아침 재즈 (적용됨)  #next-alarm
      ----
      [ ] ▶ 지금 재생  #play
          [ ] 아침 재즈 → play(morning)  #play:morning
          [ ] 수면 재즈 → play(sleep)  #play:sleep
      [ ] ■ 정지 → stop  #stop
      ----
      [ ] 설정 열기 → open-settings  #open-settings
      [ ] 종료 → quit  #quit"
    `)
  })

  it('dirty', () => {
    expect(menu({ dirty: true })).toMatchInlineSnapshot(`
      "[x] 다음 알람: 화 08:00 아침 재즈 (적용됨)  #next-alarm
      [x] ⚠ 미적용 변경 있음  #warn-dirty
      ----
      [ ] ▶ 지금 재생  #play
          [ ] 아침 재즈 → play(morning)  #play:morning
          [ ] 수면 재즈 → play(sleep)  #play:sleep
      [ ] ■ 정지 → stop  #stop
      ----
      [ ] 설정 열기 → open-settings  #open-settings
      [ ] 종료 → quit  #quit"
    `)
  })

  it('broken', () => {
    expect(menu({ launchdBroken: ['sleep'] })).toMatchInlineSnapshot(`
      "[x] 다음 알람: 화 08:00 아침 재즈 (적용됨)  #next-alarm
      [ ] ⚠ 예약 누락: sleep → open-settings  #warn-broken:sleep
      ----
      [ ] ▶ 지금 재생  #play
          [ ] 아침 재즈 → play(morning)  #play:morning
          [ ] 수면 재즈 → play(sleep)  #play:sleep
      [ ] ■ 정지 → stop  #stop
      ----
      [ ] 설정 열기 → open-settings  #open-settings
      [ ] 종료 → quit  #quit"
    `)
  })

  it('dirty + broken', () => {
    expect(menu({ dirty: true, launchdBroken: ['morning', 'sleep'] })).toMatchInlineSnapshot(`
      "[x] 다음 알람: 화 08:00 아침 재즈 (적용됨)  #next-alarm
      [x] ⚠ 미적용 변경 있음  #warn-dirty
      [ ] ⚠ 예약 누락: morning → open-settings  #warn-broken:morning
      [ ] ⚠ 예약 누락: sleep → open-settings  #warn-broken:sleep
      ----
      [ ] ▶ 지금 재생  #play
          [ ] 아침 재즈 → play(morning)  #play:morning
          [ ] 수면 재즈 → play(sleep)  #play:sleep
      [ ] ■ 정지 → stop  #stop
      ----
      [ ] 설정 열기 → open-settings  #open-settings
      [ ] 종료 → quit  #quit"
    `)
  })

  it('적용된 알람 없음', () => {
    expect(menu({ next: null })).toMatchInlineSnapshot(`
      "[x] 적용된 알람 없음  #next-alarm
      ----
      [ ] ▶ 지금 재생  #play
          [ ] 아침 재즈 → play(morning)  #play:morning
          [ ] 수면 재즈 → play(sleep)  #play:sleep
      [ ] ■ 정지 → stop  #stop
      ----
      [ ] 설정 열기 → open-settings  #open-settings
      [ ] 종료 → quit  #quit"
    `)
  })

  it('live-readonly', () => {
    expect(menu({ mode: 'live-readonly' })).toMatchInlineSnapshot(`
      "[x] 다음 알람: 화 08:00 아침 재즈 (적용됨)  #next-alarm
      ----
      [x] ▶ 지금 재생  #play
          [x] 아침 재즈 → play(morning)  #play:morning
          [x] 수면 재즈 → play(sleep)  #play:sleep
      [x] ■ 정지 → stop  #stop
      [x] 읽기 전용 모드라 재생·정지를 쓸 수 없음  #play-stop-reason
      ----
      [ ] 설정 열기 → open-settings  #open-settings
      [ ] 종료 → quit  #quit"
    `)
  })

  it('사이드카 미준비', () => {
    expect(menu({ sidecarReady: false })).toMatchInlineSnapshot(`
      "[x] 다음 알람: 화 08:00 아침 재즈 (적용됨)  #next-alarm
      ----
      [x] ▶ 지금 재생  #play
          [x] 아침 재즈 → play(morning)  #play:morning
          [x] 수면 재즈 → play(sleep)  #play:sleep
      [ ] ■ 정지 → stop  #stop
      [x] 설정 서버 준비 중이라 재생할 수 없음  #play-reason
      ----
      [ ] 설정 열기 → open-settings  #open-settings
      [ ] 종료 → quit  #quit"
    `)
  })

  it('live는 sandbox와 같은 메뉴', () => {
    expect(menu({ mode: 'live' })).toBe(menu())
  })

  it('항목 id가 겹치지 않음', () => {
    const ids: string[] = []
    const walk = (xs: readonly TrayItem[]): void => {
      for (const x of xs) {
        ids.push(x.id)
        if (x.submenu) walk(x.submenu)
      }
    }
    walk(buildTrayMenu({ ...BASE, dirty: true, launchdBroken: ['morning', 'sleep'], mode: 'live-readonly' }))
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('Tray 문구는 "적용됨"이고 "초안"이 아님', () => {
    const all = menu({ dirty: true })
    expect(all).toContain('(적용됨)')
    expect(all).not.toContain('초안')
  })
})
