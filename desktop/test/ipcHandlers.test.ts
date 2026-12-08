/** ADR-0001 6절: IPC는 앱 페이지에서 온 요청만. 읽기(M3)·쓰기(M4) 채널 목록과 preload 노출 함수 목록 고정. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { describe, expect, it } from 'vitest'
import { registerIpc } from '../src/main/ipcHandlers'
import { isAppUrl } from '../src/main/window'
import { INVOKE_CHANNELS, IPC, READ_CHANNELS, WRITE_CHANNELS } from '../src/shared/ipc'

const rendererFileUrl = 'file:///app/out/renderer/index.html'

type Handler = (e: IpcMainInvokeEvent, ...args: unknown[]) => unknown

function setup() {
  const handlers = new Map<string, Handler>()
  const calls: Array<[string, ...unknown[]]> = []
  const nr = { ok: false as const, error: { kind: 'not-ready' as const, message: '' } }
  registerIpc(
    { handle: (ch, fn) => handlers.set(ch, fn as Handler) },
    {
      isAppSender: (url) => isAppUrl(url, { rendererFileUrl }),
      getVersion: () => (calls.push(['v']), '0.1.0'),
      getConfig: async () => (calls.push(['config']), nr),
      getStatus: async () => (calls.push(['status']), nr),
      getAppState: () => (calls.push(['state']), { mode: 'sandbox', sidecar: { state: 'idle', busy: false }, writes: { save: false, apply: false } }),
      save: async (p) => (calls.push(['save', p]), nr),
      apply: async (p) => (calls.push(['apply', p]), nr),
      testPlay: async (a) => (calls.push(['testPlay', a]), nr),
      testStop: async () => (calls.push(['testStop']), nr),
      setDraftDirty: (d) => void calls.push(['dirty', d]),
    },
  )
  const ev = (url: string | undefined) => ({ senderFrame: url === undefined ? null : { url } }) as unknown as IpcMainInvokeEvent
  return { handlers, calls, ev }
}

describe('registerIpc', () => {
  it('읽기 채널과 쓰기 채널(M4: save·apply·testPlay·testStop)과 초안 상태 채널만 등록', () => {
    const { handlers } = setup()
    expect([...handlers.keys()].sort()).toStrictEqual([...INVOKE_CHANNELS].sort())
    expect([...WRITE_CHANNELS]).toStrictEqual([IPC.save, IPC.apply, IPC.testPlay, IPC.testStop])
    for (const ch of READ_CHANNELS) expect(ch).not.toMatch(/save|apply|test|stop/i)
  })

  it('앱 페이지가 아닌 발신자는 거부하고 아무것도 부르지 않음 (쓰기 채널 포함)', async () => {
    const { handlers, calls, ev } = setup()
    for (const url of [undefined, 'https://evil.example/', 'file:///other/index.html', 'http://localhost:5173/']) {
      for (const fn of handlers.values()) expect(() => fn(ev(url), {})).toThrow(/IPC rejected/)
    }
    expect(calls).toStrictEqual([])
    await handlers.get(IPC.getConfig)?.(ev(rendererFileUrl))
    expect(calls).toStrictEqual([['config']])
  })

  it('쓰기 채널은 인자 하나를 그대로 쓰기 흐름에 넘기고, 인자 개수가 다르면 거부', async () => {
    const { handlers, calls, ev } = setup()
    const ok = ev(rendererFileUrl)
    const payload = { wake_lead_min: 5, alarms: [] }
    await handlers.get(IPC.save)?.(ok, payload)
    await handlers.get(IPC.apply)?.(ok, payload)
    await handlers.get(IPC.testPlay)?.(ok, { id: 'a' })
    await handlers.get(IPC.testStop)?.(ok)
    expect(calls.map((c) => c[0])).toStrictEqual(['save', 'apply', 'testPlay', 'testStop'])
    expect(calls[1]?.[1]).toBe(payload)
    // 여분 인자로 무엇을 끼워 넣지 못함
    expect(() => handlers.get(IPC.apply)?.(ok, payload, { confirm_copy: {} })).toThrow(/wrong number/)
    expect(() => handlers.get(IPC.apply)?.(ok)).toThrow(/wrong number/)
    expect(() => handlers.get(IPC.testStop)?.(ok, 1)).toThrow(/wrong number/)
    expect(calls).toHaveLength(4)
  })

  it('setDraftDirty는 불리언만', () => {
    const { handlers, calls, ev } = setup()
    const ok = ev(rendererFileUrl)
    handlers.get(IPC.setDraftDirty)?.(ok, true)
    expect(() => handlers.get(IPC.setDraftDirty)?.(ok, 'yes')).toThrow(/boolean/)
    expect(calls).toStrictEqual([['dirty', true]])
  })

  it('preload는 정해진 함수만 노출하고 ipcRenderer를 넘기지 않음', () => {
    const src = readFileSync(resolve(__dirname, '../src/preload/index.ts'), 'utf8')
    expect(src).toContain("contextBridge.exposeInMainWorld('jazz', api)")
    expect(src).not.toMatch(/exposeInMainWorld\([^)]*ipcRenderer/)
    const names = [...src.matchAll(/^ {2}(\w+):/gm)].map((m) => m[1])
    expect(names).toStrictEqual([
      'getVersion',
      'getConfig',
      'getStatus',
      'getAppState',
      'onAppState',
      'save',
      'apply',
      'testPlay',
      'testStop',
      'setDraftDirty',
    ])
    // 이벤트 콜백에 IpcRendererEvent를 넘기지 않음
    expect(src).toContain('cb(s)')
    // renderer·preload는 복사본 확인 값을 만들지 않음(S15: main의 네이티브 확인만)
    expect(src).not.toContain('confirm_copy')
  })
})
