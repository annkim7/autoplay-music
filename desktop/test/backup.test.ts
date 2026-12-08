/**
 * S18 적용 전 자동 백업. 모두 임시 폴더(os.tmpdir) 안에서만, 쓰기·지우기는 FsGuard로만.
 * 실제 ~/Library/Application Support·~/scripts는 만들거나 열지 않습니다.
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BACKUP_KEEP, backupName, backupRoot, BackupStore } from '../src/main/backup'
import type { BackupSnapshot } from '../src/main/backup'
import { allowedWriteRoots, FsGuard } from '../src/main/fsGuard'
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
    const flow = new WriteFlow({
      proxy,
      mode: 'sandbox',
      labelPrefix: 'com.jazzdev.jazz.',
      confirmVanishing: async () => true,
      confirmCopy: async () => false,
      backup: (s) => (order.push('backup'), store.create(s)),
    })
    const r = await flow.apply({ ...EXAMPLE_DATA, confirm_copy: { base: '/x', live: ['/y'] } })
    expect(r.ok).toBe(true)
    expect(order).toStrictEqual(['get config', 'get status', 'backup', 'post apply'])
    expect(seenAtApply).toHaveLength(1)
    const dir = r.ok ? r.value.backup : undefined
    expect(dir).toBe(join(userData, 'backups', seenAtApply[0] ?? ''))
    const files = readdirSync(dir ?? '').sort()
    expect(files).toStrictEqual(['README.txt', 'alarms.json', 'config.json', 'meta.json', 'request.json', 'status.json'])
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
    expect(JSON.parse(readFileSync(join(dir ?? '', 'meta.json'), 'utf8'))).toMatchObject({ mode: 'sandbox', op: 'apply', location: CONFIG.location })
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
      mkdir: (p: string) => guard.mkdir(p),
      removeTree: (p: string) => guard.removeTree(p),
      writeFile: (p: string, d: string | Uint8Array) => {
        if (++n === 3) throw new Error('디스크 가득 참')
        guard.writeFile(p, d)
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

  it('backupName: 정렬 가능한 YYYYMMDD-HHMMSS-mmm', () => {
    expect(backupName(new Date(2026, 0, 2, 3, 4, 5, 6))).toBe('20260102-030405-006')
  })
})
