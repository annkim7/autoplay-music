/**
 * 안전 규칙 S2·S3·S4의 CI 설정을 로컬에서도 확인합니다.
 * 금지 단어는 이 파일에도 그대로 쓰지 않도록 조각으로 조립합니다.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const wfDir = resolve(__dirname, '../../.github/workflows')
const forbidden = [['launch', 'ctl'], ['pm', 'set'], ['osa', 'script']].map((p) => p.join(''))

describe('.github/workflows', () => {
  it('S4: launchd·pmset·AppleScript 명령 이름이 0건', () => {
    for (const f of readdirSync(wfDir)) {
      const text = readFileSync(resolve(wfDir, f), 'utf8')
      for (const w of forbidden) expect(text.includes(w), `${f}: ${w}`).toBe(false)
    }
  })

  it('S2: desktop.yml의 legacy-unchanged step이 저장소 루트에서 d48489a와 비교', () => {
    const y = readFileSync(resolve(wfDir, 'desktop.yml'), 'utf8')
    expect(y).toContain('fetch-depth: 0')
    expect(y).toContain(
      'git diff --exit-code d48489a -- jazz.sh jazz_settings.py jazz_settings.html jazz_app.py jazz_settings.command jazz_app.command tests/',
    )
    expect(y).toMatch(/name: legacy-unchanged\s+working-directory: \$\{\{ github\.workspace \}\}/)
  })

  it('M2a: desktop.yml이 저장소 루트에서 fakebin을 PATH 맨 앞에 두고 사이드카 unittest를 실행', () => {
    const y = readFileSync(resolve(wfDir, 'desktop.yml'), 'utf8')
    const step = /- name: sidecar-unittest\n((?: {8}.*\n)+)/.exec(y)?.[1] ?? ''
    expect(step).toMatch(/^ {8}working-directory: \$\{\{ github\.workspace \}\}$/m)
    expect(step).toContain('export PATH="$GITHUB_WORKSPACE/desktop/dev/fakebin:$PATH"')
    expect(step).toContain('python3 -m unittest -v desktop/python/tests/test_sidecar.py')
    // PATH 설정이 unittest 실행보다 먼저
    expect(step.indexOf('export PATH=')).toBeLessThan(step.indexOf('python3 -m unittest'))
  })
})

describe('desktop.yml 트리거 paths', () => {
  const y = readFileSync(resolve(wfDir, 'desktop.yml'), 'utf8')

  function pathsOf(event: 'push' | 'pull_request'): string[] {
    const block = new RegExp(`\\n  ${event}:\\n    paths:\\n((?:      .*\\n)+)`).exec(y)?.[1] ?? ''
    return [...block.matchAll(/^ {6}- '([^']+)'/gm)].map((m) => m[1] ?? '')
  }

  it.each(['push', 'pull_request'] as const)('%s: desktop·워크플로·ADR·레거시 파일을 모두 포함', (event) => {
    expect(pathsOf(event)).toEqual(
      expect.arrayContaining([
        'desktop/**',
        '.github/workflows/**',
        // test/csp.test.ts가 읽는 문서
        'docs/adr/**',
        // test/safetyDocs.test.ts가 읽는 문서 (M2b)
        'docs/desktop/**',
        // legacy-unchanged(S2) 대상
        'jazz.sh',
        'jazz_settings.py',
        'jazz_settings.html',
        'jazz_app.py',
        '*.command',
        'tests/**',
      ]),
    )
  })

  it('push와 pull_request의 paths가 같음', () => {
    expect(pathsOf('push')).toEqual(pathsOf('pull_request'))
    expect(pathsOf('push').length).toBeGreaterThan(0)
  })
})
