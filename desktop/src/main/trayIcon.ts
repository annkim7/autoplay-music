/**
 * Tray 아이콘: 코드로 만든 음표 템플릿 이미지 (M5 2단계, Q-M5-3 → 가, #45).
 *
 * - 레포에 바이너리(.png)를 넣지 않고, Node 내장 `zlib`만으로 PNG 바이트를 만듭니다(새 패키지 없음).
 * - macOS 템플릿 이미지 규칙: 검은색 + 알파만 씁니다(라이트/다크 메뉴 막대에서 시스템이 색을 바꿈).
 *   index.ts가 `nativeImage`에 16×16(1x)과 32×32(@2x)를 넣고 `setTemplateImage(true)`로 표시합니다.
 * - 같은 입력이면 같은 바이트(결정적). 배경은 투명.
 */
import { deflateSync } from 'node:zlib'

/** 16×16 음표('#' = 불투명). 32×32는 2배 확대 */
export const NOTE_16: readonly string[] = [
  '................',
  '........##......',
  '........###.....',
  '........####....',
  '........##.##...',
  '........##..##..',
  '........##...#..',
  '........##......',
  '........##......',
  '........##......',
  '....######......',
  '...#######......',
  '..########......',
  '..#######.......',
  '...#####........',
  '................',
]

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32(buf: Uint8Array): number {
  let c = 0xffffffff
  for (const b of buf) c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), Buffer.from(data)])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}

export const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** 행 문자열('#'/'.') → RGBA PNG. scale배 확대(최근접) */
export function bitmapPng(rows: readonly string[], scale = 1): Buffer {
  const h0 = rows.length
  const w0 = rows[0]?.length ?? 0
  if (h0 === 0 || w0 === 0 || rows.some((r) => r.length !== w0) || !Number.isInteger(scale) || scale < 1) {
    throw new Error('trayIcon: 잘못된 비트맵')
  }
  const w = w0 * scale
  const h = h0 * scale
  const raw = Buffer.alloc(h * (1 + w * 4)) // 각 행 앞 필터 바이트 0
  for (let y = 0; y < h; y++) {
    const row = rows[Math.floor(y / scale)] ?? ''
    const base = y * (1 + w * 4)
    for (let x = 0; x < w; x++) {
      if (row[Math.floor(x / scale)] === '#') raw[base + 1 + x * 4 + 3] = 255 // RGB 0(검정), 알파 255
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8 // 비트 깊이
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  return Buffer.concat([PNG_SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', new Uint8Array(0))])
}

/** 메뉴 막대용 음표: 16(1x)·32(@2x) */
export function noteIconPng(size: 16 | 32): Buffer {
  return bitmapPng(NOTE_16, size / 16)
}
