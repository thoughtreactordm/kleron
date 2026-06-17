// loop.ts — the provider-agnostic agentic turn.
//
// SKELETON: runs a SINGLE no-tool turn — POST the chat request, stream the
// response, surface text deltas + usage through the emitter. The full loop body
// (Q4) — detect `tool_calls`, execute each via the dispatcher, append assistant
// + tool messages to history, re-call, bounded by a max-iterations guard, with
// the marker-fallback path — lands in card 3. The catalog sends no `tools[]`
// here, so the model only produces text and the turn ends after one call.

import { createStreamState } from './stream'
import type { HttpProvider } from './providers/types'
import type { NormalizedRequest } from './request'

/** Callbacks the session passes in to receive turn output as it streams. */
export interface TurnEmitter {
  /** A streamed assistant text delta. */
  text(delta: string): void
  /** Usage totals from the terminal chunk (emitted once, at end of turn). */
  usage(u: { inputTokens?: number; outputTokens?: number }): void
}

export interface RunTurnArgs {
  provider: HttpProvider
  request: NormalizedRequest
  signal: AbortSignal
  emit: TurnEmitter
}

/**
 * Run one turn against the provider, streaming text + usage through `emit`.
 * Throws on a non-OK HTTP response or an aborted fetch (the caller maps an
 * abort to a clean turn end vs. a real error to `agent:error`).
 */
export async function runTurn(args: RunTurnArgs): Promise<void> {
  const { provider, request, signal, emit } = args

  const url = provider.baseUrl() + provider.chatPath
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...provider.authHeaders()
    },
    body: JSON.stringify(provider.buildBody(request)),
    signal
  })

  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => res.statusText)
    throw new Error(`HTTP ${res.status} from ${provider.id}: ${detail.slice(0, 500)}`)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  const state = createStreamState()
  let usage: { inputTokens?: number; outputTokens?: number } | undefined

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    const delta = provider.parseStreamChunk(decoder.decode(value, { stream: true }), state)
    if (delta.textDelta) emit.text(delta.textDelta)
    if (delta.usage) usage = { ...usage, ...delta.usage }
    // NOTE: `delta.toolCalls` — execute via the dispatcher + re-call — lands in
    // card 3. The skeleton catalog sends no tools, so none arrive here.
  }

  if (usage) emit.usage(usage)
}
