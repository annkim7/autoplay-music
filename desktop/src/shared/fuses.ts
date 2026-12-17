/**
 * Electron Fuses 설정값 (ADR-0001 6절, 안전 규칙 S23).
 *
 * Fuses는 Electron 바이너리 자체를 고쳐 쓰는 방식이라 패키징에서 적용합니다. M6b(#60)부터
 * electron-builder.config.ts가 이 값을 `electronFuses`로 넘기고, app-builder-lib이 서명 직전에 뒤집습니다
 * (afterPack 훅 없음). 값은 이 모듈 한곳에 정의하고 test/fuses.test.ts·test/builderConfig.test.ts로 고정합니다.
 * 키 이름은 @electron/fuses의 FuseV1Options 이름과 같습니다.
 *
 * 개발 실행(electron-vite dev)은 node_modules의 원본 바이너리를 쓰므로 Fuses가 꺼져 있습니다.
 */
export const FUSES = {
  /** ELECTRON_RUN_AS_NODE로 앱 바이너리를 일반 Node처럼 실행하는 것을 막음 */
  RunAsNode: false,
  /** NODE_OPTIONS 환경변수로 main에 코드를 주입하는 것을 막음 */
  EnableNodeOptionsEnvironmentVariable: false,
  /** --inspect 같은 디버거 인자를 막음 */
  EnableNodeCliInspectArguments: false,
  /** app.asar 밖의 코드를 앱으로 불러오지 않음 */
  OnlyLoadAppFromAsar: true,
} as const satisfies Record<string, boolean>

export type FuseName = keyof typeof FUSES
