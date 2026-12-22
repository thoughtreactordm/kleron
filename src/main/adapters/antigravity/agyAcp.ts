/**
 * Google's `agy acp` server as Kleron sees it: the argv, the three sign-ins,
 * the subscription gate, the in-band error mapping, model/mode selection from
 * `configOptions`, and the one-shot handshake (`initialize` → `authenticate`
 * → `session/new`). Built on the shared ACP plumbing (`../acp/acpProcess`).
 * The delegate runner and the model catalog use the handshake; the chat
 * (`agyChat.ts`, WS40-5) runs the same steps inside `AcpChatSession`.
 *
 * Contract: wiki `spike-agy-acp-probe` (agy 1.5.18). Electron-free so vitest
 * reaches it; settings and secrets come in through `AgyApiSignIn`.
 */
import {
  client,
  PROTOCOL_VERSION,
  type ClientConnection,
  type InitializeResponse,
  type McpServer,
  type NewSessionResponse,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionConfigOption,
  type SessionNotification
} from '@agentclientprotocol/sdk'
import { spawnAcpProcess, type AcpProcess, type AcpSpawnOptions } from '../acp/acpProcess'
import { recordAgentOom } from '../../platform/agentContainment'
import { formatAgentOomMessage } from '../../../shared/agentMemory'

export const AGY_COMMAND = 'agy'
/**
 * Never add `--override_user_agent_name`: the point of ACP is that Google
 * sees Kleron honestly. `--dangerously-skip-permissions` is never passed
 * either; delegates answer `session/request_permission` through Kleron's gates.
 */
export const AGY_ACP_ARGV = ['acp', '--disable-telemetry']

/** How Kleron signs `agy acp` in for API use. A Google subscription is never one of them. */
export type AgyApiSignIn = { kind: 'api-key'; apiKey: string } | { kind: 'vertex' }

/**
 * Every way Kleron starts `agy acp`. `google` is the user's own Google sign-in
 * (a subscription), which `agy` owns: Kleron asks agy to use it
 * (`authenticate` with `oauth-personal`) but never sees a token. Chat only,
 * never a delegate.
 */
export type AgySignIn = { kind: 'google' } | AgyApiSignIn

/**
 * The `authenticate` method for a sign-in. agy 1.5.18 answers `session/new`
 * with "Authentication required" on a Google sign-in until the client picks
 * `oauth-personal`, which signs in from agy's stored login with no browser
 * (checked 2026-11-27, WS40-12).
 */
export function agyAuthMethodId(
  signIn: AgySignIn
): 'oauth-personal' | 'gemini-api-key' | 'agent-platform' {
  if (signIn.kind === 'google') return 'oauth-personal'
  return signIn.kind === 'api-key' ? 'gemini-api-key' : 'agent-platform'
}

/**
 * How long `authenticate` may take. A stored login answers at once; a
 * signed-out agy may start a browser sign-in and wait on it indefinitely.
 */
export const AGY_AUTHENTICATE_TIMEOUT_MS = 15_000

/** The env and secrets a sign-in spawns `agy` with. */
export function agySpawnEnv(signIn: AgySignIn): Pick<AcpSpawnOptions, 'env' | 'secrets'> {
  // Suppress agy's detached `--bg-updater` child (which flashes a visible
  // Windows Terminal window on Windows and can replace the binary mid-session).
  // agy strictly checks for the literal string `'true'`.
  const base = { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' }
  return signIn.kind === 'api-key'
    ? { env: { ...base, GEMINI_API_KEY: signIn.apiKey }, secrets: [signIn.apiKey] }
    : // An inherited key would make agy's own sign-in ambiguous; only the key sign-in sets one.
      { env: { ...base, GEMINI_API_KEY: undefined }, secrets: [] }
}

/** Remedy for `agy` missing from PATH. */
export const AGY_NOT_INSTALLED_REMEDY =
  'Install the Antigravity CLI (`agy`) and make sure it is on your PATH, then retry.'

/** Remedy for a Google sign-in `agy` doesn't have. */
export const AGY_SIGN_IN_REMEDY =
  'Run `agy` in a terminal and sign in with Google (or run `agy acp --login`), then retry.'

/** True for an error or log line that says `agy` has no usable sign-in. */
export function isAgySignInFailure(text: string): boolean {
  return /\b(not (signed|logged) in|sign[ -]?in required|login required|unauthenticated|authenticat(e|ion) required|no credentials)\b/i.test(
    text
  )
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
    'subscription. Check the key in Settings → Providers → Antigravity (or your Vertex ' +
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

/** Where an executor error is reported: a delegate job (the default) or a chat turn, and on what. */
export interface AgyFailureContext {
  chat?: boolean
  /** The session runs on a Google subscription, not a key's AI Studio project. */
  subscription?: boolean
}

/** The remedy for a provider failure, keyed off its HTTP code and gRPC status. */
function executorRemedy(
  code: number | undefined,
  status: string,
  message: string,
  { chat, subscription }: AgyFailureContext
): string {
  const again = chat ? 'Send your message again' : 'Retry the job'
  if (subscription && (code === 429 || status === 'RESOURCE_EXHAUSTED')) {
    return `Your Google plan's Gemini quota was hit. ${again} once it resets, or pick a model from another brand.`
  }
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
    return subscription
      ? AGY_SIGN_IN_REMEDY
      : 'Check the Gemini API key (or Vertex credentials) in Settings → Providers → Antigravity.'
  }
  if (code === 404 || status === 'NOT_FOUND') {
    return subscription
      ? "This model isn't available on your Google plan. Pick another model."
      : "This model isn't available to the key's project. Pick another Gemini model."
  }
  if ((code !== undefined && code >= 500) || status === 'UNAVAILABLE' || status === 'INTERNAL') {
    return `Gemini had a server error. ${again}.`
  }
  return `${again}. If it keeps failing, run \`agy\` in a terminal to check the account.`
}

/**
 * Turn agy's in-band error text into a real error with a remedy. The probe's
 * 402: "⚠ agent executor error: generating and executing: Error 402, Message:
 * Your prepayment credits are depleted. … , Status: RESOURCE_EXHAUSTED, Details: []".
 */
export function describeAgyExecutorError(text: string, context: AgyFailureContext = {}): string {
  const body = text.trim().slice(AGY_EXECUTOR_ERROR_PREFIX.length).trim()
  const code = /\bError (\d{3})\b/.exec(body)?.[1]
  const status = /\bStatus: ([A-Z_]+)/.exec(body)?.[1] ?? ''
  const message = (/\bMessage: ([\s\S]*?)[\s,]*(?:Status:|$)/.exec(body)?.[1] ?? body).trim()
  const label = [code, status].filter(Boolean).join(' ')
  const remedy = executorRemedy(code ? Number(code) : undefined, status, message, context)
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

/** A live `agy acp` session on any sign-in, with the plan it runs on. */
export interface AgyOpenSession extends AgyApiSession {
  /** The subscription the session is on, or null on a key or Vertex. */
  tier: AgyTier | null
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
  return openAgy(opts, true)
}

/**
 * Open a session on any sign-in, a Google subscription included: used for the
 * model catalog and Google-subscription delegates. Key and Vertex callers use
 * {@link openAgyApiSession} so an unexpected subscription fallback is refused.
 */
export function openAgySession(
  opts: Omit<AgySessionOptions, 'signIn'> & { signIn: AgySignIn }
): Promise<AgyOpenSession> {
  return openAgy(opts, false)
}

async function openAgy(
  opts: Omit<AgySessionOptions, 'signIn'> & { signIn: AgySignIn },
  refuseSubscription: boolean
): Promise<AgyOpenSession> {
  const { signIn } = opts
  const proc = (opts.spawn ?? spawnAcpProcess)({
    command: AGY_COMMAND,
    args: AGY_ACP_ARGV,
    cwd: opts.cwd,
    ...agySpawnEnv(signIn),
    containment: { role: 'acp-agy-delegate' },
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
      if (exit.oom?.oomKilled) {
        recordAgentOom({
          role: 'acp-agy-delegate',
          unitName: exit.oom.unitName,
          memoryLimitBytes: exit.oom.memoryLimitBytes,
          memoryPeakBytes: exit.oom.memoryPeakBytes
        })
        throw new AgyStartError(
          formatAgentOomMessage('Antigravity', exit.oom.memoryLimitBytes, exit.oom.memoryPeakBytes),
          'exited'
        )
      }
      if (exit.spawnError) {
        throw new AgyStartError(
          `Couldn't launch \`agy\` (${exit.spawnError}). ${AGY_NOT_INSTALLED_REMEDY}`,
          'not-installed'
        )
      }
      if (signIn.kind === 'google' && proc.stderrTail().some(isAgySignInFailure)) {
        throw new AgyStartError(`agy isn't signed in to Google. ${AGY_SIGN_IN_REMEDY}`, 'auth')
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
    await agyAuthenticate(signIn, init, (work) => step(work()), conn)
    let session: NewSessionResponse
    try {
      session = await step(
        conn.agent.request('session/new', { cwd: opts.cwd, mcpServers: opts.mcpServers ?? [] })
      )
    } catch (err) {
      if (err instanceof AgyStartError) throw err
      const refusal = describeAgySessionError(err, signIn)
      throw refusal ? new AgyStartError(refusal, 'auth') : err
    }
    const tier = agySubscriptionTier(session)
    if (tier && refuseSubscription) {
      throw new AgyStartError(agySubscriptionRefusal(tier), 'subscription')
    }
    return { proc, conn, sessionId: session.sessionId, session, tier, close }
  } catch (err) {
    await close()
    if (err instanceof AgyStartError) throw err
    throw new AgyStartError(`agy acp failed to start a session: ${errorText(err)}`, 'exited')
  }
}

/**
 * Sign `agy` in (`authenticate`): with the key or Vertex, or on Google from
 * agy's own stored login. Checks this agy offers the method first; an agy
 * that doesn't offer `oauth-personal` is left to its own Google sign-in, as
 * before. Throws `AgyStartError` with the remedy, including when agy takes
 * longer than {@link AGY_AUTHENTICATE_TIMEOUT_MS}. `step` runs the request
 * (racing the child's exit, in the caller's way).
 */
export async function agyAuthenticate(
  signIn: AgySignIn,
  init: InitializeResponse,
  step: <T>(work: () => Promise<T>) => Promise<T>,
  conn: ClientConnection,
  timeoutMs = AGY_AUTHENTICATE_TIMEOUT_MS
): Promise<void> {
  const methodId = agyAuthMethodId(signIn)
  if (init.authMethods && !init.authMethods.some((m) => m.id === methodId)) {
    if (signIn.kind === 'google') return
    throw new AgyStartError(
      `This agy doesn't offer the ${methodId} sign-in. Update the Antigravity CLI, then retry.`,
      'auth'
    )
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`no answer in ${Math.round(timeoutMs / 1000)}s`)),
      timeoutMs
    )
  })
  try {
    await Promise.race([step(() => conn.agent.request('authenticate', { methodId })), timedOut])
  } catch (err) {
    if (err instanceof AgyStartError) throw err
    throw new AgyStartError(
      signIn.kind === 'google'
        ? `agy couldn't use your Google sign-in (${errorText(err)}). ${AGY_SIGN_IN_REMEDY}`
        : signIn.kind === 'api-key'
          ? `agy refused the Gemini API key (${errorText(err)}). Check the key in Settings → Providers → Antigravity.`
          : `agy couldn't sign in to Vertex (${errorText(err)}). Run \`gcloud auth application-default login\` and check your project, then retry.`,
      'auth'
    )
  } finally {
    clearTimeout(timer)
  }
}

/**
 * A `session/new` (or `session/load`) refused for want of a sign-in, as the
 * user can act on it; undefined for any other failure. ACP's
 * `auth_required` is -32000; agy's own wording is matched too, since the
 * probe could not produce a signed-out agy (its login lives in the keyring).
 */
export function describeAgySessionError(err: unknown, signIn: AgySignIn): string | undefined {
  const code = (err as { code?: unknown } | null)?.code
  if (code !== -32000 && !isAgySignInFailure(errorText(err))) return undefined
  if (signIn.kind === 'google') return `agy isn't signed in to Google. ${AGY_SIGN_IN_REMEDY}`
  return signIn.kind === 'api-key'
    ? 'agy refused the Gemini API key. Check the key in Settings → Providers → Antigravity.'
    : "agy couldn't sign in to Vertex. Run `gcloud auth application-default login` and check your project, then retry."
}
