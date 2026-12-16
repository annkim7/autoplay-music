/**
 * M6 P1 결정 3 (#57): 패키징 전에는 userData·crashDumps·logs를 <앱 경로>/.dev-home 아래로(src/main/devPaths.ts, 순수 함수).
 * 패키징된 앱은 아무것도 바꾸지 않음. 마지막 테스트는 index.ts 원문에서 setPath가 잠금·ready보다 먼저인지 봅니다.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { devHomeOf, devPathOverrides } from '../src/main/devPaths'

describe('devPathOverrides', () => {
  it('패키징된 앱은 빈 목록(운영 경로 그대로)', () => {
    expect(devPathOverrides({ packaged: true, appPath: '/Applications/Autoplay Jazz.app/Contents/Resources/app.asar' })).toStrictEqual([])
  })

  it('패키징 전에는 세 폴더 모두 .dev-home 아래', () => {
    const root = '/tmp/autoplay-jazz-e2e-x'
    expect(devHomeOf(root)).toBe('/tmp/autoplay-jazz-e2e-x/.dev-home')
    expect(devPathOverrides({ packaged: false, appPath: root })).toStrictEqual([
      ['userData', '/tmp/autoplay-jazz-e2e-x/.dev-home/userData'],
      ['crashDumps', '/tmp/autoplay-jazz-e2e-x/.dev-home/crashDumps'],
      ['logs', '/tmp/autoplay-jazz-e2e-x/.dev-home/logs'],
    ])
  })

  it('모든 경로가 dev-home 안(서로 다른 하위 폴더)', () => {
    const list = devPathOverrides({ packaged: false, appPath: '/r/desktop/' })
    const h = devHomeOf('/r/desktop/')
    for (const [, p] of list) expect(p.startsWith(`${h}/`)).toBe(true)
    expect(new Set(list.map(([, p]) => p)).size).toBe(list.length)
  })
})

describe('index.ts 배선 (원문 확인)', () => {
  const src = readFileSync(join(__dirname, '../src/main/index.ts'), 'utf8')

  // fsGuard.test.ts에 있던 S18 순서 검사를 여기로 옮겨 합침(M6 P1). 잠금 파일(SingletonLock)이 userData에 생기므로
  // userData를 .dev-home으로 옮긴 **뒤에** 잠가야 함. crashDumps·logs(결정 3)도 같은 반복에서 ready 전에.
  it('S18: setPath는 devPathOverrides 반복 한 곳뿐이고, 단일 인스턴스 잠금·whenReady보다 먼저', () => {
    const loop = src.indexOf('for (const [name, p] of devPathOverrides({ packaged: app.isPackaged, appPath: app.getAppPath() })) {\n  app.setPath(name, p)\n}')
    expect(loop).toBeGreaterThan(0)
    expect(src.split('app.setPath(').length - 1).toBe(1)
    expect(src.split('requestSingleInstanceLock').length - 1).toBe(1)
    expect(src.indexOf('requestSingleInstanceLock')).toBeGreaterThan(loop) // 주석·다른 호출도 앞에 없음
    expect(src.indexOf('app.whenReady()')).toBeGreaterThan(loop)
  })
})
