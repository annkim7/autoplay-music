/**
 * IPC 채널 이름. main과 preload가 함께 씁니다.
 *
 * M3는 **읽기 채널만** 둡니다(ADR-0001 6절의 getConfig·getStatus + 화면 배너용 앱 상태).
 * save·apply·testPlay·testStop은 409 → main 네이티브 확인·재전송 흐름과 함께 M4에서 추가합니다.
 * (main의 `ApiProxy.post`는 S15·S19① 규칙을 고정하려고 이미 있지만 IPC로는 노출하지 않습니다.)
 */
export const IPC = {
  getVersion: 'app:get-version',
  getConfig: 'jazz:get-config',
  getStatus: 'jazz:get-status',
  getAppState: 'app:get-state',
  /** main → renderer 이벤트 (앱 상태 변경) */
  appStateChanged: 'app:state-changed',
} as const

/** renderer가 invoke할 수 있는 채널 (main이 handle하는 목록과 같아야 함) */
export const INVOKE_CHANNELS = [IPC.getVersion, IPC.getConfig, IPC.getStatus, IPC.getAppState] as const
