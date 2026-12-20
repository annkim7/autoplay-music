/** 검색어(#65): 라벨 + 밑줄 입력. 길이 제한은 지금 화면과 같이 200자 */
export function SearchField(p: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="search-group">
      <label htmlFor="poster-query" className="caps">
        Search on YouTube · <span className="ko">검색어</span>
      </label>
      <input id="poster-query" type="text" value={p.value} maxLength={200} onChange={(e) => p.onChange(e.target.value)} />
    </div>
  )
}
