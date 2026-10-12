// ---------------------------------------------------------------------------
// Shared run-status → color mapping (C6).
// ---------------------------------------------------------------------------
//
// AgentRunRow renders the canonical status dot; the Chat sidebar's
// lightweight per-conversation badge (D-PANEL) must use the SAME semantics so a
// run reads identically in both surfaces. This tiny helper is the single source
// of those class mappings, consumed by both.

import type { AgentRunStatus } from '@shared/agents/run'

/** Human labels for each run status — the dot's tooltip and aria-label. */
export const RUN_STATUS_LABELS: Record<AgentRunStatus, string> = {
  running: 'Running',
  idle: 'Idle',
  done: 'Done',
  error: 'Error',
  'timed-out': 'Timed out'
}

/** Tailwind classes for the small status dot — matches AgentRunRow's dot. */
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
