/**
 * M6 P2 E2E 시나리오 4 (#57): 대화상자 계약. 앱은 창이 있으면 `dialog.showMessageBox(win, opts)` 두 인자로 부르고,
 * 모든 확인에서 기본(Enter)·취소(Esc) 버튼이 0번(안전한 쪽)입니다(dialogs.ts). 스텁(helpers/dialogStub.ts)이 받은
 * 인자를 그대로 확인합니다. 경로는 "초안이 있는 창 닫기"(DraftGuard.onWindowClose) — 종료(시나리오 5)와 다른 길입니다.
 */
import type { ElectronApplication } from '@playwright/test'
import { hasExited } from './helpers/app'
import { dialogCalls } from './helpers/dialogStub'
import { expect, test } from './helpers/fixtures'
import { draftTags, expectSafeDialog, ipcBarrier, openForm, waitDialogs, withApp } from './helpers/scenario'

const windowCount = (app: ElectronApplication): Promise<number> =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length)

test('4. 대화상자 계약: (win, opts)로 받고 title·buttons·defaultId 0·cancelId 0, 응답대로 동작', async ({ tempApp: tmp }) => {
  await withApp(tmp, { dialogs: [0, 1] }, async (app) => {
    const win = await openForm(app)
    const name = win.locator('table.editor tbody tr').nth(0).locator('input[type="text"]').first()
    await name.fill('아침 재즈 E2E')
    await expect(draftTags(win).nth(0)).toHaveText('초안: 저장하지 않은 변경이 있습니다')
    await ipcBarrier(win) // main의 DraftGuard가 dirty를 받은 뒤에 닫기

    // 1) 닫기 → 미저장 확인 → 0(취소): 창이 그대로
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())
    const first = await waitDialogs(app, 1)
    expectSafeDialog(first[0], '저장하지 않은 변경', ['취소', '버리고 닫기'])
    expect(first[0]?.type).toBe('question')
    expect(first[0]?.message).toBe('편집 중인 초안을 저장하지 않았습니다. 버리고 닫을까요?')
    expect(first[0]?.response).toBe(0)
    expect(await windowCount(app)).toBe(1)
    await expect(name).toHaveValue('아침 재즈 E2E')

    // 2) 다시 닫기 → 1(버리고 닫기): 창이 닫히고 앱은 남음(macOS는 Tray로 남음, ADR-0003 5절)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())
    const both = await waitDialogs(app, 2)
    expectSafeDialog(both[1], '저장하지 않은 변경', ['취소', '버리고 닫기'])
    expect(both[1]?.response).toBe(1)
    await expect.poll(() => windowCount(app)).toBe(0)
    expect(hasExited(app)).toBe(false)
    expect(await dialogCalls(app)).toHaveLength(2)
  })
})
