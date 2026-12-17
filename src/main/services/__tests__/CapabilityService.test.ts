import { beforeEach, describe, expect, it, vi } from 'vitest'

// `kiro-cli --version` output per test; `null` = the binary is not on PATH.
let kiroOutput: string | null = null
let kiroExitCode = 0

vi.mock('../../platform/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/environment')>()),
  resolveLoginShellPATH: () => '/usr/bin'
}))
vi.mock('../speech/piperPaths', () => ({ resolvePiperBinary: () => '/piper' }))
vi.mock('../speech/whisperPaths', () => ({ resolveWhisperBinary: () => '/whisper' }))
vi.mock('../../platform/executable', () => ({
  resolveExecutable: (command: string) =>
    command === 'kiro-cli' && kiroOutput === null ? null : `/usr/bin/${command}`,
  resolveSpawnTarget: (command: string, args: string[]) => ({ command, args }),
  clearExecutableCache: () => {},
  wellKnownExecutableDirs: () => []
}))
vi.mock('child_process', () => ({
  execFile: (
    command: string,
    _args: string[],
    _opts: unknown,
    cb: (err: unknown, res?: { stdout: string; stderr: string }) => void
  ) => {
    if (command !== 'kiro-cli') return cb(null, { stdout: '1.0.0\n', stderr: '' })
    if (kiroExitCode !== 0) {
      return cb(Object.assign(new Error('exit'), { code: kiroExitCode, stdout: kiroOutput }))
    }
    cb(null, { stdout: kiroOutput ?? '', stderr: '' })
  }
}))

const { detectCapabilities, compareVersions } = await import('../CapabilityService')

describe('cli.kiro detection', () => {
  beforeEach(() => {
    kiroOutput = null
    kiroExitCode = 0
  })

  it('is unavailable with the install hint when kiro-cli is absent', async () => {
    const kiro = (await detectCapabilities(true))['cli.kiro']
    expect(kiro.available).toBe(false)
    expect(kiro.version).toBeUndefined()
    expect(kiro.hint).toBeUndefined()
  })

  it('is unavailable with an update remedy when below the ACP V3 minimum', async () => {
    kiroOutput = 'kiro-cli 2.26.3\n'
    const kiro = (await detectCapabilities(true))['cli.kiro']
    expect(kiro.available).toBe(false)
    expect(kiro.version).toBe('2.26.3')
    expect(kiro.hint).toMatch(/kiro-cli update/)
  })

  it('is available with its version at or above the minimum', async () => {
    kiroOutput = 'kiro-cli 2.27.0\n'
    const kiro = (await detectCapabilities(true))['cli.kiro']
    expect(kiro).toMatchObject({ available: true, version: '2.27.0' })
    expect(kiro.hint).toBeUndefined()
  })

  it('stays available when the version cannot be parsed or --version exits non-zero', async () => {
    kiroOutput = 'something unexpected'
    kiroExitCode = 2
    const kiro = (await detectCapabilities(true))['cli.kiro']
    expect(kiro.available).toBe(true)
    expect(kiro.version).toBeUndefined()
  })
})

describe('compareVersions', () => {
  it('compares numerically, not lexically', () => {
    expect(compareVersions('2.10.0', '2.9.9')).toBeGreaterThan(0)
    expect(compareVersions('2.27.0', '2.27.0')).toBe(0)
    expect(compareVersions('1.99.99', '2.0.0')).toBeLessThan(0)
  })
})
