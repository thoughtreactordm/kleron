// decision/types.ts — transport seam + typed errors for the DecisionService.
// Electron-free: vitest reaches everything under this folder except index.ts.

import type {
  DecisionAnswer,
  DecisionQuestion,
  DecisionTransportId
} from '../../../shared/decision/types'

/** What the service hands a transport: state already serialized + size-checked. */
export interface TransportRequest {
  state: string
  questions: Record<string, DecisionQuestion>
  /** Logical model id from `decision.model`; the transport maps it to its own id. */
  model: string
  /** Aborts on caller cancel or the per-attempt timeout. */
  signal: AbortSignal
}

/**
 * Transport output. Answers are normalized to the DecisionAnswer shape but NOT
 * yet validated — the service validates every answer against its question.
 */
export interface TransportResponse {
  answers: Record<string, DecisionAnswer>
  model: string
  usage?: { inputTokens: number; outputTokens: number }
  costUsd?: number
}

export interface DecisionTransport {
  id: DecisionTransportId
  /** True when the transport has a key. Unconfigured transports are skipped. */
  isConfigured(): boolean
  decide(req: TransportRequest): Promise<TransportResponse>
}

export type DecisionErrorCode =
  | 'invalid-answer'
  | 'oversize'
  | 'auth'
  | 'timeout'
  | 'aborted'
  /** Skipped without a call: the transport's circuit breaker is open. */
  | 'circuit-open'
  /** Any other non-2xx response or network failure. */
  | 'http'

export class DecisionError extends Error {
  readonly code: DecisionErrorCode
  readonly transport?: DecisionTransportId
  readonly status?: number

  constructor(
    code: DecisionErrorCode,
    message: string,
    opts: { transport?: DecisionTransportId; status?: number; cause?: unknown } = {}
  ) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined)
    this.name = 'DecisionError'
    this.code = code
    if (opts.transport) this.transport = opts.transport
    if (opts.status !== undefined) this.status = opts.status
  }
}

/**
 * No transport produced a valid answer set. Consumers catch this and run their
 * own fallback (the router's is the heuristic profiler). `causes` is empty when
 * no transport is configured at all.
 */
export class DecisionUnavailableError extends Error {
  readonly causes: Array<{ transport: DecisionTransportId; error: DecisionError }>

  constructor(causes: Array<{ transport: DecisionTransportId; error: DecisionError }>) {
    super(
      causes.length === 0
        ? 'No decision transport is configured'
        : `No decision transport succeeded: ${causes
            .map((c) => `${c.transport} (${c.error.code}: ${c.error.message})`)
            .join('; ')}`
    )
    this.name = 'DecisionUnavailableError'
    this.causes = causes
  }
}
