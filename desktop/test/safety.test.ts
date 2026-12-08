/** 안전 규칙 S5·S6: 모드 판정과 사이드카 인자 (src/main/safety.ts, 순수 함수) */
import { describe, expect, it } from 'vitest'
import { envFor } from '../src/main/proc'
import type { Mode } from '../src/main/proc'
import { buildSidecarLaunch, expectedHandshakeMode, resolveMode } from '../src/main/safety'

describe('S5·S6: resolveMode', () => {
  it('defaults to sandbox when unpackaged', () => {
    expect(resolveMode({ packaged: false, envMode: undefined })).toStrictEqual({ mode: 'sandbox' })
    expect(resolveMode({ packaged: false, envMode: '' })).toStrictEqual({ mode: 'sandbox' })
  })

  it('forces sandbox when env=live and unpackaged', () => {
    const d = resolveMode({ packaged: false, envMode: 'live' })
    expect(d.mode).toBe('sandbox')
    expect(d.forced).toMatch(/live/)
  })

  // env 조합 표: 패키징 전 허용은 sandbox·live-readonly 둘뿐
  const table: Array<[boolean, string | undefined, Mode, boolean]> = [
    // packaged, JAZZ_DESKTOP_MODE, 결과, 강제됨
    [false, undefined, 'sandbox', false],
    [false, '', 'sandbox', false],
    [false, 'sandbox', 'sandbox', false],
    [false, 'live-readonly', 'live-readonly', false],
    [false, ' live-readonly ', 'live-readonly', false],
    [false, 'live', 'sandbox', true],
    [false, 'LIVE', 'sandbox', true],
    [false, 'production', 'sandbox', true],
    [true, undefined, 'live', false],
    [true, 'live', 'live', false],
    [true, 'live-readonly', 'live-readonly', false],
    [true, 'sandbox', 'live-readonly', true],
    [true, 'weird', 'live-readonly', true],
  ]
  it.each(table)('env 조합: packaged=%s, env=%j → %s (강제=%s)', (packaged, envMode, mode, forced) => {
    const d = resolveMode({ packaged, envMode })
    expect(d.mode).toBe(mode)
    expect(d.forced !== undefined).toBe(forced)
  })

  it('패키징 전에는 어떤 env 값으로도 live가 나오지 않음', () => {
    for (const v of [undefined, '', 'live', 'Live', 'live ', 'live-readonly', 'sandbox', 'x']) {
      expect(resolveMode({ packaged: false, envMode: v }).mode).not.toBe('live')
    }
  })
})

describe('buildSidecarLaunch (ADR-0002 3절 표)', () => {
  const lang = 'en_US.UTF-8'

  it('sandbox: HOME and --base come from one dev-home string', () => {
    // [입력, 기대 HOME]. 문자열로만 정규화: 링크를 풀지 않으므로 /private 접두가 붙지 않고 대소문자도 그대로
    const cases: Array<[string, string]> = [
      ['/tmp/x/.dev-home', '/tmp/x/.dev-home'],
      ['/tmp/x/.dev-home/', '/tmp/x/.dev-home'],
      ['/tmp/x/./.dev-home//', '/tmp/x/.dev-home'],
      ['/var/folders/Ab/T/dh', '/var/folders/Ab/T/dh'],
      ['/Users/Someone/Proj/desktop/.dev-home', '/Users/Someone/Proj/desktop/.dev-home'],
    ]
    for (const [devHome, home] of cases) {
      const l = buildSidecarLaunch('sandbox', { packaged: false, lang, sandbox: { devHome, fakebin: '/r/desktop/dev/fakebin/' } })
      const env = envFor('sandbox', l.envCtx)
      const base = l.args[l.args.indexOf('--base') + 1]
      expect(env.HOME).toBe(home)
      expect(base).toBe(`${env.HOME}/scripts`)
      expect(l.base).toBe(base)
    }
  })

  it('sandbox 인자는 --sandbox --fakebin <f> --base <dev-home>/scripts', () => {
    const l = buildSidecarLaunch('sandbox', { packaged: false, lang, sandbox: { devHome: '/d/.dev-home', fakebin: '/d/dev/fakebin' } })
    expect(l.args).toStrictEqual(['--sandbox', '--fakebin', '/d/dev/fakebin', '--base', '/d/.dev-home/scripts'])
    expect(envFor('sandbox', l.envCtx).PATH).toBe('/d/dev/fakebin:/usr/bin:/bin')
  })

  it('live-readonly 인자는 --live --readonly --base <live>, live는 패키징 후에만', () => {
    const live = { liveBase: '/Users/u/scripts', liveHome: '/Users/u', liveUser: 'u' }
    expect(buildSidecarLaunch('live-readonly', { packaged: false, lang, live }).args).toStrictEqual(['--live', '--readonly', '--base', '/Users/u/scripts'])
    expect(() => buildSidecarLaunch('live', { packaged: false, lang, live })).toThrow(/패키징/)
    expect(buildSidecarLaunch('live', { packaged: true, lang, live }).args).toStrictEqual(['--live', '--base', '/Users/u/scripts'])
  })

  it('상대경로·빈 값은 거부', () => {
    expect(() => buildSidecarLaunch('sandbox', { packaged: false, lang, sandbox: { devHome: 'rel', fakebin: '/f' } })).toThrow(/절대경로/)
    expect(() => buildSidecarLaunch('sandbox', { packaged: false, lang, sandbox: { devHome: '/', fakebin: '/f' } })).toThrow()
    expect(() => buildSidecarLaunch('sandbox', { packaged: false, lang })).toThrow()
    expect(() => buildSidecarLaunch('live-readonly', { packaged: false, lang })).toThrow()
  })

  it('핸드셰이크 기대값: live-readonly는 mode=live, readonly=true', () => {
    expect(expectedHandshakeMode('sandbox')).toStrictEqual({ mode: 'sandbox', readonly: false })
    expect(expectedHandshakeMode('live-readonly')).toStrictEqual({ mode: 'live', readonly: true })
    expect(expectedHandshakeMode('live')).toStrictEqual({ mode: 'live', readonly: false })
  })
})
