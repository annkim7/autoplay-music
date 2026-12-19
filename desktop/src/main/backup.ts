/**
 * 적용 전 자동 백업 (안전 규칙 S18, decisions.md Q8 기본안).
 *
 * - 위치: `<userData>/backups/<시각>/`. 패키징 뒤 userData는 `~/Library/Application Support/Autoplay Jazz/`,
 *   **패키징 전에는 `desktop/.dev-home/userData`**(index.ts가 `app.setPath`로 분리)라 sandbox 백업이 실제 백업
 *   폴더에 섞이지 않습니다. `backupRoot()`가 패키징 전 userData가 dev-home 아래인지 다시 확인합니다.
 * - 내용(ADR-0002 8절): 설정·상태는 **사이드카 API로 받은 값만** 씁니다(S20: 앱은 `~/scripts` 파일을 직접 읽어
 *   복사하지도 쓰지도 않음). `alarms.json`(복구용 모양), `config.json`, `status.json`(로그 제외), `request.json`,
 *   `pmset-sched.txt`(`/api/status`의 pmset = 서버의 `pmset -g sched` 출력), `launchagents/`(jazz plist **원문 바이트**,
 *   main이 HOME의 LaunchAgents를 읽기 전용으로 읽음: sandbox는 `.dev-home`, live는 실제 계정) + `launchagents.json`,
 *   `meta.json`, `README.txt`(복구 안내). 마스킹은 하지 않습니다(남경 님 결정 사항).
 * - 쓰기와 지우기는 모두 `FsGuard`로만 합니다. 보관 개수(20개)를 넘으면 이름 규칙에 맞는 오래된 폴더부터 지웁니다.
 * - 복구는 **안내만** 합니다. 앱이 `launchctl`을 직접 실행하지 않습니다.
 * - 실패하면 예외를 던집니다. 적용 흐름은 이때 적용하지 않습니다(fail-closed, writeFlow.ts).
 * - electron을 import하지 않습니다.
 */
import { lstatSync, readdirSync } from 'node:fs'
import { posix } from 'node:path'
import type { AppMode, ConfigView, SettingsInput, StatusView } from '../shared/schema'
import type { FsGuard } from './fsGuard'
import { jazzShArgs, parsePlistXml } from './liveLocation'
import type { PlistFile } from './liveLocation'

export const BACKUP_KEEP = 20
/**
 * 권한(2026-12-08 결정): 백업 루트·백업 폴더·`launchagents/`는 0700, 그 안의 파일은 모두 0600.
 * 홈 경로·계정 이름·plist 원문이 들어 있으므로 같은 Mac의 다른 계정이 읽지 못하게 합니다. 마스킹은 하지 않습니다
 * (나중에 "내보내기" 기능을 만들 때 결정). 만들 때 mode + 명시적 chmod(FsGuard)로 umask와 상관없이 이 값이 됩니다.
 * 루트의 **조상**(userData 등) 권한은 건드리지 않습니다. 이미 있는 이전 백업 폴더도 다시 바꾸지 않습니다(루트 0700이
 * 다른 계정의 접근을 막음).
 */
export const BACKUP_DIR_MODE = 0o700
export const BACKUP_FILE_MODE = 0o600
/** `YYYYMMDD-HHMMSS-mmm` 또는 같은 밀리초에 겹치면 `-2`, `-3`… */
export const BACKUP_NAME_RE = /^\d{8}-\d{6}-\d{3}(?:-\d{1,3})?$/

function within(root: string, p: string): boolean {
  return p === root || p.startsWith(root.endsWith('/') ? root : `${root}/`)
}

/**
 * 백업 루트. 패키징 전에는 userData가 dev-home 아래가 아니면 예외(S18: sandbox 백업이 실제 백업 폴더에 섞이지 않게).
 */
export function backupRoot(input: { packaged: boolean; userData: string; devHome?: string }): string {
  if (!posix.isAbsolute(input.userData)) throw new Error('userData는 절대경로여야 합니다')
  const userData = posix.normalize(input.userData)
  if (!input.packaged) {
    if (!input.devHome) throw new Error('패키징 전에는 devHome이 필요합니다 (S18)')
    if (!within(posix.normalize(input.devHome), userData)) throw new Error('패키징 전 백업은 .dev-home 아래에만 둡니다 (S18)')
  }
  return posix.join(userData, 'backups')
}

/** 백업에 담을 plist 하나와 담은 이유 */
export interface SelectedPlist {
  readonly file: PlistFile
  readonly label?: string
  /**
   * - prefix: Label이 지금 접두사(`com.<user>.jazz.`)로 시작
   * - jazz-sh: 이름이 `jazz.sh`인 인자를 실행(예전 라벨 포함, `live_dirs()`와 같은 이름 규칙)
   * - unreadable: 읽지 못한(바이너리·깨진) plist인데 파일 이름이 접두사로 시작하거나 원문에 `jazz.sh`가 있음
   */
  readonly reason: 'prefix' | 'jazz-sh' | 'unreadable'
}

const PLIST_NAME_RE = /^[^/\0]{1,255}\.plist$/

function plistLabel(text: string): string | undefined {
  try {
    const pl = parsePlistXml(text)
    if (typeof pl === 'object' && pl !== null && !Array.isArray(pl) && typeof pl['Label'] === 'string') return pl['Label']
  } catch {
    // 아래에서 unreadable로 판정
  }
  return undefined
}

/**
 * ADR-0002 8절 "jazz plist 전부(`com.<user>.jazz.*`와 `jazz.sh`를 실행하는 예전 라벨)" 고르기 (순수 함수).
 * `jazz.sh`는 이름만 봅니다(`live_dirs()` 규칙, `runs_our_script`보다 넓음): 파일시스템을 보지 않고, 백업은 빠뜨리는
 * 것보다 더 담는 쪽이 안전하기 때문입니다. 관계없는 plist는 담지 않습니다.
 */
export function selectJazzPlists(files: readonly PlistFile[], prefix: string): SelectedPlist[] {
  const out: SelectedPlist[] = []
  for (const f of [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    if (!PLIST_NAME_RE.test(f.name)) continue
    const text = new TextDecoder('utf-8', { fatal: false }).decode(f.data)
    const binary = text.startsWith('bplist')
    const label = binary ? undefined : plistLabel(text)
    if (label !== undefined) {
      if (label.startsWith(prefix)) out.push({ file: f, label, reason: 'prefix' })
      else if ((jazzShArgs(text) ?? []).length > 0) out.push({ file: f, label, reason: 'jazz-sh' })
      continue
    }
    const args = binary ? undefined : jazzShArgs(text)
    if (args !== undefined && args.length > 0) out.push({ file: f, reason: 'jazz-sh' })
    else if (args === undefined && (f.name.startsWith(prefix) || text.includes('jazz.sh'))) out.push({ file: f, reason: 'unreadable' })
  }
  return out
}

export interface BackupSnapshot {
  readonly mode: AppMode
  /** 적용 직전 GET /api/config */
  readonly config: ConfigView
  /** 적용 직전 GET /api/status (로그는 담지 않음). `pmset`은 서버의 `pmset -g sched` 출력 */
  readonly status: StatusView
  /** 이번에 적용할 설정(main이 검증한 값, confirm_copy 없음) */
  readonly next: SettingsInput
  /** 적용 직전 jazz plist 원문(`selectJazzPlists`). undefined면 수집하지 않음(meta에 기록) */
  readonly launchAgents?: readonly SelectedPlist[]
}

const pad = (n: number, w = 2): string => String(n).padStart(w, '0')

export function backupName(d: Date): string {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${pad(d.getMilliseconds(), 3)}`
}

/** 복구용 모양: 서버의 `alarms.json`과 같은 키만(읽을 수 없던 항목은 뺌) */
function restorable(c: ConfigView): object {
  const lead = Number(c.wake_lead_min)
  return {
    wake_lead_min: Number.isInteger(lead) ? lead : c.wake_lead_min,
    alarms: c.alarms
      .filter((a) => !a.malformed)
      .map((a) => ({ id: a.id, name: a.name, enabled: a.enabled, start: a.start, end: a.end, days: a.days, query: a.query, volume: a.volume, wake: a.wake })),
  }
}

const README = (when: string): string =>
  [
    `Autoplay Jazz — 적용 전 자동 백업 (${when})`,
    '',
    '이 폴더는 "적용"(v5.0의 "저장하고 적용"과 같은 버튼) 직전에 설정 서버(API)에서 받은 값입니다. 실제 설치 폴더의 파일을 복사한 것이 아닙니다.',
    '',
    '- alarms.json : 적용 전에 저장돼 있던 설정 (복구할 때 이 값을 기준으로)',
    '- config.json : 적용 전 설정 화면이 본 전체 응답 (dirty·pmset·설치 위치 포함)',
    '- status.json : 적용 전에 등록돼 있던 알람 예약과 Mac 깨우기(pmset) 상태',
    '- request.json: 이번에 적용하려던 새 설정',
    '- pmset-sched.txt  : 적용 전 "pmset -g sched" 출력',
    '- launchagents/    : 적용 전 jazz 알람 예약 plist 원문(지금 이름의 예약과 jazz.sh를 실행하는 예전 이름의 예약)',
    '- launchagents.json: 위 plist 목록(파일 이름·라벨·담은 이유·크기)',
    '- meta.json   : 시각·모드·설치 위치·담은 항목',
    '',
    '주의: plist와 설정에는 홈 폴더 경로·계정 이름·알람 검색어가 들어 있습니다(가리지 않은 원문). 다른 사람과 공유하지 마세요.',
    '권한: 이 폴더와 launchagents/는 0700, 파일은 0600(이 계정만 읽기)입니다.',
    '',
    '되돌리는 방법 (안내만 합니다. 앱은 launchctl을 직접 실행하지 않습니다):',
    '1. 앱의 설정 화면(포스터와 오른쪽 설정 패널)에서 alarms.json의 알람 값대로 고칩니다.',
    '2. "적용"을 누릅니다. 이때 새 자동 백업이 하나 더 생깁니다.',
    '3. 예약이 맞는지는 설정 패널의 "상태 · 실제 예약"에서 확인합니다.',
    '',
  ].join('\n')

export interface BackupStoreOptions {
  readonly root: string
  readonly guard: Pick<FsGuard, 'mkdir' | 'writeFile' | 'removeTree'> // mode 인자를 함께 넘김(FsGuard가 mode + chmod)
  readonly now?: () => Date
  readonly keep?: number
  readonly log?: (s: string) => void
}

export class BackupStore {
  readonly #root: string
  readonly #guard: BackupStoreOptions['guard']
  readonly #now: () => Date
  readonly #keep: number
  readonly #log: (s: string) => void

  constructor(opts: BackupStoreOptions) {
    if (!posix.isAbsolute(opts.root)) throw new Error('백업 루트는 절대경로여야 합니다')
    this.#root = posix.normalize(opts.root)
    this.#guard = opts.guard
    this.#now = opts.now ?? (() => new Date())
    this.#keep = opts.keep ?? BACKUP_KEEP
    this.#log = opts.log ?? ((s) => console.error(s))
  }

  get root(): string {
    return this.#root
  }

  /** 이름 규칙에 맞는 백업 폴더 이름(오래된 것부터). 링크·파일은 빼고, 루트가 없으면 빈 배열 */
  list(): string[] {
    let names: string[]
    try {
      names = readdirSync(this.#root)
    } catch {
      return []
    }
    return names
      .filter((n) => BACKUP_NAME_RE.test(n))
      .filter((n) => {
        try {
          const st = lstatSync(posix.join(this.#root, n))
          return st.isDirectory() && !st.isSymbolicLink()
        } catch {
          return false
        }
      })
      .sort()
  }

  /**
   * 스냅샷 폴더를 만들고 경로를 돌려줍니다. 쓰다 실패하면 만들던 폴더를 지우고(가능하면) 예외를 다시 던집니다.
   * 만든 뒤 보관 개수를 넘으면 오래된 것부터 지웁니다(정리 실패는 백업 실패가 아님: 로그만).
   */
  create(s: BackupSnapshot): string {
    const at = this.#now()
    const base = backupName(at)
    const existing = new Set(this.list())
    let name = base
    for (let i = 2; existing.has(name) || this.#exists(name); i++) {
      if (i > 999) throw new Error('백업 폴더 이름을 정하지 못했습니다')
      name = `${base}-${i}`
    }
    const dir = posix.join(this.#root, name)
    const file = { mode: BACKUP_FILE_MODE }
    const folder = { mode: BACKUP_DIR_MODE }
    // 루트: 없으면 0700으로 만들고(조상은 기본 권한, 건드리지 않음), 이미 있으면(옛 0755 등) 0700으로 낮춤.
    // 실패하면 백업 실패(아직 만든 백업 폴더가 없으므로 정리할 것 없음).
    this.#guard.mkdir(this.#root, folder)
    let created = false
    try {
      // mkdir 안의 권한 적용이 실패하면 FsGuard가 방금 만든 빈 폴더를 스스로 지우고 예외(리뷰 1) → 여기 created는 false로 남음
      this.#guard.mkdir(dir, folder)
      created = true
      const j = (v: unknown): string => `${JSON.stringify(v, null, 2)}\n`
      this.#guard.writeFile(posix.join(dir, 'alarms.json'), j(restorable(s.config)), file)
      this.#guard.writeFile(posix.join(dir, 'config.json'), j(s.config), file)
      this.#guard.writeFile(posix.join(dir, 'status.json'), j({ pmset: s.status.pmset, agent: s.status.agent }), file)
      this.#guard.writeFile(posix.join(dir, 'request.json'), j(s.next), file)
      // pmset -g sched 출력(서버 /api/status의 pmset, 앞뒤 공백 제거·비어 있으면 "(예약 없음)")
      this.#guard.writeFile(posix.join(dir, 'pmset-sched.txt'), `${s.status.pmset}\n`, file)
      // jazz plist 원문 바이트 그대로 + 목록
      if (s.launchAgents) {
        const la = posix.join(dir, 'launchagents')
        this.#guard.mkdir(la, folder)
        for (const p of s.launchAgents) {
          if (!PLIST_NAME_RE.test(p.file.name) || p.file.name === '..' || p.file.name.startsWith('.')) {
            throw new Error('plist 파일 이름이 올바르지 않아 백업하지 않았습니다')
          }
          this.#guard.writeFile(posix.join(la, p.file.name), p.file.data, file)
        }
        this.#guard.writeFile(
          posix.join(dir, 'launchagents.json'),
          j(s.launchAgents.map((p) => ({ file: p.file.name, ...(p.label === undefined ? {} : { label: p.label }), reason: p.reason, bytes: p.file.data.length }))),
          file,
        )
      }
      this.#guard.writeFile(
        posix.join(dir, 'meta.json'),
        j({
          createdAt: at.toISOString(),
          mode: s.mode,
          op: 'apply',
          location: s.config.location,
          contents: {
            launchAgents: s.launchAgents ? { collected: true, count: s.launchAgents.length } : { collected: false },
            pmset: { source: 'GET /api/status pmset (pmset -g sched)' },
          },
        }),
        file,
      )
      this.#guard.writeFile(posix.join(dir, 'README.txt'), README(at.toISOString()), file)
    } catch (e) {
      // 쓰기·권한(chmod) 실패 모두 같은 정리 경로: 이번에 만든 폴더만 지우고 백업 실패(S18 fail-closed)
      if (created) {
        try {
          this.#guard.removeTree(dir)
        } catch {
          // 지우지 못해도 이름 규칙상 다음 정리 때 오래된 것으로 지워짐
        }
      }
      throw e
    }
    this.prune()
    return dir
  }

  /**
   * 백업 폴더 **하나**를 지웁니다(2026-12-08 결정: 409 확인에서 취소하면 그 적용을 위해 만든 백업을 지움).
   * 이 루트 바로 아래이고 이름 규칙에 맞는 폴더만 받습니다. 루트·다른 위치·링크·파일은 거부(FsGuard.removeTree도 거부).
   * 실패하면 예외를 던집니다(호출자가 결과에 남김).
   */
  remove(dir: string): void {
    if (!posix.isAbsolute(dir) || dir.split('/').includes('..')) throw new Error('백업 폴더는 ..가 없는 절대경로여야 합니다')
    const d = posix.normalize(dir)
    if (posix.dirname(d) !== this.#root || !BACKUP_NAME_RE.test(posix.basename(d))) {
      throw new Error('이 백업 루트 바로 아래의 백업 폴더만 지웁니다')
    }
    this.#guard.removeTree(d)
  }

  /** 보관 개수를 넘는 오래된 백업을 지웁니다(FsGuard 경유, 이름 규칙에 맞는 폴더만). */
  prune(): void {
    const all = this.list()
    const extra = all.length - this.#keep
    for (const n of all.slice(0, Math.max(0, extra))) {
      try {
        this.#guard.removeTree(posix.join(this.#root, n))
      } catch (e) {
        this.#log(`backup: 오래된 백업을 지우지 못했습니다: ${n} (${e instanceof Error ? e.message : String(e)})`)
      }
    }
  }

  #exists(name: string): boolean {
    try {
      lstatSync(posix.join(this.#root, name))
      return true
    } catch {
      return false
    }
  }
}
