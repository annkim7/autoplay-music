/**
 * M6b (#60): 패키징 검사 스크립트(scripts/inspectPackage.ts)의 판정 로직.
 * 실제 빌드 산출물·실제 홈 없이 임시 폴더에 가짜 .app 구조를 만들고, asar 목록은 주입합니다.
 * (이름 후보: S14 `M7 패키징 검사`를 M6b에서 일부 앞당김)
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { inspectPackage, judgeAsarEntries, normalizeEntry, runCli } from '../scripts/inspectPackage'

const GOOD_ASAR = ['/package.json', '/out', '/out/main', '/out/main/index.js', '/out/preload/index.js', '/out/renderer/index.html']

let root: string
let app: string
let res: string

/** 통과하는 최소 .app 구조 */
function makeGoodApp(): void {
  mkdirSync(join(res, 'python'), { recursive: true })
  writeFileSync(join(res, 'python', 'sidecar.py'), '# fixture\n')
  writeFileSync(join(res, 'app.asar'), 'fixture')
  mkdirSync(join(res, 'en.lproj'))
}

const listOf =
  (entries: readonly string[]) =>
  (): readonly string[] =>
    entries

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'autoplay-jazz-inspect-'))
  app = join(root, 'Autoplay Jazz.app')
  res = join(app, 'Contents', 'Resources')
  mkdirSync(res, { recursive: true })
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('judgeAsarEntries', () => {
  it('out/**·package.json만이면 통과', () => {
    expect(judgeAsarEntries(GOOD_ASAR).failures).toStrictEqual([])
  })

  it.each(['python', 'dev', 'e2e', 'test', 'src'])('최상위 %s/가 있으면 실패', (top) => {
    const f = judgeAsarEntries([...GOOD_ASAR, `/${top}`, `/${top}/x.txt`]).failures
    expect(f).toHaveLength(1)
    expect(f[0]).toContain(`${top}/`)
  })

  it('asar 안 python/sidecar.py도 실패(사이드카는 asar 밖이어야 함)', () => {
    expect(judgeAsarEntries([...GOOD_ASAR, '/python/sidecar.py']).failures.join()).toContain('python/')
  })

  it.each(['fakebin', '.dev-home'])('어느 깊이든 %s가 있으면 실패', (name) => {
    expect(judgeAsarEntries([...GOOD_ASAR, `/out/x/${name}`, `/out/x/${name}/launchctl`]).failures.join()).toContain(name)
  })

  it('asar 안 node_modules는 실패(asar에는 out/**·package.json만). 안의 src·test는 최상위 금지로 겹쳐 세지 않음', () => {
    const j = judgeAsarEntries([...GOOD_ASAR, '/node_modules', '/node_modules/react', '/node_modules/react/src/a.js', '/node_modules/x/test/b.js'])
    expect(j.failures).toHaveLength(1)
    expect(j.failures[0]).toContain('node_modules 항목 4건')
  })

  it('out/ 안의 node_modules도 실패', () => {
    expect(judgeAsarEntries([...GOOD_ASAR, '/out/main/node_modules/x.js']).failures.join()).toContain('node_modules')
  })

  it('out/·package.json 밖의 다른 항목도 실패(예: README, 다른 폴더)', () => {
    const f = judgeAsarEntries([...GOOD_ASAR, '/README.md', '/build', '/build/icon.png']).failures
    expect(f).toHaveLength(1)
    expect(f[0]).toContain('out/·package.json 밖 항목 3건')
  })

  it('정상 목록이면 정보에 항목 수만 표시', () => {
    expect(judgeAsarEntries(GOOD_ASAR).notes).toStrictEqual([`asar 항목 ${GOOD_ASAR.length}개`])
  })

  it('out/main/index.js가 없으면 실패', () => {
    expect(judgeAsarEntries(['/package.json', '/out/renderer/index.html']).failures.join()).toContain('out/main/index.js')
  })

  it('경로 모양 정규화(앞의 /, 역슬래시)', () => {
    expect(normalizeEntry('/out/main/index.js')).toBe('out/main/index.js')
    expect(normalizeEntry('\\out\\main\\index.js')).toBe('out/main/index.js')
    expect(judgeAsarEntries(['package.json', 'out\\main\\index.js']).failures).toStrictEqual([])
  })
})

describe('inspectPackage (임시 폴더 픽스처)', () => {
  it('정상 구조면 통과', () => {
    makeGoodApp()
    const r = inspectPackage(app, { listAsar: listOf(GOOD_ASAR) })
    expect(r.failures).toStrictEqual([])
    expect(r.ok).toBe(true)
  })

  it('listAsar에는 Resources/app.asar 경로를 넘김', () => {
    makeGoodApp()
    const seen: string[] = []
    inspectPackage(app, {
      listAsar: (p) => {
        seen.push(p)
        return GOOD_ASAR
      },
    })
    expect(seen).toStrictEqual([join(res, 'app.asar')])
  })

  it('Resources가 없으면 실패', () => {
    rmSync(res, { recursive: true })
    expect(inspectPackage(app, { listAsar: listOf(GOOD_ASAR) }).ok).toBe(false)
  })

  it('app.asar가 없으면 실패', () => {
    makeGoodApp()
    rmSync(join(res, 'app.asar'))
    expect(inspectPackage(app, { listAsar: listOf(GOOD_ASAR) }).failures.join()).toContain('app.asar가 없음')
  })

  it('asar 밖 Resources/app 폴더가 있으면 실패', () => {
    makeGoodApp()
    mkdirSync(join(res, 'app'))
    expect(inspectPackage(app, { listAsar: listOf(GOOD_ASAR) }).failures.join()).toContain('Resources/app 폴더')
  })

  it('Resources/python이 없으면 실패', () => {
    makeGoodApp()
    rmSync(join(res, 'python'), { recursive: true })
    expect(inspectPackage(app, { listAsar: listOf(GOOD_ASAR) }).failures.join()).toContain('python 폴더가 없음')
  })

  it.each([
    ['tests 폴더', (): void => mkdirSync(join(res, 'python', 'tests'))],
    ['__pycache__', (): void => mkdirSync(join(res, 'python', '__pycache__'))],
    ['다른 파일', (): void => writeFileSync(join(res, 'python', 'jazz_settings.py'), '')],
  ])('Resources/python에 sidecar.py 말고 %s가 있으면 실패', (_label, add) => {
    makeGoodApp()
    add()
    expect(inspectPackage(app, { listAsar: listOf(GOOD_ASAR) }).failures.join()).toContain('sidecar.py 하나만')
  })

  it('sidecar.py가 없으면(빈 폴더) 실패', () => {
    makeGoodApp()
    rmSync(join(res, 'python', 'sidecar.py'))
    expect(inspectPackage(app, { listAsar: listOf(GOOD_ASAR) }).failures.join()).toContain('비어 있음')
  })

  it('sidecar.py가 링크면 실패', () => {
    makeGoodApp()
    writeFileSync(join(root, 'real.py'), '')
    rmSync(join(res, 'python', 'sidecar.py'))
    symlinkSync(join(root, 'real.py'), join(res, 'python', 'sidecar.py'))
    expect(inspectPackage(app, { listAsar: listOf(GOOD_ASAR) }).failures.join()).toContain('일반 파일이 아님')
  })

  it('python 폴더 자체가 링크면 실패', () => {
    makeGoodApp()
    mkdirSync(join(root, 'realpy'))
    writeFileSync(join(root, 'realpy', 'sidecar.py'), '')
    rmSync(join(res, 'python'), { recursive: true })
    symlinkSync(join(root, 'realpy'), join(res, 'python'))
    expect(inspectPackage(app, { listAsar: listOf(GOOD_ASAR) }).failures.join()).toContain('일반 폴더가 아님')
  })

  it.each([
    ['Resources/fakebin', ['fakebin']],
    ['Resources/.dev-home', ['.dev-home']],
    ['깊은 곳의 fakebin', ['en.lproj', 'dev', 'fakebin']],
  ])('%s가 있으면 실패', (_label, parts) => {
    makeGoodApp()
    mkdirSync(join(res, ...parts), { recursive: true })
    const f = inspectPackage(app, { listAsar: listOf(GOOD_ASAR) }).failures.join()
    expect(f).toContain(parts[parts.length - 1] ?? '')
  })

  it('asar 판정 실패도 결과에 합쳐짐', () => {
    makeGoodApp()
    expect(inspectPackage(app, { listAsar: listOf([...GOOD_ASAR, '/dev/fakebin/pmset']) }).ok).toBe(false)
  })
})

describe('runCli', () => {
  it('대상이 없으면 종료 코드 2', () => {
    const out: string[] = []
    expect(runCli([join(root, 'none.app')], root, (s) => out.push(s))).toBe(2)
    expect(out.join('\n')).toContain('npm run package')
  })

  it('검사 중 오류(가짜 app.asar라 실제 @electron/asar가 읽지 못함)는 종료 코드 1', () => {
    makeGoodApp()
    const out: string[] = []
    expect(runCli([app], root, (s) => out.push(s))).toBe(1)
    expect(out.join('\n')).toContain('검사 중 오류')
  })
})
