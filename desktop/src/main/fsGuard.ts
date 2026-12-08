/**
 * main의 파일 쓰기 단일 관문 (안전 규칙 S20).
 *
 * 앱은 `~/scripts`의 파일을 직접 쓰지 않습니다. 바뀌는 것은 Python API를 거친 결과뿐입니다.
 * main이 파일을 써야 할 때(M4 자동 백업 등)는 **이 모듈로만** 씁니다. 허용 루트는:
 * - 모드별 `userData`(패키징 전에는 `app.setPath('userData', <desktop>/.dev-home/userData)`로 분리, ADR-0002 8절·S18)
 * - 패키징 전의 `desktop/.dev-home`
 * - 임시 폴더(`os.tmpdir()`)
 *
 * 경로 검사
 * - 절대경로만, `..` 구성요소가 있으면 거부(문자열 검사 → fail-closed)
 * - 존재하는 가장 가까운 조상을 realpath로 풀고(링크를 따라감) 나머지를 붙인 값이 허용 루트(역시 realpath)와 같거나
 *   그 아래(구분자 경계)여야 합니다. 그래서 루트 안의 링크가 밖을 가리키면 거부되고, `/var`→`/private/var` 같은
 *   조상 링크는 양쪽이 같이 풀려 통과합니다.
 * - 루트가 `/`이거나 상대경로면 만들 때 거부합니다.
 * - 검사와 쓰기 사이의 TOCTOU는 막지 않습니다(위협 모델은 "개발 중 실수", ADR-0001 7절).
 *
 * src/main의 다른 파일은 fs 쓰기 API를 import하지 않습니다(`test/fsGuard.test.ts`가 소스를 검사).
 */
import { lstatSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { posix } from 'node:path'

/** 존재하는 가장 가까운 조상까지 realpath로 풀고 나머지는 문자열로 붙입니다(Python `resolve(strict=False)`와 비슷). */
export function realpathNearest(p: string, realpath: (p: string) => string = realpathSync): string {
  if (!posix.isAbsolute(p)) throw new Error('절대경로가 아닙니다')
  const rest: string[] = []
  let cur = posix.normalize(p)
  for (;;) {
    try {
      const r = realpath(cur)
      return rest.length ? posix.join(r, ...rest.reverse()) : r
    } catch {
      if (cur === '/') return posix.join('/', ...rest.reverse())
      rest.push(posix.basename(cur))
      cur = posix.dirname(cur)
    }
  }
}

function hasDotDot(p: string): boolean {
  return p.split('/').includes('..')
}

function within(root: string, p: string): boolean {
  return p === root || p.startsWith(root.endsWith('/') ? root : `${root}/`)
}

export interface AllowedRootsInput {
  readonly packaged: boolean
  /** app.getPath('userData') — 패키징 전에는 .dev-home 아래여야 함 */
  readonly userData: string
  /** 패키징 전에만: desktop/.dev-home */
  readonly devHome?: string
  /** os.tmpdir() */
  readonly tmp: string
}

/**
 * 모드별 허용 루트. 패키징 전에는 userData가 devHome 아래가 아니면 예외(ADR-0002 8절: 개발 빌드가 실제
 * `~/Library/Application Support/Autoplay Jazz/`를 쓰지 않게).
 */
export function allowedWriteRoots(input: AllowedRootsInput): string[] {
  if (!input.packaged) {
    if (!input.devHome) throw new Error('패키징 전에는 devHome이 필요합니다')
    const dh = posix.normalize(input.devHome)
    if (!within(dh, posix.normalize(input.userData))) throw new Error('패키징 전 userData는 .dev-home 아래여야 합니다 (S18)')
    return [input.userData, input.devHome, input.tmp]
  }
  return [input.userData, input.tmp]
}

export class FsGuard {
  readonly #roots: readonly string[]
  readonly #realpath: (p: string) => string

  constructor(roots: readonly string[], opts: { realpath?: (p: string) => string } = {}) {
    this.#realpath = opts.realpath ?? realpathSync
    this.#roots = roots.map((r) => {
      if (!posix.isAbsolute(r) || hasDotDot(r)) throw new Error('fsGuard: 허용 루트는 ..가 없는 절대경로여야 합니다')
      const rr = realpathNearest(r, this.#realpath)
      if (rr === '/') throw new Error('fsGuard: / 는 허용 루트가 될 수 없습니다')
      return rr
    })
  }

  get roots(): readonly string[] {
    return this.#roots
  }

  /** 쓰기 허용이면 풀린 경로를, 아니면 예외 */
  check(p: string): string {
    if (typeof p !== 'string' || !posix.isAbsolute(p) || hasDotDot(p) || p.includes('\0')) {
      throw new Error('fsGuard: ..가 없는 절대경로만 쓸 수 있습니다 (S20)')
    }
    // 마지막 구성요소가 링크면(특히 대상이 없는 링크: realpath가 실패해 조상 기준으로 안쪽처럼 보임) 쓰지 않습니다.
    let isLink = false
    try {
      isLink = lstatSync(p).isSymbolicLink()
    } catch {
      // 없음 → 새로 만듦
    }
    if (isLink) throw new Error('fsGuard: 링크를 거쳐 쓰지 않습니다 (S20)')
    const resolved = realpathNearest(p, this.#realpath)
    if (!this.#roots.some((r) => within(r, resolved))) {
      throw new Error('fsGuard: 허용 루트 밖에는 쓰지 않습니다 (S20)')
    }
    return resolved
  }

  writeFile(p: string, data: string | Uint8Array): void {
    const r = this.check(p)
    writeFileSync(r, data)
  }

  mkdir(p: string): void {
    const r = this.check(p)
    mkdirSync(r, { recursive: true })
  }

  /**
   * 폴더를 통째로 지웁니다(M4 백업 보관 개수 정리). 허용 루트 **자체**는 지우지 않고(엄격히 그 아래만), 대상이
   * 링크이거나 폴더가 아니면 거부합니다. `rmSync`는 안쪽 링크를 따라가지 않고 링크 자체만 지웁니다.
   */
  removeTree(p: string): void {
    const r = this.check(p)
    if (this.#roots.includes(r)) throw new Error('fsGuard: 허용 루트 자체는 지우지 않습니다 (S20)')
    const st = lstatSync(r)
    if (st.isSymbolicLink() || !st.isDirectory()) throw new Error('fsGuard: 링크가 아닌 폴더만 지웁니다 (S20)')
    rmSync(r, { recursive: true, force: false })
  }
}
