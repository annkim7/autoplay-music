/**
 * M6 P2 E2E 시나리오 5 (#57): 종료 확인(quitGuard.ts). 진짜 Cmd+Q 키 입력은 수동 체크리스트 몫이고, 여기서는
 * main에서 `app.quit()`을 불러 같은 before-quit 흐름을 탑니다.
 * - 5a: 미저장 초안 → "저장하지 않은 변경"에서 취소 → 종료 취소(앱·사이드카 그대로)
 * - 5b: 신호로 푸는 osascript(관리자 암호 창 대기 흉내, helpers/scenario.ts gateOsascript)로 적용 POST를 붙잡은 상태
 *       → "적용 중" → 기다리기 → 테스트가 풀어 준 뒤 POST가 끝나면 스스로 종료.
 *       고정 시간으로 자게 하면 quit 전에 풀릴 수 있어(레이스), 확인이 끝날 때까지 붙잡아 둡니다.
 * - 5c (#60 실기기 10단계): 폼을 **고친 뒤** 적용(예전 "저장하고 적용") → 붙잡힌 동안 종료 → 첫 창이 "적용 중"(미저장 초안 창 없음),
 *       초안 배지는 "처리 중". 기다리기 → 풀어 주면 스스로 종료
 * - 5d (#60): 처리 중에는 편집 입력이 잠기고, 끝나면 다시 풀림
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { hasExited, readCalls, waitForExit } from './helpers/app'
import { dialogCalls, expectNoUnexpectedDialogs } from './helpers/dialogStub'
import { expect, test } from './helpers/fixtures'
import {
  applyButton,
  closeSettings,
  draftTags,
  expectSafeDialog,
  gateOsascript,
  ipcBarrier,
  listBackups,
  nameInput,
  openForm,
  openSettings,
  outcome,
  releaseOsascript,
  revertDraft,
  SLOW_MARK,
  stateDir,
  waitDialogs,
  withApp,
} from './helpers/scenario'

test('5a. 종료: 미저장 초안이면 확인, 취소하면 종료하지 않음', async ({ tempApp: tmp }) => {
  await withApp(tmp, { dialogs: [0] }, async (app) => {
    const win = await openForm(app)
    await nameInput(win).fill('아침 재즈 E2E')
    await expect(draftTags(win).nth(0)).toHaveText('초안: 저장하지 않은 변경이 있습니다')
    await ipcBarrier(win)

    await app.evaluate(({ app: a }) => a.quit())
    const calls = await waitDialogs(app, 1)
    expectSafeDialog(calls[0], '저장하지 않은 변경', ['취소', '버리고 닫기'])
    expect(calls[0]?.response).toBe(0)
    // 종료 취소: 앱·창·사이드카 그대로(적용 버튼이 계속 켜져 있음 = 사이드카 ready)
    expect(hasExited(app)).toBe(false)
    await expect(applyButton(win)).toBeEnabled()

    // 정리: 초안을 되돌린 뒤 정상 종료(withApp → closeApp)
    await revertDraft(win)
    await expect(draftTags(win).nth(0)).toHaveText('초안: 저장된 설정과 같습니다')
    await ipcBarrier(win)
  })
})

test('5b. 종료: 적용 POST가 osascript에서 대기 중이면 "적용 중" 확인, 기다리기면 끝난 뒤 종료', async ({ tempApp: tmp }) => {
  test.setTimeout(150_000)
  gateOsascript(tmp)
  await withApp(tmp, { dialogs: [0] }, async (app) => {
    try {
      const win = await openForm(app)
      await applyButton(win).click()
      // POST가 가짜 osascript(관리자 권한 pmset)에서 붙잡혀 있음(풀어 줄 때까지 그대로)
      await expect.poll(() => readCalls(tmp).includes(SLOW_MARK), { timeout: 45_000 }).toBe(true)

      await app.evaluate(({ app: a }) => a.quit())
      const calls = await waitDialogs(app, 1)
      expectSafeDialog(calls[0], '적용 중', ['기다리기', '강제 종료'])
      expect(calls[0]?.message).toBe('적용 중입니다 — 그래도 종료할까요?')
      expect(calls[0]?.response).toBe(0)
      // 아직 붙잡혀 있는 동안: 예상 밖 대화상자 0, 앱은 살아 있고 POST는 끝나지 않음(가짜 pmset 기록 없음)
      await expectNoUnexpectedDialogs(app)
      expect(await dialogCalls(app)).toHaveLength(1)
      expect(hasExited(app)).toBe(false)
      expect(readCalls(tmp).some((l) => l.startsWith('pmset repeat '))).toBe(false)

      // 풀어 줌 → POST가 끝난 뒤 스스로 종료(강제 종료 아님)
      releaseOsascript(tmp)
      const code = await waitForExit(app, 90_000)
      expect(code).toBe(0)
    } finally {
      releaseOsascript(tmp) // 단언이 실패해도 붙잡힌 osascript를 풂(withApp의 종료 정리보다 먼저). 다시 써도 무해
    }
  })
  // POST가 끝까지 처리됨: 풀린 뒤 가짜 pmset 기록, 적용 기록·백업 생김
  const calls = readCalls(tmp)
  const mark = calls.indexOf(SLOW_MARK)
  expect(mark).toBeGreaterThanOrEqual(0)
  expect(calls.slice(mark).some((l) => l.startsWith('pmset repeat '))).toBe(true)
  expect(existsSync(join(stateDir(tmp), 'applied.json'))).toBe(true)
  expect(listBackups(tmp)).toHaveLength(1)
})

test('5c. 종료: 고친 초안을 저장하고 적용하는 중이면 첫 확인이 "적용 중"(미저장 초안 창 없음)', async ({ tempApp: tmp }) => {
  test.setTimeout(150_000)
  gateOsascript(tmp)
  await withApp(tmp, { dialogs: [0] }, async (app) => {
    try {
      const win = await openForm(app)
      await nameInput(win).fill('아침 재즈 E2E')
      await expect(draftTags(win).nth(0)).toHaveText('초안: 저장하지 않은 변경이 있습니다')
      await ipcBarrier(win)

      await applyButton(win).click()
      await expect.poll(() => readCalls(tmp).includes(SLOW_MARK), { timeout: 45_000 }).toBe(true)
      // 처리 중: 초안 배지는 "처리 중"(미저장 경고 아님), main에 보낸 미저장 신호(false)까지 처리됨
      await expect(draftTags(win).nth(0)).toHaveText('초안: 저장·적용 처리 중…')
      await expect(draftTags(win).nth(0)).not.toHaveClass(/warn/)
      await ipcBarrier(win)

      await app.evaluate(({ app: a }) => a.quit())
      const calls = await waitDialogs(app, 1)
      // 첫 창이 "적용 중"(기다리기/강제 종료). "저장하지 않은 변경" 창은 뜨지 않음
      expectSafeDialog(calls[0], '적용 중', ['기다리기', '강제 종료'])
      expect(calls[0]?.response).toBe(0)
      await expectNoUnexpectedDialogs(app)
      const all = await dialogCalls(app)
      expect(all).toHaveLength(1)
      expect(all.some((c) => c.title === '저장하지 않은 변경')).toBe(false)
      expect(hasExited(app)).toBe(false)
      expect(readCalls(tmp).some((l) => l.startsWith('pmset repeat '))).toBe(false)

      // 풀어 줌 → 적용이 끝난 뒤 스스로 종료(강제 종료 아님)
      releaseOsascript(tmp)
      const code = await waitForExit(app, 90_000)
      expect(code).toBe(0)
    } finally {
      releaseOsascript(tmp) // 단언이 실패해도 붙잡힌 osascript를 풂(withApp의 종료 정리보다 먼저). 다시 써도 무해
    }
  })
  const calls = readCalls(tmp)
  const mark = calls.indexOf(SLOW_MARK)
  expect(mark).toBeGreaterThanOrEqual(0)
  expect(calls.slice(mark).some((l) => l.startsWith('pmset repeat '))).toBe(true)
  expect(existsSync(join(stateDir(tmp), 'applied.json'))).toBe(true)
  expect(listBackups(tmp)).toHaveLength(1)
})

test('5d. 처리 중에는 편집 입력이 잠기고, 끝나면 다시 풀림', async ({ tempApp: tmp }) => {
  test.setTimeout(150_000)
  gateOsascript(tmp)
  await withApp(tmp, {}, async (app) => {
    try {
      const win = await openForm(app)
      // fieldset 자체는 Playwright의 enabled/disabled 판단 대상이 아니므로 속성으로 봅니다(자식 입력은 toBeDisabled로)
      // #65: 포스터(fieldset.editor-fields)와 설정 패널(fieldset.panel-fields) 둘 다 잠겨야 함
      const fields = win.locator('fieldset.editor-fields')
      const panelFields = win.locator('fieldset.panel-fields')
      const name = nameInput(win)
      const lead = win.locator('label.lead input')
      await expect(fields).not.toHaveAttribute('disabled')
      await expect(panelFields).not.toHaveAttribute('disabled')
      await name.fill('아침 재즈 E2E')
      await expect(draftTags(win).nth(0)).toHaveText('초안: 저장하지 않은 변경이 있습니다')

      await applyButton(win).click()
      await expect.poll(() => readCalls(tmp).includes(SLOW_MARK), { timeout: 45_000 }).toBe(true)
      // 붙잡힌 동안: 편집 입력 잠김(설정 패널은 처리 중에도 열 수 있음)
      await expect(fields).toHaveAttribute('disabled')
      await expect(panelFields).toHaveAttribute('disabled')
      await expect(name).toBeDisabled()
      await openSettings(win)
      await expect(lead).toBeDisabled()
      await expect(win.getByRole('button', { name: '알람 추가' })).toBeDisabled()
      await closeSettings(win)
      await expect(draftTags(win).nth(0)).toHaveText('초안: 저장·적용 처리 중…')

      // 풀어 줌 → 적용 완료 → 다시 풀림, 고친 값이 새 기준값(미저장 없음)
      releaseOsascript(tmp)
      await expect(outcome(win)).toContainText('적용 완료', { timeout: 60_000 })
      await expect(fields).not.toHaveAttribute('disabled')
      await expect(panelFields).not.toHaveAttribute('disabled')
      await expect(name).toBeEnabled()
      await expect(lead).toBeEnabled()
      await expect(name).toHaveValue('아침 재즈 E2E')
      await expect(draftTags(win).nth(0)).toHaveText('초안: 저장된 설정과 같습니다')
      await ipcBarrier(win)
    } finally {
      releaseOsascript(tmp) // 단언이 실패해도 붙잡힌 osascript를 풂(withApp의 종료 정리보다 먼저). 다시 써도 무해
    }
  })
})
