/**
 * 켜짐/꺼짐 스위치(#67). 파란 기본 체크박스 대신. 진짜 `<button role="switch">`라 키보드(Space·Enter)로 바뀝니다.
 * 모양은 CSS가 `aria-checked`로 그려 상태와 모양이 어긋나지 않습니다. 보이는 크기는 시안대로(34×20 / 28×16), 누르는 영역은 CSS로 넓힘.
 */
export function Switch(p: {
  on: boolean
  onChange: (v: boolean) => void
  label: string
  size?: 'md' | 'sm'
  disabled?: boolean | undefined
  describedBy?: string | undefined
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={p.on}
      aria-label={p.label}
      aria-describedby={p.describedBy}
      disabled={p.disabled}
      className={`switch ${p.size ?? 'md'}`}
      onClick={() => p.onChange(!p.on)}
    >
      <span className="knob" aria-hidden="true" />
    </button>
  )
}
