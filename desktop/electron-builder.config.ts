/**
 * electron-builder 설정 (M6b, #60). **로컬 전용**입니다. CI는 패키징하지 않습니다(새 job·step 없음).
 *
 * 실행: `npm run package` → `dist/mac-arm64/Autoplay Jazz.app`, 검사: `npm run inspect:package`.
 *
 * - macOS arm64, 대상 `dir`(.app만). `.dmg`·아이콘·릴리스는 M7.
 * - 서명은 ad-hoc(`identity: '-'`). Developer ID·공증·자동 업데이트 없음(Q1, M9).
 *   ad-hoc에서 hardened runtime을 켜면 라이브러리 검증 때문에 실행이 막힐 수 있어 끕니다(app-builder-lib 경고 문구).
 * - asar 안에는 `out/**`와 `package.json`만. `sidecar.py`는 시스템 python3가 읽어야 하므로 asar 밖
 *   `Contents/Resources/python/sidecar.py`로(extraResources). 앱 코드는 src/main/appPaths.ts가 이 위치를 씁니다.
 *   `dev/`(fakebin)·`.dev-home`·`e2e/`·`test/`·`src/`·`python/tests/`는 넣지 않습니다(S14, `npm run inspect:package`로 확인).
 * - Electron은 내려받지 않고 node_modules의 것을 복사합니다(`electronDist`). 네이티브 모듈이 없어 재빌드도 하지 않습니다.
 * - Fuse 값은 src/shared/fuses.ts 한 곳에서 가져옵니다. app-builder-lib은 Fuse를 **서명 직전**에 뒤집고
 *   바로 서명합니다(platformPackager.js `doAddElectronFuses` → `doSignAfterPack`).
 */
import type { Configuration } from 'electron-builder'
import { FUSES, type FuseName } from './src/shared/fuses'

type BuilderFuses = NonNullable<Configuration['electronFuses']>

/**
 * shared/fuses.ts의 키(@electron/fuses `FuseV1Options` 이름) → electron-builder `electronFuses` 키.
 * 대응은 app-builder-lib `generateFuseConfig`(platformPackager.js)와 같습니다. FUSES에 키를 더하면 여기서 타입 오류가 납니다.
 */
export const FUSE_KEY_MAP = {
  RunAsNode: 'runAsNode',
  EnableNodeOptionsEnvironmentVariable: 'enableNodeOptionsEnvironmentVariable',
  EnableNodeCliInspectArguments: 'enableNodeCliInspectArguments',
  OnlyLoadAppFromAsar: 'onlyLoadAppFromAsar',
} as const satisfies Record<FuseName, keyof BuilderFuses>

export function toBuilderFuses(fuses: Readonly<Record<FuseName, boolean>>): BuilderFuses {
  const out: Record<string, boolean> = {}
  for (const name of Object.keys(FUSE_KEY_MAP) as FuseName[]) out[FUSE_KEY_MAP[name]] = fuses[name]
  return out as BuilderFuses
}

/**
 * asar에 넣을 파일. **`out/**`와 `package.json`만** 넣고 node_modules(production dependencies)는 넣지 않습니다.
 *
 * - 왜 빼도 되나: main·preload 번들(out/main/index.js, out/preload/index.js)은 `electron`과 `node:*`만 require하고,
 *   renderer는 react·react-dom·scheduler를 번들에 포함했습니다(out/renderer/index.html은 ./assets만 참조). 2026-12-17 out/ 번들로 확인.
 * - 왜 맨 앞의 `'!**\/*'`인가: electron-builder는 `files`와 별도로 production dependencies를 asar의 node_modules에 넣습니다.
 *   그 의존성 복사는 `files`의 `!` 패턴만 모아 앞에 `**\/*`를 붙인 matcher를 **각 의존성 폴더 기준**으로 씁니다
 *   (app-builder-lib fileMatcher.js `getNodeModuleFileMatcher`, appFileCopier.js `computeNodeModuleFileSets`).
 *   그래서 `!node_modules/**`는 의존성 파일(예: `index.js`)에 맞지 않고, `!**\/*`만 모든 의존성 파일을 뺍니다.
 *   앱 파일 쪽에서는 패턴을 차례로 적용하면서 아직 아무것도 맞지 않았을 때의 `!` 패턴은 건너뛰므로(filter.js `minimatchAll`),
 *   **맨 앞**에 둔 `!**\/*`는 아무 효과가 없고 뒤의 `out/**`·`package.json`이 그대로 들어갑니다. 순서를 바꾸면 앱 파일까지 빠집니다.
 * - 확인: `npm run inspect:package`가 asar 안 node_modules 항목을 실패로 봅니다.
 */
export const FILES = ['!**/*', 'out/**', 'package.json']

const config: Configuration = {
  appId: 'com.annkim7.autoplayjazz', // Q7
  productName: 'Autoplay Jazz', // Q7
  directories: { output: 'dist' }, // desktop/.gitignore에 dist/ 있음
  asar: true,
  files: FILES,
  extraResources: [{ from: 'python/sidecar.py', to: 'python/sidecar.py' }],
  electronDist: 'node_modules/electron/dist',
  npmRebuild: false,
  electronFuses: toBuilderFuses(FUSES),
  publish: null,
  mac: {
    target: [{ target: 'dir', arch: ['arm64'] }],
    identity: '-',
    hardenedRuntime: false,
    gatekeeperAssess: false,
    notarize: false,
  },
}

export default config
