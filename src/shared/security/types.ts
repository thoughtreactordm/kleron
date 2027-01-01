// security/types - the request, verdict and decision shapes every Kleron security guard shares.

/** Who asked for the action. An agent never gets more than the user would. */
export type SecurityOrigin = 'user' | 'agent' | 'system'

export type ModelTrustState =
  'external' | 'quarantined' | 'load-only' | 'tools' | 'blocked' | 'unreadable'

export interface ModelPullFacts {
  nameError?: string
  blockedReason?: string
  ledgerReadable: boolean
  /** undefined: not asked yet (the check before any network call). null: asked, no usable answer. */
  daemonVersion?: string | null
  /** The user confirmed fetching anyway on an old daemon, for this one fetch. Honoured for user origin only. */
  versionOverride?: boolean
  disk?: { ok: boolean; code?: string; reason?: string }
}

export interface ModelStateFacts {
  state: ModelTrustState
  /** The user agreed to measure this download before reviewing it. Lets it answer, without tools. */
  agreedEvaluation?: boolean
}

export interface ModelTrustFacts {
  requested: 'quarantined' | 'load-only' | 'tools'
  state: ModelTrustState
  digestMatches: boolean
}

export interface ModelDeleteFacts {
  reason: 'user-click' | 'evaluation'
  managed: boolean
  agreed: boolean
}

/**
 * Every action the security gate decides, with the facts its guards need.
 * A new risky surface (shell, network, MCP, files) adds its kind here and
 * registers a guard; a kind without a guard is refused.
 */
export interface SecurityActionFacts {
  'model.pull': ModelPullFacts
  'model.load': ModelStateFacts
  'model.tools': ModelStateFacts
  'model.trust': ModelTrustFacts
  'model.delete': ModelDeleteFacts
}

export type SecurityActionKind = keyof SecurityActionFacts

export interface SecurityRequest<K extends SecurityActionKind = SecurityActionKind> {
  kind: K
  /** What the action touches, such as a model name. Never a secret. */
  subject: string
  origin: SecurityOrigin
  facts: SecurityActionFacts[K]
}

export type SecurityEffect = 'allow' | 'restrict' | 'deny'

export interface SecurityVerdict {
  effect: SecurityEffect
  code: string
  reason: string
  remedy?: string
}

export interface SecurityDecision extends SecurityVerdict {
  kind: SecurityActionKind
  subject: string
  origin: SecurityOrigin
  /** The guard that decided, or 'gate' when the gate itself refused or allowed. */
  guard: string
}

export interface SecurityGuard<K extends SecurityActionKind = SecurityActionKind> {
  id: string
  kind: K
  /** Synchronous and free of IO: it decides from the request's facts. null means no objection. */
  check(request: SecurityRequest<K>): SecurityVerdict | null
}
