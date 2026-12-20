/**
 * 분할 버튼(#67, 화면 모드). `role="radiogroup"` 안에 `role="radio"` 버튼들. 선택된 칸만 Tab으로 들어가고(roving tabindex),
 * 좌우 화살표·Home·End로 옮기면서 바로 고릅니다(WAI-ARIA radio group).
 */
import { useRef } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'

export interface SegmentOption<T extends string> {
  readonly value: T
  readonly label: string
  readonly icon?: ReactNode
}

export function Segmented<T extends string>(p: {
  label: string
  options: readonly SegmentOption<T>[]
  value: T
  onChange: (v: T) => void
  disabled?: boolean | undefined
  describedBy?: string | undefined
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    // 기준은 지금 포커스된 칸(저장 응답 전에 화살표를 연달아 눌러도 차례로 옮겨 감). 없으면 선택된 칸
    const focused = refs.current.findIndex((el) => el !== null && el === document.activeElement)
    const i = focused >= 0 ? focused : p.options.findIndex((o) => o.value === p.value)
    const n = p.options.length
    const next = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? (i + 1) % n : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? (i - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1
    if (next < 0) return
    e.preventDefault()
    const o = p.options[next]
    if (!o) return
    p.onChange(o.value)
    refs.current[next]?.focus()
  }
  return (
    <div className="segmented" role="radiogroup" aria-label={p.label} aria-describedby={p.describedBy} onKeyDown={onKeyDown}>
      {p.options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => {
            refs.current[i] = el
          }}
          type="button"
          role="radio"
          aria-checked={o.value === p.value}
          tabIndex={o.value === p.value ? 0 : -1}
          disabled={p.disabled}
          onClick={() => p.onChange(o.value)}
        >
          {o.icon}
          <span>{o.label}</span>
        </button>
      ))}
    </div>
  )
}
