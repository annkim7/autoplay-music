/** 요일 버튼 7개(#65): 선택이면 채운 원(--ink 바탕, --on-ink 글자), 아니면 테두리 원. `aria-pressed`로 상태를 알립니다 */
import { DAYS, daysPhrase, toggleDay } from '../draft'

const DAY_LABEL: Record<string, string> = { M: '월', T: '화', W: '수', R: '목', F: '금', S: '토', U: '일' }

export function DayPicker(p: { days: string; onChange: (days: string) => void }) {
  return (
    <div className="days-group" role="group" aria-labelledby="days-label">
      <div id="days-label" className="caps">
        {daysPhrase(p.days)} · <span className="ko">반복</span>
      </div>
      <div className="days-row">
        {DAYS.split('').map((c) => (
          <button key={c} type="button" className="day" aria-pressed={p.days.includes(c)} onClick={() => p.onChange(toggleDay(p.days, c))}>
            {DAY_LABEL[c]}
          </button>
        ))}
      </div>
    </div>
  )
}
