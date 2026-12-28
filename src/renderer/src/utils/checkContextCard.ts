import {
  isFailedResult,
  SHARED_CHECKOUT_LABEL,
  type CheckFailure,
  type CheckResult,
  type CheckResultStatus,
  type CheckRunDetail,
  type CheckRunSummary
} from '@shared/checks'
import { CONTEXT_CARD_MIME, type ContextCard } from '@shared/contextCards'
import {
  RUN_STATUS_META,
  folderName,
  formatDuration,
  formatFailureLocation,
  passFailSummary,
  stripAnsi,
  triggerLabel
} from '@renderer/components/panels/checks/checksFormat'
import { distillCheckLog } from '@renderer/components/panels/checks/checkLogDistill'

const MAX_FAILURES_PER_CHECK = 25
const MAX_TAIL_ISSUE_LINES = 25
const MAX_FALLBACK_TAIL_LINES = 15
const LINE_MAX_CHARS = 240

const STATUS_MARK: Record<CheckResultStatus, string> = {
  passed: '✓',
  failed: '✗',
  'timed-out': '✗',
  error: '✗',
  cancelled: '–',
  skipped: '–',
  pending: '–',
  running: '…'
}

function clipLine(line: string): string {
  const clean = stripAnsi(line).replace(/\s+$/, '')
  return clean.length > LINE_MAX_CHARS ? `${clean.slice(0, LINE_MAX_CHARS - 1)}…` : clean
}

function formatFailureLine(failure: CheckFailure): string {
  const parts: string[] = []
  const loc = formatFailureLocation(failure)
  if (loc) parts.push(loc)
  if (failure.code) parts.push(`[${failure.code}]`)
  if (failure.test) parts.push(`${failure.test}:`)
  if (failure.message) parts.push(failure.message)
  return clipLine(parts.join(' '))
}

function formatResultHeadline(r: CheckResult): string {
  const facts: string[] = []
  if (r.status === 'failed') {
    facts.push(r.failureCount > 0 ? `${r.failureCount} failing` : `exit ${r.exitCode ?? '?'}`)
  } else if (r.status !== 'passed') {
    facts.push(r.status)
  }
  if (r.durationMs !== undefined) facts.push(formatDuration(r.durationMs))
  if (r.note) facts.push(r.note)
  const suffix = facts.length > 0 ? ` (${facts.join(', ')})` : ''
  const cmd = isFailedResult(r) && r.command ? ` — \`${r.command}\`` : ''
  return clipLine(`${STATUS_MARK[r.status]} ${r.name}${suffix}${cmd}`)
}

function formatResultFailureLines(r: CheckResult, tail: string | undefined): string[] {
  if (!isFailedResult(r)) return []

  if (r.failures.length > 0) {
    const shown = r.failures
      .slice(0, MAX_FAILURES_PER_CHECK)
      .map((f) => `  ${formatFailureLine(f)}`)
    const remaining = Math.max(r.failureCount, r.failures.length) - shown.length
    if (remaining > 0) shown.push(`  … and ${remaining} more`)
    return shown
  }

  if (r.summary?.length) {
    const clean = r.summary
      .map(clipLine)
      .filter((l) => l.trim().length > 0)
      .slice(0, MAX_TAIL_ISSUE_LINES)
      .map((l) => `  ${l}`)
    if (clean.length > 0) return clean
  }

  if (tail) {
    const distilled = distillCheckLog(tail, r)
    const issues = distilled.lines
      .filter(
        (l) =>
          l.kind === 'error' ||
          l.kind === 'warning' ||
          l.kind === 'diff-add' ||
          l.kind === 'diff-del'
      )
      .map((l) => clipLine(l.text))
      .filter((l) => l.trim().length > 0)

    if (issues.length > 0) {
      const kept = issues.slice(0, MAX_TAIL_ISSUE_LINES).map((l) => `  ${l}`)
      if (issues.length > MAX_TAIL_ISSUE_LINES) {
        kept.push(`  … and ${issues.length - MAX_TAIL_ISSUE_LINES} more issue lines`)
      }
      return kept
    }

    const fallback = distilled.lines
      .filter((l) => l.kind !== 'noise' && l.text.trim().length > 0)
      .slice(-MAX_FALLBACK_TAIL_LINES)
      .map((l) => `  ${clipLine(l.text)}`)
    if (fallback.length > 0) return fallback
  }

  return []
}

function formatSummaryCheckHeadline(check: CheckRunSummary['checks'][number]): string {
  const facts: string[] = []
  if (check.status === 'failed' && (check.failureCount ?? 0) > 0) {
    facts.push(`${check.failureCount} failing`)
  } else if (check.status !== 'passed') {
    facts.push(check.status)
  }
  if (check.durationMs !== undefined) facts.push(formatDuration(check.durationMs))
  const suffix = facts.length > 0 ? ` (${facts.join(', ')})` : ''
  return `${STATUS_MARK[check.status]} ${check.name}${suffix}`
}

export interface CheckRunContextOptions {
  cardTitle?: string | null
  detail?: CheckRunDetail | null
  panelId?: string
}

/**
 * Format only the relevant signal from a check run: verdict, target/card, one
 * line per check, and failure diagnostics (never raw logs from passing checks).
 */
export function formatCheckRunContext(
  run: CheckRunSummary,
  opts: CheckRunContextOptions = {}
): string {
  const statusLabel = RUN_STATUS_META[run.status].label
  const elapsed =
    run.finishedAt !== undefined
      ? formatDuration(run.finishedAt - run.startedAt)
      : run.status === 'queued'
        ? 'queued'
        : 'in progress'
  const folder = folderName(run.dir)
  const targetParts = [folder]
  if (run.cardId) {
    targetParts.push(
      opts.cardTitle ? `Card: ${opts.cardTitle} (${run.cardId})` : `Card: ${run.cardId}`
    )
  }

  const lines: string[] = [
    `Checks: ${statusLabel} (${elapsed}, ${triggerLabel(run.trigger)})`,
    `Target: ${targetParts.join(' · ')}`
  ]
  if (run.sharedCheckout) lines.push(`Note: ${SHARED_CHECKOUT_LABEL}`)
  if (run.status === 'cancelled' && run.cancelReason) {
    lines.push(`Cancel reason: ${run.cancelReason}`)
  }

  const detail = opts.detail && opts.detail.run.id === run.id ? opts.detail : null
  if (detail && detail.run.results.length > 0) {
    lines.push('')
    for (const r of detail.run.results) {
      lines.push(formatResultHeadline(r))
      lines.push(...formatResultFailureLines(r, detail.tails[r.name]))
    }
  } else if (run.checks.length > 0) {
    lines.push('')
    for (const c of run.checks) {
      lines.push(formatSummaryCheckHeadline(c))
    }
  }

  return lines.join('\n')
}

/** Build a pinnable context card for a check run. */
export function buildCheckRunContextCard(
  run: CheckRunSummary,
  opts: CheckRunContextOptions = {}
): ContextCard {
  const primaryTitle = opts.cardTitle || run.cardId || folderName(run.dir)
  const statusLabel = RUN_STATUS_META[run.status].label
  const elapsed =
    run.finishedAt !== undefined ? formatDuration(run.finishedAt - run.startedAt) : null
  const inFlight = run.status === 'running' || run.status === 'queued'
  const settled = run.checks.filter((c) => c.status !== 'pending' && c.status !== 'running').length

  const summaryParts = [statusLabel]
  if (inFlight) {
    summaryParts.push(`${settled}/${run.checks.length} checks`)
  } else {
    summaryParts.push(passFailSummary(run.checks))
    if (elapsed) summaryParts.push(elapsed)
  }

  const hasDetail = !!(opts.detail && opts.detail.run.id === run.id)

  return {
    id: `check-run-${run.id}-${run.status}`,
    type: 'check-run',
    title: `${primaryTitle} (${statusLabel.toLowerCase()})`,
    summary: summaryParts.join(' · '),
    content: formatCheckRunContext(run, opts),
    source: {
      panelId: opts.panelId ?? 'checks',
      metadata: {
        runId: run.id,
        pmRoot: run.pmRoot,
        dir: run.dir,
        cardId: run.cardId,
        cardTitle: opts.cardTitle ?? null,
        status: run.status,
        needsDetail: !hasDetail
      }
    },
    pinned: true,
    createdAt: Date.now()
  }
}

/** Load a check run onto a drag so it can be dropped into chat as a context card. */
export function setCheckRunDragData(
  event: DragEvent,
  run: CheckRunSummary,
  opts: CheckRunContextOptions = {}
): void {
  if (!event.dataTransfer) return
  const card = buildCheckRunContextCard(run, opts)
  event.dataTransfer.setData(CONTEXT_CARD_MIME, JSON.stringify(card))
  event.dataTransfer.setData('text/plain', String(card.content))
  event.dataTransfer.effectAllowed = 'copy'
}
