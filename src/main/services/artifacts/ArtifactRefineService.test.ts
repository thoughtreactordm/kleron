import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  ArtifactRefineService,
  buildRefinePrompt,
  extractArtifactBody,
  type ArtifactRefineStore
} from './ArtifactRefineService'
import {
  ARTIFACT_OPEN_CHANNEL,
  ARTIFACT_REFINE_CHANNEL,
  type ArtifactIngestInput,
  type ArtifactIngestResult,
  type ArtifactMeta,
  type ArtifactRefineRun
} from '../../../shared/artifacts'
import type { ExecHandle, ExecStatus, Executor, ExecutionRequest } from '../../../shared/executors'
import { ClaudeCloudExecutor } from '../executors/ClaudeCloudExecutor'

const META: ArtifactMeta = {
  id: '01hq-dashboard',
  type: 'html',
  title: 'Dashboard',
  created: '2026-07-01T00:00:00.000Z',
  updated: '2026-07-01T00:00:00.000Z',
  versions: [{ version: 1, file: 'v1.html', created: '2026-07-01T00:00:00.000Z', bytes: 12 }]
}

/** Store double: records what would be appended without touching a real store. */
function fakeStore(overrides: Partial<ArtifactRefineStore> = {}): ArtifactRefineStore & {
  added: Array<{ id: string; input: Omit<ArtifactIngestInput, 'id'>; content: string }>
} {
  const added: Array<{ id: string; input: Omit<ArtifactIngestInput, 'id'>; content: string }> = []
  return {
    added,
    get: () => META,
    resolveVersion: (meta, ref) =>
      ref === 'latest' ? meta.versions[meta.versions.length - 1] : (meta.versions[0] ?? null),
    readVersion: () => ({
      id: META.id,
      version: 1,
      type: 'html',
      mime: 'text/html; charset=utf-8',
      content: '<h1>old</h1>'
    }),
    addVersion: (id, input): ArtifactIngestResult => {
      added.push({ id, input, content: fs.readFileSync(input.path, 'utf8') })
      return { id, version: 2, meta: { ...META, versions: [...META.versions] }, changed: true }
    },
    ...overrides
  }
}

/**
 * Executor double. `onDispatch` decides what the "model" did — writing the
 * staged file, answering in prose, failing, or hanging until cancelled.
 */
function fakeExecutor(
  onDispatch: (execution: ExecutionRequest) => ExecStatus | Promise<ExecStatus>
): Executor & { execution?: ExecutionRequest; cancelled: number } {
  const state = { status: 'running' } as unknown as ExecStatus
  const executor = {
    id: 'local-agent',
    execution: undefined as ExecutionRequest | undefined,
    cancelled: 0,
    async dispatch(execution: ExecutionRequest): Promise<ExecHandle> {
      executor.execution = execution
      Object.assign(state, await onDispatch(execution), { handleId: 'h1' })
      return { id: 'h1', executorId: 'local-agent' }
    },
    async poll(): Promise<ExecStatus> {
      return { ...state, handleId: 'h1' }
    },
    async cancel(): Promise<void> {
      executor.cancelled += 1
      Object.assign(state, { status: 'cancelled', error: 'Cancelled' })
    }
  }
  return executor
}

let root: string
let events: ArtifactRefineRun[]
let opened: unknown[]

function makeService(
  executor: Executor,
  store: ArtifactRefineStore,
  deps: Partial<ConstructorParameters<typeof ArtifactRefineService>[0]> = {}
): ArtifactRefineService {
  return new ArtifactRefineService({
    storeFor: () => store,
    resolveExecutor: (id) => (id === 'local-agent' ? executor : null),
    resolveRoot: () => root,
    broadcast: (channel, ...args) => {
      if (channel === ARTIFACT_REFINE_CHANNEL) events.push(args[0] as ArtifactRefineRun)
      if (channel === ARTIFACT_OPEN_CHANNEL) opened.push(args[0])
    },
    pollIntervalMs: 1,
    // A macrotask, not a resolved promise: the poll loop would otherwise
    // monopolise the microtask queue and starve the test's own ticks.
    sleep: () => new Promise((resolve) => setImmediate(resolve)),
    ...deps
  })
}

function notFound(id: string): never {
  throw new Error(`Artifact not found: ${id}`)
}

/** Terminal state for the artifact, or undefined if it never landed. */
function terminal(): ArtifactRefineRun | undefined {
  return events.find((e) => e.status !== 'running')
}

async function settled(): Promise<void> {
  for (let i = 0; i < 50 && !terminal(); i++) {
    await new Promise((resolve) => setImmediate(resolve))
  }
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-refine-'))
  events = []
  opened = []
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('ArtifactRefineService.start', () => {
  it('rejects a blank instruction, an unknown artifact and an unknown executor', () => {
    const store = fakeStore()
    const service = makeService(
      fakeExecutor(() => ({ handleId: 'h1', status: 'done' })),
      store
    )

    expect(() =>
      service.start({ artifactId: META.id, instruction: '  ', executorId: 'local-agent' })
    ).toThrow(/what to change/i)

    expect(() =>
      service.start({ artifactId: META.id, instruction: 'darker', executorId: 'nope' })
    ).toThrow(/Unknown executor/)

    const missing = makeService(
      fakeExecutor(() => ({ handleId: 'h1', status: 'done' })),
      fakeStore({ get: () => null })
    )
    expect(() =>
      missing.start({ artifactId: META.id, instruction: 'darker', executorId: 'local-agent' })
    ).toThrow(/no longer exists/)
  })

  it('refuses a second run while one is in flight, then allows one after it lands', async () => {
    const store = fakeStore()
    const executor = fakeExecutor((execution) => {
      fs.writeFileSync(path.join(root, stagedRelative(execution)), '<h1>new</h1>')
      return { handleId: 'h1', status: 'done' }
    })
    const service = makeService(executor, store)

    service.start({ artifactId: META.id, instruction: 'darker', executorId: 'local-agent' })
    expect(() =>
      service.start({ artifactId: META.id, instruction: 'again', executorId: 'local-agent' })
    ).toThrow(/already being refined/)

    await settled()
    expect(() =>
      service.start({ artifactId: META.id, instruction: 'again', executorId: 'local-agent' })
    ).not.toThrow()
  })
})

describe('ArtifactRefineService run', () => {
  it('ingests the staged file as the next version and routes the panel to it', async () => {
    const store = fakeStore()
    const executor = fakeExecutor((execution) => {
      fs.writeFileSync(path.join(root, stagedRelative(execution)), '<h1>new</h1>')
      return { handleId: 'h1', status: 'done' }
    })
    const service = makeService(executor, store)

    service.start({
      artifactId: META.id,
      instruction: 'make it darker',
      executorId: 'local-agent',
      agentId: 'claude-opus-5'
    })
    await settled()

    expect(store.added).toHaveLength(1)
    expect(store.added[0].content).toBe('<h1>new</h1>')
    expect(store.added[0].input.type).toBe('html')
    expect(terminal()).toMatchObject({ status: 'done', version: 2, target: 'claude-opus-5' })
    expect(opened).toEqual([{ id: META.id, type: 'html', title: 'Dashboard', version: 2 }])
  })

  it('lands in the project it started in when the space changes mid-run', async () => {
    const store = fakeStore()
    let visible = root
    const executor = fakeExecutor((execution) => {
      fs.writeFileSync(path.join(root, stagedRelative(execution)), '<h1>new</h1>')
      visible = '/other-space'
      return { handleId: 'h1', status: 'done' }
    })
    const service = makeService(executor, store, {
      resolveRoot: () => visible,
      storeFor: (dir) => (dir === root ? store : fakeStore({ addVersion: notFound }))
    })

    service.start({ artifactId: META.id, instruction: 'darker', executorId: 'local-agent' })
    await settled()

    expect(terminal()).toMatchObject({ status: 'done', version: 2 })
    expect(store.added.map((v) => v.content)).toEqual(['<h1>new</h1>'])
    expect(opened).toEqual([])
  })

  it('falls back to a fenced block when the model answered in prose', async () => {
    const store = fakeStore()
    const executor = fakeExecutor(() => ({
      handleId: 'h1',
      status: 'done',
      output: 'Here you go:\n```html\n<h1>fenced</h1>\n```\nDone.'
    }))
    const service = makeService(executor, store)

    service.start({ artifactId: META.id, instruction: 'darker', executorId: 'local-agent' })
    await settled()

    expect(store.added[0].content).toBe('<h1>fenced</h1>')
    expect(terminal()?.status).toBe('done')
  })

  it('surfaces an executor failure and leaves the store alone', async () => {
    const store = fakeStore()
    const executor = fakeExecutor(() => ({
      handleId: 'h1',
      status: 'failed',
      error: 'model exploded'
    }))
    const service = makeService(executor, store)

    service.start({ artifactId: META.id, instruction: 'darker', executorId: 'local-agent' })
    await settled()

    expect(store.added).toHaveLength(0)
    expect(terminal()).toMatchObject({ status: 'failed', error: 'model exploded' })
  })

  it('fails rather than no-op when nothing usable came back', async () => {
    const store = fakeStore()
    const executor = fakeExecutor(() => ({
      handleId: 'h1',
      status: 'done',
      output: 'I have updated the file for you.'
    }))
    const service = makeService(executor, store)

    service.start({ artifactId: META.id, instruction: 'darker', executorId: 'local-agent' })
    await settled()

    expect(store.added).toHaveLength(0)
    expect(terminal()).toMatchObject({ status: 'failed' })
    expect(terminal()?.error).toMatch(/without writing a revised artifact/)
  })

  /** A background session that finishes at once, with what became of its worktree. */
  function backgroundSession(
    applied: { summary: string; unmergedWork?: string },
    onDispatch: (prompt: string) => void = () => {}
  ): Executor {
    return new ClaudeCloudExecutor({
      cli: {
        run: async (args) => {
          if (args.includes('--bg')) onDispatch(args.at(-1) ?? '')
          const stdout = args.includes('--bg')
            ? 'backgrounded · abcdef12'
            : JSON.stringify([{ id: 'abcdef12', state: 'done' }])
          return { exitCode: 0, stderr: '', stdout }
        }
      },
      resolveCwd: () => process.cwd(),
      apply: async () => ({ applied: false, filesChanged: [], ...applied })
    })
  }

  const UNMERGED = 'Nothing merged. Merge it yourself: agent-99999999'

  it('carries unmerged work on a run that failed', async () => {
    const service = makeService(
      backgroundSession({ summary: UNMERGED, unmergedWork: UNMERGED }),
      fakeStore()
    )

    service.start({ artifactId: META.id, instruction: 'darker', executorId: 'local-agent' })
    await settled()

    expect(terminal()).toMatchObject({ status: 'failed', unmergedWork: UNMERGED })
  })

  it('carries unmerged work on a run that still produced a version', async () => {
    const service = makeService(
      backgroundSession({ summary: UNMERGED, unmergedWork: UNMERGED }, (prompt) => {
        const staged = /\.kleron\/tmp\/\S+/.exec(prompt)![0]
        fs.writeFileSync(path.join(root, staged), '<h1>new</h1>')
      }),
      fakeStore()
    )

    service.start({ artifactId: META.id, instruction: 'darker', executorId: 'local-agent' })
    await settled()

    expect(terminal()).toMatchObject({ status: 'done', version: 2, unmergedWork: UNMERGED })
  })

  it('leaves a routine summary off the run', async () => {
    const summary = 'No Claude session worktree to apply'
    const service = makeService(backgroundSession({ summary }), fakeStore())

    service.start({ artifactId: META.id, instruction: 'darker', executorId: 'local-agent' })
    await settled()

    expect(terminal()?.status).toBe('failed')
    expect(JSON.stringify(terminal())).not.toContain(summary)
  })

  it('cancelling mid-run leaves no version and no staged file behind', async () => {
    const store = fakeStore()
    let staged = ''
    const executor = fakeExecutor((execution) => {
      staged = path.join(root, stagedRelative(execution))
      // The model got as far as writing the file — cancelling must still not
      // publish it.
      fs.writeFileSync(staged, '<h1>half-written</h1>')
      return { handleId: 'h1', status: 'running' }
    })
    const service = makeService(executor, store)

    const run = service.start({
      artifactId: META.id,
      instruction: 'darker',
      executorId: 'local-agent'
    })
    await new Promise((resolve) => setImmediate(resolve))
    expect(service.cancel(run.runId)).toBe(true)
    await settled()

    expect(store.added).toHaveLength(0)
    expect(terminal()?.status).toBe('cancelled')
    expect(fs.existsSync(staged)).toBe(false)
    expect(executor.cancelled).toBeGreaterThan(0)
  })

  it('reports an unchanged run instead of claiming a new version', async () => {
    const store = fakeStore({
      addVersion: (id) => ({ id, version: 1, meta: META, changed: false })
    })
    const executor = fakeExecutor((execution) => {
      fs.writeFileSync(path.join(root, stagedRelative(execution)), '<h1>old</h1>')
      return { handleId: 'h1', status: 'done' }
    })
    const service = makeService(executor, store)

    service.start({ artifactId: META.id, instruction: 'darker', executorId: 'local-agent' })
    await settled()

    expect(terminal()).toMatchObject({ status: 'done', version: 1, unchanged: true })
    expect(opened).toHaveLength(0)
  })

  it('keeps the staging directory out of git', async () => {
    const store = fakeStore()
    const executor = fakeExecutor((execution) => {
      fs.writeFileSync(path.join(root, stagedRelative(execution)), '<h1>new</h1>')
      return { handleId: 'h1', status: 'done' }
    })
    makeService(executor, store).start({
      artifactId: META.id,
      instruction: 'darker',
      executorId: 'local-agent'
    })
    await settled()

    expect(fs.readFileSync(path.join(root, '.kleron', 'tmp', '.gitignore'), 'utf8')).toBe('*\n')
  })
})

describe('buildRefinePrompt', () => {
  it('names the output path, the type and the next version', () => {
    const prompt = buildRefinePrompt({
      meta: META,
      version: 1,
      source: '<h1>old</h1>',
      sourcePath: '.kleron/artifacts/01hq-dashboard/v1.html',
      instruction: 'make it darker',
      outputPath: '.kleron/tmp/refine-x.html'
    })

    expect(prompt).toContain('make it darker')
    expect(prompt).toContain('<h1>old</h1>')
    expect(prompt).toContain('.kleron/tmp/refine-x.html')
    expect(prompt).toContain('as v2')
    expect(prompt).toContain('self-contained HTML page')
  })

  it('points at the file rather than pasting a huge source', () => {
    const prompt = buildRefinePrompt({
      meta: META,
      version: 1,
      source: 'x'.repeat(200_001),
      sourcePath: '.kleron/artifacts/01hq-dashboard/v1.html',
      instruction: 'shrink it',
      outputPath: '.kleron/tmp/refine-x.html'
    })

    expect(prompt).not.toContain('x'.repeat(1000))
    expect(prompt).toContain('too large to paste')
  })
})

describe('extractArtifactBody', () => {
  it('takes the longest fenced block', () => {
    const output = '```\nshort\n```\ntext\n```html\n<h1>the real one</h1>\n```'
    expect(extractArtifactBody(output, 'html')).toBe('<h1>the real one</h1>')
  })

  it('recognises a bare svg element', () => {
    expect(extractArtifactBody('Sure:\n<svg viewBox="0 0 1 1"></svg>', 'svg')).toBe(
      '<svg viewBox="0 0 1 1"></svg>'
    )
  })

  it('refuses to treat commentary as a document', () => {
    expect(extractArtifactBody('I updated the file.', 'html')).toBeNull()
    expect(extractArtifactBody(undefined, 'markdown')).toBeNull()
  })
})

/** The staged path the service handed the "model", read back out of the prompt. */
function stagedRelative(execution: ExecutionRequest): string {
  const match = /(\.kleron\/tmp\/[^\s]+)/.exec(execution.prompt)
  if (!match) throw new Error('prompt did not name a staging path')
  return match[1]
}
