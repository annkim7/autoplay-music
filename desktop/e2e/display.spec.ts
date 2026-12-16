/**
 * M6 P2 E2E 시나리오 6 (#57): 폼의 "초안"/"적용됨" 표시와 배너, CSP 위반 0.
 * 문구는 renderer의 draft.ts(draftStatus·appliedNextText)와 banners.ts에서 옵니다.
 * - 6a: 준비만 한 dev-home(적용 기록 없음) → "적용 안 됨" + "적용되지 않은 변경" 배너 → 초안 고침·되돌림 → 적용
 *       → "적용됨" + Tray 기준 다음 알람(`onTrayState`)
 * - 6b: broken 픽스처(state/launchd_broken.json) → "등록되지 않은 예약" 배너
 * CSP: 콘솔 메시지와 창 안 securitypolicyviolation 이벤트를 함께 봅니다(helpers/scenario.ts watchCsp).
 */
import { dialogCalls } from './helpers/dialogStub'
import { expect, test } from './helpers/fixtures'
import { banner, draftTags, ipcBarrier, markBroken, openForm, outcome, P, watchCsp, withApp } from './helpers/scenario'

test('6a. no CSP violations — 초안·적용됨 표시와 배너가 적용 전후로 바뀌고 CSP 위반 0', async ({ tempApp: tmp }) => {
  await withApp(tmp, {}, async (app) => {
    const csp = watchCsp(await app.firstWindow())
    const win = await openForm(app)
    await csp.arm()
    const tags = draftTags(win)

    // 적용 전
    await expect(tags.nth(0)).toHaveText('초안: 저장된 설정과 같습니다')
    await expect(tags.nth(1)).toHaveText('적용 안 됨: 저장된 설정이 아직 실제 예약에 적용되지 않았습니다')
    await expect(tags.nth(2)).toHaveText('적용됨: 다음 알람 없음')
    await expect(banner(win, '개발용 sandbox')).toBeVisible()
    await expect(banner(win, '적용되지 않은 변경')).toBeVisible()
    await expect(banner(win, '복사본에서 실행 중')).toHaveCount(0)

    // 초안 고침 → 되돌림
    const name = win.locator('table.editor tbody tr').nth(0).locator('input[type="text"]').first()
    await name.fill('아침 재즈 E2E')
    await expect(tags.nth(0)).toHaveText('초안: 저장하지 않은 변경이 있습니다')
    await expect(tags.nth(0)).toHaveClass(/warn/)
    await win.getByRole('button', { name: '변경 되돌리기' }).click()
    await expect(tags.nth(0)).toHaveText('초안: 저장된 설정과 같습니다')
    await ipcBarrier(win)

    // 적용(확인 대화상자 없음: 복사본 아님, 지워지는 예약 없음)
    await win.getByRole('button', { name: '저장하고 적용' }).click()
    await expect(outcome(win)).toContainText('저장하고 적용 완료', { timeout: 60_000 })
    await expect(tags.nth(1)).toHaveText('적용됨: 저장된 설정이 실제 예약과 같습니다')
    await expect(tags.nth(1)).toHaveClass(/ok/)
    await expect(banner(win, '적용되지 않은 변경')).toHaveCount(0)
    // Tray와 같은 기준(등록된 예약)의 다음 알람이 생김
    await expect(tags.nth(2)).toHaveText(/^적용됨: (?!다음 알람 없음|불러오는 중).+/)

    expect(await dialogCalls(app)).toStrictEqual([])
    expect(await csp.read()).toStrictEqual([])
  })
})

test('6b. broken 배너: 롤백 재등록까지 실패한 예약을 보여 주고 CSP 위반 0', async ({ tempApp: tmp }) => {
  markBroken(tmp, [`${P}sleep.start`])
  await withApp(tmp, {}, async (app) => {
    const csp = watchCsp(await app.firstWindow())
    const win = await openForm(app)
    await csp.arm()
    const b = banner(win, '등록되지 않은 예약')
    await expect(b).toBeVisible()
    await expect(b).toContainText(`롤백 재등록까지 실패한 예약: ${P}sleep.start`)
    await expect(b).toHaveAttribute('role', 'alert')
    expect(await csp.read()).toStrictEqual([])
  })
})
