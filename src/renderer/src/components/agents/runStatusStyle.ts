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

/** Tailwind classes for the status chip background/text — matches AgentRunCard's chip. */
export function statusChipClass(status: AgentRunStatus): string {
  switch (status) {
    case 'running':
      return 'bg-primary/10 text-primary'
    case 'idle':
      return 'bg-info/10 text-info'
    case 'done':
      return 'bg-success/10 text-success'
    case 'error':
      return 'bg-error/10 text-error'
    case 'timed-out':
      return 'bg-warning/10 text-warning'
    default:
      return 'bg-elevated text-muted'
  }
}
