/**
 * #65 포스터 화면: ± 5분, 타임라인으로 알람 고르기, 설정 패널 접근성(열면 닫기 버튼에 포커스, Esc로 닫고 여는 버튼으로 복귀).
 * 저장·적용은 하지 않습니다(다른 시나리오가 봄). ±를 되돌려 끝나므로 종료 확인이 뜨지 않습니다.
 */
import { expect, test } from './helpers/fixtures'
import { draftTags, ipcBarrier, nameInput, openForm, registerExample, withApp } from './helpers/scenario'

test('9. 포스터: ±5분·타임라인 선택·설정 패널 Esc와 포커스 복귀', async ({ tempApp: tmp }) => {
  registerExample(tmp)
  await withApp(tmp, {}, async (app) => {
    const win = await openForm(app)
    const start = win.getByLabel('시작 시각', { exact: true })
    await expect(nameInput(win)).toHaveValue('아침 재즈')
    const before = await start.inputValue()

    // ± 5분
    await win.getByRole('button', { name: '시작 5분 늦추기' }).click()
    await expect(start).not.toHaveValue(before)
    await expect(draftTags(win).nth(0)).toHaveText('초안: 저장하지 않은 변경이 있습니다')
    await win.getByRole('button', { name: '시작 5분 당기기' }).click()
    await expect(start).toHaveValue(before)

    // 타임라인 막대로 다른 알람 고르기
    await win.getByRole('button', { name: '수면 재즈 선택' }).click()
    await expect(nameInput(win)).toHaveValue('수면 재즈')
    await expect(win.getByRole('button', { name: '수면 재즈 선택' })).toHaveAttribute('aria-pressed', 'true')

    // 설정 패널: 열면 닫기 버튼에 포커스, Esc로 닫으면 여는 버튼으로 포커스
    const opener = win.getByRole('button', { name: 'Settings · 설정' })
    await opener.click()
    const dialog = win.getByRole('dialog', { name: 'Settings · 설정' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: '닫기' })).toBeFocused()
    await win.keyboard.press('Escape')
    await expect(win.getByRole('dialog')).toHaveCount(0)
    await expect(opener).toBeFocused()

    // ± 를 되돌렸으므로 초안은 저장값과 같음(선택만 바뀜) → 종료 확인 없음
    await expect(draftTags(win).nth(0)).toHaveText('초안: 저장된 설정과 같습니다')
    await ipcBarrier(win)
  })
})
