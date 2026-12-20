/**
 * Tray 상태·앱 설정 (M5 2단계, #45). main·preload·renderer가 함께 씁니다(DOM·Node API 없음).
 *
 * - `TrayStateView`: main → renderer(`onTrayState`). 경로·토큰·포트는 담지 않습니다(S22).
 *   다음 알람은 **적용된 값**(등록된 예약) 기준이라 폼의 "초안"과 구분해 "적용됨"으로 보여 줍니다(ADR-0003 3절).
 * - `AppSettings`: 앱 자체 설정(Q-M5-2 → 가). 불리언 3개는 **모두 기본 꺼짐**, 화면 모드 `theme`은 기본 'system'(#67).
 *   손으로 쓴 검증(zod 없음).
 */

export type PendingTrayAction = { readonly kind: 'play'; readonly alarmId: string; readonly label: string } | { readonly kind: 'stop' }

/**
 * 대기 이유 (M5 3단계, 남경 님 결정 2026-12-09 19:51·20:09). 대기 동작은 한 줄로 차례로 실행되므로 이유는 **하나**
 * (지금 앞을 막고 있는 것)만 보여 줍니다. 우선순위: 설정 창이 시작한 쓰기 세션(동시에 하나뿐) → 앞선 Tray 동작.
 * - `apply`: 적용 세션 전체(S17 확인·백업·409 확인·POST)
 * - `save`: 저장(초안) 세션, `test`: 재생 테스트 세션
 * - `unknown`: 무엇이 실행 중인지 모를 때(설정 창의 "재생 정지" 세션, 종류를 알 수 없는 세션). "적용"이라고 말하지 않습니다.
 * - `tray`: 앞선 Tray 동작(재생·정지)이 실행 중이거나, 대기열이 막 다음 동작으로 넘어가는 순간.
 */
export type WaitReason = 'apply' | 'save' | 'test' | 'tray' | 'unknown'

export const WAIT_PHRASE: Readonly<Record<WaitReason, string>> = {
  apply: '적용이 끝나면 실행됩니다',
  save: '저장이 끝나면 실행됩니다',
  test: '재생 테스트가 끝나면 실행됩니다',
  tray: '앞선 메뉴 막대 동작이 끝나면 실행됩니다',
  unknown: '진행 중인 작업이 끝나면 실행됩니다',
}

/** 설정 창이 시작한 쓰기 세션 종류 → 대기 이유. `stop`(재생 정지)·없음·모르는 값은 unknown */
export function waitReasonForSession(kind: string | undefined): WaitReason {
  return kind === 'apply' || kind === 'save' || kind === 'test' ? kind : 'unknown'
}

export interface TrayStateView {
  /** 표시용 "화 08:00 아침 재즈" (적용된 값 기준). 없으면 undefined */
  readonly nextAlarm?: string
  /** 메뉴 막대 제목용 "08:00" */
  readonly nextTime?: string
  /**
   * 다음 알람의 요일 한 글자(`MTWRFSU`, 적용된 값 기준). 설정 창의 `NEXT IN 10H 46M`을 renderer가 벽시계로 계산할 때
   * `nextTime`과 함께 씁니다(#65). epoch 시각은 싣지 않습니다(`NextAlarm.at`은 DST에서 밀려 표시에 쓰지 않음).
   */
  readonly nextDayLetter?: string
  /** `/api/config`를 받지 못했으면 false (dirty·broken을 모름) */
  readonly known: boolean
  readonly dirty: boolean
  readonly launchdBroken: readonly string[]
  /** 적용이 끝나기를 기다리는 Tray 동작(Q-M5-4 → 나) */
  readonly pending: readonly PendingTrayAction[]
  /** 대기 동작이 있을 때 지금 기다리는 이유 */
  readonly pendingReason?: WaitReason
  /** 마지막 Tray 동작 결과 중 알릴 것(실패 등, ⚠) */
  readonly notice?: string
  /** 마지막 Tray 동작이 실행됨(✓). 예: "19:48 정지 실행됨" */
  readonly done?: string
  /** Tray 동작이 끝날 때마다 1씩 늘어남(설정 창이 "최근 로그"를 다시 받는 신호) */
  readonly actionSeq: number
}

export const EMPTY_TRAY_STATE: TrayStateView = { known: false, dirty: false, launchdBroken: [], pending: [], actionSeq: 0 }

/** 화면 모드(#67). 'system'이면 macOS 설정을 따름. main이 `nativeTheme.themeSource`로 반영 */
export type ThemeChoice = 'system' | 'light' | 'dark'
export const THEME_CHOICES: readonly ThemeChoice[] = ['system', 'light', 'dark']

export function isThemeChoice(v: unknown): v is ThemeChoice {
  return typeof v === 'string' && (THEME_CHOICES as readonly string[]).includes(v)
}

export interface AppSettings {
  /** 로그인 시 자동 실행 */
  readonly loginItem: boolean
  /** Tray 전용 시작(시작할 때 창을 만들지 않음) */
  readonly trayOnly: boolean
  /** 메뉴 막대에 다음 알람 시각 표시 */
  readonly showTimeInTray: boolean
  /** 화면 모드. 기본 'system' */
  readonly theme: ThemeChoice
}

export const DEFAULT_APP_SETTINGS: AppSettings = { loginItem: false, trayOnly: false, showTimeInTray: false, theme: 'system' }
export const APP_SETTING_KEYS = ['loginItem', 'trayOnly', 'showTimeInTray', 'theme'] as const
type BooleanSettingKey = 'loginItem' | 'trayOnly' | 'showTimeInTray'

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
 * 저장 파일 읽기(너그럽게): 깨졌거나 모르는 값이면 그 키는 기본값(false, theme은 'system'). 모르는 키는 버립니다.
 * 불리언 `true`만 켜짐으로 봅니다(`"true"`·1은 꺼짐).
 */
export function appSettingsFromFile(v: unknown): AppSettings {
  if (!isRecord(v)) return DEFAULT_APP_SETTINGS
  return {
    loginItem: v['loginItem'] === true,
    trayOnly: v['trayOnly'] === true,
    showTimeInTray: v['showTimeInTray'] === true,
    theme: isThemeChoice(v['theme']) ? v['theme'] : 'system',
  }
}

/** renderer가 보낸 변경(엄격하게): 객체, 아는 키만, 불리언 키는 불리언·theme은 세 값 중 하나, 1개 이상. 아니면 오류 문장 */
export function parseAppSettingsPatch(v: unknown): { ok: true; value: Partial<AppSettings> } | { ok: false; error: string } {
  if (!isRecord(v)) return { ok: false, error: '설정 변경 형식 오류' }
  const keys = Object.keys(v)
  if (keys.length === 0 || keys.length > APP_SETTING_KEYS.length) return { ok: false, error: '설정 변경 형식 오류' }
  const out: { -readonly [K in keyof AppSettings]?: AppSettings[K] } = {}
  for (const k of keys) {
    if (!(APP_SETTING_KEYS as readonly string[]).includes(k)) return { ok: false, error: `모르는 설정: ${k.slice(0, 32)}` }
    const val = v[k]
    if (k === 'theme') {
      if (!isThemeChoice(val)) return { ok: false, error: '설정 값 형식 오류: theme' }
      out.theme = val
      continue
    }
    if (typeof val !== 'boolean') return { ok: false, error: `설정 값은 켜짐/꺼짐만: ${k}` }
    out[k as BooleanSettingKey] = val
  }
  return { ok: true, value: out }
}
