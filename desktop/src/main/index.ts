import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, powerMonitor, screen, session, Tray } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { IPC } from '../shared/ipc'
import { cspFor } from '../shared/csp'
import type { AppMode } from '../shared/schema'
import type { AppSettingsView } from '../shared/tray'
import { ApiProxy, getWith, verifyPing } from './apiProxy'
import { sidecarScriptPath } from './appPaths'
import { AppSettingsStore } from './appSettings'
import { applyTheme } from './theme'
import { AppStateStore } from './appState'
import { BackupStore, backupRoot } from './backup'
import { devHomeOf, devPathOverrides } from './devPaths'
import { createDialogs } from './dialogs'
import { DockController } from './dock'
import { allowedWriteRoots, FsGuard, realpathNearest } from './fsGuard'
import { HealthMonitor } from './health'
import { registerIpc } from './ipcHandlers'
import { planLiveLaunch } from './launchPlan'
import { decideLiveLocation, readLaunchAgents, readLaunchAgentsStrict } from './liveLocation'
import type { LiveLocation } from './liveLocation'
import { createLoginItemPort, onLoginItemChanged, syncAtStartup } from './loginItem'
import type { LoginItemPort } from './loginItem'
import { SANDBOX_USER } from './proc'
import { DraftGuard, QuitController } from './quitGuard'
import { buildSidecarLaunch, MODE_ENV, resolveMode } from './safety'
import type { SidecarLaunch } from './safety'
import { SidecarManager } from './sidecarManager'
import { assertLiveAllowed, createE2ETrayHook, E2E_TRAY_HOOK_GLOBAL, e2eTrayHookEnabled, guardModeForTest } from './testGuards'
import { TrayController } from './trayController'
import { toElectronTemplate } from './trayElectron'
import type { TrayViewPort } from './trayElectron'
import { noteIconPng } from './trayIcon'
import { spawnChildStopper, stopAlarms } from './trayStop'
import { labelPrefix } from './vanishing'
import { buildWindowOptions, hardenSession, hardenWebContents, isAppUrl, windowBackground } from './window'
import { WriteFlow } from './writeFlow'

const devServerUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']
const rendererIndex = join(__dirname, '../renderer/index.html')
const rendererFileUrl = pathToFileURL(rendererIndex).href

// 패키징 전에는 userData를 desktop/.dev-home 아래로 분리합니다(ADR-0002 8절, S18·S20).
// 개발 빌드가 실제 ~/Library/Application Support/Autoplay Jazz/를 쓰지 않게 하기 위함입니다.
// M6 P1 결정 3: Chromium 부가 폴더 crashDumps·logs도 같은 시점에 .dev-home 아래로(devPaths.ts). 패키징된 앱은 빈 목록.
// **app ready 전, 단일 인스턴스 잠금보다 먼저** 해야 합니다: 잠금 파일(SingletonLock 등)이 userData 폴더에 생기기 때문입니다.
for (const [name, p] of devPathOverrides({ packaged: app.isPackaged, appPath: app.getAppPath() })) {
  app.setPath(name, p)
}

// 앱 중복 실행 방지(ADR-0001 5절 "앱 종료"). 두 번째 인스턴스는 사이드카를 띄우기 전에 끝냅니다.
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) app.quit()

app.on('web-contents-created', (_event, contents) => {
  hardenWebContents(contents)
})

let mainWindow: BrowserWindow | undefined

// 네이티브 확인 대화상자(S15·S17·종료·미저장). 창이 있으면 그 창에 붙입니다.
const dialogs = createDialogs((o) => (mainWindow ? dialog.showMessageBox(mainWindow, o) : dialog.showMessageBox(o)))
// 폼 초안의 미저장 상태(renderer가 IPC로 알림). 창 닫기·종료 전에 main이 확인합니다.
const draft = new DraftGuard(() => dialogs.confirmDiscard())

/**
 * M5 Tray (ADR-0003, #45). Tray 객체는 모듈 변수로 잡아 둡니다(지역 변수면 GC로 메뉴 막대에서 사라짐).
 * Dock은 Tray가 실제로 만들어진 뒤에만 숨깁니다(dock.ts).
 */
let tray: Tray | undefined
let trayCtl: TrayController | undefined
/** powerMonitor 리스너 해제(종료 때) */
let removePowerListeners: (() => void) | undefined
const dockCtl = new DockController({
  dock: process.platform === 'darwin' ? app.dock : undefined,
  windowCount: () => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length,
  trayReady: () => tray !== undefined && !tray.isDestroyed(),
})

function createWindow(): void {
  dockCtl.onWindowOpening()
  const win = new BrowserWindow(
    buildWindowOptions(join(__dirname, '../preload/index.js'), {
      dark: nativeTheme.shouldUseDarkColors,
      workArea: screen.getPrimaryDisplay().workAreaSize,
    }),
  )
  mainWindow = win
  draft.setDirty(false) // 새 창(새 renderer)은 초안이 없음
  win.on('close', (event) => draft.onWindowClose(event, () => win.close()))
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = undefined
    draft.setDirty(false)
    // 실제로 닫힌 뒤에만(미저장 확인으로 취소될 수 있는 close가 아니라) Dock을 숨길지 봅니다
    dockCtl.onNoWindowMaybe()
  })
  win.once('ready-to-show', () => {
    win.show()
  })
  // 남경 님 결정 2026-12-10 10:14: 설정 창을 "새로 열 때"만 ✓ 결과 줄을 지움(Tray·설정 창 같은 상태).
  // 창의 focus(다른 앱에 갔다 돌아옴)로는 지우지 않습니다. 새 타이머 없음
  trayCtl?.onSettingsOpened() // 창을 새로 엶
  if (devServerUrl) {
    void win.loadURL(devServerUrl)
  } else {
    void win.loadFile(rendererIndex)
  }
}

/** Tray "설정 열기"·두 번째 실행: 창이 있으면 앞으로, 없으면 만듦 */
function showSettingsWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
    // 창이 이미 있어도 Tray "설정 열기"·두 번째 실행은 "새로 여는 것"으로 봄 → ✓ 지움(남경 님 결정 2026-12-10 10:14)
    trayCtl?.onSettingsOpened()
    return
  }
  createWindow()
}

app.on('second-instance', () => {
  // Tray 전용으로 시작해 창이 없을 수 있으므로 없으면 만듭니다
  if (app.isReady()) showSettingsWindow()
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
/** 쓰기 세션(종료 확인이 "적용 중"인지 볼 때 씀) */
let writeFlow: WriteFlow | undefined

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
  // M6 P1 결정 2: 테스트 중이면 실제 LaunchAgents를 읽기 전에 던짐(startApp의 guardModeForTest에 이은 두 번째 확인).
  // 패키징된 앱에서는 아무것도 하지 않습니다(testGuards.ts).
  assertLiveAllowed({ packaged: app.isPackaged, mode, env: process.env, accountHome: me.homedir })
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

/** 실제 Tray(메뉴 막대) 만들기. 실패하면 undefined(그러면 Dock도 숨기지 않음) */
function createTrayView(): TrayViewPort | undefined {
  try {
    const img = nativeImage.createEmpty()
    img.addRepresentation({ scaleFactor: 1, buffer: noteIconPng(16) })
    img.addRepresentation({ scaleFactor: 2, buffer: noteIconPng(32) })
    img.setTemplateImage(true)
    tray = new Tray(img)
    tray.setToolTip('Autoplay Jazz')
  } catch (e) {
    console.error(`tray: 만들지 못함: ${e instanceof Error ? e.message : String(e)}`)
    tray = undefined
    return undefined
  }
  return {
    setMenu: (items) => tray?.setContextMenu(Menu.buildFromTemplate(toElectronTemplate(items, (a) => trayCtl?.onAction(a)))),
    setTitle: (t) => tray?.setTitle(t),
  }
}

/** startApp 결과: 시작할 때 창을 만들지(Tray 전용 시작이 아니거나 Tray를 못 만들었으면 만듦) */
function startApp(): { openWindow: boolean } {
  // M6 P1 결정 2: 패키징 전 + 테스트 표시(또는 HOME≠계정 홈)이면 live 계열을 sandbox로 강제(S6과 같은 fail-safe 방향).
  // 패키징된 앱은 resolveMode 결과 그대로(testGuards.ts). passwd 홈은 비교에만 씀
  const decision = guardModeForTest(resolveMode({ packaged: app.isPackaged, envMode: process.env[MODE_ENV] }), {
    packaged: app.isPackaged,
    env: process.env,
    accountHome: userInfo().homedir,
  })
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
    onPost: (op) => store.beginPost(op),
  })

  // S18: 적용 전 자동 백업. 쓰기·지우기는 FsGuard로만(S20). 패키징 전 userData는 .dev-home 아래(파일 위쪽 setPath).
  const devHome = app.isPackaged ? undefined : devHomeOf(app.getAppPath())
  const userData = app.getPath('userData')
  let guard: FsGuard | undefined
  let backups: BackupStore | undefined
  let backupError: string | undefined
  try {
    guard = new FsGuard(allowedWriteRoots({ packaged: app.isPackaged, userData, tmp: tmpdir(), ...(devHome ? { devHome } : {}) }))
    backups = new BackupStore({ root: backupRoot({ packaged: app.isPackaged, userData, ...(devHome ? { devHome } : {}) }), guard })
  } catch (e) {
    backupError = e instanceof Error ? e.message : String(e)
  }
  // launchd 라벨 접두사: live 계열은 실제 계정 이름(사이드카 env의 LOGNAME), sandbox는 jazzdev (jazz_settings.py:28)
  const prefix = labelPrefix(mode === 'sandbox' ? SANDBOX_USER : userInfo().username)
  const flow = new WriteFlow({
    proxy,
    mode,
    labelPrefix: prefix,
    applyBlockedReason: () => store.applyBlockedReason(),
    confirmVanishing: (items) => dialogs.confirmVanishing(items),
    confirmCopy: (loc) => dialogs.confirmCopy(loc),
    backup: (s) => {
      if (!backups) throw new Error(backupError ?? '백업 위치를 준비하지 못했습니다')
      return backups.create(s)
    },
    // ADR-0002 8절: 백업에 jazz plist 원문. 사이드카의 HOME과 같은 곳의 LaunchAgents를 읽기 전용으로 읽습니다.
    // sandbox는 .dev-home(planLaunch와 같은 경로)만, live는 실제 계정. live-readonly는 이 단계 전에 거부됩니다.
    // sandbox는 confineTo로 .dev-home 안의 링크를 막음(링크 대상이 실제 계정 쪽이어도 stat조차 하지 않음).
    readLaunchAgents: () => {
      if (mode === 'sandbox') {
        const devHomeDir = join(app.getAppPath(), '.dev-home')
        return readLaunchAgentsStrict(join(devHomeDir, 'Library', 'LaunchAgents'), { confineTo: devHomeDir })
      }
      const home = userInfo().homedir
      assertLiveAllowed({ packaged: app.isPackaged, mode, env: process.env, accountHome: home }) // M6 P1 결정 2
      return readLaunchAgentsStrict(join(home, 'Library', 'LaunchAgents'))
    },
    onBackup: (dir) => store.setLastBackup(dir),
    // 409 확인에서 취소하면 그 적용을 위해 만든 백업 하나만 지움(2026-12-08 결정, FsGuard 경유)
    removeBackup: (dir) => {
      if (!backups) throw new Error(backupError ?? '백업 위치를 준비하지 못했습니다')
      backups.remove(dir)
    },
    onBackupRemoved: (dir) => store.clearLastBackup(dir),
  })
  writeFlow = flow

  // ---------- M5: 앱 설정 · 로그인 항목 · Tray ----------
  // 앱 설정은 userData의 app-settings.json (쓰기는 FsGuard만, S20). 기본은 모두 꺼짐.
  const settings = new AppSettingsStore({ userData, writer: guard, read: (p) => readFileSync(p, 'utf8') })
  // 로그인 항목: 패키징 + live에서만 실제 API, 그 밖은 메모리 모의(loginItem.ts). 꺼져 있으면 호출 0회.
  const loginPort: LoginItemPort = createLoginItemPort({ packaged: app.isPackaged, mode, api: app })
  syncAtStartup(loginPort, settings.value.loginItem)
  const settingsView = (): AppSettingsView => ({ ...settings.value, loginItemReal: loginPort.real })
  // 화면 모드(#67): 창을 만들기 전에 정해야 첫 화면이 깜빡이지 않음(createWindow가 shouldUseDarkColors를 읽음)
  applyTheme(nativeTheme, settings.value.theme)

  const view = createTrayView()
  const launch = plan.launch
  const ctl = new TrayController({
    mode,
    labelPrefix: prefix,
    getConfig: () => proxy.get('config'),
    getStatus: () => proxy.get('status'),
    sidecarReady: () => mgrRef.current?.status.state === 'ready',
    // 확인된 사이드카 연결의 대상 폴더(핸드셰이크 base, ping으로 확인됨). <base>/jazz.sh만 씁니다
    scriptsBase: () => mgrRef.current?.connection?.base,
    isBusy: () => flow.running,
    sessionKind: () => flow.kind,
    whenIdle: () => flow.whenIdle(),
    testPlay: (a) => flow.testPlay(a),
    testStop: () => flow.testStop(),
    // 정지 ②: spawnChild(사이드카와 같은 env 규칙, S24). live-readonly는 대기열·spawnChild가 이중으로 막음(S19)
    stopAlarms: async (ids, scriptsDir) =>
      launch
        ? stopAlarms(ids, { mode, scriptsDir, spawn: spawnChildStopper(launch.envCtx) })
        : ids.map((id) => ({ id, status: 'failed' as const, error: '사이드카 실행 계획이 없습니다' })),
    view: view ?? { setMenu: () => {}, setTitle: () => {} },
    showTime: () => settings.value.showTimeInTray,
    openSettings: () => showSettingsWindow(),
    quit: () => app.quit(),
    onState: (s) => mainWindow?.webContents.send(IPC.trayStateChanged, s),
    log: (s) => console.error(s),
  })
  trayCtl = ctl
  // M6 D3: E2E 전용 Tray 훅. env 플래그 '1' **그리고** 패키징 전 **그리고** 실제 모드 sandbox일 때만 전역에 겁니다.
  // 패키징된 앱·live 계열·플래그 없음에서는 전역 이름이 생기지 않습니다(testGuards.ts, test/testGuards.test.ts).
  if (e2eTrayHookEnabled({ packaged: app.isPackaged, mode, env: process.env })) {
    console.warn('e2e: Tray 테스트 훅을 켰습니다(패키징 전 sandbox 전용)')
    ;(globalThis as Record<string, unknown>)[E2E_TRAY_HOOK_GLOBAL] = createE2ETrayHook(() => trayCtl)
  }
  settings.onChange((next, before) => {
    onLoginItemChanged(loginPort, before.loginItem, next.loginItem)
    if (next.theme !== before.theme) applyTheme(nativeTheme, next.theme) // 창 배경색은 nativeTheme 'updated' 리스너가 맞춤
    ctl.render() // 메뉴 막대 시각 표시
  })
  // 갱신 시점(ADR-0003 4절): 매 분(컨트롤러), 잠자기 해제·화면 잠금 해제, 저장·적용 성공 직후, 사이드카 상태 변화.
  // 파일 감시는 하지 않습니다(Q-M5-1 B).
  const onWake = (): void => void ctl.refresh()
  powerMonitor.on('resume', onWake)
  powerMonitor.on('unlock-screen', onWake)
  removePowerListeners = () => {
    powerMonitor.off('resume', onWake)
    powerMonitor.off('unlock-screen', onWake)
  }
  const refreshAfter = async <T extends { ok: boolean; value?: { ok: boolean } }>(p: Promise<T>): Promise<T> => {
    const r = await p
    if (r.ok && r.value?.ok) void ctl.refresh()
    return r
  }

  // 대기 동작이 있으면 POST가 시작·끝날 때만 대기 이유를 다시 그림(ping 결과 등 다른 앱 상태 변화로는 메뉴를 다시 만들지 않음).
  // 새 타이머·폴링 없음. 세션 안 POST 밖 구간(S17 확인 등)의 전이는 대기열 자신의 onChange가 다시 그림.
  let lastPostKey = ''
  store.onChange((s) => {
    mainWindow?.webContents.send(IPC.appStateChanged, s)
    const key = s.pendingPost ? `${s.pendingPost.op}@${s.pendingPost.startedAt}` : ''
    if (key === lastPostKey) return
    lastPostKey = key
    if (ctl.queue.pending.length > 0) ctl.render()
  })
  registerIpc(ipcMain, {
    isAppSender: (url) => isAppUrl(url, { rendererFileUrl, devServerUrl }),
    getVersion: () => app.getVersion(),
    getConfig: () => proxy.get('config'),
    getStatus: () => proxy.get('status'),
    getAppState: () => store.view,
    save: (p) => refreshAfter(flow.save(p)),
    apply: (p) => refreshAfter(flow.apply(p)),
    testPlay: (a) => flow.testPlay(a),
    testStop: () => flow.testStop(),
    setDraftDirty: (d) => draft.setDirty(d),
    getTrayState: () => ctl.state,
    getAppSettings: () => settingsView(),
    setAppSettings: (patch) => {
      settings.set(patch)
      return settingsView()
    },
  })
  ctl.start()
  const openWindow = !settings.value.trayOnly || view === undefined

  if (!plan.launch) {
    store.setNotStarted(plan.notStarted ?? '사이드카를 띄우지 않았습니다')
    return { openWindow }
  }
  const opts = {
    launch: plan.launch,
    // M6b: 패키징본은 Resources/python/sidecar.py(asar 밖), 패키징 전은 지금과 같은 <앱 경로>/python/sidecar.py
    script: sidecarScriptPath({ packaged: app.isPackaged, appPath: app.getAppPath(), resourcesPath: process.resourcesPath }),
    verifyReady: (conn: Parameters<typeof verifyPing>[0]) => verifyPing(conn),
    ...(plan.expectedLiveBase ? { expectedLiveBase: plan.expectedLiveBase } : {}),
  }
  sidecar = new SidecarManager(opts)
  mgrRef.current = sidecar
  let lastState = ''
  sidecar.onStatus((s) => {
    console.log(`sidecar: ${s.state}${s.reason ? ` (${s.reason})` : ''}${s.busy ? ' busy' : ''}`)
    if (s.state !== lastState) {
      lastState = s.state
      void ctl.refresh() // 사이드카 상태 변화(ready가 되면 예약·설정을 받음, 아니면 재생 비활성 반영)
    }
  })
  store.attach(sidecar)
  const mgr = sidecar
  health = new HealthMonitor({
    mgr,
    ping: async () => {
      const c = mgr.connection
      return c ? (await getWith(c, 'ping')).ok : false
    },
    // POST 진행 중의 ping 결과로 "응답 대기(살아 있음)"/"응답 없음"을 구분해 보여 줌(자동으로 끊지 않음)
    onResult: (alive) => store.notePing(alive),
    // 확인 대화상자·백업·409 확인 대기처럼 POST 밖 구간에서도 적용 세션 중이면 재시작하지 않음(M4 리뷰 1)
    isBusy: () => flow.running,
  })
  sidecar.start()
  health.start()
  return { openWindow }
}

// 앱 종료 (quitGuard.ts): 미저장 초안 확인 → POST 진행 중이면 "적용 중입니다 — 그래도 종료할까요?"
// (기다리기 = 끝난 뒤 정리, 강제 종료 = 사람이 고른 뒤에만 stop({ force: true })) → 앱이 띄운 사이드카만 정리(S12).
// M5: 종료가 결정되면(미저장 확인 통과) Tray 대기 동작을 버리고, 정지 직전에 Tray 타이머를 멈춥니다.
const quitter = new QuitController({
  mgr: () => sidecar,
  session: () => writeFlow,
  draft,
  confirmQuitWhileBusy: () => dialogs.confirmQuitWhileBusy(),
  onQuitDecided: () => trayCtl?.onQuitDecided(),
  beforeStop: () => {
    health?.stop()
    trayCtl?.dispose()
  },
  quit: () => app.quit(),
})
app.on('before-quit', (event) => quitter.onBeforeQuit(event))
app.on('will-quit', () => {
  removePowerListeners?.()
  removePowerListeners = undefined
  trayCtl?.dispose()
  tray?.destroy()
  tray = undefined
})

if (gotLock) {
  void app.whenReady().then(() => {
    hardenSession(session.defaultSession, { csp: cspFor(devServerUrl) })
    const { openWindow } = startApp()
    if (openWindow) createWindow()
    else dockCtl.onNoWindowMaybe() // Tray 전용 시작: 창 없이, Dock도 숨김
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
    // macOS 화면 모드가 바뀌면 창 배경색(로드 전·크기 바꿀 때 보이는 바탕)만 맞춥니다. 화면 색은 renderer의 prefers-color-scheme
    nativeTheme.on('updated', () => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setBackgroundColor(windowBackground(nativeTheme.shouldUseDarkColors))
    })
  })
}

// macOS: 창을 모두 닫아도 앱은 Tray로 남습니다(ADR-0003 5절). Dock 숨김은 창의 closed에서.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

