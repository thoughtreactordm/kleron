// ---------------------------------------------------------------------------
// Shared run-status → color mapping (C6).
// ---------------------------------------------------------------------------
//
// AgentRunCard renders the canonical status dot/chip; the Chat sidebar's
// lightweight per-conversation badge (D-PANEL) must use the SAME semantics so a
// run reads identically in both surfaces. This tiny helper is the single source
// of those class mappings, consumed by both.

import type { AgentRunStatus } from '@shared/agents/run'

/** Tailwind classes for the small status dot — matches AgentRunCard's dot. */
export function statusDotClass(status: AgentRunStatus): string {
  switch (status) {
    case 'running':
      return 'bg-primary animate-pulse'
    case 'idle':
      return 'bg-info'
    case 'done':
      return 'bg-success'
    case 'error':
      return 'bg-error'
    case 'timed-out':
      return 'bg-warning'
    default:
      return 'bg-muted'
  }
}

/**
 * Tailwind classes for the status chip background/text — matches AgentRunCard's
 * chip. The background is gated behind the `@2xs` container query: below that
 * width AgentRunCard hides the chip label and the chip collapses to just the
 * colored dot, so dropping the pill background makes it read as a ghost (the dot
 * alone carries the status). The text color is left ungated — it's harmless
 * while the label is hidden and applies once the label reappears at `@2xs`.
 */
export function statusChipClass(status: AgentRunStatus): string {
  switch (status) {
    case 'running':
      return '@2xs:bg-primary/10 text-primary'
    case 'idle':
      return '@2xs:bg-info/10 text-info'
    case 'done':
      return '@2xs:bg-success/10 text-success'
    case 'error':
      return '@2xs:bg-error/10 text-error'
    case 'timed-out':
      return '@2xs:bg-warning/10 text-warning'
    default:
      return '@2xs:bg-elevated text-muted'
  }
}
