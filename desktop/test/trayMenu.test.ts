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

  it('M5 2단계: 등록된 예약을 아직 받지 못함', () => {
    expect(menu({ next: null, loading: true })).toMatchInlineSnapshot(`
      "[x] 다음 알람: 불러오는 중  #next-alarm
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

  it('M5 2단계: 적용 중 대기(재생·정지) + 알림', () => {
    expect(
      menu({
        pending: [{ kind: 'stop' }, { kind: 'play', alarmId: 'morning', label: '아침 재즈' }],
        pendingReason: 'apply',
        notice: '재생하지 못함: 설정 서버가 준비되지 않았습니다',
      }),
    ).toMatchInlineSnapshot(`
      "[x] 다음 알람: 화 08:00 아침 재즈 (적용됨)  #next-alarm
      ----
      [ ] ▶ 지금 재생  #play
          [ ] 아침 재즈 → play(morning)  #play:morning
          [ ] 수면 재즈 → play(sleep)  #play:sleep
      [ ] ■ 정지 → stop  #stop
      [x] ⏳ 적용이 끝나면 실행됩니다  #pending
      [x]     ■ 정지  #pending:0
      [x]     ▶ 재생: 아침 재즈  #pending:1
      [x] ⚠ 재생하지 못함: 설정 서버가 준비되지 않았습니다  #notice
      ----
      [ ] 설정 열기 → open-settings  #open-settings
      [ ] 종료 → quit  #quit"
    `)
  })

  it('M5 2단계: live-readonly에서는 대기 항목을 보이지 않음', () => {
    expect(menu({ mode: 'live-readonly', pending: [{ kind: 'stop' }] })).not.toContain('적용이 끝나면')
  })

  it('M5 2단계: 재생할 알람이 0개면 "지금 재생" 비활성', () => {
    expect(menu({ playable: [] })).toMatchInlineSnapshot(`
      "[x] 다음 알람: 화 08:00 아침 재즈 (적용됨)  #next-alarm
      ----
      [x] ▶ 지금 재생  #play
      [ ] ■ 정지 → stop  #stop
      ----
      [ ] 설정 열기 → open-settings  #open-settings
      [ ] 종료 → quit  #quit"
    `)
  })

  // ---------- M5 3단계 (남경 님 결정 19:51·20:09) ----------

  it.each([
    ['apply', '⏳ 적용이 끝나면 실행됩니다'],
    ['save', '⏳ 저장이 끝나면 실행됩니다'],
    ['test', '⏳ 재생 테스트가 끝나면 실행됩니다'],
    ['tray', '⏳ 앞선 메뉴 막대 동작이 끝나면 실행됩니다'],
    ['unknown', '⏳ 진행 중인 작업이 끝나면 실행됩니다'],
  ] as const)('M5 3단계: 대기 이유 %s → "%s"', (reason, header) => {
    const items = buildTrayMenu({ ...BASE, pending: [{ kind: 'stop' }], pendingReason: reason })
    expect(items.find((i) => i.id === 'pending')?.label).toBe(header)
  })

  it('M5 3단계: 이유를 주지 않으면 "진행 중인 작업"(적용이라고 말하지 않음)', () => {
    const items = buildTrayMenu({ ...BASE, pending: [{ kind: 'stop' }] })
    expect(items.find((i) => i.id === 'pending')?.label).toBe('⏳ 진행 중인 작업이 끝나면 실행됩니다')
  })

  it('M5 3단계: 대기 동작이 여러 개여도 이유 머리 줄은 하나(차례로 실행), 동작은 순서대로', () => {
    expect(
      menu({
        pending: [
          { kind: 'stop' },
          { kind: 'play', alarmId: 'morning', label: '아침 재즈' },
          { kind: 'play', alarmId: 'sleep', label: '수면 재즈' },
        ],
        pendingReason: 'save',
      }),
    ).toMatchInlineSnapshot(`
      "[x] 다음 알람: 화 08:00 아침 재즈 (적용됨)  #next-alarm
      ----
      [ ] ▶ 지금 재생  #play
          [ ] 아침 재즈 → play(morning)  #play:morning
          [ ] 수면 재즈 → play(sleep)  #play:sleep
      [ ] ■ 정지 → stop  #stop
      [x] ⏳ 저장이 끝나면 실행됩니다  #pending
      [x]     ■ 정지  #pending:0
      [x]     ▶ 재생: 아침 재즈  #pending:1
      [x]     ▶ 재생: 수면 재즈  #pending:2
      ----
      [ ] 설정 열기 → open-settings  #open-settings
      [ ] 종료 → quit  #quit"
    `)
  })

  it('M5 3단계 b: 동작이 끝나면 ✓ 결과(실패 ⚠가 있으면 ⚠만)', () => {
    expect(menu({ done: '19:48 정지 실행됨' })).toMatchInlineSnapshot(`
      "[x] 다음 알람: 화 08:00 아침 재즈 (적용됨)  #next-alarm
      ----
      [ ] ▶ 지금 재생  #play
          [ ] 아침 재즈 → play(morning)  #play:morning
          [ ] 수면 재즈 → play(sleep)  #play:sleep
      [ ] ■ 정지 → stop  #stop
      [x] ✓ 19:48 정지 실행됨  #done
      ----
      [ ] 설정 열기 → open-settings  #open-settings
      [ ] 종료 → quit  #quit"
    `)
    const both = menu({ done: '19:48 정지 실행됨', notice: '정지: 정지하지 못한 알람: sleep' })
    expect(both).toContain('⚠ 정지: 정지하지 못한 알람: sleep')
    expect(both).not.toContain('✓')
  })

  it('M5 3단계 a: 등록된 시작 예약이 없으면(받은 뒤) dirty 경고를 숨김', () => {
    expect(menu({ next: null, hasApplied: false, dirty: true })).toMatchInlineSnapshot(`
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

  it('M5 3단계 a: 아직 못 받았으면(loading) dirty 경고는 예전대로', () => {
    expect(menu({ next: null, loading: true, hasApplied: false, dirty: true })).toContain('⚠ 미적용 변경 있음')
  })

  it('M5 3단계 a: 등록된 예약이 있는데(시각을 못 읽어 next가 없어도) 초안이 다르면 경고', () => {
    expect(menu({ next: null, hasApplied: true, dirty: true })).toContain('⚠ 미적용 변경 있음')
    expect(menu({ hasApplied: true, dirty: true })).toContain('⚠ 미적용 변경 있음')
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
