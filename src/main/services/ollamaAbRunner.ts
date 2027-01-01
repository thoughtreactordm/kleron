// ollamaAbRunner - sequential provider-path A/B runs and the app-data result store.
import { promises as fs } from 'node:fs'
import * as path from 'node:path'
import { OllamaProvider } from '../adapters/http-agentic/providers/ollama'
import { streamOnce } from '../adapters/http-agentic/loop'
import type { ChatMessage } from '../adapters/http-agentic/request'
import {
  resolveOllamaRuntime,
  type OllamaModelFacts,
  type OllamaRuntimeOverride
} from '../../shared/ollamaRuntime'
import { createReportBudget, truncateWithFlag } from '../../shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'
import { atomicWriteFile } from '../util/atomicWrite'
import { assertModelLoadable, modelToolsAllowed } from './ollamaPolicy'
import {
  AB_DEFAULT_NUM_PREDICT,
  AB_DEFAULT_TIMEOUT_MS,
  AB_MAX_CELLS,
  AB_MAX_TASKS,
  AB_OUTPUT_STORE_CHARS,
  assignBlindLabels,
  verdictAbResult,
  type AbCellSpec,
  type AbResult,
  type AbRunRecord,
  type AbRunSummary,
  type AbTaskSpec
} from '../../shared/ollamaHwfit'

export interface AbRunOptions {
  baseUrl: string
  cells: AbCellSpec[]
  tasks: AbTaskSpec[]

  profiles?: unknown

  factsFor: (model: string) => Promise<OllamaModelFacts>
  assertUsable?: (model: string) => void
  signal?: AbortSignal
  timeoutMs?: number
  numPredict?: number
  blind?: boolean
  onProgress?: (p: { cellIndex: number; taskId: string; done: boolean }) => void

  now?: () => string

  id?: string
}

const cellFailureBudget = createReportBudget(10, 60_000)

function combineSignals(signals: Array<AbortSignal | undefined>): AbortSignal | undefined {
  const live = signals.filter((s): s is AbortSignal => !!s)
  if (live.length === 0) return undefined
  if (live.length === 1) return live[0]
  return AbortSignal.any(live)
}

async function runCellTask(
  provider: OllamaProvider,
  opts: AbRunOptions,
  cell: AbCellSpec,
  cellIndex: number,
  task: AbTaskSpec,
  label: string | undefined,
  cellPeak: { value: number }
): Promise<AbResult> {
  const startedAt = Date.now()
  const base: AbResult = {
    cellIndex,
    ...(label && { label }),
    taskId: task.id,
    model: cell.model,
    ...(cell.numCtx !== undefined && { numCtx: cell.numCtx }),
    verdict: 'error',
    wallMs: 0,
    toolCalls: [],
    output: '',
    outputTruncated: false
  }
  try {
    if (opts.signal?.aborted) throw new Error('aborted')
    const facts = await opts.factsFor(cell.model)
    const override: OllamaRuntimeOverride = {
      ...(cell.numCtx !== undefined && { numCtx: cell.numCtx }),
      ...(cell.think && cell.think !== 'default' && { think: cell.think }),
      numPredict: opts.numPredict ?? AB_DEFAULT_NUM_PREDICT
    }
    const runtime = resolveOllamaRuntime(
      cell.model,
      'delegate',
      opts.profiles ?? {},
      { numCtx: cell.numCtx },
      facts,
      override
    )
    const messages: ChatMessage[] = [
      ...(task.system ? [{ role: 'system' as const, content: task.system }] : []),
      { role: 'user', content: task.prompt }
    ]
    const tools = task.expectTool
      ? [
          {
            type: 'function' as const,
            function: {
              name: task.expectTool,
              description: `Tool ${task.expectTool} for A/B tool-call verification.`,
              parameters: {
                type: 'object',
                properties: { path: { type: 'string' }, query: { type: 'string' } }
              }
            }
          }
        ]
      : undefined
    const body = provider.buildBody({
      model: cell.model,
      messages,
      ...(tools && { tools }),
      ollamaRuntime: runtime
    })
    const timeout = AbortSignal.timeout(opts.timeoutMs ?? AB_DEFAULT_TIMEOUT_MS)
    const signal = combineSignals([opts.signal, timeout]) ?? timeout
    const once = await streamOnce(provider, body, signal, { text: () => {}, usage: () => {} })
    const content = once.text
    const toolCalls = once.toolCalls.map((t) => t.function.name)
    const usage = once.usage

    const promptEvalCount = usage?.inputTokens
    if (promptEvalCount !== undefined) {
      cellPeak.value = Math.max(cellPeak.value, promptEvalCount)
    }
    const promptEvalMs = usage?.timing?.promptEvalMs
    const evalMs = usage?.timing?.evalMs
    const stored = truncateWithFlag(content, AB_OUTPUT_STORE_CHARS)
    return {
      ...base,
      verdict: verdictAbResult({
        content,
        doneReason: usage?.doneReason,
        toolCalls,
        expectTool: task.expectTool,
        expectText: task.expectText
      }),
      wallMs: Date.now() - startedAt,
      ...(usage?.timing?.loadMs !== undefined && { loadMs: usage.timing.loadMs }),
      ...(promptEvalMs !== undefined && { promptEvalMs }),
      ...(evalMs !== undefined && { evalMs }),
      ...(promptEvalCount !== undefined && { promptEvalCount }),
      ...(usage?.outputTokens !== undefined && { evalCount: usage.outputTokens }),
      ...(usage?.cachedInputTokens !== undefined && {
        promptEvalCachedCount: usage.cachedInputTokens
      }),
      ...(promptEvalCount !== undefined &&
        promptEvalMs !== undefined &&
        promptEvalMs > 0 && { promptTps: promptEvalCount / (promptEvalMs / 1000) }),
      ...(usage?.outputTokens !== undefined &&
        evalMs !== undefined &&
        evalMs > 0 && { genTps: usage.outputTokens / (evalMs / 1000) }),
      ...(cellPeak.value > 0 && { peakContextTokens: cellPeak.value }),
      ...(usage?.doneReason && { doneReason: usage.doneReason }),
      toolCalls,
      output: stored.text,
      outputTruncated: stored.truncated
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (cellFailureBudget(Date.now())) {
      recordDiagnostic({
        src: 'main',
        level: 'warn',
        tag: 'ollama:ab',
        msg: 'A/B cell failed',
        data: { model: cell.model, taskId: task.id, error: message }
      })
    }
    return {
      ...base,
      verdict: 'error',
      error: message,
      wallMs: Date.now() - startedAt,
      ...(cellPeak.value > 0 && { peakContextTokens: cellPeak.value })
    }
  }
}

export async function runOllamaAbTest(opts: AbRunOptions): Promise<AbRunRecord> {
  if (opts.cells.length === 0) throw new Error('A/B run needs at least one cell')
  if (opts.tasks.length === 0) throw new Error('A/B run needs at least one task')
  if (opts.cells.length > AB_MAX_CELLS) throw new Error(`A/B run capped at ${AB_MAX_CELLS} cells`)
  if (opts.tasks.length > AB_MAX_TASKS) throw new Error(`A/B run capped at ${AB_MAX_TASKS} tasks`)

  const now = opts.now ?? (() => new Date().toISOString())
  const createdAt = now()
  const runId = opts.id ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const blind = opts.blind === true
  const { labels, map } = blind
    ? assignBlindLabels(opts.cells.length)
    : { labels: opts.cells.map(() => undefined) as Array<string | undefined>, map: undefined }
  const provider = new OllamaProvider(opts.baseUrl, {
    assertUsable: opts.assertUsable ?? assertModelLoadable,
    toolsAllowed: modelToolsAllowed
  })
  const results: AbResult[] = []
  let aborted = false

  for (let cellIndex = 0; cellIndex < opts.cells.length; cellIndex++) {
    const cellPeak = { value: 0 }
    for (const task of opts.tasks) {
      if (opts.signal?.aborted) {
        aborted = true
        break
      }
      const result = await runCellTask(
        provider,
        opts,
        opts.cells[cellIndex],
        cellIndex,
        task,
        labels[cellIndex],
        cellPeak
      )
      results.push(result)
      opts.onProgress?.({ cellIndex, taskId: task.id, done: true })
    }
    if (aborted) break
  }

  return {
    id: runId,
    createdAt,
    blind,
    ...(blind && map && { blindMap: map }),
    cells: opts.cells,
    tasks: opts.tasks,
    results,
    ...(aborted && { aborted: true })
  }
}

async function defaultAbStoreDir(): Promise<string> {
  const { app } = await import('electron')
  return path.join(app.getPath('userData'), 'ollama-hwfit', 'ab-runs')
}

const RUN_ID_RE = /^[A-Za-z0-9-]+$/

export async function saveAbRun(record: AbRunRecord, dir?: string): Promise<string> {
  const storeDir = dir ?? (await defaultAbStoreDir())
  const file = path.join(storeDir, `${record.id}.json`)
  await atomicWriteFile(file, JSON.stringify(record, null, 2))
  return file
}

export async function listAbRuns(dir?: string): Promise<AbRunSummary[]> {
  const storeDir = dir ?? (await defaultAbStoreDir())
  let names: string[] = []
  try {
    names = await fs.readdir(storeDir)
  } catch {
    return []
  }
  const summaries: AbRunSummary[] = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    try {
      const raw = await fs.readFile(path.join(storeDir, name), 'utf8')
      const record = JSON.parse(raw) as AbRunRecord
      summaries.push({
        id: record.id,
        createdAt: record.createdAt,
        cells: record.cells.length,
        tasks: record.tasks.length,
        results: record.results.length
      })
    } catch {
      continue
    }
  }
  return summaries.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function readAbRun(runId: string, dir?: string): Promise<AbRunRecord | null> {
  if (!RUN_ID_RE.test(runId)) return null
  const storeDir = dir ?? (await defaultAbStoreDir())
  try {
    const raw = await fs.readFile(path.join(storeDir, `${runId}.json`), 'utf8')
    return JSON.parse(raw) as AbRunRecord
  } catch {
    return null
  }
}

export async function exportAbRun(
  runId: string,
  pmRoot: string,
  opts: { overwrite?: boolean; dir?: string } = {}
): Promise<{ path: string }> {
  if (!RUN_ID_RE.test(runId)) throw new Error(`Invalid run id: ${runId}`)
  const record = await readAbRun(runId, opts.dir)
  if (!record) throw new Error(`A/B run not found: ${runId}`)
  const target = path.join(pmRoot, '.kleron', 'hwfit', `${runId}.json`)
  if (!opts.overwrite) {
    try {
      await fs.access(target)
      throw new Error(
        `Export already exists: .kleron/hwfit/${runId}.json (pass overwrite to replace)`
      )
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
  }
  await atomicWriteFile(target, JSON.stringify(record, null, 2))
  return { path: `.kleron/hwfit/${runId}.json` }
}
