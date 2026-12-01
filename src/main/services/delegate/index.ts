// delegate/index.ts — electron-bound wiring for the delegate harness (WS7-1).
//
// This is the injection seam that keeps `./runners` electron-free: it resolves
// the HTTP provider, assembles the tool catalog (`./toolCatalog` — read + confined
// write tools, `bash` behind a setting, plus wiki read/search), builds the tool
// dispatcher, reads files/wiki docs for context preload, and dispatches to the
// right runner by parsed delegate id.
// WS7-2's `DelegateJobService` calls `runDelegate`. See [[delegator-design]] (Q1, Q2).
// Finished jobs go to the route log, whose spend drives the router's budget
// clamp (WS23-9).

import { app } from 'electron'
import { promises as fs } from 'fs'
import { join, resolve } from 'path'
import { isReadableWithinRoot } from '../../util/pathConfinement'
import { ulid } from 'ulid'
import { settingsService } from '../SettingsService'
import { getCurrentProjectPath } from '../projectState'
import { hashProjectPath } from '../ChatDatabase'
import { WikiService, wikiService } from '../WikiService'
import { resolveProvider } from '../../adapters/http-agentic/providers/resolve'
import { providerErrorPayload } from '../../adapters/http-agentic/providerErrors'
import { resolveModelCapabilities } from '../../adapters/http-agentic/capabilities'
import { dispatchToolCall } from '../../adapters/http-agentic/tools/dispatcher'
import type { ToolCall } from '../../adapters/http-agentic/request'
import type { ToolResult } from '../../adapters/http-agentic/tools/dispatcher'
import type { SubagentStep } from '../../../shared/streamEvents'
import {
  BASH_TOOL,
  buildDelegateTools,
  refuseDelegateTool,
  WIKI_READ,
  WIKI_SEARCH
} from './toolCatalog'
import { DEFAULT_DELEGATE_COMMAND_ALLOWLIST, DELEGATE_SHELL_ENV } from './commandPolicy'
import { normalizeCommandAllowlist } from '../../../shared/delegate/commandAllowlist'
import { getAdapter } from '../../../shared/adapters'
import { ollamaKeepAliveValue } from '../../../shared/ollama'
import { adapterBrandOf, answerShellHook, gateShellCommand } from './shellGate'
// Cycle-safe: KleronMcpService → kleron-tools → this module → gateHook →
// KleronMcpService, but each side only touches the other's exports inside
// functions, never at module load.
import { openGateHook, type OpenGateHook } from '../gateHook'
import { parseDelegateId, type DelegateBrand } from './delegateId'
import { agyDelegateSignIn, readAntigravityEnabled } from '../../adapters/antigravity/agyApiAuth'
import { DelegateJobService, type DelegateJobRecord } from './DelegateJobService'
import { buildRouteRow, getBudgetState } from './routeLog'
import { routeLogStore } from './routeLogDb'
import { agentSessionService } from '../AgentSessionService'
import { delegateAvailability, routeDeps } from './roster'
import {
  previewRoute,
  resolveDelegate,
  type DelegateResolution,
  type ResolveDelegateEnv,
  type ResolveDelegateRequest,
  type RoutePreview
} from './router/resolveDelegate'
import type { PreloadManifest, RouteDeps, RouterConfig } from './router/types'
import { routeDelegate, RouteError } from './router/route'
import type { RouteHints, RoutingProfile, Tier } from '../../../shared/delegate/route'
import {
  DEFAULT_ROUTING_PROFILE_ID,
  DELEGATE_BRAND_OF_AGENT,
  TIERS,
  selectRoutingProfile
} from '../../../shared/delegate/route'
import type { FamiliarRouteRequest, FamiliarRouteResult } from '../../familiar/runRoute'
import type { SettingsSchema } from '../../../shared/settings/types'
import type { CatalogModelPricing } from '../../../shared/httpAgentic'
import {
  DELEGATE_DEFAULTS,
  runClaudeDelegate,
  runCodexDelegate,
  runCursorDelegate,
  runKraDelegate,
  runnerLogger,
  resolveOllamaDelegateThink,
  runAgyDelegate,
  requireAnswer,
  type DelegateRunResult,
  type PreloadDoc
} from './runners'

export type { DelegateRunResult } from './runners'
export { DELEGATE_DEFAULTS } from './runners'
export { parseDelegateId, DelegateIdError, DELEGATE_BRANDS } from './delegateId'
export type { DelegateResolution, RoutePreview } from './router/resolveDelegate'
export { ladderStatus, suggestRouterLadder, knownDelegateIds, geminiDelegateModels } from './roster'
export { describeDelegateIds, type KnownDelegateIds, type DelegateModelId } from './modelIds'

/** Everything a caller (WS7-2) supplies to run one delegate job. */
export interface RunDelegateOptions {
  /** Brand-qualified delegate id, e.g. `ollama:qwen3:8b`, `openrouter:x/y` or `claude:haiku`. */
  id: string
  /** The job's id (`DelegateJobService`), written on every diagnostics line. */
  jobId?: string
  prompt: string
  /** Project-relative files preloaded into the delegate's context. */
  files?: string[]
  /** Vault-relative wiki doc names preloaded into the delegate's context. */
  wikiDocs?: string[]
  timeoutSeconds?: number
  /** Project root the delegate reads against (defaults to the active project). */
  cwd?: string
  /** PM root for wiki reads, when it isn't the open project (a bound session, WS31-5). */
  projectRoot?: string
  /** Optional external abort (e.g. the job being cancelled). */
  signal?: AbortSignal
  /**
   * Forwards the delegate's own activity live, as `SubagentStep`s. The KRA runner
   * sends prose, tool calls and results; the CLI runners send tool calls and
   * results read from their output stream; Antigravity sends them from its ACP updates.
   */
  onStep?: (step: SubagentStep) => void
  /**
   * A plain completion with no tools: no shell, no file tools, no marker
   * grammar (Familiar's brief summary, whose input is agent-written text).
   * Claude and Codex lose their tools by flag; Cursor and Antigravity only
   * lose the shell and writes, so pass a scratch `cwd` alongside it.
   */
  toolless?: boolean
  /**
   * File writes granted. Set from `kleron_delegate`'s `needs: ['write']`.
   * Without it every runner is read-only.
   */
  writable?: boolean
  /** Optional task class hint (e.g. 'search', 'read-digest', 'codegen', 'review', 'reasoning'). */
  taskClass?: string
}

// ── Tool wiring (the seam) ───────────────────────────────────────────────────

/** The wiki a delegate reads: a bound session's project, else the open one. */
function delegateWiki(projectRoot?: string): Pick<WikiService, 'read' | 'search'> {
  return projectRoot ? new WikiService(() => projectRoot) : wikiService
}

/** Whether delegates may run shell commands (off by default — a shell escapes the root). */
function delegateAllowBash(): boolean {
  try {
    return settingsService.get('agents.delegator.allowBash') === true
  } catch {
    // settings unreadable: shell stays off (the safe default)
    return false
  }
}

/**
 * The command allowlist in force for this job: the user's
 * `agents.delegator.commandAllowlist`, normalized, or the built-in default when
 * the stored value is unusable. Read per job so a settings change applies to
 * the next delegate without a restart. An empty list is honoured as "allow
 * nothing" — that is a deliberate choice a user can make, not a broken value.
 */
function delegateCommandAllowlist(): readonly string[] {
  try {
    return (
      normalizeCommandAllowlist(settingsService.get('agents.delegator.commandAllowlist')) ??
      DEFAULT_DELEGATE_COMMAND_ALLOWLIST
    )
  } catch {
    // settings unreadable: fall back to the default allowlist
    return DEFAULT_DELEGATE_COMMAND_ALLOWLIST
  }
}

/**
 * Build the tool dispatcher for a delegate run: wiki tools hit `wiki` (the
 * open project's `wikiService` unless the session is bound) directly;
 * everything else routes through the core dispatcher (which rejects unknown
 * tools) after the catalog guard refuses anything the delegate may not
 * call — a small model can name `bash` from its priors even when it was never
 * advertised.
 *
 * Exported for the enforcement test: `./commandPolicy` being correct in
 * isolation proves nothing unless this dispatcher actually consults it before
 * reaching `dispatchToolCall`.
 */
export function makeRunTool(
  cwd: string,
  signal: AbortSignal,
  allowBash: boolean,
  brand: DelegateBrand,
  allowlist: readonly string[] = DEFAULT_DELEGATE_COMMAND_ALLOWLIST,
  wiki: Pick<WikiService, 'read' | 'search'> = wikiService,
  writable = false
): (call: ToolCall) => Promise<ToolResult> {
  return async (call) => {
    const name = call.function.name
    const refusal = refuseDelegateTool(name, allowBash, writable)
    if (refusal) return { content: refusal, isError: true }
    let input: Record<string, unknown>
    try {
      input = call.function.arguments ? JSON.parse(call.function.arguments) : {}
    } catch {
      // surfaced: becomes the tool's error result
      return { content: `Invalid JSON arguments for '${name}'.`, isError: true }
    }
    // `bash` passes the catalog guard only when the setting is on; the command
    // itself still has to clear the policy, because `shell: true` means the
    // string reaches cmd.exe/sh intact (see `./commandPolicy`).
    if (name === BASH_TOOL) {
      const command = String(input.command ?? '')
      // This is the HTTP runner's `in-process` shell gate: the same decision
      // (and `[delegate-policy]` line) the CLI hooks reach.
      const decision = gateShellCommand({ command }, { brand, root: cwd, allowlist })
      if (!decision.allow) return { content: decision.reason, isError: true }
    }
    try {
      if (name === WIKI_READ) {
        return {
          content: JSON.stringify(wiki.read(String(input.name ?? ''))),
          isError: false
        }
      }
      if (name === WIKI_SEARCH) {
        return {
          content: JSON.stringify(wiki.search(String(input.query ?? ''))),
          isError: false
        }
      }
    } catch (err) {
      // surfaced: becomes the tool's error result
      return { content: err instanceof Error ? err.message : String(err), isError: true }
    }
    return dispatchToolCall(name, input, { cwd, signal, env: { ...DELEGATE_SHELL_ENV } })
  }
}

/**
 * Attach the brand's shell gate (`adapter.shellGate`) to one CLI delegate
 * spawn, answered by `answerShellHook` (see `openGateHook`). Null for an
 * `in-process` brand, which gates itself. Throws when the gate cannot be set
 * up, so the caller refuses the run rather than spawning an ungated shell.
 */
async function openShellHook(
  brand: DelegateBrand,
  cwd: string,
  allowlist: readonly string[]
): Promise<OpenGateHook | null> {
  const agent = adapterBrandOf(brand)
  if (!agent) throw new Error(`no adapter declares a shell gate for '${brand}'`)
  const wire = getAdapter(agent).shellGate.wire
  if (wire === 'in-process') return null
  return openGateHook({
    brand: agent,
    scope: 'shell',
    // A delegate hook only ever runs its brand's shell wire.
    answer: (_wire, payload) => answerShellHook(wire, payload, { brand, root: cwd, allowlist }),
    dirName: 'delegate-gate'
  })
}

// ── Context preload assembly ─────────────────────────────────────────────────

/** Resolve a project-relative path and confine it to the cwd (reject escapes). */
function confine(cwd: string, rawPath: string): string | null {
  const abs = resolve(cwd, rawPath)
  // Read-only, so either check will do (see coreTools `resolveInCwd`).
  if (!isReadableWithinRoot(cwd, abs)) return null
  return abs
}

async function buildPreload(
  cwd: string,
  files: string[] | undefined,
  wikiDocs: string[] | undefined,
  wiki: Pick<WikiService, 'read'>
): Promise<PreloadDoc[]> {
  const docs: PreloadDoc[] = []
  for (const rawPath of files ?? []) {
    const abs = confine(cwd, rawPath)
    if (!abs) {
      docs.push({
        label: rawPath,
        content: '(skipped: path escapes the project directory)',
        error: 'is outside the project directory'
      })
      continue
    }
    try {
      docs.push({ label: rawPath, content: await fs.readFile(abs, 'utf8') })
    } catch (err) {
      // surfaced: the reason goes into the doc entry the delegate is shown
      const reason = err instanceof Error ? err.message : String(err)
      docs.push({
        label: rawPath,
        content: `(could not read: ${reason})`,
        error: `could not be read (${reason})`
      })
    }
  }
  for (const name of wikiDocs ?? []) {
    try {
      const doc = wiki.read(name)
      docs.push({
        label: `wiki:${name}`,
        content: doc ? doc.body : '(wiki doc not found)',
        ...(!doc && { error: 'was not found' })
      })
    } catch (err) {
      // surfaced: the reason goes into the doc entry the delegate is shown
      const reason = err instanceof Error ? err.message : String(err)
      docs.push({
        label: `wiki:${name}`,
        content: `(could not read: ${reason})`,
        error: `could not be read (${reason})`
      })
    }
  }
  return docs
}

/** The tool-round limit in force (`agents.delegator.maxIterations`), or the runner default. */
function delegateMaxIterations(): number {
  try {
    const n = settingsService.get('agents.delegator.maxIterations')
    if (typeof n === 'number' && Number.isFinite(n)) return Math.min(50, Math.max(1, Math.round(n)))
  } catch {
    // The default stands.
  }
  return DELEGATE_DEFAULTS.maxIterations
}

// ── Dispatch ─────────────────────────────────────────────────────────────────

/** The Ollama context window for a delegate run (roomy enough for preloaded files). */
/**
 * The job's budget: the `agents.delegator.timeoutMinutes` ceiling, or the
 * caller's `timeoutSeconds` when that is shorter, plus the idle timeout.
 * Unreadable settings fall back to the runner defaults.
 */
function delegateTimeouts(requestedSeconds?: number): {
  timeoutMs: number
  idleTimeoutMs?: number
} {
  let ceilingMs = DELEGATE_DEFAULTS.timeoutMs
  let idleTimeoutMs: number | undefined
  try {
    const minutes = settingsService.get('agents.delegator.timeoutMinutes')
    if (typeof minutes === 'number' && minutes > 0) ceilingMs = minutes * 60_000
    const idle = settingsService.get('agents.delegator.idleTimeoutSeconds')
    if (typeof idle === 'number' && idle >= 0) idleTimeoutMs = idle * 1000
  } catch {
    // Defaults stand.
  }
  const requestedMs = requestedSeconds && requestedSeconds > 0 ? requestedSeconds * 1000 : undefined
  return {
    timeoutMs: requestedMs ? Math.min(requestedMs, ceilingMs) : ceilingMs,
    idleTimeoutMs
  }
}

function delegateNumCtx(): number | undefined {
  try {
    const n = settingsService.get('ollama.numCtx')
    return typeof n === 'number' && n > 0 ? n : undefined
  } catch {
    // settings unreadable: leave num_ctx unset so Ollama uses its own default
    return undefined
  }
}

function delegateKeepAlive(): string | number | undefined {
  try {
    return ollamaKeepAliveValue(settingsService.get('ollama.keepAlive'))
  } catch {
    // settings unreadable: leave keep_alive unset so Ollama uses its own default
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
  // A job refused here never reaches a runner, so its only diagnostics line is this one.
  const fail = (error: string): DelegateRunResult => {
    runnerLogger(
      opts.id.split(':')[0],
      opts.id,
      opts.jobId,
      startedAt
    )('end', {
      ok: false,
      stop: 'setup',
      error
    })
    return {
      success: false,
      text: '',
      model: opts.id,
      durationMs: Date.now() - startedAt,
      error
    }
  }

  let target: ReturnType<typeof parseDelegateId>
  try {
    target = parseDelegateId(opts.id)
  } catch (err) {
    // surfaced: becomes the failed delegate result's error
    return fail(err instanceof Error ? err.message : String(err))
  }

  const cwd = opts.cwd ?? getCurrentProjectPath() ?? process.cwd()
  const { timeoutMs, idleTimeoutMs } = delegateTimeouts(opts.timeoutSeconds)
  const wiki = delegateWiki(opts.projectRoot)
  const preload = await buildPreload(cwd, opts.files, opts.wikiDocs, wiki)
  // A doc the caller asked for and did not get fails the job here: a delegate
  // that starts without it answers from nothing and looks like it succeeded.
  const unloaded = preload.filter((d) => d.error !== undefined)
  if (unloaded.length > 0) {
    return fail(
      `Preload failed: ${unloaded.map((d) => `${d.label} ${d.error}`).join('; ')}. ` +
        'Fix or drop those entries and start the job again. Paths are relative to the project directory.'
    )
  }
  const toolless = opts.toolless === true
  const allowBash = !toolless && delegateAllowBash()
  const writable = !toolless && opts.writable === true
  const commandAllowlist = delegateCommandAllowlist()

  const oneShot = {
    model: target.model,
    jobId: opts.jobId,
    prompt: opts.prompt,
    preload,
    allowBash,
    commandAllowlist,
    writable,
    cwd,
    timeoutMs,
    idleTimeoutMs,
    signal: opts.signal,
    onStep: opts.onStep,
    toolless
  }
  // One-shot CLIs: an empty "success" is failed here so it escalates; the KRA
  // runner applies the same rule itself (with a reason — thinking, tool limit).
  if (target.brand === 'claude' || target.brand === 'codex' || target.brand === 'cursor') {
    // With the shell on, every command goes through the brand's hook; a gate
    // that cannot be attached refuses the run rather than spawn an open shell.
    let hook: OpenGateHook | null = null
    if (allowBash) {
      try {
        hook = await openShellHook(target.brand, cwd, commandAllowlist)
      } catch (err) {
        // surfaced: becomes the failed delegate result's error
        return fail(
          `Refusing to run the ${target.brand} delegate with shell access: its command gate ` +
            `could not be attached (${err instanceof Error ? err.message : String(err)}).`
        )
      }
    }
    const params = { ...oneShot, shellHook: hook ?? undefined }
    try {
      if (target.brand === 'claude') return requireAnswer(await runClaudeDelegate(params))
      if (target.brand === 'codex') return requireAnswer(await runCodexDelegate(params))
      return requireAnswer(
        await runCursorDelegate({
          ...params,
          configDir: join(app.getPath('userData'), 'cursor-delegate')
        })
      )
    } finally {
      await hook?.close()
    }
  }

  if (target.brand === 'antigravity') {
    // The gate in `parseDelegateId` passed, but the opt-in or sign-in may have changed since.
    const signIn = agyDelegateSignIn()
    if (!signIn) {
      return fail(
        readAntigravityEnabled()
          ? 'Gemini delegates need a Gemini API key or Vertex: set one up in Settings → Agent runtimes → Antigravity.'
          : 'Antigravity is turned off, so Gemini delegates are too. Turn on Settings → Agent runtimes → Use Antigravity to use them.'
      )
    }
    return requireAnswer(await runAgyDelegate({ ...oneShot, signIn }))
  }

  // HTTP-agentic brands. A missing key throws here and surfaces as a failed result.
  let provider: ReturnType<typeof resolveProvider>
  try {
    provider = resolveProvider(target.brand)
  } catch (err) {
    // surfaced: becomes the failed delegate result's error
    return fail(providerErrorPayload(target.brand, err).message)
  }
  // Same probe chat runs at session start: a tool-less model is driven through
  // the marker grammar instead of native `tools[]` (probe failure → the floor).
  const { capabilities, thinking, thinkLevels } = await resolveModelCapabilities(
    provider,
    target.brand,
    target.model
  )
  const controller = new AbortController()
  const onAbort = (): void => controller.abort()
  opts.signal?.addEventListener('abort', onAbort, { once: true })
  try {
    return await runKraDelegate({
      provider,
      model: target.model,
      jobId: opts.jobId,
      prompt: opts.prompt,
      preload,
      tools: toolless ? [] : buildDelegateTools(allowBash, commandAllowlist, writable),
      toolless,
      useMarkers: capabilities.usesMarkerFallback,
      maxIterations: delegateMaxIterations(),
      runTool: toolless
        ? async (call) => ({
            content: `Tool '${call.function.name}' is not available: this job has no tools.`,
            isError: true
          })
        : makeRunTool(
            cwd,
            controller.signal,
            allowBash,
            target.brand,
            commandAllowlist,
            wiki,
            writable
          ),
      allowBash,
      writable,
      commandAllowlist,
      numCtx: target.brand === 'ollama' ? delegateNumCtx() : undefined,
      keepAlive: target.brand === 'ollama' ? delegateKeepAlive() : undefined,
      think:
        target.brand === 'ollama'
          ? resolveOllamaDelegateThink(
              { thinking, thinkLevels },
              opts.taskClass ?? (writable ? 'codegen' : 'read-digest')
            )
          : undefined,
      timeoutMs,
      idleTimeoutMs,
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
    // settings unreadable (e.g. before init): use the caller's default
    return fallback
  }
}

/** Smart routing is on (`agents.delegator.router.enabled`). */
export function routerEnabled(): boolean {
  return setting('agents.delegator.router.enabled', false) === true
}

/**
 * The stored routing profile a call names (id or name, any case), else the
 * default one. Throws `RoutingProfileError` for a name that doesn't exist.
 */
export function resolveRoutingProfile(requested?: string | null): {
  id: string
  profile: RoutingProfile
} {
  return selectRoutingProfile(
    setting('agents.delegator.router.profiles', {}),
    setting('agents.delegator.router.activeProfile', DEFAULT_ROUTING_PROFILE_ID),
    requested ?? undefined
  )
}

/**
 * Router settings from the routing profile a call names (`profile`: id or
 * name), else the default profile; null when the router is off. Throws
 * `RoutingProfileError` for a named profile that doesn't exist.
 */
function routerSettings(profile?: string): (RouterConfig & { escalateOnFailure: boolean }) | null {
  if (!routerEnabled()) return null
  const { profile: p } = resolveRoutingProfile(profile)
  return {
    profile: p.name,
    ladder: p.ladder,
    confidenceThreshold: p.confidenceThreshold,
    preferLocal: p.preferLocal,
    peerCap: p.peerCap,
    escalateOnFailure: p.escalateOnFailure,
    minTier: p.minTier
  }
}

/** Names and sizes of the call's preload (never contents), confined like `buildPreload`. */
async function preloadManifest(
  cwd: string,
  files: string[] | undefined,
  wikiDocs: string[] | undefined,
  wiki: Pick<WikiService, 'read'>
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
      const doc = wiki.read(name)
      bytes = doc ? Buffer.byteLength(doc.body, 'utf8') : 0
    } catch {
      // unreadable wiki doc counts as 0 bytes in the manifest; the run reports it when it reads
      bytes = 0
    }
    manifest.wikiDocs.push({ name, bytes })
  }
  return manifest
}

/** The calling conversation's `brand:model`, for the peer cap; undefined = unknown. */
function orchestratorOf(conversationId?: string): string | undefined {
  if (!conversationId) return undefined
  const agent = agentSessionService.getAgent(conversationId)
  if (!agent?.model) return undefined
  return `${DELEGATE_BRAND_OF_AGENT[agent.brand] ?? agent.brand}:${agent.model}`
}

export interface ResolveDelegateModelOptions {
  /** Per-call id; wins over routing and the default. */
  explicit?: string
  prompt: string
  files?: string[]
  wikiDocs?: string[]
  hints?: RouteHints
  /** Routing profile id or name; omitted → the default profile. */
  profile?: string
  /** The calling conversation — its model sets the peer cap. */
  conversationId?: string
  cwd?: string
  /** PM root for sizing wiki preloads, when it isn't the open project. */
  projectRoot?: string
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
  const router = opts.explicit?.trim() ? null : routerSettings(opts.profile)
  return resolveDelegate(
    { explicit: opts.explicit, ...routeRequest(opts, router) },
    resolveEnv(opts, router)
  )
}

/**
 * What the router would pick for a `kleron_delegate` call without `model` —
 * the `kleron_delegate_route` preview tool (WS23-12). Same inputs as a real
 * call, but no job, so no route-log row and no budget spend.
 */
export async function previewDelegateRoute(
  opts: Omit<ResolveDelegateModelOptions, 'explicit'>
): Promise<RoutePreview> {
  const router = routerSettings(opts.profile)
  return previewRoute(routeRequest(opts, router), resolveEnv(opts, router))
}

function routeRequest(
  opts: ResolveDelegateModelOptions,
  router: ReturnType<typeof routerSettings>
): Omit<ResolveDelegateRequest, 'explicit'> {
  return {
    prompt: opts.prompt,
    hints: opts.hints,
    orchestrator: router ? orchestratorOf(opts.conversationId) : undefined,
    overBudget: router ? overBudget(opts.conversationId) : undefined,
    signal: opts.signal
  }
}

function resolveEnv(
  opts: ResolveDelegateModelOptions,
  router: ReturnType<typeof routerSettings>
): ResolveDelegateEnv {
  return {
    defaultDelegate: setting('agents.delegator.defaultDelegate', ''),
    router,
    prepare: async () => ({
      preload: await preloadManifest(
        opts.cwd ?? getCurrentProjectPath() ?? process.cwd(),
        opts.files,
        opts.wikiDocs,
        delegateWiki(opts.projectRoot)
      ),
      deps: await routeDeps(router!.ladder)
    }),
    onRouteFailed: (reasons) =>
      console.warn(`[delegate] router found no model, using the default: ${reasons.join('; ')}`),
    available: delegateAvailability
  }
}

// ── Familiar runs (WS31-27) ──────────────────────────────────────────────────

/**
 * The model a routed Familiar run runs on: the directive's profile ladder,
 * walked by the same router a delegate job uses. The ladder is cut to what
 * `req.refuse` lets run, the local tier is dropped unless the profile opts in
 * (`familiarLocal`), and no peer cap applies, since no agent calls it. Never
 * falls back to the default delegate: that's the run's own fallback agent.
 */
export async function routeFamiliarRun(req: FamiliarRouteRequest): Promise<FamiliarRouteResult> {
  let selected: ReturnType<typeof resolveRoutingProfile>
  try {
    selected = resolveRoutingProfile(req.profile)
  } catch (err) {
    // surfaced: returned to the caller as ok:false with the reason
    return { ok: false, profile: req.profile, reasons: [errorText(err)] }
  }
  const p = selected.profile
  if (!routerEnabled()) return { ok: false, profile: p.name, reasons: ['smart routing is off'] }
  const reasons: string[] = []
  const ladder = p.familiarLocal ? p.ladder : { ...p.ladder, local: [] }
  if (!p.familiarLocal && p.ladder.local.length) {
    reasons.push('local tier off for Familiar runs')
  }
  const refused: string[] = []
  try {
    const base = await routeDeps(ladder)
    const deps: RouteDeps = {
      ...base,
      isRunnable: (id) => {
        if (!base.isRunnable(id)) return false
        const why = req.refuse(id, base.capabilities(id))
        if (why) refused.push(why)
        return !why
      }
    }
    const decision = await routeDelegate(
      {
        prompt: req.prompt,
        preload: { files: [], wikiDocs: [] },
        hints: req.hints,
        config: {
          profile: p.name,
          ladder,
          confidenceThreshold: p.confidenceThreshold,
          preferLocal: p.preferLocal,
          peerCap: false
        }
      },
      deps
    )
    const tierOf = (id: string): Tier => TIERS.find((t) => ladder[t].includes(id)) ?? decision.tier
    return {
      ok: true,
      profile: p.name,
      decision: {
        ...decision,
        reasons: [
          ...reasons,
          ...decision.reasons,
          ...(refused.length ? [`refused for Familiar: ${refused.join('; ')}`] : [])
        ]
      },
      escalation: p.escalateOnFailure
        ? decision.escalationPath.map((model) => ({ model, tier: tierOf(model) }))
        : []
    }
  } catch (err) {
    // surfaced: returned to the caller as ok:false with the reasons
    return {
      ok: false,
      profile: p.name,
      reasons: [
        ...reasons,
        ...(err instanceof RouteError ? err.reasons : [errorText(err)]),
        ...(refused.length ? [`refused for Familiar: ${refused.join('; ')}`] : [])
      ]
    }
  }
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

// ── Route log + budgets (WS23-9) ─────────────────────────────────────────────

/** Why auto-routing should clamp to ≤ cheap, or undefined when within budget. */
function overBudget(conversationId?: string): string | undefined {
  const settings = {
    sessionBudgetUsd: setting('agents.delegator.router.sessionBudgetUsd', 0),
    dailyBudgetUsd: setting('agents.delegator.router.dailyBudgetUsd', 0)
  }
  if (!(settings.sessionBudgetUsd > 0) && !(settings.dailyBudgetUsd > 0)) return undefined
  try {
    return getBudgetState(routeLogStore(), conversationId, settings, Date.now()).overBudget
  } catch (err) {
    console.warn('[delegate] budget check failed, not clamping:', err)
    return undefined
  }
}

/** Catalog pricing for a keyed HTTP delegate id (the catalogs are cached). */
async function catalogPricing(id: string): Promise<CatalogModelPricing | undefined> {
  try {
    const { brand, model } = parseDelegateId(id)
    if (brand !== 'openrouter' && brand !== 'vercel-gateway') return undefined
    const models = await resolveProvider(brand).listModels()
    return models.find((m) => m.id === model)?.pricing
  } catch {
    // no key or catalog for this brand: the run stays unpriced rather than blocking the log write
    return undefined
  }
}

async function recordDelegateJob(record: DelegateJobRecord): Promise<void> {
  const unpriced = record.runs.filter((r) => r.result.costUsd === undefined).map((r) => r.model)
  const prices = new Map(
    await Promise.all(
      [...new Set(unpriced)].map(async (m) => [m, await catalogPricing(m)] as const)
    )
  )
  // The PM root, not the worktree cwd, so a bound job's spend lands on its project.
  const projectPath = record.params.projectRoot ?? record.params.cwd ?? getCurrentProjectPath()
  routeLogStore().insert(
    buildRouteRow(record, {
      id: ulid(),
      projectId: projectPath ? hashProjectPath(projectPath) : null,
      pricing: (m) => prices.get(m)
    })
  )
}

/**
 * The exclusive-resource key for a delegate id: set for a model served by an
 * Ollama on this machine, so those jobs run one at a time (WS2-27). A remote
 * Ollama and every other brand return undefined and keep running in parallel.
 */
function localOllamaKey(id: string): string | undefined {
  try {
    if (parseDelegateId(id).brand !== 'ollama') return undefined
    const url = new URL(settingsService.get('ollama.baseUrl') || 'http://localhost:11434')
    const local = ['localhost', '127.0.0.1', '[::1]', '0.0.0.0'].includes(url.hostname)
    return local ? `ollama-local:${url.port || '11434'}` : undefined
  } catch {
    // unparseable id or malformed base URL: no exclusive-resource key, the job runs unserialised
    return undefined
  }
}

/**
 * The app-wide delegate job registry, wired to the real (electron-bound) runner
 * and the route log. The class itself is electron-free + unit-tested with a fake runner.
 */
export const delegateJobService = new DelegateJobService(
  (opts) => runDelegate(opts),
  (record) =>
    void recordDelegateJob(record).catch((err) =>
      console.warn('[delegate] route log write failed:', err)
    ),
  localOllamaKey
)

export interface HostCompletionOptions {
  /** The detached owner the job runs under (`DETACHED_TASK_OWNER_PREFIX…`): no chat owns it. */
  owner: string
  prompt: string
  /** An empty scratch folder, so a CLI brand that keeps file tools has nothing to read or write. */
  cwd: string
  hints: RouteHints
  timeoutSeconds: number
}

/** A host completion's text, and what ran it. */
export interface HostCompletion {
  text: string
  model: string
  costUsd: number | null
}

/**
 * One tool-less model call the host makes for itself (a summary, a recap),
 * routed by its hints. Null when no model is set up or the job fails: callers
 * fall back to something plain.
 */
export async function hostCompletion(opts: HostCompletionOptions): Promise<HostCompletion | null> {
  const resolved = await resolveDelegateModel({ prompt: opts.prompt, hints: opts.hints }).catch(
    (err) => {
      console.warn('[delegate] no model for a host completion:', err)
      return null
    }
  )
  if (!resolved) return null
  const jobId = delegateJobService.start({
    conversationId: opts.owner,
    emit: () => {},
    model: resolved.id,
    prompt: opts.prompt,
    timeoutSeconds: opts.timeoutSeconds,
    cwd: opts.cwd,
    toolless: true,
    source: resolved.source,
    ...(resolved.route && { route: resolved.route }),
    ...(resolved.escalation && { escalation: resolved.escalation })
  })
  // Past the job's own wall clock, so an escalation has time to finish.
  const result = await delegateJobService.await(opts.owner, jobId, opts.timeoutSeconds * 2 + 30)
  if (!result?.success || !result.text.trim()) {
    if (result?.error) console.warn('[delegate] a host completion failed:', result.error)
    return null
  }
  return { text: result.text, model: result.model, costUsd: result.costUsd ?? null }
}
