/**
 * 적용 흐름 스모크 (PR 필수, S15·S17·S18) — Vitest 통합 테스트.
 *
 * safety-rules.md의 E2E `smoke: 409 cancel changes nothing`, `delete warning cancel`을 **실제 Electron 창 없이**
 * main 쪽 적용 흐름으로 돌립니다(Playwright는 설치돼 있지 않음. 실제 Electron E2E는 M6 몫).
 * - 임시 dev-home(prepare_dev_home.py)의 **실제 sandbox 사이드카** + fakebin + 임시 `JAZZ_FAKE_LOG`
 * - main 쪽: ApiProxy + WriteFlow + 가짜 네이티브 대화상자(답을 정해 둠) + 실제 BackupStore(FsGuard, 임시 dev-home 아래)
 * - 실제 ~/scripts·~/Library/LaunchAgents·launchd는 열거나 실행하지 않음(S4). LaunchAgents는 임시 HOME 안의 것뿐
 * - `/api/test`·`/api/stop`은 부르지 않음(jazz.sh를 정리 대상 밖으로 띄우므로, writeFlow.test.ts 단위 테스트로만)
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ApiProxy, nodeHttpTransport, verifyPing } from '../src/main/apiProxy'
import type { Transport } from '../src/main/apiProxy'
import { backupRoot, BackupStore } from '../src/main/backup'
import { allowedWriteRoots, FsGuard } from '../src/main/fsGuard'
import { readLaunchAgentsStrict } from '../src/main/liveLocation'
import { SidecarManager } from '../src/main/sidecarManager'
import { labelPrefix } from '../src/main/vanishing'
import type { VanishingItem } from '../src/main/vanishing'
import { WriteFlow } from '../src/main/writeFlow'
import type { Location } from '../src/shared/schema'
import { EXAMPLE_DATA, makeSandbox, SIDECAR, tempRoot, waitFor } from './helpers/sandbox'

const P = labelPrefix('jazzdev')

const plist = (label: string, script: string, verb: string, id: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>Label</key><string>${label}</string><key>ProgramArguments</key><array><string>/bin/bash</string><string>${script}</string><string>${verb}</string><string>${id}</string></array></dict></plist>\n`

async function setup(opts: { copyBase?: boolean; registered?: boolean; copyAnswer?: boolean; vanishAnswer?: boolean }) {
  const sb = await makeSandbox()
  const scripts = join(sb.devHome, 'scripts')
  const agents = join(sb.devHome, 'Library', 'LaunchAgents')
  mkdirSync(agents, { recursive: true })
  let other: string | undefined
  if (opts.copyBase) {
    // 임시 HOME의 LaunchAgents에 다른 임시 폴더의 jazz.sh를 실행하는 예약 → is_live=false(복사본) → 409
    other = join(tempRoot('autoplay-jazz-other-'), 'scripts')
    mkdirSync(other, { recursive: true })
    writeFileSync(join(other, 'jazz.sh'), '#!/bin/bash\nexit 0\n')
    writeFileSync(join(agents, `${P}morning.start.plist`), plist(`${P}morning.start`, join(other, 'jazz.sh'), 'start', 'morning'))
  }
  if (opts.registered) {
    // 이미 적용된 상태를 흉내: 예제 알람 2개의 예약이 이 sandbox의 jazz.sh를 실행(is_live=true). launchctl 기록은 없음
    for (const id of ['morning', 'sleep']) {
      writeFileSync(join(agents, `${P}${id}.start.plist`), plist(`${P}${id}.start`, join(scripts, 'jazz.sh'), 'start', id))
      writeFileSync(join(agents, `${P}${id}.stop.plist`), plist(`${P}${id}.stop`, join(scripts, 'jazz.sh'), 'stop', id))
    }
  }
  const mgr = new SidecarManager({ launch: sb.launch, script: SIDECAR, log: () => {}, verifyReady: (c) => verifyPing(c) })
  mgr.start()
  await waitFor(() => mgr.status.state === 'ready' || mgr.status.state === 'failed')
  expect(mgr.status.state).toBe('ready')

  // 백업: 임시 dev-home 아래 userData (패키징 전 규칙 그대로)
  const userData = join(sb.devHome, 'userData')
  const guard = new FsGuard(allowedWriteRoots({ packaged: false, userData, devHome: sb.devHome, tmp: tmpdir() }))
  const store = new BackupStore({ root: backupRoot({ packaged: false, userData, devHome: sb.devHome }), guard })

  // 적용 POST가 나가는 순간의 백업 목록과 confirm_copy 유무를 기록
  const applyPosts: Array<{ backups: number; confirmCopy: unknown }> = []
  const transport: Transport = (req) => {
    if (req.method === 'POST' && req.path === '/api/apply') {
      const body = JSON.parse(req.body ?? '{}') as Record<string, unknown>
      applyPosts.push({ backups: store.list().length, confirmCopy: body['confirm_copy'] })
    }
    return nodeHttpTransport(req)
  }
  const proxy = new ApiProxy({ mode: 'sandbox', mgr, transport })
  const asked = { copy: [] as Location[], vanish: [] as VanishingItem[][] }
  const flow = new WriteFlow({
    proxy,
    mode: 'sandbox',
    labelPrefix: P,
    confirmCopy: async (loc) => (asked.copy.push(loc), opts.copyAnswer ?? false),
    confirmVanishing: async (items) => (asked.vanish.push([...items]), opts.vanishAnswer ?? false),
    backup: (s) => store.create(s),
    removeBackup: (d) => store.remove(d), // 409 확인 취소 시 방금 만든 백업만 지움(2026-12-08 결정)
    // ADR-0002 8절: 임시 dev-home의 LaunchAgents만 읽음(실제 LaunchAgents 아님). 앱과 같이 dev-home 밖 링크 차단
    readLaunchAgents: () => readLaunchAgentsStrict(agents, { confineTo: sb.devHome }),
  })
  const alarmsJson = join(scripts, 'alarms.json')
  return { sb, mgr, flow, store, asked, applyPosts, other, scripts, agents, alarmsJson, before: readFileSync(alarmsJson) }
}

const launchctlLines = (log: string): string[] => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((l) => l.startsWith('launchctl ')) : [])

describe('적용 스모크 (실제 sandbox 사이드카 · 임시 dev-home)', () => {
  it('smoke: 409 cancel changes nothing', async () => {
    const t = await setup({ copyBase: true, copyAnswer: false })
    try {
      const r = await t.flow.apply(EXAMPLE_DATA)
      expect(r.ok === false && r.error.kind).toBe('cancelled')
      // 네이티브 확인에는 서버 409의 base·live
      expect(t.asked.copy).toStrictEqual([{ base: t.scripts, live: [t.other], is_live: false }])
      // 첫 전송에는 confirm_copy 없음(그 시점엔 백업이 이미 있음), 취소했으므로 재전송 없음
      expect(t.applyPosts).toStrictEqual([{ backups: 1, confirmCopy: undefined }])
      expect(r.ok ? 'ok' : r.error.backup).toBeUndefined() // 지웠으므로 결과에 백업 경로 없음
      // 아무것도 바뀌지 않음: launchctl 0줄, alarms.json 그대로, 적용 기록 없음
      expect(launchctlLines(t.sb.fakeLog)).toStrictEqual([])
      expect(readFileSync(t.alarmsJson).equals(t.before)).toBe(true)
      expect(existsSync(join(t.scripts, 'state', 'applied.json'))).toBe(false)
      // 409 확인에서 취소하면 그 적용을 위해 만든 백업을 지움(2026-12-08 결정) → 0개, 백업 루트는 남음
      expect(t.store.list()).toStrictEqual([])
      expect(existsSync(t.store.root)).toBe(true)
    } finally {
      await t.mgr.stop()
    }
  }, 60_000)

  it('delete warning cancel', async () => {
    const t = await setup({ registered: true, vanishAnswer: false })
    try {
      const withoutSleep = { ...EXAMPLE_DATA, alarms: EXAMPLE_DATA.alarms.filter((a) => a.id !== 'sleep') }
      const r = await t.flow.apply(withoutSleep)
      expect(r.ok === false && r.error.kind).toBe('cancelled')
      expect(t.asked.vanish).toHaveLength(1)
      expect(t.asked.vanish[0]?.map((v) => [v.label, v.reason, v.name])).toStrictEqual([
        [`${P}sleep.start`, 'deleted', '수면 재즈'],
        [`${P}sleep.stop`, 'deleted', '수면 재즈'],
      ])
      expect(t.applyPosts).toStrictEqual([]) // POST 없음
      expect(launchctlLines(t.sb.fakeLog)).toStrictEqual([])
      expect(readFileSync(t.alarmsJson).equals(t.before)).toBe(true)
      expect(t.store.list()).toStrictEqual([]) // 백업도 만들지 않음
      expect(existsSync(join(t.agents, `${P}sleep.start.plist`))).toBe(true)
    } finally {
      await t.mgr.stop()
    }
  }, 60_000)

  it('확인하면 백업 폴더를 먼저 만든 뒤 sandbox에만 적용 (com.jazzdev.jazz.*, 임시 HOME 안)', async () => {
    const t = await setup({ copyBase: true, copyAnswer: true })
    try {
      const token = t.mgr.connection?.authHeaders()['X-Token'] ?? ''
      expect(token.length).toBeGreaterThan(8)
      const plistBefore = readFileSync(join(t.agents, `${P}morning.start.plist`))
      const st = await new ApiProxy({ mode: 'sandbox', mgr: t.mgr }).get('status')
      const pmsetBefore = st.ok ? st.value.pmset : 'x'
      const r = await t.flow.apply(EXAMPLE_DATA)
      expect(r.ok && r.value).toMatchObject({ httpStatus: 200, ok: true })
      // 409 → 확인 → 한 번 재전송. 두 전송 모두 백업이 생긴 뒤, 확인했으므로 백업은 남음
      expect(t.applyPosts).toStrictEqual([
        { backups: 1, confirmCopy: undefined },
        { backups: 1, confirmCopy: { base: t.scripts, live: [t.other] } },
      ])
      const dir = r.ok ? r.value.backup : undefined
      expect(dir?.startsWith(join(t.sb.devHome, 'userData', 'backups') + '/')).toBe(true)
      expect(existsSync(join(dir ?? '/nonexistent', 'alarms.json'))).toBe(true)
      // ADR-0002 8절: 적용 전 jazz plist 원문(임시 dev-home의 것, 적용으로 덮어쓰이기 전 바이트)과 가짜 pmset 출력
      expect(readFileSync(join(dir ?? '', 'launchagents', `${P}morning.start.plist`)).equals(plistBefore)).toBe(true)
      expect(readFileSync(join(dir ?? '', 'pmset-sched.txt'), 'utf8')).toBe(`${pmsetBefore}\n`)
      // 사이드카 토큰은 백업 어디에도 없음(S21·S22). 권한: 폴더 0700, 파일 0600(2026-12-08 결정)
      expect(statSync(t.store.root).mode & 0o777).toBe(0o700)
      expect(statSync(dir ?? '').mode & 0o777).toBe(0o700)
      for (const f of readdirSync(dir ?? '', { recursive: true }) as string[]) {
        const p = join(dir ?? '', f)
        const st = statSync(p)
        if (st.isFile()) {
          expect(readFileSync(p, 'utf8'), f).not.toContain(token)
          expect(st.mode & 0o777, f).toBe(0o600)
        } else {
          expect(st.mode & 0o777, f).toBe(0o700)
        }
      }
      // 적용은 가짜 launchctl로 sandbox 라벨에만, plist는 임시 HOME 안에만
      const lines = launchctlLines(t.sb.fakeLog)
      expect(lines.length).toBeGreaterThan(0)
      for (const l of lines) expect(l).toContain(P)
      for (const l of lines.filter((x) => x.includes('.plist'))) expect(l).toContain(join(t.sb.devHome, 'Library', 'LaunchAgents') + '/')
      expect(existsSync(join(t.agents, `${P}sleep.stop.plist`))).toBe(true)
      expect(existsSync(join(t.scripts, 'state', 'applied.json'))).toBe(true)
    } finally {
      await t.mgr.stop()
    }
  }, 60_000)
})
