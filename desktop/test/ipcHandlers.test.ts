/** ADR-0001 6절: IPC는 앱 페이지에서 온 요청만, M3는 읽기 채널만. preload 노출 함수 목록 고정. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { describe, expect, it } from 'vitest'
import { registerIpc } from '../src/main/ipcHandlers'
import { isAppUrl } from '../src/main/window'
import { INVOKE_CHANNELS, IPC } from '../src/shared/ipc'

const rendererFileUrl = 'file:///app/out/renderer/index.html'

function setup() {
  const handlers = new Map<string, (e: IpcMainInvokeEvent) => unknown>()
  const calls: string[] = []
  registerIpc(
    { handle: (ch, fn) => handlers.set(ch, fn as (e: IpcMainInvokeEvent) => unknown) },
    {
      isAppSender: (url) => isAppUrl(url, { rendererFileUrl }),
      getVersion: () => (calls.push('v'), '0.1.0'),
      getConfig: async () => (calls.push('config'), { ok: false, error: { kind: 'not-ready', message: '' } }),
      getStatus: async () => (calls.push('status'), { ok: false, error: { kind: 'not-ready', message: '' } }),
      getAppState: () => (calls.push('state'), { mode: 'sandbox', sidecar: { state: 'idle', busy: false }, writesEnabled: false }),
    },
  )
  const ev = (url: string | undefined) => ({ senderFrame: url === undefined ? null : { url } }) as unknown as IpcMainInvokeEvent
  return { handlers, calls, ev }
}

describe('registerIpc', () => {
  it('읽기 채널만 등록 (쓰기 IPC는 M4)', () => {
    const { handlers } = setup()
    expect([...handlers.keys()].sort()).toStrictEqual([...INVOKE_CHANNELS].sort())
    for (const ch of handlers.keys()) expect(ch).not.toMatch(/save|apply|test|stop/i)
  })

  it('앱 페이지가 아닌 발신자는 거부하고 아무것도 부르지 않음', async () => {
    const { handlers, calls, ev } = setup()
    for (const url of [undefined, 'https://evil.example/', 'file:///other/index.html', 'http://localhost:5173/']) {
      for (const fn of handlers.values()) expect(() => fn(ev(url))).toThrow(/IPC rejected/)
    }
    expect(calls).toStrictEqual([])
    await handlers.get(IPC.getConfig)?.(ev(rendererFileUrl))
    expect(calls).toStrictEqual(['config'])
  })

  it('preload는 정해진 함수만 노출하고 ipcRenderer를 넘기지 않음', () => {
    const src = readFileSync(resolve(__dirname, '../src/preload/index.ts'), 'utf8')
    expect(src).toContain("contextBridge.exposeInMainWorld('jazz', api)")
    expect(src).not.toMatch(/exposeInMainWorld\([^)]*ipcRenderer/)
    for (const name of ['getVersion', 'getConfig', 'getStatus', 'getAppState', 'onAppState']) expect(src).toContain(`${name}:`)
    expect(src).not.toMatch(/\b(save|apply|testPlay|testStop)\s*:/)
    // 이벤트 콜백에 IpcRendererEvent를 넘기지 않음
    expect(src).toContain('cb(s)')
  })
})
