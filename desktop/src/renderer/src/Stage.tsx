/**
 * 1440×900 포스터 무대를 창 크기에 맞춰 비율대로 줄입니다(#65). 디자인이 절대 좌표라 무대 안은 원본 픽셀 그대로 씁니다.
 * 남는 여백은 바깥 상자(.stage-frame)의 가운데 정렬로 숨기고, 배경은 무대 밖(창 전체)에 깝니다(Backdrop).
 */
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { STAGE, stageScale } from './draft'

export function Stage(props: { children: ReactNode }) {
  const [scale, setScale] = useState(() => stageScale(window.innerWidth, window.innerHeight))
  useEffect(() => {
    const onResize = () => setScale(stageScale(window.innerWidth, window.innerHeight))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return (
    <div className="stage-frame">
      <div className="stage-box" style={{ width: STAGE.width * scale, height: STAGE.height * scale }}>
        <div className="stage" style={{ transform: `scale(${scale})` }}>
          {props.children}
        </div>
      </div>
    </div>
  )
}
