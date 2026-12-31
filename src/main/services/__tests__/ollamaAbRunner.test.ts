import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { exportAbRun, listAbRuns, readAbRun, runOllamaAbTest, saveAbRun } from '../ollamaAbRunner'

const tempDirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kleron-ab-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  vi.unstubAllGlobals()
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

function stubFetch(chunks: unknown[], status = 200): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      const encoder = new TextEncoder()
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) {
            controller.enqueue(encoder.encode(`${JSON.stringify(chunk)}\n`))
          }
          controller.close()
        }
      })
      return new Response(stream, { status, headers: { 'Content-Type': 'application/x-ndjson' } })
    })
  )
}

const stopChunks = [
  { message: { content: 'The main file is ' }, done: false },
  { message: { content: 'src/main.rs' }, done: false },
  {
    message: { content: '' },
    done: true,
    done_reason: 'stop',
    prompt_eval_count: 12345,
    prompt_eval_cached_count: 8000,
    eval_count: 42,
    total_duration: 2_000_000_000,
    load_duration: 100_000_000,
    prompt_eval_duration: 500_000_000,
    eval_duration: 1_400_000_000
  }
]

const baseOpts = {
  baseUrl: 'http://localhost:11434',
  factsFor: async () => ({ contextLength: 262144, thinking: true }),
  now: () => '2026-12-19T00:00:00.000Z',
  id: 'test-run-1'
}

describe('runOllamaAbTest', () => {
  it('captures stats, tok/s, peak context and a pass verdict from terminal chunk', async () => {
    stubFetch(stopChunks)
    const record = await runOllamaAbTest({
      ...baseOpts,
      cells: [{ model: 'm1', numCtx: 32768 }],
      tasks: [{ id: 't1', prompt: 'where is main?', expectText: 'main.rs' }]
    })
    expect(record.id).toBe('test-run-1')
    const [r] = record.results
    expect(r.verdict).toBe('pass')
    expect(r.output).toContain('src/main.rs')
    expect(r.promptEvalCount).toBe(12345)
    expect(r.evalCount).toBe(42)
    expect(r.promptEvalCachedCount).toBe(8000)
    expect(r.peakContextTokens).toBe(12345)
    expect(r.doneReason).toBe('stop')
    expect(r.genTps).toBeCloseTo(30, 5)
    expect(r.promptTps).toBeCloseTo(24690, 3)
  })

  it('marks cap hits capped and keeps going after an HTTP error cell', async () => {
    stubFetch([
      { message: { content: 'thinking…' }, done: false },
      {
        message: { content: '' },
        done: true,
        done_reason: 'length',
        prompt_eval_count: 10,
        eval_count: 5
      }
    ])
    const record = await runOllamaAbTest({
      ...baseOpts,
      cells: [{ model: 'm1' }, { model: 'm2' }],
      tasks: [{ id: 't1', prompt: 'x' }]
    })
    expect(record.results).toHaveLength(2)
    expect(record.results[0].verdict).toBe('capped')

    stubFetch([], 404)
    const failing = await runOllamaAbTest({
      ...baseOpts,
      cells: [{ model: 'gone' }, { model: 'm1' }],
      tasks: [{ id: 't1', prompt: 'x' }]
    })
    expect(failing.results[0].verdict).toBe('error')
    expect(failing.results[0].error).toMatch(/HTTP 404/)
    expect(failing.results[1].verdict).toBe('error')
  })

  it('enforces cell/task caps and non-empty inputs', async () => {
    await expect(
      runOllamaAbTest({ ...baseOpts, cells: [], tasks: [{ id: 't', prompt: 'x' }] })
    ).rejects.toThrow(/at least one cell/)
    await expect(
      runOllamaAbTest({
        ...baseOpts,
        cells: Array.from({ length: 13 }, (_, i) => ({ model: `m${i}` })),
        tasks: [{ id: 't', prompt: 'x' }]
      })
    ).rejects.toThrow(/capped at 12 cells/)
  })

  it('assigns blind labels and stores the reveal map', async () => {
    stubFetch(stopChunks)
    const record = await runOllamaAbTest({
      ...baseOpts,
      cells: [{ model: 'm1' }, { model: 'm2' }, { model: 'm3' }],
      tasks: [{ id: 't1', prompt: 'x' }],
      blind: true
    })
    expect(record.blind).toBe(true)
    expect(record.blindMap).toBeDefined()
    const labels = record.results.map((r) => r.label)
    expect([...labels].sort()).toEqual(['A', 'B', 'C'])
    for (const r of record.results) expect(record.blindMap![r.label!]).toBe(r.cellIndex)
  })

  it('stops between cells when aborted and flags the record', async () => {
    stubFetch(stopChunks)
    const controller = new AbortController()
    const record = await runOllamaAbTest({
      ...baseOpts,
      cells: [{ model: 'm1' }, { model: 'm2' }],
      tasks: [{ id: 't1', prompt: 'x' }],
      signal: controller.signal,
      onProgress: () => controller.abort()
    })
    expect(record.aborted).toBe(true)
    expect(record.results).toHaveLength(1)
  })

  it('passes a tool declaration when expectTool is set and passes on matching tool call', async () => {
    const fetchMock = vi.fn<(_url: string, _init?: RequestInit) => Promise<Response>>(async () => {
      const encoder = new TextEncoder()
      const chunks = [
        {
          message: {
            content: '',
            tool_calls: [
              { id: 'call_1', function: { name: 'read_file', arguments: { path: 'a' } } }
            ]
          },
          done: false
        },
        { message: { content: '' }, done: true, done_reason: 'stop', eval_count: 8 }
      ]
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) {
            controller.enqueue(encoder.encode(`${JSON.stringify(chunk)}\n`))
          }
          controller.close()
        }
      })
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'application/x-ndjson' }
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    const record = await runOllamaAbTest({
      ...baseOpts,
      cells: [{ model: 'm1' }],
      tasks: [{ id: 't1', prompt: 'read a', expectTool: 'read_file' }]
    })
    const sent = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body ?? '{}')) as {
      tools?: Array<{ function: { name: string } }>
    }
    expect(sent.tools?.[0]?.function.name).toBe('read_file')
    expect(record.results[0].verdict).toBe('pass')
    expect(record.results[0].toolCalls).toEqual(['read_file'])
  })
})

describe('A/B results store', () => {
  it('saves, lists, reads and exports a run; refuses overwrite without the flag', async () => {
    stubFetch(stopChunks)
    const dir = await tempDir()
    const pmRoot = await tempDir()
    const record = await runOllamaAbTest({
      ...baseOpts,
      cells: [{ model: 'm1' }],
      tasks: [{ id: 't1', prompt: 'x' }]
    })
    await saveAbRun(record, dir)

    const listed = await listAbRuns(dir)
    expect(listed).toEqual([
      { id: 'test-run-1', createdAt: '2026-12-19T00:00:00.000Z', cells: 1, tasks: 1, results: 1 }
    ])
    expect((await readAbRun('test-run-1', dir))?.id).toBe('test-run-1')
    expect(await readAbRun('../escape', dir)).toBeNull()

    const exported = await exportAbRun('test-run-1', pmRoot, { dir })
    expect(exported.path).toBe('.kleron/hwfit/test-run-1.json')
    const onDisk = JSON.parse(
      await readFile(path.join(pmRoot, '.kleron', 'hwfit', 'test-run-1.json'), 'utf8')
    ) as { id: string }
    expect(onDisk.id).toBe('test-run-1')

    await expect(exportAbRun('test-run-1', pmRoot, { dir })).rejects.toThrow(/already exists/)
    await expect(exportAbRun('test-run-1', pmRoot, { dir, overwrite: true })).resolves.toBeDefined()
  })

  it('lists empty when the store directory does not exist yet', async () => {
    const dir = path.join(await tempDir(), 'never-created')
    expect(await listAbRuns(dir)).toEqual([])
  })
})
