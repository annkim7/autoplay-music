import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import { IPC } from '../shared/ipc'
import type { ApiResult, AppStateView, ConfigView, PostView, StatusView } from '../shared/schema'
import type { AppSettingsView, SetAppSettingsResult, TrayStateView } from '../shared/tray'
import type { JazzApi } from './api'

// sandbox: true preload. ipcRenderer 자체는 노출하지 않고, 정해진 함수만 넘깁니다.
// 이벤트 콜백에는 IpcRendererEvent(발신자 정보 포함)를 넘기지 않고 값만 넘깁니다.
// 쓰기 함수는 인자 하나(또는 없음)만 넘깁니다. 검증과 복사본 확인 키 제거는 main이 합니다(S15).
const api: JazzApi = {
  getVersion: () => ipcRenderer.invoke(IPC.getVersion) as Promise<string>,
  getConfig: () => ipcRenderer.invoke(IPC.getConfig) as Promise<ApiResult<ConfigView>>,
  getStatus: () => ipcRenderer.invoke(IPC.getStatus) as Promise<ApiResult<StatusView>>,
  getAppState: () => ipcRenderer.invoke(IPC.getAppState) as Promise<AppStateView>,
  onAppState: (cb) => {
    const listener = (_e: IpcRendererEvent, s: AppStateView): void => cb(s)
    ipcRenderer.on(IPC.appStateChanged, listener)
    return () => {
      ipcRenderer.removeListener(IPC.appStateChanged, listener)
    }
  },
  save: (d) => ipcRenderer.invoke(IPC.save, d) as Promise<ApiResult<PostView>>,
  apply: (d) => ipcRenderer.invoke(IPC.apply, d) as Promise<ApiResult<PostView>>,
  testPlay: (a) => ipcRenderer.invoke(IPC.testPlay, a) as Promise<ApiResult<PostView>>,
  testStop: () => ipcRenderer.invoke(IPC.testStop) as Promise<ApiResult<PostView>>,
  setDraftDirty: (dirty) => ipcRenderer.invoke(IPC.setDraftDirty, dirty) as Promise<void>,
  getTrayState: () => ipcRenderer.invoke(IPC.getTrayState) as Promise<TrayStateView>,
  onTrayState: (cb) => {
    const listener = (_e: IpcRendererEvent, s: TrayStateView): void => cb(s)
    ipcRenderer.on(IPC.trayStateChanged, listener)
    return () => {
      ipcRenderer.removeListener(IPC.trayStateChanged, listener)
    }
  },
  getAppSettings: () => ipcRenderer.invoke(IPC.getAppSettings) as Promise<AppSettingsView>,
  setAppSettings: (patch) => ipcRenderer.invoke(IPC.setAppSettings, patch) as Promise<SetAppSettingsResult>,
}

contextBridge.exposeInMainWorld('jazz', api)
