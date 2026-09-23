// delegate/index.ts — electron-bound wiring for the delegate harness (WS7-1).
//
// This is the injection seam that keeps `./runners` electron-free: it resolves
// the HTTP provider, assembles the tool catalog (`./toolCatalog` — read + confined
// write tools, `bash` behind a setting, plus wiki read/search), builds the tool
// dispatcher, reads files/wiki docs for context preload, and dispatches to the
// right runner by parsed delegate id.
// WS7-2's `DelegateJobService` calls `runDelegate`. See [[delegator-design]] (Q1, Q2).

import { app } from 'electron'
import { promises as fs } from 'fs'
import { isAbsolute, join, relative, resolve, sep } from 'path'
import { settingsService } from '../SettingsService'
import { getCurrentProjectPath } from '../projectState'
import { wikiService } from '../WikiService'
import { resolveProvider } from '../../adapters/http-agentic/providers/resolve'
import { providerErrorPayload } from '../../adapters/http-agentic/providerErrors'
import { resolveCapabilities } from '../../adapters/http-agentic/capabilities'
import { dispatchToolCall } from '../../adapters/http-agentic/tools/dispatcher'
import type { ToolCall } from '../../adapters/http-agentic/request'
import type { ToolResult } from '../../adapters/http-agentic/tools/dispatcher'
import type { SubagentStep } from '../../../shared/streamEvents'
import { buildDelegateTools, refuseDelegateTool, WIKI_READ, WIKI_SEARCH } from './toolCatalog'
import { parseDelegateId, type DelegateBrand } from './delegateId'
import { DelegateJobService } from './DelegateJobService'
import { ollamaService } from '../OllamaService'
import { agentSessionService } from '../AgentSessionService'
import { getDecisionService } from '../decision'
import { resolveDelegate, type DelegateResolution } from './router/resolveDelegate'
import type { ModelCapabilities, PreloadManifest, RouteDeps, RouterConfig } from './router/types'
import type { RouteHints, TierLadder } from '../../../shared/delegate/route'
import { DEFAULT_ROUTER_CONFIDENCE_THRESHOLD, TIERS } from '../../../shared/delegate/route'
import type { CatalogModelInfo } from '../../../shared/httpAgentic'
import type { AgentBrand } from '../../../shared/adapters/types'
import type { SettingsSchema } from '../../../shared/settings/types'
import {
  runClaudeDelegate,
  runCodexDelegate,
  runCursorDelegate,
  runKraDelegate,
  runAntigravityDelegate,
  type DelegateRunResult,
  type PreloadDoc
} from './runners'

export type { DelegateRunResult } from './runners'
export { DELEGATE_DEFAULTS } from './runners'
export { parseDelegateId, DelegateIdError, DELEGATE_BRANDS } from './delegateId'
export type { DelegateResolution } from './router/resolveDelegate'

/** Everything a caller (WS7-2) supplies to run one delegate job. */
export interface RunDelegateOptions {
  /** Brand-qualified delegate id, e.g. `ollama:qwen3:8b`, `openrouter:x/y` or `claude:haiku`. */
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
  /**
   * Forwards the delegate's own activity live, as `SubagentStep`s. Only the KRA
   * runner can supply these: `runClaudeDelegate` is a one-shot `claude -p`
   * invocation and `runAntigravityDelegate` consumes a cascade it does not
   * narrate per-step, so both stay silent here and their cards show prompt and
   * result only.
   */
  onStep?: (step: SubagentStep) => void
}

// ── Tool wiring (the seam) ───────────────────────────────────────────────────

/** Whether delegates may run shell commands (off by default — a shell escapes the root). */
function delegateAllowBash(): boolean {
  try {
    return settingsService.get('agents.delegator.allowBash') === true
  } catch {
    return false
  }
}

/**
 * Build the tool dispatcher for a delegate run: wiki tools hit `wikiService`
 * directly; everything else routes through the core dispatcher (which rejects
 * unknown tools) after the catalog guard refuses anything the delegate may not
 * call — a small model can name `bash` from its priors even when it was never
 * advertised.
 */
function makeRunTool(
  cwd: string,
  signal: AbortSignal,
  allowBash: boolean
): (call: ToolCall) => Promise<ToolResult> {
  return async (call) => {
    const name = call.function.name
    const refusal = refuseDelegateTool(name, allowBash)
    if (refusal) return { content: refusal, isError: true }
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
 * Resolves the brand-qualified id, assembles the tool catalog + preloaded
 * context, and dispatches to the Claude, Codex, Cursor, Antigravity, or KRA (HTTP) runner.
 * Never throws — an invalid id or provider error becomes a `{ success: false, error }`.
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
  const allowBash = delegateAllowBash()

  const oneShot = {
    model: target.model,
    prompt: opts.prompt,
    preload,
    allowBash,
    cwd,
    timeoutMs,
    signal: opts.signal
  }
  if (target.brand === 'claude') {
    return runClaudeDelegate(oneShot)
  } else if (target.brand === 'codex') {
    return runCodexDelegate(oneShot)
  } else if (target.brand === 'cursor') {
    return runCursorDelegate({
      ...oneShot,
      configDir: join(app.getPath('userData'), 'cursor-delegate')
    })
  } else if (target.brand === 'antigravity') {
    return runAntigravityDelegate({
      model: target.model,
      prompt: opts.prompt,
      preload,
      allowBash,
      cwd,
      timeoutMs,
      signal: opts.signal
    })
  }

  // HTTP-agentic brands. A missing key throws here and surfaces as a failed result.
  let provider: ReturnType<typeof resolveProvider>
  try {
    provider = resolveProvider(target.brand)
  } catch (err) {
    return fail(providerErrorPayload(target.brand, err).message)
  }
  // Same probe chat runs at session start: a tool-less model is driven through
  // the marker grammar instead of native `tools[]` (probe failure → the floor).
  const capabilities = await resolveCapabilities(provider, target.brand, target.model)
  const controller = new AbortController()
  const onAbort = (): void => controller.abort()
  opts.signal?.addEventListener('abort', onAbort, { once: true })
  try {
    return await runKraDelegate({
      provider,
      model: target.model,
      prompt: opts.prompt,
      preload,
      tools: buildDelegateTools(allowBash),
      useMarkers: capabilities.usesMarkerFallback,
      runTool: makeRunTool(cwd, controller.signal, allowBash),
      allowBash,
      numCtx: target.brand === 'ollama' ? delegateNumCtx() : undefined,
      timeoutMs,
      signal: opts.signal,
      onStep: opts.onStep
    })
  } finally {
    opts.signal?.removeEventListener('abort', onAbort)
  }
}

// ── Model resolution (router wiring, WS23-8) ─────────────────────────────────

function setting<K extends keyof SettingsSchema>(
  key: K,
  fallback: SettingsSchema[K]
): SettingsSchema[K] {
  try {
    return settingsService.get(key) ?? fallback
  } catch {
    return fallback
  }
}

/** Router settings, or null when the router is off. */
function routerSettings(): (RouterConfig & { escalateOnFailure: boolean }) | null {
  if (setting('agents.delegator.router.enabled', false) !== true) return null
  const raw: Partial<TierLadder> = setting('agents.delegator.router.ladder', {
    local: [],
    cheap: [],
    standard: [],
    strong: []
  })
  const ladder = Object.fromEntries(
    TIERS.map((t) => [
      t,
      Array.isArray(raw[t]) ? raw[t].filter((id) => typeof id === 'string') : []
    ])
  ) as TierLadder
  return {
    ladder,
    confidenceThreshold: setting(
      'agents.delegator.router.confidenceThreshold',
      DEFAULT_ROUTER_CONFIDENCE_THRESHOLD
    ),
    preferLocal: setting('agents.delegator.router.preferLocal', true),
    peerCap: setting('agents.delegator.router.peerCap', true),
    escalateOnFailure: setting('agents.delegator.router.escalateOnFailure', true)
  }
}

/** Names and sizes of the call's preload (never contents), confined like `buildPreload`. */
async function preloadManifest(
  cwd: string,
  files?: string[],
  wikiDocs?: string[]
): Promise<PreloadManifest> {
  const manifest: PreloadManifest = { files: [], wikiDocs: [] }
  for (const path of files ?? []) {
    const abs = confine(cwd, path)
    const bytes = abs
      ? await fs.stat(abs).then(
          (st) => st.size,
          () => 0
        )
      : 0
    manifest.files.push({ path, bytes })
  }
  for (const name of wikiDocs ?? []) {
    let bytes = 0
    try {
      const doc = wikiService.read(name)
      bytes = doc ? Buffer.byteLength(doc.body, 'utf8') : 0
    } catch {
      bytes = 0
    }
    manifest.wikiDocs.push({ name, bytes })
  }
  return manifest
}

/**
 * Eligibility and capabilities for the ladder's models, from the lists Kleron
 * already keeps: CLI brands always have a runner; HTTP brands need a key and,
 * once their (cached) catalog loads, a listed model; Ollama models must be
 * installed. Only the brands the ladder names are looked up.
 */
async function routeDeps(ladder: TierLadder): Promise<RouteDeps> {
  const byBrand = new Map<DelegateBrand, Set<string>>()
  for (const id of TIERS.flatMap((t) => ladder[t])) {
    try {
      const { brand, model } = parseDelegateId(id)
      byBrand.set(brand, (byBrand.get(brand) ?? new Set()).add(model))
    } catch {
      // The router reports structurally invalid entries itself.
    }
  }

  const runnable = new Set<string>()
  const caps = new Map<string, ModelCapabilities>()
  await Promise.all(
    [...byBrand].map(async ([brand, models]) => {
      if (brand === 'ollama') {
        const installed = new Set(
          await ollamaService.listModels().then(
            (ms) => ms.map((m) => m.name),
            () => []
          )
        )
        for (const model of models) {
          if (!installed.has(model)) continue
          runnable.add(`ollama:${model}`)
          const probe = await ollamaService.probeModel(model)
          caps.set(`ollama:${model}`, { tools: probe.tools, contextLength: probe.contextLength })
        }
        return
      }
      if (brand === 'openrouter' || brand === 'vercel-gateway') {
        let catalog: CatalogModelInfo[] | null
        try {
          const provider = resolveProvider(brand) // throws without a key
          catalog = await provider.listModels().catch(() => null)
        } catch {
          return
        }
        for (const model of models) {
          const info = catalog?.find((m) => m.id === model)
          if (catalog && !info) continue
          runnable.add(`${brand}:${model}`)
          if (info) {
            caps.set(`${brand}:${model}`, {
              tools: info.tools,
              vision: info.vision,
              contextLength: info.contextLength
            })
          }
        }
        return
      }
      // claude / codex / cursor / antigravity: a one-shot CLI runner exists.
      for (const model of models) runnable.add(`${brand}:${model}`)
    })
  )

  return {
    decisions: getDecisionService(),
    isRunnable: (id) => runnable.has(id),
    capabilities: (id) => caps.get(id)
  }
}

/** Session brands whose delegate id prefix differs. */
const DELEGATE_BRAND_OF: Partial<Record<AgentBrand, DelegateBrand>> = { openai: 'codex' }

/** The calling conversation's `brand:model`, for the peer cap; undefined = unknown. */
function orchestratorOf(conversationId?: string): string | undefined {
  if (!conversationId) return undefined
  const agent = agentSessionService.getAgent(conversationId)
  if (!agent?.model) return undefined
  return `${DELEGATE_BRAND_OF[agent.brand] ?? agent.brand}:${agent.model}`
}

export interface ResolveDelegateModelOptions {
  /** Per-call id; wins over routing and the default. */
  explicit?: string
  prompt: string
  files?: string[]
  wikiDocs?: string[]
  hints?: RouteHints
  /** The calling conversation — its model sets the peer cap. */
  conversationId?: string
  cwd?: string
  signal?: AbortSignal
}

/**
 * Resolve the delegate for a call: an explicit per-call id wins; with the
 * router off, `agents.delegator.defaultDelegate`; with it on, the router's
 * pick, falling back to the default when routing yields nothing. Null → the
 * caller's "not configured" error. Throws `DelegateIdError` on a malformed id.
 * See [[delegator-design]] (Q6) and [[jev-decision-model-integration]].
 */
export async function resolveDelegateModel(
  opts: ResolveDelegateModelOptions
): Promise<DelegateResolution | null> {
  const router = opts.explicit?.trim() ? null : routerSettings()
  return resolveDelegate(
    {
      explicit: opts.explicit,
      prompt: opts.prompt,
      hints: opts.hints,
      orchestrator: router ? orchestratorOf(opts.conversationId) : undefined,
      signal: opts.signal
    },
    {
      defaultDelegate: setting('agents.delegator.defaultDelegate', ''),
      router,
      prepare: async () => ({
        preload: await preloadManifest(
          opts.cwd ?? getCurrentProjectPath() ?? process.cwd(),
          opts.files,
          opts.wikiDocs
        ),
        deps: await routeDeps(router!.ladder)
      }),
      onRouteFailed: (reasons) =>
        console.warn(`[delegate] router found no model, using the default: ${reasons.join('; ')}`)
    }
  )
}

/**
 * The app-wide delegate job registry, wired to the real (electron-bound) runner.
 * The class itself is electron-free + unit-tested with a fake runner.
 */
export const delegateJobService = new DelegateJobService((opts) => runDelegate(opts))
