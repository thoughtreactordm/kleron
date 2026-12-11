// claudeRunner.ts — the Claude one-shot delegate: `claude -p --output-format
// stream-json`, whose result event yields `.result`, `.usage` and
// `.total_cost_usd`. Claude flags only. Electron-free.
import { claudeDelegatePermissionArgs } from './toolCatalog'
import {
  type CliToolCall,
  type CliToolResult,
  composeCliMessage,
  type OneShotDelegateParams,
  type OneShotOutcome,
  resultEventJson,
  retainResultLine,
  runOneShotCli,
  oneShotDiagnostics
} from './cliRunner'
import { parseJsonLine } from '../../util/ndjson'
import type { DelegateRunResult } from './runnerCore'

/** Params for the Claude runner. `allowBash` adds `Bash` to the allowlist. */
export type ClaudeDelegateParams = OneShotDelegateParams

/** The subset of `claude -p --output-format json` output we consume. */
interface ClaudeJsonResult {
  result?: string
  is_error?: boolean
  total_cost_usd?: number
  usage?: {
    input_tokens?: number
    output_tokens?: number
    cache_creation_input_tokens?: number
    cache_read_input_tokens?: number
  }
}

export function parseClaudeOutput(
  stdout: string,
  stderr: string,
  code: number | null
): OneShotOutcome {
  if (code !== 0)
    return { ok: false, error: `claude exited with code ${code}: ${stderr.trim().slice(0, 300)}` }
  let parsed: ClaudeJsonResult
  try {
    parsed = JSON.parse(resultEventJson(stdout)) as ClaudeJsonResult
  } catch {
    // surfaced: becomes the failed outcome's error
    return {
      ok: false,
      error: `claude produced unparseable output: ${stdout.trim().slice(0, 200)}`
    }
  }
  const text = (parsed.result ?? '').trim()
  if (parsed.is_error || !text) return { ok: false, error: text || 'claude produced no result.' }
  const usage = parsed.usage
  return {
    ok: true,
    text,
    // `input_tokens` excludes cached prompt tokens — the preloaded context
    // lands in the cache fields, so sum all three for the real input size.
    inputTokens: usage
      ? (usage.input_tokens ?? 0) +
        (usage.cache_creation_input_tokens ?? 0) +
        (usage.cache_read_input_tokens ?? 0)
      : undefined,
    outputTokens: usage?.output_tokens,
    costUsd: parsed.total_cost_usd
  }
}

/**
 * The tool calls on one line of `claude -p --output-format stream-json`: the
 * `tool_use` blocks of a whole assistant message. The per-token `stream_event`
 * lines are turned away by their prefix, unparsed.
 */
export function claudeToolCalls(line: string): CliToolCall[] {
  if (!line.startsWith('{"type":"assistant"') || !line.includes('"tool_use"')) return []
  const content = parseJsonLine<{ message?: { content?: unknown } }>(line)?.message?.content
  if (!Array.isArray(content)) return []
  return content.flatMap(
    (block: { type?: unknown; id?: unknown; name?: unknown; input?: unknown }) =>
      block?.type === 'tool_use' && typeof block.name === 'string'
        ? [
            {
              name: block.name,
              ...(typeof block.id === 'string' && { callId: block.id }),
              input: block.input
            }
          ]
        : []
  )
}

/**
 * The tool results on one line of `claude -p --output-format stream-json`: the
 * `tool_result` blocks of a user turn echoing tool outcomes.
 */
export function claudeToolResults(line: string): CliToolResult[] {
  if (!line.startsWith('{"type":"user"') || !line.includes('"tool_result"')) return []
  const content = parseJsonLine<{ message?: { content?: unknown } }>(line)?.message?.content
  if (!Array.isArray(content)) return []
  return content.flatMap(
    (block: { type?: unknown; tool_use_id?: unknown; content?: unknown; is_error?: unknown }) => {
      if (block?.type !== 'tool_result' || typeof block.tool_use_id !== 'string') return []
      let text = ''
      if (typeof block.content === 'string') {
        text = block.content
      } else if (Array.isArray(block.content)) {
        text = block.content
          .flatMap((item: { type?: unknown; text?: unknown }) =>
            item?.type === 'text' && typeof item.text === 'string' ? [item.text] : []
          )
          .join('\n')
      }
      return [
        {
          callId: block.tool_use_id,
          text,
          isError: block.is_error === true
        }
      ]
    }
  )
}

/**
 * Run a Claude CLI one-shot (`claude -p --output-format stream-json --model <m>`)
 * and return its result + real token/cost usage. It streams so the idle timer
 * sees every token (`--include-partial-messages`; a long tool input would
 * otherwise arrive as one silent message), and `parse` reads only the closing
 * result event. The permission flags
 * (`claudeDelegatePermissionArgs`) mirror the KRA catalog: reads + write/edit
 * pre-approved, `Bash` denied outright unless `allowBash` — the CLI's default
 * headless permissions decline every write, so without them a "writeable
 * delegate" could not write (WS14-10; this is the permission answer
 * [[delegator-design]] left open). Never throws.
 */
export function runClaudeDelegate(params: ClaudeDelegateParams): Promise<DelegateRunResult> {
  return runOneShotCli({
    ...oneShotDiagnostics('claude', params),
    toolCalls: claudeToolCalls,
    toolResults: claudeToolResults,
    command: 'claude',
    args: [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--model',
      params.model,
      ...(params.toolless
        ? ['--strict-mcp-config', '--tools', '']
        : [
            ...claudeDelegatePermissionArgs(
              params.allowBash === true,
              params.writable === true,
              params.mcpAllowedTools
            ),
            ...(params.shellHook?.args ?? []),
            ...(params.mcpArgs ?? [])
          ])
    ],
    model: params.model,
    stdin: composeCliMessage(params),
    cwd: params.cwd,
    env:
      params.shellHook?.env || params.mcpEnv
        ? { ...params.shellHook?.env, ...params.mcpEnv }
        : undefined,
    timeoutMs: params.timeoutMs,
    idleTimeoutMs: params.idleTimeoutMs,
    retainLine: retainResultLine,
    signal: params.signal,
    parse: parseClaudeOutput
  })
}

// Codex
