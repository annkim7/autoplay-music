/**
 * live 계열의 실제 설치 위치 판정 (ADR-0002 5절, 안전 규칙 S16 M3 몫).
 *
 * `jazz_settings.live_dirs()`(:182-195)와 같은 규칙을 TS로 옮깁니다.
 * - LaunchAgents 폴더의 **모든** `*.plist`(이름 정렬)에서 `ProgramArguments`(배열) + `Program`을 모아,
 *   이름이 정확히 `jazz.sh`인 인자의 부모 폴더를 모읍니다(대소문자 구분: Python `Path(a).name == "jazz.sh"`와 같게).
 *   `~`·`~/`는 홈으로 펼치고, 폴더는 주입한 realpath로 맞춘 뒤 정렬합니다.
 * - 정확히 한 폴더 → 그 폴더(`single`). 하나도 없으면 `~/scripts`의 realpath(`none`).
 *   **여러 폴더면 "섞인 상태"(`mixed`)로 보고 적용을 막습니다.** (사이드카는 읽기 전용으로 띄움: launchPlan.ts)
 * - 읽지 못한 plist는 Python처럼 건너뜁니다. 단, XML이 아닌(바이너리) plist에 `jazz.sh` 글자가 들어 있으면
 *   Python은 읽지만 여기서는 읽지 못하므로 판정이 어긋날 수 있어 **적용을 막습니다**(fail-closed).
 *
 * 판정 함수(`decideLiveLocation`)와 plist 파서는 **순수 함수**입니다(파일시스템 없음). 실제 폴더를 읽는
 * `readLaunchAgents(dir)`는 앱 런타임의 live 계열에서만 부르고, 테스트는 임시 폴더·문자열 픽스처만 씁니다(S1·S4).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { posix } from 'node:path'
import type { LiveLocationView } from '../shared/schema'

export interface PlistFile {
  readonly name: string
  readonly data: Uint8Array
}

export type LiveLocation = LiveLocationView & { readonly base?: string }

// ---------- 아주 작은 XML plist 파서 (dict·array·string·key·숫자·불리언·date·data) ----------

type PlistValue = string | number | boolean | PlistValue[] | { [k: string]: PlistValue }

class PlistParseError extends Error {}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (m, e: string) => {
    if (e.startsWith('#x')) return String.fromCodePoint(parseInt(e.slice(2), 16))
    if (e.startsWith('#')) return String.fromCodePoint(parseInt(e.slice(1), 10))
    const v = ENTITIES[e]
    if (v === undefined) throw new PlistParseError(`모르는 엔티티 ${m}`)
    return v
  })
}

interface Tok {
  kind: 'open' | 'close' | 'empty' | 'text'
  name: string
  text: string
}

function tokenize(xml: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  while (i < xml.length) {
    const lt = xml.indexOf('<', i)
    if (lt < 0) {
      out.push({ kind: 'text', name: '', text: xml.slice(i) })
      break
    }
    if (lt > i) out.push({ kind: 'text', name: '', text: xml.slice(i, lt) })
    if (xml.startsWith('<!--', lt)) {
      const e = xml.indexOf('-->', lt + 4)
      if (e < 0) throw new PlistParseError('주석이 닫히지 않음')
      i = e + 3
      continue
    }
    if (xml.startsWith('<?', lt)) {
      const e = xml.indexOf('?>', lt + 2)
      if (e < 0) throw new PlistParseError('처리 명령이 닫히지 않음')
      i = e + 2
      continue
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      const e = xml.indexOf(']]>', lt + 9)
      if (e < 0) throw new PlistParseError('CDATA가 닫히지 않음')
      out.push({ kind: 'text', name: '', text: xml.slice(lt + 9, e).replace(/&/g, '&amp;').replace(/</g, '&lt;') })
      i = e + 3
      continue
    }
    if (xml.startsWith('<!', lt)) {
      const e = xml.indexOf('>', lt + 2)
      if (e < 0) throw new PlistParseError('DOCTYPE이 닫히지 않음')
      i = e + 1
      continue
    }
    const gt = xml.indexOf('>', lt + 1)
    if (gt < 0) throw new PlistParseError('태그가 닫히지 않음')
    const raw = xml.slice(lt + 1, gt).trim()
    const m = /^(\/?)([A-Za-z_][\w.-]*)(?:\s[^>]*?)?(\/?)$/.exec(raw)
    if (!m) throw new PlistParseError('태그 형식 오류')
    const [, slash, name = '', selfClose] = m
    out.push({ kind: slash ? 'close' : selfClose ? 'empty' : 'open', name, text: '' })
    i = gt + 1
  }
  return out
}

/** XML plist 문자열 → 값. 지원하지 않는 형식이면 예외. */
export function parsePlistXml(xml: string): PlistValue {
  const toks = tokenize(xml).filter((t) => t.kind !== 'text' || t.text.trim() !== '')
  let p = 0
  const peek = (): Tok | undefined => toks[p]
  const next = (): Tok => {
    const t = toks[p++]
    if (!t) throw new PlistParseError('예상보다 일찍 끝남')
    return t
  }
  const textUntilClose = (name: string): string => {
    let s = ''
    for (;;) {
      const t = next()
      if (t.kind === 'text') s += t.text
      else if (t.kind === 'close' && t.name === name) return decodeEntities(s)
      else throw new PlistParseError(`<${name}> 안에 다른 태그`)
    }
  }
  const value = (depth: number): PlistValue => {
    if (depth > 64) throw new PlistParseError('너무 깊음')
    const t = next()
    if (t.kind === 'empty') {
      if (t.name === 'true') return true
      if (t.name === 'false') return false
      if (t.name === 'string' || t.name === 'data' || t.name === 'date') return ''
      if (t.name === 'array') return []
      if (t.name === 'dict') return {}
      throw new PlistParseError(`모르는 빈 태그 <${t.name}/>`)
    }
    if (t.kind !== 'open') throw new PlistParseError('값 태그가 아님')
    switch (t.name) {
      case 'string':
      case 'date':
      case 'data':
        return textUntilClose(t.name)
      case 'integer':
      case 'real': {
        const n = Number(textUntilClose(t.name).trim())
        if (!Number.isFinite(n)) throw new PlistParseError('숫자 형식 오류')
        return n
      }
      case 'true':
      case 'false':
        textUntilClose(t.name)
        return t.name === 'true'
      case 'array': {
        const arr: PlistValue[] = []
        while (!(peek()?.kind === 'close' && peek()?.name === 'array')) arr.push(value(depth + 1))
        next()
        return arr
      }
      case 'dict': {
        const obj: { [k: string]: PlistValue } = Object.create(null) as { [k: string]: PlistValue }
        while (!(peek()?.kind === 'close' && peek()?.name === 'dict')) {
          const k = next()
          if (k.kind !== 'open' || k.name !== 'key') throw new PlistParseError('dict에 key가 없음')
          const key = textUntilClose('key')
          obj[key] = value(depth + 1)
        }
        next()
        return obj
      }
      default:
        throw new PlistParseError(`모르는 태그 <${t.name}>`)
    }
  }
  const root = next()
  if (root.kind !== 'open' || root.name !== 'plist') throw new PlistParseError('<plist>가 아님')
  const v = value(0)
  const close = next()
  if (close.kind !== 'close' || close.name !== 'plist') throw new PlistParseError('</plist>가 없음')
  if (p !== toks.length) throw new PlistParseError('</plist> 뒤에 내용')
  return v
}

// ---------- 판정 ----------

const BPLIST = 'bplist'

/** Python `str(x)`와 비슷하게: 문자열·숫자·불리언만 문자열로(배열·사전은 그 안에 jazz.sh가 있어도 이름이 될 수 없음) */
function argText(x: PlistValue): string {
  if (typeof x === 'string') return x
  if (typeof x === 'number') return String(x)
  if (typeof x === 'boolean') return x ? 'True' : 'False'
  return ''
}

/**
 * 한 plist의 jazz.sh 인자들(원문). 읽지 못하면 undefined.
 * `ProgramArguments`가 배열일 때만 쓰고 `Program`을 덧붙입니다(:188-190).
 */
export function jazzShArgs(xml: string): string[] | undefined {
  let pl: PlistValue
  try {
    pl = parsePlistXml(xml)
  } catch {
    return undefined
  }
  if (typeof pl !== 'object' || pl === null || Array.isArray(pl)) return undefined
  const pa = pl['ProgramArguments']
  const args = Array.isArray(pa) ? pa.map(argText) : []
  if ('Program' in pl && pl['Program'] !== undefined) args.push(argText(pl['Program']))
  return args.filter((a) => posix.basename(a) === 'jazz.sh')
}

/** `~`·`~/…`를 홈으로. 상대경로는 홈 기준(사이드카 cwd가 HOME이므로). 문자열로만 정규화. */
function absPath(arg: string, home: string): string {
  let a = arg
  if (a === '~' || a.startsWith('~/')) a = home + a.slice(1)
  if (!posix.isAbsolute(a)) a = posix.join(home, a)
  const n = posix.normalize(a)
  return n.length > 1 && n.endsWith('/') ? n.slice(0, -1) : n
}

export interface DecideOptions {
  /** 실제 사용자 홈(앱: 계정 정보, 테스트: 임시 폴더) */
  readonly home: string
  /** 폴더 정규화. 앱은 realpath(없으면 원래 값), 테스트는 그대로 */
  readonly realpath?: (p: string) => string
}

/** plist 파일 목록 → 설치 위치 판정 (순수 함수) */
export function decideLiveLocation(files: readonly PlistFile[], opts: DecideOptions): LiveLocation {
  const rp = opts.realpath ?? ((p: string) => p)
  const dirs = new Set<string>()
  const notes: string[] = []
  let uncertain = false
  const sorted = [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  for (const f of sorted) {
    if (!f.name.endsWith('.plist')) continue
    const text = new TextDecoder('utf-8', { fatal: false }).decode(f.data)
    if (text.startsWith(BPLIST)) {
      if (text.includes('jazz.sh')) {
        uncertain = true
        notes.push(`${f.name}: 바이너리 plist라 읽지 못했지만 jazz.sh가 들어 있습니다`)
      }
      continue
    }
    const args = jazzShArgs(text)
    if (args === undefined) {
      if (text.includes('jazz.sh')) {
        uncertain = true
        notes.push(`${f.name}: 읽지 못한 plist에 jazz.sh가 들어 있습니다`)
      }
      continue
    }
    // Python: Path(a).expanduser().resolve().parent — jazz.sh 자체가 링크면 대상 쪽 폴더가 됩니다.
    for (const a of args) dirs.add(posix.dirname(rp(absPath(a, opts.home))))
  }
  const list = [...dirs].sort()
  if (list.length > 1) {
    return { kind: 'mixed', dirs: list, applyBlocked: true, notes: ['알람 예약이 여러 폴더의 jazz.sh를 실행합니다(섞인 상태)', ...notes] }
  }
  if (list.length === 1) {
    const base = list[0] as string
    return { kind: 'single', base, dirs: list, applyBlocked: uncertain, notes }
  }
  const base = rp(posix.join(opts.home, 'scripts'))
  return { kind: 'none', base, dirs: [], applyBlocked: uncertain, notes }
}

/**
 * 사이드카 핸드셰이크의 `location.live`와 main 판정이 같은지(둘 다 정렬된 폴더 목록).
 * 다르면 규칙이 어긋난 것이므로 적용을 막습니다(S16 보조).
 * mixed에서도 그대로 성립합니다: 읽기 전용으로 띄운 사이드카(`--base`는 기준 폴더 하나)도 `live_dirs()`로 같은
 * 정렬 목록 전체를 보고하므로 `decision.dirs`와 비교합니다(기준 폴더 자체는 SidecarManager의 expectedLiveBase가 확인).
 */
export function sameLiveDirs(decision: LiveLocation, sidecarLive: readonly string[]): boolean {
  const mine = decision.kind === 'none' ? [decision.base ?? ''] : decision.dirs
  return mine.length === sidecarLive.length && mine.every((d, i) => d === sidecarLive[i])
}

/**
 * 실제 LaunchAgents 폴더를 읽습니다. **앱 런타임의 live 계열에서만** 부릅니다(테스트·CI에서는 임시 폴더만).
 * 폴더가 없으면 빈 목록. 파일 하나는 1MB까지만 읽습니다.
 */
export function readLaunchAgents(dir: string): PlistFile[] {
  let names: string[]
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.plist'))
  } catch {
    return []
  }
  const out: PlistFile[] = []
  for (const name of names) {
    try {
      const data = readFileSync(posix.join(dir, name))
      if (data.length <= 1024 * 1024) out.push({ name, data })
    } catch {
      // Python도 읽지 못한 plist는 건너뜁니다.
    }
  }
  return out
}
