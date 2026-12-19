import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { RENDERER_CSP } from './src/shared/csp'

/**
 * 빌드된 renderer index.html에 CSP meta 태그를 넣습니다(ADR-0001 6절, S23).
 * 개발 서버(HMR)는 React 프리앰블 inline 스크립트와 웹소켓을 쓰므로 `apply: 'build'`로 빌드에만 적용합니다.
 */
function injectCsp(): Plugin {
  return {
    name: 'autoplay-jazz:inject-csp',
    apply: 'build',
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: RENDERER_CSP },
          injectTo: 'head-prepend',
        },
      ]
    },
  }
}

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [react(), injectCsp()],
    // #65: 작은 에셋(글꼴 조각 woff2 등)을 data:로 인라인하지 않습니다. CSP에 font-src가 없어 data: 글꼴은 막히므로
    // 모두 ./assets/ 파일로 둡니다(test/bundle.test.ts가 빌드 결과에 data: 글꼴이 없는지 봄)
    build: { assetsInlineLimit: 0 },
  },
})
