/**
 * 설정 패널(#65-D2): 디자인에 없는 기능을 오른쪽에서 열리는 패널로 옮겼습니다. 없앤 기능은 없습니다.
 * - 알람 목록(이름·켜짐·볼륨·깨우기·재생 테스트·삭제), 알람 추가, 변경 되돌리기, 미리 깨우기(분), 저장(초안), 재생 정지
 * - 앱 설정(메뉴 막대), 상태(pmset·launchd·최근 로그), 모드·버전·새로고침
 * - 접근성: role="dialog" aria-modal, 열면 닫기 버튼에 포커스, Esc로 닫기, Tab은 패널 안에서만 돌고, 닫으면 여는 버튼으로 포커스가 돌아감(App)
 * 닫혀 있을 때도 DOM에는 남아(hidden) 초안 입력 상태를 그대로 둡니다.
 */
import { useEffect, useRef } from 'react'
import type { KeyboardEvent } from 'react'
import type { ApiResult, AppStateView, PostView, StatusView } from '../../shared/schema'
import type { AppSettings, AppSettingsView } from '../../shared/tray'
import { MAX_ALARMS, toAlarmInput, toPayload } from './draft'
import type { Draft, DraftAlarm, WorkingOp } from './draft'
import { ResultView } from './ResultView'
import type { Load } from './ResultView'

export interface SettingsPanelProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly draft: Draft | undefined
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

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'

export function SettingsPanel(p: SettingsPanelProps) {
  const { draft, canSave, canStore, writes, emptyReason, busy } = p
  const panelRef = useRef<HTMLElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (p.open) closeRef.current?.focus()
  }, [p.open])

  // Esc는 창 전체에서 받습니다: 패널 안 버튼(예: 삭제한 행의 버튼)이 사라져 포커스가 패널 밖으로 빠져도 닫히게
  const { open, onClose } = p
  useEffect(() => {
    if (!open) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    if (e.key !== 'Tab' || !panelRef.current) return
    const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE))
    const first = items[0]
    const last = items[items.length - 1]
    if (!first || !last) return
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  return (
    <>
      {p.open && <div className="scrim" aria-hidden="true" onClick={p.onClose} />}
      <aside
        ref={panelRef}
        className="settings-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        hidden={!p.open}
        onKeyDown={onKeyDown}
      >
        <div className="panel-head">
          <h2 id="settings-title" className="caps">
            Settings · <span className="ko">설정</span>
          </h2>
          <button ref={closeRef} type="button" onClick={p.onClose}>
            닫기
          </button>
        </div>

        <h3>알람</h3>
        {draft ? (
          <>
            {!writes.save || !writes.apply ? <p className="sub reason">{writes.reason}</p> : null}
            <fieldset className="panel-fields" disabled={p.locked}>
              <label className="lead">
                미리 깨우기(분){' '}
                <input type="text" inputMode="numeric" size={3} value={draft.wake_lead_min} onChange={(e) => p.setLead(e.target.value)} />
              </label>
              <table className="editor">
                <thead>
                  <tr>
                    <th>이름</th>
                    <th>켜짐</th>
                    <th>볼륨</th>
                    <th>깨우기</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {draft.alarms.map((a, i) => (
                    <tr key={a.key} className={a.key === p.selectedKey ? 'selected' : undefined}>
                      <td>
                        <input
                          type="text"
                          aria-label={`알람 ${i + 1} 이름`}
                          value={a.name}
                          maxLength={40}
                          onFocus={() => p.onSelect(a.key)}
                          onChange={(e) => p.update(a.key, { name: e.target.value })}
                        />
                      </td>
                      <td>
                        <input type="checkbox" aria-label={`알람 ${i + 1} 켜짐`} checked={a.enabled} onChange={(e) => p.update(a.key, { enabled: e.target.checked })} />
                      </td>
                      <td>
                        <input
                          type="text"
                          inputMode="numeric"
                          size={3}
                          aria-label={`알람 ${i + 1} 볼륨`}
                          value={a.volume}
                          onChange={(e) => p.update(a.key, { volume: e.target.value })}
                        />
                      </td>
                      <td>
                        <input type="checkbox" aria-label={`알람 ${i + 1} 깨우기`} checked={a.wake} onChange={(e) => p.update(a.key, { wake: e.target.checked })} />
                      </td>
                      <td className="row-actions">
                        <button
                          type="button"
                          disabled={!canSave}
                          title={writes.save ? '이 행의 현재 값으로 재생해 봅니다' : writes.reason}
                          onClick={() => void p.run('test', () => window.jazz.testPlay(toAlarmInput(a)), false)}
                        >
                          재생 테스트
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            p.remove(a.key)
                            closeRef.current?.focus() // 지운 행의 버튼이 사라져도 포커스가 패널 안에 남게
                          }}
                        >
                          삭제
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="panel-row">
                <button type="button" disabled={busy || draft.alarms.length >= MAX_ALARMS} onClick={p.add}>
                  알람 추가
                </button>
                <button type="button" disabled={busy || !p.dirty} onClick={p.revert}>
                  변경 되돌리기
                </button>
              </div>
              <div className="panel-row">
                <button type="button" disabled={!canSave} title={writes.save ? undefined : writes.reason} onClick={() => void p.run('stop', () => window.jazz.testStop(), false)}>
                  재생 정지
                </button>
                <span className="spacer" />
                {emptyReason && <span className="reason empty-reason">{emptyReason}</span>}
                <button
                  type="button"
                  disabled={!canStore}
                  title={emptyReason ?? (writes.save ? 'alarms.json에만 저장합니다. 실제 예약은 바뀌지 않습니다' : writes.reason)}
                  onClick={() => void p.run('save', () => window.jazz.save(toPayload(draft)), true)}
                >
                  저장(초안)
                </button>
              </div>
            </fieldset>
          </>
        ) : (
          <p className="sub">설정을 불러오면 알람 목록이 보입니다.</p>
        )}

        <h3>앱 설정 · 메뉴 막대</h3>
        <p className="sub">셋 다 처음에는 꺼져 있습니다. 이 앱 자체의 설정이며 알람 예약과는 별개입니다.</p>
        {p.settings ? (
          <div className="app-settings">
            <label>
              <input type="checkbox" checked={p.settings.loginItem} onChange={(e) => void p.changeSetting({ loginItem: e.target.checked })} /> 로그인할 때 자동으로 실행
              <span className="sub"> — Mac에 로그인하면 이 앱이 메뉴 막대에 뜹니다.</span>
            </label>
            {!p.settings.loginItemReal && (
              <p className="sub reason">이 실행에서는 실제 로그인 항목을 바꾸지 않습니다(패키징된 앱의 live 모드에서만 바꿉니다).</p>
            )}
            <label>
              <input type="checkbox" checked={p.settings.trayOnly} onChange={(e) => void p.changeSetting({ trayOnly: e.target.checked })} /> 창 없이 메뉴 막대에서만 시작
              <span className="sub"> — 다음 실행부터 적용됩니다. 창은 메뉴 막대의 "설정 열기"로 엽니다.</span>
            </label>
            <label>
              <input type="checkbox" checked={p.settings.showTimeInTray} onChange={(e) => void p.changeSetting({ showTimeInTray: e.target.checked })} /> 메뉴 막대에 다음 알람 시각
              표시
              <span className="sub"> — 음표 옆에 "08:00"처럼 적용된 알람의 시각을 보여 줍니다.</span>
            </label>
            {p.settingsError && <p className="error-text">{p.settingsError}</p>}
          </div>
        ) : (
          <p className="sub">불러오는 중…</p>
        )}

        <h3>상태 · 실제 예약</h3>
        <ResultView load={p.status}>
          {(s) => (
            <>
              <h4>Mac 깨우기 (pmset)</h4>
              <pre>{s.pmset}</pre>
              <h4>launchd 예약</h4>
              <pre>{s.agent}</pre>
              <h4>최근 로그</h4>
              <pre>{s.log || '(로그 없음)'}</pre>
            </>
          )}
        </ResultView>

        <div className="panel-foot">
          {p.app && <span className="mode">모드: {p.app.mode}</span>}
          {p.version && <span className="version">v{p.version}</span>}
          <button type="button" onClick={p.refresh} disabled={!p.ready || busy}>
            새로고침
          </button>
        </div>
        <p className="sub">글꼴: Noto Sans KR · Outfit · Cormorant Garamond · Michroma (SIL Open Font License 1.1)</p>
      </aside>
    </>
  )
}
