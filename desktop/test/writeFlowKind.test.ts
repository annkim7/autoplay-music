/**
 * WriteFlow.kind (M5 3단계): 진행 중인 쓰기 세션의 종류를 Tray 대기 문구에 넘깁니다.
 * 가짜 프록시로만 검사합니다(사이드카·대화상자·백업 없음).
 */
import { describe, expect, it } from 'vitest'
import type { ApiResult, PostView } from '../src/shared/schema'
import { WriteFlow } from '../src/main/writeFlow'
import type { WriteProxy } from '../src/main/writeFlow'
import { waitReasonForSession } from '../src/shared/tray'

const postOk: ApiResult<PostView> = { ok: true, value: { httpStatus: 200, ok: true, messages: [], errors: [], partial: false, needs_confirm: false } }
const notReady = { ok: false as const, error: { kind: 'not-ready' as const, message: 'x' } }

function setup() {
  let release: (r: ApiResult<PostView>) => void = () => {}
  const proxy: WriteProxy = {
    get: (async () => notReady) as unknown as WriteProxy['get'],
    post: () => new Promise<ApiResult<PostView>>((r) => (release = r)),
  }
  const flow = new WriteFlow({
    proxy,
    mode: 'sandbox',
    labelPrefix: 'com.jazzdev.jazz.',
    confirmVanishing: async () => true,
    confirmCopy: async () => true,
    backup: () => '/tmp/x',
  })
  return { flow, release: () => release(postOk) }
}

const alarm = { id: 'a', name: 'a', enabled: true, start: '08:00', end: '', days: 'M', query: 'q', volume: '', wake: false }

describe('WriteFlow.kind', () => {
  it.each([
    ['save', (f: WriteFlow) => f.save({ wake_lead_min: 5, alarms: [alarm] })],
    ['test', (f: WriteFlow) => f.testPlay(alarm)],
    ['stop', (f: WriteFlow) => f.testStop()],
  ] as const)('%s 세션 동안 kind, 끝나면 undefined', async (kind, start) => {
    const t = setup()
    expect(t.flow.kind).toBeUndefined()
    const p = start(t.flow)
    expect(t.flow.kind).toBe(kind) // 시작과 같은 tick에 세워짐
    expect(t.flow.running).toBe(true)
    t.release()
    await p
    expect(t.flow.kind).toBeUndefined()
    expect(t.flow.running).toBe(false)
  })

  it('apply: 현재 설정을 받지 못해 일찍 끝나도 세션 동안은 apply, 끝나면 undefined', async () => {
    const t = setup()
    const p = t.flow.apply({ wake_lead_min: 5, alarms: [alarm] })
    expect(t.flow.kind).toBe('apply')
    const r = await p
    expect(r.ok).toBe(false)
    expect(t.flow.kind).toBeUndefined()
  })

  it('세션 안에서 예외(프록시 reject)가 나도 kind·running이 풀리고 다음 세션을 시작할 수 있음', async () => {
    const proxy: WriteProxy = {
      get: (async () => notReady) as unknown as WriteProxy['get'],
      post: () => Promise.reject(new Error('boom')),
    }
    const flow = new WriteFlow({
      proxy,
      mode: 'sandbox',
      labelPrefix: 'com.jazzdev.jazz.',
      confirmVanishing: async () => true,
      confirmCopy: async () => true,
      backup: () => '/tmp/x',
    })
    const p = flow.save({ wake_lead_min: 5, alarms: [alarm] })
    expect(flow.kind).toBe('save')
    await expect(p).rejects.toThrow('boom')
    expect(flow.kind).toBeUndefined()
    expect(flow.running).toBe(false)
    const p2 = flow.testStop()
    expect(flow.kind).toBe('stop')
    await expect(p2).rejects.toThrow('boom')
    expect(flow.kind).toBeUndefined()
  })

  it('이미 진행 중이면 두 번째 요청은 busy이고 kind는 첫 세션 그대로', async () => {
    const t = setup()
    const p = t.flow.save({ wake_lead_min: 5, alarms: [alarm] })
    const r2 = await t.flow.testPlay(alarm)
    expect(r2).toMatchObject({ ok: false, error: { kind: 'busy' } })
    expect(t.flow.kind).toBe('save')
    t.release()
    await p
  })
})

describe('waitReasonForSession (남경 님 결정 20:09)', () => {
  it.each([
    ['apply', 'apply'],
    ['save', 'save'],
    ['test', 'test'],
    ['stop', 'unknown'],
    [undefined, 'unknown'],
    ['other', 'unknown'],
  ] as const)('%s → %s', (kind, want) => {
    expect(waitReasonForSession(kind)).toBe(want)
  })
})

