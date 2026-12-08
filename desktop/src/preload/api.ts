/**
 * renderer에 노출하는 API의 타입. M1은 앱 버전 조회 하나뿐입니다.
 * ADR-0001 6절의 getConfig/getStatus/save/apply 등은 M3 이후에 추가합니다.
 */
export interface JazzApi {
  getVersion(): Promise<string>
}
