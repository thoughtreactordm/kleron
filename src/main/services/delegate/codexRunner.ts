// codexRunner.ts — the Codex one-shot delegate (WS23-6): `codex exec --json`.
// Codex flags only. Electron-free.
import { codexDelegateArgs } from './toolCatalog'
import {
  type CliToolCall,
  type CliToolResult,
  composeCliMessage,
  exitError,
  type OneShotDelegateParams,
  type OneShotOutcome,
  runOneShotCli,
  oneShotDiagnostics
} from './cliRunner'
import { parseJsonLine } from '../../util/ndjson'
import type { DelegateRunResult } from './runnerCore'

// Bare name: resolveSpawnTarget walks PATHEXT (`codex.cmd` or `codex.exe`).
const CODEX_COMMAND = 'codex'

/**
 * Parse `codex exec --json` JSONL. The answer is the LAST `agent_message` item
 * (earlier ones narrate progress). Usage comes from `turn.completed`, where
 * `input_tokens` already includes `cached_input_tokens` and `output_tokens`
 * includes reasoning. A `turn.failed` or top-level `error` event is fatal. An
 * `item.completed` of type `error` is only a warning (e.g. missing model
 * metadata). Codex reports no USD cost, so successes carry `costUnknown`.
 */
export function parseCodexOutput(
  stdout: string,
  stderr: string,
  code: number | null
): OneShotOutcome {
  let text = ''
  let failure: string | undefined
  let inputTokens: number | undefined
  let outputTokens: number | undefined
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) continue
    let ev: {
      type?: string
      item?: { type?: string; text?: string }
      usage?: { input_tokens?: number; output_tokens?: number }
      error?: { message?: string }
      message?: string
    }
    try {
      ev = JSON.parse(trimmed)
    } catch {
      // non-JSON stdout line (CLI banner or partial chunk): skip it
      continue
    }
    if (ev.type === 'item.completed' && ev.item?.type === 'agent_message' && ev.item.text) {
      text = ev.item.text
    } else if (ev.type === 'turn.completed' && ev.usage) {
      inputTokens = (inputTokens ?? 0) + (ev.usage.input_tokens ?? 0)
      outputTokens = (outputTokens ?? 0) + (ev.usage.output_tokens ?? 0)
    } else if (ev.type === 'turn.failed') {
      failure = codexErrorMessage(ev.error?.message) ?? failure
    } else if (ev.type === 'error') {
      failure ??= codexErrorMessage(ev.message)
    }
  }
  if (failure) return { ok: false, error: `codex: ${failure}` }
  if (code !== 0) return { ok: false, error: exitError('codex', code, stderr, stdout) }
  text = text.trim()
  if (!text) return { ok: false, error: 'codex produced no result.' }
  return { ok: true, text, inputTokens, outputTokens, costUnknown: true }
}

/** Codex wraps API errors as a JSON string; surface the inner message when it does. */
function codexErrorMessage(message: string | undefined): string | undefined {
  if (!message) return undefined
  try {
    const inner = JSON.parse(message) as { error?: { message?: string } }
    return inner.error?.message ?? message
  } catch {
    // message is plain text, not a wrapped JSON error: use it as is
    return message
  }
}

/**
 * The tool call on one line of `codex exec --json`: an `item.started` that is
 * not prose. A file change names its first path; a command is counted by kind
 * only, since its text stays out of the log.
 */
export function codexToolCalls(line: string): CliToolCall[] {
  if (!line.includes('"item.started"')) return []
  const ev = parseJsonLine<{
    type?: string
    item?: { id?: unknown; type?: unknown; changes?: Array<{ path?: unknown }> }
  }>(line)
  const item = ev?.item
  if (ev?.type !== 'item.started' || !item || typeof item.type !== 'string') return []
  if (item.type === 'agent_message' || item.type === 'reasoning') return []
  const path = Array.isArray(item.changes) ? item.changes[0]?.path : undefined
  return [
    {
      name: item.type,
      ...(typeof item.id === 'string' && { callId: item.id }),
      ...(typeof path === 'string' && { input: { path } })
    }
  ]
}

/**
 * The tool outcome on one line of `codex exec --json`: an `item.completed` event
 * for a previously started tool item.
 */
export function codexToolResults(line: string): CliToolResult[] {
  if (!line.includes('"item.completed"')) return []
  const ev = parseJsonLine<{
    type?: string
    item?: { id?: unknown; type?: unknown; status?: unknown }
  }>(line)
  const item = ev?.item
  if (
    ev?.type !== 'item.completed' ||
    !item ||
    typeof item.id !== 'string' ||
    typeof item.type !== 'string'
  ) {
    return []
  }
  if (item.type === 'agent_message' || item.type === 'reasoning') return []
  return [{ callId: item.id, text: '', isError: item.status === 'failed' }]
}

/** Runs a Codex one-shot. Flags and sandboxing are in `codexDelegateArgs`. Never throws. */
export function runCodexDelegate(params: OneShotDelegateParams): Promise<DelegateRunResult> {
  return runOneShotCli({
    ...oneShotDiagnostics('codex', params),
    toolCalls: codexToolCalls,
    toolResults: codexToolResults,
    command: CODEX_COMMAND,
    args: codexDelegateArgs(
      params.model,
      params.allowBash === true,
      params.cwd,
      params.shellHook?.args,
      params.toolless === true,
      params.writable === true,
      params.toolless ? [] : (params.mcpArgs ?? [])
    ),
    model: params.model,
    stdin: composeCliMessage(params),
    cwd: params.cwd,
    env:
      params.shellHook?.env || params.mcpEnv
        ? { ...params.shellHook?.env, ...params.mcpEnv }
        : undefined,
    timeoutMs: params.timeoutMs,
    idleTimeoutMs: params.idleTimeoutMs,
    signal: params.signal,
    parse: parseCodexOutput
  })
}

// Cursor
