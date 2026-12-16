/**
 * docs/desktop/safety-rules.md 표의 M2b 테스트 이름이 실제 테스트로 있는지 확인합니다.
 * 규칙 문서의 "테스트 이름 후보"가 검증 계약이므로(체크 표시만으로 완료라고 하지 않기 위해), 문서나 테스트
 * 한쪽 이름만 바뀌면 실패합니다. 그래서 desktop.yml 트리거 paths에 `docs/desktop/**`가 있습니다.
 *
 * 표를 통째로 파싱하지 않고 M2b·M3·M4·M5가 구현한 (규칙, 파일, 이름) 목록을 여기 둡니다. 빠진 것:
 * - S1 `globalSetup › realSystemUntouched`: 비교 함수만 만들고 실제 경로 배선은 하지 않음(남경 님 결정 사항)
 * - S11 `test_sidecar.py › …`, S19 `test_sidecar.py › test_readonly_rejects_post`: M2a(unittest)
 * S23 E2E `no CSP violations`는 M6부터 실제 창 Playwright 테스트(e2e/display.spec.ts)로 확인합니다(아래 M6_E2E).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const doc = readFileSync(resolve(__dirname, '../../docs/desktop/safety-rules.md'), 'utf8')
const rows = doc.split('\n').filter((l) => l.startsWith('| **S'))

const M2B: Array<[rule: string, file: string, name: string]> = [
  ['S5', 'safety.test.ts', 'defaults to sandbox when unpackaged'],
  ['S6', 'safety.test.ts', 'forces sandbox when env=live and unpackaged'],
  ['S7', 'proc.test.ts', 'every spawn goes through spawnChild'],
  ['S8', 'proc.test.ts', 'envFor(sandbox) is exact'],
  ['S8', 'proc.test.ts', 'does not inherit process.env'],
  ['S9', 'sidecarManager.test.ts', 'rejects spawn without --sandbox'],
  ['S11', 'sidecarManager.test.ts', 'no restart on exit 10/20/21'],
  ['S12', 'sidecarManager.test.ts', 'no restart while POST in flight'],
  ['S12', 'sidecarManager.test.ts', 'no orphans after quit'],
  ['S16', 'sidecarManager.test.ts', 'live handshake base mismatch stops sidecar'],
  ['S19', 'proc.test.ts', 'live-readonly refuses jazz.sh'],
  ['S21', 'sidecar.test.ts', 'token never logged'],
]

const M3: Array<[rule: string, file: string, name: string]> = [
  ['S15', 'apiProxy.test.ts', 'strips confirm_copy from renderer'],
  ['S16', 'liveLocation.test.ts', 'mixed dirs block apply'],
  ['S19', 'apiProxy.test.ts', 'live-readonly rejects all POST'],
  ['S20', 'fsGuard.test.ts', 'writes only under allowed roots'],
  ['S22', 'bundle.test.ts', 'renderer has no token plumbing'],
]

const M4: Array<[rule: string, file: string, name: string]> = [
  ['S15', 'apiProxy.test.ts', 'adds confirm_copy only after native confirm'],
  ['S18', 'backup.test.ts', 'creates snapshot before apply'],
  ['S18', 'backup.test.ts', 'keeps 20'],
  ['S18', 'backup.test.ts', 'sandbox backups stay under dev-home'],
]

/** M5 1단계(#45): Tray 메뉴 템플릿·정지 모듈 */
const M5: Array<[rule: string, file: string, name: string]> = [
  ['S19', 'tray.test.ts', 'play/stop disabled in live-readonly'],
  ['S24', 'tray.test.ts', 'rejects invalid id'],
]

/**
 * 표에서 `E2E \`이름\``으로 적힌 것(파일 접두사 없음). Playwright가 없어 M4·M5에서는 Vitest 통합 테스트
 * (`applySmoke.test.ts`, 실제 sandbox 사이드카 + main 적용 흐름)가 같은 이름으로 대신합니다. 실제 Electron E2E는 M6.
 */
const M4_E2E: Array<[rule: string, file: string, name: string]> = [
  ['S15', 'applySmoke.test.ts', 'smoke: 409 cancel changes nothing'],
  ['S17', 'applySmoke.test.ts', 'delete warning cancel'],
  // M5: 실제 sandbox jazz.sh 복사본을 spawnChild로 정지 (재생은 거치지 않고 .tab을 직접 만듦)
  ['S24', 'tray.test.ts', 'stop uses fakebin only'],
]

/**
 * M6(#57): 표의 `E2E \`이름\``이 실제 창 Playwright 테스트로도 있음. Playwright 제목은 `'<번호>. <이름> …'` 형식이라
 * `test('`로 시작하는 줄에 `. <이름> `이 있는지 봅니다. PR 필수는 위 M4_E2E(Vitest)가 계속 맡습니다.
 */
const M6_E2E: Array<[rule: string, spec: string, name: string]> = [
  ['S15', 'apply.spec.ts', 'smoke: 409 cancel changes nothing'],
  ['S17', 'apply.spec.ts', 'delete warning cancel'],
  ['S23', 'display.spec.ts', 'no CSP violations'],
  ['S24', 'trayPlayStop.spec.ts', 'stop uses fakebin only'],
]

describe('safety-rules.md의 M2b·M3·M4·M5 테스트 이름', () => {
  it.each([...M2B, ...M3, ...M4, ...M5])('%s: %s › %s', (rule, file, name) => {
    const row = rows.find((r) => r.startsWith(`| **${rule}** |`))
    expect(row, `${rule} 행`).toBeDefined()
    expect(row).toContain(`› ${name}\``)
    expect(row).toContain(`${file} ›`)
    const src = readFileSync(resolve(__dirname, file), 'utf8')
    expect(src, `${file}에 it('${name}')`).toContain(`'${name}'`)
  })

  it.each(M4_E2E)('%s: E2E %s › %s', (rule, file, name) => {
    const row = rows.find((r) => r.startsWith(`| **${rule}** |`))
    expect(row, `${rule} 행`).toBeDefined()
    expect(row).toContain(`E2E \`${name}\``)
    const src = readFileSync(resolve(__dirname, file), 'utf8')
    expect(src, `${file}에 it('${name}')`).toContain(`'${name}'`)
  })

  it.each(M6_E2E)('M6 %s: Playwright e2e/%s › %s', (rule, spec, name) => {
    const row = rows.find((r) => r.startsWith(`| **${rule}** |`))
    expect(row, `${rule} 행`).toBeDefined()
    expect(row).toContain(`E2E \`${name}\``)
    const src = readFileSync(resolve(__dirname, '../e2e', spec), 'utf8')
    const titles = src.split('\n').filter((l) => l.startsWith("test('"))
    expect(titles.some((l) => l.includes(`. ${name} `)), `e2e/${spec}에 test('<번호>. ${name} …')`).toBe(true)
  })
})
