import { matchModelInCatalog, type AntigravityModelInfo } from './AntigravityServerManager'

/**
 * Read-only RPC methods probed during attach or spawn to verify the language server contract.
 * Only read-only methods belong here, because the check must never start, send, cancel or answer anything.
 */
export const CONTRACT_PROBE_RPCS: readonly {
  method: string
  body: unknown
  required: boolean
}[] = [
  { method: 'GetServerConfiguration', body: {}, required: false },
  {
    method: 'GetCascadeTrajectorySteps',
    body: { cascadeId: 'kleron-contract-probe', stepOffset: 0 },
    required: true
  }
]

/**
 * Outcome of probing a single RPC method: available ('ok'), not found ('missing'), or unexpected failure ('error').
 */
export type RpcProbeResult = 'ok' | 'missing' | 'error'

/**
 * Sanitized subset of language server configuration returned by GetServerConfiguration.
 */
export interface CascadeServerConfigSummary {
  standalone?: boolean
  antigravityHub?: boolean
  maxNumTrackedWorkspaces?: number
  workspaceId?: string
}

/**
 * Structured diagnostic report produced by probing the language server contract and catalog.
 */
export interface CascadeContractReport {
  checkedAt: number
  owned: boolean
  ideVersion: string | null
  rpcs: Record<string, RpcProbeResult>
  serverConfig: CascadeServerConfigSummary | null
  modelCount: number
  defaultModelAvailable: boolean
  problems: string[]
  fatal: boolean
}

/**
 * Dependencies required to execute the Cascade contract check against a language server.
 */
export interface CascadeContractDeps {
  callRpc: (method: string, body: unknown, timeoutMs: number) => Promise<unknown>
  getAvailableModels: () => Promise<Map<string, AntigravityModelInfo>>
  /** Run alongside the probes rather than before them, so it adds no latency of its own. */
  ideVersion: () => Promise<string | null>
  defaultModelKey: string
  owned: boolean
  now?: () => number
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/**
 * Whether an RPC error means the method itself is gone, as opposed to the
 * method rejecting this probe's throwaway body. [LIVE 2026-10-02, WS21-24
 * E8] an unknown method gets the router's plain-text "404 page not found",
 * while GetCascadeTrajectorySteps with an unknown id gets HTTP 500
 * `{"code":"unknown","message":"trajectory not found"}`. A Connect error body
 * on a 404 (`"code":"not_found"`) is the method answering, so it is not
 * "missing". 415 means the server no longer accepts our JSON encoding, which
 * breaks every call the same way a missing method would.
 */
export function isMissingMethodError(err: unknown): boolean {
  return /HTTP 404: 404 page not found|"code":"unimplemented"|HTTP 415/.test(message(err))
}

/**
 * [LIVE 2026-10-02, WS21-24 E5] The response is `{config: {standalone,
 * antigravityHub, maxNumTrackedWorkspaces, appDataDir, configDir, sidecars,
 * subclientType}}` in camelCase; `workspaceId` was absent on the IDE hub.
 */
function parseServerConfig(res: unknown): CascadeServerConfigSummary | null {
  const wrapped = (res as { config?: unknown } | null)?.config
  if (typeof wrapped !== 'object' || wrapped === null) return null
  const raw = wrapped as Record<string, unknown>
  const config: CascadeServerConfigSummary = {}
  if (typeof raw.standalone === 'boolean') config.standalone = raw.standalone
  if (typeof raw.antigravityHub === 'boolean') config.antigravityHub = raw.antigravityHub
  if (typeof raw.maxNumTrackedWorkspaces === 'number') {
    config.maxNumTrackedWorkspaces = raw.maxNumTrackedWorkspaces
  }
  if (typeof raw.workspaceId === 'string') config.workspaceId = raw.workspaceId
  return config
}

const PROBE_TIMEOUT_MS = 10_000

type ProbeOutcome = { status: RpcProbeResult; response?: unknown; error?: string }

async function probe(
  deps: CascadeContractDeps,
  method: string,
  body: unknown
): Promise<ProbeOutcome> {
  try {
    return { status: 'ok', response: await deps.callRpc(method, body, PROBE_TIMEOUT_MS) }
  } catch (err) {
    if (isMissingMethodError(err)) return { status: 'missing', error: message(err) }
    // Any other HTTP status is the method itself answering the probe.
    if (/HTTP \d{3}/.test(message(err))) return { status: 'ok', error: message(err) }
    return { status: 'error', error: message(err) }
  }
}

/**
 * Probes the language server contract and catalog, returning a structured diagnostic report.
 * Only a missing required RPC is fatal: a missing default model is reported but not fatal,
 * because chats on any other model still work. Never throws.
 */
export async function runCascadeContractCheck(
  deps: CascadeContractDeps
): Promise<CascadeContractReport> {
  const [outcomes, models, ideVersion] = await Promise.all([
    Promise.all(CONTRACT_PROBE_RPCS.map((p) => probe(deps, p.method, p.body))),
    deps.getAvailableModels().then(
      (catalog) => ({ ok: true as const, catalog }),
      (err: unknown) => ({ ok: false as const, error: message(err) })
    ),
    deps.ideVersion().catch(() => null)
  ])

  const rpcs: Record<string, RpcProbeResult> = {}
  const problems: string[] = []
  let fatal = false
  CONTRACT_PROBE_RPCS.forEach((p, i) => {
    const outcome = outcomes[i]
    rpcs[p.method] = outcome.status
    if (!p.required) return
    if (outcome.status === 'missing') {
      problems.push(`required RPC ${p.method} is missing`)
      fatal = true
    } else if (outcome.status === 'error') {
      problems.push(`required RPC ${p.method} failed: ${outcome.error ?? 'unknown error'}`)
    }
  })

  const config =
    outcomes[CONTRACT_PROBE_RPCS.findIndex((p) => p.method === 'GetServerConfiguration')]
  const serverConfig = config?.response !== undefined ? parseServerConfig(config.response) : null

  const modelCount = models.ok ? models.catalog.size : 0
  // The same matcher resolveModelEnum uses, so this agrees with what turns do.
  const defaultModelAvailable =
    models.ok && matchModelInCatalog(models.catalog, deps.defaultModelKey) !== null
  if (!models.ok) problems.push(`model catalog unavailable: ${models.error}`)
  else if (modelCount === 0) problems.push('model catalog is empty')
  else if (!defaultModelAvailable) {
    problems.push(`default model ${deps.defaultModelKey} is not in the catalog`)
  }

  return {
    checkedAt: deps.now ? deps.now() : Date.now(),
    owned: deps.owned,
    ideVersion,
    rpcs,
    serverConfig,
    modelCount,
    defaultModelAvailable,
    problems,
    fatal
  }
}

/**
 * The server's tracked-workspace cap from a contract report, or `fallback` when the report
 * doesn't carry a usable one. The caller passes its own default so this module needn't import the client.
 */
export function trackedWorkspaceLimitFrom(
  report: CascadeContractReport | null | undefined,
  fallback: number
): number {
  const limit = report?.serverConfig?.maxNumTrackedWorkspaces
  return typeof limit === 'number' && Number.isInteger(limit) && limit > 0 ? limit : fallback
}

/**
 * Formats a single actionable error message for a fatal contract report, naming the Antigravity version when known.
 */
export function contractErrorMessage(report: CascadeContractReport): string {
  const missing = CONTRACT_PROBE_RPCS.filter(
    (p) => p.required && report.rpcs[p.method] === 'missing'
  ).map((p) => p.method)
  const methods = missing.length > 0 ? missing.join(', ') : 'a method'
  const version = report.ideVersion?.trim()
  const prefix = version ? `Antigravity ${version}` : 'Antigravity'
  return `${prefix} no longer offers ${methods}, which Kleron needs to run Gemini chats. Update Kleron, or report this with your Antigravity version.`
}
