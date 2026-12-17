/**
 * Muse's `muse acp` server as Kleron sees it for one-shot use: the spawn, the
 * `initialize` → `session/new` handshake (no `authenticate` — chat never sends
 * one either; Muse's stored `muse login` is its own), model/mode selection
 * from `configOptions`, and the permission answer. The delegate runner
 * (`services/delegate/museRunner.ts`) and the model catalog (`museCatalog.ts`)
 * use the handshake; the chat (`museChat.ts`) runs the same steps inside
 * `AcpChatSession`.
 *
 * Contract: the probe recorded in `museChat.ts` (Muse 1.4.28): Muse reads,
 * edits and runs commands itself and never calls `fs/*`, its tool calls repeat
 * their name in a non-standard `name` field, and its ACP modes are approval
 * modes. Electron-free so vitest reaches it.
 *
 * Auth (Step 4 probe, 2026-12-16, Muse 1.5.0): `initialize` advertises
 * `authMethods: [{id: "muse-login", name: "Log in to Muse", description:
 * "Sign in with a device code shown in your browser."}]`, but Kleron never
 * sends `authenticate`; signed-out is detected from stderr
 * ({@link isMuseSignInFailure}) and surfaces as `MuseStartError` kind
 * `auth` with the `muse login` remedy. What `session/new` or
 * `authenticate` return while signed out was not probed (probing needs a
 * signed-out Muse), so no device-code UI is built on speculation.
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
import { wellKnownExecutableDirs } from '../../platform/executable'

export const MUSE_COMMAND = 'muse'
export const MUSE_ACP_ARGV = ['acp']

export const MUSE_NOT_INSTALLED_REMEDY =
  'Check that the Muse CLI is installed and on your PATH, then retry.'
export const MUSE_SIGN_IN_REMEDY = 'Run `muse login`, then retry.'

/** Muse's stderr says it plainly when signed out (the chat dialect matches the same words). */
export function isMuseSignInFailure(text: string): boolean {
  return /not signed in|sign in|log ?in/i.test(text)
}

export interface MuseModelInfo {
  id: string
  name: string
}

/**
 * The models a session offers: `models.availableModels` when Muse sends the
 * ACP-standard list, else the `model` config option's values (what the chat
 * session reads via `offeredModels`). Names fall back to the id: Muse's
 * option values carry no display names in the probe.
 */
export function museModelsOf(session: unknown): MuseModelInfo[] {
  const list = (session as { models?: { availableModels?: unknown } } | null)?.models
    ?.availableModels
  if (Array.isArray(list) && list.length > 0) {
    return list.flatMap((m) => {
      const { modelId, name } = (m ?? {}) as Record<string, unknown>
      return typeof modelId === 'string' && modelId
        ? [{ id: modelId, name: typeof name === 'string' && name ? name : modelId }]
        : []
    })
  }
  const options = (session as { configOptions?: SessionConfigOption[] | null } | null)
    ?.configOptions
  return museOptionValues(options, 'model').map((id) => ({ id, name: id }))
}

/** The values a select config option offers, flattening grouped options. */
export function museOptionValues(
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

/** Answer a permission request with its allow-once or reject-once option. */
export function musePermissionAnswer(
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
export class MuseStartError extends Error {
  constructor(
    message: string,
    public readonly kind: 'not-installed' | 'auth' | 'exited' | 'aborted'
  ) {
    super(message)
    this.name = 'MuseStartError'
  }
}

export interface MuseSessionOptions {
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

/** A live `muse acp` session from {@link openMuseSession}. */
export interface MuseApiSession {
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
 * Spawn `muse acp` and open a session. Throws `MuseStartError` with a
 * user-facing message. Each step races the child's exit and the caller's
 * abort, so a dead or cancelled start never hangs on an unanswered request.
 */
export async function openMuseSession(opts: MuseSessionOptions): Promise<MuseApiSession> {
  const proc = (opts.spawn ?? spawnAcpProcess)({
    command: MUSE_COMMAND,
    args: MUSE_ACP_ARGV,
    cwd: opts.cwd,
    // The installer adds Muse to the user PATH, which a long-running shell
    // (Explorer) may not have picked up; probe its install dirs too.
    extraDirs: wellKnownExecutableDirs('muse'),
    onStderrLine: opts.onStderrLine ?? (() => {})
  })
  const onPermission =
    opts.onPermission ?? (async (req: RequestPermissionRequest) => musePermissionAnswer(req, false))
  const conn = client({ name: 'kleron' })
    .onNotification('session/update', ({ params }) => opts.onUpdate?.(params))
    .onRequest('session/request_permission', ({ params }) => onPermission(params))
    .connect(proc.stream)
  void proc.exited.then(() => conn.close())

  const close = async (): Promise<void> => {
    conn.close()
    await proc.terminate()
  }

  const step = async <T>(work: Promise<T>): Promise<T> => {
    let onAbort: (() => void) | undefined
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(new MuseStartError('Cancelled before Muse started.', 'aborted'))
      if (opts.signal?.aborted) onAbort()
      else opts.signal?.addEventListener('abort', onAbort, { once: true })
    })
    const exited = proc.exited.then((exit): never => {
      if (exit.spawnError) {
        throw new MuseStartError(
          `Couldn't launch \`muse\` (${exit.spawnError}). ${MUSE_NOT_INSTALLED_REMEDY}`,
          'not-installed'
        )
      }
      if (proc.stderrTail().some(isMuseSignInFailure)) {
        throw new MuseStartError(`Muse is signed out. ${MUSE_SIGN_IN_REMEDY}`, 'auth')
      }
      const last = proc.stderrTail().at(-1)
      throw new MuseStartError(
        `muse acp exited (${exit.signal ?? `code ${exit.code}`}) before the session opened.` +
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
    await step(
      conn.agent.request('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        // Muse reads, edits and runs commands itself; it never called fs/* in the probe.
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'kleron', version: opts.clientVersion ?? '0.0.0' }
      })
    )
    let session: NewSessionResponse
    try {
      session = await step(
        conn.agent.request('session/new', { cwd: opts.cwd, mcpServers: opts.mcpServers ?? [] })
      )
    } catch (err) {
      if (err instanceof MuseStartError) throw err
      if (isMuseSignInFailure(errorText(err))) {
        throw new MuseStartError(`Muse is signed out. ${MUSE_SIGN_IN_REMEDY}`, 'auth')
      }
      throw err
    }
    return { proc, conn, sessionId: session.sessionId, session, close }
  } catch (err) {
    await close()
    if (err instanceof MuseStartError) throw err
    throw new MuseStartError(`muse acp failed to start a session: ${errorText(err)}`, 'exited')
  }
}
