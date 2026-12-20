/**
 * 설정 패널 상태 탭(#67, 시안 S4): `/api/status`의 문자열을 읽기 좋게 나눕니다. 원문은 패널에서 접어 둡니다.
 * - `pmset`: `pmset -g sched` 출력 그대로, 없으면 사이드카가 `(예약 없음)`(jazz_settings.py `status()`)
 * - `agent`: `라벨\n   {StartCalendarInterval}` 두 줄씩, 없으면 `등록된 예약 없음`
 * DOM 없음(test/statusView.test.ts).
 */

export interface PmsetView {
  readonly state: 'none' | 'set'
  /** 반복 깨우기 줄(예: `wakepoweron at 7:55AM weekdays only`). state가 set일 때 */
  readonly line?: string
}

// pmset 반복 이벤트 종류(man pmset: sleep, wake, poweron, shutdown, wakeorpoweron). 깨우기 계열만 봅니다.
const WAKE_LINE = /^(wakepoweron|wakeorpoweron|wake|poweron)\s+at\s+\S+/i

export function parsePmset(text: string): PmsetView {
  const lines = text.split('\n').map((l) => l.trim())
  // "Repeating power events:" 아래 줄을 먼저, 없으면 아무 깨우기 줄(일회성 예약은 "[0]  wake at ..." 모양이라 걸리지 않음)
  const start = lines.findIndex((l) => /^repeating power events/i.test(l))
  const scope = start >= 0 ? lines.slice(start + 1) : lines
  for (const l of scope) {
    if (/power events:?$/i.test(l)) break
    if (WAKE_LINE.test(l)) return { state: 'set', line: l }
  }
  return { state: 'none' }
}

export interface AgentRow {
  readonly label: string
  /** StartCalendarInterval 원문(파이썬 repr). 없으면 빈 문자열 */
  readonly schedule: string
}

/** launchd 예약 목록. 들여쓴 줄은 바로 위 라벨의 일정입니다. `등록된 예약 없음`·빈 문자열이면 빈 배열 */
export function parseAgents(text: string): AgentRow[] {
  const rows: { label: string; schedule: string }[] = []
  for (const raw of text.split('\n')) {
    if (!raw.trim()) continue
    const indented = /^\s/.test(raw)
    const last = rows[rows.length - 1]
    if (indented && last) {
      last.schedule = last.schedule ? `${last.schedule} ${raw.trim()}` : raw.trim()
    } else if (!indented) {
      if (raw.trim() === '등록된 예약 없음') continue
      rows.push({ label: raw.trim(), schedule: '' })
    }
  }
  return rows
}

/** 라벨을 화면용 두 조각으로: 본문 + 회색 `.plist`(라벨에 확장자가 없으면 붙여 보여 줌) */
export function plistName(label: string): { readonly base: string; readonly ext: string } {
  return label.endsWith('.plist') ? { base: label.slice(0, -'.plist'.length), ext: '.plist' } : { base: label, ext: '.plist' }
}
