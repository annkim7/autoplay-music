/**
 * 위쪽 두 줄(#65): 왼쪽 상태 문구(`statusPhrase`, #65-D8), 오른쪽 `NOW 21 : 14 · NEXT IN 10H 46M`.
 * NEXT IN은 메뉴 막대와 같은 "적용된 예약" 기준(Tray 상태의 `nextDayLetter`·`nextTime`)을 벽시계로 계산합니다.
 */
import { minutesUntil, nextInPhrase, nowPhrase, statusPhrase } from '../draft'
import type { DraftAlarm } from '../draft'
import type { TrayStateView } from '../../../shared/tray'

export function HeaderLines(p: { alarm: DraftAlarm | undefined; tray: TrayStateView | undefined; now: Date }) {
  const next = p.tray ? nextInPhrase(minutesUntil(p.tray.nextDayLetter, p.tray.nextTime, p.now)) : 'NEXT · …'
  return (
    <>
      <div className="caps status-line">{p.alarm ? statusPhrase(p.alarm) : 'NO ALARMS · YOUTUBE'}</div>
      <div className="caps now-line" title="메뉴 막대와 같은 기준(실제로 등록된 예약)입니다">
        {nowPhrase(p.now)} · {next}
      </div>
    </>
  )
}
