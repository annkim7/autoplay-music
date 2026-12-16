/**
 * M6 P2 E2E 시나리오 1·2·3 (#57): 폼에서 "저장하고 적용" → 네이티브 확인(스텁) → 결과. S15·S17·S18.
 * test/applySmoke.test.ts(Vitest, main 흐름만)의 실제 창 버전입니다. 픽스처는 helpers/scenario.ts.
 * 모두 임시 앱 루트의 sandbox(가짜 명령, `<root>/.dev-home`)에서만 돕니다.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { dialogCalls } from './helpers/dialogStub'
import { expect, test } from './helpers/fixtures'
import {
  agentsDir,
  backupsDir,
  banner,
  changingCalls,
  copyLocation,
  draftTags,
  expectSafeDialog,
  ipcBarrier,
  listBackups,
  openForm,
  outcome,
  P,
  registerExample,
  scriptsDir,
  stateDir,
  withApp,
} from './helpers/scenario'

const applyButton = (win: Page) => win.getByRole('button', { name: '저장하고 적용' })
const alarmsJson = (root: string): string => join(root, 'alarms.json')

test('1. smoke: 409 cancel changes nothing — 복사본 확인에서 취소하면 launchctl 0줄·백업 0개', async ({ tempApp: tmp }) => {
  const other = copyLocation(tmp)
  const before = readFileSync(alarmsJson(scriptsDir(tmp)))
  await withApp(tmp, { dialogs: [0] }, async (app) => {
    const win = await openForm(app)
    await expect(banner(win, '복사본에서 실행 중')).toBeVisible()
    await applyButton(win).click()
    await expect(outcome(win)).toContainText('저장하고 적용: 취소함')

    const calls = await dialogCalls(app)
    expect(calls).toHaveLength(1)
    expectSafeDialog(calls[0], '복사본에서 적용', ['취소', '이 폴더로 적용'])
    expect(calls[0]?.response).toBe(0)
    expect(calls[0]?.detail).toContain(scriptsDir(tmp))
    expect(calls[0]?.detail).toContain(other)

    // 아무것도 바뀌지 않음: 바꾸는 가짜 명령 0줄, alarms.json 그대로, 적용 기록 없음
    expect(changingCalls(tmp)).toStrictEqual([])
    expect(readFileSync(alarmsJson(scriptsDir(tmp))).equals(before)).toBe(true)
    expect(existsSync(join(stateDir(tmp), 'applied.json'))).toBe(false)
    // 409 확인 취소 → 그 적용을 위해 만든 백업 하나를 지움(2026-12-08 결정) → 0개
    expect(listBackups(tmp)).toStrictEqual([])
    await expect(outcome(win)).not.toContainText('적용 전 백업')
  })
})

test('2. delete warning cancel (S17) — 알람 삭제 뒤 적용, 경고에서 취소하면 POST·launchctl·백업 0', async ({ tempApp: tmp }) => {
  registerExample(tmp)
  const before = readFileSync(alarmsJson(scriptsDir(tmp)))
  await withApp(tmp, { dialogs: [0] }, async (app) => {
    const win = await openForm(app)
    const rows = win.locator('table.editor tbody tr')
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(1).locator('input[type="text"]').first()).toHaveValue('수면 재즈')
    await rows.nth(1).getByRole('button', { name: '삭제' }).click()
    await expect(rows).toHaveCount(1)
    await expect(draftTags(win).nth(0)).toHaveText('초안: 저장하지 않은 변경이 있습니다')

    await applyButton(win).click()
    await expect(outcome(win)).toContainText('저장하고 적용: 취소함')
    const calls = await dialogCalls(app)
    expect(calls).toHaveLength(1)
    expectSafeDialog(calls[0], '사라지는 예약', ['취소', '예약을 지우고 적용'])
    expect(calls[0]?.message).toContain('2개')
    expect(calls[0]?.response).toBe(0)

    // 확인은 POST·백업보다 먼저(S17): 설정 파일 그대로(= POST 없음), 바꾸는 명령 0, 백업 0, 예약 파일 그대로
    expect(readFileSync(alarmsJson(scriptsDir(tmp))).equals(before)).toBe(true)
    expect(changingCalls(tmp)).toStrictEqual([])
    expect(listBackups(tmp)).toStrictEqual([])
    expect(existsSync(join(agentsDir(tmp), `${P}sleep.start.plist`))).toBe(true)
    // 고치던 초안은 그대로 남음 → 종료 때 미저장 확인이 뜨지 않게 되돌림
    await expect(rows).toHaveCount(1)
    await win.getByRole('button', { name: '변경 되돌리기' }).click()
    await expect(draftTags(win).nth(0)).toHaveText('초안: 저장된 설정과 같습니다')
    await ipcBarrier(win)
  })
})

test('3. 409 확인 → 다시 전송: 백업을 만들고 com.jazzdev.jazz.* 라벨·임시 HOME 안 plist로만 적용', async ({ tempApp: tmp }) => {
  copyLocation(tmp)
  await withApp(tmp, { dialogs: [1] }, async (app) => {
    const win = await openForm(app)
    await applyButton(win).click()
    await expect(outcome(win)).toContainText('저장하고 적용 완료', { timeout: 60_000 })

    const calls = await dialogCalls(app)
    expect(calls).toHaveLength(1)
    expectSafeDialog(calls[0], '복사본에서 적용', ['취소', '이 폴더로 적용'])
    expect(calls[0]?.response).toBe(1)

    // 백업: 임시 userData 아래 1개, 폴더 0700·파일 0600, alarms.json 포함, 결과에 경로 표시
    const backups = listBackups(tmp)
    expect(backups).toHaveLength(1)
    const dir = join(backupsDir(tmp), backups[0] ?? '')
    await expect(outcome(win)).toContainText(`적용 전 백업: ${dir}`)
    expect(existsSync(join(dir, 'alarms.json'))).toBe(true)
    expect(statSync(backupsDir(tmp)).mode & 0o777).toBe(0o700)
    for (const f of readdirSync(dir, { recursive: true }) as string[]) {
      const st = statSync(join(dir, f))
      expect(st.mode & 0o777, f).toBe(st.isFile() ? 0o600 : 0o700)
    }

    // 적용: 가짜 launchctl이 sandbox 라벨에만, plist는 임시 dev-home(사이드카 HOME)의 LaunchAgents 안에만
    const launchctl = changingCalls(tmp).filter((l) => l.startsWith('launchctl '))
    expect(launchctl.some((l) => l.startsWith('launchctl bootstrap '))).toBe(true)
    for (const l of launchctl) expect(l).toContain(P)
    for (const l of launchctl.filter((x) => x.includes('.plist'))) {
      expect(l).toContain(agentsDir(tmp) + '/')
      expect(l).toContain(tmp.root + '/')
    }
    // Mac 깨우기: 관리자 권한 AppleScript(/usr/bin/pmset 절대경로)도 가짜 osascript가 가로채 가짜 pmset에 넘김(P0 리뷰 1-c)
    const all = changingCalls(tmp)
    expect(all.some((l) => l.startsWith('osascript ') && l.includes('/usr/bin/pmset repeat'))).toBe(true)
    expect(all.some((l) => l.startsWith('pmset repeat '))).toBe(true)
    for (const l of all) expect(l).toMatch(/^(launchctl|pmset|osascript|caffeinate) /)
    expect(existsSync(join(agentsDir(tmp), `${P}sleep.stop.plist`))).toBe(true)
    expect(existsSync(join(stateDir(tmp), 'applied.json'))).toBe(true)
  })
})
