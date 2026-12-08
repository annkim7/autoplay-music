/**
 * 안전 규칙 S20: main의 파일 쓰기는 fsGuard로만, 허용 루트(모드별 userData·.dev-home·임시 폴더) 안에만.
 * 임시 폴더만 씁니다.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { allowedWriteRoots, FsGuard, realpathNearest } from '../src/main/fsGuard'
import { tempRoot } from './helpers/sandbox'

describe('fsGuard (S20)', () => {
  it('writes only under allowed roots', () => {
    const root = tempRoot('autoplay-jazz-fsguard-')
    const devHome = join(root, '.dev-home')
    const userData = join(devHome, 'userData')
    const outside = join(root, 'outside')
    mkdirSync(devHome)
    mkdirSync(outside)
    const g = new FsGuard([userData, devHome])

    // 허용: 루트 안(아직 없는 하위 폴더 포함)
    g.mkdir(join(userData, 'backups', '2026-12-08'))
    g.writeFile(join(userData, 'backups', '2026-12-08', 'alarms.json'), '{}')
    expect(readFileSync(join(userData, 'backups', '2026-12-08', 'alarms.json'), 'utf8')).toBe('{}')
    g.writeFile(join(devHome, 'note.txt'), 'x')

    // 거부: 루트 밖, 이름만 비슷한 형제(구분자 경계), .., 상대경로, 루트 안 링크가 밖을 가리킴
    const sibling = `${devHome}-evil`
    mkdirSync(sibling)
    const bad = [
      join(outside, 'x.txt'),
      join(sibling, 'x.txt'),
      `${userData}/../../outside/x.txt`,
      'relative/x.txt',
      join(root, 'x.txt'),
    ]
    for (const p of bad) {
      expect(() => g.writeFile(p, 'x'), p).toThrow(/S20/)
      expect(() => g.mkdir(join(p, 'd')), p).toThrow(/S20/)
    }
    symlinkSync(outside, join(devHome, 'escape'))
    expect(() => g.writeFile(join(devHome, 'escape', 'x.txt'), 'x')).toThrow(/S20/)
    symlinkSync(join(outside, 'target.txt'), join(devHome, 'file-link'))
    expect(() => g.writeFile(join(devHome, 'file-link'), 'x')).toThrow(/S20/)
    expect(readdirSync(outside)).toStrictEqual([])
    expect(existsSync(join(sibling, 'x.txt'))).toBe(false)
  })

  it('/var → /private/var 같은 조상 링크는 양쪽이 같이 풀려 통과', () => {
    // realpath하지 않은 임시 폴더 경로(macOS에서는 /var/folders/…, 실제는 /private/var/…)
    const raw = mkdtempSync(join(tmpdir(), 'autoplay-jazz-fsguard-raw-'))
    const g = new FsGuard([raw])
    g.mkdir(join(raw, 'a'))
    expect(existsSync(join(raw, 'a'))).toBe(true)
    expect(g.roots[0]).toBe(realpathNearest(raw))
  })

  it('removeTree (M4 백업 정리): 루트 안 폴더만, 루트 자체·링크·파일·루트 밖은 거부', () => {
    const root = tempRoot('autoplay-jazz-fsguard-rm-')
    const allowed = join(root, 'userData')
    const outside = join(root, 'outside')
    mkdirSync(join(allowed, 'backups', 'old', 'inner'), { recursive: true })
    mkdirSync(outside)
    const g = new FsGuard([allowed])
    g.writeFile(join(allowed, 'backups', 'file.txt'), 'x')
    symlinkSync(outside, join(allowed, 'backups', 'link'))
    // 안쪽 링크는 따라가지 않고 링크만 지워짐
    symlinkSync(outside, join(allowed, 'backups', 'old', 'inner', 'to-outside'))
    g.writeFile(join(allowed, 'backups', 'old', 'keep.txt'), 'y')
    new FsGuard([outside]).writeFile(join(outside, 'precious.txt'), 'z')

    expect(() => g.removeTree(allowed)).toThrow(/루트 자체/)
    expect(() => g.removeTree(join(allowed, 'backups', 'link'))).toThrow(/S20/)
    expect(() => g.removeTree(join(allowed, 'backups', 'file.txt'))).toThrow(/폴더만/)
    expect(() => g.removeTree(outside)).toThrow(/S20/)
    g.removeTree(join(allowed, 'backups', 'old'))
    expect(existsSync(join(allowed, 'backups', 'old'))).toBe(false)
    expect(readFileSync(join(outside, 'precious.txt'), 'utf8')).toBe('z')
    expect(existsSync(join(allowed, 'backups', 'link'))).toBe(true)
  })

  it('루트가 / 거나 상대경로·..면 만들 때 거부', () => {
    expect(() => new FsGuard(['/'])).toThrow()
    expect(() => new FsGuard(['rel'])).toThrow()
    expect(() => new FsGuard(['/tmp/a/../b'])).toThrow()
  })

  it('allowedWriteRoots: 패키징 전에는 userData가 .dev-home 아래여야 함 (S18)', () => {
    const tmp = '/tmp'
    expect(allowedWriteRoots({ packaged: false, userData: '/r/.dev-home/userData', devHome: '/r/.dev-home', tmp })).toStrictEqual([
      '/r/.dev-home/userData',
      '/r/.dev-home',
      '/tmp',
    ])
    expect(() => allowedWriteRoots({ packaged: false, userData: '/Users/x/Library/Application Support/Autoplay Jazz', devHome: '/r/.dev-home', tmp })).toThrow(/S18/)
    expect(() => allowedWriteRoots({ packaged: false, userData: '/r/.dev-home-x/userData', devHome: '/r/.dev-home', tmp })).toThrow(/S18/)
    expect(allowedWriteRoots({ packaged: true, userData: '/u/data', tmp })).toStrictEqual(['/u/data', '/tmp'])
  })

  it('index.ts: userData를 .dev-home으로 옮긴 뒤에 단일 인스턴스 잠금 (잠금 파일이 userData에 생김, S18)', () => {
    const src = readFileSync(resolve(__dirname, '../src/main/index.ts'), 'utf8')
    const setPath = src.indexOf("app.setPath('userData', join(app.getAppPath(), '.dev-home', 'userData'))")
    const lock = src.indexOf('app.requestSingleInstanceLock()')
    expect(setPath).toBeGreaterThan(0)
    expect(lock).toBeGreaterThan(setPath)
    expect(src.indexOf('requestSingleInstanceLock')).toBeGreaterThan(setPath) // 주석·다른 호출도 앞에 없음
  })

  it('src/main에서 fs 쓰기 경로를 쓰는 파일은 fsGuard.ts뿐', () => {
    const dir = resolve(__dirname, '../src/main')
    const offenders: string[] = []
    const seen: string[] = []
    for (const f of tsFiles(dir)) {
      const src = readFileSync(f, 'utf8')
      const rel = f.slice(dir.length + 1)
      if (fsStaticImports(src).length) seen.push(rel)
      if (rel === 'fsGuard.ts') continue
      for (const o of fsWriteOffenders(src)) offenders.push(`${rel}: ${o}`)
    }
    expect(offenders).toStrictEqual([])
    // 검사기가 import를 실제로 찾는지(대조군): fsGuard.ts와 읽기만 하는 파일들
    expect(seen).toEqual(expect.arrayContaining(['fsGuard.ts', 'liveLocation.ts', 'index.ts', 'sidecarManager.ts']))
  })

  // 리뷰 반영(M3 Cursor 1): named import 목록만 보던 검사를 우회하는 방법들이 모두 잡히는지
  it.each([
    ['promises 이름 import', "import { promises as fs } from 'node:fs'\nawait fs.writeFile('/x', '')"],
    ['promises 이름 import (fs)', "import { promises } from 'fs'"],
    ['fs/promises 이름 import', "import { readFile } from 'node:fs/promises'"],
    ['fs/promises namespace', "import * as fsp from 'fs/promises'"],
    ['namespace import', "import * as fs from 'node:fs'\nfs.readFileSync('/x')"],
    ['default import', "import fs from 'fs'"],
    ['default + 이름', "import fs, { readFileSync } from 'node:fs'"],
    ['쓰기 이름 import', "import { readFileSync, writeFileSync } from 'node:fs'"],
    ['별칭 쓰기 import', "import { writeFileSync as w } from 'node:fs'"],
    ['여러 줄 쓰기 import', "import {\n  existsSync,\n  appendFileSync,\n} from 'node:fs'"],
    ['re-export', "export { writeFileSync } from 'node:fs'"],
    ['export *', "export * from 'fs'"],
    ['동적 import()', "const fs = await import('node:fs')"],
    ['동적 import() fs/promises', 'const fs = await import(`fs/promises`)'],
    ['require()', "const fs = require('fs')"],
    ['getBuiltinModule()', "const fs = process.getBuiltinModule('node:fs')"],
    ['다른 경로로 얻은 쓰기 함수 호출', 'declare const writeFileSync: (p: string) => void\nwriteFileSync("/x")'],
    ['createWriteStream 호출', "createWriteStream('/x')"],
  ])('검사기가 잡음: %s', (_label, code) => {
    expect(fsWriteOffenders(code).length).toBeGreaterThan(0)
  })

  it.each([
    ['읽기 이름 import', "import { existsSync, readFileSync, realpathSync } from 'node:fs'"],
    ['type import', "import type { Stats } from 'node:fs'"],
    ['fsGuard 메서드 호출', "guard.writeFile('/x', '')\nguard.mkdir('/y')"],
    ['주석 안의 이름', '// writeFileSync(x)는 fsGuard로만\n/* mkdirSync(y) */'],
    ['다른 모듈', "import { join } from 'node:path'\nimport { app } from 'electron'"],
  ])('검사기가 통과시킴: %s', (_label, code) => {
    expect(fsWriteOffenders(code)).toStrictEqual([])
  })
})

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? tsFiles(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : [],
  )
}

const FS_MOD = String.raw`['"\`](?:node:)?fs(\/promises)?['"\`]`
/** 쓰기(또는 파일 내용을 바꿀 수 있는) fs 함수 이름 */
const WRITE_NAMES = new Set(
  'writeFile writeFileSync appendFile appendFileSync mkdir mkdirSync mkdtemp mkdtempSync rm rmSync rmdir rmdirSync unlink unlinkSync rename renameSync copyFile copyFileSync cp cpSync createWriteStream symlink symlinkSync link linkSync chmod chmodSync lchmod lchmodSync chown chownSync lchown lchownSync truncate truncateSync ftruncate ftruncateSync utimes utimesSync lutimes lutimesSync open openSync write writeSync writev writevSync promises'.split(' '),
)
const WRITE_CALL = /(?<![\w.$])(writeFileSync|writeFile|appendFileSync|appendFile|createWriteStream|mkdirSync|mkdtempSync|rmSync|rmdirSync|unlinkSync|renameSync|copyFileSync|cpSync|symlinkSync|linkSync|chmodSync|truncateSync|utimesSync|openSync|writeSync)\s*\(/

/** 주석을 지움(주석 속 이름 때문에 오탐하지 않게). 줄 단위 `//`는 줄 앞에서 시작하는 것만. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

/** `import … from 'fs'` / `export … from 'fs'` 정적 구문: [절, 'fs/promises'면 그 표시] */
function fsStaticImports(src: string): Array<{ kw: string; clause: string; promisesModule: boolean }> {
  const re = new RegExp(String.raw`\b(import|export)\s+([^'";]*?)\s*from\s*` + FS_MOD, 'g')
  return [...stripComments(src).matchAll(re)].map((m) => ({ kw: m[1] ?? '', clause: (m[2] ?? '').trim(), promisesModule: m[3] !== undefined }))
}

/**
 * fsGuard.ts 밖에서 금지: fs/promises 전부, fs의 namespace·default import, 쓰기 함수·`promises` 이름 import,
 * fs 재내보내기, 동적 import()·require()·getBuiltinModule()로 fs 얻기, 쓰기 함수 이름의 맨 호출.
 * 허용: `fs`에서 읽기 함수만 이름으로 import(`type` import 포함).
 */
function fsWriteOffenders(code: string): string[] {
  const src = stripComments(code)
  const out: string[] = []
  for (const { kw, clause, promisesModule } of fsStaticImports(src)) {
    if (kw === 'export') {
      out.push(`fs 재내보내기: ${clause}`)
      continue
    }
    if (promisesModule) {
      out.push(`fs/promises import: ${clause}`)
      continue
    }
    const named = /^(?:type\s+)?\{([^}]*)\}$/.exec(clause)
    if (!named) {
      out.push(`namespace·default import: ${clause}`)
      continue
    }
    const names = (named[1] ?? '')
      .split(',')
      .map((s) => s.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0] ?? '')
      .filter(Boolean)
    const bad = names.filter((n) => WRITE_NAMES.has(n))
    if (bad.length) out.push(`쓰기 함수 import: ${bad.join(', ')}`)
  }
  const dyn = new RegExp(String.raw`(?:\bimport|\brequire|getBuiltinModule)\s*\(\s*` + FS_MOD)
  if (dyn.test(src)) out.push('동적 import()·require()·getBuiltinModule()로 fs')
  const call = WRITE_CALL.exec(src)
  if (call) out.push(`쓰기 함수 호출: ${call[1]}`)
  return out
}
