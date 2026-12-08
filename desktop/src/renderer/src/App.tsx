/**
 * 읽기 화면 (M3). 설정·상태를 보여 주고 배너로 경고합니다. 편집·저장·적용은 M4.
 * renderer는 `window.jazz`(contextBridge)만 씁니다. fetch·포트·토큰을 모릅니다(S22).
 */
import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { ApiResult, AppStateView, ConfigView, StatusView } from '../../shared/schema'
import { banners } from './banners'

const DAY_LABELS: Array<[string, string]> = [
  ['M', '월'],
  ['T', '화'],
  ['W', '수'],
  ['R', '목'],
  ['F', '금'],
  ['S', '토'],
  ['U', '일'],
]

function dayText(days: string): string {
  if (days === 'MTWRFSU') return '매일'
  return DAY_LABELS.filter(([c]) => days.includes(c))
    .map(([, l]) => l)
    .join(' ')
}

type Load<T> = { state: 'idle' } | { state: 'loading' } | { state: 'done'; result: ApiResult<T> }

export function App() {
  const [version, setVersion] = useState<string | null>(null)
  const [app, setApp] = useState<AppStateView | undefined>()
  const [config, setConfig] = useState<Load<ConfigView>>({ state: 'idle' })
  const [status, setStatus] = useState<Load<StatusView>>({ state: 'idle' })

  const refresh = useCallback(() => {
    setConfig({ state: 'loading' })
    setStatus({ state: 'loading' })
    void window.jazz.getConfig().then((result) => setConfig({ state: 'done', result }))
    void window.jazz.getStatus().then((result) => setStatus({ state: 'done', result }))
  }, [])

  useEffect(() => {
    window.jazz
      .getVersion()
      .then(setVersion)
      .catch(() => setVersion(null))
    void window.jazz.getAppState().then(setApp)
    return window.jazz.onAppState(setApp)
  }, [])

  const ready = app?.sidecar.state === 'ready'
  useEffect(() => {
    if (ready) refresh()
  }, [ready, refresh])

  const cfg = config.state === 'done' && config.result.ok ? config.result.value : undefined
  const list = banners(app, cfg)

  return (
    <main className="app">
      <header className="top">
        <h1>Autoplay Jazz</h1>
        <div className="meta">
          {app && <span className="mode">모드: {app.mode}</span>}
          {version && <span className="version">v{version}</span>}
          <button type="button" onClick={refresh} disabled={!ready}>
            새로고침
          </button>
        </div>
      </header>

      {list.map((b) => (
        <section key={b.id} className={`banner ${b.level}`} role={b.level === 'error' ? 'alert' : 'status'}>
          <strong>{b.title}</strong>
          {b.lines.map((l, i) => (
            <div key={i} className="line">
              {l}
            </div>
          ))}
        </section>
      ))}

      <section className="card">
        <h2>알람 설정 (읽기 전용)</h2>
        <ResultView load={config}>
          {(c) => (
            <>
              <p className="sub">미리 깨우기: {c.wake_lead_min || '-'}분</p>
              <table>
                <thead>
                  <tr>
                    <th>이름</th>
                    <th>켜짐</th>
                    <th>시작</th>
                    <th>종료</th>
                    <th>요일</th>
                    <th>검색어</th>
                    <th>볼륨</th>
                    <th>깨우기</th>
                  </tr>
                </thead>
                <tbody>
                  {c.alarms.map((a, i) =>
                    a.malformed ? (
                      <tr key={i}>
                        <td colSpan={8}>(읽을 수 없는 항목)</td>
                      </tr>
                    ) : (
                      <tr key={i}>
                        <td>{a.name}</td>
                        <td>{a.enabled ? '예' : '아니요'}</td>
                        <td>{a.start}</td>
                        <td>{a.end || '-'}</td>
                        <td>{dayText(a.days)}</td>
                        <td className="query">{a.query}</td>
                        <td>{a.volume || '-'}</td>
                        <td>{a.wake ? '예' : ''}</td>
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
            </>
          )}
        </ResultView>
      </section>

      <section className="card">
        <h2>상태</h2>
        <ResultView load={status}>
          {(s) => (
            <>
              <h3>Mac 깨우기 (pmset)</h3>
              <pre>{s.pmset}</pre>
              <h3>launchd 예약</h3>
              <pre>{s.agent}</pre>
              <h3>최근 로그</h3>
              <pre>{s.log || '(로그 없음)'}</pre>
            </>
          )}
        </ResultView>
      </section>
    </main>
  )
}

function ResultView<T>(props: { load: Load<T>; children: (v: T) => ReactNode }) {
  const { load } = props
  if (load.state === 'idle') return <p className="sub">설정 서버가 준비되면 불러옵니다.</p>
  if (load.state === 'loading') return <p className="sub">불러오는 중…</p>
  if (!load.result.ok) return <p className="error-text">{load.result.error.message}</p>
  return <>{props.children(load.result.value)}</>
}
