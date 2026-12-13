import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  canonicalLocalPath,
  currentPlatform,
  findLocalPathKey,
  foldPathCase,
  hasLocalPath,
  isLinux,
  isMac,
  isPrimaryModifier,
  isWindows,
  pathBasename,
  sameLocalPath,
  toPosixPath,
  uniqueLocalPaths
} from '../platform'

const realPlatform = process.platform

const setProcessPlatform = (value: NodeJS.Platform): void => {
  Object.defineProperty(process, 'platform', { value, configurable: true })
}

afterEach(() => {
  vi.unstubAllGlobals()
  setProcessPlatform(realPlatform)
})

describe('shared/platform', () => {
  it('reads process.platform at call time, so a later stub still steers it', () => {
    setProcessPlatform('darwin')
    expect([isMac(), isWindows(), isLinux()]).toEqual([true, false, false])
    setProcessPlatform('win32')
    expect([isMac(), isWindows(), isLinux()]).toEqual([false, true, false])
    setProcessPlatform('linux')
    expect([isMac(), isWindows(), isLinux()]).toEqual([false, false, true])
  })

  it('prefers the preload bridge in the renderer', () => {
    setProcessPlatform('linux')
    vi.stubGlobal('api', { platform: 'darwin' })
    expect(currentPlatform()).toBe('darwin')
  })

  it('falls back to process when the bridge has no platform', () => {
    setProcessPlatform('win32')
    vi.stubGlobal('api', {})
    expect(currentPlatform()).toBe('win32')
  })

  it('treats Cmd as primary on macOS, for DOM events and Electron input', () => {
    setProcessPlatform('darwin')
    expect(isPrimaryModifier({ metaKey: true, ctrlKey: false })).toBe(true)
    expect(isPrimaryModifier({ metaKey: false, ctrlKey: true })).toBe(false)
    expect(isPrimaryModifier({ meta: true, control: false })).toBe(true)
    expect(isPrimaryModifier({ meta: false, control: true })).toBe(false)
  })

  it('treats Ctrl as primary on Windows and Linux', () => {
    for (const p of ['win32', 'linux'] as const) {
      setProcessPlatform(p)
      expect(isPrimaryModifier({ metaKey: false, ctrlKey: true })).toBe(true)
      expect(isPrimaryModifier({ metaKey: true, ctrlKey: false })).toBe(false)
      expect(isPrimaryModifier({ meta: false, control: true })).toBe(true)
    }
  })

  it('forward-slashes paths', () => {
    expect(toPosixPath('C:\\Users\\me\\proj')).toBe('C:/Users/me/proj')
    expect(toPosixPath('/already/posix')).toBe('/already/posix')
  })

  it('folds case only on Windows', () => {
    setProcessPlatform('win32')
    expect(foldPathCase('C:\\Proj')).toBe('c:\\proj')
    setProcessPlatform('linux')
    expect(foldPathCase('/Proj')).toBe('/Proj')
  })

  it('extracts the last segment across both Windows and POSIX separators', () => {
    expect(pathBasename('C:\\Users\\steph\\Pictures\\sony')).toBe('sony')
    expect(pathBasename('C:\\Users\\steph\\Pictures\\sony\\')).toBe('sony')
    expect(pathBasename('/work/proj')).toBe('proj')
    expect(pathBasename('/work/proj/')).toBe('proj')
    expect(pathBasename('/')).toBe('/')
  })

  it('compares local paths case- and separator-insensitively on Windows only', () => {
    setProcessPlatform('win32')
    expect(sameLocalPath('C:\\Users\\steph\\Pictures\\sony', 'c:/users/steph/pictures/SONY/')).toBe(
      true
    )
    expect(sameLocalPath('C:\\', 'c:/')).toBe(true)
    expect(sameLocalPath('C:\\', 'C:\\\\')).toBe(true)
    expect(sameLocalPath('C:\\a\\\\b\\', 'c:/a/b')).toBe(true)
    expect(sameLocalPath('\\\\server\\share\\proj\\', '\\\\SERVER\\SHARE\\proj')).toBe(true)
    expect(sameLocalPath('C:\\foo', 'C:\\foobar')).toBe(false)
    expect(canonicalLocalPath('///')).toBe('/')
    expect(uniqueLocalPaths(['C:\\Proj', 'c:/proj/', 'C:\\Other'])).toEqual([
      'C:\\Proj',
      'C:\\Other'
    ])
    expect(hasLocalPath(['C:\\Proj'], 'c:/proj/')).toBe(true)
    expect(findLocalPathKey({ 'C:\\Proj': 1 }, 'c:/proj/')).toBe('C:\\Proj')

    setProcessPlatform('linux')
    expect(sameLocalPath('/work/proj', '/work/proj/')).toBe(true)
    expect(sameLocalPath('/work/proj', '/work/Proj')).toBe(false)
    expect(sameLocalPath('/', '///')).toBe(true)
    expect(canonicalLocalPath('///')).toBe('/')
    expect(findLocalPathKey({ '/work/Proj': 1 }, '/work/proj')).toBeUndefined()
  })
})
