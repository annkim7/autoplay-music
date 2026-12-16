/**
 * M6 P1 E2E 공통 fixture (#57). 시나리오는 `@playwright/test` 대신 여기의 `test`를 씁니다.
 * - `tempApp`: 테스트마다 새 임시 앱 루트(helpers/tempApp.ts). 테스트가 실패해도 끝나면 지웁니다.
 *   준비 시간은 annotation `prep`(ms)에 남깁니다.
 * workers 1(playwright.config.ts)이라 테스트끼리 앱이 겹치지 않습니다.
 */
import { test as base } from '@playwright/test'
import { makeTempApp, removeTempApp } from './tempApp'
import type { TempApp } from './tempApp'

export const PREP_ANNOTATION = 'prep'

export const test = base.extend<{ tempApp: TempApp }>({
  // Playwright는 첫 인자가 구조 분해 형태여야 합니다(쓰는 fixture 없음)
  // eslint-disable-next-line no-empty-pattern
  tempApp: async ({}, use, info) => {
    const t0 = performance.now()
    const tmp = await makeTempApp()
    info.annotations.push({ type: PREP_ANNOTATION, description: (performance.now() - t0).toFixed(0) })
    try {
      await use(tmp)
    } finally {
      removeTempApp(tmp.root)
    }
  },
})

export { expect } from '@playwright/test'
