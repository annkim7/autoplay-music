/**
 * Tray "다음 알람" 계산 (ADR-0003 2절, M5). 순수 함수: electron·fs를 쓰지 않고, 입력은 이미 정리된 알람 목록입니다.
 * 입력은 호출자가 만듭니다. 앱에서는 등록된 예약(`/api/status` agent, Q-M5-1 B)으로 만든 "적용된 값"입니다(agentSchedule.ts).
 *
 * 규칙 (test/nextAlarm.test.ts가 고정)
 * - 후보: `enabled === true`, `start`가 `HH:MM`(서버 TIME_RE, jazz_settings.py:36), `days`가 비어 있지 않고
 *   `MTWRFSU` 문자만. 하나라도 어긋나면 그 알람은 건너뜁니다(예외를 던지지 않음).
 * - 요일 문자: M월 T화 W수 R목 F금 S토 U일. 근거 jazz.sh:180-182 (`date +%u` 1=월…7=일, `ALL="MTWRFSU"`,
 *   `L=${ALL:DOW-1:1}`). JS `getDay()`(0=일)로는 `(index + 1) % 7`.
 * - **같은 분은 이미 울린 것으로 봅니다.** launchd는 그 분 0초에 실행하고 메뉴는 분 경계마다 갱신하므로,
 *   now가 08:00:00~08:00:59이면 08:00 알람은 다음 주기(다음 요일)로 넘어갑니다. 07:59:59까지는 08:00이 다음입니다.
 * - **벽시계 분 단위로 비교**합니다(epoch을 빼지 않음). 그래서 TZ·DST 전환과 무관하게 "요일 + HH:MM"이 그대로 나옵니다.
 *   `at`은 편의용 Date이고, DST로 없는 시각(예: 02:30)은 JS가 앞으로 밀 수 있습니다. 표시는 `at`이 아니라
 *   `dayLetter`·`start`로 합니다.
 * - 오늘 이미 지난 시각이고 같은 요일만 켜져 있으면 7일 뒤입니다.
 * - 동시각 여러 알람: **입력 순서**(적용된 목록 순서) 그대로 `alarms`에 모두 담습니다.
 * - 후보가 없으면 null.
 */
import type { AlarmView } from '../shared/schema'

export type NextAlarmInput = Pick<AlarmView, 'id' | 'name' | 'enabled' | 'days' | 'start'>

export const DAY_LETTERS = 'MTWRFSU'
/** DAY_LETTERS와 같은 순서의 한국어 요일 (표시용) */
export const DAY_NAMES_KO = ['월', '화', '수', '목', '금', '토', '일'] as const

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/
const DAYS_RE = /^[MTWRFSU]+$/

export interface NextAlarm {
  /** `MTWRFSU` 중 한 글자 */
  readonly dayLetter: string
  /** 알람의 `HH:MM` 그대로 */
  readonly start: string
  /** now 기준 며칠 뒤인지 (0~7) */
  readonly offsetDays: number
  /** 이 시각에 울리는 알람들 (입력 순서, 1개 이상) */
  readonly alarms: readonly NextAlarmInput[]
  /**
   * 로컬 시각 Date. **표시(메뉴 문구·Tray 제목)에 쓰지 마세요** — 표시는 `formatNextAlarm()`(= `dayLetter`·`start`)만.
   * DST로 없는 시각(봄 전환일 02:30 등)이면 JS가 03:30처럼 밀어 `start`와 달라집니다(test/nextAlarm.test.ts가 고정).
   * 정렬·비교에도 쓰지 않습니다(계산은 벽시계 분). 쓸 곳은 "대략 언제"가 필요한 비표시 용도뿐입니다.
   */
  readonly at: Date
}

/** JS getDay()(0=일) → MTWRFSU 인덱스(0=월) */
function letterIndexOf(jsDay: number): number {
  return (jsDay + 6) % 7
}

function startMinutes(start: string): number | null {
  const m = TIME_RE.exec(start)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

export function nextAlarm(alarms: readonly NextAlarmInput[], now: Date): NextAlarm | null {
  const nowKey = now.getHours() * 60 + now.getMinutes()
  const todayIdx = letterIndexOf(now.getDay())
  let bestKey = Infinity
  let best: NextAlarmInput[] = []
  for (const a of alarms) {
    if (a.enabled !== true || typeof a.days !== 'string' || !DAYS_RE.test(a.days)) continue
    const sm = typeof a.start === 'string' ? startMinutes(a.start) : null
    if (sm === null) continue
    for (let k = 0; k <= 7; k++) {
      const key = k * 1440 + sm
      if (key <= nowKey) continue
      if (!a.days.includes(DAY_LETTERS.charAt((todayIdx + k) % 7))) continue
      if (key < bestKey) {
        bestKey = key
        best = [a]
      } else if (key === bestKey) {
        best.push(a)
      }
      break
    }
  }
  if (best.length === 0) return null
  const offsetDays = Math.floor(bestKey / 1440)
  const sm = bestKey % 1440
  return {
    dayLetter: DAY_LETTERS.charAt((todayIdx + offsetDays) % 7),
    start: best[0]!.start,
    offsetDays,
    alarms: best,
    at: new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays, Math.floor(sm / 60), sm % 60),
  }
}

/** 표시용 문자열: `화 08:00 아침 재즈`. 이름이 비면 id, 동시각 여러 개면 ` 외 N개` */
export function formatNextAlarm(n: NextAlarm): string {
  const day = DAY_NAMES_KO[DAY_LETTERS.indexOf(n.dayLetter)] ?? n.dayLetter
  const first = n.alarms[0]
  const name = first ? first.name.trim() || first.id : ''
  const more = n.alarms.length > 1 ? ` 외 ${n.alarms.length - 1}개` : ''
  return `${day} ${n.start} ${name}${more}`
}
