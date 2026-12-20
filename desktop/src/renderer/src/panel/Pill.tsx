/** 상태 알약(#67): 흑백만. `on`이면 채운 점, 아니면 테두리 점. 글자는 ON · NONE · DEV 처럼 영문 대문자 */
export function Pill(p: { on: boolean; children: string; title?: string | undefined }) {
  return (
    <span className={p.on ? 'state-pill on' : 'state-pill'} title={p.title}>
      <span className="dot" aria-hidden="true" />
      {p.children}
    </span>
  )
}
