// @vitest-environment node
import { EventEmitter } from 'events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const spawnMock = vi.hoisted(() => vi.fn())
vi.mock('child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('child_process')>()),
  spawn: spawnMock
}))

import { AntigravityServerManager } from '../AntigravityServerManager'

type FakeChild = EventEmitter & {
  exitCode: number | null
  signalCode: string | null
  killed: boolean
  pid: number
  stderr: EventEmitter
  kill: () => boolean
}

function fakeChild(): FakeChild {
  const child = new EventEmitter() as FakeChild
  child.exitCode = null
  child.signalCode = null
  child.killed = false
  child.pid = 4242
  child.stderr = new EventEmitter()
  child.kill = () => {
    child.killed = true
    return true
  }
  return child
}

type SpawnInternals = {
  spawnStandalone: () => Promise<unknown>
  isHealthy: () => Promise<boolean>
}

function manager(ports: number[]): AntigravityServerManager & SpawnInternals {
  const m = new AntigravityServerManager()
  m.configure({ overrideIdeVersion: '9.9.9', spawnPortCandidates: ports })
  const internals = m as unknown as AntigravityServerManager & SpawnInternals
  vi.spyOn(internals, 'isHealthy').mockResolvedValue(false)
  return internals
}

describe('AntigravityServerManager spawn failures', () => {
  beforeEach(() => {
    // Any existing file satisfies the binary lookup; spawn itself is mocked.
    vi.stubEnv('ANTIGRAVITY_LANGUAGE_SERVER', process.execPath)
    spawnMock.mockReset()
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('reports a launch error instead of leaving it unhandled, and tries no other port', async () => {
    const child = fakeChild()
    spawnMock.mockImplementation(() => {
      setImmediate(() => child.emit('error', new Error('spawn EACCES')))
      return child
    })
    await expect(manager([51001, 51002]).spawnStandalone()).rejects.toThrow(
      /could not start: spawn EACCES/
    )
    expect(spawnMock).toHaveBeenCalledTimes(1)
  })

  it('stops waiting as soon as the child is ended by a signal', async () => {
    const child = fakeChild()
    spawnMock.mockImplementation(() => {
      setImmediate(() => {
        child.signalCode = 'SIGTERM'
      })
      return child
    })
    const started = Date.now()
    await expect(manager([51001, 51002]).spawnStandalone()).rejects.toThrow(
      /could not start: ended by SIGTERM/
    )
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(spawnMock).toHaveBeenCalledTimes(1)
  })

  it('still moves to the next port when the first could not be bound', async () => {
    spawnMock.mockImplementation(() => {
      const child = fakeChild()
      setImmediate(() => {
        child.stderr.emit('data', Buffer.from('listen tcp: bind: address already in use'))
        child.exitCode = 1
      })
      return child
    })
    await expect(manager([51001, 51002]).spawnStandalone()).rejects.toThrow(
      /exited early on all candidate ports/
    )
    expect(spawnMock).toHaveBeenCalledTimes(2)
  })
})
