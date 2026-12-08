/**
 * renderer CSP (ADR-0001 6절 그대로). renderer는 네트워크를 쓰지 않으므로 connect-src 'none'.
 * 주 경로: 빌드 시 index.html의 meta 태그로 들어갑니다(electron.vite.config.ts, out/renderer/index.html에서 [확인]).
 * 보조 경로: 개발 서버가 아닐 때 응답 헤더로도 붙입니다(src/main/window.ts). file:// 응답에
 * onHeadersReceived가 실제로 불리는지는 [가정, M4 E2E/M7 확인]입니다.
 * 값은 test/csp.test.ts가 ADR 원문과 같은지 고정합니다.
 */
export const RENDERER_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'none'; img-src 'self' data:"

/**
 * 개발 서버(`npm run dev`) 전용 완화 CSP (M3, decisions.md "개발 서버 CSP").
 * 빌드 CSP에서 딱 두 가지만 풉니다.
 * - `script-src`에 `'unsafe-inline'`: @vitejs/plugin-react가 index.html에 넣는 React Refresh inline 프리앰블
 * - `connect-src`에 `'self'`와 개발 서버의 웹소켓 origin 하나(`ws://<host>:<port>`): Vite HMR
 * `'unsafe-eval'`은 넣지 않습니다(Vite 개발 서버의 ESM 방식은 eval을 쓰지 않는다고 봄 — [가정, `npm run dev`로 사람이 확인]).
 * 개발 서버 URL이 http(s)가 아니면 예외(엉뚱한 값으로 CSP가 넓어지지 않게).
 * main이 개발 서버 응답 헤더로만 붙입니다. 빌드 산출물에는 들어가지 않습니다.
 */
export function devRendererCsp(devServerUrl: string): string {
  const u = new URL(devServerUrl)
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('개발 서버 URL은 http(s)여야 합니다')
  const ws = `${u.protocol === 'https:' ? 'wss:' : 'ws:'}//${u.host}`
  return `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' ${ws}; img-src 'self' data:`
}

/** 실행 방식에 따른 CSP: 개발 서버면 완화 CSP, 아니면 ADR 원문 */
export function cspFor(devServerUrl: string | undefined): string {
  return devServerUrl ? devRendererCsp(devServerUrl) : RENDERER_CSP
}
