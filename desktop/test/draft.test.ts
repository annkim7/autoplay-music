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
