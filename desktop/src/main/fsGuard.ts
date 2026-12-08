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
import {
  closeSync,
  constants,
  fchmodSync,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { posix } from 'node:path'

function exists(p: string): boolean {
  try {
    lstatSync(p)
    return true
  } catch {
    return false
  }
}

function unlinkQuiet(p: string): void {
  try {
    unlinkSync(p)
  } catch {
    // 지우지 못해도 원래 오류를 던짐
  }
}

/** 권한 값은 0~0o777만(setuid·setgid·sticky 같은 특수 비트는 받지 않음) */
function checkMode(mode: number): number {
  if (!Number.isInteger(mode) || mode < 0 || mode > 0o777) throw new Error('fsGuard: 권한 값은 0~0o777이어야 합니다')
  return mode
}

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
  readonly #fchmod: (fd: number, mode: number) => void

  /**
   * @param opts.fchmod 테스트 전용 주입(권한 적용 실패 흉내). 기본은 `fs.fchmodSync`. 경로가 아니라 이미 `O_NOFOLLOW`로
   *   연 fd를 받으므로 주입해도 링크·허용 루트 검사를 건너뛸 수 없습니다.
   */
  constructor(roots: readonly string[], opts: { realpath?: (p: string) => string; fchmod?: (fd: number, mode: number) => void } = {}) {
    this.#realpath = opts.realpath ?? realpathSync
    this.#fchmod = opts.fchmod ?? fchmodSync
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

  /**
   * 파일 쓰기. `mode`를 주면(M4 백업: 0600) **만들 때 mode + 명시적 fchmod** 두 번 적용합니다.
   * 만들 때 mode는 umask에 깎이고(더 엄격해질 뿐 느슨해지지 않지만, 이미 있던 파일에는 적용되지 않음), 명시적 chmod는
   * umask와 기존 권한에 상관없이 정확히 그 값으로 맞춥니다. `O_NOFOLLOW`로 열어 마지막 구성요소가 링크면(검사 뒤에
   * 바뀌었더라도) 실패합니다.
   * 순서(리뷰 3): `O_TRUNC` 없이 열고 → **fchmod 먼저** → `ftruncate(0)` → 쓰기. 이미 0644로 있던 파일을 덮어쓸 때도
   * 새 내용은 권한을 좁힌 뒤에만 들어갑니다. 권한 적용이 실패하면 이번에 새로 만든 파일만 지웁니다(있던 파일은 그대로).
   * `mode`가 없으면 예전 그대로(`writeFileSync`, 기본 권한).
   */
  writeFile(p: string, data: string | Uint8Array, opts: { mode?: number } = {}): void {
    const r = this.check(p)
    if (opts.mode === undefined) {
      writeFileSync(r, data)
      return
    }
    const mode = checkMode(opts.mode)
    const existed = exists(r)
    const fd = openSync(r, constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW, mode)
    try {
      try {
        this.#fchmod(fd, mode)
      } catch (e) {
        if (!existed) unlinkQuiet(r)
        throw e
      }
      ftruncateSync(fd, 0)
      const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data
      let off = 0
      while (off < buf.length) off += writeSync(fd, buf, off, buf.length - off)
    } finally {
      closeSync(fd)
    }
  }

  /**
   * 폴더 만들기. `mode`를 주면(M4 백업: 0700) **그 폴더 하나에만** 적용합니다: 없는 조상은 기본 권한으로 만들고
   * (예: userData — 조상 권한은 건드리지 않음), 마지막 폴더는 mode로 만든 뒤 명시적 chmod. 이미 있던 폴더도 chmod로 맞춥니다.
   * `mode`가 없으면 예전 그대로(재귀 생성, 기본 권한).
   */
  mkdir(p: string, opts: { mode?: number } = {}): void {
    const r = this.check(p)
    if (opts.mode === undefined) {
      mkdirSync(r, { recursive: true })
      return
    }
    const mode = checkMode(opts.mode)
    mkdirSync(posix.dirname(r), { recursive: true })
    let created = false
    try {
      mkdirSync(r, { mode })
      created = true
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      // 이미 있으면 링크가 아닌 폴더여야 함(파일·링크의 권한을 대신 바꾸지 않게)
      const st = lstatSync(r)
      if (st.isSymbolicLink() || !st.isDirectory()) throw new Error('fsGuard: 폴더 자리에 폴더가 아닌 것이 있습니다 (S20)', { cause: e })
    }
    try {
      this.chmod(p, mode)
    } catch (e) {
      // 리뷰 1: 권한 적용이 실패하면 **방금 만든(빈) 폴더만** 지웁니다. 이미 있던 폴더는 지우지 않습니다.
      if (created) {
        try {
          rmdirSync(r)
        } catch {
          // 지우지 못해도 원래 오류를 던짐
        }
      }
      throw e
    }
  }

  /**
   * 권한 바꾸기(M4 백업). `check()`(허용 루트·`..`·마지막 링크 거부)를 거친 뒤 `O_NOFOLLOW`로 열어 `fchmod`하므로
   * 링크를 따라가지 않습니다(검사와 사이에 링크로 바뀌어도 ELOOP로 실패). 파일·폴더 모두.
   */
  chmod(p: string, mode: number): void {
    const r = this.check(p)
    const m = checkMode(mode)
    const fd = openSync(r, constants.O_RDONLY | constants.O_NOFOLLOW)
    try {
      this.#fchmod(fd, m)
    } finally {
      closeSync(fd)
    }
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
