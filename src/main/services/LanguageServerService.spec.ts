import fs from 'fs'
import os from 'os'
import path from 'path'
import { pathToFileURL } from 'url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { LspDiagnosticsPayload, LspServerStatus, LspTextDocument } from '@shared/lsp'
import { LanguageServerManager } from './LanguageServerService'
import type { LanguageServerConfig } from './lsp/serverRegistry'

/**
 * These drive a *real* child process speaking the *real* base protocol
 * (`lsp/__fixtures__/stubLanguageServer.cjs`). Mocking `child_process` would
 * have verified the mock; the whole point of this file is the parts that only
 * exist because there is a pipe and a process — framing across chunk
 * boundaries, request correlation, crash restart, resync.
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

afterEach(() => {
  manager.shutdownAll()
  fs.rmSync(root, { recursive: true, force: true })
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
      fs.rmSync(otherRoot, { recursive: true, force: true })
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
    expect(diagnostics).toEqual([{ uri: doc.uri, diagnostics: [] }])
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
    const revived = await awaitStatus(
      manager,
      (status) => status.state === 'running' && status.restarts === 0,
      15_000
    )
    expect(revived.capabilities?.hover).toBe(true)

    const entries = await trace(manager)
    const opens = entries.filter((entry) => entry.method === 'textDocument/didOpen')
    expect(opens).toHaveLength(1)
    // The *latest* text is replayed, not the text the file was opened with.
    expect(opens[0].params.textDocument).toMatchObject({ version: 2, text: 'alpha gamma\n' })
  }, 20_000)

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
