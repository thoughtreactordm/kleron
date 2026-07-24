// ---------------------------------------------------------------------------
// Ouro live-run overlay helpers (LM-14)
// Pure status derivation + formatting so vitest can cover without Vue.
// ---------------------------------------------------------------------------

import type { IterationRecord, IterationRecordStatus, LoopRunEvent, RunStatus } from '@shared/loop'

/** Per-node paint state on the canvas during / after a run. */
export type NodeRunStatus = 'idle' | 'running' | 'awaiting-remote' | 'paused' | 'done' | 'failed'

export type TraceEntry = {
  id: string
  at: string
  type: LoopRunEvent['type']
  label: string
  detail?: string
  tone: 'neutral' | 'info' | 'success' | 'warning' | 'error'
}

const LIVE_RUN_STATUSES: ReadonlySet<RunStatus> = new Set(['running', 'paused', 'awaiting-remote'])

export function isLiveRunStatus(status: RunStatus | null | undefined): boolean {
  return status != null && LIVE_RUN_STATUSES.has(status)
}

export function isTerminalRunStatus(status: RunStatus | null | undefined): boolean {
  return status === 'done' || status === 'failed' || status === 'killed'
}

/** Map a run-level status onto the active node while it is in-flight. */
export function nodeStatusFromRun(status: RunStatus): NodeRunStatus {
  switch (status) {
    case 'awaiting-remote':
      return 'awaiting-remote'
    case 'paused':
      return 'paused'
    case 'failed':
    case 'killed':
      return 'failed'
    case 'done':
      return 'done'
    case 'running':
      return 'running'
    case 'idle':
    default:
      return 'idle'
  }
}

/** Map an iteration exit onto a durable node color. */
export function nodeStatusFromIteration(status: IterationRecordStatus): NodeRunStatus {
  switch (status) {
    case 'failed':
    case 'cancelled':
      return 'failed'
    case 'awaiting-remote':
      return 'awaiting-remote'
    case 'running':
      return 'running'
    case 'done':
    default:
      return 'done'
  }
}

const IN_FLIGHT_NODE_STATUSES: ReadonlySet<NodeRunStatus> = new Set([
  'running',
  'awaiting-remote',
  'paused'
])

/**
 * Apply one {@link LoopRunEvent} onto a node-status map.
 * Returns a new object when anything changes; otherwise the same reference.
 */
export function applyRunEventToNodeStatuses(
  prev: Readonly<Record<string, NodeRunStatus>>,
  event: LoopRunEvent
): Record<string, NodeRunStatus> {
  let next: Record<string, NodeRunStatus> | null = null

  const set = (nodeId: string, status: NodeRunStatus): void => {
    const base = next ?? prev
    if (base[nodeId] === status) return
    if (next == null) next = { ...prev }
    next[nodeId] = status
  }

  if (event.type === 'node-entered' && event.iteration) {
    set(event.iteration.nodeId, nodeStatusFromRun(event.state.status))
  }

  if (event.type === 'node-exited' && event.iteration) {
    set(event.iteration.nodeId, nodeStatusFromIteration(event.iteration.status))
  }

  // Keep the active cursor painted when the run pauses / awaits / resumes
  // without a fresh node-entered.
  if (
    event.state.activeNodeId &&
    (event.type === 'state-updated' ||
      event.type === 'run-paused' ||
      event.type === 'run-resumed' ||
      event.type === 'run-started')
  ) {
    set(event.state.activeNodeId, nodeStatusFromRun(event.state.status))
  }

  // Terminal run events must settle any node still painted as in-flight
  // (e.g. LoopBack / Guard left "running" when a cap stops the pump without a
  // matching node-exited, or kill mid-dispatch).
  if (
    event.type === 'run-done' ||
    event.type === 'run-failed' ||
    event.type === 'run-killed' ||
    event.type === 'run-stopped' ||
    isTerminalRunStatus(event.state.status)
  ) {
    const settled: NodeRunStatus =
      event.type === 'run-failed' ||
      event.type === 'run-killed' ||
      event.state.status === 'failed' ||
      event.state.status === 'killed'
        ? 'failed'
        : 'done'
    const base = next ?? prev
    for (const [nodeId, status] of Object.entries(base)) {
      if (IN_FLIGHT_NODE_STATUSES.has(status)) set(nodeId, settled)
    }
    // Active cursor may not be in the map yet; ensure it settles.
    if (event.state.activeNodeId) {
      const cur = (next ?? prev)[event.state.activeNodeId]
      if (!cur || IN_FLIGHT_NODE_STATUSES.has(cur)) {
        set(event.state.activeNodeId, settled)
      }
    }
  }

  return next ?? (prev as Record<string, NodeRunStatus>)
}

export function budgetRatio(spent: number, cap: number): number | null {
  if (!Number.isFinite(spent) || spent < 0) return null
  if (!Number.isFinite(cap) || cap <= 0) return null
  return Math.min(1, spent / cap)
}

export function formatTokens(n: number): string {
  if (!Number.isFinite(n)) return '—'
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}k`
  return String(Math.round(n))
}

export function formatUsd(n: number): string {
  if (!Number.isFinite(n)) return '—'
  if (n >= 10) return `$${n.toFixed(2)}`
  if (n >= 1) return `$${n.toFixed(2)}`
  return `$${n.toFixed(3)}`
}

export function runStatusLabel(status: RunStatus | null | undefined): string {
  switch (status) {
    case 'running':
      return 'Running'
    case 'paused':
      return 'Paused'
    case 'awaiting-remote':
      return 'Awaiting remote'
    case 'done':
      return 'Done'
    case 'failed':
      return 'Failed'
    case 'killed':
      return 'Killed'
    case 'idle':
      return 'Idle'
    default:
      return 'Idle'
  }
}

export function runStatusTone(
  status: RunStatus | null | undefined
): 'neutral' | 'info' | 'success' | 'warning' | 'error' {
  switch (status) {
    case 'running':
    case 'awaiting-remote':
      return 'info'
    case 'paused':
      return 'warning'
    case 'done':
      return 'success'
    case 'failed':
    case 'killed':
      return 'error'
    default:
      return 'neutral'
  }
}

export function traceFromEvent(event: LoopRunEvent): TraceEntry {
  const iter = event.iteration
  const nodeBit = iter ? shortNode(iter) : event.state.activeNodeId?.slice(0, 8)
  const reason = event.reason?.trim()

  switch (event.type) {
    case 'run-created':
      return entry(event, 'Run created', undefined, 'neutral')
    case 'run-started':
      return entry(event, 'Run started', nodeBit, 'info')
    case 'run-paused':
      return entry(event, 'Paused', reason || nodeBit, 'warning')
    case 'run-resumed':
      return entry(event, 'Resumed', reason || nodeBit, 'info')
    case 'run-stopped':
      return entry(event, 'Stopped', reason, 'neutral')
    case 'run-killed':
      return entry(event, 'Killed', reason, 'error')
    case 'run-failed':
      return entry(event, 'Failed', reason || event.state.error, 'error')
    case 'run-done':
      return entry(event, 'Done', `iter ${event.state.iteration}`, 'success')
    case 'node-entered':
      return entry(event, `Enter ${iter?.nodeKind ?? 'node'}`, nodeBit, 'info')
    case 'node-exited':
      return entry(
        event,
        `Exit ${iter?.nodeKind ?? 'node'}`,
        [nodeBit, iter?.status, iter?.summary || iter?.reason].filter(Boolean).join(' · '),
        iter?.status === 'failed' || iter?.status === 'cancelled' ? 'error' : 'success'
      )
    case 'iteration-updated':
      return entry(
        event,
        `Iter ${event.state.iteration}`,
        [nodeBit, iter?.status].filter(Boolean).join(' · '),
        'neutral'
      )
    case 'state-updated':
      return entry(
        event,
        runStatusLabel(event.state.status),
        reason || nodeBit,
        runStatusTone(event.state.status)
      )
    default:
      return entry(event, event.type, reason, 'neutral')
  }
}

function shortNode(iter: IterationRecord): string {
  const id = iter.nodeId.slice(0, 8)
  const summary = iter.summary?.trim()
  if (summary) return summary
  return `${iter.nodeKind} ${id}`
}

function entry(
  event: LoopRunEvent,
  label: string,
  detail: string | undefined,
  tone: TraceEntry['tone']
): TraceEntry {
  return {
    id: `${event.at}:${event.type}:${event.runId}:${event.iteration?.id ?? event.state.activeNodeId ?? ''}`,
    at: event.at,
    type: event.type,
    label,
    detail: detail || undefined,
    tone
  }
}

/** Tailwind utility classes for node chrome by {@link NodeRunStatus}. */
export function nodeStatusClasses(status: NodeRunStatus, selected: boolean): string {
  const ring = selected ? 'ring-1 ring-primary/40' : ''
  switch (status) {
    case 'running':
      return `border-info ${ring} ouro-node--running`
    case 'awaiting-remote':
      return `border-secondary ${ring} ouro-node--awaiting`
    case 'paused':
      return `border-warning ${ring} ouro-node--paused`
    case 'done':
      return `border-success ${ring}`
    case 'failed':
      return `border-error ${ring}`
    case 'idle':
    default:
      return selected ? `border-primary ${ring}` : 'border-default'
  }
}
