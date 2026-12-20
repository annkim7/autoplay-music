/** 안전 규칙 S23: BrowserWindow 보안 기본값 (`window.test.ts › secure defaults`). */
import type { Session, WebContents } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { cspFor, devRendererCsp, RENDERER_CSP } from '../src/shared/csp'
import {
  buildWindowOptions,
  fitWindowSize,
  hardenSession,
  hardenWebContents,
  isAppUrl,
  secureWebPreferences,
  windowBackground,
  withCspHeader,
} from '../src/main/window'

describe('secure defaults', () => {
  it('webPreferences 스냅샷', () => {
    expect(secureWebPreferences('/app/out/preload/index.js')).toMatchInlineSnapshot(`
      {
        "allowRunningInsecureContent": false,
        "contextIsolation": true,
        "experimentalFeatures": false,
        "nodeIntegration": false,
        "nodeIntegrationInSubFrames": false,
        "nodeIntegrationInWorker": false,
        "preload": "/app/out/preload/index.js",
        "sandbox": true,
        "spellcheck": false,
        "webSecurity": true,
        "webviewTag": false,
      }
    `)
  })

  it('핵심 4개 값은 스냅샷 갱신과 별개로 단언', () => {
    const wp = buildWindowOptions('/p.js').webPreferences
    expect(wp?.contextIsolation).toBe(true)
    expect(wp?.sandbox).toBe(true)
    expect(wp?.nodeIntegration).toBe(false)
    expect(wp?.webSecurity).toBe(true)
  })

  it('창 제목은 앱 이름, 준비 전에는 숨김', () => {
    const o = buildWindowOptions('/p.js')
    expect(o.title).toBe('Autoplay Jazz')
    expect(o.show).toBe(false)
  })
})

describe('포스터 창 옵션 (#65)', () => {
  it('기본 1152×720, 최소 960×600, hiddenInset, 신호등 (28, 24), 라이트 배경', () => {
    const o = buildWindowOptions('/p.js')
    expect(o).toMatchObject({
      width: 1152,
      height: 720,
      minWidth: 960,
      minHeight: 600,
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 28, y: 24 },
      backgroundColor: '#EEEDEA',
    })
  })

  it('다크면 배경 #0B0B0B, 보안 기본값은 그대로', () => {
    const o = buildWindowOptions('/p.js', { dark: true })
    expect(o.backgroundColor).toBe('#0B0B0B')
    expect(windowBackground(false)).toBe('#EEEDEA')
    expect(o.webPreferences).toEqual(secureWebPreferences('/p.js'))
  })

  it('작업 영역이 작으면 비율을 지켜 줄이고, 최소 크기 아래로는 줄이지 않음 (#65-D9)', () => {
    expect(fitWindowSize(undefined)).toEqual({ width: 1152, height: 720 })
    expect(fitWindowSize({ width: 2560, height: 1415 })).toEqual({ width: 1152, height: 720 })
    expect(fitWindowSize({ width: 1440, height: 875 })).toEqual({ width: 1152, height: 720 })
    // 작은 작업 영역 1280×700 → 700/720 비율
    expect(fitWindowSize({ width: 1280, height: 700 })).toEqual({ width: 1120, height: 700 })
    expect(fitWindowSize({ width: 800, height: 500 })).toEqual({ width: 960, height: 600 })
    expect(fitWindowSize({ width: 0, height: 0 })).toEqual({ width: 1152, height: 720 })
    expect(buildWindowOptions('/p.js', { workArea: { width: 1280, height: 700 } })).toMatchObject({ width: 1120, height: 700 })
  })
})

function fakeContents() {
  const listeners = new Map<string, (event: { preventDefault: () => void }, ...rest: unknown[]) => void>()
  let openHandler: ((details: { url: string }) => { action: string }) | undefined
  const contents = {
    on: (name: string, fn: (event: { preventDefault: () => void }, ...rest: unknown[]) => void) => {
      listeners.set(name, fn)
      return contents
    },
    setWindowOpenHandler: (fn: (details: { url: string }) => { action: string }) => {
      openHandler = fn
    },
  }
  return { contents: contents as unknown as WebContents, listeners, open: () => openHandler }
}

describe('hardenWebContents', () => {
  for (const name of ['will-navigate', 'will-redirect', 'will-attach-webview']) {
    it(`${name} → preventDefault`, () => {
      const f = fakeContents()
      hardenWebContents(f.contents)
      const preventDefault = vi.fn()
      f.listeners.get(name)?.({ preventDefault }, 'https://example.com/')
      expect(preventDefault).toHaveBeenCalledOnce()
    })
  }

  it('새 창 → deny', () => {
    const f = fakeContents()
    hardenWebContents(f.contents)
    expect(f.open()?.({ url: 'https://example.com/' })).toEqual({ action: 'deny' })
  })
})

describe('hardenSession', () => {
  function fakeSession() {
    const s = {
      requestHandler: undefined as undefined | ((wc: unknown, p: string, cb: (ok: boolean) => void) => void),
      checkHandler: undefined as undefined | (() => boolean),
      headersHandler: undefined as
        | undefined
        | ((d: { responseHeaders?: Record<string, string[]> }, cb: (r: unknown) => void) => void),
    }
    const ses = {
      setPermissionRequestHandler: (fn: typeof s.requestHandler) => {
        s.requestHandler = fn
      },
      setPermissionCheckHandler: (fn: typeof s.checkHandler) => {
        s.checkHandler = fn
      },
      webRequest: {
        onHeadersReceived: (fn: typeof s.headersHandler) => {
          s.headersHandler = fn
        },
      },
    }
    return { ses: ses as unknown as Session, s }
  }

  it('모든 권한 요청·확인 거부', () => {
    const { ses, s } = fakeSession()
    hardenSession(ses, {})
    for (const p of ['notifications', 'media', 'geolocation', 'clipboard-read']) {
      const cb = vi.fn()
      s.requestHandler?.({}, p, cb)
      expect(cb).toHaveBeenCalledWith(false)
    }
    expect(s.checkHandler?.()).toBe(false)
  })

  it('csp를 주지 않으면 헤더 훅을 걸지 않음', () => {
    const { ses, s } = fakeSession()
    hardenSession(ses, {})
    expect(s.headersHandler).toBeUndefined()
  })

  it('빌드 실행(cspFor(undefined))이면 응답 헤더에 ADR 원문 CSP', () => {
    const { ses, s } = fakeSession()
    hardenSession(ses, { csp: cspFor(undefined) })
    const cb = vi.fn()
    s.headersHandler?.({ responseHeaders: { 'content-security-policy': ['x'], A: ['1'] } }, cb)
    expect(cb).toHaveBeenCalledWith({
      responseHeaders: { A: ['1'], 'Content-Security-Policy': [RENDERER_CSP] },
    })
  })

  it('개발 서버면 응답 헤더에 개발 서버 전용 완화 CSP', () => {
    const { ses, s } = fakeSession()
    const url = 'http://localhost:5173'
    hardenSession(ses, { csp: cspFor(url) })
    const cb = vi.fn()
    s.headersHandler?.({ responseHeaders: {} }, cb)
    expect(cb).toHaveBeenCalledWith({ responseHeaders: { 'Content-Security-Policy': [devRendererCsp(url)] } })
  })

  it('withCspHeader: 헤더가 없어도 동작', () => {
    expect(withCspHeader(undefined)).toEqual({ 'Content-Security-Policy': [RENDERER_CSP] })
  })
})

describe('isAppUrl (IPC 발신자 확인)', () => {
  const rendererFileUrl = 'file:///app/out/renderer/index.html'
  it.each([
    ['file:///app/out/renderer/index.html', true],
    ['file:///app/out/renderer/index.html#/x', true],
    ['file:///app/out/renderer/other.html', false],
    ['file:///etc/passwd', false],
    ['https://example.com/', false],
    ['about:blank', false],
    ['not a url', false],
    ['', false],
  ])('빌드: %s → %s', (url, ok) => {
    expect(isAppUrl(url, { rendererFileUrl })).toBe(ok)
  })

  it('개발 서버: 같은 origin만', () => {
    const allowed = { rendererFileUrl, devServerUrl: 'http://localhost:5173' }
    expect(isAppUrl('http://localhost:5173/', allowed)).toBe(true)
    expect(isAppUrl('http://localhost:5174/', allowed)).toBe(false)
    expect(isAppUrl(rendererFileUrl, allowed)).toBe(false)
    expect(isAppUrl(undefined, allowed)).toBe(false)
  })
})
