/** 편집 폼 초안 모델(renderer 순수 함수)과 화면 문구: "초안" / "적용됨" 구분, 쓰기 버튼 이유. */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AppStateStore } from '../src/main/appState'
import type { LiveLocation } from '../src/main/liveLocation'
import type { ConfigView } from '../src/shared/schema'
import { draftFromConfig, draftStatus, isDirty, newAlarm, toggleDay, toPayload } from '../src/renderer/src/draft'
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
