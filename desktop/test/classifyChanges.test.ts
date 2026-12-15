/**
 * `.github/scripts/classify-changes.sh`(#52)가 바뀐 파일로 등급(docs | docdata | full)을 정하는지 확인합니다.
 * - `--stdin`: 경로 목록 표 테스트(git 없음)
 * - `--git`: os.tmpdir() 아래 임시 git 저장소만 만들고 테스트마다 지웁니다. 이 저장소와 실제 홈은 건드리지 않습니다.
 *
 * 테스트 파일은 child_process를 쓸 수 없으므로(S7) `spawnChild('sandbox')`로 실행합니다. sandbox env의 HOME을
 * 임시 폴더로 주므로 cwd도 그 폴더이고, 전역 git 설정은 읽지 않습니다. 스크립트는 macOS `/bin/bash`(3.2)로 돌려
 * bash 3.2 호환도 같이 확인합니다.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { spawnChild } from '../src/main/proc'
import { LANG, REPO_FAKEBIN, tempRoot, waitExit } from './helpers/sandbox'

const SCRIPT = resolve(__dirname, '../../.github/scripts/classify-changes.sh')
const BASH = '/bin/bash'
const GIT = '/usr/bin/git'
const ZERO = '0'.repeat(40)
const T = 30_000

const roots: string[] = []
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true })
})

function newDir(): string {
  const d = tempRoot('autoplay-classify-')
  roots.push(d)
  return d
}

/** cwd(=sandbox HOME)에서 실행. stdin에 input을 넣고 닫습니다. */
async function run(cwd: string, cmd: string, args: string[], input = ''): Promise<{ code: number | null; out: string; err: string }> {
  const child = spawnChild('sandbox', cmd, args, {
    ctx: { packaged: false, lang: LANG, devHome: cwd, fakebin: REPO_FAKEBIN },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const done = waitExit(child)
  child.stdin?.end(input)
  return done
}

async function classifyPaths(paths: string[], input = paths.map((p) => `${p}\0`).join('')): Promise<string> {
  const r = await run(newDir(), BASH, [SCRIPT, '--stdin'], input)
  expect(r.code, r.err).toBe(0)
  return r.out.trim()
}

async function git(repo: string, ...args: string[]): Promise<string> {
  const r = await run(repo, GIT, ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args])
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.err}`)
  return r.out.trim()
}

function put(repo: string, rel: string, text = 'x\n'): void {
  mkdirSync(dirname(join(repo, rel)), { recursive: true })
  writeFileSync(join(repo, rel), text)
}

async function commit(repo: string, msg: string): Promise<string> {
  await git(repo, 'add', '-A')
  await git(repo, 'commit', '-q', '-m', msg)
  return git(repo, 'rev-parse', 'HEAD')
}

/** README.md·code.py 두 파일로 첫 커밋을 만든 임시 저장소 */
async function newRepo(): Promise<{ repo: string; first: string }> {
  const repo = newDir()
  await git(repo, 'init', '-q', '-b', 'main')
  put(repo, 'README.md')
  put(repo, 'code.py', 'print(1)\n')
  return { repo, first: await commit(repo, 'init') }
}

async function classifyGit(repo: string, event: string, before: string): Promise<string> {
  const r = await run(repo, BASH, [SCRIPT, '--git', event, before])
  expect(r.code, r.err).toBe(0)
  return r.out.trim()
}

/** [기대 등급, 바뀐 경로] */
const CASES: Array<[want: string, paths: string[]]> = [
  ['docs', ['README.md']],
  ['docs', ['docs/01-pilot.md', 'release-notes/v4.0.md', 'docs/review/2026-11-24-review-v2.1.md']],
  ['docs', ['docs/images/settings.png', 'docs/images/settings-dark.png']],
  ['docs', ['docs/한글 문서 이름.md']],
  ['docdata', ['docs/adr/0001-electron-python-communication.md']],
  ['docdata', ['README.md', 'docs/desktop/safety-rules.md']],
  ['full', []],
  ['full', ['release-notes/create-releases.sh']],
  ['full', ['alarms.example.json']],
  ['full', ['jazz.sh']],
  ['full', ['tests/test_jazz.sh']],
  ['full', ['tests/notes.md']],
  ['full', ['desktop/README.md']],
  ['full', ['.github/workflows/test.yml']],
  ['full', ['.github/scripts/classify-changes.sh']],
  ['full', ['docs/adr/diagram.png']],
  ['full', ['docs/images/run.sh']],
  ['full', ['README.md', 'desktop/src/main/index.ts']],
  ['full', ['docs/desktop/safety-rules.md', 'jazz_settings.py']],
  ['full', ['src dir/a b.py']],
  ['full', ['README.MD']],
]

describe('classify-changes.sh --stdin (경로 목록)', () => {
  it.each(CASES)('%s ← %j', async (want, paths) => {
    expect(await classifyPaths(paths)).toBe(want)
  }, T)

  it('마지막 경로 뒤에 NUL이 없어도 그 경로를 봄', async () => {
    expect(await classifyPaths([], 'README.md\0jazz.sh')).toBe('full')
  }, T)

  it('인자가 잘못되면 full', async () => {
    for (const args of [[], ['--nope'], ['--git', 'push']]) {
      const r = await run(newDir(), BASH, [SCRIPT, ...args])
      expect(r.out.trim(), args.join(' ')).toBe('full')
    }
  }, T)
})

describe('classify-changes.sh --git (임시 저장소)', () => {
  it('push: before..HEAD가 문서만이면 docs, 테스트가 읽는 문서면 docdata, 코드면 full', async () => {
    const { repo, first } = await newRepo()
    put(repo, 'docs/notes.md')
    const docs = await commit(repo, 'docs')
    expect(await classifyGit(repo, 'push', first)).toBe('docs')
    put(repo, 'docs/desktop/safety-rules.md')
    const docdata = await commit(repo, 'docdata')
    expect(await classifyGit(repo, 'push', docs)).toBe('docdata')
    put(repo, 'code.py', 'print(2)\n')
    await commit(repo, 'code')
    expect(await classifyGit(repo, 'push', docdata)).toBe('full')
  }, T)

  it('rename: 코드를 .md로 이름만 바꿔도 옛 경로가 보여 full', async () => {
    const { repo, first } = await newRepo()
    await git(repo, 'mv', 'code.py', 'code.md')
    await commit(repo, 'rename')
    expect(await classifyGit(repo, 'push', first)).toBe('full')
  }, T)

  it('rename: 문서끼리 이름 바꾸기는 docs', async () => {
    const { repo, first } = await newRepo()
    await git(repo, 'mv', 'README.md', 'GUIDE.md')
    await commit(repo, 'rename docs')
    expect(await classifyGit(repo, 'push', first)).toBe('docs')
  }, T)

  it('삭제: 코드 파일을 지우면 full', async () => {
    const { repo, first } = await newRepo()
    await git(repo, 'rm', '-q', 'code.py')
    await commit(repo, 'delete')
    expect(await classifyGit(repo, 'push', first)).toBe('full')
  }, T)

  it('공백·한글 경로를 그대로 받음', async () => {
    const { repo, first } = await newRepo()
    put(repo, 'docs/공백 있는 문서.md')
    const docs = await commit(repo, 'korean doc')
    expect(await classifyGit(repo, 'push', first)).toBe('docs')
    put(repo, '스크립트 폴더/a b.py')
    await commit(repo, 'korean code')
    expect(await classifyGit(repo, 'push', docs)).toBe('full')
  }, T)

  it('pull_request: 머지 ref의 첫 부모와 비교 (base 쪽 코드 변경은 세지 않음)', async () => {
    const { repo } = await newRepo()
    await git(repo, 'checkout', '-q', '-b', 'feature')
    put(repo, 'docs/x.md')
    await commit(repo, 'feature docs')
    await git(repo, 'checkout', '-q', 'main')
    put(repo, 'code.py', 'print(3)\n')
    await commit(repo, 'main code')
    await git(repo, 'merge', '-q', '--no-ff', 'feature', '-m', 'merge')
    expect(await classifyGit(repo, 'pull_request', '')).toBe('docs')
  }, T)

  it('pull_request: PR 쪽에 코드가 있으면 full, 부모가 없으면 full', async () => {
    const { repo } = await newRepo()
    expect(await classifyGit(repo, 'pull_request', '')).toBe('full') // 첫 커밋: HEAD^1 없음
    await git(repo, 'checkout', '-q', '-b', 'feature')
    put(repo, 'code.py', 'print(4)\n')
    await commit(repo, 'feature code')
    await git(repo, 'checkout', '-q', 'main')
    put(repo, 'docs/y.md')
    await commit(repo, 'main docs')
    await git(repo, 'merge', '-q', '--no-ff', 'feature', '-m', 'merge')
    expect(await classifyGit(repo, 'pull_request', '')).toBe('full')
  }, T)

  it('push: before가 0뿐이면 origin/main과의 분기점, origin/main이 없으면 full', async () => {
    const { repo, first } = await newRepo()
    await git(repo, 'checkout', '-q', '-b', 'feature')
    put(repo, 'docs/z.md')
    await commit(repo, 'docs')
    expect(await classifyGit(repo, 'push', ZERO)).toBe('full')
    await git(repo, 'update-ref', 'refs/remotes/origin/main', first)
    expect(await classifyGit(repo, 'push', ZERO)).toBe('docs')
  }, T)

  it('force push: before를 찾을 수 없고 HEAD가 origin/main이면 목록이 비어 full', async () => {
    const { repo } = await newRepo()
    put(repo, 'docs/w.md')
    const head = await commit(repo, 'docs')
    await git(repo, 'update-ref', 'refs/remotes/origin/main', head)
    expect(await classifyGit(repo, 'push', 'a'.repeat(40))).toBe('full')
  }, T)

  it('before에 16진수 밖의 문자가 있으면 쓰지 않음, 모르는 이벤트·저장소 아님도 full', async () => {
    const { repo, first } = await newRepo()
    put(repo, 'docs/v.md')
    await commit(repo, 'docs')
    expect(await classifyGit(repo, 'push', `${first};x`)).toBe('full')
    expect(await classifyGit(repo, 'workflow_dispatch', first)).toBe('full')
    expect(await classifyGit(newDir(), 'push', first)).toBe('full')
  }, T)
})
