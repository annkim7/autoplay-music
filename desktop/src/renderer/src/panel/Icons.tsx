/**
 * 설정 패널 아이콘(#67). 시안은 글자(◐ ☼ ☾ ▷ ■ ×)로 그렸지만 글꼴에 따라 모양이 바뀌지 않게 작은 인라인 SVG로 둡니다.
 * 선 1.25px, currentColor, 모두 장식이라 aria-hidden(이름은 버튼 글자·aria-label이 맡음). 에셋 파일·data: URL 없음.
 */
const base = { width: 12, height: 12, viewBox: '0 0 12 12', 'aria-hidden': true, focusable: false } as const

export const IconClose = () => (
  <svg {...base} fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinecap="round">
    <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
  </svg>
)
export const IconPlay = () => (
  <svg {...base} fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinejoin="round">
    <path d="M3 2l7 4-7 4z" />
  </svg>
)
export const IconStop = () => (
  <svg {...base} fill="currentColor">
    <rect x="2" y="2" width="8" height="8" />
  </svg>
)
export const IconSystem = () => (
  <svg {...base} fill="none" stroke="currentColor" strokeWidth={1.25}>
    <circle cx="6" cy="6" r="4.4" />
    <path d="M6 1.6a4.4 4.4 0 0 1 0 8.8z" fill="currentColor" />
  </svg>
)
export const IconSun = () => (
  <svg {...base} fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinecap="round">
    <circle cx="6" cy="6" r="2" />
    <path d="M6 .8v1.4M6 9.8v1.4M.8 6h1.4M9.8 6h1.4M2.3 2.3l1 1M8.7 8.7l1 1M2.3 9.7l1-1M8.7 3.3l1-1" />
  </svg>
)
export const IconMoon = () => (
  <svg {...base} fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinejoin="round">
    <path d="M9.6 7.6A4.4 4.4 0 0 1 4.4 2.4a4.4 4.4 0 1 0 5.2 5.2z" />
  </svg>
)
export const IconMinus = () => (
  <svg {...base} fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinecap="round">
    <path d="M3 6h6" />
  </svg>
)
export const IconPlus = () => (
  <svg {...base} fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinecap="round">
    <path d="M3 6h6M6 3v6" />
  </svg>
)
