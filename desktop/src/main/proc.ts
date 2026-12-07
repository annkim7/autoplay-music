/**
 * 자식 프로세스 실행의 유일한 통로 (안전 규칙 S7, ADR-0002 3절).
 *
 * main이 띄우는 **모든** 자식 프로세스(사이드카, Tray 정지의 `jazz.sh stop <id>` 등)는
 * `spawnChild()`로만 실행합니다. 이 파일만 `child_process`(와 Electron `utilityProcess`)를
 * 쓸 수 있고, 다른 파일은 ESLint(eslint.config.mjs)가 막습니다. lint는 실수 방지이고,
 * 우회 방지의 본 방어선은 M2b의 스파이 테스트(`proc.test.ts › every spawn goes through spawnChild`)입니다.
 *
 * M1에서는 타입과 시그니처만 정합니다. 본문은 M2b(SidecarManager·safety.ts)에서 구현합니다.
 * 구현할 때 지킬 것(ADR-0002 3절 "모드별 실행 인자와 env"):
 * - sandbox: HOME=<dev-home>, PATH=<fakebin>:/usr/bin:/bin, LOGNAME=USER=jazzdev, LANG
 * - live-readonly: 실제 HOME·LOGNAME·USER, PATH=/usr/bin:/bin:/usr/sbin, LANG. `jazz.sh` 실행은 거부
 * - live: live-readonly와 같은 env. `app.isPackaged`일 때만 허용
 * - 부모 env를 통째로 물려주지 않음(허용 목록만 전달)
 */
import type { ChildProcess } from 'node:child_process'

/** 실행 모드 (ADR-0002 1절). 패키징 전에는 sandbox·live-readonly만 허용(M2b의 safety.ts). */
export type Mode = 'sandbox' | 'live-readonly' | 'live'

/** 자식 프로세스에 넘기는 env. 허용 목록에 있는 키만 담습니다. */
export interface ChildEnv {
  readonly HOME: string
  readonly PATH: string
  readonly LOGNAME: string
  readonly USER: string
  readonly LANG: string
}

export function envFor(mode: Mode): ChildEnv {
  throw new Error(`envFor(${mode}): not implemented until M2b`)
}

export function spawnChild(mode: Mode, cmd: string, args: readonly string[]): ChildProcess {
  throw new Error(`spawnChild(${mode}, ${cmd}, ${args.length} args): not implemented until M2b`)
}
