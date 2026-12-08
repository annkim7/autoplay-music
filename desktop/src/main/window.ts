/**
 * BrowserWindow 보안 기본값 (ADR-0001 6절, 안전 규칙 S23).
 *
 * Electron 런타임 없이 Vitest에서 검사할 수 있도록 순수 함수로 두고,
 * electron은 `import type`으로만 참조합니다. 테스트: test/window.test.ts
 */
import type { BrowserWindowConstructorOptions, Session, WebContents, WebPreferences } from 'electron'
import { APP_NAME } from '../shared/app'
import { RENDERER_CSP } from '../shared/csp'

export function secureWebPreferences(preloadPath: string): WebPreferences {
  return {
    preload: preloadPath,
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    experimentalFeatures: false,
    spellcheck: false,
  }
}

export function buildWindowOptions(preloadPath: string): BrowserWindowConstructorOptions {
  return {
    title: APP_NAME,
    width: 960,
    height: 720,
    minWidth: 640,
    minHeight: 480,
    show: false,
    webPreferences: secureWebPreferences(preloadPath),
  }
}

/**
 * 모든 webContents에 적용합니다(main의 `web-contents-created`).
 * - 페이지 이동(will-navigate, will-redirect)은 모두 거부. 앱은 한 페이지(SPA)라 이동할 일이 없습니다.
 * - 새 창(window.open, target=_blank)은 모두 거부.
 * - <webview> 붙이기도 거부.
 */
export function hardenWebContents(
  contents: Pick<WebContents, 'on' | 'setWindowOpenHandler'>,
): void {
  contents.on('will-navigate', (event) => {
    event.preventDefault()
  })
  contents.on('will-redirect', (event) => {
    event.preventDefault()
  })
  contents.on('will-attach-webview', (event) => {
    event.preventDefault()
  })
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
}

/** 응답 헤더에 CSP를 붙인 새 헤더 객체를 돌려줍니다(기존 CSP 헤더는 대소문자 무관하게 교체). */
export function withCspHeader(
  headers: Record<string, string[]> | undefined,
  csp: string = RENDERER_CSP,
): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const [k, v] of Object.entries(headers ?? {})) {
    if (k.toLowerCase() !== 'content-security-policy') out[k] = v
  }
  out['Content-Security-Policy'] = [csp]
  return out
}

/**
 * 세션 단위 보안 설정.
 * - 모든 권한 요청(알림, 마이크, 위치 등)과 권한 확인을 거부.
 * - `csp`를 주면 응답 헤더에 그 CSP를 붙입니다.
 *   - 빌드 실행: ADR 원문(`RENDERER_CSP`). meta 태그 CSP가 주 경로이고 헤더는 보조입니다.
 *   - 개발 서버: `devRendererCsp(url)`(HMR용 완화, M3). 개발 서버 index.html에는 meta 태그가 없으므로 이것이 유일한 CSP입니다.
 *   어느 쪽을 쓸지는 `cspFor(devServerUrl)`이 정합니다(src/shared/csp.ts).
 */
export function hardenSession(
  ses: Pick<Session, 'setPermissionRequestHandler' | 'setPermissionCheckHandler' | 'webRequest'>,
  opts: { csp?: string },
): void {
  ses.setPermissionRequestHandler((_wc, _permission, callback) => {
    callback(false)
  })
  ses.setPermissionCheckHandler(() => false)
  const csp = opts.csp
  if (csp) {
    ses.webRequest.onHeadersReceived((details, callback) => {
      callback({ responseHeaders: withCspHeader(details.responseHeaders, csp) })
    })
  }
}

/**
 * IPC 발신 프레임이 앱 자체 페이지인지 확인합니다(ADR-0001 6절).
 * - 빌드: renderer index.html의 file:// URL과 같아야 함(query·hash 무시)
 * - 개발: 개발 서버와 origin이 같아야 함
 */
export function isAppUrl(
  url: string | undefined,
  allowed: { rendererFileUrl: string; devServerUrl?: string | undefined },
): boolean {
  if (!url) return false
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  if (allowed.devServerUrl) {
    return u.origin === new URL(allowed.devServerUrl).origin
  }
  if (u.protocol !== 'file:') return false
  const expected = new URL(allowed.rendererFileUrl)
  return u.pathname === expected.pathname && u.host === expected.host
}
