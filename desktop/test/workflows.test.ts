/**
 * 안전 규칙 S2·S3·S4의 CI 설정을 로컬에서도 확인합니다.
 * 금지 단어는 이 파일에도 그대로 쓰지 않도록 조각으로 조립합니다.
 *
 * #52: 트리거는 main push + pull_request, 문서 전용 변경은 macOS를 건너뛰고 S2·S4는 ubuntu `safety` job에서 항상 실행.
 * 판별 스크립트 자체는 test/classifyChanges.test.ts가 확인합니다.
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const repoRoot = resolve(__dirname, '../..')
const githubDir = resolve(repoRoot, '.github')
const wfDir = resolve(githubDir, 'workflows')
const scriptsDir = resolve(githubDir, 'scripts')
const forbidden = [['launch', 'ctl'], ['pm', 'set'], ['osa', 'script']].map((p) => p.join(''))

const desktopYml = readFileSync(resolve(wfDir, 'desktop.yml'), 'utf8')
const testYml = readFileSync(resolve(wfDir, 'test.yml'), 'utf8')

/** `jobs:` 아래 job 하나의 본문(4칸 이상 들여쓴 줄과 빈 줄) */
function jobBlock(y: string, job: string): string {
  return new RegExp(`\\n  ${job}:\\n((?:(?: {4}.*)?\\n)+)`).exec(y)?.[1] ?? ''
}

/** 최상위 `on:` 블록 */
function onBlock(y: string): string {
  return /\non:\n((?: {2}.*\n)+)/.exec(y)?.[1] ?? ''
}

/** `git hash-object <file>`과 같은 값(테스트는 자식 프로세스를 쓰지 않으므로 직접 계산, S7) */
function gitBlobSha1(path: string): string {
  const body = readFileSync(path)
  return createHash('sha1').update(`blob ${body.length}\0`).update(body).digest('hex')
}

/** job 본문 안의 legacy-unchanged step 본문(들여쓰기 8칸 이상인 줄들) */
function legacyStep(job: string): string {
  return /- name: legacy-unchanged\n((?: {8}.*\n)+)/.exec(job)?.[1] ?? ''
}

describe('.github/workflows', () => {
  it('S4: launchd·pmset·AppleScript 명령 이름이 0건 (워크플로·워크플로 스크립트)', () => {
    // 폴더가 없으면 readdirSync가 던지므로 조용히 통과하지 않습니다.
    for (const dir of [wfDir, scriptsDir]) {
      const files = readdirSync(dir)
      expect(files.length, dir).toBeGreaterThan(0)
      for (const f of files) {
        const text = readFileSync(resolve(dir, f), 'utf8')
        for (const w of forbidden) expect(text.includes(w), `${f}: ${w}`).toBe(false)
      }
    }
  })

  it('S4: CI step도 두 폴더를 검색하고 grep 종료 코드 1만 통과', () => {
    const job = jobBlock(desktopYml, 'safety')
    const step = /- name: no-system-commands-in-workflows\n((?: {8}.*\n)+)/.exec(job)?.[1] ?? ''
    expect(step).toContain('grep -rnE "$pat" .github/workflows .github/scripts || rc=$?')
    expect(step).toContain('if [ "$rc" -ne 1 ]; then')
    expect(step).toContain('exit 1')
  })

  it('S2: safety job의 legacy-unchanged step이 저장소 루트에서 d48489a와 비교 (전체 이력)', () => {
    const job = jobBlock(desktopYml, 'safety')
    expect(job).toContain('fetch-depth: 0')
    expect(job).toMatch(/name: legacy-unchanged\s+working-directory: \$\{\{ github\.workspace \}\}/)
    const step = legacyStep(job)
    // jazz.sh·tests/test_jazz.sh를 뺀 나머지 기존 파일은 d48489a와 차이 0 (#47)
    expect(step).toContain(
      "git diff --exit-code d48489a -- jazz_settings.py jazz_settings.html jazz_app.py jazz_settings.command jazz_app.command tests/ ':(exclude)tests/test_jazz.sh' || exit 1",
    )
    // 예외는 tests/test_jazz.sh 하나뿐
    expect(step.match(/:\(exclude\)/g) ?? []).toHaveLength(1)
    expect(step).toContain('exit "$fail"')
  })

  it('S2: safety job의 legacy-unchanged가 jazz.sh·tests/test_jazz.sh를 승인 해시·실행 권한으로 고정하고, 해시가 실제 파일과 같음 (#47)', () => {
    const job = jobBlock(desktopYml, 'safety')
    const step = legacyStep(job)
    const approved = [...step.matchAll(/^ {10}check_approved (\S+) ([0-9a-f]{40})$/gm)].map((m) => [m[1] ?? '', m[2] ?? ''] as const)
    expect(approved.map(([f]) => f)).toEqual(['jazz.sh', 'tests/test_jazz.sh'])
    // 실패하면 기대값·실제값을 출력하고, 권한(100755)·실행 비트도 확인
    expect(step).toContain('expected=$2 actual=${actual:-없음}')
    expect(step).toContain('[ "$mode" != 100755 ]')
    expect(step).toContain('[ ! -x "$1" ]')
    for (const [file, hash] of approved) {
      const p = resolve(repoRoot, file)
      // 승인 해시는 워크플로 주석에도 같은 값으로 기록 (2026-12-10 결정 7)
      expect(job, `${file} 주석`).toContain(`#   ${file} = ${hash}`)
      expect(gitBlobSha1(p), `${file}의 git hash-object`).toBe(hash)
      expect(statSync(p).mode & 0o111, `${file} 실행 권한`).not.toBe(0)
    }
  })

  it('S2·S4: safety job은 ubuntu에서 조건 없이 항상 실행', () => {
    const job = jobBlock(desktopYml, 'safety')
    expect(job).toMatch(/^ {4}runs-on: ubuntu-latest$/m)
    expect(job).not.toMatch(/^ {4}if:/m)
    expect(job).not.toMatch(/^ {4}needs:/m)
  })

  it('M2a: desktop.yml이 저장소 루트에서 fakebin을 PATH 맨 앞에 두고 사이드카 unittest를 실행', () => {
    const step = /- name: sidecar-unittest\n((?: {8}.*\n)+)/.exec(desktopYml)?.[1] ?? ''
    expect(step).toMatch(/^ {8}working-directory: \$\{\{ github\.workspace \}\}$/m)
    expect(step).toContain('export PATH="$GITHUB_WORKSPACE/desktop/dev/fakebin:$PATH"')
    expect(step).toContain('python3 -m unittest -v desktop/python/tests/test_sidecar.py')
    // PATH 설정이 unittest 실행보다 먼저
    expect(step.indexOf('export PATH=')).toBeLessThan(step.indexOf('python3 -m unittest'))
  })
})

describe('트리거 (#52: 같은 커밋이 push·PR로 두 번 돌지 않게)', () => {
  it.each([
    ['desktop.yml', desktopYml],
    ['test.yml', testYml],
  ])('%s: main push와 pull_request만, paths 필터 없음, contents: read', (_f, y) => {
    expect(onBlock(y)).toBe('  push:\n    branches: [main]\n  pull_request:\n')
    expect(y).not.toMatch(/^\s+paths(-ignore)?:/m)
    expect(y).toMatch(/^permissions:\n {2}contents: read$/m)
    expect(y).not.toContain('pull_request_target')
  })

  it('두 워크플로의 on:이 같음', () => {
    expect(onBlock(desktopYml)).toBe(onBlock(testYml))
  })

  it.each([
    ['desktop.yml', desktopYml],
    ['test.yml', testYml],
  ])('%s: github.event 값은 env로만 넘김 (run: 안에 직접 넣지 않음)', (_f, y) => {
    const lines = y.split('\n').filter((l) => l.includes('${{ github.event'))
    expect(lines.length).toBeGreaterThan(0)
    for (const l of lines) expect(l, l).toMatch(/^ {10}[A-Z_]+: \$\{\{ github\.event[\w.]* \}\}$/)
  })
})

describe('문서 전용 변경 배선 (#52)', () => {
  it.each([
    ['desktop.yml', desktopYml],
    ['test.yml', testYml],
  ])('%s: changes job이 전체 이력으로 판별 스크립트를 부르고, 실패나 이상한 값은 full', (_f, y) => {
    const job = jobBlock(y, 'changes')
    expect(job).toMatch(/^ {4}runs-on: ubuntu-latest$/m)
    expect(job).toContain('fetch-depth: 0')
    expect(job).toContain(
      'tier="$(/bin/bash .github/scripts/classify-changes.sh --git "$EVENT" "$BEFORE")" || tier=full',
    )
    expect(job).toContain('case "$tier" in docs|docdata|full) ;; *) tier=full ;; esac')
  })

  it('desktop.yml: macOS job은 docs·docdata일 때만 건너뜀 (등급이 비면 실행)', () => {
    const job = jobBlock(desktopYml, 'desktop')
    expect(job).toMatch(/^ {4}runs-on: macos-latest$/m)
    expect(job).toMatch(/^ {4}needs: changes$/m)
    expect(job).toMatch(
      /^ {4}if: needs\.changes\.outputs\.tier != 'docs' && needs\.changes\.outputs\.tier != 'docdata'$/m,
    )
  })

  it('desktop.yml: doc-tests는 docdata일 때 ubuntu에서 문서를 읽는 테스트 3개만', () => {
    const job = jobBlock(desktopYml, 'doc-tests')
    expect(job).toMatch(/^ {4}runs-on: ubuntu-latest$/m)
    expect(job).toMatch(/^ {4}if: needs\.changes\.outputs\.tier == 'docdata'$/m)
    expect(job).toContain("ELECTRON_SKIP_BINARY_DOWNLOAD: '1'")
    expect(job).toContain('npm test -- test/csp.test.ts test/safetyDocs.test.ts test/workflows.test.ts')
  })

  it('desktop.yml: 게이트 desktop-ok가 항상 돌고 등급별 기대 결과와 비교', () => {
    const job = jobBlock(desktopYml, 'desktop-ok')
    expect(job).toMatch(/^ {4}needs: \[changes, safety, doc-tests, desktop\]$/m)
    expect(job).toMatch(/^ {4}if: always\(\)$/m)
    expect(job).toContain('[ "$SAFETY" = success ]')
    expect(job).toContain('[ "$CHANGES" = success ]')
    expect(job).toContain('full) want_doc=skipped; want_desktop=success ;;')
    expect(job).toContain(`*) fail "알 수 없는 등급: '$TIER'" ;;`)
  })

  it('test.yml: 매트릭스 os는 changes 출력에서, 게이트 test-ok가 항상 돎', () => {
    const job = jobBlock(testYml, 'test')
    expect(job).toMatch(/^ {4}needs: changes$/m)
    expect(job).toContain('os: ${{ fromJSON(needs.changes.outputs.os) }}')
    expect(jobBlock(testYml, 'changes')).toContain(
      `if [ "$tier" = full ]; then os='["ubuntu-latest","macos-latest"]'; else os='["ubuntu-latest"]'; fi`,
    )
    const gate = jobBlock(testYml, 'test-ok')
    expect(gate).toMatch(/^ {4}needs: \[changes, test\]$/m)
    expect(gate).toMatch(/^ {4}if: always\(\)$/m)
    expect(gate).toContain('[ "$TEST" = success ]')
  })

  it('M6: desktop job의 E2E step은 main push에서만, build 뒤, 브라우저 없이, 실패 때만 7일 업로드 (#57 D4=B)', () => {
    const job = jobBlock(desktopYml, 'desktop')
    const step = (name: string): string => new RegExp(`- name: ${name}\\n((?: {8}.*\\n)+)`).exec(job)?.[1] ?? ''
    const MAIN_PUSH = "github.event_name == 'push' && github.ref == 'refs/heads/main'"
    const bin = step('e2e-electron-binary')
    const e2e = step('e2e')
    const up = step('e2e-artifacts')

    // main push에서만(PR·다른 브랜치에서는 돌지 않음)
    expect(bin).toContain(`        if: ${MAIN_PUSH}\n`)
    expect(e2e).toContain(`        if: ${MAIN_PUSH}\n`)
    expect(up).toContain(`        if: failure() && ${MAIN_PUSH}\n`)
    // Electron 실행 파일 복원, 브라우저 다운로드 없음
    expect(bin).toContain('        run: node node_modules/electron/install.js\n')
    expect(e2e).toContain("          PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1'\n")
    expect(e2e).toContain('        run: npm run e2e\n')
    for (const y of [desktopYml, testYml]) expect(y).not.toMatch(/playwright install|install-deps|--with-deps/)
    // 실패 때만, 1st-party upload-artifact, 7일, 결과 폴더 두 개
    expect(up).toContain('        uses: actions/upload-artifact@v7\n')
    expect(up).toContain('          retention-days: 7\n')
    expect(up).toContain('            desktop/test-results/\n')
    expect(up).toContain('            desktop/playwright-report/\n')

    // 순서: build → 실행 파일 복원 → E2E → 업로드. E2E는 이 job(등급 full일 때만 도는 macOS job)에만 있음
    const order = ['- run: npm run build', '- name: e2e-electron-binary', '- name: e2e\n', '- name: e2e-artifacts'].map((s) => job.indexOf(s))
    expect(order.every((i) => i > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toStrictEqual(order)
    expect(desktopYml.split('npm run e2e').length - 1).toBe(1)
    expect(job).toContain('npm run e2e')
    expect(testYml).not.toContain('e2e')
    // nightly(schedule) 없음(D4=B·D9). 트리거 자체는 위 "트리거" 테스트가 고정
    for (const y of [desktopYml, testYml]) expect(y).not.toMatch(/^\s+schedule:/m)
  })

  it('S3: test.yml의 test job steps와 macOS 주석은 원문 그대로', () => {
    const job = jobBlock(testYml, 'test')
    expect(job).toContain('        # macos: /bin/bash 3.2 — 한글 URL 인코딩 버그(#7)는 여기서만 재현됨\n')
    expect(job).toContain('    runs-on: ${{ matrix.os }}\n')
    const steps = job.slice(job.indexOf('    steps:\n')).trimEnd()
    expect(steps).toBe(
      [
        '    steps:',
        '      - uses: actions/checkout@v4',
        '      - run: /bin/bash --version | head -1',
        '      - name: jazz.sh 시나리오 테스트',
        '        run: /bin/bash tests/test_jazz.sh',
        '      - name: 설정 서버 테스트',
        '        run: python3 -m unittest -v tests/test_settings.py',
        '      - name: 데스크톱 앱 진입점 테스트 (pywebview 없이 모킹)',
        '        run: python3 -m unittest -v tests/test_app.py',
        '      - name: 문법 검사',
        '        run: /bin/bash -n jazz.sh && python3 -m py_compile jazz_settings.py jazz_app.py && /bin/bash -n jazz_app.command',
      ].join('\n'),
    )
  })
})
