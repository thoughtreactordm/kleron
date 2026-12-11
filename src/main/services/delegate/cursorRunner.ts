// cursorRunner.ts — the Cursor one-shot delegate (WS23-6): `agent -p
// --output-format stream-json`. Cursor flags only. Electron-free.
import { promises as fs } from 'fs'
import { join } from 'path'
import { cursorDelegateArgs, cursorDelegateConfig } from './toolCatalog'
import {
  type CliToolCall,
  type CliToolResult,
  composeCliMessage,
  exitError,
  type OneShotDelegateParams,
  type OneShotOutcome,
  resultEventJson,
  retainResultLine,
  runOneShotCli,
  oneShotDiagnostics
} from './cliRunner'
import { parseJsonLine } from '../../util/ndjson'
import { type DelegateRunResult, runnerLogger } from './runnerCore'

export interface CursorDelegateParams extends OneShotDelegateParams {
  /**
   * Kleron-owned directory the runner points `CURSOR_CONFIG_DIR` at. Its
   * A `bash-*-write-*` subdir gets a fresh `cli-config.json`
   * (`cursorDelegateConfig`) before every run. Separate dirs per policy so
   * concurrent jobs never rewrite each other's gate.
   */
  configDir: string
}

/** The subset of `agent -p --output-format json` output we consume. */
interface CursorJsonResult {
  type?: string
  subtype?: string
  is_error?: boolean
  result?: string
  usage?: {
    inputTokens?: number
    outputTokens?: number
    cacheReadTokens?: number
    cacheWriteTokens?: number
  }
}

/**
 * Parse `agent -p --output-format stream-json`: its closing `{type:'result'}`
 * event (or `json` mode's lone object). Input
 * tokens exclude the cache fields, so all three are summed, as for Claude.
 * Startup failures (e.g. an unknown model) print plain text and exit 1. No USD
 * cost is reported, so successes carry `costUnknown`.
 */
export function parseCursorOutput(
  stdout: string,
  stderr: string,
  code: number | null
): OneShotOutcome {
  let parsed: CursorJsonResult | undefined
  try {
    parsed = JSON.parse(resultEventJson(stdout)) as CursorJsonResult
  } catch {
    // no parseable result event: handled just below as a failed outcome with the raw output
    parsed = undefined
  }
  if (!parsed || typeof parsed !== 'object') {
    return {
      ok: false,
      error:
        code !== 0
          ? exitError('cursor agent', code, stderr, stdout)
          : `cursor agent produced unparseable output: ${stdout.trim().slice(0, 200)}`
    }
  }
  const text = (parsed.result ?? '').trim()
  if (parsed.is_error || parsed.subtype !== 'success' || !text) {
    return { ok: false, error: text || exitError('cursor agent', code, stderr, '') }
  }
  const usage = parsed.usage
  return {
    ok: true,
    text,
    inputTokens: usage
      ? (usage.inputTokens ?? 0) + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0)
      : undefined,
    outputTokens: usage?.outputTokens,
    costUnknown: true
  }
}

/**
 * The tool call on one line of `agent -p --output-format stream-json`: a
 * `tool_call` event with subtype `started`. Its `tool_call` object has one key
 * naming the tool (`readToolCall`, `writeToolCall`, ...) over `{ args }`, or
 * `function` over `{ name, arguments }`.
 */
export function cursorToolCalls(line: string): CliToolCall[] {
  if (!line.includes('"tool_call"') || !line.includes('"started"')) return []
  const ev = parseJsonLine<{
    type?: string
    subtype?: string
    call_id?: unknown
    tool_call?: Record<string, { args?: unknown; name?: unknown; arguments?: unknown } | undefined>
  }>(line)
  if (ev?.type !== 'tool_call' || ev.subtype !== 'started' || !ev.tool_call) return []
  const key = Object.keys(ev.tool_call)[0]
  const body = key ? ev.tool_call[key] : undefined
  if (!key || !body) return []
  const fn = key === 'function'
  return [
    {
      name: fn && typeof body.name === 'string' ? body.name : key.replace(/ToolCall$/, ''),
      ...(typeof ev.call_id === 'string' && { callId: ev.call_id }),
      input: fn ? body.arguments : body.args
    }
  ]
}

/**
 * The tool outcome on one line of `agent -p --output-format stream-json`: a
 * completed `tool_call` event.
 */
export function cursorToolResults(line: string): CliToolResult[] {
  if (!line.includes('"tool_call"') || !line.includes('"completed"')) return []
  const ev = parseJsonLine<{
    type?: string
    subtype?: string
    call_id?: unknown
  }>(line)
  if (ev?.type !== 'tool_call' || ev.subtype !== 'completed' || typeof ev.call_id !== 'string') {
    return []
  }
  return [{ callId: ev.call_id, text: '', isError: false }]
}

/**
 * Run a Cursor CLI one-shot. Flags are in `cursorDelegateArgs`. The shell gate
 * is the `cli-config.json` written here, because Cursor has no flag for it. If
 * that config can't be written, the run is refused rather than run on the
 * user's own (unrestricted) config. Never throws.
 */
export async function runCursorDelegate(params: CursorDelegateParams): Promise<DelegateRunResult> {
  const allowBash = params.allowBash === true
  const writable = params.writable === true
  // Separate dirs per policy: concurrent jobs never rewrite each other's gate.
  const configDir = join(
    params.configDir,
    `bash-${allowBash ? 'on' : 'off'}-write-${writable ? 'on' : 'off'}`
  )
  try {
    await fs.mkdir(configDir, { recursive: true })
    await fs.writeFile(
      join(configDir, 'cli-config.json'),
      JSON.stringify(cursorDelegateConfig(allowBash, writable), null, 2)
    )
  } catch (err) {
    // surfaced: returned as the failed run's error (and logged on the runner's end line)
    const error = `Refusing to run the Cursor delegate: could not write its permissions config (${
      err instanceof Error ? err.message : String(err)
    }).`
    runnerLogger('cursor', params.model, params.jobId, Date.now())('end', { ok: false, error })
    return { success: false, text: '', model: params.model, durationMs: 0, error }
  }
  return runOneShotCli({
    ...oneShotDiagnostics('cursor', params),
    toolCalls: cursorToolCalls,
    toolResults: cursorToolResults,
    command: 'agent',
    args: [
      ...cursorDelegateArgs(params.model, params.cwd),
      ...(params.shellHook?.args ?? []),
      ...(params.toolless ? [] : (params.mcpArgs ?? []))
    ],
    model: params.model,
    stdin: composeCliMessage(params),
    cwd: params.cwd,
    env: { ...params.shellHook?.env, ...params.mcpEnv, CURSOR_CONFIG_DIR: configDir },
    timeoutMs: params.timeoutMs,
    idleTimeoutMs: params.idleTimeoutMs,
    retainLine: retainResultLine,
    signal: params.signal,
    parse: parseCursorOutput
  })
}

// ── Antigravity (`agy acp`) runner ───────────────────────────────────────────
