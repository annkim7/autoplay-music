/**
 * renderer CSP (ADR-0001 6절 그대로). renderer는 네트워크를 쓰지 않으므로 connect-src 'none'.
 * 주 경로: 빌드 시 index.html의 meta 태그로 들어갑니다(electron.vite.config.ts, out/renderer/index.html에서 [확인]).
 * 보조 경로: 개발 서버가 아닐 때 응답 헤더로도 붙입니다(src/main/window.ts). file:// 응답에
 * onHeadersReceived가 실제로 불리는지는 [가정, M4 E2E/M7 확인]입니다.
 * 값은 test/csp.test.ts가 ADR 원문과 같은지 고정합니다.
 */
export const RENDERER_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'none'; img-src 'self' data:"
