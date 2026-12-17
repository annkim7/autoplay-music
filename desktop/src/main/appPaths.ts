/**
 * 앱 안 파일 경로 (M6b, #60). 순수 함수입니다.
 *
 * `sidecar.py`는 시스템 `/usr/bin/python3`가 읽으므로 **asar 밖**에 있어야 합니다.
 * - 패키징 전: `<앱 경로>/python/sidecar.py` (지금까지와 같음. E2E의 임시 앱 루트도 이 모양)
 * - 패키징 후: `<process.resourcesPath>/python/sidecar.py`. electron-builder `extraResources`가
 *   `Contents/Resources/python/sidecar.py`에 넣습니다(electron-builder.config.ts).
 *   `app.getAppPath()`는 `…/Resources/app.asar`라서 python이 읽을 수 없고, Fuse `OnlyLoadAppFromAsar`
 *   때문에 asar를 끌 수도 없습니다(shared/fuses.ts).
 */
import { join } from 'node:path'

export function sidecarScriptPath(input: { packaged: boolean; appPath: string; resourcesPath: string }): string {
  if (input.packaged) return join(input.resourcesPath, 'python', 'sidecar.py')
  return join(input.appPath, 'python', 'sidecar.py')
}
