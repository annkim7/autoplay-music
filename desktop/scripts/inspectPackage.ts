/**
 * 패키징 산출물 검사 (M6b, #60, 안전 규칙 S14 일부를 M6b로 앞당김). **로컬 전용**, 읽기만 합니다.
 *
 * 실행: `npm run inspect:package` (기본 대상 `dist/mac-arm64/Autoplay Jazz.app`) 또는
 *       `node scripts/inspectPackage.ts "<…/Autoplay Jazz.app>"`. 실패가 하나라도 있으면 종료 코드 1, 대상이 없으면 2.
 *
 * 단언(계획 1절):
 * - asar 안: 최상위 `python/`·`dev/`·`e2e/`·`test/`·`src/`가 0건, 어느 깊이든 `fakebin`·`.dev-home`·`node_modules`가 0건,
 *   그 밖에도 `out/`·`package.json` 밖 항목 0건, `out/main/index.js`가 있음
 * - `Contents/Resources/python`에는 일반 파일 `sidecar.py` 하나만(`tests/`·`__pycache__`·링크 없음)
 * - `Contents/Resources` 아래(asar 제외) 어느 깊이든 `fakebin`·`.dev-home`이 0건
 *
 * 자식 프로세스를 만들지 않습니다(S7). asar 목록은 @electron/asar API(electron-builder에 딸려 온 것)로 읽습니다.
 * 판정 함수는 파일시스템 접근을 주입받아 test/inspectPackage.test.ts가 임시 폴더 픽스처로 고정합니다.
 */
import { listPackage } from '@electron/asar'
import { existsSync, lstatSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const DEFAULT_APP = 'dist/mac-arm64/Autoplay Jazz.app'

/** asar 최상위에 있으면 안 되는 폴더 */
export const FORBIDDEN_ASAR_TOP = ['python', 'dev', 'e2e', 'test', 'src'] as const
/** asar·Resources 어디에도 있으면 안 되는 이름 */
export const FORBIDDEN_ANYWHERE = ['fakebin', '.dev-home'] as const
export const REQUIRED_ASAR_ENTRY = 'out/main/index.js'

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
  for (const top of FORBIDDEN_ASAR_TOP) {
    const hits = list.filter((e) => e === top || e.startsWith(`${top}/`))
    if (hits.length > 0) failures.push(`asar 안에 ${top}/ 항목 ${hits.length}건 (예: ${hits[0]})`)
  }
  for (const name of FORBIDDEN_ANYWHERE) {
    const hits = list.filter((e) => e.split('/').includes(name))
    if (hits.length > 0) failures.push(`asar 안에 ${name} 항목 ${hits.length}건 (예: ${hits[0]})`)
  }
  if (!list.includes(REQUIRED_ASAR_ENTRY)) failures.push(`asar 안에 ${REQUIRED_ASAR_ENTRY}가 없음`)
  // asar에는 out/**·package.json만(electron-builder.config.ts FILES). 번들이 node_modules를 require하지 않음(bundle.test.ts)
  const nm = list.filter((e) => e.split('/').includes('node_modules'))
  if (nm.length > 0) failures.push(`asar 안에 node_modules 항목 ${nm.length}건 (예: ${nm[0]})`)
  // 위에서 이미 실패로 센 항목(금지 최상위·금지 이름·node_modules)은 다시 세지 않음
  const counted = (e: string): boolean =>
    FORBIDDEN_ASAR_TOP.some((t) => e === t || e.startsWith(`${t}/`)) ||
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

  // 3) Resources 아래(asar 파일 내용 제외)에 fakebin·.dev-home 없음
  for (const hit of findNamed(resources, FORBIDDEN_ANYWHERE)) failures.push(`Contents/Resources 안에 ${hit}가 있음`)

  return { ok: failures.length === 0, failures, notes }
}

/** CLI: 결과를 출력하고 종료 코드를 돌려줍니다. */
export function runCli(argv: readonly string[], cwd: string, log: (s: string) => void): number {
  const target = resolve(cwd, argv[0] ?? DEFAULT_APP)
  if (!existsSync(target)) {
    log(`검사 대상이 없습니다: ${target}\n먼저 npm run package로 만드세요.`)
    return 2
  }
  log(`검사 대상: ${target}`)
  let r: InspectResult
  try {
    r = inspectPackage(target, { listAsar: (p) => listPackage(p, { isPack: false }) })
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
