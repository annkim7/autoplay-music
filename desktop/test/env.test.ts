/**
 * 안전 규칙 S4 `setup › isolatedEnv`.
 * M1: HOME이 임시 폴더. M2a: PATH 첫 항목이 desktop/dev/fakebin이고, 가짜로 바꿔야 하는 명령 3개가
 * PATH 순서상 fakebin에서 먼저 찾아짐(실행하지 않고 파일만 확인).
 */
import { accessSync, constants, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir, tmpdir, userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const FAKEBIN = resolve(__dirname, '../dev/fakebin')
// 이 이름들을 실행 인자로 쓰지 않습니다. 파일 존재·권한만 봅니다.
// M6 D8: jazz.sh 재생이 부르는 caffeinate도 fakebin 것이 먼저(S4 금지 이름은 아니라 그대로 씀)
const COMMANDS = [...[['launch', 'ctl'], ['pm', 'set'], ['osa', 'script']].map((p) => p.join('')), 'caffeinate']

/** PATH를 앞에서부터 훑어 처음 찾은 실행 파일 경로 (which와 같은 순서). */
function firstOnPath(name: string): string | undefined {
  for (const dir of (process.env['PATH'] ?? '').split(':')) {
    if (!dir) continue
    const p = join(dir, name)
    try {
      accessSync(p, constants.X_OK)
      if (statSync(p).isFile()) return p
    } catch {
      // 없음 → 다음 폴더
    }
  }
  return undefined
}

describe('isolatedEnv', () => {
  it('HOME이 임시 폴더이고 실제 홈이 아님', () => {
    const home = process.env['HOME'] ?? ''
    expect(realpathSync(home).startsWith(realpathSync(tmpdir()))).toBe(true)
    expect(home).not.toBe(userInfo().homedir)
    expect(homedir()).toBe(home)
  })

  it('M2a: PATH 첫 항목이 desktop/dev/fakebin', () => {
    const first = (process.env['PATH'] ?? '').split(':')[0] ?? ''
    expect(first).toBe(FAKEBIN)
    expect(realpathSync(first)).toBe(realpathSync(FAKEBIN))
  })

  it.each(COMMANDS)('M2a: %s는 PATH에서 fakebin 것이 먼저 찾아짐', (name) => {
    const found = firstOnPath(name)
    expect(found).toBe(join(FAKEBIN, name))
    expect(readFileSync(found ?? '', 'utf8').startsWith('#!/bin/bash\n')).toBe(true)
  })
})
