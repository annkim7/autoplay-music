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
