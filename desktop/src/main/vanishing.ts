/**
 * 사라지는 예약 판정 (안전 규칙 S17, 순수 함수).
 *
 * "적용하면 없어지는 예약" = **지금 launchd 쪽에 등록돼 있는 예약** 중 새 설정을 적용한 뒤에는 없는 것.
 *
 * 비교 기준을 `/api/config`의 알람으로 잡지 않는 이유: 그것은 `alarms.json`(초안)이라, 알람을 지우고 "저장(초안)"한 뒤
 * 적용하면 초안과 새 설정이 같아 아무것도 사라지지 않는 것처럼 보입니다. 그래서 서버가 보여 주는 **등록된 예약 목록**
 * (`/api/status`의 `agent`, `jazz_settings.py:405-413`: 이 폴더의 `jazz.sh`를 실행하거나 라벨이 `PREFIX`로 시작하는
 * plist)을 씁니다. 적용(`apply_launchd`, :238-289)은 이 목록에서
 * - 라벨이 `PREFIX`로 시작하고 새 설정이 원하는 라벨(`desired_agents`, :138-146)에 없으면 지우고,
 * - `PREFIX`가 아니지만 이 `jazz.sh`를 실행하는 예전 예약(com.user.jazz 등)은 백업 후 지웁니다.
 * 이 둘을 모두 "사라지는 예약"으로 봅니다.
 *
 * `desired_agents`와 같은 규칙: 켜진 알람만 `<PREFIX><id>.start`, 종료 시간이 있으면 `.stop`도. 꺼진 알람의 예약도
 * 사라지므로 경고 대상입니다. id가 서버 규칙(`[a-z0-9_-]{1,32}`, `test` 제외)에 맞지 않으면 서버가 새 id를 붙이므로
 * 그 알람은 "새 예약"이고, 기존 예약과 겹치지 않습니다.
 */
import type { AlarmView, SettingsInput } from '../shared/schema'

const ID_RE = /^[a-z0-9_-]{1,32}$/
const TEST_ID = 'test'

export type VanishReason = 'deleted' | 'disabled' | 'end-cleared' | 'legacy'

export interface VanishingItem {
  readonly label: string
  readonly reason: VanishReason
  readonly id?: string
  /** 사람이 알아볼 이름(현재 설정이나 새 설정에서 찾음) */
  readonly name?: string
}

/** launchd 라벨 접두사 (`jazz_settings.py:28`, `getpass.getuser()`는 LOGNAME부터 읽음). sandbox는 `jazzdev` */
export function labelPrefix(user: string): string {
  return `com.${user}.jazz.`
}

/**
 * `/api/status`의 `agent` 텍스트에서 라벨만 뽑습니다. 형식(:406-407): 예약마다 `"<Label>\n   <StartCalendarInterval>"`,
 * 없으면 `"등록된 예약 없음"`. 들여쓰지 않은 줄이 라벨입니다.
 */
export function parseAgentLabels(agent: string): string[] {
  if (agent.trim() === '등록된 예약 없음') return []
  const out: string[] = []
  for (const line of agent.split('\n')) {
    if (!line || /^\s/.test(line)) continue
    const label = line.trim()
    if (label && !out.includes(label)) out.push(label)
  }
  return out
}

/** 새 설정이 등록할 라벨 (`desired_agents`와 같은 규칙). 시간 비교는 서버 몫이라 `.stop` 여부만 봅니다. */
export function desiredLabels(prefix: string, next: SettingsInput): Set<string> {
  const out = new Set<string>()
  for (const a of next.alarms) {
    if (!a.enabled || !ID_RE.test(a.id) || a.id === TEST_ID) continue
    out.add(`${prefix}${a.id}.start`)
    if (a.end.trim()) out.add(`${prefix}${a.id}.stop`)
  }
  return out
}

/**
 * 사라지는 예약 목록. 빈 배열이면 경고 없이 진행합니다.
 * @param current 지금 저장된 설정의 알람(이름 표시용, 없어도 됨)
 */
export function findVanishing(
  registered: readonly string[],
  prefix: string,
  next: SettingsInput,
  current: readonly AlarmView[] = [],
): VanishingItem[] {
  const want = desiredLabels(prefix, next)
  const out: VanishingItem[] = []
  for (const label of registered) {
    if (want.has(label)) continue
    const m = label.startsWith(prefix) ? /^(.+)\.(start|stop)$/.exec(label.slice(prefix.length)) : null
    const id = m?.[1]
    if (!m || id === undefined || !ID_RE.test(id)) {
      out.push({ label, reason: 'legacy' })
      continue
    }
    const inNext = next.alarms.find((a) => a.id === id)
    const name = inNext?.name || current.find((a) => a.id === id)?.name || undefined
    const reason: VanishReason = !inNext ? 'deleted' : !inNext.enabled ? 'disabled' : m[2] === 'stop' ? 'end-cleared' : 'deleted'
    out.push({ label, reason, id, ...(name ? { name } : {}) })
  }
  return out
}

const REASON_TEXT: Record<VanishReason, string> = {
  deleted: '알람 삭제',
  disabled: '알람 끔',
  'end-cleared': '종료 시간 지움',
  legacy: '예전 이름의 예약(백업 후 제거)',
}

/** 네이티브 확인 대화상자에 넣을 줄 */
export function describeVanishing(items: readonly VanishingItem[]): string[] {
  return items.map((i) => `· ${i.name ? `${i.name} — ` : ''}${i.label} (${REASON_TEXT[i.reason]})`)
}
