// decision/DecisionService.ts — electron-free core of the decision seam (WS23-2).
//
// decide() walks the configured transport order (`decision.transports`),
// skipping transports that aren't registered or have no key; the first
// transport whose answers validate wins. Each attempt gets its own timeout,
// combined with the caller's AbortSignal. There is deliberately NO generic
// fallback — when nothing succeeds it throws DecisionUnavailableError and the
// consumer runs its own (the router's is the heuristic profiler).

import type {
  DecisionRequest,
  DecisionResult,
  DecisionTransportId
} from '../../../shared/decision/types'
import { DECISION_STATE_TOKEN_BUDGET, estimateTokens, serializeState } from './state'
import {
  DecisionError,
  DecisionUnavailableError,
  type DecisionTransport,
  type TransportRequest,
  type TransportResponse
} from './types'
import { assertValidQuestions, validateAnswers } from './validate'

export interface DecisionServiceConfig {
  /** Preferred transport order; unregistered/unkeyed ids are skipped. */
  transports: readonly DecisionTransportId[]
  model: string
  /** Per-attempt timeout (ms). */
  timeoutMs: number
}

export interface DecisionServiceOptions {
  transports: DecisionTransport[]
  /** Read on every decide() so settings changes apply without a rebuild. */
  getConfig: () => DecisionServiceConfig
  now?: () => number
}

export class DecisionService {
  private readonly transports: Map<DecisionTransportId, DecisionTransport>
  private readonly getConfig: () => DecisionServiceConfig
  private readonly now: () => number

  constructor(opts: DecisionServiceOptions) {
    this.transports = new Map(opts.transports.map((t) => [t.id, t]))
    this.getConfig = opts.getConfig
    this.now = opts.now ?? Date.now
  }

  /** Transports decide() would try, in order. */
  availableTransports(): DecisionTransportId[] {
    return this.ordered(this.getConfig()).map((t) => t.id)
  }

  isAvailable(): boolean {
    return this.availableTransports().length > 0
  }

  /**
   * Throws:
   * - RangeError — malformed questions (programming error), before any call.
   * - DecisionError('oversize') — state over the token budget; truncate with
   *   `truncateState` first.
   * - DecisionError('aborted') — the caller's signal fired.
   * - DecisionUnavailableError — no transport returned valid answers; carries
   *   each attempt's DecisionError.
   */
  async decide(req: DecisionRequest): Promise<DecisionResult> {
    assertValidQuestions(req.questions)
    const state = serializeState(req.state)
    const tokens = estimateTokens(state)
    if (tokens > DECISION_STATE_TOKEN_BUDGET) {
      throw new DecisionError(
        'oversize',
        `Decision state is ~${tokens} tokens (budget ${DECISION_STATE_TOKEN_BUDGET}); truncate it first`
      )
    }
    if (req.signal?.aborted) throw abortedError()

    const config = this.getConfig()
    const timeoutMs = req.timeoutMs ?? config.timeoutMs
    const causes: Array<{ transport: DecisionTransportId; error: DecisionError }> = []

    for (const transport of this.ordered(config)) {
      const started = this.now()
      try {
        const res = await this.attempt(
          transport,
          { state, questions: req.questions, model: config.model },
          timeoutMs,
          req.signal
        )
        const answers = validateAnswers(req.questions, res.answers, transport.id)
        return {
          answers,
          transport: transport.id,
          model: res.model,
          ...(res.usage ? { usage: res.usage } : {}),
          ...(res.costUsd !== undefined ? { costUsd: res.costUsd } : {}),
          durationMs: this.now() - started
        }
      } catch (err) {
        const error = toDecisionError(err, transport.id)
        if (error.code === 'aborted') throw error
        causes.push({ transport: transport.id, error })
      }
    }
    throw new DecisionUnavailableError(causes)
  }

  private ordered(config: DecisionServiceConfig): DecisionTransport[] {
    const seen = new Set<DecisionTransportId>()
    const out: DecisionTransport[] = []
    for (const id of config.transports) {
      if (seen.has(id)) continue
      seen.add(id)
      const transport = this.transports.get(id)
      if (transport?.isConfigured()) out.push(transport)
    }
    return out
  }

  /**
   * Run one transport call under a timeout + the caller's signal. Rejects as
   * soon as either fires, even if the transport ignores its signal.
   */
  private async attempt(
    transport: DecisionTransport,
    req: Omit<TransportRequest, 'signal'>,
    timeoutMs: number,
    callerSignal: AbortSignal | undefined
  ): Promise<TransportResponse> {
    const controller = new AbortController()
    let rejectEarly: (err: DecisionError) => void = () => {}
    const early = new Promise<never>((_, reject) => {
      rejectEarly = reject
    })

    const onCallerAbort = (): void => {
      rejectEarly(abortedError(transport.id))
      controller.abort()
    }
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true })
    const timer = setTimeout(() => {
      rejectEarly(
        new DecisionError('timeout', `${transport.id} did not answer within ${timeoutMs} ms`, {
          transport: transport.id
        })
      )
      controller.abort()
    }, timeoutMs)

    try {
      return await Promise.race([transport.decide({ ...req, signal: controller.signal }), early])
    } finally {
      clearTimeout(timer)
      callerSignal?.removeEventListener('abort', onCallerAbort)
    }
  }
}

function abortedError(transport?: DecisionTransportId): DecisionError {
  return new DecisionError('aborted', 'Decision request was aborted', { transport })
}

function toDecisionError(err: unknown, transport: DecisionTransportId): DecisionError {
  if (err instanceof DecisionError) return err
  const message = err instanceof Error ? err.message : String(err)
  return new DecisionError('http', `${transport} request failed: ${message}`, {
    transport,
    cause: err
  })
}
