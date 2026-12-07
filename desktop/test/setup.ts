/**
 * 테스트 env 격리 (안전 규칙 S4 `setup › isolatedEnv`).
 *
 * M1: HOME을 테스트마다 새 임시 폴더로 바꿉니다. 실수로 `~/scripts`나
 * `~/Library/LaunchAgents`를 가리키는 코드가 있어도 임시 폴더를 보게 됩니다.
 *
 * TODO(M2a): desktop/dev/fakebin이 생기면 PATH 첫 항목을 fakebin으로 바꾸고,
 * test/env.test.ts에 "PATH 첫 항목이 fakebin" 단언을 추가합니다.
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env['HOME'] = mkdtempSync(join(tmpdir(), 'autoplay-jazz-test-home-'))
