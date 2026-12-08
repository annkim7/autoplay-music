/** 응답 스키마 검증(zod 대신 의존성 없는 검증 함수)과 읽기 화면 배너. */
import { describe, expect, it } from 'vitest'
import { banners } from '../src/renderer/src/banners'
import { parseConfig, parsePing, parsePost, parseStatus } from '../src/shared/schema'
import type { AppStateView, ConfigView } from '../src/shared/schema'

const loc = { base: '/b', live: ['/b'], is_live: true }
const config = { wake_lead_min: 5, alarms: [{ id: 'a', name: 'n', enabled: true, start: '08:00', end: '', days: 'MTWRFSU', query: 'q', volume: '', wake: true }], warning: '', dirty: false, pmset_pending: false, launchd_broken: [], location: loc }

describe('schema', () => {
  it('config: 서버 필드는 엄격, 알람·모르는 키는 너그럽게', () => {
    expect(parseConfig(config).ok).toBe(true)
    const odd = parseConfig({ ...config, extra: 1, alarms: ['x', { name: 3, enabled: 'yes', query: ['q'] }] })
    expect(odd.ok).toBe(true)
    if (odd.ok) {
      expect(odd.value.alarms[0]?.malformed).toBe(true)
      expect(odd.value.alarms[1]).toMatchObject({ name: '3', enabled: false, query: '', malformed: false })
    }
    for (const [k, v] of [
      ['dirty', 'no'],
      ['pmset_pending', 1],
      ['launchd_broken', [1]],
      ['warning', null],
      ['location', { base: 'rel', live: [], is_live: true }],
      ['alarms', {}],
    ] as const) {
      const r = parseConfig({ ...config, [k]: v })
      expect(r.ok, k).toBe(false)
      if (!r.ok) expect(r.error).toContain(k === 'location' ? 'config.location.base' : `config.${k}`)
    }
  })

  it('status·ping', () => {
    expect(parseStatus({ pmset: '', agent: '', log: '' }).ok).toBe(true)
    expect(parseStatus({ pmset: '', agent: 1, log: '' }).ok).toBe(false)
    expect(parsePing({ app: 'jazz_settings', base: '/b' }).ok).toBe(true)
    expect(parsePing({ app: 'x', base: '/b' }).ok).toBe(false)
  })

  it('POST 응답 모양: 200 ok / 200 partial / 400 / 409 needs_confirm / 500 data', () => {
    const data = { ...config }
    expect(parsePost(200, { ok: true, messages: ['m'], data }).ok).toBe(true)
    expect(parsePost(200, { ok: false, partial: true, errors: ['e'], data }).ok).toBe(true)
    expect(parsePost(400, { ok: false, errors: ['e'] }).ok).toBe(true)
    const c = parsePost(409, { ok: false, needs_confirm: true, location: { ...loc, is_live: false }, errors: ['e'] })
    expect(c.ok && c.value.needs_confirm).toBe(true)
    expect(parsePost(409, { ok: false, errors: ['e'] }).ok).toBe(false) // 409인데 needs_confirm 없음
    expect(parsePost(500, { ok: false, errors: ['e'], data }).ok).toBe(true)
    expect(parsePost(500, { ok: true }).ok).toBe(false) // 200이 아닌데 ok: true
    expect(parsePost(200, { ok: true, data: { ...data, dirty: 'x' } }).ok).toBe(false)
  })
})

describe('banners (읽기 화면)', () => {
  const app = (over: Partial<AppStateView> = {}): AppStateView => ({ mode: 'sandbox', sidecar: { state: 'ready', busy: false }, writesEnabled: false, ...over })
  const cfg = (over: Partial<ConfigView> = {}): ConfigView => {
    const p = parseConfig(config)
    if (!p.ok) throw new Error('x')
    return { ...p.value, ...over }
  }
  const ids = (a?: AppStateView, c?: ConfigView) => banners(a, c).map((b) => b.id)

  it('복사본·dirty·pmset·broken·warning', () => {
    expect(ids(app(), cfg())).toStrictEqual(['sandbox'])
    expect(
      ids(app(), cfg({ location: { base: '/c', live: ['/b'], is_live: false }, dirty: true, pmset_pending: true, launchd_broken: ['x'], warning: 'w' })),
    ).toStrictEqual(['sandbox', 'copy', 'warning', 'dirty', 'pmset', 'broken'])
  })

  it('사이드카 상태: safety-failed는 오류와 stderr 원인을 보여 줌', () => {
    const b = banners(app({ sidecar: { state: 'failed', busy: false, reason: 'safety-failed', stderrTail: ['sidecar: 검사 3 실패'] } }), undefined)
    const s = b.find((x) => x.id === 'sidecar')
    expect(s?.level).toBe('error')
    expect(s?.lines.join('\n')).toMatch(/안전장치[\s\S]*검사 3 실패/)
    expect(ids(app({ sidecar: { state: 'backoff', busy: false, retryInMs: 2000 } }))).toContain('sidecar')
  })

  it('live-readonly·섞인 상태·적용 중 사망', () => {
    const a = app({
      mode: 'live-readonly',
      live: { kind: 'mixed', dirs: ['/a', '/b'], applyBlocked: true, notes: ['섞임'] },
      sidecar: { state: 'not-started', busy: false, message: '띄우지 않음' },
      interruptedApply: { checking: false, dirty: true, launchd_broken: [] },
    })
    expect(ids(a)).toStrictEqual(['readonly', 'sidecar', 'live-mixed', 'interrupted'])
    expect(ids(app({ interruptedApply: { checking: false, dirty: false, launchd_broken: [] } }))).toStrictEqual(['sandbox'])
  })
})
