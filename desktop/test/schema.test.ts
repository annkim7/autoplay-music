/** 응답 스키마 검증(zod 대신 의존성 없는 검증 함수)과 읽기 화면 배너. */
import { describe, expect, it } from 'vitest'
import { banners } from '../src/renderer/src/banners'
import { parseConfig, parsePing, parsePost, parseSettingsInput, parseStatus } from '../src/shared/schema'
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

describe('쓰기 payload 검증 문구 (M4 화면 확인 후속)', () => {
  const alarm = config.alarms[0]

  it('알람 0개 → 접두사 없는 쉬운 문장(사이드카 문구와 맞춤)', () => {
    expect(parseSettingsInput({ wake_lead_min: 5, alarms: [] })).toStrictEqual({ ok: false, error: '알람은 하나 이상 있어야 합니다' })
  })

  it('알람 21개 → 최대 개수 문장, 20개는 통과', () => {
    expect(parseSettingsInput({ wake_lead_min: 5, alarms: Array.from({ length: 21 }, () => alarm) })).toStrictEqual({
      ok: false,
      error: '알람은 최대 20개까지 만들 수 있습니다',
    })
    expect(parseSettingsInput({ wake_lead_min: 5, alarms: Array.from({ length: 20 }, () => alarm) }).ok).toBe(true)
  })

  it('그 밖의 모양 오류는 예전처럼 "입력 형식 오류: 필드" (범위 밖 문구는 그대로)', () => {
    expect(parseSettingsInput({ wake_lead_min: 5, alarms: 'x' })).toStrictEqual({ ok: false, error: '입력 형식 오류: alarms (하나 이상)' })
    expect(parseSettingsInput({ wake_lead_min: 'x', alarms: [alarm] })).toStrictEqual({ ok: false, error: '입력 형식 오류: wake_lead_min (0~60 사이의 정수)' })
    expect(parseSettingsInput({ wake_lead_min: 5, alarms: [{ ...alarm, enabled: 'yes' }] })).toStrictEqual({ ok: false, error: '입력 형식 오류: alarms[0].enabled' })
  })
})

describe('banners (읽기 화면)', () => {
  const app = (over: Partial<AppStateView> = {}): AppStateView => ({ mode: 'sandbox', sidecar: { state: 'ready', busy: false }, writes: { save: true, apply: true }, ...over })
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

  it('섞인 상태: 읽기 전용으로 띄웠을 때와 띄우지 못했을 때 문구를 구분, 복사본 배너는 내지 않음', () => {
    const live = { kind: 'mixed' as const, dirs: ['/a', '/s'], applyBlocked: true, notes: ['섞임'] }
    const shown = app({
      mode: 'live-readonly',
      modeNotice: '섞인 상태라 읽기 전용으로 낮췄습니다',
      live: { ...live, shownBase: '/s' },
      sidecar: { state: 'ready', busy: false },
    })
    const copyCfg = cfg({ location: { base: '/s', live: ['/a', '/s'], is_live: false } })
    expect(ids(shown, copyCfg)).toStrictEqual(['readonly', 'mode-notice', 'live-mixed'])
    const m = banners(shown, copyCfg).find((b) => b.id === 'live-mixed')
    const text = m?.lines.join('\n') ?? ''
    expect(text).toMatch(/읽기 전용으로 띄웠습니다\(기준 폴더: \/s\)/)
    expect(text).toMatch(/적용을 막습니다/)
    expect(text).not.toMatch(/띄우지 않아/)

    // ready가 아니면 "띄웠습니다"라고 말하지 않음: 실패·정지는 "띄우려 했으나", 준비·재시도 중은 "띄우는 중"
    const mixedText = (sidecar: AppStateView['sidecar']) =>
      banners(app({ mode: 'live-readonly', live: { ...live, shownBase: '/s' }, sidecar }), undefined)
        .find((b) => b.id === 'live-mixed')
        ?.lines.join('\n') ?? ''
    for (const s of [
      { state: 'failed', busy: false, reason: 'base-mismatch' },
      { state: 'stopped', busy: false },
    ] as const) {
      const t = mixedText(s)
      expect(t).toMatch(/띄우려 했으나 멈춰 설정을 보여 줄 수 없습니다/)
      expect(t).not.toMatch(/띄웠습니다/)
      expect(t).toMatch(/적용을 막습니다/)
    }
    for (const s of [
      { state: 'starting', busy: false },
      { state: 'backoff', busy: false, retryInMs: 2000 },
      { state: 'idle', busy: false },
    ] as const) {
      const t = mixedText(s)
      expect(t).toMatch(/띄우는 중입니다/)
      expect(t).not.toMatch(/띄웠습니다|띄우려 했으나/)
    }

    const notShown = app({ mode: 'live-readonly', live, sidecar: { state: 'not-started', busy: false, message: '설치본 없음' } })
    const n = banners(notShown, undefined).find((b) => b.id === 'live-mixed')
    expect(n?.lines.join('\n')).toMatch(/띄우지 않아 설정을 보여 줄 수 없습니다/)
    expect(n?.lines.join('\n')).not.toMatch(/읽기 전용으로 띄웠습니다/)
    expect(ids(notShown)).toStrictEqual(['readonly', 'sidecar', 'live-mixed'])

    // 섞인 상태가 아니면 복사본 배너는 그대로
    expect(ids(app({ mode: 'live' }), copyCfg)).toContain('copy')
  })
})
