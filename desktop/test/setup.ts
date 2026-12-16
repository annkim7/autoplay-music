/**
 * 테스트 env 격리 (안전 규칙 S4 `setup › isolatedEnv`).
 *
 * M1: HOME을 테스트마다 새 임시 폴더로 바꿉니다. 실수로 `~/scripts`나
 * `~/Library/LaunchAgents`를 가리키는 코드가 있어도 임시 폴더를 보게 됩니다.
 *
 * M2a: PATH를 `<desktop/dev/fakebin>:/usr/bin:/bin`으로 바꿉니다(ADR-0002 sandbox env와 같은 순서).
 * 이름으로 부르는 launchd·전원·AppleScript 명령은 가짜 명령이 먼저 잡힙니다.
 * 단언은 test/env.test.ts에 있습니다.
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const FAKEBIN = resolve(__dirname, '../dev/fakebin')

process.env['HOME'] = mkdtempSync(join(tmpdir(), 'autoplay-jazz-test-home-'))
process.env['PATH'] = [FAKEBIN, '/usr/bin', '/bin'].join(':')
// M6 P1 결정 2: 테스트 표시. src/main/testGuards.ts가 이것을 보면 live 계열을 sandbox로 강제합니다.
process.env['JAZZ_TEST_RUN'] = '1'
