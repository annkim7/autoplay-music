import { app, BrowserWindow, ipcMain, session } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { IPC } from '../shared/ipc'
import { buildWindowOptions, hardenSession, hardenWebContents, isAppUrl } from './window'

const devServerUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']
const rendererIndex = join(__dirname, '../renderer/index.html')
const rendererFileUrl = pathToFileURL(rendererIndex).href

// 패키징 전에는 userData를 desktop/.dev-home 아래로 분리합니다(ADR-0002 8절).
// 개발 빌드가 실제 ~/Library/Application Support/Autoplay Jazz/를 쓰지 않게 하기 위함입니다.
if (!app.isPackaged) {
  app.setPath('userData', join(app.getAppPath(), '.dev-home', 'userData'))
}

app.on('web-contents-created', (_event, contents) => {
  hardenWebContents(contents)
})

function createWindow(): void {
  const win = new BrowserWindow(buildWindowOptions(join(__dirname, '../preload/index.js')))
  win.once('ready-to-show', () => {
    win.show()
  })
  if (devServerUrl) {
    void win.loadURL(devServerUrl)
  } else {
    void win.loadFile(rendererIndex)
  }
}

void app.whenReady().then(() => {
  hardenSession(session.defaultSession, { cspHeader: !devServerUrl })

  ipcMain.handle(IPC.getVersion, (event) => {
    if (!isAppUrl(event.senderFrame?.url, { rendererFileUrl, devServerUrl })) {
      throw new Error('IPC rejected: sender is not the app page')
    }
    return app.getVersion()
  })

  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
