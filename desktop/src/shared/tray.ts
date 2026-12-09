/**
 * Tray 상태·앱 설정 (M5 2단계, #45). main·preload·renderer가 함께 씁니다(DOM·Node API 없음).
 *
 * - `TrayStateView`: main → renderer(`onTrayState`). 경로·토큰·포트는 담지 않습니다(S22).
 *   다음 알람은 **적용된 값**(등록된 예약) 기준이라 폼의 "초안"과 구분해 "적용됨"으로 보여 줍니다(ADR-0003 3절).
 * - `AppSettings`: 앱 자체 설정 3개(Q-M5-2 → 가), **모두 기본 꺼짐**. 손으로 쓴 검증(zod 없음).
 */

export type PendingTrayAction = { readonly kind: 'play'; readonly alarmId: string; readonly label: string } | { readonly kind: 'stop' }

export interface TrayStateView {
  /** 표시용 "화 08:00 아침 재즈" (적용된 값 기준). 없으면 undefined */
  readonly nextAlarm?: string
  /** 메뉴 막대 제목용 "08:00" */
  readonly nextTime?: string
  /** `/api/config`를 받지 못했으면 false (dirty·broken을 모름) */
  readonly known: boolean
  readonly dirty: boolean
  readonly launchdBroken: readonly string[]
  /** 적용이 끝나기를 기다리는 Tray 동작(Q-M5-4 → 나) */
  readonly pending: readonly PendingTrayAction[]
  /** 마지막 Tray 동작 결과 중 알릴 것(실패 등) */
  readonly notice?: string
}

export const EMPTY_TRAY_STATE: TrayStateView = { known: false, dirty: false, launchdBroken: [], pending: [] }

export interface AppSettings {
  /** 로그인 시 자동 실행 */
  readonly loginItem: boolean
  /** Tray 전용 시작(시작할 때 창을 만들지 않음) */
  readonly trayOnly: boolean
  /** 메뉴 막대에 다음 알람 시각 표시 */
  readonly showTimeInTray: boolean
}

export const DEFAULT_APP_SETTINGS: AppSettings = { loginItem: false, trayOnly: false, showTimeInTray: false }
export const APP_SETTING_KEYS = ['loginItem', 'trayOnly', 'showTimeInTray'] as const

/** renderer에 보내는 설정 + 로그인 항목을 실제로 바꾸는지(개발 중이면 false → 안내 문구) */
export interface AppSettingsView extends AppSettings {
  readonly loginItemReal: boolean
}

/** setAppSettings 결과. 오류 문장은 main이 정한 고정 문장(경로 없음) */
export type SetAppSettingsResult = { readonly ok: true; readonly value: AppSettingsView } | { readonly ok: false; readonly error: string }

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * 저장 파일 읽기(너그럽게): 깨졌거나 모르는 값이면 그 키는 기본값(false). 모르는 키는 버립니다.
 * 불리언 `true`만 켜짐으로 봅니다(`"true"`·1은 꺼짐).
 */
export function appSettingsFromFile(v: unknown): AppSettings {
  if (!isRecord(v)) return DEFAULT_APP_SETTINGS
  return {
    loginItem: v['loginItem'] === true,
    trayOnly: v['trayOnly'] === true,
    showTimeInTray: v['showTimeInTray'] === true,
  }
}

/** renderer가 보낸 변경(엄격하게): 객체, 아는 키만, 값은 불리언, 1개 이상. 아니면 오류 문장 */
export function parseAppSettingsPatch(v: unknown): { ok: true; value: Partial<AppSettings> } | { ok: false; error: string } {
  if (!isRecord(v)) return { ok: false, error: '설정 변경 형식 오류' }
  const keys = Object.keys(v)
  if (keys.length === 0 || keys.length > APP_SETTING_KEYS.length) return { ok: false, error: '설정 변경 형식 오류' }
  const out: { -readonly [K in keyof AppSettings]?: boolean } = {}
  for (const k of keys) {
    if (!(APP_SETTING_KEYS as readonly string[]).includes(k)) return { ok: false, error: `모르는 설정: ${k.slice(0, 32)}` }
    const val = v[k]
    if (typeof val !== 'boolean') return { ok: false, error: `설정 값은 켜짐/꺼짐만: ${k}` }
    out[k as keyof AppSettings] = val
  }
  return { ok: true, value: out }
}
