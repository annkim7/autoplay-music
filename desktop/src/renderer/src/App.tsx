/**
 * 설정 화면 (M3 읽기 + M4 편집). renderer는 `window.jazz`(contextBridge)만 씁니다. fetch·포트·토큰을 모릅니다(S22).
 *
 * - 편집 폼은 "초안"을 고칩니다. "저장(초안)"은 alarms.json만, "저장하고 적용"은 실제 예약까지 바꿉니다.
 * - 적용할 때의 확인(복사본 경로, 사라지는 예약)과 자동 백업은 main이 네이티브 대화상자로 합니다. 이 화면은 결과만 보여 줍니다.
 * - 쓰기 버튼은 main이 정한 `writes`(읽기 전용·섞인 상태·적용 차단·준비 안 됨)에 따라 끄고 이유를 보여 줍니다.
 * - 저장하지 않은 변경이 있으면 main에 알려(setDraftDirty) 창 닫기·종료 전에 main이 확인합니다.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { ApiResult, AppStateView, ConfigView, PostView, StatusView } from '../../shared/schema'
import type { AppSettings, AppSettingsView, TrayStateView } from '../../shared/tray'
import { banners } from './banners'
import {
  appliedNextText,
  DAYS,
  draftFromConfig,
  draftStatus,
  editorLocked,
  emptyDraftReason,
  isDirty,
  isStoring,
  MAX_ALARMS,
  newAlarm,
  pendingText,
  reportedDirty,
  toAlarmInput,
  toggleDay,
  toPayload,
} from './draft'
import type { Draft, DraftAlarm, WorkingOp } from './draft'

const DAY_LABEL: Record<string, string> = { M: '월', T: '화', W: '수', R: '목', F: '금', S: '토', U: '일' }

type Load<T> = { state: 'idle' } | { state: 'loading' } | { state: 'done'; result: ApiResult<T> }

interface Outcome {
  readonly level: 'ok' | 'warn' | 'error'
  readonly title: string
  readonly lines: readonly string[]
}

const OP_DONE: Record<string, string> = { save: '저장(초안)', apply: '저장하고 적용', test: '재생 테스트', stop: '재생 정지' }

/** 쓰기 결과 → 화면 문장 */
function outcomeOf(op: string, r: ApiResult<PostView>): Outcome {
  const what = OP_DONE[op] ?? op
  if (!r.ok) {
    const e = r.error
    const level = e.kind === 'cancelled' ? 'warn' : 'error'
    return {
      level,
      title: e.kind === 'cancelled' ? `${what}: 취소함` : `${what} 실패`,
      lines: [e.message, ...(e.errors ?? []), ...(e.backup ? [`적용 전 백업: ${e.backup}`] : [])],
    }
  }
  const v = r.value
  const backup = v.backup ? [`적용 전 백업: ${v.backup}`] : []
  if (v.ok) return { level: 'ok', title: `${what} 완료`, lines: [...v.messages, ...backup] }
  if (v.partial) return { level: 'warn', title: `${what}: 일부만 적용`, lines: [...v.errors, ...backup] }
  return { level: 'error', title: `${what} 실패`, lines: [...v.errors, ...backup] }
}

export function App() {
  const [version, setVersion] = useState<string | null>(null)
  const [app, setApp] = useState<AppStateView | undefined>()
  const [config, setConfig] = useState<Load<ConfigView>>({ state: 'idle' })
  const [status, setStatus] = useState<Load<StatusView>>({ state: 'idle' })
  // 초안과 그 기준(마지막으로 불러온 저장값)을 한 상태로 둡니다(설정을 새로 받을 때 둘을 함께 봐야 하므로).
  const [form, setForm] = useState<{ draft?: Draft; baseline?: Draft }>({})
  const { draft, baseline } = form
  const setDraft = (fn: (d: Draft) => Draft) => setForm((f) => (f.draft ? { ...f, draft: fn(f.draft) } : f))
  const [working, setWorking] = useState<WorkingOp | undefined>()
  const [outcome, setOutcome] = useState<Outcome | undefined>()
  const [now, setNow] = useState(() => Date.now())

  // live-readonly(섞인 상태 포함)에서는 저장할 수 없으므로 폼 자체를 읽기 전용으로 두고 미저장도 보고하지 않습니다.
  const readOnlyMode = app?.mode === 'live-readonly'
  const dirty = !readOnlyMode && isDirty(draft, baseline)
  // 저장·적용 처리 중에는 폼 값을 이미 보냈으므로 미저장으로 보지 않습니다(종료 시 "적용 중" 확인이 먼저 뜨게, #60).
  const storing = isStoring(working)
  const shownDirty = reportedDirty(dirty, working)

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

  // M5: Tray 상태(적용됨 기준 다음 알람)와 앱 설정
  const [tray, setTray] = useState<TrayStateView | undefined>()
  const [settings, setSettings] = useState<AppSettingsView | undefined>()
  const [settingsError, setSettingsError] = useState<string | undefined>()
  useEffect(() => {
    void window.jazz.getTrayState().then(setTray)
    void window.jazz.getAppSettings().then(setSettings)
    return window.jazz.onTrayState(setTray)
  }, [])

  async function changeSetting(patch: Partial<AppSettings>) {
    setSettingsError(undefined)
    try {
      const r = await window.jazz.setAppSettings(patch)
      if (r.ok) setSettings(r.value)
      else setSettingsError(r.error)
    } catch {
      setSettingsError('앱 설정을 저장하지 못했습니다')
    }
  }

  const ready = app?.sidecar.state === 'ready'
  useEffect(() => {
    if (ready) refresh()
  }, [ready, refresh])

  // 상태(최근 로그)만 다시 받기. 준비 전에는 부르지 않음(받아 둔 로그를 오류로 덮지 않게)
  const refreshStatus = useCallback(() => {
    if (!ready) return
    void window.jazz.getStatus().then((result) => setStatus({ state: 'done', result }))
  }, [ready])

  // Tray 동작(즉시·대기 뒤)이 끝날 때마다 main이 actionSeq를 올림 → 최근 로그를 다시 받음(새 폴링 없음)
  const actionSeq = tray?.actionSeq ?? 0
  useEffect(() => {
    if (actionSeq > 0) refreshStatus()
  }, [actionSeq, refreshStatus])

  const cfg = config.state === 'done' && config.result.ok ? config.result.value : undefined

  // 설정을 새로 받으면 기준을 바꿉니다. 고치던 초안이 있으면 덮어쓰지 않습니다.
  useEffect(() => {
    if (!cfg) return
    const fresh = draftFromConfig(cfg)
    setForm((f) => ({ baseline: fresh, draft: f.draft && f.baseline && isDirty(f.draft, f.baseline) ? f.draft : fresh }))
  }, [cfg])

  // 미저장 상태를 main에 알림(창 닫기·종료 전 네이티브 확인). 저장·적용 처리 중에는 false, 끝나면 실제 값(reportedDirty)
  useEffect(() => {
    void window.jazz.setDraftDirty(shownDirty)
  }, [shownDirty])

  // 진행 중 POST 경과 시간 표시용 시계
  const pending = app?.pendingPost
  useEffect(() => {
    if (!pending) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [pending])

  const list = useMemo(() => banners(app, cfg, now), [app, cfg, now])
  const writes = app?.writes ?? { save: false, apply: false, reason: '앱 상태를 불러오는 중입니다.' }
  const st = draftStatus(shownDirty, cfg, storing)

  async function run(op: WorkingOp, fn: () => Promise<ApiResult<PostView>>, reload: boolean) {
    setWorking(op)
    setOutcome(undefined)
    try {
      const r = await fn()
      setOutcome(outcomeOf(op, r))
      if (reload && r.ok && (r.value.ok || r.value.partial)) {
        // 저장·적용이 끝나면 저장값을 다시 받아 초안 기준으로 삼습니다(실패·취소면 고치던 초안을 그대로 둠).
        setForm({})
        refresh()
      } else {
        // 취소·실패·재생 테스트·정지: 고치던 초안은 그대로 두고 상태(최근 로그)만 다시 받음
        refreshStatus()
      }
    } catch {
      setOutcome({ level: 'error', title: `${OP_DONE[op] ?? op} 실패`, lines: ['앱 내부 오류'] })
      refreshStatus()
    } finally {
      setWorking(undefined)
    }
  }

  const update = (key: string, patch: Partial<DraftAlarm>) =>
    setDraft((d) => ({ ...d, alarms: d.alarms.map((a) => (a.key === key ? { ...a, ...patch } : a)) }))
  const remove = (key: string) => setDraft((d) => ({ ...d, alarms: d.alarms.filter((a) => a.key !== key) }))
  const add = () => setDraft((d) => (d.alarms.length < MAX_ALARMS ? { ...d, alarms: [...d.alarms, newAlarm()] } : d))

  const busy = working !== undefined
  // canSave는 재생 테스트·재생 정지에도 씁니다(알람 수와 무관). 알람 0개 규칙은 저장·적용 버튼에만(Q-M5-5)
  const canSave = writes.save && !busy && !!draft
  const canApply = writes.apply && !busy && !!draft
  const emptyReason = emptyDraftReason(draft)
  const canStore = canSave && !emptyReason
  const canStoreApply = canApply && !emptyReason

  return (
    <main className="app">
      <header className="top">
        <h1>Autoplay Jazz</h1>
        <div className="meta">
          {app && <span className="mode">모드: {app.mode}</span>}
          {version && <span className="version">v{version}</span>}
          <button type="button" onClick={refresh} disabled={!ready || busy}>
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
        <h2>알람 편집 (초안)</h2>
        <ResultView load={config}>
          {() =>
            draft && (
              <>
                <div className="draft-status">
                  <span className={shownDirty ? 'tag warn' : 'tag'}>{st.draft}</span>
                  <span className={st.appliedOk ? 'tag ok' : 'tag warn'}>{st.applied}</span>
                  <span className="tag" title="메뉴 막대 Tray와 같은 기준(실제로 등록된 예약)입니다">
                    {appliedNextText(tray)}
                  </span>
                </div>
                {draft.skipped > 0 && (
                  <p className="error-text">읽을 수 없는 알람 {draft.skipped}개는 폼에 넣지 못했습니다. 저장하면 이 항목은 사라집니다.</p>
                )}
                {!writes.save || !writes.apply ? <p className="sub reason">{writes.reason}</p> : null}
                {/* 읽기 전용 모드이거나 처리 중(저장·적용·재생 테스트·정지)이면 편집 입력을 잠급니다(editorLocked) */}
                <fieldset className="editor-fields" disabled={editorLocked(readOnlyMode, working)}>
                <label className="lead">
                  미리 깨우기(분){' '}
                  <input
                    type="text"
                    inputMode="numeric"
                    size={3}
                    value={draft.wake_lead_min}
                    onChange={(e) => {
                      const v = e.target.value
                      setDraft((d) => ({ ...d, wake_lead_min: v }))
                    }}
                  />
                </label>
                <table className="editor">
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
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {draft.alarms.map((a) => (
                      <tr key={a.key}>
                        <td>
                          <input type="text" value={a.name} maxLength={40} onChange={(e) => update(a.key, { name: e.target.value })} />
                        </td>
                        <td>
                          <input type="checkbox" checked={a.enabled} onChange={(e) => update(a.key, { enabled: e.target.checked })} />
                        </td>
                        <td>
                          <input type="time" value={a.start} onChange={(e) => update(a.key, { start: e.target.value })} />
                        </td>
                        <td>
                          <input type="time" value={a.end} onChange={(e) => update(a.key, { end: e.target.value })} />
                        </td>
                        <td className="days">
                          {DAYS.split('').map((c) => (
                            <label key={c}>
                              <input type="checkbox" checked={a.days.includes(c)} onChange={() => update(a.key, { days: toggleDay(a.days, c) })} />
                              {DAY_LABEL[c]}
                            </label>
                          ))}
                        </td>
                        <td>
                          <input type="text" className="query" value={a.query} maxLength={200} onChange={(e) => update(a.key, { query: e.target.value })} />
                        </td>
                        <td>
                          <input type="text" inputMode="numeric" size={3} value={a.volume} onChange={(e) => update(a.key, { volume: e.target.value })} />
                        </td>
                        <td>
                          <input type="checkbox" checked={a.wake} onChange={(e) => update(a.key, { wake: e.target.checked })} />
                        </td>
                        <td className="row-actions">
                          <button
                            type="button"
                            disabled={!canSave}
                            title={writes.save ? '이 행의 현재 값으로 재생해 봅니다' : writes.reason}
                            onClick={() => void run('test', () => window.jazz.testPlay(toAlarmInput(a)), false)}
                          >
                            재생 테스트
                          </button>
                          <button type="button" disabled={busy} onClick={() => remove(a.key)}>
                            삭제
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="actions">
                  <button type="button" disabled={busy || draft.alarms.length >= MAX_ALARMS} onClick={add}>
                    알람 추가
                  </button>
                  <button type="button" disabled={busy || !dirty} onClick={() => setForm((f) => ({ ...f, draft: f.baseline }))}>
                    변경 되돌리기
                  </button>
                  <span className="spacer" />
                  <button type="button" disabled={!canSave} title={writes.save ? undefined : writes.reason} onClick={() => void run('stop', () => window.jazz.testStop(), false)}>
                    재생 정지
                  </button>
                  {emptyReason && <span className="reason empty-reason">{emptyReason}</span>}
                  <button
                    type="button"
                    disabled={!canStore}
                    title={emptyReason ?? (writes.save ? 'alarms.json에만 저장합니다. 실제 예약은 바뀌지 않습니다' : writes.reason)}
                    onClick={() => void run('save', () => window.jazz.save(toPayload(draft)), true)}
                  >
                    저장(초안)
                  </button>
                  <button
                    type="button"
                    className="primary"
                    disabled={!canStoreApply}
                    title={
                      emptyReason ??
                      (writes.apply ? '저장한 뒤 실제 예약(launchd·pmset)에 적용합니다. 적용 전에 자동 백업을 만듭니다' : writes.reason)
                    }
                    onClick={() => void run('apply', () => window.jazz.apply(toPayload(draft)), true)}
                  >
                    저장하고 적용
                  </button>
                </div>
                </fieldset>
                {working && <p className="sub">{OP_DONE[working]} 처리 중… (확인 창이 뜨면 내용을 읽고 고르세요)</p>}
                {outcome && (
                  <section className={`outcome ${outcome.level}`} role={outcome.level === 'error' ? 'alert' : 'status'}>
                    <strong>{outcome.title}</strong>
                    {outcome.lines.map((l, i) => (
                      <div key={i} className="line">
                        {l}
                      </div>
                    ))}
                  </section>
                )}
              </>
            )
          }
        </ResultView>
      </section>

      <section className="card">
        <h2>앱 설정 (메뉴 막대)</h2>
        <p className="sub">셋 다 처음에는 꺼져 있습니다. 이 앱 자체의 설정이며 알람 예약과는 별개입니다.</p>
        {settings ? (
          <div className="app-settings">
            <label>
              <input type="checkbox" checked={settings.loginItem} onChange={(e) => void changeSetting({ loginItem: e.target.checked })} />{' '}
              로그인할 때 자동으로 실행
              <span className="sub"> — Mac에 로그인하면 이 앱이 메뉴 막대에 뜹니다.</span>
            </label>
            {!settings.loginItemReal && (
              <p className="sub reason">이 실행에서는 실제 로그인 항목을 바꾸지 않습니다(패키징된 앱의 live 모드에서만 바꿉니다).</p>
            )}
            <label>
              <input type="checkbox" checked={settings.trayOnly} onChange={(e) => void changeSetting({ trayOnly: e.target.checked })} />{' '}
              창 없이 메뉴 막대에서만 시작
              <span className="sub"> — 다음 실행부터 적용됩니다. 창은 메뉴 막대의 "설정 열기"로 엽니다.</span>
            </label>
            <label>
              <input type="checkbox" checked={settings.showTimeInTray} onChange={(e) => void changeSetting({ showTimeInTray: e.target.checked })} />{' '}
              메뉴 막대에 다음 알람 시각 표시
              <span className="sub"> — 음표 옆에 "08:00"처럼 적용된 알람의 시각을 보여 줍니다.</span>
            </label>
            {settingsError && <p className="error-text">{settingsError}</p>}
          </div>
        ) : (
          <p className="sub">불러오는 중…</p>
        )}
        {tray && tray.pending.length > 0 && (
          <p className="sub">
            {pendingText(tray)}
          </p>
        )}
        {tray?.done && !tray.notice && <p className="sub">메뉴 막대: ✓ {tray.done}</p>}
        {tray?.notice && <p className="error-text">메뉴 막대: {tray.notice}</p>}
      </section>

      <section className="card">
        <h2>상태 (실제 예약)</h2>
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
