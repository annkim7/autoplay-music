/**
 * start/end 라벨 + 큰 숫자 + ± 버튼(#65). ± 한 번에 5분(`TIME_STEP_MIN`), 24시간을 넘으면 돕니다(`shiftTime`).
 * 큰 숫자 위에 투명한 `<input type="time">`을 겹쳐 두어 눌러서 직접 입력할 수도 있습니다(키보드·스크린 리더는 이 입력을 씀).
 * end가 비면 "—"와 + 버튼만 보이고, +를 누르면 시작 + 30분이 들어갑니다(`defaultEnd`).
 */
import { shiftTime, TIME_STEP_MIN } from '../draft'

export interface TimeBlockProps {
  readonly kind: 'start' | 'end'
  readonly value: string
  /** 빈 end에 + 를 눌렀을 때 넣을 값 */
  readonly emptyValue?: string
  readonly onChange: (v: string) => void
  /** 디자인 좌표(1440×900 무대): 라벨, 큰 숫자, ± 묶음 */
  readonly label: { left: number; top: number }
  readonly big: { left: number; top: number }
  readonly steppers: { left: number; top: number }
}

const KO = { start: '시작', end: '종료' } as const

export function TimeBlock(p: TimeBlockProps) {
  const ko = KO[p.kind]
  const empty = p.value === ''
  return (
    <div className="time-block" style={{ left: 0, top: 0 }}>
      <span className="small-label" style={p.label}>
        {p.kind}
      </span>
      <div className={empty ? 'big empty' : 'big'} style={p.big}>
        <span aria-hidden="true">{empty ? '—' : p.value}</span>
        <input
          className="time-input"
          type="time"
          aria-label={`${ko} 시각`}
          value={p.value}
          required={p.kind === 'start'}
          onChange={(e) => p.onChange(e.target.value)}
        />
      </div>
      <div className="steppers" style={p.steppers}>
        <button
          type="button"
          className="round"
          aria-label={`${ko} ${TIME_STEP_MIN}분 늦추기`}
          onClick={() => p.onChange(empty ? (p.emptyValue ?? '') : shiftTime(p.value, TIME_STEP_MIN))}
        >
          +
        </button>
        {!empty && (
          <button type="button" className="round" aria-label={`${ko} ${TIME_STEP_MIN}분 당기기`} onClick={() => p.onChange(shiftTime(p.value, -TIME_STEP_MIN))}>
            −
          </button>
        )}
      </div>
    </div>
  )
}
