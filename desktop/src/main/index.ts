import { app, BrowserWindow, ipcMain, session } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { IPC } from '../shared/ipc'
import { buildSidecarLaunch, MODE_ENV, resolveMode } from './safety'
import { SidecarManager } from './sidecarManager'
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

/**
 * 사이드카 배선 (M2b, 최소). sandbox만 띄웁니다.
 * live·live-readonly는 기대 설치 위치를 M3의 liveLocation이 정하므로(S16) 여기서는 띄우지 않고 상태만 남깁니다.
 * sandbox 대상 폴더는 `python3 dev/prepare_dev_home.py`로 미리 준비합니다(없으면 사이드카가 종료 20 → safety-failed).
 */
let sidecar: SidecarManager | undefined

function startSidecar(): void {
  const decision = resolveMode({ packaged: app.isPackaged, envMode: process.env[MODE_ENV] })
  if (decision.forced) console.warn(`mode: ${decision.forced}`)
  if (decision.mode !== 'sandbox') {
    console.warn(`mode=${decision.mode}: 사이드카는 M3(liveLocation) 이후에 띄웁니다`)
    return
  }
  const root = app.getAppPath()
  const envLang = process.env['LANG'] ?? ''
  const launch = buildSidecarLaunch('sandbox', {
    packaged: app.isPackaged,
    lang: /^[A-Za-z0-9_.@-]{1,64}$/.test(envLang) ? envLang : 'en_US.UTF-8',
    sandbox: { devHome: join(root, '.dev-home'), fakebin: join(root, 'dev', 'fakebin') },
  })
  sidecar = new SidecarManager({ launch, script: join(root, 'python', 'sidecar.py') })
  sidecar.onStatus((s) => {
    console.log(`sidecar: ${s.state}${s.reason ? ` (${s.reason})` : ''}${s.busy ? ' busy' : ''}`)
  })
  sidecar.start()
}

// 앱 종료: 앱이 띄운 사이드카만 정리(stdin 닫기 → SIGTERM → 3초 → SIGKILL).
// POST 진행 중이면 끝날 때까지 기다립니다(S12). 진행 중 확인 대화상자와 force는 M4 몫.
let quitting = false
app.on('before-quit', (event) => {
  if (!sidecar || quitting) return
  quitting = true
  event.preventDefault()
  void sidecar.stop().finally(() => app.quit())
})

void app.whenReady().then(() => {
  hardenSession(session.defaultSession, { cspHeader: !devServerUrl })
  startSidecar()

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
