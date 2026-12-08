/**
 * main의 네이티브 확인 대화상자 (M4, 안전 규칙 S15·S17, ADR-0001 5절 "앱 종료").
 *
 * - 확인은 **main만** 합니다. renderer는 이 대화상자를 띄우거나 결과를 대신할 수 없습니다.
 * - 모든 대화상자에서 **기본 버튼(Enter)과 취소 버튼(Esc)은 안전한 쪽**(취소·기다리기)입니다.
 * - `showMessageBox`는 주입합니다(index.ts가 `dialog.showMessageBox`를 넘김, 테스트는 가짜).
 * - electron은 type으로만 참조합니다.
 */
import type { MessageBoxOptions } from 'electron'
import type { Location } from '../shared/schema'
import type { BusyQuitChoice } from './quitGuard'
import { describeVanishing } from './vanishing'
import type { VanishingItem } from './vanishing'

export type ShowMessageBox = (opts: MessageBoxOptions) => Promise<{ response: number }>

export interface Dialogs {
  /** S15: 409 복사본 확인. true = 이 폴더로 적용 */
  confirmCopy(loc: Location): Promise<boolean>
  /** S17: 사라지는 예약. true = 계속 적용 */
  confirmVanishing(items: readonly VanishingItem[]): Promise<boolean>
  /** 적용 중 종료. 기본은 wait */
  confirmQuitWhileBusy(): Promise<BusyQuitChoice>
  /** 저장하지 않은 초안을 버릴지. true = 버림 */
  confirmDiscard(): Promise<boolean>
}

export function createDialogs(show: ShowMessageBox): Dialogs {
  /** buttons[0]이 항상 안전한 쪽(기본·취소). 1을 골랐을 때만 true */
  const ask = async (o: Omit<MessageBoxOptions, 'defaultId' | 'cancelId'>): Promise<boolean> => {
    const r = await show({ ...o, defaultId: 0, cancelId: 0, noLink: true })
    return r.response === 1
  }
  return {
    confirmCopy: (loc) =>
      ask({
        type: 'warning',
        title: '복사본에서 적용',
        message: '이 설정은 실제 알람 예약이 쓰는 폴더가 아닌 곳에 있습니다.',
        detail: [
          `이 폴더(적용할 설정): ${loc.base}`,
          `지금 알람 예약이 실행하는 폴더: ${loc.live.join(', ')}`,
          '',
          '적용하면 실제 알람 예약(launchd)과 Mac 깨우기(pmset)가 이 폴더의 설정과 jazz.sh로 바뀌고, 이 폴더의 설정에 없는 예약은 삭제됩니다.',
          '경로가 맞는지 확인한 뒤에만 계속하세요.',
        ].join('\n'),
        buttons: ['취소', '이 폴더로 적용'],
      }),
    confirmVanishing: (items) =>
      ask({
        type: 'warning',
        title: '사라지는 예약',
        message: `적용하면 지금 등록된 알람 예약 ${items.length}개가 없어집니다.`,
        detail: [...describeVanishing(items), '', '계속하기 전에 지울 알람이 맞는지 확인하세요. 적용 직전에 자동 백업을 만듭니다.'].join('\n'),
        buttons: ['취소', '예약을 지우고 적용'],
      }),
    confirmQuitWhileBusy: async () => {
      const r = await show({
        type: 'warning',
        title: '적용 중',
        message: '적용 중입니다 — 그래도 종료할까요?',
        detail: [
          '저장·적용 작업이 진행 중입니다(확인 창, 적용 전 백업, 설정 서버 처리 중 하나). 관리자 암호 창이 떠 있을 수 있습니다.',
          '',
          '기다리기: 작업이 끝난 뒤(확인 창에서 고르거나 처리가 끝난 뒤) 종료합니다(권장).',
          '강제 종료: 설정 서버를 바로 멈춥니다. 예약이 일부만 바뀌었을 수 있으니 다음 실행 때 상태를 확인하세요. 관리자 암호 창은 남을 수 있습니다.',
        ].join('\n'),
        buttons: ['기다리기', '강제 종료'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      return r.response === 1 ? 'force' : 'wait'
    },
    confirmDiscard: () =>
      ask({
        type: 'question',
        title: '저장하지 않은 변경',
        message: '편집 중인 초안을 저장하지 않았습니다. 버리고 닫을까요?',
        buttons: ['취소', '버리고 닫기'],
      }),
  }
}
