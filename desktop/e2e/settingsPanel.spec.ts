/**
 * #67 설정 패널(시안 S1~S4): 탭(좌우 화살표)·Tab 가둠, ⌘S 저장(패널이 닫혀 있으면 무반응), 화면 모드(다크·라이트·다시 켜도 유지).
 * 저장은 임시 앱 루트의 alarms.json에만 씁니다(적용 없음). 끝에 초안을 저장된 값과 같게 두어 종료 확인이 뜨지 않습니다.
 */
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './helpers/fixtures'
import { closeSettings, draftTags, ipcBarrier, nameInput, openForm, openSettings, registerExample, withApp } from './helpers/scenario'

const dialog = (win: Page) => win.getByRole('dialog', { name: 'Settings · 설정' })
// e2e는 DOM 타입이 없는 tsconfig라 페이지 쪽 코드는 문자열로 넘깁니다
const prefersDark = (win: Page) => win.evaluate<boolean>("matchMedia('(prefers-color-scheme: dark)').matches")
const backdropSrc = (win: Page) => win.evaluate<string>("document.querySelector('.backdrop img')?.currentSrc ?? ''")
const themeSource = (app: ElectronApplication) => app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)
// Playwright는 기본으로 prefers-color-scheme을 light로 흉내 냅니다. 앱이 정한 값(nativeTheme)을 보려면 흉내를 끕니다.
const noEmulation = (win: Page) => win.emulateMedia({ colorScheme: null })
const focusInDialog = (win: Page) => win.evaluate<boolean>("document.querySelector('[role=\"dialog\"]')?.contains(document.activeElement) ?? false")

test('10. 설정 패널: 탭 화살표·Tab 가둠·⌘S 저장', async ({ tempApp: tmp }) => {
  registerExample(tmp)
  await withApp(tmp, {}, async (app) => {
    const win = await openForm(app)
    await openSettings(win)
    const d = dialog(win)

    // 탭: 알람이 기본, 좌우 화살표로 옮기면 내용도 바뀜
    const alarmsTab = d.getByRole('tab', { name: '알람' })
    await expect(alarmsTab).toHaveAttribute('aria-selected', 'true')
    await expect(d.locator('.alarm-card')).toHaveCount(2)
    await alarmsTab.focus()
    await win.keyboard.press('ArrowRight')
    const appTab = d.getByRole('tab', { name: '앱 설정' })
    await expect(appTab).toHaveAttribute('aria-selected', 'true')
    await expect(appTab).toBeFocused()
    await expect(d.getByRole('radiogroup', { name: '화면 모드' })).toBeVisible()
    await expect(d.locator('.alarm-card').first()).toBeHidden()
    await win.keyboard.press('ArrowRight')
    await expect(d.getByRole('tab', { name: '상태' })).toHaveAttribute('aria-selected', 'true')
    await win.keyboard.press('ArrowLeft')
    await expect(appTab).toHaveAttribute('aria-selected', 'true')

    // Tab 가둠: 앞뒤로 여러 번 눌러도 포커스가 패널 밖으로 나가지 않음(숨긴 탭 안 요소는 건너뜀)
    const seen = new Set<string>()
    for (let i = 0; i < 14; i++) {
      await win.keyboard.press('Tab')
      expect(await focusInDialog(win)).toBe(true)
      seen.add(await win.evaluate<string>("(document.activeElement?.getAttribute('aria-label') ?? '') + '|' + (document.activeElement?.textContent ?? '')"))
    }
    // 한 버튼에 갇히지 않고 여러 요소를 돌아야 함(앱 설정 탭: 닫기·탭·화면 모드·스위치 3개·바닥 버튼)
    expect(seen.size).toBeGreaterThanOrEqual(6)
    for (let i = 0; i < 14; i++) {
      await win.keyboard.press('Shift+Tab')
      expect(await focusInDialog(win)).toBe(true)
    }

    // 파란 기본 체크박스 없음(모두 스위치)
    await expect(d.locator('input[type="checkbox"]')).toHaveCount(0)
    await expect(d.getByRole('switch', { name: '메뉴 막대에 다음 알람 시각 표시' })).toHaveAttribute('aria-checked', 'false')

    // ⌘S: 패널이 열려 있으면 저장(초안)
    await d.getByRole('tab', { name: '알람' }).click()

    // 볼륨: "기본"으로 비우면 흐린 슬라이더, 가운데를 누르면 50으로 정해짐 → 되돌리기
    const vol = d.getByLabel('알람 1 볼륨', { exact: true })
    await d.getByRole('button', { name: '알람 1 볼륨 기본으로' }).click()
    await expect(vol).toHaveClass(/muted/)
    await expect(vol).toBeFocused()
    await expect(d.locator('.alarm-card').first().locator('.vol-num')).toHaveText('기본')
    await vol.click()
    await expect(d.locator('.alarm-card').first().locator('.vol-num')).toHaveText('50')
    await expect(vol).not.toHaveClass(/muted/)
    await expect(d.getByText('저장하지 않은 변경이 있어요')).toBeVisible()
    await d.getByRole('button', { name: '변경 되돌리기' }).click()
    await expect(d.getByText('저장하지 않은 변경이 있어요')).toHaveCount(0)

    const lead = d.getByLabel('미리 깨우기(분)', { exact: true })
    const leadBefore = await lead.inputValue()
    // 되돌리기: 알림 카드가 사라져도 포커스는 패널 안
    await d.getByRole('button', { name: '미리 깨우기(분) 1 늘리기' }).click()
    await d.getByRole('button', { name: '변경 되돌리기' }).click()
    await expect(lead).toHaveValue(leadBefore)
    expect(await focusInDialog(win)).toBe(true)
    await d.getByRole('button', { name: '미리 깨우기(분) 1 늘리기' }).click()
    await expect(lead).not.toHaveValue(leadBefore)
    await expect(d.getByText('저장하지 않은 변경이 있어요')).toBeVisible()
    await win.keyboard.press('Meta+S')
    await expect(draftTags(win).nth(0)).toHaveText('초안: 저장된 설정과 같습니다')
    await expect(d.getByText('적용되지 않은 변경이 있어요')).toBeVisible()

    // 패널이 닫혀 있으면 ⌘S는 아무것도 하지 않음
    await closeSettings(win)
    const name = nameInput(win)
    const nameBefore = await name.inputValue()
    await name.fill(`${nameBefore} E2E`)
    await expect(draftTags(win).nth(0)).toHaveText('초안: 저장하지 않은 변경이 있습니다')
    await win.keyboard.press('Meta+S')
    await expect(draftTags(win).nth(0)).toHaveText('초안: 저장하지 않은 변경이 있습니다')
    await name.fill(nameBefore)
    await expect(draftTags(win).nth(0)).toHaveText('초안: 저장된 설정과 같습니다')
    await ipcBarrier(win)
  })
})

test('11. 화면 모드: 다크를 고르면 prefers-color-scheme·연기 배경이 바뀌고 다시 켜도 유지', async ({ tempApp: tmp }) => {
  registerExample(tmp)
  await withApp(tmp, {}, async (app) => {
    const win = await openForm(app)
    await noEmulation(win)
    expect(await themeSource(app)).toBe('system')
    await openSettings(win)
    const d = dialog(win)
    await d.getByRole('tab', { name: '앱 설정' }).click()
    await d.getByRole('radio', { name: '다크' }).click()
    await expect(d.getByRole('radio', { name: '다크' })).toHaveAttribute('aria-checked', 'true')
    await expect.poll(() => themeSource(app)).toBe('dark')
    await expect.poll(() => prefersDark(win)).toBe(true)
    await expect.poll(() => backdropSrc(win)).toContain('smoke-dark')
    await ipcBarrier(win)
  })
  await withApp(tmp, {}, async (app) => {
    const win = await openForm(app)
    // 다시 켜면 창을 만들기 전에 다크로 정해짐
    expect(await themeSource(app)).toBe('dark')
    await noEmulation(win)
    expect(await prefersDark(win)).toBe(true)
    await expect.poll(() => backdropSrc(win)).toContain('smoke-dark')
    await openSettings(win)
    const d = dialog(win)
    await d.getByRole('tab', { name: '앱 설정' }).click()
    await expect(d.getByRole('radio', { name: '다크' })).toHaveAttribute('aria-checked', 'true')
    // 라이트로 바꾸면 바로 밝은 배경
    await d.getByRole('radio', { name: '라이트' }).click()
    await expect.poll(() => themeSource(app)).toBe('light')
    await expect.poll(() => prefersDark(win)).toBe(false)
    await expect.poll(() => backdropSrc(win)).toContain('smoke-light')
    await ipcBarrier(win)
  })
})
