/**
 * 배경(#65): P8·P10 최종 배경 이미지(라이트/다크). 연기·필름 질감·가로줄이 이미지에 함께 들어 있어
 * 따로 겹치지 않습니다(처음 계획의 세 겹은 최종 이미지와 달라 바꿈). 장식이라 aria-hidden, 누를 수 없음.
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
    </div>
  )
}
