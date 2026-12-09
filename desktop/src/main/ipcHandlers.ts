/**
 * main의 IPC 핸들러 (ADR-0001 6절).
 *
 * - 모든 핸들러가 먼저 `event.senderFrame.url`이 앱 자체 페이지인지 확인합니다(아니면 예외, 아무것도 부르지 않음).
 * - 읽기(M3)와 쓰기(M4: save·apply·testPlay·testStop), 초안 상태(setDraftDirty).
 * - 쓰기 인자는 **검증하지 않은 값(unknown)** 그대로 쓰기 흐름에 넘기고, 흐름이 손으로 쓴 검증으로 아는 키만 옮겨
 *   담습니다(schema.ts `parseSettingsInput`). `confirm_copy`는 그 과정과 프록시에서 두 번 지워집니다(S15).
 *   작업 이름·경로는 main이 정합니다.
 * - 인자 개수가 다르면 거부합니다(renderer가 여분 인자로 무엇을 끼워 넣지 못하게).
 * - electron을 type으로만 참조합니다(Vitest에서 가짜 ipcMain으로 검사).
 */
import type { IpcMainInvokeEvent } from 'electron'
import { IPC } from '../shared/ipc'
import type { ApiResult, AppStateView, ConfigView, PostView, StatusView } from '../shared/schema'
import { parseAppSettingsPatch } from '../shared/tray'
import type { AppSettings, AppSettingsView, SetAppSettingsResult, TrayStateView } from '../shared/tray'

export interface IpcRegistrar {
  handle(channel: string, listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void
}

export interface IpcDeps {
  isAppSender(url: string | undefined): boolean
  getVersion(): string
  getConfig(): Promise<ApiResult<ConfigView>>
  getStatus(): Promise<ApiResult<StatusView>>
  getAppState(): AppStateView
  save(payload: unknown): Promise<ApiResult<PostView>>
  apply(payload: unknown): Promise<ApiResult<PostView>>
  testPlay(alarm: unknown): Promise<ApiResult<PostView>>
  testStop(): Promise<ApiResult<PostView>>
  setDraftDirty(dirty: boolean): void
  /** M5: Tray 상태(경로 없음) */
  getTrayState(): TrayStateView
  /** M5: 앱 설정 */
  getAppSettings(): AppSettingsView
  /** M5: 검증을 통과한 변경만 넘어옴. 저장 실패는 예외 → 결과의 error */
  setAppSettings(patch: Partial<AppSettings>): AppSettingsView
}

export function registerIpc(ipc: IpcRegistrar, deps: IpcDeps): void {
  const guard =
    <T>(arity: number, fn: (args: unknown[]) => T) =>
    (event: IpcMainInvokeEvent, ...args: unknown[]): T => {
      if (!deps.isAppSender(event.senderFrame?.url)) throw new Error('IPC rejected: sender is not the app page')
      if (args.length !== arity) throw new Error('IPC rejected: wrong number of arguments')
      return fn(args)
    }
  ipc.handle(IPC.getVersion, guard(0, () => deps.getVersion()))
  ipc.handle(IPC.getConfig, guard(0, () => deps.getConfig()))
  ipc.handle(IPC.getStatus, guard(0, () => deps.getStatus()))
  ipc.handle(IPC.getAppState, guard(0, () => deps.getAppState()))
  ipc.handle(IPC.save, guard(1, ([p]) => deps.save(p)))
  ipc.handle(IPC.apply, guard(1, ([p]) => deps.apply(p)))
  ipc.handle(IPC.testPlay, guard(1, ([a]) => deps.testPlay(a)))
  ipc.handle(IPC.testStop, guard(0, () => deps.testStop()))
  ipc.handle(
    IPC.setDraftDirty,
    guard(1, ([d]) => {
      if (typeof d !== 'boolean') throw new Error('IPC rejected: setDraftDirty needs a boolean')
      deps.setDraftDirty(d)
    }),
  )
  ipc.handle(IPC.getTrayState, guard(0, () => deps.getTrayState()))
  ipc.handle(IPC.getAppSettings, guard(0, () => deps.getAppSettings()))
  ipc.handle(
    IPC.setAppSettings,
    guard(1, ([p]): SetAppSettingsResult => {
      // payload는 main이 엄격하게 검증(객체, 아는 키, 불리언만). 어긋나면 아무것도 바꾸지 않음
      const parsed = parseAppSettingsPatch(p)
      if (!parsed.ok) return { ok: false, error: parsed.error }
      try {
        return { ok: true, value: deps.setAppSettings(parsed.value) }
      } catch {
        // 예외 문구(경로가 들어 있을 수 있음)는 renderer로 보내지 않습니다
        return { ok: false, error: '앱 설정을 저장하지 못했습니다' }
      }
    }),
  )
}
