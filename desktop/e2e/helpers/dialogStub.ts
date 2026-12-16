/**
 * M6 P1 대화상자 스텁 (#57). Playwright는 네이티브 대화상자를 가로채지 못하므로 main 프로세스에서
 * `dialog.showMessageBox`·`dialog.showErrorBox`를 `app.evaluate`로 바꿔 끼웁니다(Playwright Electron 문서의 방식).
 *
 * 앱이 쓰는 대화상자 API(2026-12-16 확인, `git grep` src/):
 * - `dialog.showMessageBox`만. index.ts의 createDialogs가 부를 때마다 모듈 객체에서 찾으므로 바꿔 끼운 뒤의 호출은
 *   스텁이 받습니다. 호출 형태는 `(win, opts)`(창이 있을 때)·`(opts)` 두 가지이고 둘 다 기록합니다(창 유무 포함).
 * - `showErrorBox`는 앱 코드가 부르지 않지만, Electron이 main 프로세스의 처리되지 않은 예외를 보여 줄 때 씁니다.
 *   이 경우 모달 창이 떠 테스트가 멈출 수 있어 같이 바꿔 끼우고, 항상 **예상 밖 호출**로 기록합니다.
 *
 * 스텁을 거는 시점(레이스):
 * - `launchApp` 직후, 창·UI 조작 전에 겁니다(launch 전에는 main 프로세스에 끼울 방법이 없음).
 * - 확인 대화상자 4개(복사본 409 `confirmCopy`, 사라지는 알람 `confirmVanishing`, 적용 중 종료 `confirmQuitWhileBusy`,
 *   미저장 `confirmDiscard`)는 모두 **사용자 동작**(저장·적용, 초안이 있는 창 닫기, 종료) 뒤에만 뜹니다. 시작 흐름
 *   (startApp·createWindow)은 대화상자를 띄우지 않고 초안은 깨끗한 상태로 시작하므로, 스텁 전에 뜨는 경로는 없습니다.
 * - 남는 틈: launch와 스텁 사이에 main에서 처리되지 않은 예외가 나면 진짜 `showErrorBox`가 뜰 수 있습니다. 이때는
 *   테스트가 시간 초과나 단언으로 실패하고 `closeApp`이 15초 뒤 프로세스를 끝냅니다(실제 시스템에는 영향 없음).
 *
 * 응답은 시나리오가 넣은 순서(queue)대로. **queue가 비었는데 대화상자가 뜨면** 예상 밖 호출로 기록하고
 * 취소 쪽(cancelId, 없으면 마지막 버튼)을 고릅니다. 시나리오는 `expectNoUnexpectedDialogs`로 0건을 단언합니다.
 * 스텁 상태는 main 프로세스의 globalThis[DIALOG_STUB_GLOBAL]에 둡니다(테스트 전용 이름, 운영 코드는 읽지 않음).
 */
import { expect } from '@playwright/test'
import type { ElectronApplication } from '@playwright/test'

export const DIALOG_STUB_GLOBAL = '__jazzE2EDialogStub'

export interface DialogCall {
  api: 'showMessageBox' | 'showErrorBox'
  /** 첫 인자로 창(BrowserWindow)이 왔는지(showErrorBox는 항상 false) */
  withWindow: boolean
  type?: string
  title?: string
  message?: string
  detail?: string
  /** showErrorBox의 본문 */
  content?: string
  buttons: string[]
  defaultId?: number
  cancelId?: number
  /** 스텁이 돌려준 버튼 번호(showErrorBox는 -1) */
  response: number
  /** queue가 비어 있을 때 온 호출, 또는 showErrorBox */
  unexpected: boolean
}

/**
 * 스텁을 겁니다. `responses`는 앞으로 뜰 showMessageBox에 차례로 돌려줄 버튼 번호.
 * 다시 부르면 기록을 비우고 queue를 바꿉니다(원래 함수는 처음 한 번만 보관).
 */
export async function installDialogStub(app: ElectronApplication, responses: number[] = []): Promise<void> {
  await app.evaluate(
    ({ dialog, BrowserWindow }, arg) => {
      type Rec = Record<string, unknown>
      const g = globalThis as unknown as Rec
      const d = dialog as unknown as Rec
      const prev = g[arg.key] as { original: Rec } | undefined
      const original = prev ? prev.original : { showMessageBox: d['showMessageBox'], showErrorBox: d['showErrorBox'] }
      const state = { original, queue: [...arg.responses], calls: [] as Rec[] }
      g[arg.key] = state
      const msgStub = async (...args: unknown[]): Promise<{ response: number; checkboxChecked: boolean }> => {
        const withWindow = args[0] instanceof BrowserWindow
        const o = ((withWindow ? args[1] : args[0]) ?? {}) as Rec
        const buttons = Array.isArray(o['buttons']) ? (o['buttons'] as unknown[]).map(String) : []
        const unexpected = state.queue.length === 0
        const cancel = typeof o['cancelId'] === 'number' ? (o['cancelId'] as number) : Math.max(0, buttons.length - 1)
        const response = unexpected ? cancel : (state.queue.shift() as number)
        const pick = (k: string): Rec => (o[k] === undefined ? {} : { [k]: o[k] })
        state.calls.push({
          api: 'showMessageBox',
          withWindow,
          ...pick('type'),
          ...pick('title'),
          ...pick('message'),
          ...pick('detail'),
          buttons,
          ...pick('defaultId'),
          ...pick('cancelId'),
          response,
          unexpected,
        })
        return { response, checkboxChecked: false }
      }
      const errStub = (title: unknown, content: unknown): void => {
        state.calls.push({ api: 'showErrorBox', withWindow: false, title: String(title), content: String(content), buttons: [], response: -1, unexpected: true })
      }
      d['showMessageBox'] = msgStub
      d['showErrorBox'] = errStub
      // 속성이 쓰기 불가라 조용히 무시되면 진짜 대화상자가 뜨므로 바로 실패
      if (d['showMessageBox'] !== msgStub || d['showErrorBox'] !== errStub) throw new Error('dialog 함수를 바꿔 끼우지 못했습니다')
    },
    { key: DIALOG_STUB_GLOBAL, responses },
  )
}

/** 지금까지 기록된 호출 */
export async function dialogCalls(app: ElectronApplication): Promise<DialogCall[]> {
  return app.evaluate((_e, key) => {
    const s = (globalThis as unknown as Record<string, { calls: unknown[] } | undefined>)[key]
    return JSON.parse(JSON.stringify(s?.calls ?? [])) as never
  }, DIALOG_STUB_GLOBAL)
}

/** 아직 쓰이지 않은 응답 수(스텁이 없으면 -1) */
export async function pendingDialogResponses(app: ElectronApplication): Promise<number> {
  return app.evaluate((_e, key) => {
    const s = (globalThis as unknown as Record<string, { queue: unknown[] } | undefined>)[key]
    return s ? s.queue.length : -1
  }, DIALOG_STUB_GLOBAL)
}

/** 스텁이 걸려 있고 예상 밖 대화상자(queue 밖 showMessageBox, showErrorBox)가 없었는지 */
export async function expectNoUnexpectedDialogs(app: ElectronApplication): Promise<void> {
  expect(await pendingDialogResponses(app)).toBeGreaterThanOrEqual(0)
  expect((await dialogCalls(app)).filter((c) => c.unexpected)).toStrictEqual([])
}
