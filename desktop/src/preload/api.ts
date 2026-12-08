/**
 * renderer에 노출하는 API의 타입 (`window.jazz`).
 *
 * M3는 읽기 함수만 있습니다(ADR-0001 6절 중 getConfig·getStatus, 그리고 배너용 앱 상태).
 * save·apply·testPlay·testStop은 M4에서 추가합니다. 쓰기는 409 → main 네이티브 확인(S15)과 함께 들어와야
 * 하므로, 그 전에 타입만 먼저 두지 않습니다.
 * renderer는 이 함수들만 쓰고 fetch·포트·토큰을 모릅니다(S22).
 */
import type { ApiResult, AppStateView, ConfigView, StatusView } from '../shared/schema'

export interface JazzApi {
  getVersion(): Promise<string>
  /** GET /api/config (main이 프록시·스키마 검증) */
  getConfig(): Promise<ApiResult<ConfigView>>
  /** GET /api/status */
  getStatus(): Promise<ApiResult<StatusView>>
  /** 모드·사이드카 상태·설치 위치 판정·적용 중 사망 확인 */
  getAppState(): Promise<AppStateView>
  /** 앱 상태가 바뀔 때마다 부름. 돌려받은 함수로 구독 해제 */
  onAppState(cb: (s: AppStateView) => void): () => void
}
