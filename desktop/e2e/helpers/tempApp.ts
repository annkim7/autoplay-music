/**
 * M6 P0 스모크 E2E용 **임시 앱 루트** (ADR-0002 1절, S4·S7·S13).
 *
 * 운영 코드는 `app.getAppPath()/.dev-home`(userData·sandbox dev-home)과 `getAppPath()/dev/fakebin`을 씁니다.
 * worktree에서 바로 띄우면 worktree의 `.dev-home`이 바뀌므로, 임시 폴더에 앱 루트를 따로 만들고 거기서 띄웁니다.
 *
 * 임시 앱 루트 구성 (`<root>` = realpath한 `mkdtemp(tmpdir()/autoplay-jazz-e2e-)`)
 * - `package.json`(main: ./out/main/index.js), `out/`(빌드 결과), `python/sidecar.py`
 * - `dev/fakebin/` 복사본: 앱은 JAZZ_FAKE_LOG를 넘기지 않으므로 가짜 명령의 기록은
 *   `fakebin/../../.dev-home/calls.log`로 갑니다. fakebin이 임시 루트 안에 있어야 기록도 임시 루트 안에 남습니다.
 * - `.dev-home/scripts/`: worktree의 `dev/prepare_dev_home.py`의 `prepare(dev_home=<root>/.dev-home)`로 준비
 *   (test/helpers/sandbox.ts와 같은 방식). 스크립트를 복사본에서 돌리면 REPO(= 스크립트 위치 기준)가 틀어지므로
 *   worktree의 `dev/`를 sys.path에 넣어 import합니다. 실행은 spawnChild('sandbox')로만 합니다(S7).
 * - `home/`: Electron 프로세스의 HOME
 *
 * 실제 홈 경로를 코드에 쓰지 않습니다. 실제 LaunchAgents·alarms.json·state/·pmset은 열지 않습니다.
 * 이 파일은 child_process를 import하지 않습니다(S7 lint 적용 대상).
 */
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, sep } from 'node:path'
import { spawnChild } from '../../src/main/proc'
import { buildSidecarLaunch } from '../../src/main/safety'
import { DESKTOP, LANG, PYTHON, waitExit } from '../../test/helpers/sandbox'

const ROOT_PREFIX = 'autoplay-jazz-e2e-'
/** 레포 dev/fakebin의 파일 전부(M6 D8: caffeinate 추가). 레포 폴더와 다르면 makeTempApp이 실패합니다 */
export const FAKEBIN_NAMES = ['caffeinate', 'launchctl', 'osascript', 'pmset'] as const

export interface TempApp {
  /** 임시 앱 루트(realpath). Electron에 앱 경로로 넘깁니다 → getAppPath() */
  readonly root: string
  /** Electron 프로세스의 HOME */
  readonly home: string
  /** `<root>/dev/fakebin` (운영 코드의 sandbox fakebin 경로와 같은 위치) */
  readonly fakebin: string
  /** `<root>/.dev-home` (운영 코드의 sandbox dev-home·userData 위치) */
  readonly devHome: string
}

/** 임시 폴더의 기준(macOS의 /var → /private/var를 미리 풂) */
export function tempBase(): string {
  return realpathSync(tmpdir())
}

/**
 * node_modules/electron의 실행 파일 경로. electron 패키지의 index.js와 같은 규칙(dist/ + path.txt)입니다.
 * 설치 스크립트가 돌지 않아 바이너리가 없으면 내려받지 않고 바로 실패합니다.
 */
export function electronExecutable(): string {
  const pkg = join(DESKTOP, 'node_modules', 'electron')
  const pathTxt = join(pkg, 'path.txt')
  if (!existsSync(pathTxt)) {
    throw new Error(`Electron 실행 파일이 없습니다(${pathTxt} 없음). electron 설치 스크립트가 실행되지 않았습니다.`)
  }
  const exe = join(pkg, 'dist', readFileSync(pathTxt, 'utf8').trim())
  if (!existsSync(exe)) throw new Error(`Electron 실행 파일이 없습니다: ${exe}`)
  return exe
}

/** 임시 앱 루트를 만들고 dev-home을 준비합니다. 실패하면 만든 폴더를 지우고 던집니다. */
export async function makeTempApp(): Promise<TempApp> {
  const out = join(DESKTOP, 'out')
  if (!existsSync(join(out, 'main', 'index.js')) || !existsSync(join(out, 'preload', 'index.js'))) {
    throw new Error('out/ 빌드가 없습니다. desktop/ 에서 npm run build 를 먼저 실행하세요')
  }
  const root = realpathSync(mkdtempSync(join(tmpdir(), ROOT_PREFIX)))
  try {
    copyFileSync(join(DESKTOP, 'package.json'), join(root, 'package.json'))
    cpSync(out, join(root, 'out'), { recursive: true })
    mkdirSync(join(root, 'python'))
    copyFileSync(join(DESKTOP, 'python', 'sidecar.py'), join(root, 'python', 'sidecar.py'))

    const fakebin = join(root, 'dev', 'fakebin')
    const repoNames = readdirSync(join(DESKTOP, 'dev', 'fakebin')).sort()
    if (JSON.stringify(repoNames) !== JSON.stringify([...FAKEBIN_NAMES].sort())) {
      throw new Error(`dev/fakebin 목록이 FAKEBIN_NAMES와 다릅니다: ${repoNames.join(', ')}`)
    }
    mkdirSync(fakebin, { recursive: true })
    for (const name of FAKEBIN_NAMES) {
      copyFileSync(join(DESKTOP, 'dev', 'fakebin', name), join(fakebin, name))
      chmodSync(join(fakebin, name), 0o755)
    }

    const home = join(root, 'home')
    mkdirSync(home)
    const devHome = join(root, '.dev-home')
    mkdirSync(devHome) // spawnChild의 cwd(= sandbox HOME)라서 먼저 있어야 함

    const { envCtx } = buildSidecarLaunch('sandbox', { packaged: false, lang: LANG, sandbox: { devHome, fakebin } })
    const code = 'import sys; sys.path.insert(0, sys.argv[1]); import prepare_dev_home as p; p.prepare(dev_home=sys.argv[2])'
    const r = await waitExit(spawnChild('sandbox', PYTHON, ['-I', '-B', '-c', code, join(DESKTOP, 'dev'), devHome], { ctx: envCtx }))
    if (r.code !== 0) throw new Error(`prepare_dev_home 실패: ${r.err}`)

    return { root, home, fakebin, devHome }
  } catch (e) {
    removeTempApp(root)
    throw e
  }
}

/** 임시 앱 루트를 지웁니다. tmpdir 아래의 이 테스트 접두사 폴더가 아니면 거부합니다. */
export function removeTempApp(root: string): void {
  if (!root.startsWith(tempBase() + sep) || !basename(root).startsWith(ROOT_PREFIX)) {
    throw new Error(`removeTempApp: 임시 앱 루트가 아닙니다: ${root}`)
  }
  rmSync(root, { recursive: true, force: true })
}
