/**
 * M6 P2 E2E 시나리오 8 (#57, D3): D3 훅으로 Tray "지금 재생" → "정지". `stop uses fakebin only`(S24)의 실제 앱 버전.
 *
 * 재생 경로(읽기 전용으로 확인, 2026-12-16): Tray 재생 → `POST /api/test` → 사이드카가 `jazz.sh start test --force`를
 * 새 세션으로 띄움(정리 대상 밖). jazz.sh가 이름으로 부르는 시스템 명령은 caffeinate·osascript뿐이고 둘 다 fakebin의
 * 가짜입니다(볼륨·브라우저 제어도 osascript). afplay·open·say·curl 같은 다른 경로는 없습니다. 가짜 osascript는 새 탭
 * 요청에 가짜 id "1"만 돌려주고 나머지는 빈 응답이라, start는 영상 링크를 기다리며 `check_abort`를 도는 상태로 남습니다.
 * 정지: ① `POST /api/stop` → `jazz.sh stop test`(.cancel을 만들어 start를 멈추고 잠금을 기다림) ② 등록된 알람별 stop.
 *
 * 테스트는 child_process를 쓸 수 없으므로(S7) 프로세스를 나열하지 않습니다. 확인하는 것은 **띄운 jazz.sh가 모두 끝까지
 * 실행됐는지(잠금·로그 기준)**이고, "프로세스 표에 jazz.sh가 0개"는 아닙니다.
 * - 재생 중: start의 pid(잠금 폴더 `state/test.lock/pid`, 본체 셸의 $$, jazz.sh:47)가 살아 있음(`process.kill(pid, 0)`)
 * - 정지 뒤: 잠금 pid가 start가 아니게 됨, jazz.log의 "실행 시작"과 "실행 종료" 수가 같음, 잠금 폴더 0,
 *   "종료 요청을 받아 시작을 중단"(정지로 멈춤. 다른 이유로 바로 끝난 경우와 구분)
 *   (jazz.sh는 끝날 때 EXIT trap으로 잠금을 지움, jazz.sh:47·54 → trap까지 갔으면 스크립트는 더 실행할 코드가 없음)
 * - 한계: 잠금을 쥐지 않고 로그도 남기지 않은 채 남는 셸은 이 기준으로 못 봅니다(지금 jazz.sh 경로에는 그런 단계가 없음).
 * - 모든 명령 기록이 fakebin의 가짜 4개뿐
 *
 * 정지 뒤에 `kill(pid, 0)`으로 보지 않는 이유(2026-12-16 실패 원인): start의 부모는 사이드카입니다. jazz_settings.py:491이
 * `subprocess.Popen(...)` 객체를 버리고 wait하지 않으며, 사이드카(sidecar.py)도 SIGCHLD·waitpid로 거두지 않습니다.
 * 그래서 끝난 start는 사이드카가 다음 Popen을 만들거나(CPython이 그때 버려진 자식을 거둠) 끝날 때까지 **좀비**로 남고,
 * 좀비에도 `kill(pid, 0)`은 성공합니다. 좀비는 코드를 실행하지 않고 잠금·파일도 쥐지 않으며, 사이드카가 끝날 때(앱 종료)
 * 정리됩니다(2026-12-16 실행 뒤 jazz.sh 프로세스 없음을 남경 님이 확인). 그래서 테스트 중에는 좀비가 남아 있을 수 있고,
 * 그 여부는 annotation으로만 남깁니다. 실제 앱의 좀비 자체는 P2 범위 밖 후속 이슈 후보입니다(앱 코드 수정 없음).
 */
import { join } from 'node:path'
import type { ElectronApplication } from '@playwright/test'
import { readCalls } from './helpers/app'
import { expect, test } from './helpers/fixtures'
import { findItem, jazzLog, locks, openForm, pidAlive, readText, stateDir, withApp } from './helpers/scenario'
import { trayAct, trayMenu } from './helpers/trayHook'

/** Tray 메뉴의 결과 줄(✓ done 또는 ⚠ notice) */
async function resultLine(app: ElectronApplication): Promise<string> {
  const m = await trayMenu(app)
  return findItem(m, 'done')?.label ?? findItem(m, 'notice')?.label ?? ''
}

const count = (text: string, re: RegExp): number => (text.match(re) ?? []).length

test('8. stop uses fakebin only — D3 훅으로 Tray 재생 → 정지, 가짜 caffeinate 기록, 띄운 jazz.sh가 모두 끝남(잠금·로그 기준)', async ({ tempApp: tmp }) => {
  test.setTimeout(180_000)
  await withApp(tmp, { trayHook: true }, async (app) => {
    await openForm(app)
    await expect
      .poll(async () => findItem(await trayMenu(app), 'play:morning')?.enabled ?? false, { timeout: 45_000 })
      .toBe(true)

    // ---- 재생 ----
    expect(await trayAct(app, { kind: 'play', alarmId: 'morning' })).toStrictEqual({ ok: true })
    await expect.poll(() => resultLine(app), { timeout: 30_000 }).toContain('재생 실행됨')
    const pidFile = join(stateDir(tmp), 'test.lock', 'pid')
    await expect.poll(() => /^\d+$/.test(readText(pidFile).trim()), { timeout: 30_000 }).toBe(true)
    const startPid = Number(readText(pidFile).trim())
    expect(pidAlive(startPid)).toBe(true)
    // jazz.sh:188 `caffeinate -i -w $$` → 가짜 caffeinate가 기록(실제 잠자기 방지 없음)
    await expect.poll(() => readCalls(tmp).includes(`caffeinate -i -w ${startPid} `), { timeout: 30_000 }).toBe(true)
    // 볼륨·새 탭도 가짜 osascript로만
    await expect.poll(() => readCalls(tmp).some((l) => l.startsWith('osascript ') && l.includes('make new tab')), { timeout: 30_000 }).toBe(true)
    expect(readCalls(tmp).some((l) => l.startsWith('osascript ') && l.includes('set volume output volume'))).toBe(true)

    // ---- 정지 ----
    expect(await trayAct(app, { kind: 'stop' })).toStrictEqual({ ok: true })
    await expect.poll(() => resultLine(app), { timeout: 60_000 }).toContain('정지 실행됨')
    // start가 .cancel을 보고 멈춤 → 끝날 때 EXIT trap이 잠금을 지움(jazz.sh:47). 잠금 pid가 start가 아니게 됨
    // (stop이 같은 잠금을 이어받을 수 있음). 정지 뒤 pid 생존(kill 0)으로 보지 않는 이유는 파일 머리 주석
    await expect.poll(() => readText(pidFile).trim() !== String(startPid), { timeout: 30_000 }).toBe(true)
    // 띄운 jazz.sh(start·stop 모두)가 끝남: 시작·종료 줄 수가 같고 잠금 0
    await expect
      .poll(
        () => {
          const log = readText(jazzLog(tmp))
          const starts = count(log, /실행 시작 =====/g)
          const ends = count(log, /===== 실행 종료 =====/g)
          return starts >= 2 && starts === ends && locks(tmp).length === 0
        },
        { timeout: 90_000 },
      )
      .toBe(true)
    const log = readText(jazzLog(tmp))
    expect(log).toContain('start [test] 실행 시작')
    expect(log).toContain('stop [test] 실행 시작')
    expect(log).toContain('종료 요청을 받아 시작을 중단')
    // 참고용: 끝난 start가 사이드카에 아직 거둬지지 않은 좀비인지(단언 아님, 머리 주석)
    test.info().annotations.push({ type: 'start-pid', description: `${startPid} kill(0)=${pidAlive(startPid) ? '성공(좀비로 남음)' : '실패(거둬짐)'}` })

    // 모든 명령 기록이 fakebin 경유(가짜 4개 이름뿐)
    const calls = readCalls(tmp)
    expect(calls.length).toBeGreaterThan(0)
    for (const l of calls) expect(l).toMatch(/^(launchctl|pmset|osascript|caffeinate) /)
  })
})
