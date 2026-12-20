/**
 * renderer M5 2단계: 알람 0개면 저장·적용 비활성 + 이유(Q-M5-5 → 가), Tray와 같은 기준의 "적용됨" 문구.
 * 소스 검사로 버튼 배선(재생 테스트·정지에는 0개 규칙을 쓰지 않음)도 확인합니다.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { appliedNextText, emptyDraftReason, newAlarm, pendingText } from '../src/renderer/src/draft'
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

  // #65: 버튼이 포스터(적용·지금 재생해 보기)와 설정 패널(저장(초안)·재생 테스트·재생 정지)로 나뉨. 규칙은 그대로입니다.
  it('저장(초안)·적용만 canStore/canStoreApply, 재생 테스트·정지는 canSave 그대로 (App·Poster·SettingsPanel)', () => {
    const read = (p: string) => readFileSync(resolve(__dirname, '../src/renderer/src', p), 'utf8')
    const app = read('App.tsx')
    const poster = read('poster/Poster.tsx')
    const panel = read('SettingsPanel.tsx')
    expect(app).toContain('const canStore = canSave && !emptyReason')
    expect(app).toContain('const canStoreApply = canApply && !emptyReason')
    expect(app).toContain('canStore={canStore}')
    expect(app).toContain('canStoreApply={canStoreApply}')
    // #67: 바닥의 "저장"(aria-label 저장(초안))은 canStore로 막고 save()를 부름. save()와 ⌘S가 window.jazz.save를 씀
    expect(panel).toMatch(/aria-label="저장\(초안\)"[\s\S]{0,200}disabled=\{!canStore\}[\s\S]{0,300}onClick=\{save\}/)
    expect(panel).toMatch(/const save = \(\): void => \{\s*if \(draft\) void p\.run\('save', \(\) => window\.jazz\.save\(/)
    expect(panel).toMatch(/if \(saveRef\.current\.canStore\) saveRef\.current\.save\(\)/)
    // 알림 카드의 "지금 적용"은 포스터의 "적용"과 같은 조건·호출
    expect(panel).toMatch(/disabled=\{!p\.canStoreApply\}[\s\S]{0,300}window\.jazz\.apply\([\s\S]{0,80}지금 적용/)
    const applyBtn = poster.slice(poster.indexOf('disabled={!canStoreApply}'), poster.indexOf('          적용\n'))
    expect(applyBtn).toContain('window.jazz.apply(')
    // 재생 테스트·지금 재생해 보기·재생 정지 버튼은 여전히 canSave
    expect(panel).toMatch(/disabled=\{!canSave\}[\s\S]{0,400}testPlay[\s\S]{0,200}재생 테스트/)
    expect(poster).toMatch(/disabled=\{!canSave \|\| !a\}[\s\S]{0,400}testPlay[\s\S]{0,200}지금 재생해 보기/)
    expect(panel).toMatch(/disabled=\{!canSave\}[\s\S]{0,200}window\.jazz\.testStop\(\)[\s\S]{0,80}재생 정지/)
    expect(panel).toContain('{emptyReason && <span className="empty-reason">{emptyReason}</span>}')
    expect(poster).toContain('{emptyReason && <span className="tag reason empty-reason">{emptyReason}</span>}')
  })
})

describe('M5 3단계: 설정 창 대기 줄·최근 로그 다시 받기', () => {
  const pending = [{ kind: 'stop' as const }, { kind: 'play' as const, alarmId: 'morning', label: '아침 재즈' }]
  it.each([
    ['apply', '메뉴 막대 동작 대기 중(적용이 끝나면 실행됩니다): 정지, 재생 아침 재즈'],
    ['save', '메뉴 막대 동작 대기 중(저장이 끝나면 실행됩니다): 정지, 재생 아침 재즈'],
    ['test', '메뉴 막대 동작 대기 중(재생 테스트가 끝나면 실행됩니다): 정지, 재생 아침 재즈'],
    ['tray', '메뉴 막대 동작 대기 중(앞선 메뉴 막대 동작이 끝나면 실행됩니다): 정지, 재생 아침 재즈'],
    ['unknown', '메뉴 막대 동작 대기 중(진행 중인 작업이 끝나면 실행됩니다): 정지, 재생 아침 재즈'],
  ] as const)('pendingText %s', (reason, want) => {
    expect(pendingText({ pending, pendingReason: reason })).toBe(want)
  })

  it('이유가 없으면 "진행 중인 작업"(적용이라고 말하지 않음)', () => {
    expect(pendingText({ pending })).toContain('(진행 중인 작업이 끝나면 실행됩니다)')
  })

  it('App.tsx: Tray 동작이 끝나면(actionSeq) 그리고 저장·적용이 취소·실패로 끝나면 상태만 다시 받음, 고정 문구 없음', () => {
    const src = readFileSync(resolve(__dirname, '../src/renderer/src/App.tsx'), 'utf8')
    expect(src).toMatch(/if \(actionSeq > 0\) refreshStatus\(\)/)
    expect(src).toMatch(/\} else \{\s*\/\/[^\n]*\n\s*refreshStatus\(\)/)
    expect(src).not.toContain('(적용이 끝나면 실행됩니다)')
    expect(src).toContain('{pendingText(tray)}')
    expect(src).toContain('메뉴 막대: ✓ {tray.done}')
    // 새 폴링 없음: setInterval은 기존 POST 경과 시계 하나뿐
    expect(src.match(/setInterval\(/g)).toHaveLength(1)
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
