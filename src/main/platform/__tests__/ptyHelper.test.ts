import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const spawn = vi.fn()
vi.mock('node-pty', () => ({ default: { spawn: (...a: unknown[]) => spawn(...a) } }))
vi.mock('../executable', () => ({ resolveExecutable: (f: string) => `/bin/${f}` }))

import { ensurePtySpawnHelper, ptySpawnHelperStatus, spawnPty } from '../ptyHelper'

const opts = { cwd: '/tmp', env: { A: '1' } }
const fakePty = { pid: 1 }

function onPlatform(platform: NodeJS.Platform): void {
  vi.stubGlobal('api', { platform })
}

beforeEach(() => {
  spawn.mockReset()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('spawnPty', () => {
  it('spawns the resolved executable with the default terminal options', () => {
    onPlatform('linux')
    spawn.mockReturnValue(fakePty)

    expect(spawnPty('zsh', ['-l'], opts)).toBe(fakePty)
    expect(spawn).toHaveBeenCalledWith('/bin/zsh', ['-l'], {
      name: 'xterm-256color',
      cols: 80,
      rows: 30,
      cwd: '/tmp',
      env: { A: '1' }
    })
  })

  it('passes name and size overrides through', () => {
    onPlatform('linux')
    spawn.mockReturnValue(fakePty)

    spawnPty('sh', ['-c', 'npm run dev'], { ...opts, name: 'xterm-color', cols: 120 })
    expect(spawn.mock.calls[0][2]).toMatchObject({ name: 'xterm-color', cols: 120, rows: 30 })
  })

  it('retries bare when asked and the args spawn throws', () => {
    onPlatform('linux')
    spawn.mockImplementationOnce(() => {
      throw new Error('bad flag')
    })
    spawn.mockReturnValueOnce(fakePty)

    expect(spawnPty('zsh', ['-l'], { ...opts, retryWithoutArgs: true })).toBe(fakePty)
    expect(spawn).toHaveBeenCalledTimes(2)
    expect(spawn.mock.calls[1][1]).toEqual([])
  })

  it.each([
    ['not asked', 'linux', ['-l'], false],
    ['on Windows', 'win32', ['-NoLogo'], true],
    ['with no args to drop', 'linux', [], true]
  ] as const)('does not retry when %s', (_label, platform, args, retryWithoutArgs) => {
    onPlatform(platform)
    spawn.mockImplementation(() => {
      throw new Error('boom')
    })

    expect(() => spawnPty('sh', [...args], { ...opts, retryWithoutArgs })).toThrow('boom')
    expect(spawn).toHaveBeenCalledTimes(1)
  })
})

describe('spawn-helper checks', () => {
  it('are no-ops off macOS', () => {
    onPlatform('linux')
    expect(ensurePtySpawnHelper()).toBeNull()
    expect(ptySpawnHelperStatus()).toBeNull()
  })
})
