/**
 * 로그인 시 자동 실행 (M5 2단계, Q-M5-2 → 가, #45). **실제 시스템 설정을 바꾸는 유일한 파일**입니다.
 *
 * - 실제 Electron API(로그인 항목 설정)는 `app.isPackaged && mode === 'live'`일 때만 부릅니다.
 *   그 밖(개발·sandbox·live-readonly·테스트·CI)에서는 **메모리에만 기록하는 모의 구현**을 돌려주고 실제 API를 부르지 않습니다.
 *   읽기(getter)도 개발 중에는 부르지 않습니다 — 이 파일은 읽기 API를 아예 쓰지 않습니다.
 * - 시작할 때 설정이 꺼져 있으면 아무 호출도 하지 않습니다(`syncAtStartup`). 기본값이 꺼짐이라 설치·업데이트만으로
 *   로그인 항목이 생기지 않습니다.
 * - ESLint가 로그인 항목 API 멤버 접근을 이 파일 밖에서 막습니다(eslint.config.mjs LOGIN_SYNTAX, test/lint.test.ts).
 * - electron을 import하지 않습니다. index.ts가 `app`을 `LoginItemApi`로 넘깁니다(테스트는 가짜 객체).
 */
import type { Mode } from './proc'

/** Electron `app`에서 쓰는 부분(이 파일만 호출) */
export interface LoginItemApi {
  setLoginItemSettings(settings: { openAtLogin: boolean }): void
}

export interface LoginItemPort {
  /** true면 실제 시스템을 바꿈(패키징 + live). 설정 화면의 "개발 모드" 안내에 씀 */
  readonly real: boolean
  set(openAtLogin: boolean): void
}

/** 개발·sandbox·테스트용: 기록만 합니다 */
export class MemoryLoginItemPort implements LoginItemPort {
  readonly real = false
  readonly calls: boolean[] = []
  set(openAtLogin: boolean): void {
    this.calls.push(openAtLogin)
  }
}

class RealLoginItemPort implements LoginItemPort {
  readonly real = true
  readonly #api: LoginItemApi
  constructor(api: LoginItemApi) {
    this.#api = api
  }
  set(openAtLogin: boolean): void {
    this.#api.setLoginItemSettings({ openAtLogin })
  }
}

/** 실제 포트는 패키징 + live에서만. 그 밖은 api를 받더라도 쓰지 않습니다. */
export function createLoginItemPort(opts: { packaged: boolean; mode: Mode; api: LoginItemApi }): LoginItemPort {
  if (opts.packaged === true && opts.mode === 'live') return new RealLoginItemPort(opts.api)
  return new MemoryLoginItemPort()
}

/** 시작할 때: 켜져 있을 때만 맞춰 둠(꺼져 있으면 호출 0회 → 실제 시스템 변화 없음) */
export function syncAtStartup(port: LoginItemPort, loginItem: boolean): void {
  if (loginItem) port.set(true)
}

/** 설정을 바꿨을 때: 값이 달라졌을 때만 */
export function onLoginItemChanged(port: LoginItemPort, before: boolean, after: boolean): void {
  if (before !== after) port.set(after)
}
