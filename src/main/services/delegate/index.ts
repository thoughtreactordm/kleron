// delegate/index.ts — electron-bound wiring for the delegate harness (WS7-1).
//
// This is the injection seam that keeps `./runners` electron-free: it resolves
// the HTTP provider, assembles the READ-ONLY tool catalog (core non-mutating
// tools + wiki read/search), builds the tool dispatcher, reads files/wiki docs
// for context preload, and dispatches to the right runner by parsed delegate id.
// WS7-2's `DelegateJobService` calls `runDelegate`. See [[delegator-design]] (Q1, Q2).

import { promises as fs } from 'fs'
import { isAbsolute, relative, resolve, sep } from 'path'
import { settingsService } from '../SettingsService'
import { getCurrentProjectPath } from '../projectState'
import { wikiService } from '../WikiService'
import { resolveProvider } from '../../adapters/http-agentic/providers/resolve'
import { CORE_TOOLS } from '../../adapters/http-agentic/tools/coreTools'
import { dispatchToolCall } from '../../adapters/http-agentic/tools/dispatcher'
import type { ToolCall, ToolDefinition } from '../../adapters/http-agentic/request'
import type { ToolResult } from '../../adapters/http-agentic/tools/dispatcher'
import { parseDelegateId } from './delegateId'
import { DelegateJobService } from './DelegateJobService'
import {
  runClaudeDelegate,
  runKraDelegate,
  type DelegateRunResult,
  type PreloadDoc
} from './runners'

export type { DelegateRunResult } from './runners'
export { DELEGATE_DEFAULTS } from './runners'
export { parseDelegateId, DelegateIdError, DELEGATE_BRANDS } from './delegateId'

/** Everything a caller (WS7-2) supplies to run one delegate job. */
export interface RunDelegateOptions {
  /** Brand-qualified delegate id, e.g. `ollama:qwen3:8b` or `claude:haiku`. */
  id: string
  prompt: string
  /** Project-relative files preloaded into the delegate's context. */
  files?: string[]
  /** Vault-relative wiki doc names preloaded into the delegate's context. */
  wikiDocs?: string[]
  timeoutSeconds?: number
  /** Project root the delegate reads against (defaults to the active project). */
  cwd?: string
  /** Optional external abort (e.g. the job being cancelled). */
  signal?: AbortSignal
}

// ── Read-only tool wiring (the seam) ─────────────────────────────────────────

/** Delegate-private wiki tool names (read-only; not the kleron MCP registry). */
const WIKI_READ = 'wiki_read'
const WIKI_SEARCH = 'wiki_search'

/**
 * The read-only tool catalog advertised to a KRA delegate: every non-mutating
 * core tool (read_file, list_dir, grep) plus wiki read/search. Filtering on
 * `!mutating` is self-maintaining — a future mutating core tool never leaks in.
 */
function buildReadOnlyTools(): ToolDefinition[] {
  const tools: ToolDefinition[] = CORE_TOOLS.filter((t) => !t.mutating).map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.parameters }
  }))
  tools.push(
    {
      type: 'function',
      function: {
        name: WIKI_READ,
        description:
          'Read a single wiki document from the `.kleron/wiki/` vault by its vault-relative ' +
          'name (without the `.md` extension). Returns null when not found.',
        parameters: {
          type: 'object',
          properties: { name: { type: 'string', description: 'Vault-relative document name' } },
          required: ['name']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: WIKI_SEARCH,
        description:
          'Search wiki documents and board cards by title and content. Returns scored results.',
        parameters: {
          type: 'object',
          properties: { query: { type: 'string', description: 'Search query' } },
          required: ['query']
        }
      }
    }
  )
  return tools
}

/**
 * Build the tool dispatcher for a delegate run: wiki tools hit `wikiService`
 * directly; everything else routes through the core dispatcher (which rejects
 * unknown tools). Read-only tools don't spawn long work, so the fast, bounded
 * `grep`/`read` calls run to completion regardless of the internal timeout.
 */
function makeRunTool(cwd: string, signal: AbortSignal): (call: ToolCall) => Promise<ToolResult> {
  return async (call) => {
    const name = call.function.name
    let input: Record<string, unknown>
    try {
      input = call.function.arguments ? JSON.parse(call.function.arguments) : {}
    } catch {
      return { content: `Invalid JSON arguments for '${name}'.`, isError: true }
    }
    try {
      if (name === WIKI_READ) {
        return {
          content: JSON.stringify(wikiService.read(String(input.name ?? ''))),
          isError: false
        }
      }
      if (name === WIKI_SEARCH) {
        return {
          content: JSON.stringify(wikiService.search(String(input.query ?? ''))),
          isError: false
        }
      }
    } catch (err) {
      return { content: err instanceof Error ? err.message : String(err), isError: true }
    }
    return dispatchToolCall(name, input, { cwd, signal })
  }
}

// ── Context preload assembly ─────────────────────────────────────────────────

/** Resolve a project-relative path and confine it to the cwd (reject escapes). */
function confine(cwd: string, rawPath: string): string | null {
  const abs = resolve(cwd, rawPath)
  const rel = relative(cwd, abs)
  if (rel.startsWith('..' + sep) || rel === '..' || isAbsolute(rel)) return null
  return abs
}

async function buildPreload(
  cwd: string,
  files?: string[],
  wikiDocs?: string[]
): Promise<PreloadDoc[]> {
  const docs: PreloadDoc[] = []
  for (const rawPath of files ?? []) {
    const abs = confine(cwd, rawPath)
    if (!abs) {
      docs.push({ label: rawPath, content: '(skipped: path escapes the project directory)' })
      continue
    }
    try {
      docs.push({ label: rawPath, content: await fs.readFile(abs, 'utf8') })
    } catch (err) {
      docs.push({
        label: rawPath,
        content: `(could not read: ${err instanceof Error ? err.message : String(err)})`
      })
    }
  }
  for (const name of wikiDocs ?? []) {
    try {
      const doc = wikiService.read(name)
      docs.push({ label: `wiki:${name}`, content: doc ? doc.body : '(wiki doc not found)' })
    } catch (err) {
      docs.push({
        label: `wiki:${name}`,
        content: `(could not read: ${err instanceof Error ? err.message : String(err)})`
      })
    }
  }
  return docs
}

// ── Dispatch ─────────────────────────────────────────────────────────────────

/** The Ollama context window for a delegate run (roomy enough for preloaded files). */
function delegateNumCtx(): number | undefined {
  try {
    const n = settingsService.get('ollama.numCtx')
    return typeof n === 'number' && n > 0 ? n : undefined
  } catch {
    return undefined
  }
}

/**
 * Run one bounded delegate job end-to-end and return its structured result.
 * Resolves the brand-qualified id, assembles read-only tools + preloaded
 * context, and dispatches to the KRA or Claude runner. Never throws — an invalid
 * id or provider error becomes a `{ success: false, error }`.
 */
export async function runDelegate(opts: RunDelegateOptions): Promise<DelegateRunResult> {
  const startedAt = Date.now()
  const fail = (error: string): DelegateRunResult => ({
    success: false,
    text: '',
    model: opts.id,
    durationMs: Date.now() - startedAt,
    error
  })

  let target: ReturnType<typeof parseDelegateId>
  try {
    target = parseDelegateId(opts.id)
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err))
  }

  const cwd = opts.cwd ?? getCurrentProjectPath() ?? process.cwd()
  const timeoutMs = opts.timeoutSeconds ? opts.timeoutSeconds * 1000 : undefined
  const preload = await buildPreload(cwd, opts.files, opts.wikiDocs)

  if (target.brand === 'claude') {
    return runClaudeDelegate({
      model: target.model,
      prompt: opts.prompt,
      preload,
      timeoutMs,
      signal: opts.signal
    })
  }

  // ollama (the only wired HTTP brand today; OpenRouter/Kimi throw here until
  // their WS2 adapters land — the error is surfaced as a failed result).
  let provider: ReturnType<typeof resolveProvider>
  try {
    provider = resolveProvider(target.brand)
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err))
  }
  const controller = new AbortController()
  const onAbort = (): void => controller.abort()
  opts.signal?.addEventListener('abort', onAbort, { once: true })
  try {
    return await runKraDelegate({
      provider,
      model: target.model,
      prompt: opts.prompt,
      preload,
      tools: buildReadOnlyTools(),
      runTool: makeRunTool(cwd, controller.signal),
      numCtx: delegateNumCtx(),
      timeoutMs,
      signal: opts.signal
    })
  } finally {
    opts.signal?.removeEventListener('abort', onAbort)
  }
}

/**
 * Resolve the delegate model for a call: an explicit per-call id wins, else the
 * configured `agents.delegator.defaultDelegate`, else null (the tool then returns
 * a helpful "not configured" error). The chosen id is validated structurally —
 * `parseDelegateId` throws `DelegateIdError` on a malformed/unknown-brand id,
 * which the caller surfaces. Availability validation (installed models) is the
 * settings UI's job (WS7-3). See [[delegator-design]] (Q6).
 */
export function resolveDelegateModel(explicit?: string): string | null {
  let configured = ''
  try {
    configured = (settingsService.get('agents.delegator.defaultDelegate') as string) ?? ''
  } catch {
    configured = ''
  }
  const candidate = (explicit?.trim() || configured.trim()) ?? ''
  if (!candidate) return null
  parseDelegateId(candidate) // throws DelegateIdError on a malformed/unknown id
  return candidate
}

/**
 * The app-wide delegate job registry, wired to the real (electron-bound) runner.
 * The class itself is electron-free + unit-tested with a fake runner.
 */
export const delegateJobService = new DelegateJobService((opts) => runDelegate(opts))
