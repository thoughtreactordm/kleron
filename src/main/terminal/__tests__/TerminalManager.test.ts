// @vitest-environment node
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface FakeProc extends EventEmitter {
  pid?: number
  stdin: PassThrough
  stdout: PassThrough
  stderr: PassThrough
  kill: () => void
}
const h = vi.hoisted(() => ({
  proc: null as unknown as FakeProc,
  parser: { attach: vi.fn(), feed: vi.fn(), feedStderr: vi.fn(), detach: vi.fn() },
  broadcast: vi.fn(),
  revokeByTerminal: vi.fn()
}))

vi.mock('../../platform/process', () => ({ spawn: () => h.proc }))
vi.mock('../../platform/ptyHelper', () => ({}))
vi.mock('../../platform', () => ({ resolveLoginShellPATH: () => '' }))
vi.mock('../../services/StreamParserService', () => ({ streamParserService: h.parser }))
vi.mock('../../services/shells', () => ({
  getShellSpawnConfig: () => ({ shell: { path: '/bin/sh' }, args: [] })
}))
vi.mock('../../services/projectState', () => ({ getCurrentProjectPath: () => null }))
vi.mock('../../services/windowBroadcast', () => ({
  broadcast: h.broadcast,
  queueBroadcastText: () => {}
}))
vi.mock('../../services/KleronMcpService', () => ({
  kleronMcpService: { revokeByTerminal: h.revokeByTerminal }
}))

const { killTerminal, spawnTerminal } = await import('../TerminalManager')

beforeEach(() => {
  vi.clearAllMocks()
  h.proc = Object.assign(new EventEmitter(), {
    pid: 42,
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: () => {}
  })
  spawnTerminal({ id: 't1', agentId: 'claude', headless: true, stdinData: 'hi', cwd: '/gone' })
})

describe('a headless agent run', () => {
  it('keeps characters split across two stdout or stderr chunks', async () => {
    const bytes = Buffer.from('日本')
    for (const [stream, feed] of [
      [h.proc.stdout, h.parser.feed],
      [h.proc.stderr, h.parser.feedStderr]
    ] as const) {
      stream.write(bytes.subarray(0, 4))
      stream.write(bytes.subarray(4))
      await vi.waitFor(() => expect(feed.mock.calls.map(([, d]) => d).join('')).toBe('日本'))
    }
  })

  it('ends the tab with the reason when the process cannot start', () => {
    h.proc.pid = undefined
    h.proc.emit('error', new Error('spawn /bin/sh ENOENT'))
    expect(h.parser.feedStderr).toHaveBeenCalledWith('t1', expect.stringContaining('/gone'))
    expect(h.parser.detach).toHaveBeenCalledWith('t1', 1)
    expect(h.revokeByTerminal).toHaveBeenCalledWith('t1')
    expect(h.broadcast).toHaveBeenCalledWith('terminal:exit', { id: 't1', exitCode: 1 })
  })

  it('reports a run killed by a signal as failed, but not one the user ended', () => {
    const exitCode = (): unknown => h.broadcast.mock.lastCall?.[1].exitCode
    const respawn = (): unknown => spawnTerminal({ id: 't1', agentId: 'claude', headless: true })

    h.proc.emit('exit', null, 'SIGKILL')
    expect(h.parser.detach).toHaveBeenCalledWith('t1', 1)
    expect(exitCode()).toBe(1)

    h.proc.removeAllListeners()
    respawn()
    h.proc.emit('exit', null, 'SIGINT')
    expect(exitCode()).toBe(0)

    h.proc.removeAllListeners()
    respawn()
    killTerminal({ id: 't1' })
    h.proc.emit('exit', null, 'SIGTERM')
    expect(exitCode()).toBe(0)
  })
})
