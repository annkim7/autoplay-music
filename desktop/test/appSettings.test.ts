/**
 * 앱 설정 (M5 2단계, Q-M5-2 → 가): 기본 꺼짐, 깨진 파일은 기본값, 쓰기는 FsGuard만(S20), 엄격한 변경 검증.
 * 모두 임시 폴더 안에서만 씁니다.
 */
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { APP_SETTINGS_FILE, AppSettingsStore, readAppSettings } from '../src/main/appSettings'
import { FsGuard } from '../src/main/fsGuard'
import { applyTheme } from '../src/main/theme'
import { appSettingsFromFile, DEFAULT_APP_SETTINGS, parseAppSettingsPatch } from '../src/shared/tray'
import { tempRoot } from './helpers/sandbox'

const read = (p: string): string => readFileSync(p, 'utf8')

describe('appSettingsFromFile (너그럽게)', () => {
  it.each<[string, unknown, object]>([
    ['없음(null)', null, DEFAULT_APP_SETTINGS],
    ['배열', [true], DEFAULT_APP_SETTINGS],
    ['문자열', 'x', DEFAULT_APP_SETTINGS],
    ['빈 객체', {}, DEFAULT_APP_SETTINGS],
    ['정상', { loginItem: true, trayOnly: false, showTimeInTray: true }, { loginItem: true, trayOnly: false, showTimeInTray: true, theme: 'system' }],
    ['"true" 문자열·1은 꺼짐', { loginItem: 'true', trayOnly: 1, showTimeInTray: true }, { loginItem: false, trayOnly: false, showTimeInTray: true, theme: 'system' }],
    ['모르는 키는 버림', { loginItem: true, evil: true }, { loginItem: true, trayOnly: false, showTimeInTray: false, theme: 'system' }],
    ['theme dark (#67)', { theme: 'dark' }, { ...DEFAULT_APP_SETTINGS, theme: 'dark' }],
    ['theme light', { theme: 'light' }, { ...DEFAULT_APP_SETTINGS, theme: 'light' }],
    ['theme 모르는 값 → system', { theme: 'blue' }, DEFAULT_APP_SETTINGS],
    ['theme 숫자 → system', { theme: 1 }, DEFAULT_APP_SETTINGS],
    ['theme 대문자 → system', { theme: 'DARK' }, DEFAULT_APP_SETTINGS],
  ])('%s', (_n, v, want) => {
    expect(appSettingsFromFile(v)).toStrictEqual(want)
  })

  it('기본값은 셋 다 꺼짐, 화면 모드는 system', () => {
    expect(DEFAULT_APP_SETTINGS).toStrictEqual({ loginItem: false, trayOnly: false, showTimeInTray: false, theme: 'system' })
  })
})

describe('parseAppSettingsPatch (엄격하게)', () => {
  it.each<[string, unknown, boolean]>([
    ['한 키', { trayOnly: true }, true],
    ['세 키', { loginItem: false, trayOnly: true, showTimeInTray: false }, true],
    ['빈 객체', {}, false],
    ['모르는 키', { trayOnly: true, x: true }, false],
    ['문자열 값', { trayOnly: 'yes' }, false],
    ['null 값', { trayOnly: null }, false],
    ['배열', [], false],
    ['null', null, false],
    ['프로토타입 키', JSON.parse('{"__proto__": true}') as unknown, false],
    ['theme light (#67)', { theme: 'light' }, true],
    ['theme system + 불리언', { theme: 'system', trayOnly: true }, true],
    ['네 키', { loginItem: false, trayOnly: true, showTimeInTray: false, theme: 'dark' }, true],
    ['theme 불리언', { theme: true }, false],
    ['theme 모르는 값', { theme: 'blue' }, false],
    ['불리언 키에 theme 값', { loginItem: 'dark' }, false],
  ])('%s → ok=%s', (_n, v, ok) => {
    expect(parseAppSettingsPatch(v).ok).toBe(ok)
  })
})

describe('readAppSettings', () => {
  it('없는 파일·깨진 JSON → 기본값', () => {
    const dir = tempRoot('autoplay-jazz-settings-')
    expect(readAppSettings(join(dir, 'none.json'), read)).toStrictEqual(DEFAULT_APP_SETTINGS)
    writeFileSync(join(dir, 'bad.json'), '{ not json')
    expect(readAppSettings(join(dir, 'bad.json'), read)).toStrictEqual(DEFAULT_APP_SETTINGS)
  })
})

describe('AppSettingsStore', () => {
  it('저장은 FsGuard로, 파일 권한 0600, 다시 읽으면 같은 값, 리스너에 이전·이후 값', () => {
    const root = tempRoot('autoplay-jazz-settings-')
    const userData = join(root, 'userData')
    const guard = new FsGuard([root])
    const store = new AppSettingsStore({ userData, writer: guard, read })
    expect(store.value).toStrictEqual(DEFAULT_APP_SETTINGS)
    const seen: Array<[boolean, boolean]> = []
    store.onChange((n, b) => seen.push([b.showTimeInTray, n.showTimeInTray]))
    store.set({ showTimeInTray: true })
    const file = join(userData, APP_SETTINGS_FILE)
    expect(JSON.parse(read(file))).toStrictEqual({ loginItem: false, trayOnly: false, showTimeInTray: true, theme: 'system' })
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(seen).toStrictEqual([[false, true]])
    expect(new AppSettingsStore({ userData, writer: guard, read }).value.showTimeInTray).toBe(true)
  })

  it('허용 루트 밖이면 FsGuard가 거부하고 값도 바뀌지 않음', () => {
    const allowed = tempRoot('autoplay-jazz-settings-ok-')
    const outside = tempRoot('autoplay-jazz-settings-out-')
    const store = new AppSettingsStore({ userData: join(outside, 'userData'), writer: new FsGuard([allowed]), read })
    expect(() => store.set({ trayOnly: true })).toThrow(/S20/)
    expect(store.value.trayOnly).toBe(false)
  })

  it('쓰기 수단이 없으면 저장 실패(값 그대로)', () => {
    const root = tempRoot('autoplay-jazz-settings-')
    mkdirSync(join(root, 'u'))
    const store = new AppSettingsStore({ userData: join(root, 'u'), writer: undefined, read })
    expect(() => store.set({ loginItem: true })).toThrow()
    expect(store.value.loginItem).toBe(false)
  })
})

describe('applyTheme (#67)', () => {
  it('nativeTheme.themeSource에 넣고, 같은 값이면 건드리지 않음', () => {
    const nt: { themeSource: 'system' | 'light' | 'dark' } = { themeSource: 'system' }
    expect(applyTheme(nt, 'dark')).toBe(true)
    expect(nt.themeSource).toBe('dark')
    expect(applyTheme(nt, 'dark')).toBe(false)
    expect(applyTheme(nt, 'system')).toBe(true)
    expect(nt.themeSource).toBe('system')
  })
})
