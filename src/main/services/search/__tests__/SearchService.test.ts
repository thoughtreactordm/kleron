import { EventEmitter } from 'events'
import type { ChildProcess } from 'child_process'
import { PassThrough } from 'stream'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type {
  SearchDoneEvent,
  SearchResultsEvent,
  SearchStartOptions
} from '../../../../shared/search'

// SearchService's module graph reaches electron through these four imports.
// Vitest has no electron stub, so replace them before the service loads.
vi.mock('../../projectState', () => ({ getWorkspace: () => null }))
vi.mock('../../SettingsService', () => ({ settingsService: { get: () => undefined } }))
vi.mock('../../../platform', () => ({
  isExecutableFile: () => false,
  resolveExecutable: () => null
}))
vi.mock('../../lsp/serverPaths', () => ({ unpackedPath: (p: string) => p }))

const { SearchService } = await import('../SearchService')

type Sender = Parameters<InstanceType<typeof SearchService>['start']>[1]

interface FakeChild extends EventEmitter {
  stdout: PassThrough
  stderr: PassThrough
  killed: boolean
  exitCode: number | null
  kill: Mock
}

const baseOptions: SearchStartOptions = {
  query: 'x',
  isRegex: false,
  caseSensitive: false,
  wholeWord: false,
  include: [],
  exclude: []
}

function createFake(): FakeChild {
  const fake = new EventEmitter() as FakeChild
  fake.stdout = new PassThrough()
  fake.stderr = new PassThrough()
  fake.killed = false
  fake.exitCode = null
  fake.kill = vi.fn(() => {
    fake.killed = true
    queueMicrotask(() => {
      fake.emit('close', null, 'SIGTERM')
    })
    return true
  })
  return fake
}

function createSender(id: number, send: Mock): Sender {
  return {
    id,
    isDestroyed: () => false,
    send,
    once: vi.fn(),
    removeListener: vi.fn()
  } as unknown as Sender
}

/** One ripgrep `--json` match line. `text` defaults to a hit on column 7. */
function matchLine(file: string, line: number): string {
  return JSON.stringify({
    type: 'match',
    data: {
      path: { text: file },
      lines: { text: 'const x = 1\n' },
      line_number: line,
      absolute_offset: 0,
      submatches: [{ match: { text: 'x' }, start: 6, end: 7 }]
    }
  })
}

function afterMacrotask(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve)
  })
}

describe('SearchService', () => {
  let children: FakeChild[]
  let spawn: Mock
  let send: Mock
  let sender: Sender
  let service: InstanceType<typeof SearchService>

  beforeEach(() => {
    children = []
    spawn = vi.fn(() => {
      const child = createFake()
      children.push(child)
      return child as unknown as ChildProcess
    })
    send = vi.fn()
    sender = createSender(1, send)
    service = new SearchService({
      spawn,
      roots: () => [{ id: 'r1', path: '/root' }],
      maxResults: () => 1000,
      resolveBinary: () => '/bin/rg',
      now: () => 0
    })
  })

  afterEach(async () => {
    service.disposeAll()
    await afterMacrotask()
    for (const child of children) {
      child.stdout.destroy()
      child.stderr.destroy()
    }
  })

  function sent<T>(channel: string): T[] {
    return send.mock.calls.filter((call) => call[0] === channel).map((call) => call[1] as T)
  }

  function results(): SearchResultsEvent[] {
    return sent<SearchResultsEvent>('search:results')
  }

  function dones(): SearchDoneEvent[] {
    return sent<SearchDoneEvent>('search:done')
  }

  it('streams matches and then finishes', async () => {
    const id = service.start(baseOptions, sender)
    const child = children[0]
    // One match stays in the 50ms batch until the flush timer fires.
    child.stdout.write(`${matchLine('src/a.ts', 3)}\n`)

    await vi.waitFor(() => {
      expect(results()).toEqual([
        {
          searchId: id,
          matches: [
            expect.objectContaining({
              file: 'src/a.ts',
              rootId: 'r1',
              rootPath: '/root',
              line: 3
            })
          ]
        }
      ])
    })

    child.stdout.end()
    child.emit('close', 0)

    await vi.waitFor(() => {
      expect(dones()).toEqual([
        {
          searchId: id,
          truncated: false,
          cancelled: false,
          stats: { matches: 1, files: 1, durationMs: 0 }
        }
      ])
    })
    expect(dones()[0]).not.toHaveProperty('error')
    expect(send.mock.calls.map((call) => call[0])).toEqual(['search:results', 'search:done'])
  })

  it('treats exit code 1 as no matches', async () => {
    const id = service.start(baseOptions, sender)
    const child = children[0]
    child.stdout.end()
    child.emit('close', 1)

    await vi.waitFor(() => {
      expect(dones()).toHaveLength(1)
    })
    expect(dones()[0]).toMatchObject({
      searchId: id,
      cancelled: false,
      truncated: false,
      stats: { matches: 0, files: 0, durationMs: 0 }
    })
    expect(dones()[0]).not.toHaveProperty('error')
    expect(results()).toEqual([])
  })

  it('keeps a search with matches when one path could not be read', async () => {
    service.start(baseOptions, sender)
    children[0].stderr.write('rg: ./private: Permission denied (os error 13)\n')
    children[0].stdout.write(`${matchLine('src/a.ts', 3)}\n`)
    await afterMacrotask()
    children[0].emit('close', 2)
    await vi.waitFor(() => expect(dones()).toHaveLength(1))
    expect(dones()[0]).not.toHaveProperty('error')
    expect(dones()[0].stats.matches).toBe(1)

    service.start(baseOptions, sender)
    children[1].stderr.write('regex parse error\n')
    await afterMacrotask()
    children[1].emit('close', 2)
    await vi.waitFor(() => expect(dones()).toHaveLength(2))
    expect(dones()[1].error).toBe('regex parse error')
  })

  it('cancel kills the child and reports cancelled once', async () => {
    const id = service.start(baseOptions, sender)
    const child = children[0]
    service.cancel(id)
    // kill() reports close on a microtask; let that settle before counting.
    await afterMacrotask()

    await vi.waitFor(() => {
      expect(dones()).toEqual([
        expect.objectContaining({
          searchId: id,
          cancelled: true
        })
      ])
    })
    expect(child.kill).toHaveBeenCalledOnce()
    expect(dones()).toHaveLength(1)
  })

  it('cancels the search already running for the same sender', async () => {
    const first = service.start(baseOptions, sender)
    const firstChild = children[0]
    const second = service.start(baseOptions, sender)

    expect(second).not.toBe(first)
    expect(firstChild.kill).toHaveBeenCalled()
    await afterMacrotask()

    await vi.waitFor(() => {
      const cancelled = dones().filter((event) => event.searchId === first)
      expect(cancelled).toEqual([expect.objectContaining({ searchId: first, cancelled: true })])
    })
  })

  it('stops at maxResults, kills rg, and marks the run truncated', async () => {
    const id = service.start({ ...baseOptions, maxResults: 2 }, sender)
    const child = children[0]
    child.stdout.write(
      `${matchLine('src/a.ts', 1)}\n${matchLine('src/a.ts', 2)}\n${matchLine('src/a.ts', 3)}\n`
    )
    await afterMacrotask()

    await vi.waitFor(() => {
      expect(results().flatMap((event) => event.matches)).toHaveLength(2)
      expect(dones()).toEqual([
        expect.objectContaining({
          searchId: id,
          truncated: true,
          cancelled: false,
          stats: expect.objectContaining({ matches: 2 })
        })
      ])
    })
    expect(child.kill).toHaveBeenCalled()
    expect(results().flatMap((event) => event.matches.map((match) => match.line))).toEqual([1, 2])
    expect(dones()[0]).not.toHaveProperty('error')
  })

  it('reports a missing ripgrep and does not spawn', async () => {
    const missingSpawn = vi.fn()
    const missingSend = vi.fn()
    const missingSender = createSender(2, missingSend)
    const missing = new SearchService({
      spawn: missingSpawn,
      roots: () => [{ id: 'r1', path: '/root' }],
      maxResults: () => 1000,
      resolveBinary: () => null,
      now: () => 0
    })

    const id = missing.start(baseOptions, missingSender)

    await vi.waitFor(() => {
      expect(missingSend).toHaveBeenCalledWith(
        'search:done',
        expect.objectContaining({
          searchId: id,
          cancelled: false,
          error: expect.stringMatching(/ripgrep/i)
        })
      )
    })
    expect(missingSpawn).not.toHaveBeenCalled()
  })
})
