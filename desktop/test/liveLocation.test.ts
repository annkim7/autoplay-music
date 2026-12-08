/**
 * 안전 규칙 S16 (M3 몫): live 설치 위치 판정.
 * 문자열 픽스처와 임시 폴더만 씁니다. 실제 `~/Library/LaunchAgents`·`~/scripts`는 열거나 stat하지 않습니다(S1·S4).
 * 홈도 가짜 문자열(`/Users/fake`)이거나 임시 폴더입니다.
 */
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ApiProxy } from '../src/main/apiProxy'
import { AppStateStore } from '../src/main/appState'
import { realpathNearest } from '../src/main/fsGuard'
import { decideLiveLocation, jazzShArgs, parsePlistXml, readLaunchAgents, sameLiveDirs } from '../src/main/liveLocation'
import type { PlistFile } from '../src/main/liveLocation'
import { tempRoot } from './helpers/sandbox'

const HOME = '/Users/fake'
const enc = (s: string): Uint8Array => new TextEncoder().encode(s)

function plist(args: string[], extra = ''): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '\t<key>Label</key>',
    '\t<string>com.fake.jazz.morning.start</string>',
    '\t<key>ProgramArguments</key>',
    '\t<array>',
    ...args.map((a) => `\t\t<string>${a}</string>`),
    '\t</array>',
    '\t<key>StartCalendarInterval</key>',
    '\t<dict><key>Hour</key><integer>8</integer><key>Minute</key><integer>0</integer></dict>',
    extra,
    '</dict>',
    '</plist>',
  ].join('\n')
}
const file = (name: string, xml: string): PlistFile => ({ name, data: enc(xml) })

describe('liveLocation (S16)', () => {
  it('mixed dirs block apply', async () => {
    const files = [
      file('com.fake.jazz.morning.start.plist', plist(['/bin/bash', '/Users/fake/scripts/jazz.sh', 'start', 'morning'])),
      file('com.fake.jazz.sleep.start.plist', plist(['/bin/bash', '/Users/fake/dev/copy/jazz.sh', 'start', 'sleep'])),
    ]
    const d = decideLiveLocation(files, { home: HOME })
    expect(d.kind).toBe('mixed')
    expect(d.applyBlocked).toBe(true)
    expect(d.base).toBeUndefined()
    expect(d.dirs).toStrictEqual(['/Users/fake/dev/copy', '/Users/fake/scripts'])

    // 판정이 프록시 적용 차단으로 이어짐 (live 모드에서도 apply 거부, save는 사이드카로)
    const store = new AppStateStore({ mode: 'live', live: d, getConfig: async () => ({ ok: false, error: { kind: 'not-ready', message: '' } }) })
    let sent = 0
    const proxy = new ApiProxy({
      mode: 'live',
      mgr: {
        connection: undefined,
        beginRequest: () => () => {},
      },
      transport: async () => {
        sent++
        return { status: 200, body: '{"ok": true}' }
      },
      applyBlockedReason: () => store.applyBlockedReason(),
    })
    const r = await proxy.post('apply', { alarms: [] })
    expect(r.ok === false && r.error.kind).toBe('blocked')
    expect(sent).toBe(0)
    expect(store.view.live?.applyBlocked).toBe(true)
  })

  it('한 폴더면 그 폴더, 여러 예약이 같은 폴더여도 single', () => {
    const files = [
      file('b.plist', plist(['/bin/bash', '/Users/fake/scripts/jazz.sh', 'start', 'morning'])),
      file('a.plist', plist(['/bin/bash', '/Users/fake/scripts/jazz.sh', 'stop', 'morning'])),
      file('other.plist', plist(['/usr/bin/true'])),
    ]
    const d = decideLiveLocation(files, { home: HOME })
    expect(d).toMatchObject({ kind: 'single', base: '/Users/fake/scripts', dirs: ['/Users/fake/scripts'], applyBlocked: false })
  })

  it('예약이 없으면 ~/scripts (none)', () => {
    expect(decideLiveLocation([], { home: HOME })).toMatchObject({ kind: 'none', base: '/Users/fake/scripts', dirs: [], applyBlocked: false })
    expect(decideLiveLocation([file('x.plist', plist(['/usr/bin/true']))], { home: HOME }).kind).toBe('none')
  })

  it('live_dirs()와 같은 규칙: Program 키, ~ 펼침, 이름은 정확히 jazz.sh(대소문자 구분), 예전 라벨 포함', () => {
    const prog = `<?xml version="1.0"?><plist version="1.0"><dict><key>Label</key><string>com.user.jazz</string><key>Program</key><string>~/scripts/jazz.sh</string></dict></plist>`
    expect(jazzShArgs(prog)).toStrictEqual(['~/scripts/jazz.sh'])
    expect(decideLiveLocation([file('com.user.jazz.plist', prog)], { home: HOME })).toMatchObject({ kind: 'single', base: '/Users/fake/scripts' })
    // Jazz.sh·jazz.sh.bak·jazz.shx는 jazz.sh가 아님 (Python Path(a).name == "jazz.sh")
    expect(jazzShArgs(plist(['/x/Jazz.sh', '/x/jazz.sh.bak', '/x/jazz.shx', '/y/jazz.sh']))).toStrictEqual(['/y/jazz.sh'])
    // ProgramArguments가 배열이 아니면 무시하고 Program만
    const weird = `<plist version="1.0"><dict><key>ProgramArguments</key><string>/z/jazz.sh</string><key>Program</key><string>/w/jazz.sh</string></dict></plist>`
    expect(jazzShArgs(weird)).toStrictEqual(['/w/jazz.sh'])
    // 엔티티·CDATA·주석·빈 태그
    const ent = `<plist version="1.0"><!-- c --><dict><key>ProgramArguments</key><array><string>/a&amp;b/jazz.sh</string><string><![CDATA[/c<d/jazz.sh]]></string><string/><true/></array></dict></plist>`
    expect(jazzShArgs(ent)).toStrictEqual(['/a&b/jazz.sh', '/c<d/jazz.sh'])
  })

  it('.plist가 아닌 파일·깨진 plist는 건너뜀 (Python처럼). 깨진 plist에 jazz.sh가 있으면 적용 차단', () => {
    const good = file('a.plist', plist(['/bin/bash', '/Users/fake/scripts/jazz.sh']))
    expect(decideLiveLocation([good, file('b.txt', plist(['/other/jazz.sh']))], { home: HOME }).kind).toBe('single')
    const broken = file('c.plist', '<plist><dict><key>ProgramArguments</key><array><string>/other/jazz.sh</string>')
    const d = decideLiveLocation([good, broken], { home: HOME })
    expect(d).toMatchObject({ kind: 'single', base: '/Users/fake/scripts', applyBlocked: true })
    expect(decideLiveLocation([good, file('d.plist', 'garbage')], { home: HOME }).applyBlocked).toBe(false)
  })

  it('바이너리 plist에 jazz.sh가 있으면 읽지 못하므로 적용 차단 (fail-closed)', () => {
    const bin = { name: 'bin.plist', data: enc('bplist00\u0000\u0001/Users/fake/scripts/jazz.sh') }
    const d = decideLiveLocation([bin], { home: HOME })
    expect(d.applyBlocked).toBe(true)
    expect(d.notes.join()).toMatch(/바이너리/)
    expect(decideLiveLocation([{ name: 'bin2.plist', data: enc('bplist00 nothing') }], { home: HOME }).applyBlocked).toBe(false)
  })

  it('parsePlistXml: 형식 오류는 예외', () => {
    for (const bad of ['', '<dict></dict>', '<plist><dict><key>a</key></dict></plist>', '<plist><string>x</plist>', '<plist><foo/></plist>', '<plist><string>&bogus;</string></plist>']) {
      expect(() => parsePlistXml(bad)).toThrow()
    }
    expect(parsePlistXml('<plist version="1.0"><array><integer>1</integer><real>2.5</real><false/></array></plist>')).toStrictEqual([1, 2.5, false])
  })

  it('jazz.sh가 링크면 대상 쪽 폴더 (Python resolve().parent와 같게) — 임시 폴더', () => {
    const root = tempRoot('autoplay-jazz-liveloc-')
    const real = join(root, 'real')
    const linkDir = join(root, 'linkdir')
    mkdirSync(real)
    mkdirSync(linkDir)
    writeFileSync(join(real, 'jazz.sh'), '')
    symlinkSync(join(real, 'jazz.sh'), join(linkDir, 'jazz.sh'))
    const d = decideLiveLocation([file('a.plist', plist([join(linkDir, 'jazz.sh')]))], { home: root, realpath: (p) => realpathNearest(p) })
    expect(d).toMatchObject({ kind: 'single', base: real })
  })

  it('readLaunchAgents: 주입한 임시 폴더의 *.plist만 읽고, 폴더가 없으면 빈 목록', () => {
    const root = tempRoot('autoplay-jazz-agents-')
    const agents = join(root, 'Library', 'LaunchAgents')
    mkdirSync(agents, { recursive: true })
    writeFileSync(join(agents, 'a.plist'), plist(['/bin/bash', join(root, 'scripts', 'jazz.sh')]))
    writeFileSync(join(agents, 'notes.txt'), 'x')
    const files = readLaunchAgents(agents)
    expect(files.map((f) => f.name)).toStrictEqual(['a.plist'])
    expect(decideLiveLocation(files, { home: root })).toMatchObject({ kind: 'single', base: join(root, 'scripts') })
    expect(readLaunchAgents(join(root, 'nope'))).toStrictEqual([])
  })

  it('sameLiveDirs: main 판정과 사이드카 location.live 비교 (다르면 적용 차단)', async () => {
    const single = decideLiveLocation([file('a.plist', plist(['/s/jazz.sh']))], { home: HOME })
    expect(sameLiveDirs(single, ['/s'])).toBe(true)
    expect(sameLiveDirs(single, ['/s', '/t'])).toBe(false)
    const none = decideLiveLocation([], { home: HOME })
    expect(sameLiveDirs(none, ['/Users/fake/scripts'])).toBe(true)

    // 앱 상태: 사이드카가 다른 목록을 보면 적용 차단
    const listeners: Array<(s: never) => void> = []
    const store = new AppStateStore({ mode: 'live', live: single, getConfig: async () => ({ ok: false, error: { kind: 'not-ready', message: '' } }) })
    const loc = { base: '/s', live: ['/s', '/t'], is_live: false }
    store.attach({
      status: { state: 'ready', busy: false },
      connection: { location: loc },
      onStatus: (fn) => {
        listeners.push(fn as never)
        return () => {}
      },
    })
    expect(store.applyBlockedReason()).toMatch(/S16/)
    expect(store.view.live?.applyBlocked).toBe(true)
  })
})
