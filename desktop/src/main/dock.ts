/**
 * Dock 숨김/표시 (M5 2단계, ADR-0003 5절). electron을 import하지 않습니다(`app.dock`은 포트로 주입).
 *
 * - 창이 하나도 없으면 Dock 아이콘을 숨기고, 창을 열면 보입니다.
 * - **Tray가 실제로 만들어진 뒤에만 숨깁니다.** Tray 없이 Dock까지 숨기면 앱에 다시 들어갈 길이 없습니다.
 * - 판단은 창의 `closed`(실제로 닫힌 뒤)에서 합니다. `close`는 미저장 확인으로 취소될 수 있습니다.
 */
export interface DockPort {
  show(): void
  hide(): void
}

export class DockController {
  readonly #dock: DockPort | undefined
  readonly #windowCount: () => number
  readonly #trayReady: () => boolean
  #hidden = false

  constructor(opts: { dock: DockPort | undefined; windowCount: () => number; trayReady: () => boolean }) {
    this.#dock = opts.dock
    this.#windowCount = opts.windowCount
    this.#trayReady = opts.trayReady
  }

  get hidden(): boolean {
    return this.#hidden
  }

  /** 창을 만들기 직전 */
  onWindowOpening(): void {
    if (!this.#hidden || !this.#dock) return
    this.#dock.show()
    this.#hidden = false
  }

  /** 창이 실제로 닫힌 뒤, 또는 창 없이 시작할 때(Tray 전용 시작) */
  onNoWindowMaybe(): void {
    if (this.#hidden || !this.#dock || !this.#trayReady() || this.#windowCount() > 0) return
    this.#dock.hide()
    this.#hidden = true
  }
}
