// Pure parsing and formatting helpers for inline ChatChecksCard and
// ChatWaitingBar live Checks rows (WS70-6, C8, C10).

import type { DropdownMenuItem } from '@nuxt/ui'
import {
  isFailedResult,
  type CheckResultStatus,
  type CheckRunStatus,
  type CheckRunSummary,
  type CheckRunTrigger
} from '@shared/checks'
import { kleronOp } from '@renderer/utils/toolPartUi'

export type CheckToolKind = 'run_checks' | 'task_in_review'

export interface ParsedCheckToolCall {
  tool: CheckToolKind
  runId: string | null
  trigger: CheckRunTrigger
  status: CheckRunStatus
  cardId: string | null
  cardTitle: string | null
  startedAt?: number
  finishedAt?: number
  checks: CheckRunSummary['checks']
  sharedCheckout?: boolean
}

const VALID_RUN_STATUSES = new Set<CheckRunStatus>([
  'queued',
  'running',
  'passed',
  'failed',
  'cancelled'
])

const VALID_CHECK_STATUSES = new Set<CheckResultStatus>([
  'pending',
  'running',
  'passed',
  'failed',
  'timed-out',
  'cancelled',
  'skipped',
  'error'
])

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function parseRunStatus(value: unknown, fallback: CheckRunStatus): CheckRunStatus {
  return typeof value === 'string' && VALID_RUN_STATUSES.has(value as CheckRunStatus)
    ? (value as CheckRunStatus)
    : fallback
}

function parseCheckStatus(value: unknown): CheckResultStatus {
  return typeof value === 'string' && VALID_CHECK_STATUSES.has(value as CheckResultStatus)
    ? (value as CheckResultStatus)
    : 'pending'
}

function parseChecksList(value: unknown): CheckRunSummary['checks'] {
  if (!Array.isArray(value)) return []
  const out: CheckRunSummary['checks'] = []
  for (const item of value) {
    const rec = asRecord(item)
    const name = asString(rec?.name)
    if (!rec || !name) continue
    const durationMs = asNumber(rec.durationMs)
    const failureCount = asNumber(rec.failureCount)
    out.push({
      name,
      status: parseCheckStatus(rec.status),
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(failureCount !== undefined ? { failureCount } : {})
    })
  }
  return out
}

function parseJsonObject(content: string | undefined): Record<string, unknown> | null {
  if (!content) return null
  try {
    return asRecord(JSON.parse(content))
  } catch {
    return null
  }
}

export function checkToolKind(toolName: string | undefined): CheckToolKind | null {
  if (!toolName) return null
  const op = kleronOp(toolName)
  if (op === 'run_checks' || op === 'task_in_review') return op
  return null
}

/**
 * Parse a check-invoking tool call (`kleron_run_checks` or `kleron_task_in_review`)
 * into fallback card data. Returns null when the call did not start checks
 * (e.g., `kleron_task_in_review` without checks configured, or an error before a run).
 */
export function parseCheckToolCall(
  toolUse: { toolName: string; toolInput?: Record<string, unknown> },
  result?: { content: string; isError?: boolean }
): ParsedCheckToolCall | null {
  const kind = checkToolKind(toolUse.toolName)
  if (!kind) return null

  const input = asRecord(toolUse.toolInput)
  const inputRunId = asString(input?.runId)

  if (kind === 'run_checks') {
    if (!result) {
      const requestedChecks = Array.isArray(input?.checks)
        ? input.checks
            .filter((name): name is string => typeof name === 'string' && name.length > 0)
            .map((name) => ({ name, status: 'pending' as CheckResultStatus }))
        : []
      return {
        tool: 'run_checks',
        runId: inputRunId,
        trigger: 'tool',
        status: 'running',
        cardId: null,
        cardTitle: null,
        checks: requestedChecks
      }
    }

    const parsed = parseJsonObject(result.content)
    const runId = asString(parsed?.runId) ?? inputRunId
    if (!runId && result.isError) return null
    if (!parsed && !runId) return null

    return {
      tool: 'run_checks',
      runId,
      trigger: 'tool',
      status: parseRunStatus(parsed?.status, result.isError ? 'failed' : 'running'),
      cardId: null,
      cardTitle: null,
      checks: parseChecksList(parsed?.checks),
      sharedCheckout: Boolean(parsed?.checkout)
    }
  }

  // `kleron_task_in_review`: only renders as a checks card when checks actually ran.
  if (!result) return null
  const parsed = parseJsonObject(result.content)
  if (!parsed) return null

  const checkRun = asRecord(parsed.checkRun)
  if (checkRun?.status === 'error') return null
  const runId = asString(parsed.runId) ?? asString(checkRun?.runId)
  if (!runId) return null

  return {
    tool: 'task_in_review',
    runId,
    trigger: 'verify',
    status: parseRunStatus(checkRun?.status, 'running'),
    cardId: asString(parsed.taskId),
    cardTitle: asString(parsed.title),
    startedAt: asNumber(checkRun?.startedAt),
    finishedAt: asNumber(checkRun?.finishedAt),
    checks: parseChecksList(checkRun?.checks)
  }
}

/** True when cancelling or following up on a verify run may kick the card back to In Progress (C10). */
export function canKickBackCheckRun(
  run: Pick<CheckRunSummary, 'cardId' | 'trigger' | 'status'>,
  cardStatus: string | null | undefined
): boolean {
  if (!run.cardId) return false
  if (run.trigger && run.trigger !== 'verify') return false
  if (run.status !== 'running' && run.status !== 'queued' && run.status !== 'cancelled') {
    return false
  }
  return cardStatus === 'in-review'
}

/** Label for the clickable Checks badge on inline ChatChecksCard. */
export function formatCheckBadgeLabel(
  status: CheckRunStatus,
  checks: CheckRunSummary['checks']
): string {
  switch (status) {
    case 'queued':
      return 'Checks · Queued'
    case 'running':
      return 'Checks · Running'
    case 'passed':
      return 'Checks · Passed'
    case 'cancelled':
      return 'Checks · Cancelled'
    case 'failed': {
      const failedCount = checks.filter(isFailedResult).length
      return failedCount > 0 ? `Checks · ${failedCount} failed` : 'Checks · Failed'
    }
  }
}

/** Compact live summary label for the Checks row in ChatWaitingBar (C8). */
export function formatWaitingCheckLabel(run: CheckRunSummary): string {
  if (run.status === 'queued') return 'Checks queued'
  const total = run.checks.length
  const passed = run.checks.filter((c) => c.status === 'passed').length
  const failed = run.checks.filter(isFailedResult).length
  const running = run.checks.find((c) => c.status === 'running')

  if (total === 0 && !running) return 'Checks running'
  const parts = ['Checks']
  if (total > 0) parts.push(`${passed}/${total} passed`)
  if (failed > 0) parts.push(`${failed} failed`)
  if (running) parts.push(`${running.name} running`)
  return parts.join(' · ')
}

/** Shared split-button dropdown options for cancelling an In Review verify run (C10). */
export function buildCancelCheckMenuItems(
  onCancel: (kickBack: boolean) => void
): DropdownMenuItem[][] {
  return [
    [
      {
        label: 'Cancel (keep in In Review)',
        icon: 'i-tabler-player-stop',
        onSelect: () => onCancel(false)
      },
      {
        label: 'Cancel & kick back to In Progress',
        icon: 'i-tabler-arrow-back-up',
        color: 'warning',
        onSelect: () => onCancel(true)
      }
    ]
  ]
}
