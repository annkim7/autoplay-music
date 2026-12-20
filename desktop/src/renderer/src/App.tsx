/**
 * 설정 화면 (M3 읽기 + M4 편집 + #65 포스터 디자인). renderer는 `window.jazz`(contextBridge)만 씁니다. fetch·포트·토큰을 모릅니다(S22).
 *
 * - 화면: 포스터(Poster, 선택한 알람 하나) + 설정 패널(SettingsPanel, 디자인에 없는 기능) + 위쪽 가운데 알림 줄(배너·결과).
 *   상태와 쓰기 흐름(`run`·`refresh`)은 여기 그대로 두고, 그리는 부분만 나눴습니다.
 * - 편집 폼은 "초안"을 고칩니다. "저장(초안)"은 alarms.json만, "적용"(예전 "저장하고 적용", #65-D6)은 실제 예약까지 바꿉니다.
 * - 적용할 때의 확인(복사본 경로, 사라지는 예약)과 자동 백업은 main이 네이티브 대화상자로 합니다. 이 화면은 결과만 보여 줍니다.
 * - 쓰기 버튼은 main이 정한 `writes`(읽기 전용·섞인 상태·적용 차단·준비 안 됨)에 따라 끄고 이유를 보여 줍니다.
 * - 저장하지 않은 변경이 있으면 main에 알려(setDraftDirty) 창 닫기·종료 전에 main이 확인합니다.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ApiResult, AppStateView, ConfigView, PostView, StatusView } from '../../shared/schema'
import type { AppSettings, AppSettingsView, TrayStateView } from '../../shared/tray'
import { Backdrop } from './Backdrop'
import { banners } from './banners'
import {
  draftFromConfig,
  draftStatus,
  editorLocked,
  emptyDraftReason,
  isDirty,
  isStoring,
  MAX_ALARMS,
  newAlarm,
  nextSelection,
  pendingText,
  reportedDirty,
  resolveSelection,
} from './draft'
import type { Draft, DraftAlarm, WorkingOp } from './draft'
import { Poster } from './poster/Poster'
import type { Load } from './ResultView'
import { SettingsPanel } from './SettingsPanel'
import { Stage } from './Stage'

interface Outcome {
  readonly level: 'ok' | 'warn' | 'error'
  readonly title: string
  readonly lines: readonly string[]
}

const OP_DONE: Record<string, string> = { save: '저장(초안)', apply: '적용', test: '재생 테스트', stop: '재생 정지' }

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

  // #65: 포스터에 크게 보여 줄 알람. 초안의 키가 바뀌면(저장·적용 뒤 새로 불러옴, 되돌리기) 같은 순서의 알람을 고릅니다
  const [selected, setSelected] = useState<{ key?: string; index: number }>({ index: 0 })
  const keys = useMemo(() => (draft ? draft.alarms.map((a) => a.key) : []), [draft])
  const selectedKey = resolveSelection(keys, selected.key, selected.index)
  const selectedAlarm = draft?.alarms.find((a) => a.key === selectedKey)
  const select = (key: string) => setSelected({ key, index: Math.max(0, keys.indexOf(key)) })

  const remove = (key: string) => {
    const next = nextSelection(keys, key, selectedKey)
    const rest = keys.filter((k) => k !== key)
    setSelected({ ...(next ? { key: next } : {}), index: next ? rest.indexOf(next) : 0 })
    setDraft((d) => ({ ...d, alarms: d.alarms.filter((a) => a.key !== key) }))
  }
  const nameRef = useRef<HTMLInputElement>(null)
  const [focusName, setFocusName] = useState(false)
  const add = (focus = false) => {
    if (!draft || draft.alarms.length >= MAX_ALARMS) return
    const a = newAlarm()
    setDraft((d) => (d.alarms.length < MAX_ALARMS ? { ...d, alarms: [...d.alarms, a] } : d))
    setSelected({ key: a.key, index: draft.alarms.length })
    if (focus) setFocusName(true)
  }
  // #65-D5: 빈 포스터의 "알람 추가" → 새 알람을 고르고 이름에 포커스
  useEffect(() => {
    if (focusName && selectedAlarm) {
      nameRef.current?.focus()
      nameRef.current?.select()
      setFocusName(false)
    }
  }, [focusName, selectedAlarm])

  // 설정 패널: 닫으면 여는 버튼으로 포커스를 돌려 줍니다
  const [panelOpen, setPanelOpen] = useState(false)
  const openRef = useRef<HTMLButtonElement>(null)
  const closePanel = useCallback(() => {
    setPanelOpen(false)
    requestAnimationFrame(() => openRef.current?.focus())
  }, [])

  // NOW·NEXT IN·타임라인 지금 선: 매 분 경계에 다시 그림
  const [clock, setClock] = useState(() => new Date())
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>
    const tick = () => {
      const d = new Date()
      setClock(d)
      t = setTimeout(tick, 60_000 - (d.getSeconds() * 1000 + d.getMilliseconds()) + 50)
    }
    tick()
    return () => clearTimeout(t)
  }, [])

  const busy = working !== undefined
  // canSave는 재생 테스트·재생 정지에도 씁니다(알람 수와 무관). 알람 0개 규칙은 저장·적용 버튼에만(Q-M5-5)
  const canSave = writes.save && !busy && !!draft
  const canApply = writes.apply && !busy && !!draft
  const emptyReason = emptyDraftReason(draft)
  const canStore = canSave && !emptyReason
  const canStoreApply = canApply && !emptyReason
  const locked = editorLocked(readOnlyMode, working)

  return (
    <div className="shell">
      <Backdrop />
      <div className="drag-strip" aria-hidden="true" />
      <h1 className="sr-only">Autoplay Jazz</h1>

      <Stage>
        {/* 배너·결과는 숨기면 안 되므로 포스터 위쪽 가운데에 둡니다(role alert/status 그대로) */}
        <div className="notices">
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
          {config.state === 'done' && !config.result.ok && (
            <p className="notice error error-text" role="alert">
              {config.result.error.message}
            </p>
          )}
          {(config.state === 'idle' || config.state === 'loading') && !draft && (
            <p className="notice">{config.state === 'idle' ? '설정 서버가 준비되면 불러옵니다.' : '불러오는 중…'}</p>
          )}
          {draft && draft.skipped > 0 && (
            <p className="notice error error-text">읽을 수 없는 알람 {draft.skipped}개는 폼에 넣지 못했습니다. 저장하면 이 항목은 사라집니다.</p>
          )}
          {!writes.save || !writes.apply ? <p className="notice reason">{writes.reason}</p> : null}
          {tray && tray.pending.length > 0 && <p className="notice">{pendingText(tray)}</p>}
          {tray?.done && !tray.notice && <p className="notice">메뉴 막대: ✓ {tray.done}</p>}
          {tray?.notice && <p className="notice error error-text">메뉴 막대: {tray.notice}</p>}
          {settingsError && !panelOpen && <p className="notice error error-text">앱 설정: {settingsError}</p>}
          {working && <p className="notice">{OP_DONE[working]} 처리 중… (확인 창이 뜨면 내용을 읽고 고르세요)</p>}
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
        </div>

        {/* 설정 패널이 열린 동안 포스터·열기 버튼은 inert(가상 커서·Tab이 배경으로 새지 않게). 알림 줄은 결과를 읽어 줘야 하므로 제외 */}
        <div className="poster-layer" inert={panelOpen}>
          {draft && (
            <Poster
              draft={draft}
              alarm={selectedAlarm}
              selectedKey={selectedKey}
              onSelect={select}
              update={update}
              locked={locked}
              busy={busy}
              canSave={canSave}
              canStoreApply={canStoreApply}
              canAdd={!busy && draft.alarms.length < MAX_ALARMS}
              writes={writes}
              emptyReason={emptyReason}
              status={st}
              shownDirty={shownDirty}
              tray={tray}
              now={clock}
              run={run}
              onAddFirst={() => add(true)}
              nameRef={nameRef}
            />
          )}
          <button
            ref={openRef}
            type="button"
            className="caps settings-open"
            aria-haspopup="dialog"
            aria-expanded={panelOpen}
            onClick={() => setPanelOpen(true)}
            style={{ position: 'absolute' }}
          >
            Settings · <span className="ko">설정</span>
          </button>
        </div>
      </Stage>

      <SettingsPanel
        open={panelOpen}
        onClose={closePanel}
        draft={draft}
        cfg={cfg}
        selectedKey={selectedKey}
        onSelect={select}
        update={update}
        remove={remove}
        add={() => add(false)}
        revert={() => setForm((f) => ({ ...f, draft: f.baseline }))}
        setLead={(v) => setDraft((d) => ({ ...d, wake_lead_min: v }))}
        dirty={dirty}
        busy={busy}
        locked={locked}
        canSave={canSave}
        canStore={canStore}
        canStoreApply={canStoreApply}
        writes={writes}
        emptyReason={emptyReason}
        run={run}
        settings={settings}
        settingsError={settingsError}
        changeSetting={changeSetting}
        status={status}
        app={app}
        version={version}
        ready={ready}
        refresh={refresh}
      />
    </div>
  )
}
