/** 안전 규칙 S23: CSP가 ADR-0001 6절 원문과 같고, 빌드 설정이 meta 태그로 넣는지 확인. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RENDERER_CSP } from '../src/shared/csp'

describe('CSP', () => {
  it('ADR-0001 6절 원문과 정확히 같음', () => {
    const adr = readFileSync(resolve(__dirname, '../../docs/adr/0001-electron-python-communication.md'), 'utf8')
    const m = /- CSP: `([^`]+)`/.exec(adr)
    expect(m?.[1]).toBe(RENDERER_CSP)
  })

  it('지시어 단위 단언', () => {
    const d = Object.fromEntries(
      RENDERER_CSP.split(';').map((s) => {
        const [k = '', ...v] = s.trim().split(/\s+/)
        return [k, v.join(' ')]
      }),
    )
    expect(d).toEqual({
      'default-src': "'self'",
      'script-src': "'self'",
      'style-src': "'self' 'unsafe-inline'",
      'connect-src': "'none'",
      'img-src': "'self' data:",
    })
  })

  it('빌드 설정이 CSP meta 태그를 넣음', () => {
    const cfg = readFileSync(resolve(__dirname, '../electron.vite.config.ts'), 'utf8')
    expect(cfg).toContain("'http-equiv': 'Content-Security-Policy', content: RENDERER_CSP")
  })
})
