// cliRunner.ts — the one-shot CLI spawn every CLI delegate (Claude, Codex,
// Cursor) runs on: prompt on stdin, NDJSON stdout framed into lines and
// scanned for tool steps, bounded by the run budget. Electron-free.
import { spawn } from '../../platform/process'
import { LineFramer } from '../../util/ndjson'
import { resolveLoginShellPATH } from '../../platform'
import { resolveSpawnTarget } from '../../platform/executable'
import {
  recordAgentOom,
  wrapAgentSpawn,
  type AgentScopeHandle
} from '../../platform/agentContainment'
import { formatAgentOomMessage } from '../../../shared/agentMemory'
import { DELEGATE_SHELL_ENV, governedShellSummary } from './commandPolicy'
import type { SubagentStep } from '../../../shared/streamEvents'
import {
  CANCELLED,
  capToolInput,
  type DelegateRunResult,
  failedResult,
  MAX_STEP_RESULT_CHARS,
  type PreloadDoc,
  resolveIdleTimeoutMs,
  resolveTimeoutMs,
  runnerLogger,
  startDeadline
} from './runnerCore'
import { composeDelegateMessage } from './promptBuilder'

/**
 * What leads a CLI delegate's message. The CLI brings its own system prompt, so
 * the shell rules ride the message: without them a job spends its first turns
 * on commands the gate refuses. Empty when the shell is off, because the CLI
 * then has no shell tool to try.
 */
function cliShellNote(params: OneShotDelegateParams): string {
  if (params.allowBash !== true || params.toolless === true) return ''
  return `${governedShellSummary(params.commandAllowlist)}\n\n`
}

/** A CLI delegate's stdin: the shell rules, then the preload and the prompt. */
export function composeCliMessage(params: OneShotDelegateParams): string {
  return cliShellNote(params) + composeDelegateMessage(params.preload, params.prompt)
}

/**
 * One-shot output bounds (WS25-16). Stdout is parsed whole, so a run that
 * outgrows its cap is killed and failed rather than truncated. Stderr is only
 * ever quoted from its start, so it keeps a bounded head.
 */
const MAX_ONE_SHOT_STDOUT_CHARS = 32 * 1024 * 1024

const MAX_ONE_SHOT_STDERR_CHARS = 64 * 1024

/** What a one-shot's output parser returns: a result, or the failure reason. */
export type OneShotOutcome =
  | ({ ok: true; text: string } & Pick<
      DelegateRunResult,
      'inputTokens' | 'outputTokens' | 'costUsd' | 'costUnknown'
    >)
  | { ok: false; error: string }

/** A tool call a streaming CLI announced on one line of its stdout. */
export interface CliToolCall {
  name: string
  /** The CLI's own id for the call, when it prints one. */
  callId?: string
  input?: unknown
}

/** The outcome of a tool call a streaming CLI printed on one line of its stdout. */
export interface CliToolResult {
  callId: string
  text: string
  isError: boolean
}

/** The file a tool call names, for a diagnostics line: a path, never a command or a body. */
function toolTargetPath(input: unknown): string | undefined {
  if (!input || typeof input !== 'object') return undefined
  const fields = input as Record<string, unknown>
  for (const key of ['file_path', 'path', 'notebook_path']) {
    const value = fields[key]
    if (typeof value === 'string') return value
  }
  return undefined
}

interface OneShotSpec {
  /** Brand on the diagnostics lines. */
  brand: string
  jobId?: string
  /** The grants in force, for the `start` diagnostics line. */
  grants: { allowBash: boolean; writable: boolean; toolless: boolean }
  /**
   * The tool calls one complete stdout line announces. Runs on every line, so
   * it must reject the per-token lines before it parses anything.
   */
  toolCalls?(line: string): CliToolCall[]
  /** The tool results one complete stdout line carries. Same rule as `toolCalls`: reject cheap lines first. */
  toolResults?(line: string): CliToolResult[]
  /** Executable name, also used in error messages. */
  command: string
  args: string[]
  model: string
  stdin: string
  cwd?: string
  env?: Record<string, string>
  timeoutMs?: number
  /**
   * No-output budget (`resolveIdleTimeoutMs`); 0 turns it off. Only meaningful
   * for a CLI that streams events while it works: one that prints a single
   * blob at exit would look idle the whole run.
   */
  idleTimeoutMs?: number
  /**
   * Which stdout lines `parse` needs. Streaming CLIs print every token delta
   * as its own line; dropping those keeps a long run's buffer small. Unset
   * keeps everything.
   */
  retainLine?(line: string): boolean
  signal?: AbortSignal
  /** Interprets a completed run; only called when not timed out/cancelled. */
  parse(stdout: string, stderr: string, code: number | null): OneShotOutcome
  /** Forwards each tool call and its result to the job's card. */
  onStep?: (step: SubagentStep) => void
}

/**
 * Spawn a one-shot CLI with the prompt on stdin, bounded by the delegate
 * timeout and the caller's signal (both SIGKILL the child), and hand its output
 * to `spec.parse`. Any output counts as activity for the idle timer. Never
 * throws: spawn, timeout, cancel and parse failures all become
 * `{ success:false }`.
 */
export function runOneShotCli(spec: OneShotSpec): Promise<DelegateRunResult> {
  const timeoutMs = resolveTimeoutMs(spec.timeoutMs)
  const loginPath = resolveLoginShellPATH()
  // `DELEGATE_SHELL_ENV` rides into the CLI so its own shell children inherit it.
  const env = {
    ...process.env,
    ...(loginPath ? { PATH: loginPath } : {}),
    ...DELEGATE_SHELL_ENV,
    ...spec.env
  }
  const startedAt = Date.now()
  const dlog = runnerLogger(spec.brand, spec.model, spec.jobId, startedAt)

  const fail = (error: string): DelegateRunResult => failedResult(spec.model, startedAt, error)

  if (spec.signal?.aborted) return Promise.resolve(fail(CANCELLED))

  const idleTimeoutMs = resolveIdleTimeoutMs(spec.idleTimeoutMs)
  const deadline = startDeadline(timeoutMs, idleTimeoutMs, spec.signal)

  let toolCalls = 0
  const logEnd = (result: DelegateRunResult): DelegateRunResult => {
    dlog('end', {
      ok: result.success,
      // A parse failure quotes the CLI's output, which can be reply text.
      ...(result.error !== undefined && {
        error: result.error.replace(/(produced unparseable output):[\s\S]*/, '$1')
      }),
      toolCalls,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens
    })
    return result
  }
  dlog('start', {
    timeoutMs,
    idleTimeoutMs,
    ...spec.grants,
    messageBytes: Buffer.byteLength(spec.stdin)
  })

  return new Promise<DelegateRunResult>((resolve) => {
    let proc: ReturnType<typeof spawn>
    let scope: AgentScopeHandle | null = null
    try {
      const target = resolveSpawnTarget(spec.command, spec.args)
      const wrapped = wrapAgentSpawn(target, {
        role: `delegate-${spec.command}`,
        gated: true
      })
      scope = wrapped.scope
      proc = spawn(wrapped.command, wrapped.args, { env, cwd: spec.cwd })
    } catch (err) {
      // surfaced: resolved as the failed run's "Failed to launch" error
      deadline.dispose()
      resolve(
        logEnd(
          fail(
            `Failed to launch ${spec.command}: ${err instanceof Error ? err.message : String(err)}`
          )
        )
      )
      return
    }

    let stdout = ''
    let stderr = ''
    let overflowed = false
    const appendStdout = (text: string): void => {
      if (overflowed) return
      if (stdout.length + text.length > MAX_ONE_SHOT_STDOUT_CHARS) {
        overflowed = true
        proc.kill('SIGKILL')
        return
      }
      stdout += text
    }
    // With `retainLine`, `toolCalls` or `toolResults`, stdout is framed into lines: each is
    // scanned for tool calls and only the kept ones are stored. The framer holds
    // the unterminated tail until its newline arrives.
    const framer = spec.retainLine || spec.toolCalls || spec.toolResults ? new LineFramer() : null
    // A CLI can print one call on more than one line (a partial, then the whole message).
    const seenCalls = new Set<string>()
    const seenResults = new Set<string>()
    const keep = (line: string): void => {
      for (const call of spec.toolCalls?.(line) ?? []) {
        if (call.callId) {
          if (seenCalls.has(call.callId)) continue
          seenCalls.add(call.callId)
        }
        toolCalls++
        const target = toolTargetPath(call.input)
        dlog('tool', { name: call.name, ...(target !== undefined && { target }) })
        spec.onStep?.({
          kind: 'tool-use',
          timestamp: Date.now(),
          toolName: call.name,
          ...(call.callId && { callId: call.callId }),
          ...(call.input !== undefined && { toolInput: capToolInput(call.input) })
        })
      }
      if (spec.onStep) {
        for (const result of spec.toolResults?.(line) ?? []) {
          // Only for a call this run announced, and only once.
          if (!seenCalls.has(result.callId) || seenResults.has(result.callId)) continue
          seenResults.add(result.callId)
          spec.onStep({
            kind: 'tool-result',
            timestamp: Date.now(),
            callId: result.callId,
            text: result.text.slice(0, MAX_STEP_RESULT_CHARS),
            isError: result.isError
          })
        }
      }
      if (!spec.retainLine || spec.retainLine(line)) appendStdout(line + '\n')
    }
    let settled = false
    const onAbort = (): void => {
      proc.kill('SIGKILL')
    }
    const done = (result: DelegateRunResult): void => {
      if (settled) return
      settled = true
      deadline.dispose()
      deadline.signal.removeEventListener('abort', onAbort)
      resolve(logEnd(result))
    }

    if (deadline.signal.aborted) {
      onAbort()
    } else {
      deadline.signal.addEventListener('abort', onAbort, { once: true })
    }

    proc.stdout?.on('data', (chunk) => {
      deadline.touch()
      if (!framer) {
        appendStdout(chunk.toString())
        return
      }
      framer.push(chunk.toString()).forEach(keep)
    })
    proc.stderr?.on('data', (chunk) => {
      deadline.touch()
      if (stderr.length < MAX_ONE_SHOT_STDERR_CHARS) {
        stderr = (stderr + chunk.toString()).slice(0, MAX_ONE_SHOT_STDERR_CHARS)
      }
    })
    proc.on('error', (err) => {
      done(fail(`${spec.command} failed: ${err.message}`))
    })
    proc.on('close', (code, signal) => {
      const tail = framer?.flush()
      if (tail) keep(tail)
      if (deadline.timedOut()) {
        done(fail(deadline.timeoutMessage()))
        return
      }
      if (spec.signal?.aborted) {
        done(fail(CANCELLED))
        return
      }
      if (overflowed) {
        const mb = MAX_ONE_SHOT_STDOUT_CHARS / (1024 * 1024)
        done(fail(`${spec.command} produced more than ${mb} MB of output and was stopped`))
        return
      }
      const finishParse = (): void => {
        const outcome = spec.parse(stdout, stderr, code)
        if (!outcome.ok) {
          done(fail(outcome.error))
          return
        }
        done({
          success: true,
          text: outcome.text,
          model: spec.model,
          inputTokens: outcome.inputTokens,
          outputTokens: outcome.outputTokens,
          ...(outcome.costUsd !== undefined && { costUsd: outcome.costUsd }),
          ...(outcome.costUnknown && { costUnknown: true }),
          durationMs: Date.now() - startedAt
        })
      }
      if (scope && (signal || (code ?? 0) !== 0)) {
        void scope
          .inspectExit({ code, signal })
          .then((oom) => {
            if (oom.oomKilled) {
              recordAgentOom({
                role: `delegate-${spec.command}`,
                unitName: oom.unitName,
                memoryLimitBytes: oom.memoryLimitBytes,
                memoryPeakBytes: oom.memoryPeakBytes
              })
              done(
                fail(formatAgentOomMessage(spec.command, oom.memoryLimitBytes, oom.memoryPeakBytes))
              )
              return
            }
            finishParse()
          })
          .catch(() => {
            // scope inspection failed: fall back to normal CLI output parsing
            finishParse()
          })
        return
      }
      finishParse()
    })

    // A CLI that exits before draining stdin raises EPIPE here; `close` still
    // reports the real outcome.
    proc.stdin?.on('error', () => {})
    proc.stdin?.end(spec.stdin)
  })
}

/** Shared params for every one-shot CLI runner. */
export interface OneShotDelegateParams {
  model: string
  /** The job's id (`DelegateJobService`), written on every diagnostics line. */
  jobId?: string
  prompt: string
  preload?: PreloadDoc[]
  /** Shell access granted (`agents.delegator.allowBash`). */
  allowBash?: boolean
  /** Effective command allowlist (`agents.delegator.commandAllowlist`); default when omitted. */
  commandAllowlist?: readonly string[]
  /** File writes granted (`needs: ['write']`). Off → Claude denies Write/Edit, Codex is read-only, Cursor denies writes. */
  writable?: boolean
  /** Project root the one-shot runs in; writes are confined to it. */
  cwd?: string
  timeoutMs?: number
  /** No-output budget; 0 turns it off. */
  idleTimeoutMs?: number
  signal?: AbortSignal
  /**
   * The brand's pre-shell hook for this spawn (`adapter.shellGate`), opened by
   * `./index` when `allowBash` is on. Without it the CLI's shell is ungated.
   */
  shellHook?: ShellHookSpawn
  /**
   * Ephemeral companion widget MCP attachment for eligible delegates (WS55-7).
   * Every tool call through this attachment is gated by `KleronMcpService`.
   */
  mcpArgs?: string[]
  mcpEnv?: Record<string, string>
  mcpAllowedTools?: string[]
  /**
   * Take the CLI's tools away where it has a flag for it: Claude gets
   * `--tools ""` and no MCP servers, Codex a read-only sandbox. Cursor has no such flag; the
   * caller withholds the shell and points the run at a scratch directory.
   */
  toolless?: boolean
  /** Forwards each tool call and its result to the job's card. */
  onStep?: (step: SubagentStep) => void
}

/** Argv + env that attach Kleron's shell-gate hook to one CLI spawn. */
export interface ShellHookSpawn {
  args: string[]
  env: Record<string, string>
}

/** `code N: <first 300 chars of stderr, else stdout>`, for exits with no parsed error. */
export function exitError(
  command: string,
  code: number | null,
  stderr: string,
  stdout: string
): string {
  const detail = (stderr.trim() || stdout.trim()).slice(0, 300)
  return `${command} exited with code ${code}${detail ? `: ${detail}` : ''}`
}

/**
 * The `{"type":"result"}` event a `stream-json` run ends on (Claude and Cursor
 * print the same fields there as `json` mode's single object), as raw JSON.
 * Falls back to all of stdout, which is what `json` mode prints.
 */
export function resultEventJson(stdout: string): string {
  const lines = stdout.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim()
    if (!line.includes('"type":"result"')) continue
    try {
      if ((JSON.parse(line) as { type?: unknown }).type === 'result') return line
    } catch {
      // A partial or non-event line that merely mentions the string.
    }
  }
  return stdout
}

/**
 * `retainLine` for the stream-json CLIs: keep the result event and any plain
 * text (a startup error prints no JSON), and drop the per-token events.
 */
export function retainResultLine(line: string): boolean {
  return !line.trimStart().startsWith('{') || line.includes('"type":"result"')
}

// Claude

/** The ids, grants, and step forwarder every one-shot spec repeats. */
export function oneShotDiagnostics(
  brand: string,
  params: OneShotDelegateParams
): Pick<OneShotSpec, 'brand' | 'jobId' | 'grants' | 'onStep'> {
  return {
    brand,
    jobId: params.jobId,
    grants: {
      allowBash: params.allowBash === true,
      writable: params.writable === true,
      toolless: params.toolless === true
    },
    onStep: params.onStep
  }
}
