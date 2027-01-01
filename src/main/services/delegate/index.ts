// Electron-bound wiring for the delegate harness, which keeps `./runners` electron-free.
import { recordDiagnostic } from '../../diagnostics/record'
import { createRepeatCollapser, serializeError } from '@shared/diagnostics'

const delegateDrops = createRepeatCollapser(60_000)
import { app } from 'electron'
import { existsSync, promises as fs } from 'fs'
import { join, resolve } from 'path'
import { isReadableWithinRoot } from '../../util/pathConfinement'
import { ulid } from 'ulid'
import { settingsService } from '../SettingsService'
import { keepAwakeGate } from '../keepAwakeGate'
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
import { canonicalLocalPath } from '../../../shared/platform'
import { widgetIdFromMcpServerName, widgetMcpAttribution } from '../../../shared/widgets'
import type { ToolDefinition } from '../../adapters/http-agentic/request'
import { hashProjectPath, setSubagentRunChecks } from '../ChatDatabase'
import { broadcast } from '../windowBroadcast'
import { hasChecksFile } from '../checks/checksFile'
import { WikiService, wikiService } from '../WikiService'
import { appliedOllamaRuntime, delegateRuntimeLayers, ollamaRuntimeFor } from '../ollamaRuntime'
import { KLERON_MOUNT_TS_PATH, mountPreloadFiles } from './steering/testMicroSpec'
import { readErrorSlice, windowLabel } from './steering/errorWindows'
import type { OllamaRuntimeOverride } from '@shared/ollamaRuntime'
import { resolveProvider } from '../../adapters/http-agentic/providers/resolve'
import { providerErrorPayload } from '../../adapters/http-agentic/providerErrors'
import { resolveModelCapabilities } from '../../adapters/http-agentic/capabilities'
import { dispatchToolCall } from '../../adapters/http-agentic/tools/dispatcher'
import type { ToolCall } from '../../adapters/http-agentic/request'
import type { ToolResult } from '../../adapters/http-agentic/tools/dispatcher'
import {
  isDetachedTaskOwner,
  type StreamEvent,
  type SubagentStep
} from '../../../shared/streamEvents'
import type { DelegateChecks, SteeringGate } from '../../../shared/delegate/steering'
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
import { adapterBrandOf, answerShellHook, gateShellCommand } from './shellGate'
import { openGateHook, type OpenGateHook } from '../gateHook'
import { parseDelegateId, type DelegateBrand } from './delegateId'
import { agyDelegateSignIn, readAntigravityEnabled } from '../../adapters/antigravity/agyApiAuth'
import {
  DelegateJobService,
  type DelegateDecisionFn,
  type DelegateJobRecord,
  type OwedCheck
} from './DelegateJobService'
import { gatesPerJob } from './steering/attribution'
import type { DelegateGatesFn } from './steering/gateScheduler'
import { formatWritten, hasUncommittedChanges } from './formatWrites'
import { buildRouteRow, finishedJobData, getBudgetState } from './routeLog'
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
import type { ReworkFile } from '../../../shared/delegate/steering'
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
export type { DelegateResolution, RoutePreview } from './router/resolveDelegate'
export {
  cheapestDelegateModel,
  ladderStatus,
  suggestRouterLadder,
  knownDelegateIds,
  geminiDelegateModels
} from './roster'
export { describeDelegateIds, type KnownDelegateIds, type DelegateModelId } from './modelIds'

export interface RunDelegateOptions {
  id: string

  jobId?: string

  conversationId?: string

  requestDecision?: DelegateDecisionFn
  prompt: string

  files?: string[]

  wikiDocs?: string[]
  timeoutSeconds?: number

  cwd?: string

  projectRoot?: string

  signal?: AbortSignal

  onStep?: (step: SubagentStep) => void

  toolless?: boolean

  writable?: boolean

  disallowBash?: boolean

  taskClass?: string

  runtime?: OllamaRuntimeOverride
  /** Steering runtime defaults (the steering engine's plan); below the model profile. */
  steeringRuntime?: OllamaRuntimeOverride
  /** Steering clauses for the system prompt (the steering engine's plan). */
  steeringClauses?: readonly string[]
  /** Test-authoring micro-spec id (the steering engine's plan), when set. */
  microSpec?: string
  /** Files a rework's error output names (the steering engine's plan). */
  reworkFiles?: readonly ReworkFile[]
}

function delegateWiki(projectRoot?: string): Pick<WikiService, 'read' | 'search'> {
  return projectRoot ? new WikiService(() => projectRoot) : wikiService
}

function delegateAllowBash(): boolean {
  try {
    return settingsService.get('agents.delegator.allowBash') === true
  } catch {
    return false
  }
}

function delegateCommandAllowlist(): readonly string[] {
  try {
    return (
      normalizeCommandAllowlist(settingsService.get('agents.delegator.commandAllowlist')) ??
      DEFAULT_DELEGATE_COMMAND_ALLOWLIST
    )
  } catch {
    return DEFAULT_DELEGATE_COMMAND_ALLOWLIST
  }
}

/**
 * The catalog guard refuses tools that were never advertised, because a small model can name
 * `bash` from its priors. Exported so a test can prove the command policy is consulted before
 * `dispatchToolCall`.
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
      return { content: `Invalid JSON arguments for '${name}'.`, isError: true }
    }

    // `bash` passes the catalog guard only when the setting is on; the command itself still has to
    // clear the policy, because `shell: true` means the string reaches cmd.exe/sh intact (see
    // `./commandPolicy`).
    if (name === BASH_TOOL) {
      const command = String(input.command ?? '')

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
      return { content: err instanceof Error ? err.message : String(err), isError: true }
    }
    return dispatchToolCall(name, input, { cwd, signal, env: { ...DELEGATE_SHELL_ENV } })
  }
}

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

    answer: (_wire, payload) => answerShellHook(wire, payload, { brand, root: cwd, allowlist }),
    dirName: 'delegate-gate'
  })
}

function confine(cwd: string, rawPath: string): string | null {
  const abs = resolve(cwd, rawPath)

  if (!isReadableWithinRoot(cwd, abs)) return null
  return abs
}

async function buildPreload(
  cwd: string,
  files: string[] | undefined,
  wikiDocs: string[] | undefined,
  wiki: Pick<WikiService, 'read'>,
  reworkFiles: readonly ReworkFile[] = []
): Promise<PreloadDoc[]> {
  const docs: PreloadDoc[] = []
  // Cut again here: the file may have changed while the job waited in the queue.
  const cut = new Map<string, PreloadDoc>()
  for (const file of reworkFiles) {
    const slice = readErrorSlice(cwd, file)
    if (!slice) continue
    const key = canonicalLocalPath(resolve(cwd, file.path))
    cut.set(key, { label: windowLabel(file.path, slice), content: slice.text })
  }
  const seen = new Set<string>()
  for (const rawPath of files ?? []) {
    const abs = confine(cwd, rawPath)
    if (abs) {
      if (seen.has(abs)) continue
      seen.add(abs)
      const key = canonicalLocalPath(abs)
      const window = cut.get(key)
      if (window) {
        docs.push(window)
        cut.delete(key)
        continue
      }
    }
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
      const reason = err instanceof Error ? err.message : String(err)
      docs.push({
        label: `wiki:${name}`,
        content: `(could not read: ${reason})`,
        error: `could not be read (${reason})`
      })
    }
  }
  // Last, so a tight budget drops these before anything the caller asked for.
  docs.push(...cut.values())
  return docs
}

function delegateMaxIterations(): number {
  try {
    const n = settingsService.get('agents.delegator.maxIterations')
    if (typeof n === 'number' && Number.isFinite(n)) return Math.min(50, Math.max(1, Math.round(n)))
  } catch (err) {
    const { report, repeats } = delegateDrops('max-iterations', Date.now())
    if (report) {
      recordDiagnostic({
        level: 'debug',
        tag: 'delegate',
        msg: 'reading the delegate iteration setting failed; using the default',
        data: { ...(repeats ? { repeats } : {}), error: serializeError(err) }
      })
    }
  }
  return DELEGATE_DEFAULTS.maxIterations
}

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
  } catch (err) {
    const { report, repeats } = delegateDrops('timeouts', Date.now())
    if (report) {
      recordDiagnostic({
        level: 'debug',
        tag: 'delegate',
        msg: 'reading delegate timeout settings failed; using defaults',
        data: { ...(repeats ? { repeats } : {}), error: serializeError(err) }
      })
    }
  }
  const requestedMs = requestedSeconds && requestedSeconds > 0 ? requestedSeconds * 1000 : undefined
  return {
    timeoutMs: requestedMs ? Math.min(requestedMs, ceilingMs) : ceilingMs,
    idleTimeoutMs
  }
}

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
    recordDiagnostic({
      level: 'warn',
      tag: 'widget-backend',
      msg: 'failed to attach companion MCP to delegate',
      data: {
        brand: opts.brand,
        spaceId: opts.spaceId,
        error: err instanceof Error ? err.message : String(err)
      }
    })
    return null
  }
  if (!session) return null

  const { endpoint, widgetServers, revoke } = session

  if (opts.brand === 'claude') {
    return {
      mcpArgs: endpoint.configFilePath ? ['--mcp-config', endpoint.configFilePath] : [],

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
      recordDiagnostic({
        level: 'warn',
        tag: 'widget-backend',
        msg: 'failed to write Cursor delegate MCP plugin',
        data: { spaceId: opts.spaceId, error: err instanceof Error ? err.message : String(err) }
      })
      return null
    }
    return {
      mcpArgs: ['--approve-mcps', '--plugin-dir', pluginDir],
      mcpEnv: { [CURSOR_MCP_URL_ENV]: endpoint.url },
      close: async () => {
        revoke()
        await fs.rm(pluginDir, { recursive: true, force: true }).catch(() => {
          // best-effort cleanup of the temp plugin dir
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
      recordDiagnostic({
        level: 'warn',
        tag: 'widget-backend',
        msg: 'failed to list companion MCP tools for delegate',
        data: {
          widgetId: spec.widgetId,
          spaceId,
          error: err instanceof Error ? err.message : String(err)
        }
      })
    }
  }
  return { tools, widgetNames }
}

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

export async function runDelegate(opts: RunDelegateOptions): Promise<DelegateRunResult> {
  await secretsReady()
  const startedAt = Date.now()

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
    return fail(err instanceof Error ? err.message : String(err))
  }

  const cwd = opts.cwd ?? getCurrentProjectPath() ?? process.cwd()
  const { timeoutMs, idleTimeoutMs } = delegateTimeouts(opts.timeoutSeconds)
  const wiki = delegateWiki(opts.projectRoot)
  const preloadFiles =
    mountPreloadFiles({
      files: opts.files,
      prompt: opts.prompt,
      microSpec: opts.microSpec,
      mountExists: existsSync(join(cwd, KLERON_MOUNT_TS_PATH)),
      projectPath: cwd
    }) ?? opts.files
  const preload = await buildPreload(cwd, preloadFiles, opts.wikiDocs, wiki, opts.reworkFiles)

  // A doc the caller asked for and did not get fails the job here: a delegate that starts without
  // it answers from nothing and looks like it succeeded.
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
    steeringClauses: opts.steeringClauses,
    microSpec: opts.microSpec
  }

  if (target.brand === 'claude' || target.brand === 'codex' || target.brand === 'cursor') {
    // With the shell on, every command goes through the brand's hook; a gate that cannot be attached
    // refuses the run rather than spawn an open shell.
    let hook: OpenGateHook | null = null
    if (allowBash) {
      try {
        hook = await openShellHook(target.brand, cwd, commandAllowlist)
      } catch (err) {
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

  let provider: ReturnType<typeof resolveProvider>
  try {
    provider = resolveProvider(target.brand)
  } catch (err) {
    return fail(providerErrorPayload(target.brand, err).message)
  }

  const { capabilities, thinking, thinkLevels } = await resolveModelCapabilities(
    provider,
    target.brand,
    target.model
  )

  const delegateLayers = delegateRuntimeLayers(opts.steeringRuntime)
  const ollamaRuntime =
    target.brand === 'ollama'
      ? await ollamaRuntimeFor(
          target.model,
          'delegate',
          {
            ...delegateLayers.fallbacks,
            think: resolveOllamaDelegateThink(
              { thinking, thinkLevels },
              opts.taskClass ?? (writable ? 'codegen' : 'read-digest')
            )
          },
          opts.runtime,
          delegateLayers.defaults
        )
      : undefined
  const kraWidgetTools =
    widgetMcpEligible && opts.requestDecision
      ? await discoverKraWidgetTools(spaceId)
      : { tools: [] as ToolDefinition[], widgetNames: new Map<string, string>() }
  const baseRunTool = toolless
    ? async (call: ToolCall): Promise<ToolResult> => ({
        content: `Tool '${call.function.name}' is not available: this job has no tools.`,
        isError: true
      })
    : (call: ToolCall, signal: AbortSignal): Promise<ToolResult> =>
        makeRunTool(cwd, signal, allowBash, target.brand, commandAllowlist, wiki, writable)(call)
  const runTool =
    kraWidgetTools.tools.length > 0 && opts.requestDecision
      ? async (call: ToolCall, signal: AbortSignal): Promise<ToolResult> => {
          if (WIDGET_MCP_TOOL_RE.test(call.function.name)) {
            return invokeKraWidgetTool(
              call,
              spaceId,
              kraWidgetTools.widgetNames,
              opts.requestDecision!
            )
          }
          return baseRunTool(call, signal)
        }
      : baseRunTool
  const result = await runKraDelegate({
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

    numCtx: ollamaRuntime?.numCtx,
    ollamaRuntime,
    steeringClauses: opts.steeringClauses,
    microSpec: opts.microSpec,
    timeoutMs,
    idleTimeoutMs,
    signal: opts.signal,
    onStep: opts.onStep
  })
  return ollamaRuntime ? { ...result, runtime: appliedOllamaRuntime(ollamaRuntime) } : result
}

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

export function routerEnabled(): boolean {
  return setting('agents.delegator.router.enabled', false) === true
}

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
    } catch (err) {
      recordDiagnostic({
        level: 'debug',
        tag: 'delegate:manifest',
        msg: 'wiki doc read failed for delegate manifest; byte count understated',
        data: { name, error: serializeError(err) }
      })
      bytes = 0
    }
    manifest.wikiDocs.push({ name, bytes })
  }
  return manifest
}

export type DelegateAgentLookup = (
  conversationId: string
) => { brand: AgentBrand; model?: string } | undefined

let agentLookup: DelegateAgentLookup = () => undefined

/**
 * Registered at wiring time in `src/main/index.ts` with `agentSessionService.getAgent`. Injected
 * rather than imported because AgentSessionService imports this module to cancel a
 * conversation's jobs.
 */
export function registerDelegateAgentLookup(fn: DelegateAgentLookup): void {
  agentLookup = fn
}

function orchestratorOf(conversationId?: string): string | undefined {
  if (!conversationId) return undefined
  const agent = agentLookup(conversationId)
  if (!agent?.model) return undefined
  return `${DELEGATE_BRAND_OF_AGENT[agent.brand] ?? agent.brand}:${agent.model}`
}

export interface ResolveDelegateModelOptions {
  explicit?: string
  prompt: string
  files?: string[]
  wikiDocs?: string[]
  hints?: RouteHints

  profile?: string

  conversationId?: string
  cwd?: string

  projectRoot?: string
  signal?: AbortSignal
}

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
      recordDiagnostic({
        level: 'warn',
        tag: 'delegate',
        msg: 'router found no model, using the default: {join}',
        data: { join: reasons.join('; ') }
      }),
    available: delegateAvailability
  }
}

function overBudget(conversationId?: string): string | undefined {
  const settings = {
    sessionBudgetUsd: setting('agents.delegator.router.sessionBudgetUsd', 0),
    dailyBudgetUsd: setting('agents.delegator.router.dailyBudgetUsd', 0)
  }
  if (!(settings.sessionBudgetUsd > 0) && !(settings.dailyBudgetUsd > 0)) return undefined
  try {
    return getBudgetState(routeLogStore(), conversationId, settings, Date.now()).overBudget
  } catch (err) {
    recordDiagnostic({
      level: 'warn',
      tag: 'delegate',
      msg: 'budget check failed, not clamping',
      data: { error: serializeError(err) }
    })
    return undefined
  }
}

async function catalogPricing(id: string): Promise<CatalogModelPricing | undefined> {
  try {
    const { brand, model } = parseDelegateId(id)
    if (brand !== 'openrouter' && brand !== 'vercel-gateway') return undefined
    const models = await resolveProvider(brand).listModels()
    return models.find((m) => m.id === model)?.pricing
  } catch {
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

function localOllamaKey(id: string): string | undefined {
  try {
    if (parseDelegateId(id).brand !== 'ollama') return undefined
    const url = new URL(settingsService.get('ollama.baseUrl') || 'http://localhost:11434')
    const local = ['localhost', '127.0.0.1', '[::1]', '0.0.0.0'].includes(url.hostname)
    return local ? `ollama-local:${url.port || '11434'}` : undefined
  } catch {
    return undefined
  }
}

const checksRoot = (at: { projectRoot?: string; cwd?: string }): string | undefined =>
  at.projectRoot ?? at.cwd

/**
 * Runs the project's post-write checks in the checkout `GateScheduler` names.
 * Imported lazily because `services/checks` imports `hostCompletion` from here (circular at init).
 */
const runSteeringGates: DelegateGatesFn = async ({ dir, projectRoot, jobs, others, signal }) => {
  const pmRoot = projectRoot ?? dir
  const unclear = (summary: string): Map<string, SteeringGate[]> =>
    new Map(jobs.map((j) => [j.jobId, [{ name: 'checks', passed: false, unclear: true, summary }]]))
  if (!existsSync(dir)) return unclear(`not checked: ${dir} no longer exists`)

  const { checkRunner } = await import('../checks')
  if (signal.aborted) return null
  const freshSince = Math.min(...jobs.map((j) => j.startedAt))
  // Waits its turn when the checkout already has a run; an abort stops only this one.
  const { runId, done } = checkRunner.start({ dir, pmRoot, freshSince })
  signal.addEventListener('abort', () => checkRunner.cancelById(runId), { once: true })
  const run = await done
  // The app is quitting: no verdict, so these checks are still owed next time.
  if (checkRunner.stopping) return new Promise(() => {})
  if (signal.aborted) return null
  if (run.status === 'cancelled') return unclear('the check run was cancelled')
  return gatesPerJob(dir, run.results, jobs, others())
}

function trackChecks(owed: OwedCheck, checks: DelegateChecks): void {
  const { jobId, conversationId, label, startedAt, finishedAt, status } = owed
  broadcast('parser:event', [
    {
      type: 'agent:task-updated',
      // By conversation, not by terminal: its session may have ended by now.
      agentId: isDetachedTaskOwner(conversationId) ? conversationId : `stream:${conversationId}`,
      timestamp: Date.now(),
      message: label,
      backgroundTask: {
        id: jobId,
        taskType: 'delegate',
        label,
        startedAt,
        finishedAt,
        status,
        checks
      }
    } satisfies StreamEvent
  ])
  if (checks.state === 'waiting') routeLogStore().saveOwedCheck(owed)
  else if (checks.gates) routeLogStore().removeOwedCheck(jobId)
  const root = checksRoot(owed)
  if (root) setSubagentRunChecks(root, conversationId, jobId, checks)
}

/** Checks older than this say little about the job that owed them. */
const OWED_CHECK_MAX_AGE_MS = 24 * 60 * 60_000
/** Leaves startup alone; the usual quiet period comes on top. */
const RESTORE_CHECKS_DELAY_MS = 60_000

/** Take up the checks owed when the app last closed (call on startup). Best-effort. */
export function restoreOwedChecks(now = Date.now()): void {
  try {
    const owed = routeLogStore().owedChecks()
    const old = owed.filter((o) => now - o.finishedAt > OWED_CHECK_MAX_AGE_MS)
    for (const o of old) {
      const summary = 'not checked: Kleron was closed for too long after the job'
      const gate: SteeringGate = { name: 'checks', passed: false, unclear: true, summary }
      trackChecks(o, { state: 'unclear', gates: [gate] })
    }
    const due = owed.filter((o) => !old.includes(o))
    if (due.length === 0) return
    setTimeout(() => delegateJobService.restoreChecks(due), RESTORE_CHECKS_DELAY_MS).unref()
  } catch (err) {
    recordDiagnostic({
      level: 'warn',
      tag: 'delegate',
      msg: 'owed post-write checks could not be restored',
      data: { error: serializeError(err) }
    })
  }
}

export const delegateJobService = new DelegateJobService(
  (opts) => runDelegate(opts),
  (record) => {
    recordDiagnostic({
      level: 'info',
      tag: 'delegate',
      msg: 'delegate finished',
      data: finishedJobData(record)
    })
    void recordDelegateJob(record).catch((err) =>
      recordDiagnostic({
        level: 'warn',
        tag: 'delegate',
        msg: 'route log write failed',
        data: { error: serializeError(err) }
      })
    )
  },
  localOllamaKey,
  {
    run: runSteeringGates,
    unavailable: (params) => {
      const root = checksRoot(params)
      if (!root) return 'no project root to gate delegate writes against'
      return hasChecksFile(root)
        ? null
        : 'no .kleron/checks.json configured — add checks to gate delegate writes'
    },
    // The job's row is already written (its spend counts at once), so add the verdict.
    onVerdict: (jobId, verdict) => routeLogStore().setVerdict(jobId, verdict),
    onState: trackChecks
  },
  keepAwakeGate,
  { format: formatWritten, hasUncommittedChanges }
)

export interface HostCompletionOptions {
  owner: string
  prompt: string

  cwd: string
  hints: RouteHints

  explicit?: string
  timeoutSeconds: number
  /** Let a local model reason first. Off by default: it can spend the whole reply on a short summary. */
  think?: boolean
}

export interface HostCompletion {
  text: string
  model: string
  costUsd: number | null
}

export async function hostCompletion(opts: HostCompletionOptions): Promise<HostCompletion | null> {
  const resolved = await resolveDelegateModel({
    prompt: opts.prompt,
    hints: opts.hints,
    explicit: opts.explicit
  }).catch((err) => {
    recordDiagnostic({
      level: 'warn',
      tag: 'delegate',
      msg: 'no model for a host completion',
      data: { error: serializeError(err) }
    })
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
    // A default, not an override: the model's own profile wins, and it only reaches Ollama models.
    ...(!opts.think && { steeringRuntime: { think: 'off' as const } }),
    ...(opts.hints.taskClass && { taskClass: opts.hints.taskClass }),
    source: resolved.source,
    ...(resolved.route && { route: resolved.route }),
    ...(resolved.escalation && { escalation: resolved.escalation })
  })

  const result = await delegateJobService.await(opts.owner, jobId, opts.timeoutSeconds * 2 + 30)
  if (!result?.success || !result.text.trim()) {
    if (result?.error)
      recordDiagnostic({
        level: 'warn',
        tag: 'delegate',
        msg: 'a host completion failed',
        data: { error: serializeError(result.error) }
      })
    return null
  }
  return { text: result.text, model: result.model, costUsd: result.costUsd ?? null }
}
