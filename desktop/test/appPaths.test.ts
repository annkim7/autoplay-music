/**
 * M6b (#60): sidecar.py 경로(src/main/appPaths.ts, 순수 함수).
 * 패키징본은 asar 밖 Resources/python/sidecar.py, 패키징 전은 지금과 같은 <앱 경로>/python/sidecar.py.
 * 마지막 테스트는 index.ts 원문에서 사이드카 경로를 이 함수 한 곳으로만 만드는지 봅니다.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { sidecarScriptPath } from '../src/main/appPaths'

const APP = '/Applications/Autoplay Jazz.app/Contents'

describe('sidecarScriptPath', () => {
  it('패키징본: Resources/python/sidecar.py (asar 밖)', () => {
    const p = sidecarScriptPath({ packaged: true, appPath: `${APP}/Resources/app.asar`, resourcesPath: `${APP}/Resources` })
    expect(p).toBe(`${APP}/Resources/python/sidecar.py`)
    expect(p.includes('.asar')).toBe(false)
  })

  it('패키징 전: 지금과 같은 <앱 경로>/python/sidecar.py (resourcesPath는 쓰지 않음)', () => {
    expect(sidecarScriptPath({ packaged: false, appPath: '/r/desktop', resourcesPath: '/elsewhere/Resources' })).toBe('/r/desktop/python/sidecar.py')
  })

  it('E2E 임시 앱 루트도 패키징 전 규칙 그대로', () => {
    expect(sidecarScriptPath({ packaged: false, appPath: '/tmp/autoplay-jazz-e2e-x', resourcesPath: '/x' })).toBe(
      '/tmp/autoplay-jazz-e2e-x/python/sidecar.py',
    )
  })
})

describe('index.ts 배선 (원문 확인)', () => {
  const src = readFileSync(join(__dirname, '../src/main/index.ts'), 'utf8')

  it('사이드카 script는 sidecarScriptPath 한 곳에서만 만들고, 직접 조립한 python/sidecar.py 경로가 없음', () => {
    expect(src).toContain(
      'script: sidecarScriptPath({ packaged: app.isPackaged, appPath: app.getAppPath(), resourcesPath: process.resourcesPath }),',
    )
    expect(src.includes("'sidecar.py'")).toBe(false)
  })
})
