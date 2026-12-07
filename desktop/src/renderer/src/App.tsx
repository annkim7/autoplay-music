import { useEffect, useState } from 'react'

export function App() {
  const [version, setVersion] = useState<string | null>(null)

  useEffect(() => {
    window.jazz
      .getVersion()
      .then(setVersion)
      .catch(() => setVersion(null))
  }, [])

  return (
    <main className="app">
      <h1>Autoplay Jazz</h1>
      <p>M1 골격 — 설정 화면은 M3부터</p>
      {version && <p className="version">v{version}</p>}
    </main>
  )
}
