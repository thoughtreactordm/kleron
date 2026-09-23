// runners.ts — the bounded, one-shot delegate execution primitives (WS7-1).
//
// A delegate takes a prompt (plus optional preloaded context) and returns a
// single structured result: `{ text, tokens, cost? }`. Runners:
//   • KRA bounded runner — for every HTTP-agentic brand (Ollama, OpenRouter,
//     Vercel AI Gateway). Drives the shared `runLoop` (the http-agentic tool
//     loop) with a FRESH message array, a text-collecting emitter, a caller-built
//     tool subset, its own AbortController + wall-clock timeout, and a low
//     iteration cap. This is the awaitable run API that `HttpAgenticSession`
//     (persistent/broadcast-only) never exposed.
//   • Claude one-shot runner — a `claude -p --output-format json` subprocess
//     yielding `.result`, `.usage`, and `.total_cost_usd`.
//
// This module is deliberately electron-import-free so it is unit-testable (vitest
// has no electron stub — see [[vitest-no-electron-stub]]). The electron-bound
// wiring (provider resolution, the tool catalog + wiki tools, reading files/wiki
// docs for preload) lives in `./index`, which injects `provider`, `tools`, and
// `runTool` into the KRA runner. See [[delegator-design]] (Q1, Q2).

import { spawn } from 'child_process'
import { AntigravityServerManager } from '../../adapters/antigravity/AntigravityServerManager'
import { AntigravityCascadeClient } from '../../adapters/antigravity/AntigravityCascadeClient'
import {
  AntigravityCascadeProtocol,
  type CascadeInteractionHandler
} from '../../adapters/antigravity/AntigravityCascadeProtocol'
import { applyAntigravityServerConfig } from '../../adapters/antigravity/serverConfig'
import { runLoop, type RunLoopArgs, type TurnEmitter } from '../../adapters/http-agentic/loop'
import { isToolRejection, providerErrorPayload } from '../../adapters/http-agentic/providerErrors'
import { flattenToolHistory } from '../../adapters/http-agentic/request'
import { coreMarkerGrammarLines } from '../../adapters/http-agentic/tools/markerVerbTools'
import { resolveLoginShellPATH } from '../shells'
import { claudeDelegatePermissionArgs, delegateMarkerTool } from './toolCatalog'
import type { HttpProvider } from '../../adapters/http-agentic/providers/types'
import type { ChatMessage, ToolCall, ToolDefinition } from '../../adapters/http-agentic/request'
import type { ToolResult } from '../../adapters/http-agentic/tools/dispatcher'
import type { SubagentStep } from '../../../shared/streamEvents'
import type { MarkerDirective } from '../../../shared/adapters/markerGrammar'

// ── Shared shapes / defaults ─────────────────────────────────────────────────

/** The single structured result every runner returns to the caller. */
export interface DelegateRunResult {
  success: boolean
  /** The delegate's final answer (empty string on hard failure). */
  text: string
  /** The model that ran, echoed back for surfacing (brand prefix stripped). */
  model: string
  inputTokens?: number
  outputTokens?: number
  /**
   * Real USD cost as reported by the provider: Claude one-shots, OpenRouter
   * (`usage.cost`), Vercel AI Gateway when it returns one. Never synthesized
   * from tokens — Ollama and cost-less responses leave it undefined.
   */
  costUsd?: number
  durationMs: number
  /** Present when success is false: a surfaced, human-readable reason. */
  error?: string
}

/** A named blob preloaded into the delegate's context before the prompt. */
export interface PreloadDoc {
  label: string
  content: string
}

export const DELEGATE_DEFAULTS = {
  /** Default job wall-clock, and the hard cap the caller may request up to. */
  timeoutMs: 120_000,
  maxTimeoutMs: 600_000,
  /** Delegate tool loop guard (design: low, bounded). */
  maxIterations: 10,
  /** Total bytes of preloaded context injected before the prompt (size-capped). */
  maxPreloadBytes: 200_000
} as const

/**
 * The delegate's system prompt. It may read and it may write/edit files inside the
 * project root; shell access rides `allowBash` (off by default), so the prompt says
 * so explicitly rather than letting the model burn iterations on a refused `bash`.
 * Tool-less models (`useMarkers`) are also taught the core marker grammar — the
 * only way they can act.
 */
export function delegateSystemPrompt(allowBash: boolean, useMarkers = false): string {
  const base =
    'You are a delegate sub-agent handling one bounded task for another agent. Use the ' +
    'tools to gather exactly what you need, then reply with a single concise, self-contained ' +
    'answer to the request. Do not ask clarifying questions — work with what is available. ' +
    'You may read, create and edit files, but only inside the project directory — paths ' +
    'outside it are rejected. ' +
    (allowBash
      ? 'You may run shell commands in the project directory.'
      : 'You cannot run shell commands — do not attempt it.') +
    ' When the task asks for a file to be written, write it and then report what you did ' +
    'rather than pasting the whole file back.'
  if (!useMarkers) return base
  return [base, '', ...coreMarkerGrammarLines({ bash: allowBash })].join('\n')
}

/**
 * Format preloaded docs into one leading context block, capped at
 * `maxPreloadBytes` total (later docs are dropped / truncated once the budget is
 * spent). Returns '' when there is nothing to preload. Pure — shared by both runners.
 */
export function formatPreload(
  docs: PreloadDoc[] | undefined,
  maxBytes: number = DELEGATE_DEFAULTS.maxPreloadBytes
): string {
  if (!docs || docs.length === 0) return ''
  const parts: string[] = []
  let budget = maxBytes
  for (const doc of docs) {
    if (budget <= 0) break
    const head = `--- ${doc.label} ---\n`
    const room = budget - head.length
    if (room <= 0) break
    const body =
      doc.content.length > room ? doc.content.slice(0, room) + '\n…(truncated)' : doc.content
    parts.push(head + body)
    budget -= head.length + body.length
  }
  if (parts.length === 0) return ''
  return 'Reference material for the task below:\n\n' + parts.join('\n\n') + '\n\n'
}

/** Clamp a caller-requested timeout to the [0, cap] range, falling back to the default. */
export function resolveTimeoutMs(requested?: number): number {
  if (typeof requested !== 'number' || !Number.isFinite(requested) || requested <= 0) {
    return DELEGATE_DEFAULTS.timeoutMs
  }
  return Math.min(requested, DELEGATE_DEFAULTS.maxTimeoutMs)
}

// ── KRA bounded runner (every HTTP-agentic brand with a wired provider) ──────

export interface KraDelegateParams {
  provider: HttpProvider
  model: string
  prompt: string
  /** Tool catalog advertised to the delegate (assembled by the caller). */
  tools: ToolDefinition[]
  /**
   * The model can't take native `tools[]` (probed by the caller): drive the loop
   * through the marker grammar instead, as chat does. A native run whose
   * upstream rejects tools mid-flight also drops to this path.
   */
  useMarkers?: boolean
  /** Executes one tool call — dispatches core read/write tools + wiki tools (caller-owned). */
  runTool(call: ToolCall): Promise<ToolResult>
  preload?: PreloadDoc[]
  /** Shell access granted (`agents.delegator.allowBash`) — reflected in the system prompt. */
  allowBash?: boolean
  temperature?: number
  numCtx?: number
  timeoutMs?: number
  maxIterations?: number
  /** Optional external abort, composed with the wall-clock timeout. */
  signal?: AbortSignal
  /**
   * Forwards the delegate's own activity as it happens, as the same
   * `SubagentStep` shape Claude-native and Antigravity children already emit —
   * so a delegate's card fills its Activity section from the same store and
   * renders through the same components, with no parallel pipeline.
   */
  onStep?: (step: SubagentStep) => void
}

/** Matches the cap Antigravity's session applies to a tool result before emitting. */
const MAX_STEP_RESULT_CHARS = 2000

/**
 * Run one bounded delegate turn over the http-agentic loop and return its
 * result. Never throws — an abort, timeout, or provider error becomes a
 * `{ success: false, error }`. Token totals (and any reported cost) are summed
 * across the loop's calls.
 */
export async function runKraDelegate(params: KraDelegateParams): Promise<DelegateRunResult> {
  const timeoutMs = resolveTimeoutMs(params.timeoutMs)
  if (params.signal?.aborted) {
    return {
      success: false,
      text: '',
      model: params.model,
      durationMs: 0,
      error: 'Delegate was cancelled.'
    }
  }
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  const onExternalAbort = (): void => controller.abort()
  params.signal?.addEventListener('abort', onExternalAbort, { once: true })

  const allowBash = params.allowBash === true
  let useMarkers = params.useMarkers === true
  const messages: ChatMessage[] = [
    { role: 'system', content: delegateSystemPrompt(allowBash, useMarkers) }
  ]
  const preloadBlock = formatPreload(params.preload)
  messages.push({ role: 'user', content: preloadBlock + params.prompt })

  let inputTokens = 0
  let outputTokens = 0
  let costUsd: number | undefined

  // `TurnEmitter.text` fires per streamed token, but the established rail is one
  // step per LOGICAL unit (Claude's stream-json blocks, Antigravity's planner
  // responses), so deltas are coalesced and flushed only when a tool call ends
  // the run of prose.
  //
  // The turn's FINAL prose is deliberately never flushed: it is what
  // `lastAssistantText` returns as the run's `text`, which the card already
  // renders under "Result". Flushing it here too would print the delegate's
  // answer twice, once as its last activity and once as its result.
  const onStep = params.onStep
  let pendingText = ''
  const flushText = (): void => {
    if (!onStep) {
      pendingText = ''
      return
    }
    const text = pendingText.trim()
    pendingText = ''
    if (text.length === 0) return
    onStep({ kind: 'text', timestamp: Date.now(), text })
  }

  const emit: TurnEmitter = {
    text: (delta) => {
      if (onStep) pendingText += delta
    },
    usage: (u) => {
      inputTokens += u.inputTokens ?? 0
      outputTokens += u.outputTokens ?? 0
      if (u.costUsd !== undefined) costUsd = (costUsd ?? 0) + u.costUsd
    }
  }

  // Wraps the caller's dispatcher so the announce/result pair is emitted around
  // the real call, sharing the provider's own `call.id` so the renderer joins
  // them into one tool card exactly like any other subagent's.
  const runTool = onStep
    ? async (call: ToolCall): Promise<ToolResult> => {
        flushText()
        let toolInput: unknown
        try {
          toolInput = call.function.arguments ? JSON.parse(call.function.arguments) : {}
        } catch {
          // Unparseable arguments still deserve a visible card; the name alone
          // is more use than dropping the step.
          toolInput = undefined
        }
        onStep({
          kind: 'tool-use',
          timestamp: Date.now(),
          toolName: call.function.name,
          callId: call.id,
          ...(toolInput !== undefined && { toolInput })
        })
        const result = await params.runTool(call)
        onStep({
          kind: 'tool-result',
          timestamp: Date.now(),
          callId: call.id,
          text: result.content.slice(0, MAX_STEP_RESULT_CHARS),
          isError: result.isError
        })
        return result
      }
    : params.runTool

  // Tool-less path: a directive becomes a synthetic ToolCall through the same
  // `runTool` (guard, step cards, dispatch) as a native call.
  let markerSeq = 0
  const runMarkerDirective = async (directive: MarkerDirective): Promise<ToolResult> => {
    const name = delegateMarkerTool(directive.verb)
    if (!name) {
      return {
        content: `The ${directive.verb} directive is not available to delegates.`,
        isError: true
      }
    }
    return runTool({
      id: `marker-${++markerSeq}`,
      type: 'function',
      function: { name, arguments: JSON.stringify(directive.payload ?? {}) }
    })
  }

  const loopArgs = (markers: boolean): RunLoopArgs => ({
    provider: params.provider,
    model: params.model,
    messages,
    tools: markers ? [] : params.tools,
    temperature: params.temperature,
    numCtx: params.numCtx,
    signal: controller.signal,
    emit,
    runTool,
    maxIterations: params.maxIterations ?? DELEGATE_DEFAULTS.maxIterations,
    ...(markers ? { runMarkerDirective } : {})
  })

  const startedAt = Date.now()
  try {
    try {
      await runLoop(loopArgs(useMarkers))
    } catch (err) {
      // The catalog advertised tools but the upstream refused them (and the
      // provider couldn't reroute): continue on the marker grammar, as chat does.
      if (useMarkers || controller.signal.aborted || !isToolRejection(err)) throw err
      useMarkers = true
      flattenToolHistory(messages)
      messages[0] = { role: 'system', content: delegateSystemPrompt(allowBash, true) }
      await runLoop(loopArgs(true))
    }
    const text = lastAssistantText(messages)
    return {
      success: true,
      text,
      model: params.model,
      inputTokens,
      outputTokens,
      ...(costUsd !== undefined && { costUsd }),
      durationMs: Date.now() - startedAt
    }
  } catch (err) {
    const error = timedOut
      ? `Delegate timed out after ${Math.round(timeoutMs / 1000)}s.`
      : params.signal?.aborted
        ? 'Delegate was cancelled.'
        : providerErrorPayload(params.provider.id, err).message
    return {
      success: false,
      text: '',
      model: params.model,
      inputTokens,
      outputTokens,
      ...(costUsd !== undefined && { costUsd }),
      durationMs: Date.now() - startedAt,
      error
    }
  } finally {
    clearTimeout(timer)
    params.signal?.removeEventListener('abort', onExternalAbort)
  }
}

/** The final assistant answer from a completed loop history (last assistant turn). */
function lastAssistantText(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'assistant') return messages[i].content.trim()
  }
  return ''
}

// ── Claude one-shot runner ───────────────────────────────────────────────────

export interface ClaudeDelegateParams {
  model: string
  prompt: string
  preload?: PreloadDoc[]
  /** Shell access granted (`agents.delegator.allowBash`) — adds `Bash` to the allowlist. */
  allowBash?: boolean
  /** Project root the one-shot runs in; writes resolve against it. */
  cwd?: string
  timeoutMs?: number
  signal?: AbortSignal
}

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

/**
 * Run a Claude CLI one-shot (`claude -p --output-format json --model <m>`) and
 * return its result + real token/cost usage. The permission flags
 * (`claudeDelegatePermissionArgs`) mirror the KRA catalog: reads + write/edit
 * pre-approved, `Bash` denied outright unless `allowBash` — the CLI's default
 * headless permissions decline every write, so without them a "writeable
 * delegate" could not write (WS14-10; this is the permission answer
 * [[delegator-design]] left open). Never throws — spawn/timeout/parse failures
 * become `{ success:false }`.
 */
export function runClaudeDelegate(params: ClaudeDelegateParams): Promise<DelegateRunResult> {
  const timeoutMs = resolveTimeoutMs(params.timeoutMs)
  const stdin = formatPreload(params.preload) + params.prompt
  const args = [
    '-p',
    '--output-format',
    'json',
    '--model',
    params.model,
    ...claudeDelegatePermissionArgs(params.allowBash === true)
  ]
  const loginPath = resolveLoginShellPATH()
  const env = { ...process.env, ...(loginPath ? { PATH: loginPath } : {}) }
  const startedAt = Date.now()

  const fail = (error: string): DelegateRunResult => ({
    success: false,
    text: '',
    model: params.model,
    durationMs: Date.now() - startedAt,
    error
  })

  return new Promise<DelegateRunResult>((resolve) => {
    let proc: ReturnType<typeof spawn>
    try {
      proc = spawn('claude', args, { env, cwd: params.cwd })
    } catch (err) {
      resolve(fail(`Failed to launch claude: ${err instanceof Error ? err.message : String(err)}`))
      return
    }

    let stdout = ''
    let stderr = ''
    let settled = false
    const done = (result: DelegateRunResult): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      params.signal?.removeEventListener('abort', onAbort)
      resolve(result)
    }

    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      proc.kill('SIGKILL')
    }, timeoutMs)
    const onAbort = (): void => {
      proc.kill('SIGKILL')
    }
    params.signal?.addEventListener('abort', onAbort, { once: true })

    proc.stdout?.on('data', (chunk) => {
      stdout += chunk.toString()
    })
    proc.stderr?.on('data', (chunk) => {
      stderr += chunk.toString()
    })
    proc.on('error', (err) => {
      done(fail(`claude failed: ${err.message}`))
    })
    proc.on('close', (code) => {
      if (timedOut) {
        done(fail(`Delegate timed out after ${Math.round(timeoutMs / 1000)}s.`))
        return
      }
      if (params.signal?.aborted) {
        done(fail('Delegate was cancelled.'))
        return
      }
      if (code !== 0) {
        done(fail(`claude exited with code ${code}: ${stderr.trim().slice(0, 300)}`))
        return
      }
      let parsed: ClaudeJsonResult
      try {
        parsed = JSON.parse(stdout) as ClaudeJsonResult
      } catch {
        done(fail(`claude produced unparseable output: ${stdout.trim().slice(0, 200)}`))
        return
      }
      const text = (parsed.result ?? '').trim()
      const usage = parsed.usage
      // `input_tokens` excludes cached prompt tokens — the preloaded context
      // lands in the cache fields, so sum all three for the real input size.
      const inputTokens = usage
        ? (usage.input_tokens ?? 0) +
          (usage.cache_creation_input_tokens ?? 0) +
          (usage.cache_read_input_tokens ?? 0)
        : undefined
      if (parsed.is_error || !text) {
        done(fail(text || 'claude produced no result.'))
        return
      }
      done({
        success: true,
        text,
        model: params.model,
        inputTokens,
        outputTokens: parsed.usage?.output_tokens,
        costUsd: parsed.total_cost_usd,
        durationMs: Date.now() - startedAt
      })
    })

    proc.stdin?.end(stdin)
  })
}

// -- Antigravity runner --

export interface AntigravityDelegateParams {
  model: string
  prompt: string
  preload?: PreloadDoc[]
  /** Shell access granted (`agents.delegator.allowBash`) — gates native `run_command`. */
  allowBash?: boolean
  cwd?: string
  timeoutMs?: number
  signal?: AbortSignal
}

/**
 * `allowBash: false` interaction handler: runs the turn in `'ask'` mode (see
 * `toInteractionMode`/`buildInteractionHandler` in `session.ts`) so a native
 * `run_command` step parks in `CORTEX_STEP_STATUS_WAITING` instead of
 * executing under the client's `'auto-allow'` default, then denies it
 * outright — a delegate promised no shell access must not get one just
 * because nothing ever asked. Any other `requestedInteraction` kind is
 * declined (returns null), the same way `AntigravitySession` declines it: a
 * plain allow/deny can't answer most of those meaningfully anyway. `'ask'`
 * gates `run_command` only, not `write_to_file` — delegates may still author
 * files, matching `delegateSystemPrompt`'s own promise.
 */
function denyShellInteractionHandler(): CascadeInteractionHandler {
  return async (req) => {
    if (req.kind !== 'permission') return null
    return {
      permission: {
        allow: false,
        userDenyInstruction: 'Shell commands are disabled for this delegate (allowBash is off).'
      }
    }
  }
}

/**
 * Run one bounded Cascade turn and return its result. Never throws — an
 * abort, timeout, provider error, or `error` event all become
 * `{ success: false, error }`. Mirrors `runKraDelegate`'s wall-clock shape: a
 * timer + `AbortController` composed with the caller's `signal`, both fed to
 * every cascade call so a slow/wedged turn is actually bounded rather than
 * just the per-poll RPCs (`protocol.run`'s own `timeoutMs` is a per-step
 * pending budget, not a turn-total one — see its header). Any exit that did
 * not consume the protocol's `complete` event — abort, timeout, thrown error,
 * a bare `error` event — cancels the cascade server-side in `finally`
 * (fire-and-forget) so it is never left running orphaned.
 */
export async function runAntigravityDelegate(
  params: AntigravityDelegateParams
): Promise<DelegateRunResult> {
  const timeoutMs = resolveTimeoutMs(params.timeoutMs)
  const startedAt = Date.now()

  const fail = (error: string): DelegateRunResult => ({
    success: false,
    text: '',
    model: params.model,
    durationMs: Date.now() - startedAt,
    error
  })

  if (params.signal?.aborted) {
    return fail('Delegate was cancelled.')
  }

  const server = AntigravityServerManager.shared()
  applyAntigravityServerConfig(server)
  const client = new AntigravityCascadeClient(server)

  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  const onExternalAbort = (): void => controller.abort()
  params.signal?.addEventListener('abort', onExternalAbort, { once: true })

  const allowBash = params.allowBash === true
  const cwd = params.cwd ?? process.cwd()
  let cascadeId: string | undefined
  let completed = false

  try {
    let started: { cascadeId: string }
    try {
      started = await client.startCascade(cwd, params.model, 30000, controller.signal)
    } catch (err) {
      if (timedOut) return fail(`Delegate timed out after ${Math.round(timeoutMs / 1000)}s.`)
      if (controller.signal.aborted) return fail('Delegate was cancelled.')
      return fail(`Failed to start cascade: ${err}`)
    }
    cascadeId = started.cascadeId

    const protocol = allowBash
      ? new AntigravityCascadeProtocol({ cascadeClient: client })
      : new AntigravityCascadeProtocol({
          cascadeClient: client,
          interactionHandler: denyShellInteractionHandler()
        })

    const userMessage = formatPreload(params.preload) + params.prompt
    const systemPrompt = delegateSystemPrompt(allowBash)

    let text = ''
    let sawError: string | null = null
    let caughtErr: unknown = null

    try {
      for await (const ev of protocol.run({
        cascadeId,
        modelKeyOrEnum: params.model,
        userMessage,
        systemPrompt,
        maxGeneratorInvocations: DELEGATE_DEFAULTS.maxIterations,
        timeoutMs,
        interactionMode: allowBash ? undefined : 'ask',
        abortSignal: controller.signal
      })) {
        if (controller.signal.aborted) break
        if (ev.type === 'text') {
          text += ev.content
        } else if (ev.type === 'error') {
          sawError = ev.error
        } else if (ev.type === 'complete') {
          completed = true
        }
      }
    } catch (err) {
      caughtErr = err
    }

    // Precedence matches the Claude/KRA runners: a timeout or an external
    // cancel explains the outcome even if a generic error also surfaced.
    if (timedOut) {
      return fail(`Delegate timed out after ${Math.round(timeoutMs / 1000)}s.`)
    }
    if (controller.signal.aborted) {
      return fail('Delegate was cancelled.')
    }
    if (caughtErr) {
      return fail(`Cascade run failed: ${caughtErr}`)
    }
    if (sawError) {
      return fail(sawError)
    }
    if (!completed) {
      return fail('Cascade run ended without completing.')
    }

    return {
      success: true,
      text: text.trim(),
      model: params.model,
      durationMs: Date.now() - startedAt
    }
  } finally {
    clearTimeout(timer)
    params.signal?.removeEventListener('abort', onExternalAbort)
    if (cascadeId && !completed) {
      void client.cancelInvocation(cascadeId, true).catch(() => {})
    }
  }
}
