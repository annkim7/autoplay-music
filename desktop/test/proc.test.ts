/** 안전 규칙 S7: proc.ts 골격. M2b 전에는 어떤 자식 프로세스도 띄우지 않습니다. */
import { describe, expect, it } from 'vitest'
import { envFor, spawnChild } from '../src/main/proc'

describe('proc.ts (M1 골격)', () => {
  it.each(['sandbox', 'live-readonly', 'live'] as const)('%s: spawnChild는 실행하지 않고 예외', (mode) => {
    expect(() => spawnChild(mode, '/bin/echo', ['x'])).toThrow(/not implemented until M2b/)
  })

  it.each(['sandbox', 'live-readonly', 'live'] as const)('%s: envFor는 예외', (mode) => {
    expect(() => envFor(mode)).toThrow(/not implemented until M2b/)
  })
})
