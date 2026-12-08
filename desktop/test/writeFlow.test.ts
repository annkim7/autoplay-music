/**
 * 쓰기 흐름 단위 테스트 (S15·S16·S17·S18·S19①). 가짜 프록시·가짜 대화상자·가짜 백업. 실제 프로세스·파일 없음.
 * `/api/test`·`/api/stop`은 jazz.sh를 정리 대상 밖으로 띄우므로 여기(가짜 프록시)에서만 확인합니다.
 */
import { describe, expect, it } from 'vitest'
import { WriteFlow } from '../src/main/writeFlow'
import type { WriteFlowDeps, WriteProxy } from '../src/main/writeFlow'
import type { ApiResult, AppMode, ConfigView, PostView, StatusView } from '../src/shared/schema'
import { EXAMPLE_DATA } from './helpers/sandbox'

const P = 'com.jazzdev.jazz.'
const CONFIG: ConfigView = {
  wake_lead_min: '5',
  alarms: EXAMPLE_DATA.alarms.map((a) => ({ ...a, malformed: false })),
  warning: '',
  dirty: false,
  pmset_pending: false,
  launchd_broken: [],
  location: { base: '/b', live: ['/b'], is_live: true },
}
const AGENT_BOTH = [`${P}morning.start`, '   {}', `${P}morning.stop`, '   {}', `${P}sleep.start`, '   {}', `${P}sleep.stop`, '   {}'].join('\n')
const OK_POST: PostView = { httpStatus: 200, ok: true, messages: ['ok'], errors: [], partial: false, needs_confirm: false }

function setup(over: Partial<WriteFlowDeps> & { agent?: string; mode?: AppMode; getFails?: 'config' | 'status' } = {}) {
  const log: string[] = []
  const posts: Array<{ op: string; payload: unknown; hasConfirm: boolean }> = []
  const proxy: WriteProxy = {
    get: (async (op: 'config' | 'status'): Promise<ApiResult<ConfigView | StatusView>> => {
      log.push(`get ${op}`)
      if (over.getFails === op) return { ok: false, error: { kind: 'network', message: '연결 실패' } }
      return op === 'config' ? { ok: true, value: CONFIG } : { ok: true, value: { pmset: '', agent: over.agent ?? AGENT_BOTH, log: '' } }
    }) as WriteProxy['get'],
    post: async (op, payload, opts) => {
      log.push(`post ${op}`)
      posts.push({ op, payload, hasConfirm: !!opts?.confirmCopy })
      return { ok: true, value: OK_POST }
    },
  }
  const flow = new WriteFlow({
    proxy,
    mode: over.mode ?? 'sandbox',
    labelPrefix: P,
    confirmVanishing: async (items) => (log.push(`confirm vanishing ${items.length}`), true),
    confirmCopy: async () => true,
    backup: () => (log.push('backup'), '/tmp/backups/x'),
    ...over,
  })
  return { flow, log, posts }
}

const withoutSleep = { ...EXAMPLE_DATA, alarms: [EXAMPLE_DATA.alarms[0]] }

describe('WriteFlow', () => {
  it('적용 순서: 현재 값 → 사라지는 예약 확인 → 백업 → POST(409 확인 함수 함께)', async () => {
    const { flow, log, posts } = setup()
    const r = await flow.apply(withoutSleep)
    expect(r.ok && r.value.backup).toBe('/tmp/backups/x')
    expect(log).toStrictEqual(['get config', 'get status', 'confirm vanishing 2', 'backup', 'post apply'])
    expect(posts[0]?.hasConfirm).toBe(true)
  })

  it('사라지는 예약이 없으면 묻지 않음', async () => {
    const { flow, log } = setup()
    await flow.apply(EXAMPLE_DATA)
    expect(log).toStrictEqual(['get config', 'get status', 'backup', 'post apply'])
  })

  it('S17 취소 → 백업·POST 없음', async () => {
    const { flow, log, posts } = setup({ confirmVanishing: async () => false })
    const r = await flow.apply(withoutSleep)
    expect(r.ok === false && r.error.kind).toBe('cancelled')
    expect(log).not.toContain('backup')
    expect(posts).toStrictEqual([])
  })

  it('S18 백업 실패 → 적용하지 않음 (fail-closed)', async () => {
    const { flow, posts } = setup({
      backup: () => {
        throw new Error('디스크 가득 참')
      },
    })
    const r = await flow.apply(EXAMPLE_DATA)
    expect(r.ok === false && r.error).toMatchObject({ kind: 'backup-failed', message: expect.stringContaining('디스크') as string })
    expect(posts).toStrictEqual([])
  })

  it('S18 plist 원문 수집(LaunchAgents 읽기) 실패 → 백업·POST 없이 backup-failed (fail-closed)', async () => {
    let backups = 0
    const { flow, posts } = setup({
      backup: () => (backups++, '/tmp/backups/x'),
      readLaunchAgents: () => {
        throw new Error('plist를 읽지 못했습니다: com.jazzdev.jazz.morning.start.plist (EACCES)')
      },
    })
    const r = await flow.apply(EXAMPLE_DATA)
    expect(r.ok === false && r.error).toMatchObject({ kind: 'backup-failed', message: expect.stringContaining('EACCES') as string })
    expect(backups).toBe(0)
    expect(posts).toStrictEqual([])
  })

  it('수집한 plist는 접두사·jazz.sh 규칙으로 골라 백업에 넘김', async () => {
    const seen: unknown[] = []
    const enc = (s: string) => new TextEncoder().encode(s)
    const { flow } = setup({
      backup: (s) => (seen.push(s.launchAgents?.map((p) => p.file.name)), '/tmp/backups/x'),
      readLaunchAgents: () => [
        { name: `${P}morning.start.plist`, data: enc(`<?xml version="1.0"?><plist version="1.0"><dict><key>Label</key><string>${P}morning.start</string></dict></plist>`) },
        { name: 'com.example.other.plist', data: enc('<?xml version="1.0"?><plist version="1.0"><dict><key>Label</key><string>com.example.other</string></dict></plist>') },
      ],
    })
    await flow.apply(EXAMPLE_DATA)
    expect(seen).toStrictEqual([[`${P}morning.start.plist`]])
  })

  it('현재 설정·예약 상태를 못 읽으면 적용하지 않음 (판정·백업 불가)', async () => {
    for (const which of ['config', 'status'] as const) {
      const { flow, log, posts } = setup({ getFails: which })
      const r = await flow.apply(EXAMPLE_DATA)
      expect(r.ok).toBe(false)
      expect(log).not.toContain('backup')
      expect(posts).toStrictEqual([])
    }
  })

  it('live-readonly·적용 차단은 대화상자·백업·GET보다 먼저 거부', async () => {
    const ro = setup({ mode: 'live-readonly' })
    for (const r of [await ro.flow.apply(EXAMPLE_DATA), await ro.flow.save(EXAMPLE_DATA), await ro.flow.testPlay(EXAMPLE_DATA.alarms[0]), await ro.flow.testStop()]) {
      expect(r.ok === false && r.error.kind).toBe('readonly')
    }
    expect(ro.log).toStrictEqual([])
    const blocked = setup({ mode: 'live', applyBlockedReason: () => '섞인 상태' })
    const r = await blocked.flow.apply(withoutSleep)
    expect(r.ok === false && r.error).toMatchObject({ kind: 'blocked', message: '섞인 상태' })
    expect(blocked.log).toStrictEqual([])
    // 적용 차단이어도 저장(초안)은 됨
    expect((await blocked.flow.save(EXAMPLE_DATA)).ok).toBe(true)
  })

  it('payload 검증: 모양이 틀리면 bad-request, 아는 키만 보냄(confirm_copy·모르는 키 제거)', async () => {
    const { flow, posts } = setup()
    for (const bad of [null, [], { alarms: [] }, { wake_lead_min: 'x', alarms: EXAMPLE_DATA.alarms }, { wake_lead_min: 5, alarms: [{ enabled: 'yes' }] }]) {
      const r = await flow.save(bad)
      expect(r.ok === false && r.error.kind).toBe('bad-request')
    }
    expect(posts).toStrictEqual([])
    await flow.save({ ...EXAMPLE_DATA, wake_lead_min: '7', confirm_copy: { base: '/x', live: [] }, extra: 1, alarms: [{ ...EXAMPLE_DATA.alarms[0], evil: 1 }] })
    expect(posts[0]?.payload).toStrictEqual({ wake_lead_min: 7, alarms: [EXAMPLE_DATA.alarms[0]] })
    expect(posts[0]?.hasConfirm).toBe(false)
  })

  it('마지막 알람을 지우고 저장·적용 → main이 GET·대화상자·백업·POST 전에 막고 쉬운 문장을 그대로 돌려줌', async () => {
    const { flow, log, posts } = setup()
    for (const r of [await flow.apply({ ...EXAMPLE_DATA, alarms: [] }), await flow.save({ ...EXAMPLE_DATA, alarms: [] })]) {
      expect(r).toStrictEqual({ ok: false, error: { kind: 'bad-request', message: '알람은 하나 이상 있어야 합니다' } })
    }
    expect(log).toStrictEqual([])
    expect(posts).toStrictEqual([])
  })

  it('testPlay는 알람 하나를 {alarm}으로, testStop은 빈 객체로', async () => {
    const { flow, posts } = setup()
    await flow.testPlay({ ...EXAMPLE_DATA.alarms[0], confirm_copy: 1 })
    await flow.testStop()
    expect(posts.map((p) => [p.op, p.payload])).toStrictEqual([
      ['test', { alarm: EXAMPLE_DATA.alarms[0] }],
      ['stop', {}],
    ])
    expect((await flow.testPlay('x')).ok).toBe(false)
  })

  describe('409 확인 취소 시 방금 만든 백업 삭제 (2026-12-08 결정)', () => {
    const LOC = { base: '/copy/scripts', live: ['/real/scripts'], is_live: false }
    /** 409를 흉내 내는 프록시: 확인 함수를 부르고, 거절·오류면 cancelled, 확인이면 200 */
    function copyProxy(after: 'cancel-flow' | 'network' = 'cancel-flow'): WriteProxy {
      return {
        get: (async (op: 'config' | 'status') =>
          op === 'config' ? { ok: true, value: CONFIG } : { ok: true, value: { pmset: '', agent: AGENT_BOTH, log: '' } }) as WriteProxy['get'],
        post: async (_op, _payload, opts) => {
          if (after === 'network') return { ok: false, error: { kind: 'network', message: '설정 서버에 연결하지 못했습니다' } }
          let ok: boolean
          try {
            ok = (await opts?.confirmCopy?.(LOC)) ?? false
          } catch {
            ok = false
          }
          return ok ? { ok: true, value: OK_POST } : { ok: false, error: { kind: 'cancelled', message: '복사본 적용을 취소했습니다' } }
        },
      }
    }
    function flowWith(over: Partial<WriteFlowDeps>) {
      const removed: string[] = []
      const cleared: string[] = []
      const logs: string[] = []
      const flow = new WriteFlow({
        proxy: copyProxy(),
        mode: 'sandbox',
        labelPrefix: P,
        confirmVanishing: async () => true,
        confirmCopy: async () => false,
        backup: () => '/ud/backups/20261208-200000-000',
        removeBackup: (d) => void removed.push(d),
        onBackupRemoved: (d) => void cleared.push(d),
        log: (s) => void logs.push(s),
        ...over,
      })
      return { flow, removed, cleared, logs }
    }

    it('취소 → 방금 만든 백업 하나만 지우고 결과는 cancelled (backup 필드 없음)', async () => {
      const t = flowWith({})
      const r = await t.flow.apply(EXAMPLE_DATA)
      expect(r).toStrictEqual({ ok: false, error: { kind: 'cancelled', message: '복사본 적용을 취소했습니다' } })
      expect(t.removed).toStrictEqual(['/ud/backups/20261208-200000-000'])
      expect(t.cleared).toStrictEqual(['/ud/backups/20261208-200000-000'])
    })

    it('대화상자 오류(fail-closed 취소)도 같은 취소로 보고 지움', async () => {
      const t = flowWith({
        confirmCopy: async () => {
          throw new Error('dialog failed')
        },
      })
      const r = await t.flow.apply(EXAMPLE_DATA)
      expect(r.ok === false && r.error.kind).toBe('cancelled')
      expect(t.removed).toHaveLength(1)
    })

    it('확인하고 재전송하면 백업 유지', async () => {
      const t = flowWith({ confirmCopy: async () => true })
      const r = await t.flow.apply(EXAMPLE_DATA)
      expect(r.ok && r.value.backup).toBe('/ud/backups/20261208-200000-000')
      expect(t.removed).toStrictEqual([])
    })

    it('삭제가 실패해도 결과는 cancelled, 남은 폴더와 이유를 결과·로그에 남김', async () => {
      const t = flowWith({
        removeBackup: () => {
          throw new Error('권한 없음')
        },
      })
      const r = await t.flow.apply(EXAMPLE_DATA)
      expect(r.ok).toBe(false)
      if (!r.ok) {
        expect(r.error.kind).toBe('cancelled')
        expect(r.error.backup).toBe('/ud/backups/20261208-200000-000')
        expect(r.error.message).toContain('권한 없음')
      }
      expect(t.cleared).toStrictEqual([])
      expect(t.logs.join('\n')).toContain('권한 없음')
    })

    it('다른 실패(네트워크 등)·S17 취소에서는 지우지 않음', async () => {
      const net = flowWith({ proxy: copyProxy('network') })
      const r1 = await net.flow.apply(EXAMPLE_DATA)
      expect(r1.ok === false && r1.error).toMatchObject({ kind: 'network', backup: '/ud/backups/20261208-200000-000' })
      expect(net.removed).toStrictEqual([])
      // S17 취소: 백업 전이라 지울 것도 없음
      let backups = 0
      const s17 = flowWith({ confirmVanishing: async () => false, backup: () => (backups++, '/ud/backups/x') })
      const r2 = await s17.flow.apply(withoutSleep)
      expect(r2.ok === false && r2.error.kind).toBe('cancelled')
      expect(backups).toBe(0)
      expect(s17.removed).toStrictEqual([])
    })
  })

  it('쓰기 작업은 한 번에 하나 (두 번 눌러도 대화상자·백업이 두 번 생기지 않음)', async () => {
    let release: (v: boolean) => void = () => {}
    const { flow, log } = setup({ confirmVanishing: () => new Promise<boolean>((r) => (release = r)) })
    const first = flow.apply(withoutSleep)
    await new Promise((r) => setTimeout(r, 0))
    expect(flow.running).toBe(true)
    const second = await flow.apply(withoutSleep)
    expect(second.ok === false && second.error.kind).toBe('busy')
    release(true)
    expect((await first).ok).toBe(true)
    expect(log.filter((l) => l === 'backup')).toHaveLength(1)
    expect(flow.running).toBe(false)
  })
})
