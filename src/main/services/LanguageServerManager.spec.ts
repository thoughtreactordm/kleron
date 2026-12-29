import fs from 'fs'
import os from 'os'
import net from 'net'
import path from 'path'
import { pathToFileURL } from 'url'
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  LspDiagnosticsPayload,
  LspReleasedPayload,
  LspServerStatus,
  LspTextDocument
} from '@shared/lsp'
import { LanguageServerManager } from './LanguageServerManager'
import type { LanguageServerConfig } from './lsp/serverRegistry'

/**
 * These drive a real child process speaking the real base protocol
 * (`lsp/__fixtures__/stubLanguageServer.cjs`). Mocking child_process would have verified the mock;
 * the point is framing, request correlation, crash restart and resync.
 */

const FIXTURE = path.join(__dirname, 'lsp', '__fixtures__', 'stubLanguageServer.cjs')
const ROOT_MARKER = 'stub-root.json'

interface TraceEntry {
  method: string
  params: Record<string, unknown>
}

let root: string
let filePath: string
let manager: LanguageServerManager
let statuses: LspServerStatus[]
let diagnostics: LspDiagnosticsPayload[]

function stubConfig(extraArgs: string[] = []): LanguageServerConfig {
  return {
    id: 'stub',
    // `process.execPath` is the node running vitest, so no toolchain is assumed.
    command: process.execPath,
    args: [FIXTURE, ...extraArgs],
    languageIds: ['stub-lang'],
    rootMarkers: [ROOT_MARKER],
    initializeTimeoutMs: 10_000
  }
}

function build(extraArgs: string[] = []): LanguageServerManager {
  const next = new LanguageServerManager({
    registry: [stubConfig(extraArgs)],
    resolveProjectRoot: () => root
  })
  next.onStatus((status) => statuses.push(status))
  next.onDiagnostics((payload) => diagnostics.push(payload))
  return next
}

function document(text: string, version: number): LspTextDocument {
  return {
    uri: pathToFileURL(filePath).toString(),
    filePath,
    languageId: 'stub-lang',
    text,
    version
  }
}

/** Resolve once a status matching `predicate` is emitted (or one already has). */
function awaitStatus(
  target: LanguageServerManager,
  predicate: (status: LspServerStatus) => boolean,
  timeoutMs = 10_000
): Promise<LspServerStatus> {
  const seen = statuses.find(predicate)
  if (seen) return Promise.resolve(seen)

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      off()
      reject(new Error(`Timed out waiting for status; saw ${JSON.stringify(statuses)}`))
    }, timeoutMs)
    const off = target.onStatus((status) => {
      if (!predicate(status)) return
      clearTimeout(timer)
      off()
      resolve(status)
    })
  })
}

const running = (target: LanguageServerManager): Promise<LspServerStatus> =>
  awaitStatus(target, (status) => status.state === 'running')

/** Everything the stub server has been sent, in order. */
async function trace(target: LanguageServerManager): Promise<TraceEntry[]> {
  const session = target.sessionFor(filePath, 'stub-lang')
  if (!session) throw new Error('no session')
  return (await session.request('kleron/trace', {})) as TraceEntry[]
}

function methodsIn(entries: TraceEntry[]): string[] {
  return entries.map((entry) => entry.method)
}

/**
 * Windows refuses to remove a directory that is a live process's cwd (EPERM), and `shutdownAll`
 * only signals the child, returning before it exits. Retry until the exit lands rather than racing
 * it.
 */
function removeWorkspace(dir: string): Promise<void> {
  return fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-lsp-'))
  fs.writeFileSync(path.join(root, ROOT_MARKER), '{}')
  fs.mkdirSync(path.join(root, 'src'))
  filePath = path.join(root, 'src', 'main.stub')
  fs.writeFileSync(filePath, 'alpha beta\n')

  statuses = []
  diagnostics = []
  manager = build()
})

afterEach(async () => {
  manager.shutdownAll()
  await removeWorkspace(root)
})

describe('lifecycle', () => {
  it('spawns a server on first didOpen and reports it running', async () => {
    manager.notify({ kind: 'didOpen', document: document('alpha beta\n', 1) })
    const status = await running(manager)

    expect(status.serverId).toBe('stub')
    expect(status.root).toBe(fs.realpathSync(root))
    expect(status.capabilities).toMatchObject({
      completion: true,
      completionTriggerCharacters: ['.', ':'],
      hover: true,
      definition: true,
      references: true,
      documentSymbols: true
    })
    expect(statuses.map((entry) => entry.state)).toEqual(['starting', 'running'])
  })

  it('identifies itself with our pid to a server it spawned', async () => {
    manager.notify({ kind: 'didOpen', document: document('alpha beta\n', 1) })
    await running(manager)

    // A stdio server is ours; the LSP spec's `processId` is the pid that started
    // it, so it is honestly our own — the tcp path sends `null` instead.
    const init = (await trace(manager)).find((entry) => entry.method === 'initialize')
    expect(init?.params.processId).toBe(process.pid)
  })

  it('keys sessions by workspace root, so two roots get a server each', async () => {
    const otherRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-lsp-other-'))
    fs.writeFileSync(path.join(otherRoot, ROOT_MARKER), '{}')
    const otherFile = path.join(otherRoot, 'other.stub')
    fs.writeFileSync(otherFile, 'x\n')

    try {
      manager.notify({ kind: 'didOpen', document: document('alpha beta\n', 1) })
      manager.notify({
        kind: 'didOpen',
        document: {
          uri: pathToFileURL(otherFile).toString(),
          filePath: otherFile,
          languageId: 'stub-lang',
          text: 'x\n',
          version: 1
        }
      })
      await awaitStatus(
        manager,
        (status) => status.state === 'running' && status.root === fs.realpathSync(otherRoot)
      )
      await awaitStatus(
        manager,
        (status) => status.state === 'running' && status.root === fs.realpathSync(root)
      )

      expect(new Set(manager.statuses().map((status) => status.root)).size).toBe(2)
    } finally {
      // The other root's server is still running in it until it is shut down.
      manager.shutdownAll()
      await removeWorkspace(otherRoot)
    }
  })

  it('survives a server writing unframed noise to stdout', async () => {
    manager.shutdownAll()
    manager = build(['--garbage'])

    manager.notify({ kind: 'didOpen', document: document('alpha beta\n', 1) })
    await running(manager)

    const result = await manager.request({
      kind: 'hover',
      params: { document: document('alpha beta\n', 1), position: { line: 0, character: 1 } }
    })
    expect(result.ok).toBe(true)
  })

  it('reports failure rather than retrying when the binary does not exist', async () => {
    manager.shutdownAll()
    manager = new LanguageServerManager({
      registry: [{ ...stubConfig(), command: path.join(root, 'no-such-binary') }],
      resolveProjectRoot: () => root
    })
    manager.onStatus((status) => statuses.push(status))

    const result = await manager.request({
      kind: 'hover',
      params: { document: document('x', 1), position: { line: 0, character: 0 } }
    })

    expect(result.ok).toBe(false)
    const failure = await awaitStatus(manager, (status) => status.state === 'failed')
    expect(failure.message).toContain('no-such-binary')
    expect(failure.restarts).toBe(0)
  })

  it('answers "no server" for a language nothing is configured for', async () => {
    const result = await manager.request({
      kind: 'completion',
      params: {
        document: { ...document('x', 1), languageId: 'cobol' },
        position: { line: 0, character: 0 }
      }
    })

    expect(result).toEqual({ ok: false, error: 'No language server configured for cobol' })
    expect(statuses.at(-1)).toMatchObject({ state: 'unavailable', languageIds: ['cobol'] })
  })
})

describe('document sync', () => {
  it('opens a document once and then sends changes', async () => {
    manager.notify({ kind: 'didOpen', document: document('alpha beta\n', 1) })
    await running(manager)

    manager.notify({ kind: 'didChange', document: document('alpha gamma\n', 2) })
    manager.notify({ kind: 'didChange', document: document('alpha delta\n', 3) })

    const entries = await trace(manager)
    const opens = entries.filter((entry) => entry.method === 'textDocument/didOpen')
    const changes = entries.filter((entry) => entry.method === 'textDocument/didChange')

    expect(opens).toHaveLength(1)
    expect(opens[0].params.textDocument).toMatchObject({ version: 1, text: 'alpha beta\n' })
    expect(
      changes.map((entry) => (entry.params.textDocument as { version: number }).version)
    ).toEqual([2, 3])
    expect(changes.at(-1)!.params.contentChanges).toEqual([{ text: 'alpha delta\n' }])
  })

  it('does not resend an unchanged document', async () => {
    manager.notify({ kind: 'didOpen', document: document('alpha beta\n', 1) })
    await running(manager)

    // A request syncs before dispatching; with nothing new to say it must not
    // manufacture a didChange.
    await manager.request({
      kind: 'hover',
      params: { document: document('alpha beta\n', 1), position: { line: 0, character: 1 } }
    })

    const entries = await trace(manager)
    expect(entries.filter((entry) => entry.method === 'textDocument/didChange')).toHaveLength(0)
  })

  it('syncs a newer document that arrived with a request', async () => {
    manager.notify({ kind: 'didOpen', document: document('alpha beta\n', 1) })
    await running(manager)

    await manager.request({
      kind: 'hover',
      params: { document: document('alpha omega\n', 7), position: { line: 0, character: 1 } }
    })

    const entries = await trace(manager)
    const change = entries.find((entry) => entry.method === 'textDocument/didChange')
    expect(change?.params.textDocument).toMatchObject({ version: 7 })
  })

  it('tells the server about a save', async () => {
    manager.notify({ kind: 'didOpen', document: document('alpha beta\n', 1) })
    await running(manager)
    manager.notify({ kind: 'didSave', document: document('alpha beta\n', 1) })

    expect(methodsIn(await trace(manager))).toContain('textDocument/didSave')
  })

  it('closes the document and clears its diagnostics', async () => {
    const doc = document('alpha beta\n', 1)
    manager.notify({ kind: 'didOpen', document: doc })
    await running(manager)

    const entriesBefore = await trace(manager)
    expect(methodsIn(entriesBefore)).toContain('textDocument/didOpen')

    diagnostics = []
    manager.notify({
      kind: 'didClose',
      uri: doc.uri,
      filePath,
      languageId: 'stub-lang'
    })

    // The server stops publishing for a file it no longer tracks, so the client
    // has to be told the marks are gone.
    expect(diagnostics).toEqual([{ uri: doc.uri, serverId: 'stub', diagnostics: [] }])
  })
})

describe('requests', () => {
  beforeEach(async () => {
    manager.notify({ kind: 'didOpen', document: document('alpha beta\n', 1) })
    await running(manager)
  })

  // A function, not a constant: `filePath` only exists once `beforeEach` has
  // made the temp workspace.
  const params = (): {
    document: LspTextDocument
    position: { line: number; character: number }
  } => ({
    document: document('alpha beta\n', 1),
    position: { line: 0, character: 1 }
  })

  it('round-trips a completion list', async () => {
    const result = await manager.request({ kind: 'completion', params: params() })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.result.isIncomplete).toBe(false)
    expect(result.result.items.map((item) => item.label)).toEqual(['alpha', 'beta'])
  })

  it('normalises a LocationLink into a plain Location', async () => {
    const result = await manager.request({ kind: 'definition', params: params() })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    // `targetSelectionRange` — the symbol — wins over the whole declaration.
    expect(result.result).toEqual([
      {
        uri: pathToFileURL(filePath).toString(),
        range: { start: { line: 4, character: 3 }, end: { line: 4, character: 8 } }
      }
    ])
  })

  it('returns hover and document symbols', async () => {
    const hover = await manager.request({ kind: 'hover', params: params() })
    const symbols = await manager.request({
      kind: 'documentSymbols',
      params: { document: params().document }
    })

    expect(hover.ok && hover.result).toBeTruthy()
    expect(symbols.ok && symbols.result).toHaveLength(1)
  })
})

describe('capabilities', () => {
  it('answers empty for a feature the server did not advertise, without asking', async () => {
    manager.shutdownAll()
    manager = build(['--no-references'])

    manager.notify({ kind: 'didOpen', document: document('alpha beta\n', 1) })
    await running(manager)

    const result = await manager.request({
      kind: 'references',
      params: { document: document('alpha beta\n', 1), position: { line: 0, character: 1 } }
    })

    expect(result).toEqual({ ok: true, result: [] })
    expect(methodsIn(await trace(manager))).not.toContain('textDocument/references')
  })
})

describe('diagnostics', () => {
  it('forwards a publish to listeners', async () => {
    const doc = document('alpha beta\n', 1)
    manager.notify({ kind: 'didOpen', document: doc })
    await running(manager)

    const session = manager.sessionFor(filePath, 'stub-lang')!
    await session.request('kleron/publish', { uri: doc.uri, version: 1 })

    const published = diagnostics.find((payload) => payload.diagnostics.length > 0)
    expect(published).toMatchObject({ uri: doc.uri, version: 1 })
    expect(published?.diagnostics[0]).toMatchObject({
      severity: 1,
      code: 'E001',
      source: 'stub',
      message: 'stub problem'
    })
  })
})

describe('crash recovery', () => {
  it('restarts a crashed server and resyncs every open document', async () => {
    manager.notify({ kind: 'didOpen', document: document('alpha beta\n', 1) })
    await running(manager)
    manager.notify({ kind: 'didChange', document: document('alpha gamma\n', 2) })

    const session = manager.sessionFor(filePath, 'stub-lang')!
    // Cleared so `awaitStatus` cannot match the pre-crash `running` status.
    statuses.length = 0
    await expect(session.request('kleron/crash', {}, 3000)).rejects.toThrow()

    const restarting = await awaitStatus(manager, (status) => status.state === 'restarting')
    expect(restarting.restarts).toBe(1)
    expect(restarting.message).toContain('exited')

    // `restartDelay(1)` is 500ms; the fresh session then re-`didOpen`s.
    const revived = await awaitStatus(manager, (status) => status.state === 'running', 15_000)
    expect(revived.capabilities?.hover).toBe(true)

    const entries = await trace(manager)
    const opens = entries.filter((entry) => entry.method === 'textDocument/didOpen')
    expect(opens).toHaveLength(1)
    // The *latest* text is replayed, not the text the file was opened with.
    expect(opens[0].params.textDocument).toMatchObject({ version: 2, text: 'alpha gamma\n' })
  }, 20_000)

  it('starts one server when an edit beats the restart delay', async () => {
    manager.notify({ kind: 'didOpen', document: document('alpha beta\n', 1) })
    await running(manager)

    const session = manager.sessionFor(filePath, 'stub-lang')!
    statuses.length = 0
    await expect(session.request('kleron/crash', {}, 3000)).rejects.toThrow()
    await awaitStatus(manager, (status) => status.state === 'restarting')

    manager.notify({ kind: 'didChange', document: document('alpha gamma\n', 2) })
    await running(manager)

    // Past `restartDelay(1)`, when the pending restart would have fired.
    await new Promise((r) => setTimeout(r, 700))
    expect(statuses.filter((status) => status.state === 'starting')).toHaveLength(1)
  }, 15_000)

  it('gives up on a server that initializes and then crashes on the replayed file', async () => {
    manager.shutdownAll()
    manager = build(['--crash-on-open'])
    let version = 1
    manager.onStatus((status) => {
      if (status.state !== 'restarting') return
      setTimeout(() => {
        manager.notify({ kind: 'didChange', document: document('alpha\n', ++version) })
      })
    })
    manager.notify({ kind: 'didOpen', document: document('alpha\n', version) })

    await awaitStatus(manager, (status) => status.state === 'failed')
    expect(statuses.filter((status) => status.state === 'running')).toHaveLength(6)
  }, 20_000)

  it('counts restarts afresh after a crash that follows a long run', async () => {
    manager.notify({ kind: 'didOpen', document: document('alpha beta\n', 1) })
    const crash = async (): Promise<LspServerStatus> => {
      await running(manager)
      const session = manager.sessionFor(filePath, 'stub-lang')!
      statuses.length = 0
      await expect(session.request('kleron/crash', {}, 3000)).rejects.toThrow()
      return awaitStatus(manager, (status) => status.state === 'restarting')
    }
    await crash()
    expect((await crash()).restarts).toBe(2)

    await running(manager)
    const later = Date.now() + 60_000
    vi.spyOn(Date, 'now').mockReturnValue(later)
    try {
      expect((await crash()).restarts).toBe(1)
    } finally {
      vi.restoreAllMocks()
    }
  }, 20_000)

  it('closes a server that refuses to initialize, and gives up after the restart budget', async () => {
    manager.shutdownAll()
    manager = build(['--fail-init'])
    let version = 1
    // An edit skips the backoff, so the budget is spent at once.
    manager.onStatus((status) => {
      if (status.state !== 'restarting') return
      setTimeout(() => {
        manager.notify({ kind: 'didChange', document: document('alpha\n', ++version) })
      })
    })
    manager.notify({ kind: 'didOpen', document: document('alpha\n', version) })
    await awaitStatus(manager, (status) => status.state === 'failed')

    const refused = statuses.map((status) => /init refused by (\d+)/.exec(status.message ?? ''))
    const pids = refused.flatMap((match) => (match ? [Number(match[1])] : []))
    expect(pids).toHaveLength(6)
    const alive = (pid: number): boolean => {
      try {
        return process.kill(pid, 0)
      } catch {
        return false // ESRCH: it exited.
      }
    }
    await vi.waitFor(() => expect(pids.filter(alive)).toEqual([]), 5000)

    statuses.length = 0
    manager.notify({ kind: 'didChange', document: document('alpha\n', ++version) })
    expect(statuses).toEqual([])

    // Reopening the file is the way to try again.
    const { uri, languageId } = document('', 1)
    manager.notify({ kind: 'didClose', uri, filePath, languageId })
    manager.notify({ kind: 'didOpen', document: document('alpha\n', ++version) })
    expect(statuses.map((status) => status.state)).toEqual(['stopped', 'starting'])
  }, 20_000)

  it('drops a crashed server when its last file closes before the restart', async () => {
    const doc = document('alpha beta\n', 1)
    manager.notify({ kind: 'didOpen', document: doc })
    await running(manager)
    const session = manager.sessionFor(filePath, 'stub-lang')!
    statuses.length = 0
    await expect(session.request('kleron/crash', {}, 3000)).rejects.toThrow()
    await awaitStatus(manager, (status) => status.state === 'restarting')

    manager.notify({ kind: 'didClose', uri: doc.uri, filePath, languageId: 'stub-lang' })
    expect(statuses.at(-1)?.state).toBe('stopped')
    expect(manager.sessionFor(filePath, 'stub-lang')).toBeNull()
  }, 15_000)

  it('stays down when the crashed server had nothing open', async () => {
    const doc = document('alpha beta\n', 1)
    manager.notify({ kind: 'didOpen', document: doc })
    await running(manager)

    const session = manager.sessionFor(filePath, 'stub-lang')!
    manager.notify({ kind: 'didClose', uri: doc.uri, filePath, languageId: 'stub-lang' })
    statuses.length = 0
    await expect(session.request('kleron/crash', {}, 3000)).rejects.toThrow()

    const stopped = await awaitStatus(manager, (status) => status.state === 'stopped')
    expect(stopped.restarts).toBe(0)
    // Nothing is waiting on it, so no restart is scheduled and the session is
    // dropped — the next document gets a fresh one.
    expect(manager.sessionFor(filePath, 'stub-lang')).toBeNull()
  }, 15_000)
})

// `.vue` is served by Volar and typescript-language-server at once, because Volar 3 has no
// standalone mode. These tests use two instances of the same stub, told apart by `--suffix`: what
// is under test is the manager's fan-out, merge and routing.

describe('hybrid languages', () => {
  const HYBRID = 'hybrid-lang'

  function hybridConfig(id: string, extraArgs: string[] = []): LanguageServerConfig {
    return { ...stubConfig(extraArgs), id, languageIds: [HYBRID] }
  }

  function hybridDocument(): LspTextDocument {
    return { ...document('alpha beta\n', 1), languageId: HYBRID }
  }

  function buildPair(registry: LanguageServerConfig[]): LanguageServerManager {
    const next = new LanguageServerManager({ registry, resolveProjectRoot: () => root })
    next.onStatus((status) => statuses.push(status))
    next.onDiagnostics((payload) => diagnostics.push(payload))
    return next
  }

  let pair: LanguageServerManager

  afterEach(() => pair?.shutdownAll())

  it('opens the document against every server that claims the language', async () => {
    pair = buildPair([hybridConfig('vue'), hybridConfig('typescript')])
    pair.notify({ kind: 'didOpen', document: hybridDocument() })

    const sessions = pair.sessionsFor(filePath, HYBRID)
    expect(sessions.map((session) => session.config.id)).toEqual(['vue', 'typescript'])

    await Promise.all(sessions.map((session) => session.ensureReady()))
    for (const session of sessions) {
      const entries = (await session.request('kleron/trace', {})) as TraceEntry[]
      expect(methodsIn(entries)).toContain('textDocument/didOpen')
    }
  }, 20_000)

  it('concatenates completions from both servers and drops the duplicates', async () => {
    pair = buildPair([
      hybridConfig('vue', ['--suffix', '-vue']),
      hybridConfig('typescript', ['--suffix', '-ts'])
    ])
    const doc = hybridDocument()

    const distinct = await pair.request({
      kind: 'completion',
      params: { document: doc, position: { line: 0, character: 5 } }
    })
    expect(distinct.ok).toBe(true)
    if (!distinct.ok) throw new Error(distinct.error)
    expect(distinct.result.items.map((item) => item.label)).toEqual([
      'alpha-vue',
      'beta-vue',
      'alpha-ts',
      'beta-ts'
    ])
  }, 20_000)

  it('collapses answers the two servers agree on', async () => {
    // Both see the same symbol through the same virtual code, which is normal
    // and would otherwise show the user every definition twice.
    pair = buildPair([hybridConfig('vue'), hybridConfig('typescript')])
    const doc = hybridDocument()

    const definition = await pair.request({
      kind: 'definition',
      params: { document: doc, position: { line: 0, character: 1 } }
    })
    expect(definition.ok).toBe(true)
    if (!definition.ok) throw new Error(definition.error)
    expect(definition.result).toHaveLength(1)

    const completion = await pair.request({
      kind: 'completion',
      params: { document: doc, position: { line: 0, character: 5 } }
    })
    if (!completion.ok) throw new Error(completion.error)
    expect(completion.result.items.map((item) => item.label)).toEqual(['alpha', 'beta'])
  }, 20_000)

  it('answers from the survivors when one server cannot start', async () => {
    // Half an editor beats none: if Volar falls over, tsserver's types still arrive, and the
    // client should only see the status it was told about.
    pair = buildPair([
      { ...hybridConfig('vue'), command: path.join(root, 'definitely-not-a-server') },
      hybridConfig('typescript', ['--suffix', '-ts'])
    ])

    const result = await pair.request({
      kind: 'completion',
      params: { document: hybridDocument(), position: { line: 0, character: 5 } }
    })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error(result.error)
    expect(result.result.items.map((item) => item.label)).toEqual(['alpha-ts', 'beta-ts'])
  }, 20_000)

  it('keeps each server’s diagnostics attributable', async () => {
    pair = buildPair([hybridConfig('vue'), hybridConfig('typescript')])
    const doc = hybridDocument()
    pair.notify({ kind: 'didOpen', document: doc })

    const sessions = pair.sessionsFor(filePath, HYBRID)
    await Promise.all(sessions.map((session) => session.ensureReady()))
    diagnostics.length = 0
    await Promise.all(
      sessions.map((session) =>
        session.request('kleron/publish', { uri: doc.uri, version: doc.version })
      )
    )

    // Without the id the renderer would read the second payload as a correction
    // of the first and show one server's findings instead of both.
    expect(diagnostics.map((payload) => payload.serverId).sort()).toEqual(['typescript', 'vue'])
  }, 20_000)

  it('routes a tsserver query to the TypeScript session on the same root', async () => {
    pair = buildPair([hybridConfig('vue'), hybridConfig('typescript')])
    pair.notify({ kind: 'didOpen', document: hybridDocument() })

    const [vue] = pair.sessionsFor(filePath, HYBRID)
    await Promise.all(pair.sessionsFor(filePath, HYBRID).map((s) => s.ensureReady()))

    const answer = await vue.request(
      'kleron/askTsserver',
      { command: '_vue:projectInfo', args: { file: filePath } },
      10_000
    )

    // The server asked, Kleron forwarded it as `typescript.tsserverRequest`, and
    // the TypeScript session's `body` came back — the whole hybrid-mode loop.
    expect(answer).toEqual({
      command: 'typescript.tsserverRequest',
      echo: ['_vue:projectInfo', { file: filePath }]
    })
  }, 20_000)

  it('still answers when there is no TypeScript session to route to', async () => {
    // Volar caches a dropped request as a permanent failure for that file, so
    // "cannot answer" has to be spelled `null` rather than silence.
    pair = buildPair([hybridConfig('vue')])
    pair.notify({ kind: 'didOpen', document: hybridDocument() })

    const [vue] = pair.sessionsFor(filePath, HYBRID)
    await vue.ensureReady()

    await expect(
      vue.request('kleron/askTsserver', { command: '_vue:projectInfo', args: {} }, 8000)
    ).resolves.toBeNull()
  }, 20_000)
})

describe('servers that are not installed', () => {
  it('reports the reason instead of pretending the language is unserved', async () => {
    const missing: LanguageServerConfig = {
      ...stubConfig(),
      id: 'rust-analyzer',
      languageIds: ['rust'],
      unavailableReason: 'rust-analyzer was not found on PATH'
    }
    const target = new LanguageServerManager({
      registry: [missing],
      resolveProjectRoot: () => root
    })
    target.onStatus((status) => statuses.push(status))

    const result = await target.request({
      kind: 'hover',
      params: {
        document: { ...document('alpha\n', 1), languageId: 'rust' },
        position: { line: 0, character: 0 }
      }
    })

    expect(result.ok).toBe(false)
    const failed = statuses.find((status) => status.serverId === 'rust-analyzer')
    expect(failed?.state).toBe('failed')
    expect(failed?.message).toMatch(/not found on PATH/)
    // Held rather than merely emitted, so a renderer that reloads is seeded
    // with it instead of waiting for the next keystroke.
    expect(target.statuses()).toContainEqual(failed)
    // …and announced once, not on every notification the typing path sends.
    statuses.length = 0
    target.notify({ kind: 'didOpen', document: { ...document('a\n', 2), languageId: 'rust' } })
    target.notify({ kind: 'didChange', document: { ...document('ab\n', 3), languageId: 'rust' } })
    expect(statuses).toEqual([])

    target.shutdownAll()
  }, 15_000)
})

describe('disabled servers (editor.lsp.disabled)', () => {
  it('reports every registered language capable, disabled or not', () => {
    expect(manager.capableLanguageIds()).toEqual(['stub-lang'])
    // A disabled server stays capable so the renderer keeps the file open — it
    // just stops spawning. Re-enabling then has something to reattach.
    manager.setDisabledServerIds(['stub'])
    expect(manager.capableLanguageIds()).toEqual(['stub-lang'])
  })

  it('disposes a server switched off, and reattaches open files when switched back on', async () => {
    manager.notify({ kind: 'didOpen', document: document('alpha beta\n', 1) })
    await running(manager)
    expect(manager.sessionFor(filePath, 'stub-lang')).not.toBeNull()

    // Off: the live session is disposed (a final `stopped`) and the language no
    // longer resolves to a server — no restart involved.
    statuses.length = 0
    manager.setDisabledServerIds(['stub'])
    await awaitStatus(manager, (status) => status.serverId === 'stub' && status.state === 'stopped')
    expect(manager.sessionFor(filePath, 'stub-lang')).toBeNull()

    // On again: the still-open document is replayed to a fresh session.
    statuses.length = 0
    manager.setDisabledServerIds([])
    await running(manager)
    expect(manager.sessionFor(filePath, 'stub-lang')).not.toBeNull()
    expect(methodsIn(await trace(manager))).toContain('textDocument/didOpen')
  }, 15_000)

  it('does nothing when the disabled set is unchanged', async () => {
    manager.notify({ kind: 'didOpen', document: document('alpha beta\n', 1) })
    await running(manager)
    const before = manager.sessionFor(filePath, 'stub-lang')

    statuses.length = 0
    manager.setDisabledServerIds([]) // already empty from construction
    expect(manager.sessionFor(filePath, 'stub-lang')).toBe(before)
    expect(statuses).toEqual([])
  })
})

describe('servers follow the visible space', () => {
  const GRACE_MS = 150
  let released: LspReleasedPayload[]

  beforeEach(() => {
    manager.shutdownAll()
    manager = new LanguageServerManager({
      registry: [stubConfig()],
      resolveProjectRoot: () => root,
      hiddenGraceMs: GRACE_MS
    })
    manager.onStatus((status) => statuses.push(status))
    released = []
    manager.onReleased((payload) => released.push(payload))
  })

  const stopped = (target: LanguageServerManager): Promise<LspServerStatus> =>
    awaitStatus(target, (status) => status.state === 'stopped')
  const pastGrace = (): Promise<void> => new Promise((r) => setTimeout(r, GRACE_MS * 3))

  async function openIn(space: string): Promise<void> {
    manager.setVisibleSpace(space)
    manager.notify({ kind: 'didOpen', document: document('alpha beta\n', 1) })
    await running(manager)
  }

  it('releases a space hidden past the grace, and reattaches its files on show', async () => {
    await openIn('a')

    statuses.length = 0
    manager.setVisibleSpace(null)
    await stopped(manager)
    expect(manager.sessionFor(filePath, 'stub-lang')).toBeNull()
    expect(released).toEqual([
      {
        sessions: [{ serverId: 'stub', root: fs.realpathSync(root), uris: [document('', 1).uri] }]
      }
    ])

    statuses.length = 0
    manager.setVisibleSpace('a')
    await running(manager)
    expect(methodsIn(await trace(manager))).toContain('textDocument/didOpen')
  }, 15_000)

  it('keeps the server through a Hub peek shorter than the grace', async () => {
    await openIn('a')
    const before = manager.sessionFor(filePath, 'stub-lang')

    manager.setVisibleSpace(null)
    manager.setVisibleSpace('a')
    await pastGrace()
    expect(manager.sessionFor(filePath, 'stub-lang')).toBe(before)
    expect(released).toEqual([])
  })

  it('keeps it across a hop to another space and back', async () => {
    await openIn('a')
    const before = manager.sessionFor(filePath, 'stub-lang')

    manager.setVisibleSpace('b')
    manager.setVisibleSpace('a')
    await pastGrace()
    expect(manager.sessionFor(filePath, 'stub-lang')).toBe(before)
  })

  it('keeps a server another live space still has the file open in', async () => {
    await openIn('a')
    manager.setVisibleSpace('b')
    manager.notify({ kind: 'didChange', document: document('alpha beta gamma\n', 2) })
    const before = manager.sessionFor(filePath, 'stub-lang')

    // `a` is hidden past its grace, but `b` is visible and shares the file.
    await pastGrace()
    expect(manager.sessionFor(filePath, 'stub-lang')).toBe(before)
    expect(released).toEqual([])
  })

  it('does not start servers for a released space when the registry rebuilds', async () => {
    await openIn('a')
    manager.setVisibleSpace(null)
    await stopped(manager)

    statuses.length = 0
    manager.rebuildRegistry()
    await pastGrace()
    expect(manager.sessionFor(filePath, 'stub-lang')).toBeNull()
    expect(statuses.filter((status) => status.state === 'starting')).toEqual([])
  })

  it('leaves running servers alone on a rebuild that changes nothing', async () => {
    await openIn('a')
    const before = manager.sessionFor(filePath, 'stub-lang')

    manager.rebuildRegistry()
    expect(manager.sessionFor(filePath, 'stub-lang')).toBe(before)
  })

  it('stops a closed space’s servers at once and forgets its files', async () => {
    await openIn('a')

    statuses.length = 0
    manager.closeSpace('a')
    await stopped(manager)
    expect(manager.sessionFor(filePath, 'stub-lang')).toBeNull()

    // Showing an id that comes back has nothing to replay.
    manager.setVisibleSpace('a')
    await pastGrace()
    expect(manager.sessionFor(filePath, 'stub-lang')).toBeNull()
  })
})

// The same stub, reached over a socket (`--tcp`). The lifecycle inverts for a server we did not
// spawn: `processId: null`, a patient reconnect where a crash would restart, and a disposal that
// lets the peer live.

describe('tcp transport', () => {
  let stub: ChildProcessWithoutNullStreams | null = null
  let tcp: LanguageServerManager | null = null

  /** A momentarily-free port: bind to 0, read the assignment, release it. */
  function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
      const srv = net.createServer()
      srv.on('error', reject)
      srv.listen(0, '127.0.0.1', () => {
        const port = (srv.address() as net.AddressInfo).port
        srv.close(() => resolve(port))
      })
    })
  }

  /** Start the stub listening on `port`, resolving once it announces itself. */
  function startStub(port: number): Promise<ChildProcessWithoutNullStreams> {
    const proc = spawn(process.execPath, [FIXTURE, '--tcp', String(port)])
    return new Promise((resolve, reject) => {
      let seen = ''
      const timer = setTimeout(() => reject(new Error('stub never listened')), 5000)
      const onData = (chunk: Buffer): void => {
        seen += chunk.toString('utf-8')
        if (!/LISTENING \d+/.test(seen)) return
        clearTimeout(timer)
        proc.stdout.off('data', onData)
        resolve(proc)
      }
      proc.stdout.on('data', onData)
      proc.on('exit', () => {
        clearTimeout(timer)
        reject(new Error('stub exited before listening'))
      })
    })
  }

  function tcpManager(port: number): LanguageServerManager {
    const config: LanguageServerConfig = {
      id: 'stub-tcp',
      // Never spawned — present only because the shape requires it.
      command: 'unused',
      args: [],
      transport: { kind: 'tcp', port },
      // A short, fixed cadence keeps the reconnect tests quick without changing
      // the property under test (that it is fixed, not an escalating backoff).
      reconnectIntervalMs: 150,
      languageIds: ['stub-lang'],
      rootMarkers: [ROOT_MARKER],
      initializeTimeoutMs: 10_000
    }
    const next = new LanguageServerManager({ registry: [config], resolveProjectRoot: () => root })
    next.onStatus((status) => statuses.push(status))
    next.onDiagnostics((payload) => diagnostics.push(payload))
    return next
  }

  afterEach(() => {
    tcp?.shutdownAll()
    tcp = null
    stub?.kill('SIGKILL')
    stub = null
  })

  it('connects over TCP and initializes with processId: null', async () => {
    const port = await freePort()
    stub = await startStub(port)
    tcp = tcpManager(port)

    tcp.notify({ kind: 'didOpen', document: document('alpha beta\n', 1) })
    await running(tcp)

    const session = tcp.sessionFor(filePath, 'stub-lang')!
    const entries = (await session.request('kleron/trace', {})) as TraceEntry[]
    const init = entries.find((entry) => entry.method === 'initialize')
    // Not our process — claiming our pid would invite the peer to die with us.
    expect(init?.params.processId).toBeNull()
  }, 15_000)

  it('waits (not restarts) when the peer drops, then reconnects and resyncs', async () => {
    const port = await freePort()
    stub = await startStub(port)
    tcp = tcpManager(port)

    tcp.notify({ kind: 'didOpen', document: document('alpha beta\n', 1) })
    await running(tcp)
    // A later edit the reconnect must replay, not the text it opened with.
    tcp.notify({ kind: 'didChange', document: document('alpha gamma\n', 2) })

    // Drop the peer. A server we do not own going away is `waiting`, never the
    // `failed`/`restarting` a crash of our own child would be.
    statuses.length = 0
    stub.kill('SIGKILL')
    const waiting = await awaitStatus(tcp, (status) => status.state === 'waiting')
    expect(waiting.restarts).toBe(0)
    expect(statuses.some((s) => s.state === 'failed' || s.state === 'restarting')).toBe(false)

    // Bring a fresh peer up on the same port; the patient reconnect finds it.
    statuses.length = 0
    stub = await startStub(port)
    await awaitStatus(tcp, (status) => status.state === 'running', 10_000)

    // The reconnected session replays the open document — at its latest version.
    const session = tcp.sessionFor(filePath, 'stub-lang')!
    const entries = (await session.request('kleron/trace', {})) as TraceEntry[]
    const opens = entries.filter((entry) => entry.method === 'textDocument/didOpen')
    expect(opens).toHaveLength(1)
    expect(opens[0].params.textDocument).toMatchObject({ version: 2, text: 'alpha gamma\n' })
  }, 20_000)

  it('does not give up like a restart would — reconnect is uncapped', async () => {
    const port = await freePort()
    stub = await startStub(port)
    tcp = tcpManager(port)
    tcp.notify({ kind: 'didOpen', document: document('alpha beta\n', 1) })
    await running(tcp)

    // Six drops — past MAX_RESTARTS (5), the point a crashing child would be
    // declared `failed`. A non-owned peer never is: it just keeps waiting.
    for (let i = 0; i < 6; i++) {
      statuses.length = 0
      stub!.kill('SIGKILL')
      await awaitStatus(tcp, (status) => status.state === 'waiting')
      stub = await startStub(port)
      const revived = await awaitStatus(tcp, (status) => status.state === 'running', 10_000)
      // `restarts` is the crash-restart budget; a reconnect never spends it.
      expect(revived.restarts).toBe(0)
    }
    expect(statuses.some((s) => s.state === 'failed')).toBe(false)
  }, 30_000)

  it('names the peer in the waiting status when the config gives it a name', async () => {
    // A closed port is the normal state before the editor is launched, so the message must say
    // what to launch. A bare address only helps someone who already knows what listens there.
    const port = await freePort()
    const config: LanguageServerConfig = {
      id: 'stub-tcp',
      displayName: 'Stub Editor',
      peerLabel: 'the stub editor',
      command: '',
      args: [],
      transport: { kind: 'tcp', host: '127.0.0.1', port },
      reconnectIntervalMs: 150,
      languageIds: ['stub-lang'],
      rootMarkers: [ROOT_MARKER]
    }
    tcp = new LanguageServerManager({ registry: [config], resolveProjectRoot: () => root })
    tcp.onStatus((status) => statuses.push(status))

    // Nothing is listening, which is the point.
    tcp.notify({ kind: 'didOpen', document: document('alpha beta\n', 1) })
    const waiting = await awaitStatus(tcp, (status) => status.state === 'waiting')

    expect(waiting.message).toBe(`Waiting for the stub editor (127.0.0.1:${port})`)
    // The renderer badge reads this instead of keeping its own id → name table,
    // which could never cover a server the user declared themselves.
    expect(waiting.displayName).toBe('Stub Editor')
  }, 15_000)

  it('falls back to the bare address when the config names no peer', async () => {
    const port = await freePort()
    tcp = tcpManager(port)
    tcp.notify({ kind: 'didOpen', document: document('alpha beta\n', 1) })
    const waiting = await awaitStatus(tcp, (status) => status.state === 'waiting')

    expect(waiting.message).toBe(`Waiting for 127.0.0.1:${port}`)
    expect(waiting.displayName).toBeUndefined()
  }, 15_000)

  it('leaves the peer alive when the session is disposed', async () => {
    const port = await freePort()
    stub = await startStub(port)
    tcp = tcpManager(port)

    tcp.notify({ kind: 'didOpen', document: document('alpha beta\n', 1) })
    await running(tcp)

    let exited = false
    stub.on('exit', () => {
      exited = true
    })

    // Disposal closes our socket; a server we do not own must outlive it.
    tcp.shutdownAll()
    tcp = null
    await new Promise((r) => setTimeout(r, 250))
    expect(exited).toBe(false)
    expect(stub.killed).toBe(false)
  }, 15_000)
})

describe('appliesToRoot and optional servers', () => {
  it('skips a server whose appliesToRoot returns false without announcing failure', () => {
    const gated = new LanguageServerManager({
      registry: [
        {
          id: 'framework-gated',
          command: 'missing-bin',
          args: [],
          languageIds: ['stub-lang'],
          rootMarkers: [ROOT_MARKER],
          appliesToRoot: () => false,
          unavailableReason: 'missing-bin was not found'
        }
      ],
      resolveProjectRoot: () => root
    })
    const seen: LspServerStatus[] = []
    gated.onStatus((status) => seen.push(status))

    gated.notify({ kind: 'didOpen', document: document('alpha\n', 1) })
    expect(seen).toHaveLength(1)
    expect(seen[0].state).toBe('unavailable')
    expect(seen[0].serverId).toBe('none')
    gated.shutdownAll()
  })

  it('does not announce failed for an uninstalled optional companion server', () => {
    const companion = new LanguageServerManager({
      registry: [
        {
          id: 'optional-companion',
          command: 'missing-companion',
          args: [],
          languageIds: ['stub-lang'],
          rootMarkers: [ROOT_MARKER],
          optional: true,
          unavailableReason: 'missing-companion was not found'
        }
      ],
      resolveProjectRoot: () => root
    })
    const seen: LspServerStatus[] = []
    companion.onStatus((status) => seen.push(status))

    companion.notify({ kind: 'didOpen', document: document('alpha\n', 1) })
    expect(seen).toEqual([])
    companion.shutdownAll()
  })
})
