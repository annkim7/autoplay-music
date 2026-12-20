/**
 * −/+ 원 버튼 + 가운데 숫자 입력(#67, 미리 깨우기). 숫자 자리도 진짜 `<input>`이라 직접 고칠 수 있습니다.
 * `label.lead`는 e2e(quit.spec 5d)가 찾는 자리라 감싸는 label에 그 클래스를 둡니다.
 */
import { IconMinus, IconPlus } from './Icons'

export function Stepper(p: { value: string; onChange: (v: string) => void; onStep: (delta: number) => void; label: string; unit: string }) {
  return (
    <div className="stepper">
      <button type="button" className="round" aria-label={`${p.label} 1 줄이기`} onClick={() => p.onStep(-1)}>
        <IconMinus />
      </button>
      <label className="lead">
        <input type="text" inputMode="numeric" size={2} value={p.value} aria-label={p.label} onChange={(e) => p.onChange(e.target.value)} />
      </label>
      <button type="button" className="round" aria-label={`${p.label} 1 늘리기`} onClick={() => p.onStep(1)}>
        <IconPlus />
      </button>
      <span className="unit" aria-hidden="true">
        {p.unit}
      </span>
    </div>
  )
}
