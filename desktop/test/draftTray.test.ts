/**
 * renderer M5 2단계: 알람 0개면 저장·적용 비활성 + 이유(Q-M5-5 → 가), Tray와 같은 기준의 "적용됨" 문구.
 * 소스 검사로 버튼 배선(재생 테스트·정지에는 0개 규칙을 쓰지 않음)도 확인합니다.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { appliedNextText, emptyDraftReason, newAlarm } from '../src/renderer/src/draft'
import { NO_ALARMS_MESSAGE, parseSettingsInput } from '../src/shared/schema'

describe('emptyDraftReason (Q-M5-5)', () => {
  it('알람 0개면 main 검증과 같은 문장', () => {
    expect(emptyDraftReason({ alarms: [] })).toBe('알람은 하나 이상 있어야 합니다')
    expect(emptyDraftReason({ alarms: [] })).toBe(NO_ALARMS_MESSAGE)
    const main = parseSettingsInput({ wake_lead_min: 5, alarms: [] })
    expect(main).toEqual({ ok: false, error: NO_ALARMS_MESSAGE })
  })

  it('1개 이상이거나 초안이 없으면 이유 없음', () => {
    expect(emptyDraftReason({ alarms: [newAlarm()] })).toBeUndefined()
    expect(emptyDraftReason(undefined)).toBeUndefined()
  })

  it('App.tsx: 저장(초안)·저장하고 적용만 canStore/canStoreApply, 재생 테스트·정지는 canSave 그대로', () => {
    const src = readFileSync(resolve(__dirname, '../src/renderer/src/App.tsx'), 'utf8')
    expect(src).toContain('const canStore = canSave && !emptyReason')
    expect(src).toContain('const canStoreApply = canApply && !emptyReason')
    const saveBtn = src.slice(src.indexOf('disabled={!canStore}'), src.indexOf('저장(초안)\n'))
    expect(saveBtn).toContain("window.jazz.save(")
    const applyBtn = src.slice(src.indexOf('disabled={!canStoreApply}'), src.indexOf('저장하고 적용\n'))
    expect(applyBtn).toContain('window.jazz.apply(')
    // 재생 테스트·재생 정지 버튼은 여전히 canSave
    expect(src).toMatch(/disabled=\{!canSave\}[\s\S]{0,400}testPlay[\s\S]{0,200}재생 테스트/)
    expect(src).toMatch(/disabled=\{!canSave\}[^\n]*testStop/)
    expect(src).toContain('{emptyReason && <span className="reason empty-reason">{emptyReason}</span>}')
  })
})

describe('appliedNextText', () => {
  it.each<[string, Parameters<typeof appliedNextText>[0], string]>([
    ['불러오기 전', undefined, '적용됨: 불러오는 중'],
    ['다음 알람 있음', { nextAlarm: '화 08:00 아침 재즈' }, '적용됨: 화 08:00 아침 재즈'],
    ['없음', {}, '적용됨: 다음 알람 없음'],
  ])('%s', (_n, t, want) => {
    expect(appliedNextText(t)).toBe(want)
  })
})
