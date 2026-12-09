/**
 * 안전 규칙 S7(lint 부분): 자식 프로세스 경로를 proc.ts 밖에서 쓰면 lint가 실패하는지 증명합니다.
 * ESLint API로 가짜 소스를 실제 설정(eslint.config.mjs)에 통과시켜 봅니다.
 *
 * lint는 실수 방지입니다. 우회 방지의 본 방어선은 M2b의 child_process 스파이 테스트입니다.
 */
import { relative, resolve } from 'node:path'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '..')
const eslint = new ESLint({ cwd: root })

async function ruleIds(code: string, file: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: resolve(root, file) })
  expect(result).toBeDefined()
  return (result?.messages ?? []).map((m) => m.ruleId ?? `fatal: ${m.message}`)
}

const restricted = ['@typescript-eslint/no-restricted-imports', 'no-restricted-syntax']
const hasRestricted = (ids: string[]) => ids.some((id) => restricted.includes(id))
const NO_REQ = '// eslint-disable-next-line @typescript-eslint/no-require-imports\n'

/** 자식 프로세스 경로: proc.ts만 허용 */
const processCases: Array<[string, string]> = [
  ['정적 import (child_process)', "import { spawn } from 'child_process'\nspawn('x')\n"],
  ['정적 import (node:child_process)', "import { execFile } from 'node:child_process'\nexecFile('x')\n"],
  ['namespace import', "import * as cp from 'node:child_process'\ncp.spawn('x')\n"],
  ['type-only import', "import type { ChildProcess } from 'child_process'\nexport type T = ChildProcess\n"],
  ['re-export', "export { spawn } from 'node:child_process'\n"],
  ['동적 import()', "export const m = import('node:child_process')\n"],
  ['import = require()', `${NO_REQ}import cp = require('node:child_process')\nexport const s = cp.spawn\n`],
  ['require()', `${NO_REQ}export const cp = require('child_process')\n`],
  ['process.getBuiltinModule()', "export const cp = process.getBuiltinModule('node:child_process')\n"],
  ['electron utilityProcess import', "import { utilityProcess } from 'electron'\nutilityProcess.fork('x')\n"],
  ['electron.utilityProcess 멤버', "import * as electron from 'electron'\nelectron.utilityProcess.fork('x')\n"],
  ["electron['utilityProcess'] 계산된 멤버", "import * as electron from 'electron'\nelectron['utilityProcess'].fork('x')\n"],
  ["process['getBuiltinModule']('child_process')", "export const cp = process['getBuiltinModule']('child_process')\n"],
  ["구조 분해 { 'utilityProcess': u }", "import * as electron from 'electron'\nconst { 'utilityProcess': u } = electron\nu.fork('x')\n"],
  ['utilityProcess 구조 분해', "import * as electron from 'electron'\nconst { utilityProcess: u } = electron\nu.fork('x')\n"],
]

/** 모듈 로딩 우회 경로: proc.ts 포함 모든 파일에서 금지 */
const generalCases: Array<[string, string]> = [
  ['createRequire (node:module)', "import { createRequire } from 'node:module'\nexport const r = createRequire('/x')\n"],
  ['createRequire (module)', "import { createRequire } from 'module'\nexport const r = createRequire('/x')\n"],
  ['module.createRequire 멤버 호출', "import * as m from 'node:module'\nexport const r = m.createRequire('/x')\n"],
  ['worker_threads', "import { Worker } from 'node:worker_threads'\nexport const w = Worker\n"],
  ['cluster', "import cluster from 'node:cluster'\ncluster.fork()\n"],
  ['동적 문자열 import()', "export const m = import('node:' + 'child_process')\n"],
  ['템플릿 문자열 import()', 'const n = "child_process"\nexport const m = import(`node:${n}`)\n'],
  ['동적 문자열 require()', `const n = 'child' + '_process'\n${NO_REQ}export const m = require(n)\n`],
  ['동적 문자열 getBuiltinModule()', "const n = 'child' + '_process'\nexport const m = process.getBuiltinModule(n)\n"],
  ['process.binding()', "export const b = process.binding('spawn_sync')\n"],
  ["process['binding']()", "export const b = process['binding']('spawn_sync')\n"],
  ["m['createRequire'] 계산된 멤버", "import * as m from 'node:module'\nexport const r = m['createRequire']('/x')\n"],
]

const files = ['src/main/other.ts', 'src/main/sidecar.ts', 'src/preload/index.ts', 'src/renderer/src/App.tsx', 'test/x.test.ts']

describe('S7: 자식 프로세스 경로 제한 (eslint.config.mjs)', () => {
  for (const file of files) {
    for (const [label, code] of [...processCases, ...generalCases]) {
      it(`${file}: ${label} → lint 오류`, async () => {
        expect(hasRestricted(await ruleIds(code, file))).toBe(true)
      })
    }
  }

  it.each(processCases)('src/main/proc.ts는 예외: %s → 오류 없음', async (_label, code) => {
    const ids = await ruleIds(code, 'src/main/proc.ts')
    expect(ids.filter((id) => restricted.includes(id))).toEqual([])
  })

  it.each(generalCases)('src/main/proc.ts에도 적용: %s → lint 오류', async (_label, code) => {
    expect(hasRestricted(await ruleIds(code, 'src/main/proc.ts'))).toBe(true)
  })

  it('다른 모듈 import는 영향 없음', async () => {
    const code = "import { join } from 'node:path'\nimport { app } from 'electron'\nexport const p = join(app.getAppPath(), 'b')\nexport const r = import('./x')\n"
    expect(await ruleIds(code, 'src/main/other.ts')).toEqual([])
  })
})

describe('M5: 로그인 항목 API는 src/main/loginItem.ts에서만 (eslint.config.mjs LOGIN_SYNTAX)', () => {
  const loginCases: Array<[string, string]> = [
    ['app.setLoginItemSettings()', "import { app } from 'electron'\napp.setLoginItemSettings({ openAtLogin: true })\n"],
    ['app.getLoginItemSettings()', "import { app } from 'electron'\nexport const s = app.getLoginItemSettings()\n"],
    ["app['setLoginItemSettings']", "import { app } from 'electron'\napp['setLoginItemSettings']({ openAtLogin: true })\n"],
    ['구조 분해', "import { app } from 'electron'\nconst { setLoginItemSettings: s } = app\ns({ openAtLogin: true })\n"],
  ]
  for (const file of ['src/main/index.ts', 'src/main/other.ts', 'src/main/proc.ts', 'src/preload/index.ts', 'test/x.test.ts']) {
    it.each(loginCases)(`${file}: %s → lint 오류`, async (_label, code) => {
      expect(hasRestricted(await ruleIds(code, file))).toBe(true)
    })
  }

  it.each(loginCases)('src/main/loginItem.ts는 예외: %s → 오류 없음', async (_label, code) => {
    expect((await ruleIds(code, 'src/main/loginItem.ts')).filter((id) => restricted.includes(id))).toEqual([])
  })

  it.each(processCases.slice(0, 3))('src/main/loginItem.ts에도 S7은 그대로: %s → lint 오류', async (_label, code) => {
    expect(hasRestricted(await ruleIds(code, 'src/main/loginItem.ts'))).toBe(true)
  })

  it('가짜 객체의 속성 정의(테스트용)는 막지 않음', async () => {
    const code = 'export const api = { setLoginItemSettings: (s: { openAtLogin: boolean }) => void s }\n'
    expect((await ruleIds(code, 'test/x.test.ts')).filter((id) => restricted.includes(id))).toEqual([])
  })
})

describe('S7: 인라인 설정 주석으로 제한 규칙을 끄지 않음', () => {
  // eslint-disable과 /* eslint 규칙: "off" */ 모두 allowInlineConfig: false로 무시하고 다시 lint합니다.
  const strict = new ESLint({ cwd: root, allowInlineConfig: false })
  const guardedRules = [...restricted, '@typescript-eslint/no-require-imports']

  it('src/·test/·설정 파일을 주석 무시로 lint해도 S7 규칙 위반 0건', async () => {
    const results = await strict.lintFiles(['src', 'test', 'eslint.config.mjs', 'electron.vite.config.ts', 'vitest.config.mts'])
    expect(results.length).toBeGreaterThan(10)
    const hits = results.flatMap((r) =>
      r.messages
        .filter((m) => m.ruleId && guardedRules.includes(m.ruleId))
        .map((m) => `${relative(root, r.filePath)}:${m.line} ${m.ruleId}`),
    )
    expect(hits).toEqual([])
  })

  it.each([
    ['eslint-disable-next-line', "// eslint-disable-next-line @typescript-eslint/no-restricted-imports\nimport { spawn } from 'node:child_process'\nspawn('x')\n"],
    ['eslint 설정 주석', "/* eslint @typescript-eslint/no-restricted-imports: \"off\" */\nimport { spawn } from 'node:child_process'\nspawn('x')\n"],
  ])('검사 방식 자체가 동작함: %s로 끈 위반도 잡음', async (_label, code) => {
    const [r] = await strict.lintText(code, { filePath: resolve(root, 'src/main/other.ts') })
    expect(r?.messages.some((m) => m.ruleId && restricted.includes(m.ruleId))).toBe(true)
  })
})

describe('S22: renderer는 네트워크 API를 쓰지 않음 (eslint.config.mjs)', () => {
  const netRules = ['no-restricted-globals', 'no-restricted-properties']
  it.each([
    ['fetch()', "export const p = fetch('http://127.0.0.1:1/api/config')\n"],
    ['window.fetch()', "export const p = window.fetch('/x')\n"],
    ['globalThis.fetch()', "export const p = globalThis.fetch('/x')\n"],
    ['XMLHttpRequest', 'export const x = new XMLHttpRequest()\n'],
    ['WebSocket', "export const w = new WebSocket('ws://x')\n"],
    ['EventSource', "export const e = new EventSource('/x')\n"],
    ['navigator.sendBeacon', "export const b = navigator.sendBeacon('/x')\n"],
  ])('src/renderer: %s → lint 오류', async (_label, code) => {
    const ids = await ruleIds(code, 'src/renderer/src/x.ts')
    expect(ids.some((id) => netRules.includes(id))).toBe(true)
  })

  it('src/main의 fetch 등은 대상 아님 (renderer에만 적용)', async () => {
    const ids = await ruleIds("export const p = fetch('/x')\n", 'src/main/other.ts')
    expect(ids.filter((id) => netRules.includes(id))).toEqual([])
  })

  it('인라인 주석 무시로 renderer 실제 파일을 lint해도 위반 0건', async () => {
    const strict = new ESLint({ cwd: root, allowInlineConfig: false })
    const results = await strict.lintFiles(['src/renderer'])
    const hits = results.flatMap((r) => r.messages.filter((m) => m.ruleId && netRules.includes(m.ruleId)))
    expect(results.length).toBeGreaterThan(2)
    expect(hits).toEqual([])
  })
})
