/**
 * Tray 재생·정지 대기열 (M5 2단계, Q-M5-4 → 나). 쓰기 세션은 가짜(busy·whenIdle을 테스트가 조절)입니다.
 */
import { describe, expect, it } from 'vitest'
import { TrayActionQueue } from '../src/main/trayActions'
import type { ActionOutcome, TrayActionDeps } from '../src/main/trayActions'
import type { Mode } from '../src/main/proc'

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r))
}

function setup(opts: { mode?: Mode; busy?: boolean; play?: (id: string) => Promise<ActionOutcome>; stop?: () => Promise<ActionOutcome> } = {}) {
  const ran: string[] = []
  let busy = opts.busy ?? false
  let waiters: Array<() => void> = []
  let changes = 0
  const deps: TrayActionDeps = {
    mode: opts.mode ?? 'sandbox',
    isBusy: () => busy,
    whenIdle: () => (busy ? new Promise<void>((r) => waiters.push(r)) : Promise.resolve()),
    play: async (id) => {
      ran.push(`play:${id}`)
      return opts.play ? opts.play(id) : {}
    },
    stop: async () => {
      ran.push('stop')
      return opts.stop ? opts.stop() : {}
    },
    onChange: () => void changes++,
  }
  const q = new TrayActionQueue(deps)
  return {
    q,
    ran,
    get changes() {
      return changes
    },
    setBusy(v: boolean) {
      busy = v
      if (!v) {
        const ws = waiters
        waiters = []
        for (const w of ws) w()
      }
    },
  }
}

const play = (alarmId: string) => ({ kind: 'play' as const, alarmId, label: alarmId })
const stop = { kind: 'stop' as const }

describe('TrayActionQueue', () => {
  it('세션이 없으면 바로 실행', async () => {
    const t = setup()
    expect(t.q.request(play('a'))).toBe('started')
    await flush()
    expect(t.ran).toEqual(['play:a'])
    expect(t.q.pending).toEqual([])
  })

  it('적용 중이면 대기하고, 끝나면 실행 (정지 ①·②는 stop 한 번에 포함)', async () => {
    const t = setup({ busy: true })
    expect(t.q.request(stop)).toBe('queued')
    await flush()
    expect(t.ran).toEqual([])
    expect(t.q.pending).toEqual([stop])
    t.setBusy(false)
    await flush()
    expect(t.ran).toEqual(['stop'])
    expect(t.q.pending).toEqual([])
  })

  it('대기 중 같은 동작을 여러 번 눌러도 한 번만', async () => {
    const t = setup({ busy: true })
    t.q.request(play('a'))
    expect(t.q.request(play('a'))).toBe('ignored')
    t.q.request(stop)
    expect(t.q.request(stop)).toBe('ignored')
    t.setBusy(false)
    await flush()
    expect(t.ran).toEqual(['stop'])
  })

  it('재생 대기 뒤 정지 → 대기 중인 재생은 버리고 정지만', async () => {
    const t = setup({ busy: true })
    t.q.request(play('a'))
    t.q.request(play('b'))
    t.q.request(stop)
    expect(t.q.pending).toEqual([stop])
    t.setBusy(false)
    await flush()
    expect(t.ran).toEqual(['stop'])
  })

  it('정지 대기 뒤 재생 → 정지 다음 재생(다시 틀기)', async () => {
    const t = setup({ busy: true })
    t.q.request(stop)
    t.q.request(play('a'))
    expect(t.q.pending).toEqual([stop, play('a')])
    t.setBusy(false)
    await flush()
    expect(t.ran).toEqual(['stop', 'play:a'])
  })

  it('서로 다른 알람 재생은 누른 순서대로 모두', async () => {
    const t = setup({ busy: true })
    t.q.request(play('a'))
    t.q.request(play('b'))
    t.setBusy(false)
    await flush()
    expect(t.ran).toEqual(['play:a', 'play:b'])
  })

  it('적용이 실패·취소로 끝나도(세션 종료) 대기 동작은 실행', async () => {
    // 세션이 끝나는 방식(성공·실패·취소)과 무관하게 whenIdle이 풀리면 실행합니다
    const t = setup({ busy: true })
    t.q.request(play('a'))
    t.setBusy(false) // 취소로 끝났다고 가정
    await flush()
    expect(t.ran).toEqual(['play:a'])
  })

  it('종료가 결정되면(clear) 대기 동작은 버림 — 세션이 끝나도 실행하지 않음', async () => {
    const t = setup({ busy: true })
    t.q.request(play('a'))
    t.q.request(stop)
    t.q.clear()
    expect(t.q.pending).toEqual([])
    t.setBusy(false)
    await flush()
    expect(t.ran).toEqual([])
  })

  it('dispose 뒤에는 거부하고 실행하지 않음', async () => {
    const t = setup({ busy: true })
    t.q.request(play('a'))
    t.q.dispose()
    t.setBusy(false)
    await flush()
    expect(t.ran).toEqual([])
    expect(t.q.request(stop)).toBe('refused')
  })

  it('live-readonly는 대기도 없이 거부', async () => {
    const t = setup({ mode: 'live-readonly', busy: true })
    expect(t.q.request(play('a'))).toBe('refused')
    expect(t.q.request(stop)).toBe('refused')
    expect(t.q.pending).toEqual([])
    t.setBusy(false)
    await flush()
    expect(t.ran).toEqual([])
  })

  it('Tray 동작끼리도 순서대로: 실행 중에 누른 것은 뒤에 대기', async () => {
    let release: () => void = () => {}
    const t = setup({ play: () => new Promise<ActionOutcome>((r) => (release = () => r({}))) })
    expect(t.q.request(play('a'))).toBe('started')
    expect(t.q.request(stop)).toBe('queued')
    await flush()
    expect(t.ran).toEqual(['play:a'])
    release()
    await flush()
    expect(t.ran).toEqual(['play:a', 'stop'])
  })

  it("실행 쪽이 'busy'면 맨 앞에 다시 넣고 세션이 끝난 뒤 다시 실행", async () => {
    let first = true
    const t: ReturnType<typeof setup> = setup({
      play: async () => {
        if (first) {
          first = false
          t.setBusy(true) // 사이에 다른 세션이 시작됨
          return 'busy'
        }
        return {}
      },
    })
    t.q.request(play('a'))
    await flush()
    expect(t.ran).toEqual(['play:a'])
    expect(t.q.pending).toEqual([play('a')])
    t.setBusy(false)
    await flush()
    expect(t.ran).toEqual(['play:a', 'play:a'])
    expect(t.q.pending).toEqual([])
  })

  it("'busy'가 계속되면 몇 번 뒤 포기하고 알림(무한 반복 없음)", async () => {
    const t = setup({ play: async () => 'busy' })
    t.q.request(play('a'))
    for (let i = 0; i < 50 && t.q.running; i++) await new Promise((r) => setTimeout(r, 5))
    expect(t.q.running).toBe(false)
    expect(t.q.pending).toEqual([])
    expect(t.q.notice).toMatch(/재생하지 못함/)
    expect(t.ran.length).toBe(6)
  })

  it('M5 3단계 b: 성공 문장은 done, 끝날 때마다 seq+1, 실패면 done을 지움, 새 요청 때 둘 다 지움', async () => {
    let fail = false
    const t = setup({ stop: async () => (fail ? { notice: '정지: x', done: '무시됨' } : { done: '19:48 정지 실행됨' }) })
    expect(t.q.seq).toBe(0)
    t.q.request(stop)
    await flush()
    expect([t.q.done, t.q.notice, t.q.seq]).toEqual(['19:48 정지 실행됨', undefined, 1])
    fail = true
    t.q.request(stop)
    expect([t.q.done, t.q.notice]).toEqual([undefined, undefined]) // 새 요청이 들어오면 지난 결과를 지움
    await flush()
    expect([t.q.done, t.q.notice, t.q.seq]).toEqual([undefined, '정지: x', 2])
  })

  it('M5 4단계: clearDone은 done만 지우고(notice·seq 그대로), 지울 것이 없으면 onChange를 부르지 않음', async () => {
    const t = setup({ stop: async () => ({ done: '19:48 정지 실행됨' }) })
    t.q.request(stop)
    await flush()
    const before = t.changes
    t.q.clearDone()
    expect([t.q.done, t.q.seq]).toEqual([undefined, 1])
    expect(t.changes).toBe(before + 1)
    t.q.clearDone()
    expect(t.changes).toBe(before + 1)

    const f = setup({ stop: async () => ({ notice: '정지: x' }) })
    f.q.request(stop)
    await flush()
    f.q.clearDone()
    expect(f.q.notice).toBe('정지: x')
  })

  it('M5 3단계: 실행 중에는 executing, 끝나면 false', async () => {
    let release: () => void = () => {}
    const t = setup({ play: () => new Promise<ActionOutcome>((r) => (release = () => r({}))) })
    t.q.request(play('a'))
    await flush()
    expect(t.q.executing).toBe(true)
    release()
    await flush()
    expect(t.q.executing).toBe(false)
  })

  it('실패 문장은 notice로, 다음 요청 때 지움. 예외는 내부 오류 문장', async () => {
    const t = setup({ stop: async () => ({ notice: '정지: x' }), play: async () => Promise.reject(new Error('boom')) })
    t.q.request(stop)
    await flush()
    expect(t.q.notice).toBe('정지: x')
    t.q.request(play('a'))
    await flush()
    expect(t.q.notice).toBe('재생하지 못함: 앱 내부 오류')
  })
})
