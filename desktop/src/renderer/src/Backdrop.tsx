/**
 * 배경 세 겹(#65): 연기 이미지(라이트/다크) · 4px 가로줄 · 필름 질감(feTurbulence). 모두 장식이라 aria-hidden, 누를 수 없음.
 * 이미지는 import로 넣어 빌드 결과 ./assets/ 아래 파일이 됩니다(CSP img-src 'self', renderer fetch 금지 규칙).
 */
import smokeLight from './assets/smoke-light.webp'
import smokeDark from './assets/smoke-dark.webp'

export function Backdrop() {
  return (
    <div className="backdrop" aria-hidden="true">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcSet={smokeDark} />
        <img src={smokeLight} alt="" />
      </picture>
      <div className="scanlines" />
      <svg className="grain" xmlns="http://www.w3.org/2000/svg">
        <filter id="grain-filter">
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" stitchTiles="stitch" />
          <feColorMatrix type="saturate" values="0" />
        </filter>
        <rect width="100%" height="100%" filter="url(#grain-filter)" />
      </svg>
    </div>
  )
}
