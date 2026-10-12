import { describe, it, expect, vi, afterEach } from 'vitest'
import { DevServerRun, killProcessTree, type RunPty } from './devServerRun'

/** A node-pty stand-in: emit output and exits by hand, record kills. */
class FakePty implements RunPty {
  readonly pid: number
  killed = 0
  private dataListeners = new Set<(chunk: string) => void>()
  private exitListeners = new Set<(e: { exitCode: number }) => void>()
  constructor(pid = 4242) {
    this.pid = pid
  }
  onData(listener: (chunk: string) => void): { dispose(): void } {
    this.dataListeners.add(listener)
    return { dispose: () => this.dataListeners.delete(listener) }
  }
  onExit(listener: (e: { exitCode: number }) => void): { dispose(): void } {
    this.exitListeners.add(listener)
    return { dispose: () => this.exitListeners.delete(listener) }
  }
  kill(): void {
    this.killed++
  }
  print(chunk: string): void {
    for (const l of [...this.dataListeners]) l(chunk)
  }
  exit(exitCode: number): void {
    for (const l of [...this.exitListeners]) l({ exitCode })
  }
}

interface Harness {
  registry: Map<string, FakePty>
  record: { runId: number; run: DevServerRun<FakePty> | null }
  events: string[]
  start: (term: FakePty) => DevServerRun<FakePty>
}

/** A session record's run bookkeeping, as PreviewSessionManager keeps it. */
function harness(): Harness {
  const registry = new Map<string, FakePty>()
  const record: Harness['record'] = { runId: 0, run: null }
  const events: string[] = []
  function start(term: FakePty): DevServerRun<FakePty> {
    const runId = ++record.runId
    const run: DevServerRun<FakePty> = new DevServerRun<FakePty>({
      runId,
      ptyId: 'preview:s1',
      term,
      registry,
      isCurrent: () => record.runId === runId && record.run === run,
      urlTimeoutMs: 1_000,
      onUrl: (url) => events.push(`url:${runId}:${url}`),
      onExit: (code) => events.push(`exit:${runId}:${code}`),
      onPortInUse: (port) => events.push(`port:${runId}:${port}`),
      onUrlTimeout: () => {
        events.push(`timeout:${runId}`)
        // failSession: the run's dev server must not outlive the failure.
        record.run = null
        run.kill()
      }
    })
    record.run = run
    return run
  }
  return { registry, record, events, start }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('DevServerRun', () => {
  it('reports the URL and exit of the current run', () => {
    const { events, start } = harness()
    const pty = new FakePty()
    start(pty)
    pty.print('  Local:   http://localhost:3000/\n')
    pty.exit(1)
    expect(events).toEqual(['url:1:http://localhost:3000/', 'exit:1:1'])
  })

  it("ignores a stale run's exit and URL after a restart", () => {
    const { events, registry, start } = harness()
    const first = new FakePty(1)
    start(first)
    // Restart from crashed without the first PTY having exited yet.
    const second = new FakePty(2)
    start(second)

    first.print('http://localhost:3000\n')
    first.exit(0)
    expect(events).toEqual([])
    // The stale exit must not delete the new run's registry entry.
    expect(registry.get('preview:s1')).toBe(second)

    second.print('  Local:   http://localhost:3001\n')
    expect(events).toEqual(['url:2:http://localhost:3001'])
  })

  it('removes only its own registry entry on exit', () => {
    const { registry, start } = harness()
    const pty = new FakePty()
    start(pty)
    pty.exit(0)
    expect(registry.has('preview:s1')).toBe(false)
  })

  it('kills the dev server when no URL appears in time', () => {
    vi.useFakeTimers()
    vi.spyOn(process, 'kill').mockImplementation(() => true)
    const { events, registry, start } = harness()
    const pty = new FakePty()
    start(pty)
    pty.print('compiling…\n')
    vi.advanceTimersByTime(1_000)
    expect(events).toEqual(['timeout:1'])
    expect(pty.killed).toBe(1)
    expect(registry.has('preview:s1')).toBe(false)
  })

  it('does not time out once the URL has been printed', () => {
    vi.useFakeTimers()
    const { events, start } = harness()
    const pty = new FakePty()
    start(pty)
    pty.print('http://127.0.0.1:5173\n')
    vi.advanceTimersByTime(5_000)
    expect(events).toEqual(['url:1:http://127.0.0.1:5173'])
  })

  it('reports a port conflict when no URL follows', () => {
    vi.useFakeTimers()
    const { events, start } = harness()
    const pty = new FakePty()
    start(pty)
    pty.print('Error: Port 5173 is already in use\n')
    vi.advanceTimersByTime(600)
    expect(events).toEqual(['port:1:5173'])
  })

  it('keeps the port conflict for a server that exits first', () => {
    const { events, start } = harness()
    const pty = new FakePty()
    const run = start(pty)
    pty.print('Error: listen EADDRINUSE: address already in use :::3000\n')
    pty.exit(1)
    expect(events).toEqual(['exit:1:1'])
    expect(run.portConflict()).toEqual({ port: 3000 })
  })

  it('stops listening after kill', () => {
    vi.spyOn(process, 'kill').mockImplementation(() => true)
    const { events, start } = harness()
    const pty = new FakePty()
    start(pty).kill()
    pty.print('http://localhost:3000\n')
    pty.exit(0)
    expect(events).toEqual([])
    expect(pty.killed).toBe(1)
  })
})

describe('killProcessTree', () => {
  it("signals the shell's whole process group on POSIX, then the PTY", () => {
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)
    const pty = new FakePty(777)
    killProcessTree(pty, 'darwin')
    expect(kill).toHaveBeenCalledWith(-777, 'SIGTERM')
    expect(pty.killed).toBe(1)
  })

  it('still kills the PTY when the group is already gone', () => {
    vi.spyOn(process, 'kill').mockImplementation(() => {
      throw new Error('ESRCH')
    })
    const pty = new FakePty(778)
    killProcessTree(pty, 'linux')
    expect(pty.killed).toBe(1)
  })
})
