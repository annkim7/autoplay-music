/**
 * M6 P2 E2E 시나리오 7 (#57): "창 없이 메뉴 막대에서만 시작"(app-settings.json의 trayOnly). index.ts는 Tray를 만들었을 때만
 * 창을 열지 않습니다(`openWindow = !trayOnly || view === undefined`). 그래서 창 0개 = Tray가 만들어졌다는 뜻이기도 합니다.
 * 메뉴 막대 메뉴는 Playwright로 열 수 없어 D3 훅(helpers/trayHook.ts)의 메뉴 복사본으로 준비 상태를 봅니다(읽기만).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { APP_SETTINGS_FILE } from '../src/main/appSettings'
import { dialogCalls } from './helpers/dialogStub'
import { expect, test } from './helpers/fixtures'
import { findItem, withApp, writeAppSettings } from './helpers/scenario'
import { trayMenu } from './helpers/trayHook'

test('7. 창 없이 시작: trayOnly면 창 0개로 뜨고 Tray 메뉴는 준비됨', async ({ tempApp: tmp }) => {
  writeAppSettings(tmp, { trayOnly: true })
  await withApp(tmp, { trayHook: true }, async (app) => {
    // 사이드카 ready + 설정을 받으면 "지금 재생" 하위 메뉴가 켜짐
    await expect
      .poll(async () => findItem(await trayMenu(app), 'play:morning')?.enabled ?? false, { timeout: 45_000 })
      .toBe(true)
    const menu = await trayMenu(app)
    expect(findItem(menu, 'open-settings')?.enabled).toBe(true)
    expect(findItem(menu, 'quit')?.enabled).toBe(true)

    // 창 0개(Playwright가 본 창, main의 BrowserWindow 모두)
    expect(app.windows()).toStrictEqual([])
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0)
    expect(await dialogCalls(app)).toStrictEqual([])
    // 설정 파일은 앱이 바꾸지 않음
    const saved = JSON.parse(readFileSync(join(tmp.devHome, 'userData', APP_SETTINGS_FILE), 'utf8')) as Record<string, unknown>
    expect(saved['trayOnly']).toBe(true)
  })
})
