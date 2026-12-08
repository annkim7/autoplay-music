/**
 * IPC 채널 이름. main과 preload가 함께 씁니다.
 *
 * - 읽기(M3): getVersion·getConfig·getStatus + 화면 배너용 앱 상태
 * - 쓰기(M4, ADR-0001 6절): save·apply·testPlay·testStop. 409 → main 네이티브 확인·재전송(S15), 사라지는 예약
 *   경고(S17), 적용 전 백업(S18)은 모두 main 안에서 일어나며 renderer는 결과만 받습니다.
 * - 초안 상태(M4): renderer가 "저장하지 않은 변경 있음"을 알려 main이 창 닫기·종료 전에 네이티브로 확인합니다.
 */
export const IPC = {
  getVersion: 'app:get-version',
  getConfig: 'jazz:get-config',
  getStatus: 'jazz:get-status',
  getAppState: 'app:get-state',
  save: 'jazz:save',
  apply: 'jazz:apply',
  testPlay: 'jazz:test-play',
  testStop: 'jazz:test-stop',
  setDraftDirty: 'app:set-draft-dirty',
  /** main → renderer 이벤트 (앱 상태 변경) */
  appStateChanged: 'app:state-changed',
} as const

export const READ_CHANNELS = [IPC.getVersion, IPC.getConfig, IPC.getStatus, IPC.getAppState] as const
export const WRITE_CHANNELS = [IPC.save, IPC.apply, IPC.testPlay, IPC.testStop] as const

/** renderer가 invoke할 수 있는 채널 (main이 handle하는 목록과 같아야 함) */
export const INVOKE_CHANNELS = [...READ_CHANNELS, ...WRITE_CHANNELS, IPC.setDraftDirty] as const
