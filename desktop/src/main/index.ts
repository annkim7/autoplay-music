import { app, BrowserWindow, ipcMain, session } from 'electron'
import { existsSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { IPC } from '../shared/ipc'
import { cspFor } from '../shared/csp'
import type { AppMode } from '../shared/schema'
import { ApiProxy, getWith, verifyPing } from './apiProxy'
import { AppStateStore } from './appState'
import { realpathNearest } from './fsGuard'
import { HealthMonitor } from './health'
import { registerIpc } from './ipcHandlers'
import { planLiveLaunch } from './launchPlan'
import { decideLiveLocation, readLaunchAgents } from './liveLocation'
import type { LiveLocation } from './liveLocation'
import { buildSidecarLaunch, MODE_ENV, resolveMode } from './safety'
import type { SidecarLaunch } from './safety'
import { SidecarManager } from './sidecarManager'
import { buildWindowOptions, hardenSession, hardenWebContents, isAppUrl } from './window'

const devServerUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']
const rendererIndex = join(__dirname, '../renderer/index.html')
const rendererFileUrl = pathToFileURL(rendererIndex).href

// 패키징 전에는 userData를 desktop/.dev-home 아래로 분리합니다(ADR-0002 8절, S18·S20).
// 개발 빌드가 실제 ~/Library/Application Support/Autoplay Jazz/를 쓰지 않게 하기 위함입니다.
// **단일 인스턴스 잠금보다 먼저** 해야 합니다: 잠금 파일(SingletonLock 등)이 userData 폴더에 생기기 때문입니다.
if (!app.isPackaged) {
  app.setPath('userData', join(app.getAppPath(), '.dev-home', 'userData'))
}

// 앱 중복 실행 방지(ADR-0001 5절 "앱 종료"). 두 번째 인스턴스는 사이드카를 띄우기 전에 끝냅니다.
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) app.quit()

app.on('web-contents-created', (_event, contents) => {
  hardenWebContents(contents)
})

let mainWindow: BrowserWindow | undefined

function createWindow(): void {
  const win = new BrowserWindow(buildWindowOptions(join(__dirname, '../preload/index.js')))
  mainWindow = win
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = undefined
  })
  win.once('ready-to-show', () => {
    win.show()
  })
  if (devServerUrl) {
    void win.loadURL(devServerUrl)
  } else {
    void win.loadFile(rendererIndex)
  }
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  }
})

/**
 * 사이드카 배선 (M3).
 * - sandbox: `.dev-home`·`dev/fakebin`으로 띄웁니다(dev-home은 `python3 dev/prepare_dev_home.py`로 미리 준비).
 * - live 계열: **앱 런타임에서만** 실제 LaunchAgents를 읽어 설치 위치를 판정하고(S16, liveLocation), 그 값을
 *   `expectedLiveBase`로 넘깁니다. 설치본 파일이 없으면 사이드카를 띄우지 않고 화면에 이유를 보여 줍니다.
 * - 섞인 상태(mixed): 설정을 보여 주려고 **읽기 전용**(`--live --readonly --base <기준 폴더>`)으로 띄우고, 모드를
 *   live-readonly로 낮춰 프록시도 모든 POST를 거부합니다. 기준 폴더 규칙·안 띄우는 경우는 launchPlan.ts.
 * - 핸드셰이크 뒤 `GET /api/ping`의 base를 확인한 다음에 ready가 됩니다. 15초마다 헬스체크합니다.
 */
let sidecar: SidecarManager | undefined
let health: HealthMonitor | undefined

function langValue(): string {
  const envLang = process.env['LANG'] ?? ''
  return /^[A-Za-z0-9_.@-]{1,64}$/.test(envLang) ? envLang : 'en_US.UTF-8'
}

interface Planned {
  launch?: SidecarLaunch
  live?: LiveLocation
  /** 프록시·앱 상태에 쓰는 실제 모드(섞인 상태면 live-readonly로 낮춤) */
  effectiveMode: AppMode
  expectedLiveBase?: string
  modeNotice?: string
  notStarted?: string
}

function planLaunch(mode: AppMode): Planned {
  const root = app.getAppPath()
  if (mode === 'sandbox') {
    return {
      effectiveMode: mode,
      launch: buildSidecarLaunch('sandbox', {
        packaged: app.isPackaged,
        lang: langValue(),
        sandbox: { devHome: join(root, '.dev-home'), fakebin: join(root, 'dev', 'fakebin') },
      }),
    }
  }
  // live 계열: 실제 계정의 홈·이름. 이 경로는 테스트에서 실행되지 않습니다(S4). 판단 규칙은 launchPlan.ts(순수 함수).
  const me = userInfo()
  const realpath = (p: string): string => realpathNearest(p)
  const live = decideLiveLocation(readLaunchAgents(join(me.homedir, 'Library', 'LaunchAgents')), { home: me.homedir, realpath })
  return planLiveLaunch(mode, live, {
    packaged: app.isPackaged,
    lang: langValue(),
    home: me.homedir,
    user: me.username,
    exists: (p) => existsSync(p),
    realpath,
  })
}

function startApp(): void {
  const decision = resolveMode({ packaged: app.isPackaged, envMode: process.env[MODE_ENV] })
  if (decision.forced) console.warn(`mode: ${decision.forced}`)

  let plan: Planned
  try {
    plan = planLaunch(decision.mode)
  } catch (e) {
    plan = { effectiveMode: decision.mode, notStarted: `사이드카 실행 준비 실패: ${e instanceof Error ? e.message : String(e)}` }
  }
  const mode = plan.effectiveMode
  if (plan.modeNotice) console.warn(`mode: ${plan.modeNotice}`)
  const modeNotice = [decision.forced, plan.modeNotice].filter(Boolean).join(' / ')

  // 프록시는 아래에서 만든 관리자를 씁니다(없으면 항상 not-ready).
  const mgrRef: { current: SidecarManager | undefined } = { current: undefined }
  const store: AppStateStore = new AppStateStore({
    mode,
    ...(modeNotice ? { modeNotice } : {}),
    ...(plan.live ? { live: plan.live } : {}),
    getConfig: () => proxy.get('config'),
  })
  const proxy = new ApiProxy({
    mode,
    mgr: {
      get connection() {
        return mgrRef.current?.connection
      },
      beginRequest: () => {
        if (!mgrRef.current) throw new Error('no sidecar')
        return mgrRef.current.beginRequest()
      },
    },
    applyBlockedReason: () => store.applyBlockedReason(),
  })

  store.onChange((s) => mainWindow?.webContents.send(IPC.appStateChanged, s))
  registerIpc(ipcMain, {
    isAppSender: (url) => isAppUrl(url, { rendererFileUrl, devServerUrl }),
    getVersion: () => app.getVersion(),
    getConfig: () => proxy.get('config'),
    getStatus: () => proxy.get('status'),
    getAppState: () => store.view,
  })

  if (!plan.launch) {
    store.setNotStarted(plan.notStarted ?? '사이드카를 띄우지 않았습니다')
    return
  }
  const opts = {
    launch: plan.launch,
    script: join(app.getAppPath(), 'python', 'sidecar.py'),
    verifyReady: (conn: Parameters<typeof verifyPing>[0]) => verifyPing(conn),
    ...(plan.expectedLiveBase ? { expectedLiveBase: plan.expectedLiveBase } : {}),
  }
  sidecar = new SidecarManager(opts)
  mgrRef.current = sidecar
  sidecar.onStatus((s) => {
    console.log(`sidecar: ${s.state}${s.reason ? ` (${s.reason})` : ''}${s.busy ? ' busy' : ''}`)
  })
  store.attach(sidecar)
  const mgr = sidecar
  health = new HealthMonitor({
    mgr,
    ping: async () => {
      const c = mgr.connection
      return c ? (await getWith(c, 'ping')).ok : false
    },
  })
  sidecar.start()
  health.start()
}

// 앱 종료: 앱이 띄운 사이드카만 정리(stdin 닫기 → SIGTERM → 3초 → SIGKILL).
// POST 진행 중이면 끝날 때까지 기다립니다(S12). 진행 중 확인 대화상자와 force는 M4 몫.
let quitting = false
app.on('before-quit', (event) => {
  health?.stop()
  if (!sidecar || quitting) return
  quitting = true
  event.preventDefault()
  void sidecar.stop().finally(() => app.quit())
})

if (gotLock) {
  void app.whenReady().then(() => {
    hardenSession(session.defaultSession, { csp: cspFor(devServerUrl) })
    startApp()
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
