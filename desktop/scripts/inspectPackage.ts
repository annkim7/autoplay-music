/**
 * 패키징 산출물 검사 (M6b, #60, 안전 규칙 S14 일부를 M6b로 앞당김). **로컬 전용**, 읽기만 합니다.
 *
 * 실행: `npm run inspect:package` (기본 대상 `dist/mac-arm64/Autoplay Jazz.app`) 또는
 *       `node scripts/inspectPackage.ts "<…/Autoplay Jazz.app>"`. 실패가 하나라도 있으면 종료 코드 1, 대상이 없거나 인자가 틀리면 2.
 *       M7(#62): `npm run inspect:package -- --dmg-root <dmg 마운트 경로>` — 마운트한 dmg의 최상위와 그 안의 앱을 검사.
 *       마운트·해제(`hdiutil attach -readonly …`/`detach`)는 사람이 합니다(이 스크립트는 자식 프로세스를 만들지 않음).
 *
 * 단언(계획 1절, M7에서 보강):
 * - asar 안: 최상위 `python/`·`dev/`·`e2e/`·`test/`·`tests/`·`src/`가 0건, 어느 깊이든 `fakebin`·`.dev-home`·`tests`·`__pycache__`·
 *   `node_modules`가 0건, 그 밖에도 `out/`·`package.json` 밖 항목 0건, `out/main/index.js`가 있음
 * - `Contents/Resources/python`에는 일반 파일 `sidecar.py` 하나만(`tests/`·`__pycache__`·링크 없음)
 * - `Contents/Resources` 아래(asar 제외) 어느 깊이든 `fakebin`·`.dev-home`·`tests`·`__pycache__`가 0건
 * - `Contents/Resources/icon.icns`(앱 아이콘, `icns` 매직 바이트)가 있고 기본 `electron.icns`가 없음
 * - `--dmg-root`: 최상위에 `Autoplay Jazz.app`(폴더)과 `Applications`(링크, 대상 `/Applications`)가 있고,
 *   그 밖에는 `DMG_ALLOWED_HIDDEN`의 숨김 항목만. 앱에는 위 검사를 그대로 돌림
 *
 * 자식 프로세스를 만들지 않습니다(S7). asar 목록은 @electron/asar API(electron-builder에 딸려 온 것)로 읽습니다.
 * 판정 함수는 파일시스템 접근을 주입받아 test/inspectPackage.test.ts가 임시 폴더 픽스처로 고정합니다.
 */
import { listPackage } from '@electron/asar'
import { closeSync, existsSync, lstatSync, openSync, readdirSync, readlinkSync, readSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const APP_NAME = 'Autoplay Jazz.app'
export const DEFAULT_APP = `dist/mac-arm64/${APP_NAME}`

/** asar 최상위에 있으면 안 되는 폴더 */
export const FORBIDDEN_ASAR_TOP = ['python', 'dev', 'e2e', 'test', 'tests', 'src'] as const
/** asar·Resources 어디에도 있으면 안 되는 이름 (`tests`·`__pycache__`는 M7: 저장소 `tests/`·파이썬 캐시) */
export const FORBIDDEN_ANYWHERE = ['fakebin', '.dev-home', 'tests', '__pycache__'] as const
export const REQUIRED_ASAR_ENTRY = 'out/main/index.js'

/** electron-builder가 `mac.icon`을 복사하는 이름(app-builder-lib macPackager.js `setIcnsFile`). 기본 아이콘은 지워짐 */
export const APP_ICON_FILE = 'icon.icns'
export const DEFAULT_ELECTRON_ICON = 'electron.icns'

/** dmg 최상위의 링크 이름과 대상(electron-builder.config.ts DMG.contents) */
export const DMG_APPLICATIONS_LINK = 'Applications'
export const DMG_APPLICATIONS_TARGET = '/Applications'
/**
 * dmg 최상위에 있어도 되는 숨김 항목(decisions.md "M7 결정"). 여기 없는 항목은 실패입니다.
 * - 2026-12-18 실측(`Autoplay-Jazz-5.0.0-arm64.dmg` 마운트): `.DS_Store`·`.VolumeIcon.icns`·`.background.tiff`
 *   (배경은 폴더 `.background`가 아니라 파일 `.background.tiff`로 생김)
 * - 실측에는 없었지만 dmg 도구·macOS가 만들 수 있어 허용: `.background`(폴더형 배경), `.fseventsd`
 */
export const DMG_ALLOWED_HIDDEN = ['.DS_Store', '.VolumeIcon.icns', '.background.tiff', '.background', '.fseventsd'] as const

export interface InspectResult {
  readonly ok: boolean
  readonly failures: readonly string[]
  /** 실패는 아니지만 사람이 볼 정보 */
  readonly notes: readonly string[]
}

/** asar 항목 경로를 `a/b/c` 모양으로(앞의 `/`·`\` 제거, `\`→`/`) */
export function normalizeEntry(e: string): string {
  return e.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
}

/** asar 목록 판정(순수 함수). 실패 문장 목록과 정보를 돌려줍니다. */
export function judgeAsarEntries(entries: readonly string[]): { failures: string[]; notes: string[] } {
  const failures: string[] = []
  const notes: string[] = []
  const list = entries.map(normalizeEntry).filter((e) => e !== '')
  const underForbiddenTop = (e: string): boolean => FORBIDDEN_ASAR_TOP.some((t) => e === t || e.startsWith(`${t}/`))
  for (const top of FORBIDDEN_ASAR_TOP) {
    const hits = list.filter((e) => e === top || e.startsWith(`${top}/`))
    if (hits.length > 0) failures.push(`asar 안에 ${top}/ 항목 ${hits.length}건 (예: ${hits[0]})`)
  }
  // 금지 최상위 아래 항목은 위에서 이미 셌으므로 다시 세지 않음(예: 최상위 tests/는 tests/ 실패 1건만)
  for (const name of FORBIDDEN_ANYWHERE) {
    const hits = list.filter((e) => !underForbiddenTop(e) && e.split('/').includes(name))
    if (hits.length > 0) failures.push(`asar 안에 ${name} 항목 ${hits.length}건 (예: ${hits[0]})`)
  }
  if (!list.includes(REQUIRED_ASAR_ENTRY)) failures.push(`asar 안에 ${REQUIRED_ASAR_ENTRY}가 없음`)
  // asar에는 out/**·package.json만(electron-builder.config.ts FILES). 번들이 node_modules를 require하지 않음(bundle.test.ts)
  const nm = list.filter((e) => e.split('/').includes('node_modules'))
  if (nm.length > 0) failures.push(`asar 안에 node_modules 항목 ${nm.length}건 (예: ${nm[0]})`)
  // 위에서 이미 실패로 센 항목(금지 최상위·금지 이름·node_modules)은 다시 세지 않음
  const counted = (e: string): boolean =>
    underForbiddenTop(e) ||
    e.split('/').some((seg) => seg === 'node_modules' || (FORBIDDEN_ANYWHERE as readonly string[]).includes(seg))
  const outside = list.filter((e) => e !== 'package.json' && e !== 'out' && !e.startsWith('out/') && !counted(e))
  if (outside.length > 0) failures.push(`asar 안에 out/·package.json 밖 항목 ${outside.length}건 (예: ${outside[0]})`)
  notes.push(`asar 항목 ${list.length}개`)
  return { failures, notes }
}

/** 파일시스템 접근(테스트는 실제 fs를 임시 폴더에 씀. asar 목록만 주입) */
export interface InspectDeps {
  readonly listAsar: (asarPath: string) => readonly string[]
}

/** 링크를 따라가지 않고 root 아래를 훑어 이름이 names에 든 항목의 상대경로를 모읍니다(app.asar 파일 자체는 건너뜀). */
function findNamed(root: string, names: readonly string[]): string[] {
  const hits: string[] = []
  const walk = (dir: string, rel: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name)
      const r = rel === '' ? name : `${rel}/${name}`
      if (names.includes(name)) hits.push(r)
      const st = lstatSync(p)
      if (st.isDirectory() && !st.isSymbolicLink()) walk(p, r)
    }
  }
  walk(root, '')
  return hits
}

/** .app 번들 하나를 검사합니다. */
export function inspectPackage(appPath: string, deps: InspectDeps): InspectResult {
  const failures: string[] = []
  const notes: string[] = []
  const resources = join(appPath, 'Contents', 'Resources')
  if (!existsSync(resources)) {
    return { ok: false, failures: [`Resources 폴더가 없음: ${resources}`], notes }
  }

  // 1) asar
  const asarPath = join(resources, 'app.asar')
  if (!existsSync(asarPath)) {
    failures.push('Contents/Resources/app.asar가 없음')
  } else {
    const j = judgeAsarEntries(deps.listAsar(asarPath))
    failures.push(...j.failures)
    notes.push(...j.notes)
  }
  if (existsSync(join(resources, 'app'))) failures.push('Contents/Resources/app 폴더가 있음(asar 밖 앱 코드, OnlyLoadAppFromAsar와 맞지 않음)')
  if (existsSync(join(resources, 'app.asar.unpacked'))) notes.push('app.asar.unpacked가 있음(예상 밖: asarUnpack을 쓰지 않음)')

  // 2) Resources/python에는 sidecar.py 하나만
  const py = join(resources, 'python')
  if (!existsSync(py)) {
    failures.push('Contents/Resources/python 폴더가 없음')
  } else {
    const pst = lstatSync(py)
    if (pst.isSymbolicLink() || !pst.isDirectory()) {
      failures.push('Contents/Resources/python이 일반 폴더가 아님')
    } else {
      const names = readdirSync(py).sort()
      if (names.length !== 1 || names[0] !== 'sidecar.py') {
        failures.push(`Contents/Resources/python에 sidecar.py 하나만 있어야 함 (실제: ${names.length === 0 ? '비어 있음' : names.join(', ')})`)
      }
      if (names.includes('sidecar.py')) {
        const st = lstatSync(join(py, 'sidecar.py'))
        if (st.isSymbolicLink() || !st.isFile()) failures.push('Contents/Resources/python/sidecar.py가 일반 파일이 아님')
      }
    }
  }

  // 3) Resources 아래(asar 파일 내용 제외)에 fakebin·.dev-home·tests·__pycache__ 없음
  for (const hit of findNamed(resources, FORBIDDEN_ANYWHERE)) failures.push(`Contents/Resources 안에 ${hit}가 있음`)

  // 4) 앱 아이콘(M7 D1): mac.icon이 icon.icns로 복사되고 기본 electron.icns는 지워짐
  const icon = join(resources, APP_ICON_FILE)
  if (!existsSync(icon)) {
    failures.push(`Contents/Resources/${APP_ICON_FILE}가 없음(mac.icon 미적용)`)
  } else {
    const st = lstatSync(icon)
    if (st.isSymbolicLink() || !st.isFile()) failures.push(`Contents/Resources/${APP_ICON_FILE}가 일반 파일이 아님`)
    else if (readHead(icon, 4) !== 'icns') failures.push(`Contents/Resources/${APP_ICON_FILE}가 icns 형식이 아님`)
  }
  if (existsSync(join(resources, DEFAULT_ELECTRON_ICON))) failures.push(`Contents/Resources/${DEFAULT_ELECTRON_ICON}가 있음(기본 Electron 아이콘)`)

  return { ok: failures.length === 0, failures, notes }
}

/** 파일 앞 n바이트를 latin1 문자열로 */
function readHead(path: string, n: number): string {
  const fd = openSync(path, 'r')
  try {
    const buf = Buffer.alloc(n)
    const got = readSync(fd, buf, 0, n, 0)
    return buf.subarray(0, got).toString('latin1')
  } finally {
    closeSync(fd)
  }
}

/**
 * 마운트한 dmg의 최상위를 검사하고, 그 안의 앱에 `inspectPackage`를 돌립니다(M7, #62). 읽기만 합니다.
 * 앱 실패는 `앱: …`을 붙여 합칩니다.
 */
export function inspectDmgRoot(root: string, deps: InspectDeps): InspectResult {
  const failures: string[] = []
  const notes: string[] = []
  const st = existsSync(root) ? lstatSync(root) : undefined
  if (st === undefined || st.isSymbolicLink() || !st.isDirectory()) {
    return { ok: false, failures: [`dmg 마운트 경로가 폴더가 아님: ${root}`], notes }
  }
  const names = readdirSync(root).sort()
  notes.push(`dmg 최상위: ${names.join(', ')}`)

  const appPath = join(root, APP_NAME)
  let appOk = false
  if (!names.includes(APP_NAME)) {
    failures.push(`dmg 최상위에 ${APP_NAME}이 없음`)
  } else {
    const ast = lstatSync(appPath)
    if (ast.isSymbolicLink() || !ast.isDirectory()) failures.push(`dmg 최상위의 ${APP_NAME}이 폴더가 아님`)
    else appOk = true
  }

  if (!names.includes(DMG_APPLICATIONS_LINK)) {
    failures.push(`dmg 최상위에 ${DMG_APPLICATIONS_LINK} 링크가 없음`)
  } else {
    const link = join(root, DMG_APPLICATIONS_LINK)
    if (!lstatSync(link).isSymbolicLink()) {
      failures.push(`dmg 최상위의 ${DMG_APPLICATIONS_LINK}이 링크가 아님`)
    } else {
      const to = readlinkSync(link)
      if (to !== DMG_APPLICATIONS_TARGET) failures.push(`dmg 최상위의 ${DMG_APPLICATIONS_LINK} 링크 대상이 ${DMG_APPLICATIONS_TARGET}가 아님 (실제: ${to})`)
    }
  }

  const allowed = new Set<string>([APP_NAME, DMG_APPLICATIONS_LINK, ...DMG_ALLOWED_HIDDEN])
  const extra = names.filter((n) => !allowed.has(n))
  if (extra.length > 0) failures.push(`dmg 최상위에 예상 밖 항목 ${extra.length}건: ${extra.join(', ')}`)

  if (appOk) {
    const r = inspectPackage(appPath, deps)
    failures.push(...r.failures.map((f) => `앱: ${f}`))
    notes.push(...r.notes.map((n) => `앱: ${n}`))
  }
  return { ok: failures.length === 0, failures, notes }
}

export type CliArgs = { readonly kind: 'app'; readonly path: string } | { readonly kind: 'dmg'; readonly path: string } | { readonly kind: 'error'; readonly message: string }

const USAGE = '사용: inspect:package [<…/Autoplay Jazz.app>] | inspect:package -- --dmg-root <dmg 마운트 경로>'

/** 인자 해석: 위치 인자 하나(앱 경로, 없으면 기본값) 또는 `--dmg-root <경로>`. 둘을 섞거나 모르는 옵션이면 오류. */
export function parseArgs(argv: readonly string[]): CliArgs {
  let dmg: string | undefined
  const positional: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? ''
    if (a === '--dmg-root') {
      const v = argv[i + 1]
      if (v === undefined || v === '' || v.startsWith('--')) return { kind: 'error', message: '--dmg-root 뒤에 마운트 경로가 필요합니다' }
      if (dmg !== undefined) return { kind: 'error', message: '--dmg-root는 한 번만 줄 수 있습니다' }
      dmg = v
      i++
    } else if (a.startsWith('--')) {
      return { kind: 'error', message: `모르는 옵션: ${a}` }
    } else {
      positional.push(a)
    }
  }
  if (dmg !== undefined) {
    if (positional.length > 0) return { kind: 'error', message: '--dmg-root와 앱 경로를 함께 줄 수 없습니다' }
    return { kind: 'dmg', path: dmg }
  }
  if (positional.length > 1) return { kind: 'error', message: '앱 경로는 하나만 줄 수 있습니다' }
  return { kind: 'app', path: positional[0] ?? DEFAULT_APP }
}

const REAL_DEPS: InspectDeps = { listAsar: (p) => listPackage(p, { isPack: false }) }

/** CLI: 결과를 출력하고 종료 코드를 돌려줍니다. deps는 테스트에서만 바꿉니다. */
export function runCli(argv: readonly string[], cwd: string, log: (s: string) => void, deps: InspectDeps = REAL_DEPS): number {
  const args = parseArgs(argv)
  if (args.kind === 'error') {
    log(`${args.message}\n${USAGE}`)
    return 2
  }
  const target = resolve(cwd, args.path)
  if (!existsSync(target)) {
    log(
      args.kind === 'dmg'
        ? `dmg 마운트 경로가 없습니다: ${target}\n먼저 hdiutil attach -readonly -nobrowse -mountpoint <경로> <dmg>로 마운트하세요.`
        : `검사 대상이 없습니다: ${target}\n먼저 npm run package로 만드세요.`,
    )
    return 2
  }
  log(args.kind === 'dmg' ? `검사 대상(dmg 마운트): ${target}` : `검사 대상: ${target}`)
  let r: InspectResult
  try {
    r = args.kind === 'dmg' ? inspectDmgRoot(target, deps) : inspectPackage(target, deps)
  } catch (e) {
    log(`  실패: 검사 중 오류: ${e instanceof Error ? e.message : String(e)}`)
    log('결과: 실패')
    return 1
  }
  for (const n of r.notes) log(`  정보: ${n}`)
  for (const f of r.failures) log(`  실패: ${f}`)
  log(r.ok ? '결과: 통과' : `결과: 실패 ${r.failures.length}건`)
  return r.ok ? 0 : 1
}

const invoked = process.argv[1]
if (invoked !== undefined && import.meta.url === pathToFileURL(resolve(invoked)).href) {
  process.exitCode = runCli(process.argv.slice(2), process.cwd(), (s) => console.log(s))
}
