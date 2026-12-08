import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import { IPC } from '../shared/ipc'
import type { ApiResult, AppStateView, ConfigView, StatusView } from '../shared/schema'
import type { JazzApi } from './api'

// sandbox: true preload. ipcRenderer 자체는 노출하지 않고, 정해진 함수만 넘깁니다.
// 이벤트 콜백에는 IpcRendererEvent(발신자 정보 포함)를 넘기지 않고 값만 넘깁니다.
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
}

contextBridge.exposeInMainWorld('jazz', api)
