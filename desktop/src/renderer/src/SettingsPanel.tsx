/**
 * 설정 패널(#65-D2 → #67 시안 S1~S4): 포스터에 없는 기능을 오른쪽 패널에 둡니다. 없앤 기능은 없습니다.
 * - 머리말(SETTINGS / 설정 / 설명 / 닫기) + 알약 탭 3개(알람 · 앱 설정 · 상태) + 탭 내용(스크롤) + 고정 바닥(재생 정지 · ⌘S 저장)
 * - 알람: 초안·적용 알림 카드(지금 적용·되돌리기), 미리 깨우기 −/+, 알람 카드(이름·켜짐·볼륨·Mac 깨우기·재생 테스트·삭제), 알람 추가
 * - 앱 설정: 화면 모드(시스템·라이트·다크), 메뉴 막대 스위치 3개
 * - 상태: Mac 깨우기(pmset), launchd 예약, 실행 환경, 접힌 최근 로그·원문, 버전·새로고침, 글꼴 라이선스
 * - 접근성: role="dialog" aria-modal, 열면 닫기 버튼에 포커스, 창 전체 Esc로 닫기, Tab은 패널 안에서만(숨긴 탭·tabindex -1 제외),
 *   닫으면 여는 버튼으로 포커스가 돌아감(App). 탭은 좌우 화살표로 옮김. 닫혀 있어도 DOM에 남아(hidden) 입력 상태를 지킵니다.
 * 세 탭 내용은 모두 그려 두고 hidden으로만 숨겨, 탭을 오가도 고치던 값이 사라지지 않습니다.
 */
import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, RefObject } from 'react'
import type { ApiResult, AppStateView, ConfigView, PostView, StatusView } from '../../shared/schema'
import type { AppSettings, AppSettingsView, ThemeChoice } from '../../shared/tray'
import { DAYS, MAX_ALARMS, rangePhrase, stepLead, toAlarmInput, toPayload, volumeView, wakeAt, wakeConflicts } from './draft'
import type { Draft, DraftAlarm, WorkingOp } from './draft'
import { IconClose, IconMoon, IconPlay, IconStop, IconSun, IconSystem } from './panel/Icons'
import { Pill } from './panel/Pill'
import { SectionLabel } from './panel/SectionLabel'
import { Segmented } from './panel/Segmented'
import type { SegmentOption } from './panel/Segmented'
import { Stepper } from './panel/Stepper'
import { Switch } from './panel/Switch'
import { ResultView } from './ResultView'
import type { Load } from './ResultView'
import { parseAgents, parsePmset, plistName } from './statusView'

export interface SettingsPanelProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly draft: Draft | undefined
  readonly cfg: ConfigView | undefined
  readonly selectedKey: string | undefined
  readonly onSelect: (key: string) => void
  readonly update: (key: string, patch: Partial<DraftAlarm>) => void
  readonly remove: (key: string) => void
  readonly add: () => void
  readonly revert: () => void
  readonly setLead: (v: string) => void
  readonly dirty: boolean
  readonly busy: boolean
  readonly locked: boolean
  readonly canSave: boolean
  readonly canStore: boolean
  readonly canStoreApply: boolean
  readonly writes: { readonly save: boolean; readonly apply: boolean; readonly reason?: string | undefined }
  readonly emptyReason: string | undefined
  readonly run: (op: WorkingOp, fn: () => Promise<ApiResult<PostView>>, reload: boolean) => Promise<void>
  readonly settings: AppSettingsView | undefined
  readonly settingsError: string | undefined
  readonly changeSetting: (patch: Partial<AppSettings>) => Promise<void>
  readonly status: Load<StatusView>
  readonly app: AppStateView | undefined
  readonly version: string | null
  readonly ready: boolean
  readonly refresh: () => void
}

type Tab = 'alarms' | 'app' | 'status'
const TABS: readonly { readonly id: Tab; readonly label: string }[] = [
  { id: 'alarms', label: '알람' },
  { id: 'app', label: '앱 설정' },
  { id: 'status', label: '상태' },
]

const THEME_OPTIONS: readonly SegmentOption<ThemeChoice>[] = [
  { value: 'system', label: '시스템', icon: <IconSystem /> },
  { value: 'light', label: '라이트', icon: <IconSun /> },
  { value: 'dark', label: '다크', icon: <IconMoon /> },
]

const DAY_LABEL: Record<string, string> = { M: '월', T: '화', W: '수', R: '목', F: '금', S: '토', U: '일' }

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), summary, [href], [tabindex]:not([tabindex="-1"])'

/** Tab 가둠 대상: 숨긴 탭 안(hidden → offsetParent 없음), tabindex -1(고르지 않은 탭·라디오), 잠긴 fieldset 안 등 :disabled는 뺌 */
function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.tabIndex >= 0 && el.offsetParent !== null && !el.matches(':disabled'))
}

export function SettingsPanel(p: SettingsPanelProps) {
  const { draft, canSave, canStore, writes, emptyReason } = p
  const panelRef = useRef<HTMLElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ alarms: null, app: null, status: null })
  const [tab, setTab] = useState<Tab>('alarms')

  useEffect(() => {
    if (p.open) closeRef.current?.focus()
  }, [p.open])

  const save = (): void => {
    if (draft) void p.run('save', () => window.jazz.save(toPayload(draft)), true)
  }

  // Esc·⌘S는 창 전체에서 받습니다(패널이 열려 있을 때만): 지운 카드의 버튼이 사라져 포커스가 패널 밖으로 빠져도 동작하게
  const { open, onClose } = p
  const saveRef = useRef({ canStore, save })
  useEffect(() => {
    saveRef.current = { canStore, save }
  })
  useEffect(() => {
    if (!open) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.isComposing) return
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'Tab') {
        // Tab 가둠도 창 전체에서: 누른 버튼이 사라져 포커스가 body로 빠져도 패널 안으로 돌아오게
        trapTab(e)
      } else if (e.metaKey && !e.altKey && !e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault()
        if (saveRef.current.canStore) saveRef.current.save()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  function trapTab(e: globalThis.KeyboardEvent) {
    if (!panelRef.current) return
    const items = focusables(panelRef.current)
    const first = items[0]
    const last = items[items.length - 1]
    if (!first || !last) {
      e.preventDefault()
      return
    }
    const active = document.activeElement as HTMLElement | null
    const inside = active !== null && items.includes(active)
    if (e.shiftKey && (active === first || !inside)) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && (active === last || !inside)) {
      e.preventDefault()
      first.focus()
    }
  }

  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    const i = TABS.findIndex((t) => t.id === tab)
    const n = TABS.length
    const next = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1
    if (next < 0) return
    e.preventDefault()
    const t = TABS[next]
    if (!t) return
    setTab(t.id)
    tabRefs.current[t.id]?.focus()
  }

  return (
    <>
      {p.open && <div className="scrim" aria-hidden="true" onClick={p.onClose} />}
      <aside ref={panelRef} className="settings-panel" role="dialog" aria-modal="true" aria-label="Settings · 설정" hidden={!p.open}>
        <header className="panel-head">
          <div>
            <span className="panel-eyebrow" aria-hidden="true">
              SETTINGS
            </span>
            <h2 id="settings-title">설정</h2>
            <p className="panel-desc">알람 예약과 앱 동작을 관리해요.</p>
          </div>
          <button ref={closeRef} type="button" className="panel-close" aria-label="닫기" onClick={p.onClose}>
            <IconClose />
          </button>
        </header>

        <div role="tablist" aria-label="설정 구역" className="panel-tabs" onKeyDown={onTabKey}>
          {TABS.map((t) => (
            <button
              key={t.id}
              ref={(el) => {
                tabRefs.current[t.id] = el
              }}
              type="button"
              role="tab"
              id={`settings-tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`settings-panel-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="panel-body">
          <section role="tabpanel" id="settings-panel-alarms" aria-labelledby="settings-tab-alarms" hidden={tab !== 'alarms'}>
            {draft ? <AlarmsTab {...p} draft={draft} closeRef={closeRef} tabRef={() => tabRefs.current.alarms} /> : <p className="panel-note">설정을 불러오면 알람 목록이 보입니다.</p>}
          </section>
          <section role="tabpanel" id="settings-panel-app" aria-labelledby="settings-tab-app" hidden={tab !== 'app'}>
            <AppTab {...p} />
          </section>
          <section role="tabpanel" id="settings-panel-status" aria-labelledby="settings-tab-status" hidden={tab !== 'status'}>
            <StatusTab {...p} />
          </section>
        </div>

        <footer className="panel-foot">
          <button
            type="button"
            className="btn outline"
            disabled={!canSave}
            title={writes.save ? '재생 테스트를 멈춥니다' : writes.reason}
            onClick={() => void p.run('stop', () => window.jazz.testStop(), false)}
          >
            <IconStop />
            재생 정지
          </button>
          <span className="spacer" />
          {emptyReason && <span className="empty-reason">{emptyReason}</span>}
          <kbd className="shortcut" aria-hidden="true">
            ⌘S
          </kbd>
          <button
            type="button"
            className="btn solid"
            aria-label="저장(초안)"
            aria-keyshortcuts="Meta+S"
            disabled={!canStore}
            title={emptyReason ?? (writes.save ? 'alarms.json에만 저장합니다. 실제 예약은 바뀌지 않습니다' : writes.reason)}
            onClick={save}
          >
            저장
          </button>
        </footer>
      </aside>
    </>
  )
}

// ───────── 알람 탭 (S1·S2) ─────────

function AlarmsTab(p: SettingsPanelProps & { draft: Draft; closeRef: RefObject<HTMLButtonElement | null>; tabRef: () => HTMLButtonElement | null }) {
  const { draft, writes, busy, canSave } = p
  const conflicts = wakeConflicts(draft.alarms)
  const savedNotApplied = !p.dirty && p.cfg?.dirty === true
  return (
    <fieldset className="panel-fields" disabled={p.locked}>
      {!writes.save || !writes.apply ? <p className="panel-note reason">{writes.reason}</p> : null}

      {(p.dirty || savedNotApplied) && (
        <div className="notice-card" role="status">
          <span className="dot" aria-hidden="true" />
          <div>
            <strong>{p.dirty ? '저장하지 않은 변경이 있어요' : '적용되지 않은 변경이 있어요'}</strong>
            <p>{p.dirty ? '저장하거나 바로 적용하세요.' : '저장한 설정이 아직 실제 예약(launchd · pmset)에 반영되지 않았어요.'}</p>
            <div className="notice-actions">
              <button
                type="button"
                className="btn solid small"
                disabled={!p.canStoreApply}
                title={p.emptyReason ?? (writes.apply ? '저장한 뒤 실제 예약(launchd·pmset)에 적용합니다. 적용 전에 자동 백업을 만듭니다' : writes.reason)}
                onClick={() => void p.run('apply', () => window.jazz.apply(toPayload(draft)), true)}
              >
                지금 적용
              </button>
              {p.dirty && (
                <button
                  type="button"
                  className="btn outline small"
                  aria-label="변경 되돌리기"
                  disabled={busy}
                  onClick={() => {
                    p.revert()
                    p.tabRef()?.focus() // 알림 카드가 사라져도 포커스가 패널 안에 남게
                  }}
                >
                  되돌리기
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <SectionLabel en="WAKE AHEAD" ko="미리 깨우기" />
      <div className="lead-row">
        <p className="panel-desc">재생 몇 분 전에 Mac을 잠자기에서 깨울지 정해요.</p>
        <Stepper value={draft.wake_lead_min} onChange={p.setLead} onStep={(d) => p.setLead(stepLead(draft.wake_lead_min, d))} label="미리 깨우기(분)" unit="분" />
      </div>

      <SectionLabel en="ALARMS" ko="알람" aside={`${draft.alarms.length}개`} />
      <ul className="alarm-cards">
        {draft.alarms.map((a, i) => {
          const n = i + 1
          const vol = volumeView(a.volume)
          const onDays = DAYS.split('').filter((d) => a.days.includes(d))
          return (
            <li
              key={a.key}
              className={a.key === p.selectedKey ? 'alarm-card selected' : 'alarm-card'}
              // 카드의 빈 곳을 누르면 그 알람을 포스터에 띄웁니다(시각·요일·검색어는 포스터에서 고침). 키보드는 이름 칸 포커스로 같은 동작
              onClick={(e) => {
                if (!(e.target as HTMLElement).closest('button, input, label')) p.onSelect(a.key)
              }}
            >
              <div className="card-row head">
                <input
                  type="text"
                  className="card-name"
                  aria-label={`알람 ${n} 이름`}
                  value={a.name}
                  maxLength={40}
                  onFocus={() => p.onSelect(a.key)}
                  onChange={(e) => p.update(a.key, { name: e.target.value })}
                />
                <Pill on={a.enabled}>{a.enabled ? 'ON' : 'OFF'}</Pill>
                <span className="spacer" />
                <Switch on={a.enabled} label={`알람 ${n} 켜짐`} onChange={(v) => p.update(a.key, { enabled: v })} />
              </div>
              <div className="card-row">
                <span className="card-time">{rangePhrase(a.start, a.end)}</span>
                <span className="spacer" />
                <span className="day-chips" role="img" aria-label={`요일: ${onDays.map((d) => DAY_LABEL[d]).join('') || '없음'}`}>
                  {DAYS.split('').map((d) => (
                    <span key={d} className={a.days.includes(d) ? 'chip on' : 'chip'} aria-hidden="true">
                      {DAY_LABEL[d]}
                    </span>
                  ))}
                </span>
              </div>
              <div className="card-row controls">
                <span className="ctl-label" aria-hidden="true">
                  볼륨
                </span>
                <input
                  type="range"
                  className={vol.isDefault || vol.invalid ? 'volume muted' : 'volume'}
                  min={0}
                  max={100}
                  step={1}
                  aria-label={`알람 ${n} 볼륨`}
                  aria-valuetext={vol.isDefault ? '기본(바꾸지 않음)' : vol.label}
                  value={vol.slider}
                  style={{ '--fill': `${vol.isDefault || vol.invalid ? 0 : vol.slider}%` } as CSSProperties}
                  onChange={(e) => p.update(a.key, { volume: e.target.value })}
                  // 기본(비어 있음)·잘못된 값일 때는 손잡이가 50에 있어 50을 눌러도 change가 없음 → 놓을 때 그 값으로 정함
                  onPointerUp={(e) => {
                    if ((vol.isDefault || vol.invalid) && !p.locked && !e.currentTarget.matches(':disabled')) p.update(a.key, { volume: e.currentTarget.value })
                  }}
                />
                <span className={vol.invalid ? 'vol-num error-text' : 'vol-num'}>{vol.label}</span>
                {!vol.isDefault && (
                  <button
                    type="button"
                    className="text-btn"
                    aria-label={`알람 ${n} 볼륨 기본으로`}
                    title="볼륨을 바꾸지 않음"
                    onClick={(e) => {
                      const slider = e.currentTarget.parentElement?.querySelector<HTMLInputElement>('input.volume')
                      p.update(a.key, { volume: '' })
                      slider?.focus() // 이 버튼이 사라져도 포커스가 패널 안에 남게
                    }}
                  >
                    기본
                  </button>
                )}
                <span className="vsep" aria-hidden="true" />
                <span className="ctl-label" aria-hidden="true">
                  Mac 깨우기
                </span>
                <Switch on={a.wake} size="sm" label={`알람 ${n} Mac 깨우기`} onChange={(v) => p.update(a.key, { wake: v })} />
              </div>
              {conflicts.includes(a.key) && <p className="card-warn">Mac 깨우기는 한 알람에만 켤 수 있어요.</p>}
              <div className="card-row foot">
                <button
                  type="button"
                  className="text-btn strong"
                  disabled={!canSave}
                  title={writes.save ? '이 알람의 현재 값으로 재생해 봅니다' : writes.reason}
                  onClick={() => void p.run('test', () => window.jazz.testPlay(toAlarmInput(a)), false)}
                >
                  <IconPlay />
                  재생 테스트
                </button>
                <span className="spacer" />
                <button
                  type="button"
                  className="text-btn"
                  disabled={busy}
                  onClick={() => {
                    p.remove(a.key)
                    p.closeRef.current?.focus() // 지운 카드의 버튼이 사라져도 포커스가 패널 안에 남게
                  }}
                >
                  삭제
                </button>
              </div>
            </li>
          )
        })}
      </ul>
      <button type="button" className="add-card" disabled={busy || draft.alarms.length >= MAX_ALARMS} onClick={p.add}>
        <span aria-hidden="true">+ </span>알람 추가
      </button>
    </fieldset>
  )
}

// ───────── 앱 설정 탭 (S3) ─────────

function AppTab(p: SettingsPanelProps) {
  const s = p.settings
  if (!s) return <p className="panel-note">불러오는 중…</p>
  return (
    <>
      <SectionLabel en="APPEARANCE" ko="화면 모드" />
      <Segmented<ThemeChoice> label="화면 모드" options={THEME_OPTIONS} value={s.theme} onChange={(v) => void p.changeSetting({ theme: v })} describedBy="theme-desc" />
      <p id="theme-desc" className="panel-desc after-segment">
        시스템을 고르면 Mac 설정에 따라 연기 배경의 밝고 어두운 버전이 바뀌어요.
      </p>

      <SectionLabel en="MENU BAR" ko="메뉴 막대" />
      <ul className="setting-rows">
        <SettingRow
          id="login"
          title="로그인할 때 자동으로 실행"
          desc="Mac에 로그인하면 메뉴 막대에 앱이 뜹니다."
          extra={s.loginItemReal ? undefined : '개발용 실행에서는 실제 로그인 항목을 바꾸지 않아요.'}
          on={s.loginItem}
          onChange={(v) => void p.changeSetting({ loginItem: v })}
        />
        <SettingRow
          id="tray-only"
          title="창 없이 메뉴 막대에서만 시작"
          desc="다음 실행부터 적용. 창은 메뉴 막대의 ‘설정 열기’로 엽니다."
          on={s.trayOnly}
          onChange={(v) => void p.changeSetting({ trayOnly: v })}
        />
        <SettingRow
          id="tray-time"
          title="메뉴 막대에 다음 알람 시각 표시"
          desc="음표 옆에 ‘08:00’처럼 다음 알람 시각을 보여 줍니다."
          on={s.showTimeInTray}
          onChange={(v) => void p.changeSetting({ showTimeInTray: v })}
        />
      </ul>
      {p.settingsError && <p className="error-text panel-error">{p.settingsError}</p>}
    </>
  )
}

function SettingRow(p: { id: string; title: string; desc: string; extra?: string | undefined; on: boolean; onChange: (v: boolean) => void }) {
  const descId = `setting-${p.id}-desc`
  return (
    <li className="setting-row">
      <div>
        <strong>{p.title}</strong>
        <p id={descId} className="panel-desc">
          {p.desc}
          {p.extra && (
            <>
              <br />
              <span className="extra">{p.extra}</span>
            </>
          )}
        </p>
      </div>
      <Switch on={p.on} label={p.title} describedBy={descId} onChange={p.onChange} />
    </li>
  )
}

// ───────── 상태 탭 (S4) ─────────

const MODE_VIEW: Record<AppStateView['mode'], { title: string; pill: string; on: boolean }> = {
  sandbox: { title: '개발용 sandbox', pill: 'DEV', on: true },
  'live-readonly': { title: '실제 설정 · 읽기 전용', pill: 'READ ONLY', on: false },
  live: { title: '실제 설정', pill: 'LIVE', on: true },
}

function StatusTab(p: SettingsPanelProps) {
  // pmset_pending은 "마지막으로 적용한 설정"과 pmset 기록의 차이. 초안과 따로 알리고, 예상 시각은 초안이 유효할 때만
  const d = p.draft
  const wakeAlarms = d?.alarms.filter((a) => a.enabled && a.wake) ?? []
  const lead = d ? Number(d.wake_lead_min.trim()) : NaN
  const leadOk = d !== undefined && /^\d{1,2}$/.test(d.wake_lead_min.trim()) && lead >= 0 && lead <= 60
  const changed = p.dirty || p.cfg?.dirty === true || p.cfg?.pmset_pending === true
  const draftWake = changed && d && wakeAlarms.length === 1 && wakeAlarms[0] && leadOk ? wakeAt(wakeAlarms[0].start, d.wake_lead_min) : null
  const broken = new Set(p.cfg?.launchd_broken ?? [])
  const mode = p.app ? MODE_VIEW[p.app.mode] : undefined
  const modeDesc =
    p.app?.mode === 'sandbox' ? '가짜 명령(fakebin)과 .dev-home만 써요. 실제 알람에는 영향이 없어요.' : p.app?.mode === 'live' ? '적용하면 이 Mac의 실제 예약이 바뀌어요.' : p.writes.reason
  return (
    <>
      <ResultView load={p.status}>
        {(s) => {
          const pm = parsePmset(s.pmset)
          // 롤백 재등록까지 실패한 라벨은 plist 목록에 없어도 BROKEN 행으로 보여 줌
          const parsed = parseAgents(s.agent)
          const agents = [...parsed, ...[...broken].filter((l) => !parsed.some((r) => r.label === l)).map((label) => ({ label, schedule: '' }))]
          return (
            <>
              <SectionLabel en="MAC WAKE" ko="Mac 깨우기 · pmset" />
              <div className="info-card">
                <div>
                  <strong>{pm.state === 'none' ? '예약 없음' : '반복 깨우기 있음'}</strong>
                  {pm.line && <p className="panel-desc">{pm.line}</p>}
                  {p.cfg?.pmset_pending && <p className="panel-desc">적용한 깨우기 설정이 아직 pmset에 반영되지 않았어요.</p>}
                  {draftWake && <p className="panel-desc">지금 설정으로 적용하면 {draftWake}에 Mac을 깨우도록 등록돼요.</p>}
                </div>
                <Pill on={pm.state === 'set'}>{pm.state === 'set' ? 'ON' : 'NONE'}</Pill>
              </div>
              <details className="raw">
                <summary>원문 보기</summary>
                <pre>{s.pmset}</pre>
              </details>

              <SectionLabel en="LAUNCHD" ko="실제 예약" aside={`${agents.length}개`} />
              {agents.length === 0 ? (
                <p className="panel-note">등록된 예약 없음</p>
              ) : (
                <ul className="agent-rows">
                  {agents.map((r) => {
                    const nm = plistName(r.label)
                    const isBroken = broken.has(r.label)
                    return (
                      <li key={r.label} title={r.schedule}>
                        <span className="doc-icon" aria-hidden="true">
                          PL
                        </span>
                        <span className="plist">
                          {nm.base}
                          <span className="ext">{nm.ext}</span>
                        </span>
                        <span className="spacer" />
                        <Pill on={!isBroken} title={isBroken ? '롤백 재등록까지 실패한 예약' : 'launchd에 등록된 예약'}>
                          {isBroken ? 'BROKEN' : 'REGISTERED'}
                        </Pill>
                      </li>
                    )
                  })}
                </ul>
              )}
              <details className="raw">
                <summary>원문 보기</summary>
                <pre>{s.agent}</pre>
              </details>
              <details className="raw">
                <summary>최근 로그</summary>
                <pre>{s.log || '(로그 없음)'}</pre>
              </details>
            </>
          )
        }}
      </ResultView>
      {/* 실행 환경·버전·새로고침은 상태 조회가 실패해도 보이게(새로고침으로 다시 시도) */}
      <SectionLabel en="ENVIRONMENT" ko="실행 환경" />
      {mode && (
        <div className="info-card">
          <div>
            <strong>{mode.title}</strong>
            {modeDesc && <p className="panel-desc">{modeDesc}</p>}
          </div>
          <Pill on={mode.on}>{mode.pill}</Pill>
        </div>
      )}
      <div className="env-foot">
        {p.version && <span className="version">v{p.version}</span>}
        <button type="button" className="btn outline small" onClick={p.refresh} disabled={!p.ready || p.busy}>
          새로고침
        </button>
      </div>
      <p className="license">글꼴: Noto Sans KR · Outfit · Cormorant Garamond · Michroma (SIL Open Font License 1.1)</p>
    </>
  )
}
