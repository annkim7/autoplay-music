/**
 * M6b (#60): electron-builder 설정(electron-builder.config.ts)을 import해서 확인합니다. 빌드는 하지 않습니다.
 * - Fuse: 설정의 electronFuses가 src/shared/fuses.ts의 FUSES와 같은 값(값 정의는 한 곳, S23)
 * - 키 대응: FUSES의 키가 @electron/fuses FuseV1Options 이름이고, 대응한 키가 app-builder-lib `generateFuseConfig`와 같음
 * - 패키징 범위(계획 1절): arm64 dir, ad-hoc, asar, files·extraResources, electronDist, npmRebuild 끔
 * - M7(#62): dmg 블록·package:dmg 스크립트·앱 아이콘 파일(D1: 남경 님 PNG와 만든 .icns를 커밋)
 */
import { FuseV1Options } from '@electron/fuses'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import config, { APP_ICON, DMG, FILES, FUSE_KEY_MAP, toBuilderFuses } from '../electron-builder.config'
import { FUSES, type FuseName } from '../src/shared/fuses'

const pkg = JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf8')) as { version: string; scripts: unknown }

describe('electron-builder 설정 › Fuse', () => {
  it('electronFuses가 FUSES와 같은 값(키 이름만 electron-builder 방식)', () => {
    expect(config.electronFuses).toStrictEqual({
      runAsNode: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      onlyLoadAppFromAsar: true,
    })
    for (const name of Object.keys(FUSES) as FuseName[]) {
      expect((config.electronFuses as Record<string, unknown>)[FUSE_KEY_MAP[name]]).toBe(FUSES[name])
    }
  })

  it('FUSES의 키는 모두 @electron/fuses FuseV1Options 이름이고, 대응표가 빠짐없이 1:1', () => {
    for (const name of Object.keys(FUSES)) expect(typeof (FuseV1Options as Record<string, unknown>)[name]).toBe('number')
    expect(Object.keys(FUSE_KEY_MAP).sort()).toStrictEqual(Object.keys(FUSES).sort())
    expect(new Set(Object.values(FUSE_KEY_MAP)).size).toBe(Object.keys(FUSE_KEY_MAP).length)
  })

  it('대응 규칙: PascalCase 이름의 첫 글자만 소문자(app-builder-lib generateFuseConfig와 같음)', () => {
    for (const [from, to] of Object.entries(FUSE_KEY_MAP)) expect(to).toBe(from.charAt(0).toLowerCase() + from.slice(1))
  })

  it('toBuilderFuses는 입력 값을 그대로 옮김(값을 바꿔도 따라감)', () => {
    const flipped = Object.fromEntries(Object.entries(FUSES).map(([k, v]) => [k, !v])) as Record<FuseName, boolean>
    expect(toBuilderFuses(flipped)).toStrictEqual({
      runAsNode: true,
      enableNodeOptionsEnvironmentVariable: true,
      enableNodeCliInspectArguments: true,
      onlyLoadAppFromAsar: false,
    })
  })
})

describe('electron-builder 설정 › 패키징 범위', () => {
  it('앱 이름·번들 ID(Q7)와 출력 폴더', () => {
    expect(config.appId).toBe('com.annkim7.autoplayjazz')
    expect(config.productName).toBe('Autoplay Jazz')
    expect(config.directories).toStrictEqual({ output: 'dist' })
  })

  it('macOS arm64 dir만, ad-hoc 서명, 공증 없음', () => {
    expect(config.mac?.target).toStrictEqual([{ target: 'dir', arch: ['arm64'] }])
    expect(config.mac?.identity).toBe('-')
    expect(config.mac?.notarize).toBe(false)
    expect(config.mac?.hardenedRuntime).toBe(false)
    expect(config.publish).toBeNull()
  })

  it('asar 안에는 out/**·package.json만, sidecar.py는 asar 밖 Resources/python', () => {
    expect(config.asar).toBe(true)
    // 맨 앞의 '!**/*'는 production dependencies(node_modules) 복사만 막음. 순서가 바뀌면 앱 파일까지 빠지므로 순서째 고정
    expect(config.files).toStrictEqual(['!**/*', 'out/**', 'package.json'])
    expect(config.files).toBe(FILES)
    expect(config.extraResources).toStrictEqual([{ from: 'python/sidecar.py', to: 'python/sidecar.py' }])
  })

  it('Electron을 내려받지 않고(node_modules 복사) 네이티브 재빌드도 하지 않음', () => {
    expect(config.electronDist).toBe('node_modules/electron/dist')
    expect(config.npmRebuild).toBe(false)
  })
})

describe('electron-builder 설정 › dmg (M7, #62)', () => {
  it('dmg 블록이 DMG 상수 그대로이고, mac.target은 dir 그대로(dmg는 package:dmg 스크립트가 고름)', () => {
    expect(config.dmg).toBe(DMG)
    expect(config.mac?.target).toStrictEqual([{ target: 'dir', arch: ['arm64'] }])
  })

  it('artifactName: 공백 없음, ${version}·${arch}·${ext} 포함', () => {
    const name = DMG.artifactName
    expect(name).toBe('Autoplay-Jazz-${version}-${arch}.${ext}')
    expect(name).not.toMatch(/\s/)
    for (const part of ['${version}', '${arch}', '${ext}']) expect(name).toContain(part)
  })

  it('창에 앱과 /Applications 링크가 하나씩', () => {
    expect(DMG.contents).toHaveLength(2)
    expect(DMG.contents.filter((c) => 'type' in c && c.type === 'link' && 'path' in c && c.path === '/Applications')).toHaveLength(1)
    expect(DMG.window).toStrictEqual({ width: 540, height: 380 })
  })

  it('업데이트 정보를 쓰지 않음(자동 업데이트 없음, M9)', () => {
    expect(DMG.writeUpdateInfo).toBe(false)
  })

  it('package:dmg 스크립트: arm64 dmg, publish 없음, 캐시는 저장소 안 절대경로(.builder-cache)', () => {
    const scripts = pkg.scripts as Record<string, string>
    const s = scripts['package:dmg'] ?? ''
    expect(s).toContain('--mac dmg --arm64 --publish never')
    // getCacheDirectory는 루트가 있는(절대) 경로만 받음. 상대경로면 ~/Library/Caches로 감
    expect(s).toContain('ELECTRON_BUILDER_CACHE="$(pwd)/.builder-cache"')
    expect(scripts['package']).toContain('--mac dir --arm64 --publish never')
    expect(pkg.version).toBe('5.1.0')
  })
})

describe('electron-builder 설정 › 앱 아이콘 (M7 D1)', () => {
  it('mac.icon은 build/icon/icon.icns', () => {
    expect(config.mac?.icon).toBe('build/icon/icon.icns')
    expect(APP_ICON).toBe('build/icon/icon.icns')
  })

  it('icon.icns가 있고 icns 매직 바이트로 시작하며, 헤더의 크기가 파일 크기와 같음', () => {
    const buf = readFileSync(resolve(__dirname, '..', APP_ICON))
    expect(buf.subarray(0, 4).toString('latin1')).toBe('icns')
    expect(buf.readUInt32BE(4)).toBe(buf.length)
  })

  it('원본 icon-1024.png가 있고 PNG 서명, 1024×1024', () => {
    const buf = readFileSync(resolve(__dirname, '../build/icon/icon-1024.png'))
    expect([...buf.subarray(0, 8)]).toStrictEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(buf.subarray(12, 16).toString('latin1')).toBe('IHDR')
    expect(buf.readUInt32BE(16)).toBe(1024)
    expect(buf.readUInt32BE(20)).toBe(1024)
  })
})
