/**
 * 안전 규칙 S4 `setup › isolatedEnv` (M1 부분).
 * TODO(M2a): PATH 첫 항목이 desktop/dev/fakebin인지 단언 추가.
 */
import { homedir, tmpdir, userInfo } from 'node:os'
import { realpathSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('isolatedEnv', () => {
  it('HOME이 임시 폴더이고 실제 홈이 아님', () => {
    const home = process.env['HOME'] ?? ''
    expect(realpathSync(home).startsWith(realpathSync(tmpdir()))).toBe(true)
    expect(home).not.toBe(userInfo().homedir)
    expect(homedir()).toBe(home)
  })
})
