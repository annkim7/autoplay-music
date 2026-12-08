/** main 네이티브 대화상자(S15·S17·종료·미저장): 기본·취소 버튼이 안전한 쪽인지, 경로를 보여 주는지. showMessageBox는 가짜. */
import type { MessageBoxOptions } from 'electron'
import { describe, expect, it } from 'vitest'
import { createDialogs } from '../src/main/dialogs'

function fake(response: number) {
  const seen: MessageBoxOptions[] = []
  const d = createDialogs(async (o) => (seen.push(o), { response }))
  return { d, seen }
}

describe('dialogs', () => {
  it('모든 대화상자의 기본(Enter)·취소(Esc) 버튼은 0번(취소·기다리기)', async () => {
    const { d, seen } = fake(0)
    const loc = { base: '/copy/scripts', live: ['/real/scripts'], is_live: false }
    expect(await d.confirmCopy(loc)).toBe(false)
    expect(await d.confirmVanishing([{ label: 'com.jazzdev.jazz.sleep.start', reason: 'deleted', id: 'sleep', name: '수면' }])).toBe(false)
    expect(await d.confirmQuitWhileBusy()).toBe('wait')
    expect(await d.confirmDiscard()).toBe(false)
    for (const o of seen) {
      expect(o.defaultId).toBe(0)
      expect(o.cancelId).toBe(0)
    }
    expect(seen.map((o) => o.buttons?.[0])).toStrictEqual(['취소', '취소', '기다리기', '취소'])
  })

  it('1번을 고를 때만 진행 / 강제 종료', async () => {
    const { d } = fake(1)
    expect(await d.confirmCopy({ base: '/a', live: ['/b'], is_live: false })).toBe(true)
    expect(await d.confirmVanishing([])).toBe(true)
    expect(await d.confirmQuitWhileBusy()).toBe('force')
    expect(await d.confirmDiscard()).toBe(true)
  })

  it('복사본 확인은 base·live 경로를, 사라지는 예약은 라벨·이름을 보여 줌', async () => {
    const { d, seen } = fake(0)
    await d.confirmCopy({ base: '/copy/scripts', live: ['/real/scripts', '/old/scripts'], is_live: false })
    expect(seen[0]?.detail).toContain('/copy/scripts')
    expect(seen[0]?.detail).toContain('/real/scripts, /old/scripts')
    await d.confirmVanishing([{ label: 'com.jazzdev.jazz.sleep.start', reason: 'deleted', id: 'sleep', name: '수면' }])
    expect(seen[1]?.message).toContain('1개')
    expect(seen[1]?.detail).toContain('수면 — com.jazzdev.jazz.sleep.start')
    await d.confirmQuitWhileBusy()
    expect(seen[2]?.message).toBe('적용 중입니다 — 그래도 종료할까요?')
  })
})
