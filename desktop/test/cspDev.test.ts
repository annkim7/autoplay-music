/**
 * 개발 서버 전용 완화 CSP (M3, decisions.md "개발 서버 CSP"). 빌드 CSP는 csp.test.ts(ADR 원문)와
 * bundle.test.ts(빌드 산출물 meta)가 고정합니다. 여기서는 개발/빌드 분기와 완화 범위를 고정합니다.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { cspFor, devRendererCsp, RENDERER_CSP } from '../src/shared/csp'

const directives = (csp: string): Record<string, string> =>
  Object.fromEntries(
    csp.split(';').map((s) => {
      const [k = '', ...v] = s.trim().split(/\s+/)
      return [k, v.join(' ')]
    }),
  )

describe('개발 서버 CSP', () => {
  it('분기: 개발 서버 URL이 없으면 ADR 원문, 있으면 완화 CSP', () => {
    expect(cspFor(undefined)).toBe(RENDERER_CSP)
    expect(cspFor('')).toBe(RENDERER_CSP)
    expect(cspFor('http://localhost:5173')).toBe(devRendererCsp('http://localhost:5173'))
    expect(cspFor('http://localhost:5173')).not.toBe(RENDERER_CSP)
  })

  it('완화는 script-src의 unsafe-inline(React Refresh 프리앰블)과 connect-src의 self·HMR 웹소켓 하나뿐', () => {
    const dev = directives(devRendererCsp('http://localhost:5173/'))
    const prod = directives(RENDERER_CSP)
    expect(dev).toStrictEqual({
      ...prod,
      'script-src': "'self' 'unsafe-inline'",
      'connect-src': "'self' ws://localhost:5173",
    })
    expect(devRendererCsp('https://127.0.0.1:4000')).toContain("connect-src 'self' wss://127.0.0.1:4000;")
    for (const c of [devRendererCsp('http://localhost:5173')]) {
      expect(c).not.toContain('unsafe-eval')
      expect(c).not.toMatch(/\*/) // 와일드카드 없음
    }
  })

  it('개발 서버 URL이 http(s)가 아니면 예외', () => {
    expect(() => devRendererCsp('file:///x')).toThrow()
    expect(() => devRendererCsp('not a url')).toThrow()
  })

  it('main 배선: 세션 헤더에 cspFor(devServerUrl)을 씀, 빌드 meta는 RENDERER_CSP 그대로', () => {
    const main = readFileSync(resolve(__dirname, '../src/main/index.ts'), 'utf8')
    expect(main).toContain('hardenSession(session.defaultSession, { csp: cspFor(devServerUrl) })')
    expect(main).toContain("const devServerUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']")
    const cfg = readFileSync(resolve(__dirname, '../electron.vite.config.ts'), 'utf8')
    expect(cfg).not.toContain('devRendererCsp')
  })
})
