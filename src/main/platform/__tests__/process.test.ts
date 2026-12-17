import { beforeEach, describe, expect, it, vi } from 'vitest'

const { spawnMock, spawnSyncMock, execFileMock, execFileSyncMock } = vi.hoisted(() => ({
  spawnMock: vi.fn(),
  spawnSyncMock: vi.fn(),
  execFileMock: vi.fn(),
  execFileSyncMock: vi.fn()
}))

vi.mock('child_process', (): Record<string, unknown> => ({
  spawn: spawnMock,
  spawnSync: spawnSyncMock,
  execFile: execFileMock,
  execFileSync: execFileSyncMock
}))

import { spawn, spawnSync, execFile, execFileSync } from '../process'

beforeEach((): void => {
  spawnMock.mockReset()
  spawnSyncMock.mockReset()
  execFileMock.mockReset()
  execFileSyncMock.mockReset()
})

describe('platform/process — windowsHide defaults', (): void => {
  it('spawn with (cmd, args) injects windowsHide: true', (): void => {
    spawn('git', ['status'])
    expect(spawnMock).toHaveBeenCalledOnce()
    const [cmd, args, opts] = spawnMock.mock.calls[0] as [
      string,
      readonly string[],
      Record<string, unknown>
    ]
    expect(cmd).toBe('git')
    expect(args).toEqual(['status'])
    expect(opts).toMatchObject({ windowsHide: true })
  })

  it('spawn with (cmd, args, opts) merges and respects explicit windowsHide: false', (): void => {
    spawn('git', ['status'], { windowsHide: false } as Record<string, unknown>)
    const [, , opts] = spawnMock.mock.calls[0] as [
      string,
      readonly string[],
      Record<string, unknown>
    ]
    expect(opts).toMatchObject({ windowsHide: false })

    spawnMock.mockReset()
    spawn('git', ['status'], { cwd: '/tmp' } as Record<string, unknown>)
    const [, , merged] = spawnMock.mock.calls[0] as [
      string,
      readonly string[],
      Record<string, unknown>
    ]
    expect(merged).toMatchObject({ windowsHide: true, cwd: '/tmp' })
  })

  it('spawn with 2-arg (cmd, opts) injects windowsHide without shifting', (): void => {
    spawn('echo', { shell: true } as Record<string, unknown>)
    const [cmd, args, opts] = spawnMock.mock.calls[0] as [
      string,
      Record<string, unknown>,
      Record<string, unknown>
    ]
    expect(cmd).toBe('echo')
    expect(args).toMatchObject({ shell: true })
    expect(opts).toBeUndefined()
  })

  it('spawnSync and execFileSync inject windowsHide for both forms', (): void => {
    spawnSync('git', ['status'])
    expect(spawnSyncMock).toHaveBeenCalledOnce()
    const [, , o1] = spawnSyncMock.mock.calls[0] as [
      string,
      readonly string[],
      Record<string, unknown>
    ]
    expect(o1).toMatchObject({ windowsHide: true })

    spawnSyncMock.mockReset()
    spawnSync('git', ['status'], { cwd: '/tmp' } as Record<string, unknown>)
    const [, , o2] = spawnSyncMock.mock.calls[0] as [
      string,
      readonly string[],
      Record<string, unknown>
    ]
    expect(o2).toMatchObject({ windowsHide: true, cwd: '/tmp' })

    execFileSync('git', ['status'])
    expect(execFileSyncMock).toHaveBeenCalledOnce()
    const [, , e1] = execFileSyncMock.mock.calls[0] as [
      string,
      readonly string[],
      Record<string, unknown>
    ]
    expect(e1).toMatchObject({ windowsHide: true })

    execFileSyncMock.mockReset()
    execFileSync('git', ['status'], { cwd: '/tmp' } as Record<string, unknown>)
    const [, , e2] = execFileSyncMock.mock.calls[0] as [
      string,
      readonly string[],
      Record<string, unknown>
    ]
    expect(e2).toMatchObject({ windowsHide: true, cwd: '/tmp' })
  })

  it('execFile injects windowsHide for (file, args, cb) and (file, args, opts, cb)', (): void => {
    const cb = vi.fn((): void => undefined)
    execFile('git', ['status'], cb)
    const [file, args, opts] = execFileMock.mock.calls[0] as [
      string,
      readonly string[],
      Record<string, unknown>
    ]
    expect(file).toBe('git')
    expect(args).toEqual(['status'])
    expect(opts).toMatchObject({ windowsHide: true })

    execFileMock.mockReset()
    const cb2 = vi.fn((): void => undefined)
    execFile('git', ['status'], { cwd: '/tmp' }, cb2)
    const [, , o2] = execFileMock.mock.calls[0] as [
      string,
      readonly string[],
      Record<string, unknown>
    ]
    expect(o2).toMatchObject({ windowsHide: true, cwd: '/tmp' })
  })

  it('promisify(execFile) resolves with stdout/stderr and rejects with attached props', async (): Promise<void> => {
    const { promisify } = await import('util')
    const execFileAsync = promisify(execFile) as unknown as (
      file: string,
      args: readonly string[]
    ) => Promise<{ stdout: string; stderr: string }>

    execFileMock.mockImplementation(
      (
        _f: string,
        _a: readonly string[],
        _o: Record<string, unknown>,
        cb: (err: Error | null, stdout: string, stderr: string) => void
      ): void => {
        cb(null, 'out', 'err')
      }
    )
    const ok = await execFileAsync('git', ['status'])
    expect(ok).toEqual({ stdout: 'out', stderr: 'err' })

    execFileMock.mockImplementation(
      (
        _f: string,
        _a: readonly string[],
        _o: Record<string, unknown>,
        cb: (err: Error | null, stdout: string, stderr: string) => void
      ): void => {
        const err = new Error('fail') as Error & { stdout: string; stderr: string }
        cb(err, 'out', 'err')
      }
    )
    await expect(execFileAsync('git', ['status'])).rejects.toMatchObject({
      stdout: 'out',
      stderr: 'err'
    })
  })
})
