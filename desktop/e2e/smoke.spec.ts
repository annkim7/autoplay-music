/**
 * M6 스모크 E2E: 임시 앱 루트(helpers/tempApp.ts)에서 sandbox 모드로 앱을 띄워 창이 열리는지 봅니다.
 * P1부터 공통 헬퍼(helpers/fixtures.ts·app.ts·dialogStub.ts)를 씁니다. 단언 내용은 P0과 같고 다음을 더했습니다.
 * - env에 JAZZ_TEST_RUN=1(앱 안 live 가드의 테스트 표시)
 * - crashDumps·logs도 임시 .dev-home 아래(결정 3), D3 Tray 훅은 플래그가 없으니 없음
 * - 대화상자 스텁을 걸 수 있고, 창만 띄웠을 때 대화상자 호출 0
 * 측정: 임시 루트 준비, 실행 → 창 확인(제목 + h1), 실행 → 종료 완료. 콘솔과 annotation에 남깁니다.
 * 실행 전 `npm run build`로 out/을 만들어 두어야 합니다. 이 파일은 Vitest가 수집하지 않습니다(include: test/**\/*.test.ts).
 */
import { assertBeforeLaunch, assertInApp, closeApp, e2eEnv, launchApp, readCalls } from './helpers/app'
import { dialogCalls, expectNoUnexpectedDialogs, installDialogStub } from './helpers/dialogStub'
import { expect, PREP_ANNOTATION, test } from './helpers/fixtures'

test('sandbox: 임시 앱 루트에서 설정 창이 열린다', async ({ tempApp: tmp }) => {
  const env = e2eEnv(tmp)
  assertBeforeLaunch(tmp, env)

  const t0 = performance.now()
  const app = await launchApp(tmp, env)
  let tWindow: number | undefined
  let graceful: boolean | undefined
  try {
    await installDialogStub(app)
    const win = await app.firstWindow()
    await expect(win).toHaveTitle('Autoplay Jazz')
    await expect(win.getByRole('heading', { level: 1, name: 'Autoplay Jazz' })).toBeVisible()
    tWindow = performance.now() - t0

    await assertInApp(app, tmp)
    expect(await dialogCalls(app)).toStrictEqual([])
    await expectNoUnexpectedDialogs(app)
  } finally {
    graceful = await closeApp(app)
  }
  const tTotal = performance.now() - t0
  // 창만 띄움: 상태 읽기(launchctl print·list, pmset -g)는 있을 수 있지만 바꾸는 호출·재생은 0줄
  const changing = readCalls(tmp).filter((l) => !/^(launchctl (print|list)|pmset -g) /.test(l))
  expect(changing).toStrictEqual([])

  const prep = test.info().annotations.find((a) => a.type === PREP_ANNOTATION)?.description ?? '-'
  const line = `[e2e smoke] 임시 루트 준비 ${prep} ms, launch→창 확인 ${tWindow === undefined ? '-' : tWindow.toFixed(0)} ms, launch→종료 ${tTotal.toFixed(0)} ms (종료: ${graceful ? '정상' : '강제'})`
  console.log(line)
  test.info().annotations.push({ type: 'timing', description: line })
  expect(graceful).toBe(true)
})
