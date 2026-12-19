/**
 * 포스터 화면(#65, 최종 디자인 P8·P10). 1440×900 무대 안 배치 전체입니다. 상태·쓰기 흐름(`run`)은 App이 갖고 props로 내려 줍니다.
 * - 선택한 알람 하나를 크게 보여 주고, 아래 24시간 타임라인으로 다른 알람을 고릅니다.
 * - 처리 중이거나 읽기 전용이면 `<fieldset disabled>`로 입력 전체를 잠급니다(`editorLocked`, E2E가 fieldset.editor-fields로 봄).
 * - "적용"은 예전 "저장하고 적용"과 같은 동작·같은 규칙(`canStoreApply`, 막힌 이유 title)입니다(#65-D6).
 * - 디자인에 없는 기능(알람 추가·삭제, 볼륨, 미리 깨우기, 저장(초안) 등)은 설정 패널에 있습니다(#65-D2).
 */
import type { Ref } from 'react'
import type { ApiResult, PostView } from '../../../shared/schema'
import type { TrayStateView } from '../../../shared/tray'
import { appliedNextText, defaultEnd, durationMin, durationPhrase, toAlarmInput, toPayload, wakeAt } from '../draft'
import type { Draft, DraftAlarm, DraftStatus, WorkingOp } from '../draft'
import { DayPicker } from './DayPicker'
import { HeaderLines } from './HeaderLines'
import { SearchField } from './SearchField'
import { TimeBlock } from './TimeBlock'
import { Timeline } from './Timeline'

export interface PosterProps {
  readonly draft: Draft
  readonly alarm: DraftAlarm | undefined
  readonly selectedKey: string | undefined
  readonly onSelect: (key: string) => void
  readonly update: (key: string, patch: Partial<DraftAlarm>) => void
  readonly locked: boolean
  readonly busy: boolean
  readonly canSave: boolean
  readonly canStoreApply: boolean
  readonly canAdd: boolean
  readonly writes: { readonly save: boolean; readonly apply: boolean; readonly reason?: string | undefined }
  readonly emptyReason: string | undefined
  readonly status: DraftStatus
  readonly shownDirty: boolean
  readonly tray: TrayStateView | undefined
  readonly now: Date
  readonly run: (op: WorkingOp, fn: () => Promise<ApiResult<PostView>>, reload: boolean) => Promise<void>
  readonly onAddFirst: () => void
  readonly nameRef: Ref<HTMLInputElement>
}

export function Poster(p: PosterProps) {
  const { draft, alarm: a, canSave, canStoreApply, writes, emptyReason } = p
  const nowMin = p.now.getHours() * 60 + p.now.getMinutes()
  const wake = a && a.wake ? wakeAt(a.start, draft.wake_lead_min) : null
  return (
    <fieldset className="poster editor-fields" disabled={p.locked}>
      <legend className="sr-only">선택한 알람 편집</legend>
      <HeaderLines alarm={a} tray={p.tray} now={p.now} />

      {a ? (
        <>
          <h2 className="title">
            <input ref={p.nameRef} type="text" aria-label="알람 이름" value={a.name} maxLength={40} onChange={(e) => p.update(a.key, { name: e.target.value })} />
          </h2>
          <TimeBlock
            kind="start"
            value={a.start}
            onChange={(v) => p.update(a.key, { start: v })}
            label={{ left: 96, top: 188 }}
            big={{ left: 86, top: 214 }}
            steppers={{ left: 560, top: 244 }}
          />
          {wake && (
            <>
              <div className="accent wake">wake</div>
              <div className="caps wake-line">The Mac wakes at {wake}</div>
            </>
          )}
          <div className="caps duration">{durationPhrase(durationMin(a.start, a.end))}</div>
          <div className="accent deco-play" aria-hidden="true">
            play
          </div>
          <TimeBlock
            kind="end"
            value={a.end}
            emptyValue={defaultEnd(a.start)}
            onChange={(v) => p.update(a.key, { end: v })}
            label={{ left: 866, top: 392 }}
            big={{ left: 856, top: 418 }}
            steppers={{ left: 1328, top: 448 }}
          />
          <div className="accent deco-fade" aria-hidden="true">
            fade
          </div>
          <DayPicker days={a.days} onChange={(days) => p.update(a.key, { days })} />
          <SearchField value={a.query} onChange={(query) => p.update(a.key, { query })} />
        </>
      ) : (
        // #65-D5: 알람이 0개면 큰 숫자 대신 "알람 추가" 하나. 누르면 새 알람을 고르고 이름에 포커스(App)
        <button type="button" className="pill empty-add" disabled={!p.canAdd} onClick={p.onAddFirst}>
          알람 추가
        </button>
      )}

      <div className="poster-actions">
        <button
          type="button"
          className="text-button"
          disabled={!canSave || !a}
          title={writes.save ? '이 알람의 현재 값으로 지금 재생해 봅니다' : writes.reason}
          onClick={() => a && void p.run('test', () => window.jazz.testPlay(toAlarmInput(a)), false)}
        >
          지금 재생해 보기
        </button>
        <button
          type="button"
          className="pill"
          disabled={!canStoreApply}
          title={
            emptyReason ??
            (writes.apply ? '저장한 뒤 실제 예약(launchd·pmset)에 적용합니다. 적용 전에 자동 백업을 만듭니다' : writes.reason)
          }
          onClick={() => void p.run('apply', () => window.jazz.apply(toPayload(draft)), true)}
        >
          적용
        </button>
      </div>
      <div className="draft-status">
        <span className={p.shownDirty ? 'tag warn' : 'tag'}>{p.status.draft}</span>
        <span className={p.status.appliedOk ? 'tag ok' : 'tag warn'}>{p.status.applied}</span>
        <span className="tag" title="메뉴 막대와 같은 기준(실제로 등록된 예약)입니다">
          {appliedNextText(p.tray)}
        </span>
        {emptyReason && <span className="tag reason empty-reason">{emptyReason}</span>}
      </div>

      <Timeline alarms={draft.alarms} selectedKey={p.selectedKey} nowMin={nowMin} onSelect={p.onSelect} />
    </fieldset>
  )
}
