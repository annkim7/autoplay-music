/**
 * "적용된 값"을 API만으로 얻기 (M5 2단계, 남경 님 결정 Q-M5-1 → B, #45). 순수 함수: electron·fs 없음.
 *
 * 설치 폴더의 파일을 읽지 않고, `/api/status`의 `agent`(등록된 예약)와 `/api/config`(이름)만 씁니다.
 * - `agent` 형식(`jazz_settings.py:405-407`): 예약마다 `"<Label>\n   <StartCalendarInterval의 Python repr>"`,
 *   없으면 `"등록된 예약 없음"`. 들여쓰지 않은 줄이 라벨, 바로 다음 들여쓴 줄이 시각입니다.
 * - 다음 알람의 기준은 `<PREFIX><id>.start` 라벨뿐입니다. `.stop`은 종료 시간이 시작보다 이르면 요일을 하루
 *   민 값이라(`:143-145` `shift_days`) 시작 요일로 쓰면 안 됩니다. 꺼진 알람은 등록이 없으므로(`:141`) 자연히 빠집니다.
 * - 시각 repr은 `calendar()`(`:133-136`)가 만드는 두 모양뿐입니다.
 *   - 매일: `{'Hour': 8, 'Minute': 0}` (Weekday 없음, `:135`)
 *   - 요일별: `[{'Hour': 8, 'Minute': 0, 'Weekday': 1}, …]` (`:136`, 키 순서는 plistlib 저장 순서라 가정하지 않음)
 *   그 밖의 모양(`None`, Hour·Minute 없음 = launchd의 "매시"류 와일드카드, Day·Month 같은 모르는 키, 정수가 아닌 값,
 *   범위 밖 숫자, 빈 목록)은 **건너뜁니다**(fail-closed: 잘못 해석해 엉뚱한 시각을 보여 주지 않음).
 * - 요일 번호: `LAUNCHD_WEEKDAY`(`:35`) M=1 T=2 W=3 R=4 F=5 S=6 U=0. launchd는 7도 일요일로 보므로 7→U도 받습니다.
 * - 이름은 `/api/config`의 같은 id에서(없거나 비면 id). config는 초안이라 이름만 빌리고 시각·요일은 쓰지 않습니다.
 */
import { DAY_LETTERS } from './nextAlarm'
import type { NextAlarmInput } from './nextAlarm'

const ID_RE = /^[a-z0-9_-]{1,32}$/
const TEST_ID = 'test'
const MAX_REPR = 4096

/** launchd Weekday → MTWRFSU 문자 (jazz_settings.py:35의 역방향 + 7=일) */
const WEEKDAY_LETTER: Readonly<Record<number, string>> = { 0: 'U', 1: 'M', 2: 'T', 3: 'W', 4: 'R', 5: 'F', 6: 'S', 7: 'U' }

export interface AgentEntry {
  readonly label: string
  /** 라벨 다음 들여쓴 줄(공백 제거). 없으면 '' */
  readonly interval: string
}

/** `agent` 텍스트 → (라벨, 시각 repr) 목록. 같은 라벨이 여러 번이면 처음 것만. */
export function parseAgentEntries(agent: string): AgentEntry[] {
  if (typeof agent !== 'string' || agent.trim() === '등록된 예약 없음') return []
  const out: AgentEntry[] = []
  const lines = agent.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    if (!line || /^\s/.test(line)) continue
    const label = line.trim()
    const next = lines[i + 1] ?? ''
    const interval = /^\s/.test(next) ? next.trim() : ''
    if (label && !out.some((e) => e.label === label)) out.push({ label, interval })
  }
  return out
}

export interface CalendarSlot {
  readonly hour: number
  readonly minute: number
  /** 없으면 매일 */
  readonly weekday?: number
}

type Tok = '{' | '}' | '[' | ']' | ',' | ':' | { key: string } | { int: number } | { other: string }

function tokenize(s: string): Tok[] | null {
  const re = /\s*(?:([{}[\],:])|'([A-Za-z]{1,16})'|(-?\d{1,6})|([A-Za-z_]\w*|\S))/y
  const out: Tok[] = []
  let pos = 0
  while (pos < s.length) {
    if (/^\s*$/.test(s.slice(pos))) break
    re.lastIndex = pos
    const m = re.exec(s)
    if (!m) return null
    pos = re.lastIndex
    if (m[1] !== undefined) out.push(m[1] as Tok)
    else if (m[2] !== undefined) out.push({ key: m[2] })
    else if (m[3] !== undefined) out.push({ int: Number(m[3]) })
    else out.push({ other: m[4] ?? '' })
  }
  return out
}

/**
 * `StartCalendarInterval`의 Python repr을 엄격하게 읽습니다. 모르는 모양이면 null.
 * 받는 것: dict 하나 또는 dict 1개 이상의 list. dict의 키는 Hour·Minute(필수)·Weekday(선택)만, 값은 정수.
 */
export function parseCalendarInterval(repr: string): CalendarSlot[] | null {
  if (typeof repr !== 'string' || repr.length === 0 || repr.length > MAX_REPR) return null
  const toks = tokenize(repr)
  if (!toks) return null
  let i = 0
  const peek = (): Tok | undefined => toks[i]
  const take = (t: '{' | '}' | '[' | ']' | ',' | ':'): boolean => {
    if (peek() === t) {
      i++
      return true
    }
    return false
  }
  const dict = (): CalendarSlot | null => {
    if (!take('{')) return null
    const seen: Record<string, number> = {}
    for (;;) {
      const k = peek()
      if (typeof k !== 'object' || !('key' in k)) return null
      i++
      if (!take(':')) return null
      const v = peek()
      if (typeof v !== 'object' || !('int' in v)) return null
      i++
      if (k.key in seen) return null
      seen[k.key] = v.int
      if (take('}')) break
      if (!take(',')) return null
    }
    const keys = Object.keys(seen)
    if (keys.some((k) => k !== 'Hour' && k !== 'Minute' && k !== 'Weekday')) return null
    const hour = seen['Hour']
    const minute = seen['Minute']
    const weekday = seen['Weekday']
    if (hour === undefined || minute === undefined) return null
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null
    if (weekday !== undefined && !(weekday in WEEKDAY_LETTER)) return null
    return weekday === undefined ? { hour, minute } : { hour, minute, weekday }
  }
  let slots: CalendarSlot[] = []
  if (peek() === '[') {
    i++
    for (;;) {
      const d = dict()
      if (!d) return null
      slots.push(d)
      if (take(']')) break
      if (!take(',')) return null
    }
  } else {
    const d = dict()
    if (!d) return null
    slots = [d]
  }
  if (i !== toks.length || slots.length === 0) return null
  return slots
}

const pad2 = (n: number): string => String(n).padStart(2, '0')

/** 시각 묶음 → nextAlarm 입력. 같은 HH:MM끼리 요일을 모으고, Weekday 없는 칸이 있으면 그 시각은 매일. */
function slotsToInputs(id: string, name: string, slots: readonly CalendarSlot[]): NextAlarmInput[] {
  const byTime = new Map<string, Set<string>>()
  for (const s of slots) {
    const t = `${pad2(s.hour)}:${pad2(s.minute)}`
    const set = byTime.get(t) ?? new Set<string>()
    if (s.weekday === undefined) for (const c of DAY_LETTERS) set.add(c)
    else set.add(WEEKDAY_LETTER[s.weekday] ?? '')
    byTime.set(t, set)
  }
  return [...byTime.entries()].map(([start, set]) => ({
    id,
    name,
    enabled: true,
    start,
    days: [...DAY_LETTERS].filter((c) => set.has(c)).join(''),
  }))
}

/** 라벨이 `<prefix><id>.(start|stop)`이면 [id, 종류] */
export function labelId(label: string, prefix: string): { id: string; kind: 'start' | 'stop' } | null {
  if (!prefix || !label.startsWith(prefix)) return null
  const m = /^(.+)\.(start|stop)$/.exec(label.slice(prefix.length))
  const id = m?.[1]
  if (!m || id === undefined || !ID_RE.test(id)) return null
  return { id, kind: m[2] as 'start' | 'stop' }
}

/**
 * 등록된 예약(`agent`)에서 "적용된 알람" 목록을 만듭니다(nextAlarm 입력). 라벨 순서를 유지합니다.
 * @param names `/api/config`의 알람(이름만 빌림)
 */
export function appliedAlarmsFromAgent(
  agent: string,
  prefix: string,
  names: readonly { readonly id: string; readonly name: string }[] = [],
): NextAlarmInput[] {
  const out: NextAlarmInput[] = []
  for (const e of parseAgentEntries(agent)) {
    const li = labelId(e.label, prefix)
    if (!li || li.kind !== 'start' || li.id === TEST_ID) continue
    const slots = parseCalendarInterval(e.interval)
    if (!slots) continue
    const name = names.find((a) => a.id === li.id)?.name.trim() || li.id
    out.push(...slotsToInputs(li.id, name, slots))
  }
  return out
}

/** 등록된 시작 예약(`<PREFIX><id>.start`, `test` 제외)의 id. 시각을 읽을 수 없는 예약도 셉니다 */
export function registeredStartIds(agent: string, prefix: string): string[] {
  const out: string[] = []
  for (const e of parseAgentEntries(agent)) {
    const li = labelId(e.label, prefix)
    if (li && li.kind === 'start' && li.id !== TEST_ID && !out.includes(li.id)) out.push(li.id)
  }
  return out
}

/**
 * 정지 ② 대상 id (Q-M5-1 B): 등록된 예약 라벨(`.start`·`.stop`)의 id ∪ `/api/config` 알람 id.
 * 형식에 맞는 id만, `test` 제외(정지 ①이 처리), 중복 제거, 처음 나온 순서. 24시간 판단은 jazz.sh에 맡깁니다.
 */
export function stopTargetIds(agent: string, prefix: string, configIds: readonly string[]): string[] {
  const out: string[] = []
  const add = (id: string): void => {
    if (ID_RE.test(id) && id !== TEST_ID && !out.includes(id)) out.push(id)
  }
  for (const e of parseAgentEntries(agent)) {
    const li = labelId(e.label, prefix)
    if (li) add(li.id)
  }
  for (const id of configIds) if (typeof id === 'string') add(id)
  return out
}
