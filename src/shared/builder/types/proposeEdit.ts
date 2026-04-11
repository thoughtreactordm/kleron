// Phase X — WS-D — shared proposeEdit types
// Single source of truth for the live edit engine's data shapes.
// Reference: WS-D spec §Architecture, Charter §3.5 (capability ladder)

// ---------------------------------------------------------------------------
// Capability ladder (charter §3.5 — VERBATIM)
// ---------------------------------------------------------------------------

export type CapabilityTier =
  | 'copy'
  | 'styles'
  | 'markup'
  | 'data'
  | 'logic'
  | 'architecture'

export interface TierGate {
  activeTier: CapabilityTier
  requiredTier: CapabilityTier
  reason: string
}

// ---------------------------------------------------------------------------
// proposeEdit tool surface
// ---------------------------------------------------------------------------

export interface ProposeEditInput {
  /** Absolute path inside the active worktree. Must match the editable target from WS-C's SelectedElement. */
  file: string

  /** The exact byte range being replaced in the current on-disk file contents. */
  range: {
    startLine: number // 1-based, inclusive
    startColumn: number // 1-based, inclusive
    endLine: number
    endColumn: number // exclusive
  }

  /** The replacement text. May be empty (pure deletion). */
  newText: string

  /** The capability tier the model believes this edit falls under. The engine re-classifies and enforces; this is a hint, not a grant. */
  capabilityScope: CapabilityTier

  /** Freeform rationale surfaced in the diff modal header. One sentence. */
  rationale: string
}

export interface ProposeEditResult {
  /** Correlation ID the renderer uses to mount the diff modal. */
  proposalId: string

  /** Engine-classified tier after blast-radius analysis. May differ from input.capabilityScope. */
  resolvedTier: CapabilityTier

  /** If the resolved tier exceeds the active tier, this is populated and the modal opens in 'tier-upgrade-required' mode. */
  tierGate: TierGate | null
}

// ---------------------------------------------------------------------------
// Apply path
// ---------------------------------------------------------------------------

export type HmrOutcome =
  | { kind: 'success'; durationMs: number }
  | { kind: 'compile-error'; message: string; file: string; line?: number }
  | { kind: 'hmr-error'; message: string }
  | { kind: 'timeout'; waitedMs: number }

export interface ApplyResult {
  proposalId: string
  stashRef: string
  writtenBytes: number
  hmrOutcome: HmrOutcome
  finalState: 'applied' | 'reverted-hmr-error' | 'reverted-compile-error' | 'reverted-user'
}

export interface UndoResult {
  proposalId: string
  stashRef: string
  success: boolean
  hmrOutcome: HmrOutcome
}

// ---------------------------------------------------------------------------
// Apply-path state machine
// ---------------------------------------------------------------------------

export type ApplyState =
  | { kind: 'staged'; proposalId: string }
  | { kind: 'stashing' }
  | { kind: 'stashed'; stashRef: string }
  | { kind: 'writing' }
  | { kind: 'written'; writtenAt: number }
  | { kind: 'awaiting-hmr'; deadlineAt: number }
  | { kind: 'hmr-success'; durationMs: number }
  | { kind: 'hmr-error'; error: string }
  | { kind: 'compile-error'; error: string; file: string }
  | { kind: 'auto-reverting'; reason: 'hmr-error' | 'compile-error' }
  | { kind: 'reverted'; reason: 'hmr-error' | 'compile-error' | 'user'; stashPoppedAt: number }
  | { kind: 'applied-final' }
