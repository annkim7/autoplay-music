/**
 * renderer에 노출하는 API의 타입 (`window.jazz`).
 *
 * - 읽기(M3): getVersion·getConfig·getStatus·getAppState·onAppState
 * - 쓰기(M4, ADR-0001 6절): save·apply·testPlay·testStop. 409 복사본 확인(S15)·사라지는 예약 경고(S17)·적용 전
 *   백업(S18)은 main이 네이티브 대화상자와 함께 처리하고 renderer는 결과만 받습니다. renderer는 `confirm_copy`를 만들지도
 *   보내지도 않으며, 보내더라도 main이 지웁니다.
 * - setDraftDirty: 폼에 저장하지 않은 변경이 있는지 알려 main이 창 닫기·종료 전에 확인합니다.
 * renderer는 이 함수들만 쓰고 fetch·포트·토큰을 모릅니다(S22).
 */
import type { AlarmInput, ApiResult, AppStateView, ConfigView, PostView, SettingsInput, StatusView } from '../shared/schema'
import type { AppSettings, AppSettingsView, SetAppSettingsResult, TrayStateView } from '../shared/tray'

/** renderer가 보내는 설정. main이 다시 검증합니다(wake_lead_min은 숫자 문자열도 허용) */
export type SettingsDraftPayload = Omit<SettingsInput, 'wake_lead_min'> & { readonly wake_lead_min: number | string }

export interface JazzApi {
  getVersion(): Promise<string>
  /** GET /api/config (main이 프록시·스키마 검증) */
  getConfig(): Promise<ApiResult<ConfigView>>
  /** GET /api/status */
  getStatus(): Promise<ApiResult<StatusView>>
  /** 모드·사이드카 상태·설치 위치 판정·적용 중 사망 확인·쓰기 가능 여부·진행 중 POST */
  getAppState(): Promise<AppStateView>
  /** 앱 상태가 바뀔 때마다 부름. 돌려받은 함수로 구독 해제 */
  onAppState(cb: (s: AppStateView) => void): () => void
  /** 저장(초안): alarms.json만. 실제 예약은 바뀌지 않음 */
  save(d: SettingsDraftPayload): Promise<ApiResult<PostView>>
  /** 저장하고 적용: main이 사라지는 예약 확인 → 자동 백업 → 적용(409면 네이티브 확인) */
  apply(d: SettingsDraftPayload): Promise<ApiResult<PostView>>
  /** 재생 테스트(화면의 알람 값으로) */
  testPlay(a: AlarmInput): Promise<ApiResult<PostView>>
  /** 재생 테스트 정지 */
  testStop(): Promise<ApiResult<PostView>>
  /** 폼 초안에 저장하지 않은 변경이 있는지 */
  setDraftDirty(dirty: boolean): Promise<void>
  /** M5: Tray 상태(적용됨 기준 다음 알람·dirty·broken·대기 동작) */
  getTrayState(): Promise<TrayStateView>
  /** M5: Tray 상태가 바뀔 때마다 부름. 돌려받은 함수로 구독 해제 */
  onTrayState(cb: (s: TrayStateView) => void): () => void
  /** M5: 앱 설정 3개 + 로그인 항목을 실제로 바꾸는지 */
  getAppSettings(): Promise<AppSettingsView>
  /** M5: 앱 설정 바꾸기(main이 검증·저장) */
  setAppSettings(patch: Partial<AppSettings>): Promise<SetAppSettingsResult>
}
