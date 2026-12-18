/**
 * M6b (#60): 패키징 검사 스크립트(scripts/inspectPackage.ts)의 판정 로직.
 * 실제 빌드 산출물·실제 홈 없이 임시 폴더에 가짜 .app 구조를 만들고, asar 목록은 주입합니다.
 * (이름 후보: S14 `M7 패키징 검사`를 M6b에서 일부 앞당김)
 * M7(#62): `tests`·`__pycache__` 금지, 앱 아이콘 `icon.icns`, `--dmg-root`(가짜 마운트 구조) 검사와 인자 해석.
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  type CliArgs,
  DEFAULT_APP,
  DMG_ALLOWED_HIDDEN,
  FORBIDDEN_ANYWHERE,
  FORBIDDEN_ASAR_TOP,
  inspectDmgRoot,
  inspectPackage,
  judgeAsarEntries,
  normalizeEntry,
  parseArgs,
  runCli,
} from '../scripts/inspectPackage'

const GOOD_ASAR = ['/package.json', '/out', '/out/main', '/out/main/index.js', '/out/preload/index.js', '/out/renderer/index.html']

let root: string
let app: string
let res: string

/** 통과하는 최소 .app 구조 (M7: 앱 아이콘 icon.icns 포함) */
function makeGoodApp(): void {
  mkdirSync(join(res, 'python'), { recursive: true })
  writeFileSync(join(res, 'python', 'sidecar.py'), '# fixture\n')
  writeFileSync(join(res, 'app.asar'), 'fixture')
  writeFileSync(join(res, 'icon.icns'), 'icns\0\0\0\x08')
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

  it.each(['python', 'dev', 'e2e', 'test', 'tests', 'src'])('최상위 %s/가 있으면 실패(한 번만 셈)', (top) => {
    const f = judgeAsarEntries([...GOOD_ASAR, `/${top}`, `/${top}/x.txt`]).failures
    expect(f).toHaveLength(1)
    expect(f[0]).toContain(`${top}/`)
  })

  it('금지 상수에 M7 항목이 들어 있음', () => {
    expect(FORBIDDEN_ASAR_TOP).toContain('tests')
    expect(FORBIDDEN_ANYWHERE).toStrictEqual(['fakebin', '.dev-home', 'tests', '__pycache__'])
  })

  it.each(['tests', '__pycache__'])('어느 깊이든 %s가 있으면 실패(M7)', (name) => {
    const f = judgeAsarEntries([...GOOD_ASAR, `/out/x/${name}`, `/out/x/${name}/a.pyc`]).failures
    expect(f).toHaveLength(1)
    expect(f[0]).toContain(`${name} 항목 2건`)
  })

  it('최상위 python/ 아래 __pycache__는 python/ 실패 1건으로만 셈', () => {
    const f = judgeAsarEntries([...GOOD_ASAR, '/python', '/python/__pycache__', '/python/__pycache__/x.pyc']).failures
    expect(f).toHaveLength(1)
    expect(f[0]).toContain('python/ 항목 3건')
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
    ['Resources/tests (M7)', ['tests']],
    ['깊은 곳의 __pycache__ (M7)', ['en.lproj', '__pycache__']],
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

describe('inspectPackage › 앱 아이콘 (M7 D1)', () => {
  it('icon.icns가 없으면 실패', () => {
    makeGoodApp()
    rmSync(join(res, 'icon.icns'))
    expect(inspectPackage(app, { listAsar: listOf(GOOD_ASAR) }).failures.join()).toContain('icon.icns가 없음')
  })

  it('icon.icns가 icns 형식이 아니면 실패', () => {
    makeGoodApp()
    writeFileSync(join(res, 'icon.icns'), '\x89PNG')
    expect(inspectPackage(app, { listAsar: listOf(GOOD_ASAR) }).failures.join()).toContain('icns 형식이 아님')
  })

  it('icon.icns가 링크면 실패', () => {
    makeGoodApp()
    writeFileSync(join(root, 'real.icns'), 'icns')
    rmSync(join(res, 'icon.icns'))
    symlinkSync(join(root, 'real.icns'), join(res, 'icon.icns'))
    expect(inspectPackage(app, { listAsar: listOf(GOOD_ASAR) }).failures.join()).toContain('icon.icns가 일반 파일이 아님')
  })

  it('기본 electron.icns가 남아 있으면 실패', () => {
    makeGoodApp()
    writeFileSync(join(res, 'electron.icns'), 'icns')
    expect(inspectPackage(app, { listAsar: listOf(GOOD_ASAR) }).failures.join()).toContain('electron.icns가 있음')
  })
})

describe('inspectDmgRoot (임시 폴더에 가짜 마운트 구조, M7)', () => {
  let mnt: string

  /** 통과하는 dmg 최상위: 앱 + Applications 링크 + 허용 숨김 항목 */
  function makeGoodDmg(): void {
    mnt = join(root, 'mnt')
    mkdirSync(mnt)
    // beforeEach가 만든 root/Autoplay Jazz.app을 마운트 안으로 옮기는 대신 같은 구조를 다시 만듦
    app = join(mnt, 'Autoplay Jazz.app')
    res = join(app, 'Contents', 'Resources')
    mkdirSync(res, { recursive: true })
    makeGoodApp()
    symlinkSync('/Applications', join(mnt, 'Applications'))
    mkdirSync(join(mnt, '.background'))
    writeFileSync(join(mnt, '.DS_Store'), '')
  }

  it('정상 구조면 통과', () => {
    makeGoodDmg()
    const r = inspectDmgRoot(mnt, { listAsar: listOf(GOOD_ASAR) })
    expect(r.failures).toStrictEqual([])
    expect(r.ok).toBe(true)
  })

  it('허용 숨김 항목 상수(실측 3개 + .background·.fseventsd)', () => {
    expect(DMG_ALLOWED_HIDDEN).toStrictEqual(['.DS_Store', '.VolumeIcon.icns', '.background.tiff', '.background', '.fseventsd'])
  })

  it('2026-12-18 실측 최상위(앱·Applications·.DS_Store·.VolumeIcon.icns·.background.tiff)면 통과', () => {
    makeGoodDmg()
    rmSync(join(mnt, '.background'), { recursive: true })
    writeFileSync(join(mnt, '.VolumeIcon.icns'), 'icns')
    writeFileSync(join(mnt, '.background.tiff'), '')
    const r = inspectDmgRoot(mnt, { listAsar: listOf(GOOD_ASAR) })
    expect(r.failures).toStrictEqual([])
    expect(r.notes[0]).toBe('dmg 최상위: .DS_Store, .VolumeIcon.icns, .background.tiff, Applications, Autoplay Jazz.app')
  })

  it.each(['.fseventsd', '.background'])('허용 숨김 항목 %s(실측에는 없음)도 통과', (name) => {
    makeGoodDmg()
    rmSync(join(mnt, '.background'), { recursive: true })
    mkdirSync(join(mnt, name))
    expect(inspectDmgRoot(mnt, { listAsar: listOf(GOOD_ASAR) }).failures).toStrictEqual([])
  })

  it('앱이 없으면 실패', () => {
    makeGoodDmg()
    rmSync(app, { recursive: true })
    expect(inspectDmgRoot(mnt, { listAsar: listOf(GOOD_ASAR) }).failures.join()).toContain('Autoplay Jazz.app이 없음')
  })

  it('앱이 링크면 실패(앱 검사는 하지 않음)', () => {
    makeGoodDmg()
    const real = join(root, 'real.app')
    rmSync(app, { recursive: true })
    mkdirSync(real)
    symlinkSync(real, app)
    const f = inspectDmgRoot(mnt, { listAsar: listOf(GOOD_ASAR) }).failures
    expect(f.join()).toContain('Autoplay Jazz.app이 폴더가 아님')
    expect(f.some((x) => x.startsWith('앱: '))).toBe(false)
  })

  it('Applications 링크가 없으면 실패', () => {
    makeGoodDmg()
    rmSync(join(mnt, 'Applications'))
    expect(inspectDmgRoot(mnt, { listAsar: listOf(GOOD_ASAR) }).failures.join()).toContain('Applications 링크가 없음')
  })

  it('Applications가 폴더(링크 아님)면 실패', () => {
    makeGoodDmg()
    rmSync(join(mnt, 'Applications'))
    mkdirSync(join(mnt, 'Applications'))
    expect(inspectDmgRoot(mnt, { listAsar: listOf(GOOD_ASAR) }).failures.join()).toContain('Applications이 링크가 아님')
  })

  it('Applications 링크 대상이 /Applications가 아니면 실패', () => {
    makeGoodDmg()
    rmSync(join(mnt, 'Applications'))
    symlinkSync('/Users', join(mnt, 'Applications'))
    expect(inspectDmgRoot(mnt, { listAsar: listOf(GOOD_ASAR) }).failures.join()).toContain('실제: /Users')
  })

  it.each(['README.txt', '.dev-home', 'fakebin', '.Trashes'])('최상위에 예상 밖 항목 %s가 있으면 실패', (name) => {
    makeGoodDmg()
    mkdirSync(join(mnt, name))
    expect(inspectDmgRoot(mnt, { listAsar: listOf(GOOD_ASAR) }).failures.join()).toContain(`예상 밖 항목 1건: ${name}`)
  })

  it('앱 안의 실패는 "앱: "을 붙여 합침', () => {
    makeGoodDmg()
    mkdirSync(join(res, 'fakebin'))
    const f = inspectDmgRoot(mnt, { listAsar: listOf(GOOD_ASAR) }).failures
    expect(f).toStrictEqual(['앱: Contents/Resources 안에 fakebin가 있음'])
  })

  it('마운트 경로가 폴더가 아니면 실패', () => {
    writeFileSync(join(root, 'file'), '')
    expect(inspectDmgRoot(join(root, 'file'), { listAsar: listOf(GOOD_ASAR) }).ok).toBe(false)
  })
})

describe('parseArgs', () => {
  it.each<[string[], CliArgs]>([
    [[], { kind: 'app', path: DEFAULT_APP }],
    [['x.app'], { kind: 'app', path: 'x.app' }],
    [['--dmg-root', '/tmp/m'], { kind: 'dmg', path: '/tmp/m' }],
  ])('%j → %j', (argv, want) => {
    expect(parseArgs(argv)).toStrictEqual(want)
  })

  it.each([[['--dmg-root']], [['--dmg-root', '']], [['--dmg-root', '--x']], [['--dmg-root', 'a', 'b.app']], [['b.app', '--dmg-root', 'a']], [['a.app', 'b.app']], [['--dmg', 'a']], [['--dmg-root', 'a', '--dmg-root', 'b']]])(
    '%j → 오류',
    (argv) => {
      expect(parseArgs(argv).kind).toBe('error')
    },
  )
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

  it('인자가 틀리면 종료 코드 2와 사용법', () => {
    const out: string[] = []
    expect(runCli(['--dmg-root'], root, (s) => out.push(s))).toBe(2)
    expect(out.join('\n')).toContain('사용:')
  })

  it('--dmg-root 경로가 없으면 종료 코드 2와 마운트 안내', () => {
    const out: string[] = []
    expect(runCli(['--dmg-root', 'none'], root, (s) => out.push(s))).toBe(2)
    expect(out.join('\n')).toContain('hdiutil attach -readonly')
  })

  it('--dmg-root: 상대경로를 cwd 기준으로 풀고, 정상 구조면 종료 코드 0', () => {
    const mnt = join(root, 'mnt')
    const a = join(mnt, 'Autoplay Jazz.app', 'Contents', 'Resources')
    mkdirSync(join(a, 'python'), { recursive: true })
    writeFileSync(join(a, 'python', 'sidecar.py'), '')
    writeFileSync(join(a, 'app.asar'), '')
    writeFileSync(join(a, 'icon.icns'), 'icns')
    symlinkSync('/Applications', join(mnt, 'Applications'))
    const out: string[] = []
    expect(runCli(['--dmg-root', 'mnt'], root, (s) => out.push(s), { listAsar: listOf(GOOD_ASAR) })).toBe(0)
    expect(out.join('\n')).toContain(`검사 대상(dmg 마운트): ${mnt}`)
    expect(out[out.length - 1]).toBe('결과: 통과')
  })

  it('--dmg-root: 실패가 있으면 종료 코드 1', () => {
    mkdirSync(join(root, 'mnt'))
    const out: string[] = []
    expect(runCli(['--dmg-root', join(root, 'mnt')], root, (s) => out.push(s), { listAsar: listOf(GOOD_ASAR) })).toBe(1)
    expect(out[out.length - 1]).toMatch(/^결과: 실패 \d+건$/)
  })
})
