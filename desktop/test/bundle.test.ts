/**
 * 안전 규칙 S22: renderer 번들에 토큰·`X-Token`·Python 포트 접속 코드가 없다.
 *
 * CI는 `npm test`를 `npm run build`보다 **먼저** 돌리므로(.github/workflows/desktop.yml) `out/`이 없을 수 있습니다.
 * 그래서 이 테스트가 **직접** 실제 설정(electron.vite.config.ts)으로 임시 폴더에 빌드한 뒤 그 산출물을 검사합니다
 * (건너뛰지 않음). 로컬에 `out/renderer`가 이미 있으면(앞서 `npm run build`를 했으면) 그것도 함께 검사합니다.
 * 같은 이유로 빌드 산출물의 CSP가 ADR-0001 원문 그대로(개발 서버 완화 CSP가 아님)인지도 여기서 확인합니다.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { build } from 'electron-vite'
import { beforeAll, describe, expect, it } from 'vitest'
import { RENDERER_CSP } from '../src/shared/csp'
import { tempRoot } from './helpers/sandbox'

const DESKTOP = resolve(__dirname, '..')

/** 찾으면 안 되는 것(대소문자 무시). 토큰 헤더, 사이드카 주소, 토큰 꺼내기, 사이드카 API 경로 */
const FORBIDDEN: Array<[label: string, re: RegExp]> = [
  ['X-Token', /x-token/i],
  ['127.0.0.1', /127\.0\.0\.1/],
  ['localhost:', /localhost:\d/i],
  ['authHeaders', /authHeaders/],
  ['/api/ 경로', /\/api\/(config|status|ping|save|apply|test|stop)\b/],
]

function filesUnder(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...filesUnder(p))
    else out.push(p)
  }
  return out
}

/** 폴더 안 모든 파일에서 금지 문자열을 찾아 `파일: 라벨` 목록으로 */
function scanForTokenPlumbing(dir: string): string[] {
  const hits: string[] = []
  for (const f of filesUnder(dir)) {
    const text = readFileSync(f, 'latin1')
    for (const [label, re] of FORBIDDEN) if (re.test(text)) hits.push(`${relative(dir, f)}: ${label}`)
  }
  return hits
}

describe('S22: renderer 번들', () => {
  let outDir = ''

  beforeAll(async () => {
    outDir = join(tempRoot('autoplay-jazz-bundle-'), 'out')
    await build({
      root: DESKTOP,
      configFile: join(DESKTOP, 'electron.vite.config.ts'),
      logLevel: 'silent',
      build: { outDir },
    })
  }, 180_000)

  it('renderer has no token plumbing', () => {
    const renderer = join(outDir, 'renderer')
    expect(existsSync(join(renderer, 'index.html')), '임시 빌드에 renderer/index.html이 있어야 함').toBe(true)
    const js = filesUnder(renderer).filter((f) => f.endsWith('.js'))
    expect(js.length).toBeGreaterThan(0)
    expect(scanForTokenPlumbing(renderer)).toStrictEqual([])
    // preload도 renderer 쪽 프로세스이므로 같은 검사
    expect(existsSync(join(outDir, 'preload'))).toBe(true)
    expect(scanForTokenPlumbing(join(outDir, 'preload'))).toStrictEqual([])
    // 로컬에 이미 빌드한 out/이 있으면 그것도
    for (const sub of ['renderer', 'preload']) {
      const local = join(DESKTOP, 'out', sub)
      if (existsSync(local)) expect(scanForTokenPlumbing(local), `out/${sub}`).toStrictEqual([])
    }
  })

  it('검사기 자체가 동작함 (대조군): main 번들에는 X-Token·127.0.0.1이 있음', () => {
    const hits = scanForTokenPlumbing(join(outDir, 'main'))
    expect(hits.some((h) => h.endsWith('X-Token'))).toBe(true)
    expect(hits.some((h) => h.endsWith('127.0.0.1'))).toBe(true)
  })

  // M6b(#60): 패키징 asar에 node_modules를 넣지 않음(electron-builder.config.ts FILES). 그 전제를 번들로 고정합니다.
  it('M6b: main·preload 번들은 electron·node 내장 모듈만 require하고, renderer는 외부 모듈을 불러오지 않음', () => {
    const specifiers = (text: string): string[] =>
      [...text.matchAll(/\brequire\(\s*["'`]([^"'`]+)["'`]\s*\)|\bimport\(\s*["'`]([^"'`]+)["'`]\s*\)|\bfrom\s*["'`]([^"'`]+)["'`]/g)].map(
        (m) => m[1] ?? m[2] ?? m[3] ?? '',
      )
    const allowed = (s: string): boolean => s === 'electron' || s.startsWith('node:') || s.startsWith('./') || s.startsWith('../')
    for (const sub of ['main', 'preload']) {
      const js = filesUnder(join(outDir, sub)).filter((f) => f.endsWith('.js') || f.endsWith('.mjs') || f.endsWith('.cjs'))
      expect(js.length, `${sub} 번들`).toBeGreaterThan(0)
      const specs = js.flatMap((f) => specifiers(readFileSync(f, 'utf8')))
      expect(specs.length, `${sub}: electron은 require해야 함(검사기 대조군)`).toBeGreaterThan(0)
      expect(specs.filter((s) => !allowed(s)), `${sub}: node_modules 모듈 require`).toStrictEqual([])
    }
    const renderer = join(outDir, 'renderer')
    for (const f of filesUnder(renderer).filter((x) => x.endsWith('.js'))) {
      const text = readFileSync(f, 'utf8')
      expect(/\brequire\(/.test(text), `${relative(renderer, f)}: require`).toBe(false)
      expect(specifiers(text).filter((s) => !s.startsWith('./') && !s.startsWith('../')), relative(renderer, f)).toStrictEqual([])
    }
    const html = readFileSync(join(renderer, 'index.html'), 'utf8')
    const refs = [...html.matchAll(/\b(?:src|href)="([^"]+)"/g)].map((m) => m[1] ?? '')
    expect(refs.length).toBeGreaterThan(0)
    expect(refs.filter((r) => !r.startsWith('./assets/'))).toStrictEqual([])
  })

  // #65: CSP에 font-src가 없어 data: 글꼴은 막힘 → 글꼴·이미지는 모두 ./assets/ 파일이어야 함(assetsInlineLimit: 0)
  it('#65: 빌드된 CSS의 url()은 모두 ./assets/ 파일이고 data: 인라인이 없음, 글꼴 woff2가 들어 있음', () => {
    const renderer = join(outDir, 'renderer')
    const css = filesUnder(renderer).filter((f) => f.endsWith('.css'))
    expect(css.length).toBeGreaterThan(0)
    const urls = css.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map((m) => m[1] ?? ''))
    expect(urls.filter((u) => u.startsWith('data:')), 'data: 인라인').toStrictEqual([])
    const fonts = urls.filter((u) => u.endsWith('.woff2'))
    expect(fonts.length, '글꼴 woff2').toBeGreaterThan(0)
    expect(fonts.filter((u) => !/^(\.\/|\/)?(assets\/)?[\w.-]+\.woff2$/.test(u)), '글꼴은 같은 폴더(./assets) 파일').toStrictEqual([])
    for (const name of ['michroma', 'outfit', 'cormorant-garamond', 'noto-sans-kr']) {
      expect(filesUnder(renderer).some((f) => f.includes(name) && f.endsWith('.woff2')), name).toBe(true)
    }
    const js = filesUnder(renderer).filter((f) => f.endsWith('.js'))
    expect(js.some((f) => /data:image\/webp|data:font/.test(readFileSync(f, 'utf8'))), 'JS 안 data: 이미지·글꼴').toBe(false)
  })

  it('빌드 산출물의 CSP는 ADR-0001 원문 그대로 (개발 서버 완화 CSP가 아님)', () => {
    const html = readFileSync(join(outDir, 'renderer', 'index.html'), 'utf8')
    const unescape = (s: string): string => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    const metas = [...html.matchAll(/<meta[^>]*http-equiv="Content-Security-Policy"[^>]*content="([^"]*)"/g)].map((m) => unescape(m[1] ?? ''))
    expect(metas).toStrictEqual([RENDERER_CSP])
    expect(html).not.toContain('unsafe-eval')
    expect(html).not.toMatch(/ws:\/\//)
  })
})
