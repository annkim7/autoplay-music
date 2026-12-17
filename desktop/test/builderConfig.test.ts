/**
 * M6b (#60): electron-builder 설정(electron-builder.config.ts)을 import해서 확인합니다. 빌드는 하지 않습니다.
 * - Fuse: 설정의 electronFuses가 src/shared/fuses.ts의 FUSES와 같은 값(값 정의는 한 곳, S23)
 * - 키 대응: FUSES의 키가 @electron/fuses FuseV1Options 이름이고, 대응한 키가 app-builder-lib `generateFuseConfig`와 같음
 * - 패키징 범위(계획 1절): arm64 dir, ad-hoc, asar, files·extraResources, electronDist, npmRebuild 끔
 */
import { FuseV1Options } from '@electron/fuses'
import { describe, expect, it } from 'vitest'
import config, { FILES, FUSE_KEY_MAP, toBuilderFuses } from '../electron-builder.config'
import { FUSES, type FuseName } from '../src/shared/fuses'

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
