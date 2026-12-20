/**
 * 24시간 타임라인(#65): 눈금 25개(0·6·12·18·24시는 큰 눈금), 알람 막대(선택 --ink, 나머지 --other-alarm), 지금 선, 아래 라벨 줄.
 * 막대를 누르면 그 알람을 고릅니다. 계산은 draft.ts의 `timelineBars`·`timelineLabels`(테스트 있음).
 */
import { timelineBars, timelineLabels } from '../draft'
import type { DraftAlarm } from '../draft'

export function Timeline(p: { alarms: readonly DraftAlarm[]; selectedKey: string | undefined; nowMin: number; onSelect: (key: string) => void }) {
  const bars = timelineBars(p.alarms, p.selectedKey)
  const labels = timelineLabels(bars, p.nowMin)
  return (
    <div className="timeline" role="group" aria-label="24시간 타임라인">
      <div className="ticks" aria-hidden="true">
        {Array.from({ length: 25 }, (_, h) => (
          <span key={h} className={h % 6 === 0 ? 'tick major' : 'tick'} style={{ left: `${(h / 24) * 100}%` }} />
        ))}
      </div>
      <div className="ticks">
        {bars.map((b) => (
          <button
            key={`${b.key}${b.continued ? '-2' : ''}`}
            type="button"
            className={b.selected ? 'bar selected' : 'bar'}
            style={{ left: `${b.left}%`, width: `${b.width}%` }}
            // 자정 넘김 알람의 두 번째 조각은 같은 이름이 두 번 읽히지 않게 접근성 트리에서 뺍니다(클릭만 유지)
            aria-label={b.continued ? undefined : `${b.name.trim() || '이름 없는 알람'} 선택`}
            aria-pressed={b.continued ? undefined : b.selected}
            aria-hidden={b.continued || undefined}
            tabIndex={b.continued ? -1 : 0}
            onClick={() => p.onSelect(b.key)}
          />
        ))}
        <span className="now-mark" aria-hidden="true" style={{ left: `${(p.nowMin / 1440) * 100}%` }} />
      </div>
      <div className="labels" aria-hidden="true">
        {labels.map((l) => (
          <span key={`${l.kind}-${l.text}-${l.pos}`} className={`${l.kind}${l.align === 'right' ? ' right' : ''}`} style={{ left: `${l.pos}%` }}>
            {l.text}
          </span>
        ))}
      </div>
    </div>
  )
}
