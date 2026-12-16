/**
 * M6 P2 E2E 시나리오 5 (#57): 종료 확인(quitGuard.ts). 진짜 Cmd+Q 키 입력은 수동 체크리스트 몫이고, 여기서는
 * main에서 `app.quit()`을 불러 같은 before-quit 흐름을 탑니다.
 * - 5a: 미저장 초안 → "저장하지 않은 변경"에서 취소 → 종료 취소(앱·사이드카 그대로)
 * - 5b: 신호로 푸는 osascript(관리자 암호 창 대기 흉내, helpers/scenario.ts gateOsascript)로 적용 POST를 붙잡은 상태
 *       → "적용 중" → 기다리기 → 테스트가 풀어 준 뒤 POST가 끝나면 스스로 종료.
 *       고정 시간으로 자게 하면 quit 전에 풀릴 수 있어(레이스), 확인이 끝날 때까지 붙잡아 둡니다.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { hasExited, readCalls, waitForExit } from './helpers/app'
import { dialogCalls, expectNoUnexpectedDialogs } from './helpers/dialogStub'
import { expect, test } from './helpers/fixtures'
import {
  draftTags,
  expectSafeDialog,
  gateOsascript,
  ipcBarrier,
  listBackups,
  openForm,
  releaseOsascript,
  SLOW_MARK,
  stateDir,
  waitDialogs,
  withApp,
} from './helpers/scenario'

test('5a. 종료: 미저장 초안이면 확인, 취소하면 종료하지 않음', async ({ tempApp: tmp }) => {
  await withApp(tmp, { dialogs: [0] }, async (app) => {
    const win = await openForm(app)
    await win.locator('table.editor tbody tr').nth(0).locator('input[type="text"]').first().fill('아침 재즈 E2E')
    await expect(draftTags(win).nth(0)).toHaveText('초안: 저장하지 않은 변경이 있습니다')
    await ipcBarrier(win)

    await app.evaluate(({ app: a }) => a.quit())
    const calls = await waitDialogs(app, 1)
    expectSafeDialog(calls[0], '저장하지 않은 변경', ['취소', '버리고 닫기'])
    expect(calls[0]?.response).toBe(0)
    // 종료 취소: 앱·창·사이드카 그대로(적용 버튼이 계속 켜져 있음 = 사이드카 ready)
    expect(hasExited(app)).toBe(false)
    await expect(win.getByRole('button', { name: '저장하고 적용' })).toBeEnabled()

    // 정리: 초안을 되돌린 뒤 정상 종료(withApp → closeApp)
    await win.getByRole('button', { name: '변경 되돌리기' }).click()
    await expect(draftTags(win).nth(0)).toHaveText('초안: 저장된 설정과 같습니다')
    await ipcBarrier(win)
  })
})

test('5b. 종료: 적용 POST가 osascript에서 대기 중이면 "적용 중" 확인, 기다리기면 끝난 뒤 종료', async ({ tempApp: tmp }) => {
  test.setTimeout(150_000)
  gateOsascript(tmp)
  await withApp(tmp, { dialogs: [0] }, async (app) => {
    const win = await openForm(app)
    await win.getByRole('button', { name: '저장하고 적용' }).click()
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
  })
  // POST가 끝까지 처리됨: 풀린 뒤 가짜 pmset 기록, 적용 기록·백업 생김
  const calls = readCalls(tmp)
  const mark = calls.indexOf(SLOW_MARK)
  expect(mark).toBeGreaterThanOrEqual(0)
  expect(calls.slice(mark).some((l) => l.startsWith('pmset repeat '))).toBe(true)
  expect(existsSync(join(stateDir(tmp), 'applied.json'))).toBe(true)
  expect(listBackups(tmp)).toHaveLength(1)
})
