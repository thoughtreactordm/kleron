// The Kiro delegate: one throwaway `kiro-cli acp` V3 session with no MCP servers attached, so a
// Kiro delegate can't reach Kleron's tools or start delegates of its own. Electron-free.
import { resolve } from 'path'
import {
  client,
  PROTOCOL_VERSION,
  RequestError,
  type PromptResponse,
  type RequestPermissionRequest,
  type SessionConfigOption,
  type SessionNotification
} from '@agentclientprotocol/sdk'
import type { AcpExit, AcpProcess } from '../../adapters/acp/acpProcess'
import { agyPermissionAnswer } from '../../adapters/antigravity/agyAcp'
import { kiroCatalogFrom } from '../../adapters/kiro/catalog'
import { KiroClientTools, kiroShell } from '../../adapters/kiro/clientTools'
import { KIRO_V3_REQUIRED_MESSAGE, spawnKiroProcess } from '../../adapters/kiro/kiroProcess'
import {
  kiroMeta,
  type KiroAgentCapabilitiesMeta,
  type KiroInfoMeta,
  type KiroPermissionMeta,
  type KiroSessionNewMeta
} from '../../adapters/kiro/types'
import { recordAgentOom } from '../../platform/agentContainment'
import { buildAgentSpawnEnv } from '../../platform/environment'
import { formatAgentOomMessage } from '../../../shared/agentMemory'
import { isRealPathWithinRoot } from '../../util/pathConfinement'
import { DEFAULT_DELEGATE_COMMAND_ALLOWLIST, DELEGATE_SHELL_ENV } from './commandPolicy'
import { gateShellCommand } from './shellGate'
import {
  CANCELLED,
  createAcpTurn,
  type DelegateRunResult,
  emitAcpToolStep,
  failedResult,
  resolveIdleTimeoutMs,
  resolveTimeoutMs,
  runnerLogger,
  startDeadline,
  waitForExit,
  writtenFilesNote
} from './runnerCore'
import {
  composeDelegateMessage,
  delegateSystemPrompt,
  TOOLLESS_SYSTEM_PROMPT
} from './promptBuilder'
import type { OneShotDelegateParams } from './cliRunner'

export interface KiroDelegateParams extends Omit<OneShotDelegateParams, 'shellHook'> {
  /** Model ids from the Kiro catalog, when it has loaded. An id outside it never starts Kiro. */
  knownModels?: readonly string[]
  clientVersion?: string
  /** Tool calls the job may make before it is stopped; unset = no limit. */
  maxToolCalls?: number
  /** Tests inject a fake agent, and a short wait for a cancelled turn to settle. */
  cancelGraceMs?: number
  spawn?: (cwd: string, onStderrLine: (line: string) => void) => AcpProcess
}

/** How long `session/delete` may take before the process is reaped anyway. */
const KIRO_DELETE_WAIT_MS = 2000

/** Changes Kiro makes itself, not through the file methods Kleron serves. */
const KIRO_NATIVE_WRITE_KINDS = new Set(['delete', 'move'])

interface KiroDelegateScope {
  cwd: string
  toolless: boolean
  allowBash: boolean
  writable: boolean
  allowlist: readonly string[]
}

const TOOLLESS_REASON = 'Refused: this job has no tools.'
const READONLY_REASON = 'Refused: this delegate is read-only.'
const outsideReason = (path: string): string =>
  `Refused: ${path} is outside the project root, so this delegate can't touch it.`

/** Why a file operation is refused, or null when the job may do it. */
function pathRefusal(kind: 'read' | 'write', raw: string, scope: KiroDelegateScope): string | null {
  if (scope.toolless) return TOOLLESS_REASON
  if (kind === 'write' && !scope.writable) return READONLY_REASON
  const path = resolve(scope.cwd, raw)
  return isRealPathWithinRoot(scope.cwd, path) ? null : outsideReason(path)
}

/** Why a command is refused, or null when the delegate command policy lets it run. */
function commandRefusal(
  command: string | undefined,
  cwd: string | undefined,
  scope: KiroDelegateScope
): string | null {
  if (scope.toolless) return TOOLLESS_REASON
  if (!scope.allowBash) return 'Shell commands are disabled for this delegate (allowBash is off).'
  if (!command) return 'Refused: the command could not be read from the request.'
  const decision = gateShellCommand(
    { command, ...(cwd && { cwd }) },
    { brand: 'kiro', root: scope.cwd, allowlist: scope.allowlist }
  )
  return decision.allow ? null : decision.reason
}

/** Kleron's answer to one `session/request_permission`: a refusal reason, or null to allow. */
export function kiroPermissionRefusal(
  req: RequestPermissionRequest,
  scope: KiroDelegateScope
): string | null {
  const meta = kiroMeta<KiroPermissionMeta>(req)
  // Kiro's end-of-turn review of edits that were each allowed on their own.
  if (meta?.type === 'turn_approval') return scope.writable ? null : READONLY_REASON
  const consent = meta?.consent as { capability?: string; resource?: string } | undefined
  if (consent?.capability === 'shell' || typeof meta?.command === 'string') {
    return commandRefusal(meta?.command, undefined, scope)
  }
  if (consent?.capability === 'fs_read' || consent?.capability === 'fs_write') {
    if (!consent.resource) return 'Refused: the path could not be read from the request.'
    return pathRefusal(consent.capability === 'fs_read' ? 'read' : 'write', consent.resource, scope)
  }
  return `Refused ${meta?.toolId ?? req.toolCall.title ?? 'this tool'}: delegates can't use it.`
}

function describeKiroStop(exit: AcpExit | null, stderr: string[], err: unknown): string {
  if (exit?.spawnError) {
    return `Couldn't launch \`kiro-cli\` (${exit.spawnError}). Check that Kiro CLI is installed and on your PATH.`
  }
  if (stderr.some((line) => /not logged in/i.test(line))) {
    return 'Kiro CLI is signed out. Run `kiro-cli login`, then start the job again.'
  }
  if (exit?.oom?.oomKilled) {
    recordAgentOom({
      role: 'acp-kiro-delegate',
      unitName: exit.oom.unitName,
      memoryLimitBytes: exit.oom.memoryLimitBytes,
      memoryPeakBytes: exit.oom.memoryPeakBytes
    })
    return formatAgentOomMessage('Kiro', exit.oom.memoryLimitBytes, exit.oom.memoryPeakBytes)
  }
  const last = stderr.at(-1)
  return (
    `Kiro failed: ${err instanceof Error ? err.message : String(err)}.` +
    (exit && last ? ` Last output: ${last}` : '')
  )
}

const unknownModel = (model: string, models: readonly string[]): string =>
  `"${model}" isn't a model this Kiro account offers. ` +
  `Pick one of: ${models.map((id) => `kiro:${id}`).join(', ')}.`

/**
 * Never throws. Kiro reports plan credits and no dollars, so the result carries `credits` with
 * `costUnknown`, and the dollar budgets count the run as $0 of unknown spend.
 */
export async function runKiroDelegate(params: KiroDelegateParams): Promise<DelegateRunResult> {
  const startedAt = Date.now()
  const fail = (error: string, extra?: Partial<DelegateRunResult>): DelegateRunResult =>
    failedResult(params.model, startedAt, error, extra)
  if (params.signal?.aborted) return fail(CANCELLED)
  if (params.knownModels?.length && !params.knownModels.includes(params.model)) {
    return fail(unknownModel(params.model, params.knownModels))
  }

  const timeoutMs = resolveTimeoutMs(params.timeoutMs)
  const idleTimeoutMs = resolveIdleTimeoutMs(params.idleTimeoutMs)
  const deadline = startDeadline(timeoutMs, idleTimeoutMs, params.signal)
  const toolless = params.toolless === true
  const cwd = resolve(params.cwd ?? process.cwd())
  const scope: KiroDelegateScope = {
    cwd,
    toolless,
    allowBash: !toolless && params.allowBash === true,
    writable: !toolless && params.writable === true,
    allowlist: params.commandAllowlist ?? DEFAULT_DELEGATE_COMMAND_ALLOWLIST
  }

  const ids: { sessionId?: string } = {}
  const dlog = runnerLogger('kiro', params.model, params.jobId, startedAt, () => ({ ...ids }))

  const segments: string[] = ['']
  let toolCalls = 0
  const maxToolCalls = params.maxToolCalls ?? Infinity
  const overLimit = (): string | null =>
    toolCalls > maxToolCalls
      ? `Kiro was stopped at its limit of ${maxToolCalls} tool calls. Split the job, or raise Tool Round Limit in Settings → Delegation.`
      : null
  let credits: number | undefined
  let lateOptions: SessionConfigOption[] = []
  let escaped: string | null = null
  const writtenFiles: string[] = []
  const nativeWrites = new Map<string, string[]>()
  const turn = createAcpTurn(deadline)
  /** Kiro gets a few seconds to wind down after a stop. Nothing it asks for by then may happen. */
  const stopped = (): string | null => {
    if (deadline.timedOut()) return deadline.timeoutMessage()
    return deadline.signal.aborted ? CANCELLED : (escaped ?? overLimit())
  }

  const noteWrite = (path: string): void => {
    if (!writtenFiles.includes(path)) writtenFiles.push(path)
  }

  const watchNativeWrites = (u: Record<string, unknown>): void => {
    const id = String(u.toolCallId ?? '')
    if (KIRO_NATIVE_WRITE_KINDS.has(String(u.kind))) {
      const at = (u.locations as Array<{ path?: string }> | undefined) ?? []
      const paths = at.flatMap((l) => (l.path ? [resolve(cwd, l.path)] : []))
      if (paths.length || !nativeWrites.has(id)) nativeWrites.set(id, paths)
    }
    if (u.status !== 'completed') return
    const paths = nativeWrites.get(id)
    if (!paths) return
    paths.forEach(noteWrite)
    // A saved Kiro rule skips the permission request, so this is the first Kleron hears of it.
    const refusal = paths.map((p) => pathRefusal('write', p, scope)).find((r) => r !== null)
    if (refusal || (!paths.length && !scope.writable)) {
      escaped = refusal ?? READONLY_REASON
      turn.stop()
    }
  }

  const onUpdate = ({ update }: SessionNotification): void => {
    deadline.touch()
    const u = update as Record<string, unknown> & { sessionUpdate: string }
    if (update.sessionUpdate === 'agent_message_chunk') {
      if (update.content.type === 'text') segments[segments.length - 1] += update.content.text
    } else if (update.sessionUpdate === 'config_option_update') {
      lateOptions = update.configOptions
    } else if (update.sessionUpdate === 'session_info_update') {
      const info = kiroMeta<KiroInfoMeta>(update)
      if (info?.kind !== 'turn_completion') return
      for (const s of info.promptTurnSummaries ?? []) {
        if (typeof s.usage === 'number' && s.usage >= 0) credits = (credits ?? 0) + s.usage
      }
    } else if (update.sessionUpdate === 'tool_call') {
      toolCalls++
      if (overLimit()) turn.stop()
      if (segments.at(-1)) segments.push('')
      dlog('tool', { name: u.title, kind: u.kind })
      emitAcpToolStep(u, params.onStep)
      watchNativeWrites(u)
    } else if (update.sessionUpdate === 'tool_call_update') {
      watchNativeWrites(u)
      emitAcpToolStep(u, params.onStep)
    }
  }

  const tools = new KiroClientTools({
    roots: () => [cwd],
    sessionId: () => ids.sessionId,
    // The delegate policy decides every command; there is no user approval to look up.
    approvals: { consume: () => true },
    spawnEnv: () => ({ ...buildAgentSpawnEnv(), ...DELEGATE_SHELL_ENV }),
    log: dlog
  })
  /** Runs one client method unless the policy refuses it; Kiro shows the reason to the model. */
  const guarded = async <T>(
    refused: string | null,
    run: () => T | Promise<T>,
    what: Record<string, unknown> = {}
  ): Promise<T> => {
    deadline.touch()
    const refusal = refused ?? stopped()
    if (refusal) {
      dlog('refused', { ...what, reason: refusal })
      throw new RequestError(-32603, refusal)
    }
    return run()
  }

  const stderr: string[] = []
  const spawn =
    params.spawn ?? ((dir, onLine) => spawnKiroProcess(dir, onLine, 'acp-kiro-delegate'))
  const proc = spawn(cwd, (line) => stderr.push(line))
  const conn = client({ name: 'kleron' })
    .onNotification('session/update', ({ params: p }) => onUpdate(p))
    .onRequest('session/request_permission', ({ params: req }) => {
      deadline.touch()
      const reason = kiroPermissionRefusal(req, scope) ?? stopped()
      dlog('permission', {
        tool: kiroMeta<KiroPermissionMeta>(req)?.toolId ?? req.toolCall.title,
        allow: !reason,
        ...(reason && { reason })
      })
      return agyPermissionAnswer(req, !reason)
    })
    .onRequest('fs/read_text_file', ({ params: p }) =>
      guarded(pathRefusal('read', p.path, scope), () => tools.readTextFile(p), { op: 'read' })
    )
    .onRequest('fs/write_text_file', ({ params: p }) =>
      guarded(
        pathRefusal('write', p.path, scope),
        async () => {
          const done = await tools.writeTextFile(p)
          noteWrite(resolve(cwd, p.path))
          return done
        },
        { op: 'write' }
      )
    )
    .onRequest('terminal/create', ({ params: p }) =>
      guarded(commandRefusal(p.command, p.cwd ?? undefined, scope), () => tools.createTerminal(p), {
        op: 'shell'
      })
    )
    .onRequest('terminal/output', ({ params: p }) => tools.terminalOutput(p))
    // A build or test run can be silent for longer than the idle limit.
    .onRequest('terminal/wait_for_exit', ({ params: p }) => deadline.hold(tools.waitForExit(p)))
    .onRequest('terminal/kill', ({ params: p }) => tools.killTerminal(p))
    .onRequest('terminal/release', ({ params: p }) => tools.releaseTerminal(p))
    .connect(proc.stream)
  void proc.exited.then(() => conn.close())

  const usage = (): Partial<DelegateRunResult> => ({
    costUnknown: true,
    ...(credits !== undefined && { credits })
  })
  const finish = (error?: string, stopReason?: string): DelegateRunResult => {
    dlog('end', {
      ok: !error,
      ...(error && { error }),
      stopReason,
      toolCalls,
      writtenFiles,
      credits
    })
    if (error) return fail(`${error}${writtenFilesNote(writtenFiles)}`, usage())
    return {
      success: true,
      text: segments
        .map((s) => s.trim())
        .filter(Boolean)
        .join('\n\n'),
      model: params.model,
      durationMs: Date.now() - startedAt,
      ...usage(),
      ...(writtenFiles.length > 0 && { writtenFiles })
    }
  }

  try {
    const init = await turn.bounded(
      conn.agent.request('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        // All served even when the job may not use them: without them Kiro falls back to its own
        // file and shell tools, which the delegate policy never sees.
        clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: true },
        clientInfo: { name: 'kleron', version: params.clientVersion ?? '0.0.0' }
      })
    )
    if (kiroMeta<KiroAgentCapabilitiesMeta>(init.agentCapabilities)?.replayMarking !== true) {
      return finish(KIRO_V3_REQUIRED_MESSAGE)
    }
    const meta: KiroSessionNewMeta = { shellType: kiroShell().type, modelId: params.model }
    const created = await turn.bounded(
      conn.agent.request('session/new', { cwd, mcpServers: [], _meta: { kiro: meta } })
    )
    ids.sessionId = created.sessionId

    // Kiro takes an unknown model without complaint and only fails the prompt.
    const options = created.configOptions?.length ? created.configOptions : lateOptions
    const models = kiroCatalogFrom(options).models.map((m) => m.id)
    if (models.length ? !models.includes(params.model) : !params.knownModels?.length) {
      return finish(
        models.length
          ? unknownModel(params.model, models)
          : "Kiro didn't list its models, so this job couldn't check its model. Refresh Kiro models, then start the job again."
      )
    }
    const picked = options.find((o) => o.id === 'model')
    if (picked?.type === 'select' && picked.currentValue !== params.model) {
      return finish(`Kiro kept "${picked.currentValue}" instead of "${params.model}".`)
    }
    dlog('start', {
      timeoutMs,
      idleTimeoutMs,
      allowBash: scope.allowBash,
      writable: scope.writable
    })

    const preamble = toolless
      ? TOOLLESS_SYSTEM_PROMPT
      : delegateSystemPrompt(scope.allowBash, false, scope.allowlist, scope.writable)
    const { sessionId } = created
    const text = `${preamble}\n\n${composeDelegateMessage(params.preload, params.prompt)}`
    // Kiro doesn't end its commands on a cancel, so kill them alongside session/cancel.
    const response: PromptResponse | undefined = await turn.runPrompt(conn.agent, sessionId, text, {
      cancelGraceMs: params.cancelGraceMs,
      onCancel: () => void tools.killAll()
    })

    if (escaped) return finish(`${escaped} It was already done when Kleron saw it.`)
    if (deadline.timedOut()) return finish(deadline.timeoutMessage())
    if (deadline.signal.aborted) return finish(CANCELLED)
    const limit = overLimit()
    if (limit) return finish(limit, response?.stopReason)
    if (response?.stopReason !== 'end_turn') {
      const reason = response?.stopReason ?? 'none'
      return finish(`Kiro ended the turn without an answer (stopReason: ${reason}).`, reason)
    }
    return finish(undefined, response.stopReason)
  } catch (err) {
    if (deadline.timedOut()) return finish(deadline.timeoutMessage())
    if (deadline.signal.aborted) return finish(CANCELLED)
    return finish(describeKiroStop(await waitForExit(proc.exited), stderr, err))
  } finally {
    deadline.dispose()
    await tools.releaseAll()
    if (ids.sessionId) {
      // Best effort: a leftover session only clutters Kiro's own session list.
      await Promise.race([
        conn.agent.request('session/delete', { sessionId: ids.sessionId }).catch(() => {}),
        new Promise((r) => setTimeout(r, KIRO_DELETE_WAIT_MS))
      ])
    }
    conn.close()
    await proc.terminate()
  }
}
