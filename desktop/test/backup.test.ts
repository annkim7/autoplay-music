/**
 * S18 적용 전 자동 백업. 모두 임시 폴더(os.tmpdir) 안에서만, 쓰기·지우기는 FsGuard로만.
 * 실제 ~/Library/Application Support·~/scripts는 만들거나 열지 않습니다.
 */
import { existsSync, fchmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BACKUP_KEEP, backupName, backupRoot, BackupStore, selectJazzPlists } from '../src/main/backup'
import type { BackupSnapshot } from '../src/main/backup'
import { allowedWriteRoots, FsGuard } from '../src/main/fsGuard'
import { readLaunchAgentsStrict } from '../src/main/liveLocation'
import { WriteFlow } from '../src/main/writeFlow'
import type { WriteProxy } from '../src/main/writeFlow'
import type { ApiResult, ConfigView, PostView, StatusView } from '../src/shared/schema'
import { EXAMPLE_DATA, tempRoot } from './helpers/sandbox'

const CONFIG: ConfigView = {
  wake_lead_min: '5',
  alarms: EXAMPLE_DATA.alarms.map((a) => ({ ...a, malformed: false })),
  warning: '',
  dirty: false,
  pmset_pending: false,
  launchd_broken: [],
  location: { base: '/sbx/scripts', live: ['/sbx/scripts'], is_live: true },
}
const STATUS: StatusView = { pmset: 'Repeating power events:\n  wakepoweron at 7:55AM every day', agent: 'com.jazzdev.jazz.morning.start\n   {}', log: '비밀일 수 있는 로그' }

function devHomeSetup() {
  const root = tempRoot('autoplay-jazz-bk-')
  const devHome = join(root, '.dev-home')
  const userData = join(devHome, 'userData')
  mkdirSync(userData, { recursive: true })
  const guard = new FsGuard(allowedWriteRoots({ packaged: false, userData, devHome, tmp: tmpdir() }))
  return { root, devHome, userData, guard }
}

const snap = (over: Partial<BackupSnapshot> = {}): BackupSnapshot => ({ mode: 'sandbox', config: CONFIG, status: STATUS, next: { wake_lead_min: 5, alarms: [] }, ...over })

describe('backup (S18)', () => {
  it('creates snapshot before apply', async () => {
    const { devHome, userData, guard } = devHomeSetup()
    const store = new BackupStore({ root: backupRoot({ packaged: false, userData, devHome }), guard })
    const order: string[] = []
    let seenAtApply: string[] = []
    const ok = (v: unknown) => ({ ok: true, value: v }) as ApiResult<never>
    const proxy: WriteProxy = {
      get: (async (op: 'config' | 'status') => (order.push(`get ${op}`), op === 'config' ? ok(CONFIG) : ok(STATUS))) as WriteProxy['get'],
      post: async (op, payload) => {
        order.push(`post ${op}`)
        // 적용 POST가 나가는 시점에 백업 폴더와 파일이 이미 있어야 함
        seenAtApply = store.list()
        expect(JSON.stringify(payload)).not.toContain('confirm_copy')
        return { ok: true, value: { httpStatus: 200, ok: true, messages: ['적용'], errors: [], partial: false, needs_confirm: false } satisfies PostView }
      },
    }
    // 가짜 LaunchAgents(임시 폴더): 지금 이름 예약, jazz.sh를 실행하는 예전 라벨, 관계없는 plist
    const agents = join(devHome, 'Library', 'LaunchAgents')
    mkdirSync(agents, { recursive: true })
    const plistOf = (label: string, args: string[]) =>
      `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>Label</key><string>${label}</string><key>ProgramArguments</key><array>${args.map((a) => `<string>${a}</string>`).join('')}</array></dict></plist>\n`
    const current = plistOf('com.jazzdev.jazz.morning.start', ['/bin/bash', '/sbx/scripts/jazz.sh', 'start', 'morning'])
    const legacy = plistOf('com.user.jazz', ['/bin/bash', '/old/scripts/jazz.sh'])
    writeFileSync(join(agents, 'com.jazzdev.jazz.morning.start.plist'), current)
    writeFileSync(join(agents, 'com.user.jazz.plist'), legacy)
    writeFileSync(join(agents, 'com.example.other.plist'), plistOf('com.example.other', ['/usr/bin/true']))
    const flow = new WriteFlow({
      proxy,
      mode: 'sandbox',
      labelPrefix: 'com.jazzdev.jazz.',
      confirmVanishing: async () => true,
      confirmCopy: async () => false,
      backup: (s) => (order.push('backup'), store.create(s)),
      readLaunchAgents: () => readLaunchAgentsStrict(agents),
    })
    const r = await flow.apply({ ...EXAMPLE_DATA, confirm_copy: { base: '/x', live: ['/y'] } })
    expect(r.ok).toBe(true)
    expect(order).toStrictEqual(['get config', 'get status', 'backup', 'post apply'])
    expect(seenAtApply).toHaveLength(1)
    const dir = r.ok ? r.value.backup : undefined
    expect(dir).toBe(join(userData, 'backups', seenAtApply[0] ?? ''))
    const files = readdirSync(dir ?? '').sort()
    expect(files).toStrictEqual([
      'README.txt',
      'alarms.json',
      'config.json',
      'launchagents',
      'launchagents.json',
      'meta.json',
      'pmset-sched.txt',
      'request.json',
      'status.json',
    ])
    // ADR-0002 8절: jazz plist 원문(지금 이름 + jazz.sh를 실행하는 예전 라벨), 관계없는 plist는 없음
    expect(readdirSync(join(dir ?? '', 'launchagents')).sort()).toStrictEqual(['com.jazzdev.jazz.morning.start.plist', 'com.user.jazz.plist'])
    expect(readFileSync(join(dir ?? '', 'launchagents', 'com.jazzdev.jazz.morning.start.plist'), 'utf8')).toBe(current)
    expect(readFileSync(join(dir ?? '', 'launchagents', 'com.user.jazz.plist'), 'utf8')).toBe(legacy)
    expect(JSON.parse(readFileSync(join(dir ?? '', 'launchagents.json'), 'utf8'))).toStrictEqual([
      { file: 'com.jazzdev.jazz.morning.start.plist', label: 'com.jazzdev.jazz.morning.start', reason: 'prefix', bytes: Buffer.byteLength(current) },
      { file: 'com.user.jazz.plist', label: 'com.user.jazz', reason: 'jazz-sh', bytes: Buffer.byteLength(legacy) },
    ])
    // pmset -g sched 출력(서버 /api/status의 pmset)
    expect(readFileSync(join(dir ?? '', 'pmset-sched.txt'), 'utf8')).toBe(`${STATUS.pmset}\n`)
    // 복구용 alarms.json: API로 받은 값(서버 alarms.json 모양)
    const restored = JSON.parse(readFileSync(join(dir ?? '', 'alarms.json'), 'utf8')) as { wake_lead_min: number; alarms: unknown[] }
    expect(restored).toStrictEqual({ wake_lead_min: 5, alarms: EXAMPLE_DATA.alarms })
    // 새 설정(request.json)에 confirm_copy 없음, status.json에 로그 없음
    expect(readFileSync(join(dir ?? '', 'request.json'), 'utf8')).not.toContain('confirm_copy')
    expect(JSON.parse(readFileSync(join(dir ?? '', 'request.json'), 'utf8'))).toStrictEqual(EXAMPLE_DATA)
    expect(readFileSync(join(dir ?? '', 'status.json'), 'utf8')).not.toContain('로그')
    // 복구는 안내만: launchctl을 실행하라는 문구가 아니라 앱에서 다시 적용
    const readme = readFileSync(join(dir ?? '', 'README.txt'), 'utf8')
    expect(readme).toContain('launchctl을 직접 실행하지 않습니다')
    expect(JSON.parse(readFileSync(join(dir ?? '', 'meta.json'), 'utf8'))).toMatchObject({
      mode: 'sandbox',
      op: 'apply',
      location: CONFIG.location,
      contents: { launchAgents: { collected: true, count: 2 }, pmset: { source: expect.stringContaining('pmset -g sched') as string } },
    })
  })

  it('selectJazzPlists: 지금 접두사 라벨·jazz.sh 실행(예전 라벨)·읽지 못했지만 jazz 표식이 있는 plist만', () => {
    const enc = (s: string) => new TextEncoder().encode(s)
    const pl = (label: string, args: string[]) =>
      enc(`<?xml version="1.0"?><plist version="1.0"><dict><key>Label</key><string>${label}</string><key>ProgramArguments</key><array>${args.map((a) => `<string>${a}</string>`).join('')}</array></dict></plist>`)
    const picked = selectJazzPlists(
      [
        { name: 'com.jazzdev.jazz.a.start.plist', data: pl('com.jazzdev.jazz.a.start', ['/bin/true']) }, // 접두사
        { name: 'legacy.plist', data: pl('com.user.jazz', ['/bin/bash', '~/scripts/jazz.sh']) }, // jazz.sh 이름
        { name: 'other.plist', data: pl('com.example.other', ['/bin/bash', '/x/notjazz.sh']) }, // 관계없음
        { name: 'com.jazzdev.jazz.b.start.plist', data: enc('<plist><dict><key>Label') }, // 깨짐 + 접두사 이름
        { name: 'bin.plist', data: enc('bplist00....jazz.sh....') }, // 바이너리 + jazz.sh
        { name: 'bin-other.plist', data: enc('bplist00....other....') }, // 바이너리 관계없음
        { name: 'nolabel.plist', data: enc('<?xml version="1.0"?><plist version="1.0"><dict><key>Program</key><string>/s/jazz.sh</string></dict></plist>') },
      ],
      'com.jazzdev.jazz.',
    )
    expect(picked.map((p) => [p.file.name, p.reason, p.label])).toStrictEqual([
      ['bin.plist', 'unreadable', undefined],
      ['com.jazzdev.jazz.a.start.plist', 'prefix', 'com.jazzdev.jazz.a.start'],
      ['com.jazzdev.jazz.b.start.plist', 'unreadable', undefined],
      ['legacy.plist', 'jazz-sh', 'com.user.jazz'],
      ['nolabel.plist', 'jazz-sh', undefined],
    ])
  })

  // 권한(chmod 000)에 기대지 않음: root로 돌아도 결정적이도록 끊어진 링크·폴더·큰 파일로 실패를 만듦
  it('readLaunchAgentsStrict: 폴더 없음은 빈 목록, 읽지 못한 plist·일반 파일 아님·너무 큰 plist는 예외(백업 fail-closed)', () => {
    const root = tempRoot('autoplay-jazz-bk-strict-')
    expect(readLaunchAgentsStrict(join(root, 'none'))).toStrictEqual([])
    const dir = join(root, 'LaunchAgents')
    mkdirSync(dir)
    writeFileSync(join(dir, 'a.plist'), 'x')
    writeFileSync(join(dir, 'note.txt'), 'not a plist')
    expect(readLaunchAgentsStrict(dir).map((f) => f.name)).toStrictEqual(['a.plist'])
    const message = (): string => {
      try {
        readLaunchAgentsStrict(dir)
      } catch (e) {
        return (e as Error).message
      }
      return ''
    }
    // 1MB 초과: 읽기 전에 stat 크기로 거부
    writeFileSync(join(dir, 'big.plist'), Buffer.alloc(1024 * 1024 + 1))
    expect(message()).toMatch(/너무 큽니다: big\.plist/)
    rmSync(join(dir, 'big.plist'))
    // 일반 파일이 아님: 읽기(EISDIR) 전에 stat 종류로 거부
    mkdirSync(join(dir, 'folder.plist'))
    expect(message()).toMatch(/일반 파일이 아닙니다: folder\.plist/)
    rmSync(join(dir, 'folder.plist'), { recursive: true })
    // 읽지 못함: 끊어진 링크(대상 없음)
    symlinkSync(join(root, 'missing-target'), join(dir, 'dangling.plist'))
    expect(message()).toMatch(/읽지 못했습니다: dangling\.plist \(ENOENT\)/)
    // 오류 문구에 폴더 전체 경로를 넣지 않음(파일 이름·오류 코드만)
    expect(message()).not.toContain(root)
  })

  it('readLaunchAgentsStrict confineTo(sandbox): 링크 plist·링크 폴더는 대상과 상관없이 읽지 않음, live(옵션 없음)는 링크를 따라감', () => {
    const root = tempRoot('autoplay-jazz-bk-confine-')
    const devHome = join(root, 'dev-home')
    const agents = join(devHome, 'Library', 'LaunchAgents')
    const outside = join(root, 'outside') // "실제 계정 쪽"을 흉내 내는 다른 임시 폴더
    mkdirSync(agents, { recursive: true })
    mkdirSync(outside)
    writeFileSync(join(outside, 'com.someone.jazz.morning.start.plist'), 'outside-content')
    writeFileSync(join(agents, 'com.jazzdev.jazz.a.start.plist'), 'inside')
    const opts = { confineTo: devHome }
    expect(readLaunchAgentsStrict(agents, opts).map((f) => f.name)).toStrictEqual(['com.jazzdev.jazz.a.start.plist'])
    // Library가 아직 없으면 예약 없음
    expect(readLaunchAgentsStrict(join(root, 'empty-home', 'Library', 'LaunchAgents'), { confineTo: join(root, 'empty-home') })).toStrictEqual([])

    // ① plist 링크: sandbox는 예외(밖을 가리키든), live는 따라가 읽음
    symlinkSync(join(outside, 'com.someone.jazz.morning.start.plist'), join(agents, 'z-link.plist'))
    expect(() => readLaunchAgentsStrict(agents, opts)).toThrow(/링크라 읽지 않았습니다 \(sandbox\): z-link\.plist/)
    expect(new TextDecoder().decode(readLaunchAgentsStrict(agents).find((f) => f.name === 'z-link.plist')?.data)).toBe('outside-content')
    // 대상이 없는 링크도 "링크"로 거부(대상을 stat하지 않으므로 ENOENT가 아님)
    rmSync(join(agents, 'z-link.plist'))
    symlinkSync(join(outside, 'nope.plist'), join(agents, 'z-link.plist'))
    expect(() => readLaunchAgentsStrict(agents, opts)).toThrow(/링크라 읽지 않았습니다/)
    rmSync(join(agents, 'z-link.plist'))

    // ② LaunchAgents 폴더 자체가 밖을 가리키는 링크: 목록도 읽지 않음
    const devHome2 = join(root, 'dev-home2')
    mkdirSync(join(devHome2, 'Library'), { recursive: true })
    symlinkSync(outside, join(devHome2, 'Library', 'LaunchAgents'))
    expect(() => readLaunchAgentsStrict(join(devHome2, 'Library', 'LaunchAgents'), { confineTo: devHome2 })).toThrow(/경로에 링크가 있어/)

    // ③ 폴더가 confineTo 밖(문자열)
    expect(() => readLaunchAgentsStrict(outside, opts)).toThrow(/허용된 폴더 밖/)
  })

  it('keeps 20', () => {
    const { devHome, userData, guard } = devHomeSetup()
    const root = backupRoot({ packaged: false, userData, devHome })
    let t = new Date(2026, 11, 8, 9, 0, 0, 0).getTime()
    const store = new BackupStore({ root, guard, now: () => new Date(t) })
    // 이름 규칙에 맞지 않는 폴더와, 이름은 맞지만 링크인 것은 지우지 않음(링크를 따라가지 않음)
    mkdirSync(root, { recursive: true })
    mkdirSync(join(root, 'notes'))
    const outside = tempRoot('autoplay-jazz-bk-outside-')
    writeFileSync(join(outside, 'keep.txt'), 'x')
    symlinkSync(outside, join(root, '20000101-000000-000'))
    const made: string[] = []
    for (let i = 0; i < BACKUP_KEEP + 3; i++) {
      made.push(store.create(snap()))
      t += 1000
    }
    expect(BACKUP_KEEP).toBe(20)
    const left = store.list()
    expect(left).toHaveLength(20)
    expect(left).toStrictEqual(made.slice(3).map((d) => d.slice(root.length + 1)))
    for (const d of made.slice(0, 3)) expect(existsSync(d)).toBe(false)
    expect(existsSync(join(root, 'notes'))).toBe(true)
    expect(lstatSync(join(root, '20000101-000000-000')).isSymbolicLink()).toBe(true)
    expect(existsSync(join(outside, 'keep.txt'))).toBe(true)
    // 같은 밀리초에 두 번: 접미사로 구분
    const a = store.create(snap())
    const b = store.create(snap())
    expect(b).toBe(`${a}-2`)
    expect(store.list()).toHaveLength(20)
  })

  it('sandbox backups stay under dev-home', () => {
    const { devHome, userData, guard } = devHomeSetup()
    const root = backupRoot({ packaged: false, userData, devHome })
    expect(root.startsWith(`${devHome}/`)).toBe(true)
    const dir = new BackupStore({ root, guard }).create(snap())
    expect(dir.startsWith(`${devHome}/userData/backups/`)).toBe(true)
    // 패키징 전인데 userData가 dev-home 밖(실제 Application Support 같은 곳)이면 루트를 만들지 않음
    expect(() => backupRoot({ packaged: false, userData: '/Users/someone/Library/Application Support/Autoplay Jazz', devHome })).toThrow(/dev-home/)
    expect(() => backupRoot({ packaged: false, userData })).toThrow(/devHome/)
    // 패키징 뒤에는 userData/backups
    expect(backupRoot({ packaged: true, userData: '/u/Library/Application Support/Autoplay Jazz' })).toBe('/u/Library/Application Support/Autoplay Jazz/backups')
    // FsGuard가 허용 루트 밖 백업을 거부(루트를 잘못 줘도 쓰지 않음)
    const elsewhere = tempRoot('autoplay-jazz-bk-else-')
    const strict = new FsGuard(allowedWriteRoots({ packaged: false, userData, devHome, tmp: join(devHome, 'tmp-only') }))
    expect(() => new BackupStore({ root: join(elsewhere, 'backups'), guard: strict }).create(snap())).toThrow(/허용 루트 밖/)
    expect(existsSync(join(elsewhere, 'backups'))).toBe(false)
  })

  it('쓰다 실패하면 만들던 폴더를 지우고 예외 (적용 흐름은 이때 적용하지 않음)', () => {
    const { devHome, userData, guard } = devHomeSetup()
    const root = backupRoot({ packaged: false, userData, devHome })
    let n = 0
    const flaky = {
      mkdir: (p: string, o?: { mode?: number }) => guard.mkdir(p, o),
      removeTree: (p: string) => guard.removeTree(p),
      writeFile: (p: string, d: string | Uint8Array, o?: { mode?: number }) => {
        if (++n === 3) throw new Error('디스크 가득 참')
        guard.writeFile(p, d, o)
      },
    }
    const store = new BackupStore({ root, guard: flaky })
    expect(() => store.create(snap())).toThrow(/디스크/)
    expect(store.list()).toStrictEqual([])
  })

  it('remove: 이 루트 바로 아래의 백업 폴더 하나만 지움 (409 취소용), 루트·다른 위치·이름 규칙 밖·링크는 거부', () => {
    const { devHome, userData, guard } = devHomeSetup()
    const root = backupRoot({ packaged: false, userData, devHome })
    let t = new Date(2026, 11, 8, 20, 0, 0, 0).getTime()
    const store = new BackupStore({ root, guard, now: () => new Date(t) })
    const keep = store.create(snap())
    t += 1000
    const drop = store.create(snap())
    mkdirSync(join(root, 'notes'))
    const outside = tempRoot('autoplay-jazz-bk-rm-outside-')
    writeFileSync(join(outside, 'keep.txt'), 'x')
    symlinkSync(outside, join(root, '20000101-000000-000'))

    expect(() => store.remove(root)).toThrow()
    expect(() => store.remove(join(root, 'notes'))).toThrow(/백업 폴더만/)
    expect(() => store.remove(join(userData, '20261208-200000-000'))).toThrow(/백업 폴더만/)
    expect(() => store.remove(`${drop}/x/..`)).toThrow(/\.\./)
    expect(existsSync(drop)).toBe(true)
    expect(() => store.remove(join(root, '20000101-000000-000'))).toThrow(/S20/)
    expect(existsSync(join(outside, 'keep.txt'))).toBe(true)

    store.remove(drop)
    expect(existsSync(drop)).toBe(false)
    expect(existsSync(keep)).toBe(true)
    expect(existsSync(join(root, 'notes'))).toBe(true)
  })

  it('권한: umask 0에서도 루트·백업 폴더·launchagents/는 0700, 모든 파일 0600 / 옛 0755 루트는 0700으로 / 조상·이전 백업은 그대로', () => {
    const { devHome, userData, guard } = devHomeSetup()
    const root = backupRoot({ packaged: false, userData, devHome })
    const old = process.umask(0o000)
    try {
      // 옛 루트(0755)와 그 안의 이전 백업 폴더(0755)가 이미 있음
      mkdirSync(root, { mode: 0o755 })
      mkdirSync(join(root, '20260101-000000-000'), { mode: 0o755 })
      const ancestorMode = statSync(userData).mode & 0o777
      const devHomeMode = statSync(devHome).mode & 0o777
      const store = new BackupStore({ root, guard, now: () => new Date(2026, 11, 8, 21, 0, 0, 0) })
      const plist = { name: 'com.jazzdev.jazz.a.start.plist', data: new TextEncoder().encode('<plist/>') }
      const dir = store.create(snap({ launchAgents: [{ file: plist, label: 'com.jazzdev.jazz.a.start', reason: 'prefix' }] }))
      const mode = (p: string): number => statSync(p).mode & 0o777
      expect(mode(root)).toBe(0o700)
      expect(mode(dir)).toBe(0o700)
      expect(mode(join(dir, 'launchagents'))).toBe(0o700)
      const files = [...(readdirSync(dir, { recursive: true }) as string[])].map((f) => join(dir, f)).filter((p) => statSync(p).isFile())
      expect(files.map((p) => p.slice(dir.length + 1)).sort()).toStrictEqual([
        'README.txt',
        'alarms.json',
        'config.json',
        'launchagents.json',
        'launchagents/com.jazzdev.jazz.a.start.plist',
        'meta.json',
        'pmset-sched.txt',
        'request.json',
        'status.json',
      ])
      for (const p of files) expect(mode(p), p).toBe(0o600)
      // 조상(userData·dev-home) 권한은 그대로, 이전 백업 폴더도 다시 바꾸지 않음(루트 0700이 막음)
      expect(mode(userData)).toBe(ancestorMode)
      expect(mode(devHome)).toBe(devHomeMode)
      expect(mode(join(root, '20260101-000000-000'))).toBe(0o755)
      expect(readFileSync(join(dir, 'README.txt'), 'utf8')).toContain('0700')
    } finally {
      process.umask(old)
    }
  })

  it('권한 바꾸기(chmod) 실패 → 만들던 폴더 정리 후 예외(S18 fail-closed), 루트 chmod 실패면 폴더도 만들지 않음', () => {
    const { devHome, userData, guard } = devHomeSetup()
    const root = backupRoot({ packaged: false, userData, devHome })
    // 파일 0600 적용이 실패하는 경우(FsGuard.writeFile이 mode 적용 중 실패한 것과 같음)
    const failingFileMode = {
      mkdir: (p: string, o?: { mode?: number }) => guard.mkdir(p, o),
      removeTree: (p: string) => guard.removeTree(p),
      writeFile: (p: string, d: string | Uint8Array, o?: { mode?: number }) => {
        if (p.endsWith('meta.json')) throw new Error('EPERM: chmod')
        guard.writeFile(p, d, o)
      },
    }
    const store = new BackupStore({ root, guard: failingFileMode })
    expect(() => store.create(snap())).toThrow(/EPERM/)
    expect(store.list()).toStrictEqual([])
    expect(existsSync(root)).toBe(true) // 루트는 남음(다음 백업이 씀)
    // 루트 0700 적용 실패: 백업 폴더를 만들기 전에 예외
    let dirs = 0
    const failingRoot = {
      mkdir: (p: string, o?: { mode?: number }) => {
        if (p === root) throw new Error('EPERM: chmod root')
        dirs++
        guard.mkdir(p, o)
      },
      removeTree: (p: string) => guard.removeTree(p),
      writeFile: (p: string, d: string | Uint8Array, o?: { mode?: number }) => guard.writeFile(p, d, o),
    }
    expect(() => new BackupStore({ root, guard: failingRoot }).create(snap())).toThrow(/chmod root/)
    expect(dirs).toBe(0)
    expect(store.list()).toStrictEqual([])
  })

  it('실제 FsGuard에 fchmod 실패 주입: 백업 폴더 권한 실패·첫 파일 권한 실패 모두 루트 안에 아무것도 남지 않음 (리뷰 1)', () => {
    const { devHome, userData } = devHomeSetup()
    const root = backupRoot({ packaged: false, userData, devHome })
    const roots = allowedWriteRoots({ packaged: false, userData, devHome, tmp: tmpdir() })
    // n번째 fchmod에서 실패: 1 = 루트, 2 = 백업 폴더(mkdir 안), 3 = 첫 파일(alarms.json)
    const failingAt = (n: number) => {
      let calls = 0
      return new FsGuard(roots, {
        fchmod: (fd, mode) => {
          if (++calls === n) throw new Error(`EPERM: fchmod #${n}`)
          fchmodSync(fd, mode)
        },
      })
    }
    expect(() => new BackupStore({ root, guard: failingAt(2) }).create(snap())).toThrow(/#2/)
    expect(readdirSync(root)).toStrictEqual([]) // mkdir이 방금 만든 빈 폴더를 스스로 지움
    expect(() => new BackupStore({ root, guard: failingAt(3) }).create(snap())).toThrow(/#3/)
    expect(readdirSync(root)).toStrictEqual([]) // create의 정리 경로(removeTree)
    // 이전 백업은 건드리지 않음
    const ok = new BackupStore({ root, guard: failingAt(0), now: () => new Date(2026, 0, 1) }).create(snap())
    expect(() => new BackupStore({ root, guard: failingAt(2) }).create(snap())).toThrow(/#2/)
    expect(readdirSync(root)).toStrictEqual([ok.slice(root.length + 1)])
  })

  it('backupName: 정렬 가능한 YYYYMMDD-HHMMSS-mmm', () => {
    expect(backupName(new Date(2026, 0, 2, 3, 4, 5, 6))).toBe('20260102-030405-006')
  })
})
