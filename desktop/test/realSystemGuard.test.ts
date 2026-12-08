/**
 * 안전 규칙 S1 ①의 비교 함수(test/helpers/realSystemGuard.ts)를 **임시 폴더로만** 확인합니다.
 * 실제 ~/Library/LaunchAgents·~/scripts에 연결하는 globalSetup 배선(`globalSetup › realSystemUntouched`)은
 * 아직 하지 않았습니다(남경 님 결정 사항, desktop/README.md M2b 절).
 */
import { mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { diffSnapshots, snapshot } from './helpers/realSystemGuard'
import { tempRoot } from './helpers/sandbox'

function fakeRoots() {
  const root = tempRoot('autoplay-jazz-guard-')
  const launchAgents = join(root, 'LaunchAgents')
  const scripts = join(root, 'scripts')
  mkdirSync(launchAgents)
  mkdirSync(join(scripts, 'state', 'locks'), { recursive: true })
  writeFileSync(join(launchAgents, 'com.u.jazz.morning.start.plist'), 'x')
  writeFileSync(join(launchAgents, 'com.other.app.plist'), 'x')
  writeFileSync(join(scripts, 'alarms.json'), '{}')
  writeFileSync(join(scripts, 'state', 'applied.json'), '{}')
  return { launchAgents, scripts }
}

const touch = (p: string, t = Date.now() / 1000 + 60) => utimesSync(p, t, t)

describe('realSystemUntouched (S1 ①, 임시 폴더)', () => {
  it('아무것도 안 바뀌면 차이 0', () => {
    const r = fakeRoots()
    expect(diffSnapshots(snapshot(r), snapshot(r))).toEqual([])
  })

  it('jazz plist만 대상, mtime 변경·새 plist·지운 plist를 잡음', () => {
    const r = fakeRoots()
    const before = snapshot(r)
    expect(Object.keys(before)).not.toContain('LaunchAgents/com.other.app.plist')
    touch(join(r.launchAgents, 'com.u.jazz.morning.start.plist'))
    writeFileSync(join(r.launchAgents, 'com.jazzdev.jazz.sleep.start.plist'), 'x')
    writeFileSync(join(r.launchAgents, 'com.other.app2.plist'), 'x')
    const mid = snapshot(r)
    expect(diffSnapshots(before, mid)).toEqual([
      '생김: LaunchAgents/com.jazzdev.jazz.sleep.start.plist',
      '바뀜: LaunchAgents/com.u.jazz.morning.start.plist',
    ])
    rmSync(join(r.launchAgents, 'com.u.jazz.morning.start.plist'))
    expect(diffSnapshots(mid, snapshot(r))).toEqual(['사라짐: LaunchAgents/com.u.jazz.morning.start.plist'])
  })

  it('alarms.json·state/ 하위 변경을 잡음', () => {
    const r = fakeRoots()
    const before = snapshot(r)
    touch(join(r.scripts, 'alarms.json'))
    touch(join(r.scripts, 'state', 'applied.json'))
    writeFileSync(join(r.scripts, 'state', 'locks', 'morning.cancel'), '')
    const d = diffSnapshots(before, snapshot(r))
    expect(d).toContain('바뀜: scripts/alarms.json')
    expect(d).toContain('바뀜: scripts/state/applied.json')
    expect(d).toContain('생김: scripts/state/locks/morning.cancel')
  })

  it('폴더가 없어도 실패하지 않음 (CI처럼 실제 파일이 없는 경우)', () => {
    const root = tempRoot('autoplay-jazz-guard-')
    const r = { launchAgents: join(root, 'none'), scripts: join(root, 'none2') }
    expect(diffSnapshots(snapshot(r), snapshot(r))).toEqual([])
    expect(snapshot(r)['scripts/alarms.json']).toBe('missing')
  })
})
