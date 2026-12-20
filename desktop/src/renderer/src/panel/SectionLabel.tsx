/** 섹션 머리(#67): 영문 라벨(장식) + 한글 이름(h3, 스크린 리더가 섹션을 건너뛸 수 있게) + 오른쪽 덧붙임(예: "2개") */
import type { ReactNode } from 'react'

export function SectionLabel(p: { en: string; ko: ReactNode; id?: string; aside?: ReactNode }) {
  return (
    <div className="section-label">
      <span className="eyebrow" aria-hidden="true">
        {p.en}
      </span>
      <h3 id={p.id}>{p.ko}</h3>
      {p.aside !== undefined && <span className="aside">{p.aside}</span>}
    </div>
  )
}
