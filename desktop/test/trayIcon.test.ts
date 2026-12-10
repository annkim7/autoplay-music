/**
 * Tray 아이콘 PNG (M5 2단계, Q-M5-3 → 가): 서명·크기·투명 배경·결정적 출력·템플릿용 검정색.
 * 레포에 바이너리 파일을 두지 않고 코드로 만든 바이트를 직접 해석해 확인합니다.
 */
import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { bitmapPng, crc32, NOTE_16, noteIconPng, PNG_SIGNATURE } from '../src/main/trayIcon'

interface Decoded {
  width: number
  height: number
  bitDepth: number
  colorType: number
  pixels: Buffer // RGBA, 필터 바이트 제거
  chunks: string[]
}

function decode(png: Buffer): Decoded {
  expect(png.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true)
  let off = 8
  const chunks: string[] = []
  let ihdr: Buffer | undefined
  const idat: Buffer[] = []
  while (off < png.length) {
    const len = png.readUInt32BE(off)
    const type = png.subarray(off + 4, off + 8).toString('ascii')
    const data = png.subarray(off + 8, off + 8 + len)
    const crc = png.readUInt32BE(off + 8 + len)
    expect(crc).toBe(crc32(png.subarray(off + 4, off + 8 + len)))
    chunks.push(type)
    if (type === 'IHDR') ihdr = data
    if (type === 'IDAT') idat.push(data)
    off += 12 + len
  }
  if (!ihdr) throw new Error('IHDR 없음')
  const width = ihdr.readUInt32BE(0)
  const height = ihdr.readUInt32BE(4)
  const raw = inflateSync(Buffer.concat(idat))
  const stride = 1 + width * 4
  expect(raw.length).toBe(height * stride)
  const pixels = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) {
    expect(raw[y * stride]).toBe(0) // 필터 없음
    raw.copy(pixels, y * width * 4, y * stride + 1, (y + 1) * stride)
  }
  return { width, height, bitDepth: ihdr[8] ?? -1, colorType: ihdr[9] ?? -1, pixels, chunks }
}

const alphaAt = (d: Decoded, x: number, y: number): number => d.pixels[(y * d.width + x) * 4 + 3] ?? -1

describe('noteIconPng', () => {
  it.each([16, 32] as const)('%i×%i RGBA PNG, 청크 IHDR·IDAT·IEND, CRC 일치', (size) => {
    const d = decode(noteIconPng(size))
    expect([d.width, d.height, d.bitDepth, d.colorType]).toEqual([size, size, 8, 6])
    expect(d.chunks).toEqual(['IHDR', 'IDAT', 'IEND'])
  })

  it.each([16, 32] as const)('%i: 배경 투명(네 모서리·첫 행 알파 0), 불투명 픽셀은 검정', (size) => {
    const d = decode(noteIconPng(size))
    for (const [x, y] of [[0, 0], [size - 1, 0], [0, size - 1], [size - 1, size - 1]] as const) expect(alphaAt(d, x, y)).toBe(0)
    for (let x = 0; x < size; x++) expect(alphaAt(d, x, 0)).toBe(0)
    let opaque = 0
    for (let i = 0; i < d.width * d.height; i++) {
      const [r, g, b, a] = [...d.pixels.subarray(i * 4, i * 4 + 4)]
      expect(a === 0 || a === 255).toBe(true)
      expect([r, g, b]).toEqual([0, 0, 0])
      if (a === 255) opaque++
    }
    const expected = NOTE_16.join('').split('').filter((c) => c === '#').length * (size / 16) ** 2
    expect(opaque).toBe(expected)
  })

  it('32는 16의 정확한 2배 확대', () => {
    const a = decode(noteIconPng(16))
    const b = decode(noteIconPng(32))
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) expect(alphaAt(b, x, y)).toBe(alphaAt(a, x >> 1, y >> 1))
  })

  it('결정적: 같은 입력이면 같은 바이트', () => {
    expect(noteIconPng(16).equals(noteIconPng(16))).toBe(true)
    expect(noteIconPng(32).equals(noteIconPng(32))).toBe(true)
    expect(noteIconPng(16).equals(noteIconPng(32))).toBe(false)
  })
})

describe('bitmapPng·crc32', () => {
  it('잘못된 비트맵은 거부', () => {
    expect(() => bitmapPng([])).toThrow()
    expect(() => bitmapPng(['##', '#'])).toThrow()
    expect(() => bitmapPng(['#'], 0)).toThrow()
  })

  it('crc32 알려진 값 ("IEND" → 0xAE426082)', () => {
    expect(crc32(Buffer.from('IEND', 'ascii'))).toBe(0xae426082)
  })
})
