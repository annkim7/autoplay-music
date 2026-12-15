/**
 * 안전 규칙 S2·S3·S4의 CI 설정을 로컬에서도 확인합니다.
 * 금지 단어는 이 파일에도 그대로 쓰지 않도록 조각으로 조립합니다.
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const repoRoot = resolve(__dirname, '../..')
const wfDir = resolve(repoRoot, '.github/workflows')
const forbidden = [['launch', 'ctl'], ['pm', 'set'], ['osa', 'script']].map((p) => p.join(''))

/** `git hash-object <file>`과 같은 값(테스트는 자식 프로세스를 쓰지 않으므로 직접 계산, S7) */
function gitBlobSha1(path: string): string {
  const body = readFileSync(path)
  return createHash('sha1').update(`blob ${body.length}\0`).update(body).digest('hex')
}

/** desktop.yml의 legacy-unchanged step 본문(들여쓰기 8칸 이상인 줄들) */
function legacyStep(y: string): string {
  return /- name: legacy-unchanged\n((?: {8}.*\n)+)/.exec(y)?.[1] ?? ''
}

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
    expect(y).toMatch(/name: legacy-unchanged\s+working-directory: \$\{\{ github\.workspace \}\}/)
    const step = legacyStep(y)
    // jazz.sh·tests/test_jazz.sh를 뺀 나머지 기존 파일은 d48489a와 차이 0 (#47)
    expect(step).toContain(
      "git diff --exit-code d48489a -- jazz_settings.py jazz_settings.html jazz_app.py jazz_settings.command jazz_app.command tests/ ':(exclude)tests/test_jazz.sh' || exit 1",
    )
    // 예외는 tests/test_jazz.sh 하나뿐
    expect(step.match(/:\(exclude\)/g) ?? []).toHaveLength(1)
    expect(step).toContain('exit "$fail"')
  })

  it('S2: legacy-unchanged가 jazz.sh·tests/test_jazz.sh를 승인 해시·실행 권한으로 고정하고, 해시가 실제 파일과 같음 (#47)', () => {
    const y = readFileSync(resolve(wfDir, 'desktop.yml'), 'utf8')
    const step = legacyStep(y)
    const approved = [...step.matchAll(/^ {10}check_approved (\S+) ([0-9a-f]{40})$/gm)].map((m) => [m[1] ?? '', m[2] ?? ''] as const)
    expect(approved.map(([f]) => f)).toEqual(['jazz.sh', 'tests/test_jazz.sh'])
    // 실패하면 기대값·실제값을 출력하고, 권한(100755)·실행 비트도 확인
    expect(step).toContain('expected=$2 actual=${actual:-없음}')
    expect(step).toContain('[ "$mode" != 100755 ]')
    expect(step).toContain('[ ! -x "$1" ]')
    for (const [file, hash] of approved) {
      const p = resolve(repoRoot, file)
      // 승인 해시는 워크플로 주석에도 같은 값으로 기록 (2026-12-10 결정 7)
      expect(y, `${file} 주석`).toContain(`#   ${file} = ${hash}`)
      expect(gitBlobSha1(p), `${file}의 git hash-object`).toBe(hash)
      expect(statSync(p).mode & 0o111, `${file} 실행 권한`).not.toBe(0)
    }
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
