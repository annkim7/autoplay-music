// @ts-check
import js from '@eslint/js'
import { defineConfig } from 'eslint/config'
import globals from 'globals'
import tseslint from 'typescript-eslint'

/**
 * 안전 규칙 S7: 자식 프로세스는 src/main/proc.ts의 spawnChild()로만 실행합니다.
 *
 * 이 lint는 **실수 방지**용입니다. 정적 분석이라 아래는 원리상 다 막지 못합니다.
 * - 문자열을 런타임에 조립하는 경우(일부는 "리터럴이 아닌 import()/require() 금지"로 막음)
 * - 인라인 설정 주석(`eslint-disable`, `/* eslint 규칙: off *\/`). test/lint.test.ts가 인라인 설정을 무시하고
 *   실제 파일을 다시 lint해서, 주석으로 S7 규칙을 끈 곳이 있으면 실패시킵니다.
 * - 변수에 담은 뒤의 간접 접근(예: `const k = 'utility' + 'Process'; electron[k]`)
 * **우회 방지**의 본 방어선은 M2b의 `proc.test.ts › every spawn goes through spawnChild`
 * (child_process 스파이로 호출 출처 확인)입니다.
 *
 * 규칙은 두 묶음입니다.
 * - PROCESS_*: 자식 프로세스를 만드는 경로(child_process, Electron utilityProcess). proc.ts만 예외
 * - GENERAL_*: 모듈 로딩 우회 경로(createRequire, worker_threads, cluster, 비리터럴 import 등). proc.ts도 적용
 * 동작은 test/lint.test.ts가 증명합니다. 규칙을 추가할 때는 어느 묶음인지 정하고 테스트를 같이 추가하세요.
 */
const CP_MSG = 'S7: child_process는 src/main/proc.ts에서만 씁니다. spawnChild()를 쓰세요.'
const UP_MSG = 'S7: Electron utilityProcess도 자식 프로세스입니다. src/main/proc.ts에서만 씁니다.'
const LOADER_MSG = 'S7: 모듈 로딩 우회 경로는 금지입니다(lint 우회 방지). 필요하면 리뷰에서 예외를 정하세요.'
const CP_RE = '/^(node:)?child_process$/'

/** @type {Array<{name: string, message: string, importNames?: string[]}>} */
const PROCESS_IMPORT_PATHS = [
  { name: 'child_process', message: CP_MSG },
  { name: 'node:child_process', message: CP_MSG },
  { name: 'electron', importNames: ['utilityProcess'], message: UP_MSG },
]
/** @type {Array<{name: string, message: string, importNames?: string[]}>} */
const GENERAL_IMPORT_PATHS = [
  { name: 'module', importNames: ['createRequire'], message: LOADER_MSG },
  { name: 'node:module', importNames: ['createRequire'], message: LOADER_MSG },
  { name: 'worker_threads', message: LOADER_MSG },
  { name: 'node:worker_threads', message: LOADER_MSG },
  { name: 'cluster', message: LOADER_MSG },
  { name: 'node:cluster', message: LOADER_MSG },
]

/**
 * `obj.name`과 `obj['name']`(계산된 멤버 접근)을 함께 잡는 속성 조건.
 * Identifier는 `.name`, 문자열 Literal은 `.value`로 비교해야 하므로 :matches로 묶습니다.
 * @param {string} path 예: 'property', 'callee.property'
 * @param {string} v 예: "'utilityProcess'" 또는 '/^(a|b)$/'
 */
const prop = (path, v) => `:matches([${path}.name=${v}], [${path}.value=${v}])`

const PROCESS_SYNTAX = [
  { selector: `ImportExpression[source.value=${CP_RE}]`, message: CP_MSG },
  { selector: `CallExpression[callee.name='require'][arguments.0.value=${CP_RE}]`, message: CP_MSG },
  { selector: `CallExpression${prop('callee.property', "'getBuiltinModule'")}[arguments.0.value=${CP_RE}]`, message: CP_MSG },
  { selector: `MemberExpression${prop('property', "'utilityProcess'")}`, message: UP_MSG },
  { selector: `ObjectPattern > Property${prop('key', "'utilityProcess'")}`, message: UP_MSG },
]
const GENERAL_SYNTAX = [
  { selector: "ImportExpression[source.type!='Literal']", message: LOADER_MSG },
  { selector: "CallExpression[callee.name='require'][arguments.0.type!='Literal']", message: LOADER_MSG },
  { selector: `CallExpression${prop('callee.property', "'getBuiltinModule'")}[arguments.0.type!='Literal']`, message: LOADER_MSG },
  { selector: `MemberExpression${prop('property', "'createRequire'")}`, message: LOADER_MSG },
  { selector: `MemberExpression[object.name='process']${prop('property', '/^(binding|_linkedBinding|dlopen)$/')}`, message: LOADER_MSG },
]

const NET_MSG = 'S22: renderer는 네트워크를 쓰지 않습니다. window.jazz(contextBridge) 함수만 쓰세요.'
const RENDERER_NET_GLOBALS = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'].map((name) => ({ name, message: NET_MSG }))
const RENDERER_NET_PROPS = ['window', 'globalThis', 'self', 'navigator'].flatMap((object) =>
  ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon'].map((property) => ({ object, property, message: NET_MSG })),
)

export default defineConfig(
  { ignores: ['out/**', 'dist/**', 'node_modules/**', '.dev-home/**'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx,mts,cts,js,mjs,cjs}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        { paths: [...PROCESS_IMPORT_PATHS, ...GENERAL_IMPORT_PATHS] },
      ],
      'no-restricted-syntax': ['error', ...PROCESS_SYNTAX, ...GENERAL_SYNTAX],
      '@typescript-eslint/no-require-imports': 'error',
    },
  },
  {
    // proc.ts는 PROCESS_* 묶음만 풀고 GENERAL_* 묶음은 그대로 적용합니다.
    files: ['src/main/proc.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', { paths: GENERAL_IMPORT_PATHS }],
      'no-restricted-syntax': ['error', ...GENERAL_SYNTAX],
    },
  },
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    rules: {
      // 안전 규칙 S22: renderer는 네트워크를 쓰지 않고 window.jazz(contextBridge)만 씁니다(CSP connect-src 'none'과 이중).
      'no-restricted-globals': ['error', ...RENDERER_NET_GLOBALS],
      'no-restricted-properties': ['error', ...RENDERER_NET_PROPS],
    },
  },
  {
    files: ['src/main/**/*.ts', 'src/preload/**/*.ts', 'test/**/*.ts', '*.{ts,mjs,mts}'],
    languageOptions: { globals: globals.node },
  },
)
