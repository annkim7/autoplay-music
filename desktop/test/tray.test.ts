/**
 * Tray 정지·비활성 (안전 규칙 S19·S24, ADR-0003 1절, M5).
 *
 * - 단위: 가짜 spawn으로 id 검증·`test` 건너뜀·live-readonly 차단을 확인합니다.
 * - 통합(`stop uses fakebin only`): 임시 dev-home(prepare_dev_home.py)의 jazz.sh 복사본을 **실제 spawnChild('sandbox')**로
 *   정지합니다. `node:child_process`를 vi.mock으로 감싸 모든 spawn의 env PATH 첫 항목이 레포 fakebin이고 호출이
 *   spawnChild를 거쳤는지 확인합니다(fakebin 밖 osascript 0회의 근거). 가짜 osascript 기록은 임시 calls.log에만 남습니다.
 *   실제 HOME·~/scripts·state/는 만들거나 열지 않습니다(S4).
 * 테스트 파일도 child_process를 import할 수 없으므로(S7 lint) 타입은 proc.ts를 거쳐 씁니다.
 */
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { ChildProcess, Mode } from '../src/main/proc'
import { buildTrayMenu } from '../src/main/trayMenu'
import type { TrayItem } from '../src/main/trayMenu'
import { isValidStopId, spawnChildStopper, stopAlarms } from '../src/main/trayStop'
import type { StopSpawn } from '../src/main/trayStop'
import { LANG, makeSandbox, REPO_FAKEBIN } from './helpers/sandbox'

/** child_process.spawn 호출마다 남긴 명령·env PATH·스택 */
const spyCalls = vi.hoisted(() => [] as Array<{ cmd: string; args: readonly string[]; path: string; stack: string }>)

vi.mock('node:child_process', async (importOriginal) => {
  const orig = await importOriginal<Record<string, unknown>>()
  const spawn = orig['spawn'] as (...a: unknown[]) => unknown
  const wrapped = {
    ...orig,
    spawn: (cmd: string, args: readonly string[], opts: { env?: Record<string, string> }) => {
      spyCalls.push({ cmd, args, path: opts.env?.['PATH'] ?? '', stack: new Error().stack ?? '' })
      return spawn(cmd, args, opts)
    },
  }
  return { ...wrapped, default: wrapped }
})

const SCRIPTS = '/fake/dev-home/scripts'

/** 실제 프로세스를 띄우지 않는 spawn. 다음 tick에 close(code)를 보냅니다. */
function fakeStop(code = 0): { spawn: StopSpawn; calls: Array<{ mode: Mode; cmd: string; args: readonly string[] }> } {
  const calls: Array<{ mode: Mode; cmd: string; args: readonly string[] }> = []
  const spawn: StopSpawn = (mode, cmd, args) => {
    calls.push({ mode, cmd, args })
    const c = new EventEmitter()
    setImmediate(() => c.emit('close', code))
    return c as unknown as ChildProcess
  }
  return { spawn, calls }
}

const find = (items: readonly TrayItem[], id: string): TrayItem | undefined => items.find((i) => i.id === id)

describe('isValidStopId (S24)', () => {
  it.each(['morning', 'sleep', 'a', 'a-b_c9', 'x'.repeat(32), 'test'])('허용: %s', (id) => {
    expect(isValidStopId(id)).toBe(true)
  })
  it.each(['', 'Morning', 'a b', '../x', 'a/b', 'x'.repeat(33), 'a.b', 'a;rm', '아침', 'a\n', '-'.repeat(33)])(
    '거부: %j',
    (id) => {
      expect(isValidStopId(id)).toBe(false)
    },
  )
  it.each([null, undefined, 1, {}, ['a']])('문자열이 아니면 거부: %j', (id) => {
    expect(isValidStopId(id)).toBe(false)
  })
})

describe('stopAlarms (단위)', () => {
  it('rejects invalid id', async () => {
    const f = fakeStop()
    const bad = ['Morning', 'a b', '../x', 'x'.repeat(33), '', 'a;rm -rf ~', 42]
    const r = await stopAlarms(bad, { mode: 'sandbox', scriptsDir: SCRIPTS, spawn: f.spawn })
    expect(f.calls).toEqual([])
    expect(r.map((x) => x.status)).toEqual(bad.map(() => 'invalid'))
    expect(r.map((x) => x.id)).toEqual(bad.map(String))
  })

  it('유효한 id만 /bin/bash <대상>/jazz.sh stop <id>로 실행, test는 건너뜀, 중복 제거', async () => {
    const f = fakeStop()
    const r = await stopAlarms(['morning', 'Bad!', 'test', 'sleep', 'morning'], { mode: 'sandbox', scriptsDir: SCRIPTS, spawn: f.spawn })
    expect(f.calls).toEqual([
      { mode: 'sandbox', cmd: '/bin/bash', args: [`${SCRIPTS}/jazz.sh`, 'stop', 'morning'] },
      { mode: 'sandbox', cmd: '/bin/bash', args: [`${SCRIPTS}/jazz.sh`, 'stop', 'sleep'] },
    ])
    expect(r).toEqual([
      { id: 'morning', status: 'exited', code: 0 },
      { id: 'Bad!', status: 'invalid' },
      { id: 'test', status: 'skipped-test' },
      { id: 'sleep', status: 'exited', code: 0 },
    ])
  })

  it('문자열이 아닌 id는 형 변환 없이 거부하고, 같은 모양의 문자열 id를 막지 않음', async () => {
    const f = fakeStop()
    const r = await stopAlarms([42, '42', null, 'null'], { mode: 'sandbox', scriptsDir: SCRIPTS, spawn: f.spawn })
    expect(r).toEqual([
      { id: '42', status: 'invalid' },
      { id: '42', status: 'exited', code: 0 },
      { id: 'null', status: 'invalid' },
      { id: 'null', status: 'exited', code: 0 },
    ])
    expect(f.calls.map((c) => c.args[2])).toEqual(['42', 'null'])
  })

  it('종료 코드와 spawn 예외를 결과에 남김', async () => {
    const f = fakeStop(1)
    expect(await stopAlarms(['a'], { mode: 'sandbox', scriptsDir: SCRIPTS, spawn: f.spawn })).toEqual([{ id: 'a', status: 'exited', code: 1 }])
    const boom: StopSpawn = () => {
      throw new Error('boom')
    }
    expect(await stopAlarms(['a'], { mode: 'sandbox', scriptsDir: SCRIPTS, spawn: boom })).toEqual([{ id: 'a', status: 'failed', error: 'boom' }])
  })

  it('scriptsDir는 절대경로만', async () => {
    await expect(stopAlarms(['a'], { mode: 'sandbox', scriptsDir: 'scripts', spawn: fakeStop().spawn })).rejects.toThrow(/절대경로/)
  })
})

describe('live-readonly (S19)', () => {
  it('play/stop disabled in live-readonly', async () => {
    // ① 메뉴: 재생·정지 비활성 + 이유 항목 (하위 메뉴 항목도 비활성)
    const items = buildTrayMenu({
      mode: 'live-readonly',
      sidecarReady: true,
      next: null,
      dirty: false,
      launchdBroken: [],
      playable: [{ id: 'morning', name: '아침 재즈' }],
    })
    expect(find(items, 'play')?.enabled).toBe(false)
    expect(find(items, 'play')?.submenu?.every((i) => !i.enabled)).toBe(true)
    expect(find(items, 'stop')?.enabled).toBe(false)
    expect(find(items, 'play-stop-reason')?.enabled).toBe(false)

    // ② stopAlarms 앞단 차단: spawn 0회
    const f = fakeStop()
    const r = await stopAlarms(['morning', 'sleep'], { mode: 'live-readonly', scriptsDir: SCRIPTS, spawn: f.spawn })
    expect(f.calls).toEqual([])
    expect(r).toEqual([
      { id: 'morning', status: 'refused-readonly' },
      { id: 'sleep', status: 'refused-readonly' },
    ])

    // ③ 앞단을 건너뛰어도 spawnChild가 거부 (S19③): 실제 spawnChildStopper, 프로세스는 뜨지 않음
    spyCalls.length = 0
    const real = spawnChildStopper({ packaged: false, lang: LANG, liveHome: '/Users/someone', liveUser: 'someone' })
    expect(() => real('live-readonly', '/bin/bash', [`${SCRIPTS}/jazz.sh`, 'stop', 'morning'])).toThrow(/S19/)
    expect(() => real('live-readonly', '/bin/bash', [`${SCRIPTS}/JAZZ.SH`, 'stop', 'morning'])).toThrow(/S19/)
    expect(spyCalls).toEqual([])
  })

  it('sandbox·live에서는 정지 활성, 사이드카 미준비면 재생만 비활성', () => {
    for (const mode of ['sandbox', 'live'] as const) {
      const items = buildTrayMenu({ mode, sidecarReady: false, next: null, dirty: false, launchdBroken: [], playable: [] })
      expect(find(items, 'play')?.enabled).toBe(false)
      expect(find(items, 'stop')?.enabled).toBe(true)
      expect(find(items, 'play-reason')).toBeDefined()
    }
  })
})

describe('sandbox 통합 (S24)', () => {
  it('stop uses fakebin only', async () => {
    const sb = await makeSandbox()
    const scripts = join(sb.devHome, 'scripts')
    const state = join(scripts, 'state')
    const alarms = join(scripts, 'alarms')
    mkdirSync(state, { recursive: true })
    mkdirSync(alarms, { recursive: true })
    const nowSec = Math.floor(Date.now() / 1000)
    // .tab 형식: 탭 id / 영상 id / 시작 epoch (jazz.sh:41)
    writeFileSync(join(state, 'morning.tab'), `101\nvidm\n${nowSec - 60}\n`)
    writeFileSync(join(state, 'sleep.tab'), `102\nvids\n${nowSec - 3600}\n`)
    writeFileSync(join(state, 'old.tab'), `103\nvido\n${nowSec - 2 * 86400}\n`)
    // jazz.sh:26-34는 conf가 없으면 morning 외 id를 stop 전에 exit 1 → sleep·old만 conf를 둠. ghost는 일부러 없음
    writeFileSync(join(alarms, 'sleep.conf'), 'NAME=수면 재즈\n')
    writeFileSync(join(alarms, 'old.conf'), 'NAME=옛 알람\n')

    const before = existsSync(sb.fakeLog) ? readFileSync(sb.fakeLog, 'utf8') : ''
    spyCalls.length = 0
    const r = await stopAlarms(['morning', 'sleep', 'old', 'ghost', 'Bad!', 'test'], {
      mode: 'sandbox',
      scriptsDir: scripts,
      spawn: spawnChildStopper(sb.launch.envCtx),
    })
    expect(r).toEqual([
      { id: 'morning', status: 'exited', code: 0 },
      { id: 'sleep', status: 'exited', code: 0 },
      { id: 'old', status: 'exited', code: 0 },
      { id: 'ghost', status: 'exited', code: 1 },
      { id: 'Bad!', status: 'invalid' },
      { id: 'test', status: 'skipped-test' },
    ])

    // 모든 spawn이 spawnChild를 거쳤고 PATH 첫 항목이 레포 fakebin → osascript는 fakebin 것만 잡힘
    expect(spyCalls.map((c) => c.args[2])).toEqual(['morning', 'sleep', 'old', 'ghost'])
    for (const c of spyCalls) {
      expect(c.cmd).toBe('/bin/bash')
      expect(c.args[0]).toBe(join(scripts, 'jazz.sh'))
      expect(c.path.split(':')[0]).toBe(REPO_FAKEBIN)
      expect(c.path).not.toMatch(/\/usr\/sbin|\/usr\/local|homebrew/)
      expect(c.stack).toMatch(/spawnChild/)
    }

    // 가짜 osascript 기록: 24시간 안의 기록이 있는 morning·sleep만 1번씩 (old는 jazz.sh:115-116에서 버림, ghost는 :33에서 종료)
    const added = readFileSync(sb.fakeLog, 'utf8').slice(before.length)
    const osa = added.split('\n').filter((l) => l.startsWith('osascript '))
    expect(osa).toHaveLength(2)
    expect(osa.some((l) => l.includes('101') && l.includes('vidm'))).toBe(true)
    expect(osa.some((l) => l.includes('102') && l.includes('vids'))).toBe(true)
    expect(existsSync(join(state, 'old.tab'))).toBe(false)
    // jazz.sh 로그도 임시 dev-home 안에만
    expect(readFileSync(join(scripts, 'jazz.log'), 'utf8')).toContain('stop [morning]')
  }, 20_000)
})
