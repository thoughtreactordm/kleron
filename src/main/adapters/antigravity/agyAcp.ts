/**
 * Google's `agy acp` server as Kleron sees it on a Gemini API key or Vertex
 * sign-in: the argv, sign-in, the subscription gate, the in-band error
 * mapping, model/mode selection from `configOptions`, and the handshake
 * (`initialize` → `authenticate` → `session/new`). Built on the shared ACP
 * plumbing (`../acp/acpProcess`); the delegate runner and the key catalog use
 * it, and the ACP chat transport (WS40-5) is meant to.
 *
 * Contract: wiki `spike-agy-acp-probe` (agy 1.5.18). Electron-free so vitest
 * reaches it; settings and secrets come in through `AgyApiSignIn`.
 */
import {
  client,
  PROTOCOL_VERSION,
  type ClientConnection,
  type McpServer,
  type NewSessionResponse,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionConfigOption,
  type SessionNotification
} from '@agentclientprotocol/sdk'
import { spawnAcpProcess, type AcpProcess, type AcpSpawnOptions } from '../acp/acpProcess'

export const AGY_COMMAND = 'agy'
/**
 * Never add `--override_user_agent_name`: the point of ACP is that Google
 * sees Kleron honestly. `--dangerously-skip-permissions` is never passed
 * either; delegates answer `session/request_permission` through Kleron's gates.
 */
export const AGY_ACP_ARGV = ['acp', '--disable-telemetry']

/** How Kleron signs `agy acp` in for API use. A Google subscription is never one of them. */
export type AgyApiSignIn = { kind: 'api-key'; apiKey: string } | { kind: 'vertex' }

export function agyAuthMethodId(signIn: AgyApiSignIn): 'gemini-api-key' | 'agent-platform' {
  return signIn.kind === 'api-key' ? 'gemini-api-key' : 'agent-platform'
}

/** The plan a session runs on, from `_meta.antigravity.tier`. */
export interface AgyTier {
  name?: string
  id?: string
}

/**
 * The subscription a `session/new` / `session/load` result says it is on, or
 * null when it is on an API key or Vertex. The field is absent on a key; any
 * value at all means a Google subscription (the probe saw
 * `{ name: "Google AI Pro", id: "g1-pro-tier" }`).
 */
export function agySubscriptionTier(result: unknown): AgyTier | null {
  const meta = (result as { _meta?: { antigravity?: { tier?: unknown } } } | null)?._meta
  const tier = meta?.antigravity?.tier
  if (tier === undefined || tier === null || tier === false) return null
  if (typeof tier !== 'object') return {}
  const { name, id } = tier as Record<string, unknown>
  return {
    ...(typeof name === 'string' && { name }),
    ...(typeof id === 'string' && { id })
  }
}

/** Why a session that came back on a subscription may not run a delegate. */
export function agySubscriptionRefusal(tier: AgyTier): string {
  const plan = tier.name ? ` (${tier.name})` : ''
  return (
    `agy started this session on your Google subscription${plan}, not the Gemini API key or ` +
    "Vertex sign-in, so Kleron stopped it: Antigravity's terms don't allow delegates on a " +
    'subscription. Check the key in Settings → Agent runtimes → Antigravity (or your Vertex ' +
    'credentials), then retry.'
  )
}

/**
 * agy reports a failed model call as reply text, not a JSON-RPC error: an
 * `agent_message_chunk` starting with this, then `stopReason: end_turn`.
 */
export const AGY_EXECUTOR_ERROR_PREFIX = '⚠ agent executor error:'

export function isAgyExecutorError(text: string): boolean {
  return text.trimStart().startsWith(AGY_EXECUTOR_ERROR_PREFIX)
}

/** The remedy for a provider failure, keyed off its HTTP code and gRPC status. */
function executorRemedy(code: number | undefined, status: string, message: string): string {
  if (code === 402 || (status === 'RESOURCE_EXHAUSTED' && /credit|billing|prepay/i.test(message))) {
    return "Top up AI Studio billing for the key's project (https://ai.studio/projects), or pick a model from another brand."
  }
  if (code === 429 || status === 'RESOURCE_EXHAUSTED') {
    return "Gemini's rate limit or quota was hit. Retry later, or raise the project's quota in AI Studio."
  }
  if (
    code === 401 ||
    code === 403 ||
    status === 'UNAUTHENTICATED' ||
    status === 'PERMISSION_DENIED' ||
    /api key/i.test(message)
  ) {
    return 'Check the Gemini API key (or Vertex credentials) in Settings → Agent runtimes → Antigravity.'
  }
  if (code === 404 || status === 'NOT_FOUND') {
    return "This model isn't available to the key's project. Pick another Gemini model."
  }
  if ((code !== undefined && code >= 500) || status === 'UNAVAILABLE' || status === 'INTERNAL') {
    return 'Gemini had a server error. Retry the job.'
  }
  return 'Retry the job. If it keeps failing, run `agy` in a terminal to check the account.'
}

/**
 * Turn agy's in-band error text into a real error with a remedy. The probe's
 * 402: "⚠ agent executor error: generating and executing: Error 402, Message:
 * Your prepayment credits are depleted. … , Status: RESOURCE_EXHAUSTED, Details: []".
 */
export function describeAgyExecutorError(text: string): string {
  const body = text.trim().slice(AGY_EXECUTOR_ERROR_PREFIX.length).trim()
  const code = /\bError (\d{3})\b/.exec(body)?.[1]
  const status = /\bStatus: ([A-Z_]+)/.exec(body)?.[1] ?? ''
  const message = (/\bMessage: ([\s\S]*?)[\s,]*(?:Status:|$)/.exec(body)?.[1] ?? body).trim()
  const label = [code, status].filter(Boolean).join(' ')
  const remedy = executorRemedy(code ? Number(code) : undefined, status, message)
  return `Gemini failed${label ? ` (${label})` : ''}: ${message || 'no detail given'} ${remedy}`
}

/** One model the session can run, as `models.availableModels` lists it (model × thought level). */
export interface AgyModelInfo {
  id: string
  name: string
}

export function agyModelsOf(session: unknown): AgyModelInfo[] {
  const list = (session as { models?: { availableModels?: unknown } } | null)?.models
    ?.availableModels
  if (!Array.isArray(list)) return []
  return list.flatMap((m) => {
    const { modelId, name } = (m ?? {}) as Record<string, unknown>
    return typeof modelId === 'string' && modelId
      ? [{ id: modelId, name: typeof name === 'string' && name ? name : modelId }]
      : []
  })
}

/** The values a select config option offers, flattening grouped options. */
export function agyOptionValues(
  options: SessionConfigOption[] | null | undefined,
  id: string
): string[] {
  const option = options?.find((o) => o.id === id)
  if (!option || option.type !== 'select') return []
  const out: string[] = []
  for (const entry of option.options as unknown[]) {
    const e = entry as { value?: unknown; options?: Array<{ value?: unknown }> }
    if (typeof e.value === 'string') out.push(e.value)
    for (const nested of e.options ?? [])
      if (typeof nested.value === 'string') out.push(nested.value)
  }
  return out
}

/**
 * Split a model × thought id (`gemini-3.1-pro-low`) into the `model` option
 * value and the thought level, against what the session's `model` option
 * offers. The longest matching base wins; null when none matches.
 */
export function agySplitModelId(
  modelId: string,
  options: SessionConfigOption[] | null | undefined
): { model: string; thought?: string } | null {
  const bases = agyOptionValues(options, 'model')
  if (bases.includes(modelId)) return { model: modelId }
  const base = bases
    .filter((b) => modelId.startsWith(`${b}-`))
    .sort((a, b) => b.length - a.length)[0]
  return base ? { model: base, thought: modelId.slice(base.length + 1) } : null
}

/**
 * The session mode for a delegate: `plan` when it may not write, `accept-edits`
 * when it may. agy has no `auto` mode on a key (the probe saw `default`,
 * `accept-edits`, `plan`); a mode the session doesn't offer falls back to
 * `default`. Shell commands ask permission in every one of these.
 */
export function agyDelegateMode(
  writable: boolean,
  options: SessionConfigOption[] | null | undefined
): string {
  const wanted = writable ? 'accept-edits' : 'plan'
  return agyOptionValues(options, 'mode').includes(wanted) ? wanted : 'default'
}

/** The shell command a `run_command` permission request asks to run. */
export function agyCommandOf(toolCall: unknown): { command?: string; cwd?: string } {
  const input = (toolCall as { rawInput?: Record<string, unknown> } | null)?.rawInput ?? {}
  return {
    ...(typeof input.CommandLine === 'string' && { command: input.CommandLine }),
    ...(typeof input.Cwd === 'string' && { cwd: input.Cwd })
  }
}

/** Every path a tool call names: its `locations`, its diffs, and its `Path` argument. */
export function agyToolPaths(toolCall: unknown): string[] {
  const call = (toolCall ?? {}) as {
    locations?: Array<{ path?: unknown }>
    content?: Array<{ type?: unknown; path?: unknown }>
    rawInput?: Record<string, unknown>
  }
  const paths = [
    ...(call.locations ?? []).map((l) => l.path),
    ...(call.content ?? []).filter((c) => c.type === 'diff').map((c) => c.path),
    call.rawInput?.Path,
    call.rawInput?.TargetFile
  ]
  return [...new Set(paths.filter((p): p is string => typeof p === 'string' && p.length > 0))]
}

/** Answer a permission request with its allow-once or reject-once option. */
export function agyPermissionAnswer(
  req: RequestPermissionRequest,
  allow: boolean
): RequestPermissionResponse {
  const kinds = allow ? ['allow_once', 'allow_always'] : ['reject_once', 'reject_always']
  const option = kinds.map((k) => req.options.find((o) => o.kind === k)).find(Boolean)
  return option
    ? { outcome: { outcome: 'selected', optionId: option.optionId } }
    : { outcome: { outcome: 'cancelled' } }
}

/** A start failure whose message is already actionable. */
export class AgyStartError extends Error {
  constructor(
    message: string,
    public readonly kind: 'not-installed' | 'subscription' | 'auth' | 'exited' | 'aborted'
  ) {
    super(message)
    this.name = 'AgyStartError'
  }
}

export interface AgySessionOptions {
  signIn: AgyApiSignIn
  cwd: string
  mcpServers?: McpServer[]
  onUpdate?: (notification: SessionNotification) => void
  /** Unset: every request is rejected. */
  onPermission?: (req: RequestPermissionRequest) => Promise<RequestPermissionResponse>
  onStderrLine?: (line: string) => void
  signal?: AbortSignal
  /** Tests inject a fake agent here. */
  spawn?: (opts: AcpSpawnOptions) => AcpProcess
  clientVersion?: string
}

/** A live, signed-in `agy acp` session that passed the subscription gate. */
export interface AgyApiSession {
  proc: AcpProcess
  conn: ClientConnection
  sessionId: string
  session: NewSessionResponse
  /** Close the connection and end the process. */
  close(): Promise<void>
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * Spawn `agy acp`, sign in with the key or Vertex, and open a session.
 * Throws `AgyStartError` with a user-facing message, and never returns a
 * session that came back on a Google subscription.
 */
export async function openAgyApiSession(opts: AgySessionOptions): Promise<AgyApiSession> {
  const { signIn } = opts
  const proc = (opts.spawn ?? spawnAcpProcess)({
    command: AGY_COMMAND,
    args: AGY_ACP_ARGV,
    cwd: opts.cwd,
    env: signIn.kind === 'api-key' ? { GEMINI_API_KEY: signIn.apiKey } : {},
    secrets: signIn.kind === 'api-key' ? [signIn.apiKey] : [],
    onStderrLine: opts.onStderrLine ?? (() => {})
  })
  const onPermission =
    opts.onPermission ?? (async (req: RequestPermissionRequest) => agyPermissionAnswer(req, false))
  const conn = client({ name: 'kleron' })
    .onNotification('session/update', ({ params }) => opts.onUpdate?.(params))
    .onRequest('session/request_permission', ({ params }) => onPermission(params))
    .connect(proc.stream)
  void proc.exited.then(() => conn.close())

  const close = async (): Promise<void> => {
    conn.close()
    await proc.terminate()
  }

  // Each step races the child's exit and the caller's abort, so a dead or
  // cancelled start never hangs on a request that will not be answered.
  const step = async <T>(work: Promise<T>): Promise<T> => {
    let onAbort: (() => void) | undefined
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(new AgyStartError('Cancelled before agy started.', 'aborted'))
      if (opts.signal?.aborted) onAbort()
      else opts.signal?.addEventListener('abort', onAbort, { once: true })
    })
    const exited = proc.exited.then((exit): never => {
      if (exit.spawnError) {
        throw new AgyStartError(
          `Couldn't launch \`agy\` (${exit.spawnError}). Install the Antigravity CLI and check it's on your PATH, then retry.`,
          'not-installed'
        )
      }
      const last = proc.stderrTail().at(-1)
      throw new AgyStartError(
        `agy acp exited (${exit.signal ?? `code ${exit.code}`}) before the session opened.` +
          (last ? ` Last output: ${last}` : ''),
        'exited'
      )
    })
    try {
      return await Promise.race([work, exited, aborted])
    } finally {
      if (onAbort) opts.signal?.removeEventListener('abort', onAbort)
    }
  }

  try {
    const init = await step(
      conn.agent.request('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        // agy reads, edits and runs commands itself; it never called fs/* in the probe.
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'kleron', version: opts.clientVersion ?? '0.0.0' }
      })
    )
    const methodId = agyAuthMethodId(signIn)
    if (init.authMethods && !init.authMethods.some((m) => m.id === methodId)) {
      throw new AgyStartError(
        `This agy doesn't offer the ${methodId} sign-in. Update the Antigravity CLI, then retry.`,
        'auth'
      )
    }
    try {
      await step(conn.agent.request('authenticate', { methodId }))
    } catch (err) {
      if (err instanceof AgyStartError) throw err
      throw new AgyStartError(
        signIn.kind === 'api-key'
          ? `agy refused the Gemini API key (${errorText(err)}). Check the key in Settings → Agent runtimes → Antigravity.`
          : `agy couldn't sign in to Vertex (${errorText(err)}). Run \`gcloud auth application-default login\` and check your project, then retry.`,
        'auth'
      )
    }
    const session = await step(
      conn.agent.request('session/new', { cwd: opts.cwd, mcpServers: opts.mcpServers ?? [] })
    )
    const tier = agySubscriptionTier(session)
    if (tier) throw new AgyStartError(agySubscriptionRefusal(tier), 'subscription')
    return { proc, conn, sessionId: session.sessionId, session, close }
  } catch (err) {
    await close()
    if (err instanceof AgyStartError) throw err
    throw new AgyStartError(`agy acp failed to start a session: ${errorText(err)}`, 'exited')
  }
}
