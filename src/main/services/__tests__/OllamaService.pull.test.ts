import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const hoisted = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  recordDiagnostic: vi.fn()
}))

vi.mock('../SettingsService', () => ({
  settingsService: { get: (key: string): unknown => hoisted.settings[key] }
}))
vi.mock('../../platform/process', () => ({ spawn: vi.fn(), execFile: vi.fn() }))
vi.mock('../../platform', () => ({ resolveLoginShellPATH: (): undefined => undefined }))
vi.mock('../../diagnostics/record', () => ({ recordDiagnostic: hoisted.recordDiagnostic }))
vi.mock('../../diagnostics/record', () => ({ recordDiagnostic: hoisted.recordDiagnostic }))
vi.mock('../../security/auditLog', () => ({ appendAudit: vi.fn(), auditDecision: vi.fn() }))
vi.mock('../ollamaDisk', () => ({
  ollamaDiskFreeBytes: async (): Promise<number> => 500 * 1024 ** 3
}))

import { ollamaLedger } from '../OllamaLedgerService'
import { ollamaService } from '../OllamaService'
import { issueVersionOverride, redeemVersionOverride } from '../ollamaPullGate'

interface Tag {
  name: string
  size: number
  digest: string
}

const NEW: Tag = { name: 'new:1b', size: 100, digest: 'd1' }
const LINES = [
  { status: 'pulling manifest' },
  { status: 'pulling', digest: 'l1', total: 100, completed: 100 },
  { status: 'success' }
]

let urls: string[]
let dir: string

/** A stub daemon. `after` is what it lists once a pull has started. */
function serve(
  opts: { version?: string; before?: Tag[]; after?: Tag[]; lines?: unknown[]; hang?: boolean } = {}
): void {
  const answer = (url: string, signal?: AbortSignal | null): Response => {
    if (url.endsWith('/api/version')) return Response.json({ version: opts.version ?? '0.40.0' })
    if (url.endsWith('/api/tags')) {
      return Response.json({ models: pulls() ? (opts.after ?? [NEW]) : (opts.before ?? []) })
    }
    if (url.endsWith('/api/show')) {
      return Response.json({ template: '{{ .Prompt }}', capabilities: ['tools'] })
    }
    if (url.endsWith('/api/generate')) return Response.json({ response: 'hi' })
    if (!url.endsWith('/api/pull')) return new Response('not found', { status: 404 })
    if (!opts.hang) {
      const lines = (opts.lines ?? LINES).map((l) => `${JSON.stringify(l)}\n`)
      return new Response(lines.join(''))
    }
    const stopped = new DOMException('stopped', 'AbortError')
    return new Response(
      new ReadableStream({
        start: (c) => signal?.addEventListener('abort', () => c.error(stopped))
      })
    )
  }
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const response = answer(String(input), init?.signal)
    urls.push(String(input))
    return response
  })
}

const calls = (route: string): number => urls.filter((u) => u.endsWith(route)).length
const pulls = (): number => calls('/api/pull')
const pull = (model: string): Promise<void> => ollamaService.pullModel(model, () => undefined)
const pullWith = (model: string, overrideToken = ''): Promise<void> =>
  ollamaService.pullModel(model, () => undefined, 'user', { overrideToken })
const LOCAL = 'http://localhost:11434'

beforeEach(() => {
  hoisted.settings = { 'ollama.enabled': true, 'ollama.baseUrl': 'http://localhost:11434' }
  urls = []
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pull-'))
  ollamaLedger.open(dir, () => String(hoisted.settings['ollama.baseUrl']))
  serve()
})

afterEach(() => {
  vi.unstubAllGlobals()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('ollamaService.pullModel', () => {
  it.each(['--insecure', '../x', 'https://evil.example/x'])(
    'refuses %s without any request',
    async (name) => {
      await expect(pull(name)).rejects.toMatchObject({ decision: { code: 'INVALID_NAME' } })
      expect(urls).toEqual([])
    }
  )

  it('makes no request while local models are off', async () => {
    hoisted.settings['ollama.enabled'] = false
    await expect(pull('new:1b')).rejects.toThrow()
    expect(urls).toEqual([])
  })

  it('quarantines a new model: no loading, no tools', async () => {
    await pull('new:1b')
    expect(ollamaLedger.get('new:1b')).toMatchObject({ trust: 'quarantined', digest: 'd1' })
    await expect(ollamaService.generate('hi', 'new:1b')).rejects.toMatchObject({
      decision: { code: 'QUARANTINED' }
    })
    expect(calls('/api/generate')).toBe(0)
    expect((await ollamaService.probeModel('new:1b')).tools).toBe(false)
  })

  it.each(['new:1b:local', 'ollama.com/library/new:1b', 'x://registry.ollama.ai/library/new:1b'])(
    'keeps a quarantined model from loading as %s',
    async (alias) => {
      await pull('new:1b')
      await expect(ollamaService.generate('hi', alias)).rejects.toMatchObject({
        decision: { code: 'QUARANTINED' }
      })
      expect(calls('/api/generate')).toBe(0)
    }
  )

  it('keeps a quarantined model from loading by its digest', async () => {
    const digest = 'ab12'.repeat(16)
    serve({ after: [{ ...NEW, digest }] })
    await pull('new:1b')
    await expect(ollamaService.generate('hi', `sha256:${digest}`)).rejects.toMatchObject({
      decision: { code: 'QUARANTINED' }
    })
  })

  it('quarantines what a name with :local fetches, which Ollama lists as :latest', async () => {
    serve({ after: [{ name: 'someone/new:latest', size: 100, digest: 'd1' }] })
    await pull('someone/new:local')
    await ollamaService.listModels()
    expect(ollamaLedger.get('someone/new:latest')).toMatchObject({ trust: 'quarantined' })
    await expect(ollamaService.generate('hi', 'someone/new:latest')).rejects.toMatchObject({
      decision: { code: 'QUARANTINED' }
    })
  })

  it('refuses an old daemon before downloading', async () => {
    serve({ version: '0.34.0' })
    await expect(pull('new:1b')).rejects.toMatchObject({ decision: { code: 'DAEMON_TOO_OLD' } })
    expect(pulls()).toBe(0)
  })

  it('a one-fetch user override downloads on an old daemon, still quarantined', async () => {
    serve({ version: '0.34.0' })
    const { overrideToken } = await ollamaService.previewPull('new:1b')
    expect(overrideToken).toBeTypeOf('string')
    await pullWith('new:1b', overrideToken)
    expect(pulls()).toBe(1)
    expect(ollamaLedger.get('new:1b')).toMatchObject({ trust: 'quarantined' })
    await expect(pullWith('new:1b', overrideToken)).rejects.toThrow('run out')
    expect(pulls()).toBe(1)
  })

  it.each([
    ['made up', (): string => 'made-up'],
    ['for another model', (): string => issueVersionOverride('other:1b', LOCAL)],
    ['for another server', (): string => issueVersionOverride('new:1b', 'http://10.0.0.2:11434')],
    ['too old', (): string => issueVersionOverride('new:1b', LOCAL, Date.now() - 6 * 60_000)]
  ])('refuses a go-ahead that is %s', async (_name, token) => {
    serve({ version: '0.34.0' })
    await expect(pullWith('new:1b', token())).rejects.toThrow('run out')
    expect(pulls()).toBe(0)
  })

  it('a go-ahead spent on the wrong model cannot be used again', () => {
    const token = issueVersionOverride('new:1b', LOCAL)
    expect(redeemVersionOverride(token, 'other:1b', LOCAL)).toBe(false)
    expect(redeemVersionOverride(token, 'new:1b', LOCAL)).toBe(false)
  })

  it('offers no go-ahead when nothing is wrong, or when more than the version is', async () => {
    expect((await ollamaService.previewPull('new:1b')).overrideToken).toBeUndefined()
    serve({ version: '0.34.0' })
    hoisted.settings['ollama.diskBudgetMiB'] = 1
    const preview = await ollamaService.previewPull('qwen3-coder:30b')
    expect(preview.decision.code).toBe('DAEMON_TOO_OLD')
    expect(preview.overrideToken).toBeUndefined()
  })

  it('checks and records on the server the pull started on', async () => {
    serve({ hang: true })
    const stopped = pull('new:1b').catch((err: Error) => err.name)
    await vi.waitFor(() => expect(pulls()).toBe(1))
    hoisted.settings['ollama.baseUrl'] = 'http://192.168.1.5:11434'
    ollamaService.abortPull('new:1b')
    expect(await stopped).toBe('AbortError')
    expect(urls.filter((u) => u.startsWith('http://192.168.1.5'))).toEqual([])
    expect(ollamaLedger.get('new:1b', LOCAL)?.trust).toBe('quarantined')
    expect(ollamaLedger.get('new:1b')).toBeUndefined()
  })

  it('asks the server the pull started on for its version', async () => {
    const pulled = pull('new:1b')
    hoisted.settings['ollama.baseUrl'] = 'http://192.168.1.5:11434'
    await pulled
    expect(urls.filter((u) => !u.startsWith(LOCAL))).toEqual([])
  })

  it('an override that turned out not to be needed changes nothing', async () => {
    await pullWith('new:1b', issueVersionOverride('new:1b', LOCAL))
    const notes = ollamaLedger.get('new:1b')?.notes ?? []
    expect(notes.join(' ')).not.toContain('version check')
  })

  it('an agent-origin override is refused on an old daemon', async () => {
    serve({ version: '0.34.0' })
    const overrideToken = issueVersionOverride('new:1b', LOCAL)
    await expect(
      ollamaService.pullModel('new:1b', () => undefined, 'agent', { overrideToken })
    ).rejects.toMatchObject({ decision: { code: 'DAEMON_TOO_OLD' } })
    expect(pulls()).toBe(0)
  })

  it('refuses a model of known size that is over budget before downloading', async () => {
    hoisted.settings['ollama.diskBudgetMiB'] = 1
    await expect(pull('qwen3-coder:30b')).rejects.toMatchObject({
      decision: { code: 'OVER_BUDGET' }
    })
    expect(pulls()).toBe(0)
  })

  it('stops a download of unknown size once it passes the budget', async () => {
    hoisted.settings['ollama.diskBudgetMiB'] = 1
    const total = 5 * 1024 ** 2
    serve({ after: [], lines: [{ status: 'pulling', digest: 'l1', total }, ...LINES] })
    await expect(pull('new:1b')).rejects.toMatchObject({ decision: { code: 'OVER_BUDGET' } })
    expect(ollamaLedger.get('new:1b')).toBeUndefined()
  })

  it.each([
    ['ends early', [{ status: 'pulling' }], /before the download finished/],
    ['reports an error', [{ error: 'boom' }], /boom/]
  ])('fails when the stream %s, and forgets a model that never arrived', async (_n, lines, msg) => {
    serve({ after: [], lines })
    await expect(pull('new:1b')).rejects.toThrow(msg)
    expect(ollamaLedger.get('new:1b')).toBeUndefined()
  })

  it('keeps a model quarantined when its download failed but it is there', async () => {
    serve({ lines: [{ error: 'boom' }] })
    await expect(pull('new:1b')).rejects.toThrow('boom')
    expect(ollamaLedger.get('new:1b')?.trust).toBe('quarantined')
  })

  it('quarantines a model that Ollama finishes after its download was stopped', async () => {
    serve({ hang: true, after: [] })
    const stopped = pull('new:1b').catch(() => undefined)
    await vi.waitFor(() => expect(pulls()).toBe(1))
    ollamaService.abortPull('new:1b')
    await stopped
    expect(ollamaLedger.get('new:1b')).toBeUndefined()
    const refusal = { decision: { code: 'QUARANTINED' } }
    await expect(ollamaService.generate('hi', 'new:1b')).rejects.toMatchObject(refusal)

    serve({ before: [NEW], after: [NEW] })
    await ollamaService.listModels()
    expect(ollamaLedger.get('new:1b')).toMatchObject({ trust: 'quarantined', digest: 'd1' })
    expect(ollamaLedger.isManaged('new:1b')).toBe(true)
    await expect(ollamaService.generate('hi', 'new:1b')).rejects.toMatchObject(refusal)
  })

  it('refuses a second pull of the same name and can still stop the first', async () => {
    serve({ after: [], hang: true })
    const first = pull('new:1b').catch((err: Error) => err.name)
    await vi.waitFor(() => expect(pulls()).toBe(1))
    await expect(pull('new:1b')).rejects.toThrow('already downloading')
    ollamaService.abortPull('new:1b')
    expect(await first).toBe('AbortError')
  })

  it('leaves a model from before Kleron alone when updating it', async () => {
    serve({ before: [{ ...NEW, digest: 'd0' }] })
    await pull('new:1b')
    expect(pulls()).toBe(1)
    await ollamaService.listModels()
    expect(ollamaLedger.get('new:1b')).toBeUndefined()
    await expect(ollamaService.generate('hi', 'new:1b')).resolves.toBe('hi')
  })

  it('previews without downloading or recording anything', async () => {
    const preview = await ollamaService.previewPull('new:1b')
    expect(preview.decision.effect).toBe('allow')
    expect(pulls()).toBe(0)
    expect(fs.readdirSync(dir)).toEqual([])
  })
})

describe('ollamaService.listModels', () => {
  it('stops running a model that changed outside Kleron until it is reviewed', async () => {
    serve({ before: [NEW] })
    await ollamaService.listModels()
    await expect(ollamaService.generate('hi', 'new:1b')).resolves.toBe('hi')
    serve({ before: [{ ...NEW, digest: 'd2' }] })
    await ollamaService.listModels()
    await expect(ollamaService.generate('hi', 'new:1b')).rejects.toMatchObject({
      decision: { code: 'QUARANTINED' }
    })
  })
})
