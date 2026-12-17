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
import { secretsReady } from '../secretsHost'
import {
  getCurrentProjectPath,
  getVisibleSpaceId,
  spaceIdForPmRoot,
  spacesOwningRoot
} from '../projectState'
import { widgetBackendManager } from '../widgets/WidgetBackendManager'
import { CURSOR_MCP_URL_ENV } from '../../../shared/adapters/cursor'
import type { KleronMcpEndpoint, WidgetMcpEndpoint } from '../../../shared/adapters/types'
import type { SpaceId } from '../../../shared/spaces'
import { widgetIdFromMcpServerName, widgetMcpAttribution } from '../../../shared/widgets'
import type { ToolDefinition } from '../../adapters/http-agentic/request'
import { hashProjectPath } from '../ChatDatabase'
import { WikiService, wikiService } from '../WikiService'
import { ollamaRuntimeFor } from '../ollamaRuntime'
import type { OllamaRuntimeOverride } from '@shared/ollamaRuntime'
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
import { openGateHook, type OpenGateHook } from '../gateHook'
import { parseDelegateId, type DelegateBrand } from './delegateId'
import { agyDelegateSignIn, readAntigravityEnabled } from '../../adapters/antigravity/agyApiAuth'
import {
  DelegateJobService,
  type DelegateDecisionFn,
  type DelegateJobRecord
} from './DelegateJobService'
import { buildRouteRow, getBudgetState } from './routeLog'
import { routeLogStore } from './routeLogDb'
import { delegateAvailability, routeDeps } from './roster'
import {
  previewRoute,
  resolveDelegate,
  type DelegateResolution,
  type ResolveDelegateEnv,
  type ResolveDelegateRequest,
  type RoutePreview
} from './router/resolveDelegate'
import type { PreloadManifest, RouterConfig } from './router/types'
import type { RouteHints, RoutingProfile } from '../../../shared/delegate/route'
import type { AgentBrand } from '../../../shared/adapters/types'
import {
  DEFAULT_ROUTING_PROFILE_ID,
  DELEGATE_BRAND_OF_AGENT,
  selectRoutingProfile
} from '../../../shared/delegate/route'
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
export {
  cheapestDelegateModel,
  ladderStatus,
  suggestRouterLadder,
  knownDelegateIds,
  geminiDelegateModels
} from './roster'
export { describeDelegateIds, type KnownDelegateIds, type DelegateModelId } from './modelIds'

/** Everything a caller (WS7-2) supplies to run one delegate job. */
export interface RunDelegateOptions {
  /** Brand-qualified delegate id, e.g. `ollama:qwen3:8b`, `openrouter:x/y` or `claude:haiku`. */
  id: string
  /** The job's id (`DelegateJobService`), written on every diagnostics line. */
  jobId?: string
  /** Parent conversation id for approval-gated companion widget MCP tools. */
  conversationId?: string
  /** Parent conversation approval gate for companion widget MCP tools (WS55-7). */
  requestDecision?: DelegateDecisionFn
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
  /** Force shell/bash tools off even when `agents.delegator.allowBash` is enabled. */
  disallowBash?: boolean
  /** Optional task class hint (e.g. 'search', 'read-digest', 'codegen', 'review', 'reasoning'). */
  taskClass?: string
  /**
   * Per-job Ollama runtime from `kleron_delegate`'s `runtime`, already normalized. Applied above
   * the model's profile; ignored on other brands.
   */
  runtime?: OllamaRuntimeOverride
  /** Steering clauses for the system prompt (the steering engine's plan). */
  steeringClauses?: readonly string[]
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
          content: JSON.stringify(await wiki.read(String(input.name ?? ''))),
          isError: false
        }
      }
      if (name === WIKI_SEARCH) {
        return {
          content: JSON.stringify(await wiki.search(String(input.query ?? ''))),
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
      const doc = await wiki.read(name)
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

/** Resolve the owning space id for scoping project-local widget MCP servers in a delegate. */
function resolveDelegateSpaceId(projectRoot?: string, cwd?: string): SpaceId | null {
  if (projectRoot) {
    const byPm = spaceIdForPmRoot(projectRoot)
    if (byPm) return byPm
  }
  if (cwd) {
    const byPm = spaceIdForPmRoot(cwd)
    if (byPm) return byPm
    const owning = spacesOwningRoot(cwd).spaceIds
    if (owning.length > 0) return owning[0]
  }
  return getVisibleSpaceId()
}

function delegateMcpEnabled(): boolean {
  try {
    return settingsService.get('agents.mcp.enabled') !== false
  } catch {
    // settings unreadable in early boot/tests: default off for safety
    return false
  }
}

interface DelegateWidgetMcpAttachment {
  mcpArgs?: string[]
  mcpEnv?: Record<string, string>
  mcpAllowedTools?: string[]
  acpMcpServers?: Array<{ type: 'http'; name: string; url: string; headers: [] }>
  close(): Promise<void>
}

/** Late-bound seam into `kleronMcpService.issueWidgetDelegateSession` (breaks delegate ↔ KleronMcpService cycle). */
export type WidgetDelegateSessionOpener = (opts: {
  conversationId: string
  brand: AgentBrand
  spaceId: SpaceId | null
  requestDecision: (req: {
    toolName: string
    toolInput: Record<string, unknown>
    message: string
  }) => Promise<{ requestId: string; behavior: 'allow' | 'deny'; message?: string }>
  wantsConfigFile?: boolean
}) => Promise<{
  endpoint: KleronMcpEndpoint
  widgetServers: WidgetMcpEndpoint[]
  revoke(): void
} | null>

let widgetDelegateSessionOpener: WidgetDelegateSessionOpener | null = null

export function registerWidgetDelegateSessionOpener(opener: WidgetDelegateSessionOpener): void {
  widgetDelegateSessionOpener = opener
}

/**
 * Attach scoped, approval-gated companion widget MCP servers to an eligible
 * CLI or Antigravity delegate (WS55-7). Best-effort: a bridge error never
 * blocks the delegate run itself.
 */
async function attachDelegateWidgetMcp(opts: {
  brand: 'claude' | 'codex' | 'cursor' | 'antigravity'
  conversationId: string
  spaceId: SpaceId | null
  requestDecision: DelegateDecisionFn
}): Promise<DelegateWidgetMcpAttachment | null> {
  if (!widgetDelegateSessionOpener) return null
  const adapterBrand: AgentBrand = opts.brand === 'codex' ? 'openai' : opts.brand
  let session: Awaited<ReturnType<WidgetDelegateSessionOpener>>
  try {
    session = await widgetDelegateSessionOpener({
      conversationId: opts.conversationId,
      brand: adapterBrand,
      spaceId: opts.spaceId,
      requestDecision: async (req) => {
        const res = await opts.requestDecision(req)
        return { requestId: '', behavior: res.behavior, message: res.message }
      },
      wantsConfigFile: opts.brand === 'claude'
    })
  } catch (err) {
    console.warn('[widget-backend] failed to attach companion MCP to delegate', {
      brand: opts.brand,
      spaceId: opts.spaceId,
      error: err instanceof Error ? err.message : String(err)
    })
    return null
  }
  if (!session) return null

  const { endpoint, widgetServers, revoke } = session

  if (opts.brand === 'claude') {
    return {
      mcpArgs: endpoint.configFilePath ? ['--mcp-config', endpoint.configFilePath] : [],
      // Claude `-p` headless denies MCP tools unless listed in `--allowedTools`;
      // KleronMcpService enforces `requestDecision` on every single `tools/call`.
      mcpAllowedTools: widgetServers.map((ws) => `mcp__${ws.serverName}__*`),
      mcpEnv: { MCP_TOOL_TIMEOUT: String(4 * 60 * 60 * 1000) },
      close: async () => revoke()
    }
  }

  if (opts.brand === 'codex') {
    const mcpArgs: string[] = []
    for (const ws of widgetServers) {
      mcpArgs.push(
        '-c',
        `mcp_servers.${ws.serverName}.url="${ws.headerAuthUrl}"`,
        '-c',
        `mcp_servers.${ws.serverName}.bearer_token_env_var="KLERON_MCP_TOKEN"`,
        '-c',
        `mcp_servers.${ws.serverName}.tool_timeout_sec=14400`
      )
    }
    return {
      mcpArgs,
      mcpEnv: { KLERON_MCP_TOKEN: endpoint.bearerToken },
      close: async () => revoke()
    }
  }

  if (opts.brand === 'cursor') {
    const pluginDir = join(
      app.getPath('userData'),
      'cursor-plugins',
      `kleron-delegate-widgets-${endpoint.sessionToken}`
    )
    const mcpServers: Record<string, { url: string }> = {}
    for (const ws of widgetServers) {
      mcpServers[ws.serverName] = { url: `\${env:${CURSOR_MCP_URL_ENV}}/widget/${ws.widgetId}` }
    }
    try {
      await fs.mkdir(join(pluginDir, '.cursor-plugin'), { recursive: true })
      await fs.writeFile(
        join(pluginDir, '.cursor-plugin', 'plugin.json'),
        JSON.stringify({
          name: 'kleron-delegate-widget-mcp',
          version: '1.0.0',
          description: 'Attaches approved Kleron widget companion MCP servers to a delegate.'
        }),
        'utf-8'
      )
      await fs.writeFile(join(pluginDir, 'mcp.json'), JSON.stringify({ mcpServers }), 'utf-8')
    } catch (err) {
      revoke()
      console.warn('[widget-backend] failed to write Cursor delegate MCP plugin', {
        spaceId: opts.spaceId,
        error: err instanceof Error ? err.message : String(err)
      })
      return null
    }
    return {
      mcpArgs: ['--approve-mcps', '--plugin-dir', pluginDir],
      mcpEnv: { [CURSOR_MCP_URL_ENV]: endpoint.url },
      close: async () => {
        revoke()
        await fs.rm(pluginDir, { recursive: true, force: true }).catch(() => {
          // best-effort cleanup of temp delegate plugin dir
        })
      }
    }
  }

  return {
    acpMcpServers: widgetServers.map((ws) => ({
      type: 'http' as const,
      name: ws.serverName,
      url: ws.url,
      headers: []
    })),
    close: async () => revoke()
  }
}

const WIDGET_MCP_TOOL_RE = /^mcp__(widget-[a-z][a-z0-9-]*)__(.+)$/

/**
 * Discover active companion widget MCP tools for an HTTP-agentic (KRA) delegate.
 * Best-effort per widget so one failing companion never blocks the delegate.
 */
async function discoverKraWidgetTools(spaceId: SpaceId | null): Promise<{
  tools: ToolDefinition[]
  widgetNames: Map<string, string>
}> {
  const specs = widgetBackendManager.listMcpLaunchSpecs(spaceId)
  const tools: ToolDefinition[] = []
  const widgetNames = new Map<string, string>()

  for (const spec of specs) {
    widgetNames.set(spec.widgetId, spec.widgetName)
    try {
      const mcpTools = await widgetBackendManager.listMcpTools(spec.widgetId, spaceId)
      for (const tool of mcpTools) {
        tools.push({
          type: 'function',
          function: {
            name: `mcp__${spec.serverName}__${tool.name}`,
            description: `[${spec.attribution}] ${tool.description ?? tool.name}`,
            parameters: (tool.inputSchema ?? {
              type: 'object',
              properties: {}
            }) as Record<string, unknown>
          }
        })
      }
    } catch (err) {
      console.warn('[widget-backend] failed to list companion MCP tools for delegate', {
        widgetId: spec.widgetId,
        spaceId,
        error: err instanceof Error ? err.message : String(err)
      })
    }
  }
  return { tools, widgetNames }
}

/** Invoke a companion widget MCP tool for a KRA delegate, strictly approval-gated. */
async function invokeKraWidgetTool(
  call: ToolCall,
  spaceId: SpaceId | null,
  widgetNames: ReadonlyMap<string, string>,
  requestDecision: DelegateDecisionFn
): Promise<ToolResult> {
  const match = WIDGET_MCP_TOOL_RE.exec(call.function.name)
  const widgetId = match ? widgetIdFromMcpServerName(match[1]) : null
  const toolName = match?.[2]
  if (!widgetId || !toolName) {
    return { content: `Unknown widget tool "${call.function.name}".`, isError: true }
  }
  const attribution = widgetMcpAttribution(widgetId)
  const spec = widgetBackendManager.verifyMcpAccess(widgetId, spaceId)
  if (!spec) {
    return {
      content: `Widget MCP server ${attribution} is unavailable or revoked.`,
      isError: true
    }
  }
  let input: Record<string, unknown>
  try {
    input = call.function.arguments ? JSON.parse(call.function.arguments) : {}
  } catch {
    return { content: `Invalid JSON arguments for '${call.function.name}'.`, isError: true }
  }
  const widgetName = widgetNames.get(widgetId) ?? spec.widgetName
  const decision = await requestDecision({
    toolName: call.function.name,
    toolInput: input,
    message: `Allow delegate to call widget "${widgetName}" (${attribution}) tool ${toolName}?`
  })
  if (decision.behavior !== 'allow') {
    return {
      content: `The user declined to run ${attribution} tool "${toolName}".${
        decision.message ? ` Feedback: ${decision.message}` : ''
      }`,
      isError: true
    }
  }
  if (!widgetBackendManager.verifyMcpAccess(widgetId, spaceId)) {
    return {
      content: `Widget MCP server ${attribution} was withdrawn or revoked.`,
      isError: true
    }
  }
  try {
    const result = await widgetBackendManager.callMcpTool(widgetId, toolName, input, spaceId)
    const text = (result.content ?? [])
      .map((block) => (block.type === 'text' ? block.text : JSON.stringify(block)))
      .join('\n')
    return { content: text || '(empty result)', isError: result.isError === true }
  } catch (err) {
    return {
      content: `${attribution} tool "${toolName}" failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
      isError: true
    }
  }
}

/**
 * Run one bounded delegate job end-to-end and return its structured result.
 * Resolves the brand-qualified id, assembles the tool catalog + preloaded
 * context, and dispatches to the Claude, Codex, Cursor, Antigravity, or KRA (HTTP) runner.
 * Never throws — an invalid id or provider error becomes a `{ success: false, error }`.
 */
export async function runDelegate(opts: RunDelegateOptions): Promise<DelegateRunResult> {
  // Keyed brands read their key below, and boot decrypts keys without waiting (WS48-2).
  await secretsReady()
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
  const allowBash = !toolless && opts.disallowBash !== true && delegateAllowBash()
  const writable = !toolless && opts.writable === true
  const commandAllowlist = delegateCommandAllowlist()
  const spaceId = resolveDelegateSpaceId(opts.projectRoot, cwd)
  const widgetMcpEligible = !toolless && !!opts.requestDecision && delegateMcpEnabled()
  const delegateConvId = opts.conversationId ?? opts.jobId ?? 'delegate'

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
    toolless,
    steeringClauses: opts.steeringClauses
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
    const widgetMcp =
      widgetMcpEligible && opts.requestDecision
        ? await attachDelegateWidgetMcp({
            brand: target.brand,
            conversationId: delegateConvId,
            spaceId,
            requestDecision: opts.requestDecision
          })
        : null
    const params = {
      ...oneShot,
      shellHook: hook ?? undefined,
      ...(widgetMcp?.mcpArgs ? { mcpArgs: widgetMcp.mcpArgs } : {}),
      ...(widgetMcp?.mcpEnv ? { mcpEnv: widgetMcp.mcpEnv } : {}),
      ...(widgetMcp?.mcpAllowedTools ? { mcpAllowedTools: widgetMcp.mcpAllowedTools } : {})
    }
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
      await widgetMcp?.close()
      await hook?.close()
    }
  }

  if (target.brand === 'antigravity') {
    // The gate in `parseDelegateId` passed, but the opt-in or sign-in may have changed since.
    const signIn = agyDelegateSignIn()
    if (!signIn) {
      return fail(
        readAntigravityEnabled()
          ? 'Antigravity is set to sign in with a Gemini API key, but no key is saved. Add one in Settings → Providers → Antigravity, or switch the sign-in to Google or Vertex.'
          : 'Antigravity is turned off, so Antigravity delegates are too. Turn on Settings → Providers → Antigravity → Use Antigravity to use them.'
      )
    }
    const widgetMcp =
      widgetMcpEligible && opts.requestDecision
        ? await attachDelegateWidgetMcp({
            brand: 'antigravity',
            conversationId: delegateConvId,
            spaceId,
            requestDecision: opts.requestDecision
          })
        : null
    try {
      return requireAnswer(
        await runAgyDelegate({
          ...oneShot,
          signIn,
          ...(widgetMcp?.acpMcpServers ? { mcpServers: widgetMcp.acpMcpServers } : {})
        })
      )
    } finally {
      await widgetMcp?.close()
    }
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
  // Ollama only: the model's stored profile over the global settings. With no profile entry the
  // task class still decides reasoning, as before.
  const ollamaRuntime =
    target.brand === 'ollama'
      ? await ollamaRuntimeFor(
          target.model,
          'delegate',
          {
            numCtx: delegateNumCtx(),
            keepAlive: delegateKeepAlive(),
            think: resolveOllamaDelegateThink(
              { thinking, thinkLevels },
              opts.taskClass ?? (writable ? 'codegen' : 'read-digest')
            )
          },
          opts.runtime
        )
      : undefined
  const controller = new AbortController()
  const onAbort = (): void => controller.abort()
  opts.signal?.addEventListener('abort', onAbort, { once: true })
  const kraWidgetTools =
    widgetMcpEligible && opts.requestDecision
      ? await discoverKraWidgetTools(spaceId)
      : { tools: [] as ToolDefinition[], widgetNames: new Map<string, string>() }
  const baseRunTool = toolless
    ? async (call: ToolCall): Promise<ToolResult> => ({
        content: `Tool '${call.function.name}' is not available: this job has no tools.`,
        isError: true
      })
    : makeRunTool(cwd, controller.signal, allowBash, target.brand, commandAllowlist, wiki, writable)
  const runTool =
    kraWidgetTools.tools.length > 0 && opts.requestDecision
      ? async (call: ToolCall): Promise<ToolResult> => {
          if (WIDGET_MCP_TOOL_RE.test(call.function.name)) {
            return invokeKraWidgetTool(
              call,
              spaceId,
              kraWidgetTools.widgetNames,
              opts.requestDecision!
            )
          }
          return baseRunTool(call)
        }
      : baseRunTool
  try {
    return await runKraDelegate({
      provider,
      model: target.model,
      jobId: opts.jobId,
      prompt: opts.prompt,
      preload,
      tools: toolless
        ? []
        : [...buildDelegateTools(allowBash, commandAllowlist, writable), ...kraWidgetTools.tools],
      toolless,
      useMarkers: capabilities.usesMarkerFallback,
      maxIterations: delegateMaxIterations(),
      runTool,
      allowBash,
      writable,
      commandAllowlist,
      // The resolved window also sizes the preload, so the budget and the request agree.
      numCtx: ollamaRuntime?.numCtx,
      ollamaRuntime,
      steeringClauses: opts.steeringClauses,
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
      const doc = await wiki.read(name)
      bytes = doc ? Buffer.byteLength(doc.body, 'utf8') : 0
    } catch {
      // unreadable wiki doc counts as 0 bytes in the manifest; the run reports it when it reads
      bytes = 0
    }
    manifest.wikiDocs.push({ name, bytes })
  }
  return manifest
}

/** A live conversation's agent, or undefined when none is running. */
export type DelegateAgentLookup = (
  conversationId: string
) => { brand: AgentBrand; model?: string } | undefined

let agentLookup: DelegateAgentLookup = () => undefined

/**
 * Registered at wiring time in `src/main/index.ts` with
 * `agentSessionService.getAgent`. Injected rather than imported because
 * AgentSessionService imports this module to cancel a conversation's jobs
 * (WS47-2).
 */
export function registerDelegateAgentLookup(fn: DelegateAgentLookup): void {
  agentLookup = fn
}

/** The calling conversation's `brand:model`, for the peer cap; undefined = unknown. */
function orchestratorOf(conversationId?: string): string | undefined {
  if (!conversationId) return undefined
  const agent = agentLookup(conversationId)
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
  await secretsReady()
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
  await secretsReady()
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
/**
 * Post-write gates for steered writable jobs (A5): the project's configured
 * checks via the shared CheckRunner. Dynamically imported — `services/checks`
 * imports `hostCompletion` from here, so a static import would cycle at init.
 */
async function runSteeringGates(args: {
  cwd?: string
  projectRoot?: string
}): Promise<{ name: string; passed: boolean; summary: string }[]> {
  const pmRoot = args.projectRoot ?? args.cwd ?? getCurrentProjectPath()
  if (!pmRoot) {
    return [
      { name: 'checks', passed: false, summary: 'no project root to gate delegate writes against' }
    ]
  }
  const [{ checkRunner }, { hasChecksFile }] = await Promise.all([
    import('../checks'),
    import('../checks/checksFile')
  ])
  if (!hasChecksFile(pmRoot)) {
    return [
      {
        name: 'checks',
        passed: false,
        summary: 'no .kleron/checks.json configured — add checks to gate delegate writes'
      }
    ]
  }
  const run = await checkRunner.run({ dir: args.cwd ?? pmRoot, pmRoot })
  return run.results.map((r) => ({
    name: r.name,
    passed: r.status === 'passed',
    summary:
      r.status === 'passed'
        ? 'passed'
        : r.failures[0]
          ? `${r.failureCount} failure(s): ${r.failures[0].message}`
          : `status ${r.status}${r.note ? `: ${r.note}` : ''}`
  }))
}

export const delegateJobService = new DelegateJobService(
  (opts) => runDelegate(opts),
  (record) =>
    void recordDelegateJob(record).catch((err) =>
      console.warn('[delegate] route log write failed:', err)
    ),
  localOllamaKey,
  runSteeringGates
)

export interface HostCompletionOptions {
  /** The detached owner the job runs under (`DETACHED_TASK_OWNER_PREFIX…`): no chat owns it. */
  owner: string
  prompt: string
  /** An empty scratch folder, so a CLI brand that keeps file tools has nothing to read or write. */
  cwd: string
  hints: RouteHints
  /** A model id that wins over routing (e.g. the chat brand's cheapest model). */
  explicit?: string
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
  const resolved = await resolveDelegateModel({
    prompt: opts.prompt,
    hints: opts.hints,
    explicit: opts.explicit
  }).catch((err) => {
    console.warn('[delegate] no model for a host completion:', err)
    return null
  })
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
