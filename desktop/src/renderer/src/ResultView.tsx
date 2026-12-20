import type { ReactNode } from 'react'
import type { ApiResult } from '../../shared/schema'

export type Load<T> = { state: 'idle' } | { state: 'loading' } | { state: 'done'; result: ApiResult<T> }

export function ResultView<T>(props: { load: Load<T>; children: (v: T) => ReactNode }) {
  const { load } = props
  if (load.state === 'idle') return <p className="sub">설정 서버가 준비되면 불러옵니다.</p>
  if (load.state === 'loading') return <p className="sub">불러오는 중…</p>
  if (!load.result.ok) return <p className="error-text">{load.result.error.message}</p>
  return <>{props.children(load.result.value)}</>
}
