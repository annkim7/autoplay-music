/** 안전 규칙 S23: Fuses 값 고정. 적용(바이너리 기록)은 M7 패키징에서 합니다. */
import { describe, expect, it } from 'vitest'
import { FUSES } from '../src/shared/fuses'

describe('Fuses', () => {
  it('ADR-0001 6절 값', () => {
    expect(FUSES).toEqual({
      RunAsNode: false,
      EnableNodeOptionsEnvironmentVariable: false,
      EnableNodeCliInspectArguments: false,
      OnlyLoadAppFromAsar: true,
    })
  })
})
