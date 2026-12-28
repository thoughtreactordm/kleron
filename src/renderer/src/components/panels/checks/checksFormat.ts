import {
  isFailedResult,
  type CheckFailure,
  type CheckResultStatus,
  type CheckRunStatus,
  type CheckRunSummary,
  type CheckRunTrigger
} from '@shared/checks'

export type SemanticBadgeColor = 'neutral' | 'info' | 'success' | 'warning' | 'error'

export interface StatusVisual {
  label: string
  color: SemanticBadgeColor
  icon: string
  spin?: boolean
}

export const RUN_STATUS_META: Record<CheckRunStatus, StatusVisual> = {
  queued: { label: 'Queued', color: 'neutral', icon: 'i-tabler-clock' },
  running: { label: 'Running', color: 'info', icon: 'i-tabler-loader-2', spin: true },
  passed: { label: 'Passed', color: 'success', icon: 'i-tabler-circle-check' },
  failed: { label: 'Failed', color: 'error', icon: 'i-tabler-circle-x' },
  cancelled: { label: 'Cancelled', color: 'warning', icon: 'i-tabler-ban' }
}

export const CHECK_STATUS_META: Record<CheckResultStatus, StatusVisual> = {
  pending: { label: 'Pending', color: 'neutral', icon: 'i-tabler-circle-dashed' },
  running: { label: 'Running', color: 'info', icon: 'i-tabler-loader-2', spin: true },
  passed: { label: 'Passed', color: 'success', icon: 'i-tabler-circle-check' },
  failed: { label: 'Failed', color: 'error', icon: 'i-tabler-circle-x' },
  'timed-out': { label: 'Timed out', color: 'error', icon: 'i-tabler-clock-exclamation' },
  cancelled: { label: 'Cancelled', color: 'warning', icon: 'i-tabler-ban' },
  skipped: { label: 'Skipped', color: 'neutral', icon: 'i-tabler-player-skip-forward' },
  error: { label: 'Error', color: 'error', icon: 'i-tabler-alert-triangle' }
}

export function triggerLabel(trigger?: CheckRunTrigger): string {
  switch (trigger) {
    case 'verify':
      return 'In Review'
    case 'tool':
      return 'Agent'
    default:
      return 'Manual'
  }
}

export function triggerIcon(trigger?: CheckRunTrigger): string {
  switch (trigger) {
    case 'verify':
      return 'i-tabler-shield-check'
    case 'tool':
      return 'i-tabler-robot'
    default:
      return 'i-tabler-player-play'
  }
}

export function folderName(dir: string): string {
  return (
    dir
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop() || dir
  )
}

export function formatDuration(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return '—'
  if (ms < 1000) return `${Math.round(ms)}ms`
  const sec = ms / 1000
  if (sec < 60) return `${sec.toFixed(1)}s`
  const mins = Math.floor(sec / 60)
  const rem = Math.round(sec % 60)
  return `${mins}m ${rem}s`
}

export function formatRunElapsed(run: CheckRunSummary, nowMs: number): string {
  if (run.finishedAt !== undefined) return formatDuration(run.finishedAt - run.startedAt)
  if (run.status === 'queued') return 'Queued'
  return formatDuration(Math.max(0, nowMs - run.startedAt))
}

export function formatTimestamp(ts: number, nowMs: number = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000))
  if (diffSec < 60) return 'just now'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`
  if (diffSec < 86_400) return `${Math.floor(diffSec / 3600)}h ago`
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function passFailSummary(checks: CheckRunSummary['checks']): string {
  if (checks.length === 0) return 'No checks'
  const passed = checks.filter((c) => c.status === 'passed').length
  const failed = checks.filter(isFailedResult).length
  if (failed > 0) return `${passed} passed · ${failed} failed`
  return `${passed}/${checks.length} passed`
}

export function formatFailureLocation(failure: CheckFailure): string {
  if (!failure.file) return ''
  if (failure.line === undefined) return failure.file
  return failure.column !== undefined
    ? `${failure.file}:${failure.line}:${failure.column}`
    : `${failure.file}:${failure.line}`
}

// Strip ANSI CSI/OSC escape sequences so check logs display cleanly in plain text.
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, '')
}
