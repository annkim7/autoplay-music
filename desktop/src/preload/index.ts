import { contextBridge, ipcRenderer } from 'electron'
import { IPC } from '../shared/ipc'
import type { JazzApi } from './api'

// sandbox: true preload. ipcRenderer 자체는 노출하지 않고, 정해진 함수만 넘깁니다.
const api: JazzApi = {
  getVersion: () => ipcRenderer.invoke(IPC.getVersion) as Promise<string>,
}

contextBridge.exposeInMainWorld('jazz', api)
