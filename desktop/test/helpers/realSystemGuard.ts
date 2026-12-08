/**
 * 안전 규칙 S1 ①: 실제 시스템 파일의 목록·mtime 스냅샷과 비교.
 *
 * 규칙은 "전역 테스트 시작·종료 시 실제 `~/Library/LaunchAgents/*jazz*.plist`, `~/scripts/alarms.json`,
 * `~/scripts/state/`를 비교"이지만, M2b에서는 **실제 경로에 연결하지 않습니다**(globalSetup 배선은 남경 님 결정 사항).
 * 그래서 루트 경로를 인자로 받고, 테스트는 임시 폴더로만 돌립니다. 이 파일은 실제 홈 경로를 스스로 만들지 않습니다.
 *
 * - 링크는 따라가지 않습니다(lstat). `state/`는 하위까지 봅니다.
 * - 없는 파일·폴더는 "없음"으로 기록합니다(새로 생기거나 지워진 것도 잡음).
 */
import { lstatSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export interface GuardRoots {
  /** 실제라면 ~/Library/LaunchAgents */
  readonly launchAgents: string
  /** 실제라면 ~/scripts */
  readonly scripts: string
}

/** 경로 → mtime(ms) 또는 'missing'. 키는 사람이 읽을 수 있는 상대 이름 */
export type Snapshot = Readonly<Record<string, number | 'missing'>>

function mtime(p: string): number | 'missing' {
  try {
    return lstatSync(p).mtimeMs
  } catch {
    return 'missing'
  }
}

function list(dir: string): string[] {
  try {
    return readdirSync(dir).sort()
  } catch {
    return []
  }
}

export function snapshot(roots: GuardRoots): Snapshot {
  const snap: Record<string, number | 'missing'> = {}
  for (const name of list(roots.launchAgents)) {
    if (/jazz/i.test(name) && name.endsWith('.plist')) snap[`LaunchAgents/${name}`] = mtime(join(roots.launchAgents, name))
  }
  snap['scripts/alarms.json'] = mtime(join(roots.scripts, 'alarms.json'))
  const stateRoot = join(roots.scripts, 'state')
  snap['scripts/state/'] = mtime(stateRoot)
  const walk = (dir: string, rel: string): void => {
    for (const name of list(dir)) {
      const p = join(dir, name)
      const key = `scripts/state/${rel}${name}`
      snap[key] = mtime(p)
      try {
        const st = lstatSync(p)
        if (st.isDirectory()) walk(p, `${rel}${name}/`)
      } catch {
        // 사이에 지워짐
      }
    }
  }
  walk(stateRoot, '')
  return snap
}

/** 두 스냅샷의 차이 (순수 함수). 빈 배열이면 바뀐 것 없음 */
export function diffSnapshots(before: Snapshot, after: Snapshot): string[] {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
  const out: string[] = []
  for (const k of keys) {
    const a = before[k] ?? 'missing'
    const b = after[k] ?? 'missing'
    if (a === b) continue
    if (a === 'missing') out.push(`생김: ${k}`)
    else if (b === 'missing') out.push(`사라짐: ${k}`)
    else out.push(`바뀜: ${k}`)
  }
  return out
}
