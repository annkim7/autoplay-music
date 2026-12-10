/**
 * 앱 설정 저장소 (M5 2단계, Q-M5-2 → 가, #45).
 *
 * - 위치: userData의 `app-settings.json` (패키징 전 userData는 `.dev-home/userData`, index.ts의 setPath).
 * - 쓰기는 **FsGuard만**(S20). 이 파일은 fs를 import하지 않습니다(읽기 함수는 index.ts가 주입).
 * - 없는 파일·깨진 JSON·모르는 값은 기본값(모두 꺼짐). 읽기 실패로 앱이 멈추지 않습니다.
 * - 바뀐 값이 있으면 리스너에 알립니다(로그인 항목·Tray 제목 반영은 호출자).
 */
import { join } from 'node:path'
import { appSettingsFromFile, DEFAULT_APP_SETTINGS } from '../shared/tray'
import type { AppSettings } from '../shared/tray'
import type { FsGuard } from './fsGuard'

export const APP_SETTINGS_FILE = 'app-settings.json'

/** 쓰기 수단은 FsGuard의 두 메서드뿐 */
export type SettingsWriter = Pick<FsGuard, 'writeFile' | 'mkdir'>

export function readAppSettings(file: string, read: (p: string) => string): AppSettings {
  let text: string
  try {
    text = read(file)
  } catch {
    return DEFAULT_APP_SETTINGS
  }
  try {
    return appSettingsFromFile(JSON.parse(text) as unknown)
  } catch {
    return DEFAULT_APP_SETTINGS
  }
}

export class AppSettingsStore {
  readonly #file: string
  readonly #dir: string
  readonly #writer: SettingsWriter | undefined
  #value: AppSettings
  readonly #listeners = new Set<(next: AppSettings, before: AppSettings) => void>()

  /**
   * @param writer FsGuard. 없으면(허용 루트 준비 실패) 메모리에서만 바꾸고 저장은 실패로 알립니다.
   */
  constructor(opts: { userData: string; writer: SettingsWriter | undefined; read: (p: string) => string }) {
    this.#dir = opts.userData
    this.#file = join(opts.userData, APP_SETTINGS_FILE)
    this.#writer = opts.writer
    this.#value = readAppSettings(this.#file, opts.read)
  }

  get value(): AppSettings {
    return this.#value
  }

  get file(): string {
    return this.#file
  }

  /** 변경을 반영하고 저장. 저장에 실패하면 값은 그대로 두고 예외(호출자가 화면에 알림) */
  set(patch: Partial<AppSettings>): AppSettings {
    const before = this.#value
    const next: AppSettings = { ...before, ...patch }
    if (!this.#writer) throw new Error('앱 설정을 저장할 위치를 준비하지 못했습니다')
    this.#writer.mkdir(this.#dir)
    this.#writer.writeFile(this.#file, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 })
    this.#value = next
    for (const fn of this.#listeners) fn(next, before)
    return next
  }

  onChange(fn: (next: AppSettings, before: AppSettings) => void): () => void {
    this.#listeners.add(fn)
    return () => this.#listeners.delete(fn)
  }
}
