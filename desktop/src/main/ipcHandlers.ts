/**
 * main의 IPC 핸들러 (ADR-0001 6절).
 *
 * - 모든 핸들러가 먼저 `event.senderFrame.url`이 앱 자체 페이지인지 확인합니다(아니면 예외).
 * - 읽기 채널만 등록합니다(M3). 쓰기(save·apply·test·stop)는 M4.
 * - renderer가 보낸 인자는 쓰지 않습니다(읽기 채널은 인자가 없음). 작업 이름은 main이 정합니다.
 * - electron을 type으로만 참조합니다(Vitest에서 가짜 ipcMain으로 검사).
 */
import type { IpcMainInvokeEvent } from 'electron'
import { IPC } from '../shared/ipc'
import type { ApiResult, AppStateView, ConfigView, StatusView } from '../shared/schema'

export interface IpcRegistrar {
  handle(channel: string, listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void
}

export interface IpcDeps {
  isAppSender(url: string | undefined): boolean
  getVersion(): string
  getConfig(): Promise<ApiResult<ConfigView>>
  getStatus(): Promise<ApiResult<StatusView>>
  getAppState(): AppStateView
}

export function registerIpc(ipc: IpcRegistrar, deps: IpcDeps): void {
  const guard =
    <T>(fn: () => T) =>
    (event: IpcMainInvokeEvent): T => {
      if (!deps.isAppSender(event.senderFrame?.url)) throw new Error('IPC rejected: sender is not the app page')
      return fn()
    }
  ipc.handle(IPC.getVersion, guard(() => deps.getVersion()))
  ipc.handle(IPC.getConfig, guard(() => deps.getConfig()))
  ipc.handle(IPC.getStatus, guard(() => deps.getStatus()))
  ipc.handle(IPC.getAppState, guard(() => deps.getAppState()))
}
