// =============================================================================
// Check run digest (WS43-7, spec-spec-to-ship §v1 F Parsers, K25, K46)
// =============================================================================
// The short text the model sees instead of raw output: one line per check,
// then the failures of the failed ones, about 40 lines in all. Pure.
// =============================================================================

import {
  isFailedResult,
  SHARED_CHECKOUT_LABEL,
  type CheckResult,
  type CheckRun
} from '../../../shared/checks'
import { formatFailure } from './parsers'

export const DIGEST_MAX_LINES = 40
const LINE_MAX_CHARS = 200

function clip(line: string): string {
  return line.length > LINE_MAX_CHARS ? `${line.slice(0, LINE_MAX_CHARS - 1)}…` : line
}

function seconds(ms: number | undefined): string {
  return ms === undefined ? '' : `${(ms / 1000).toFixed(1)}s`
}

const MARK: Record<CheckResult['status'], string> = {
  passed: '✓',
  failed: '✗',
  'timed-out': '✗',
  error: '✗',
  cancelled: '–',
  skipped: '–',
  pending: '–',
  running: '…'
}

function headline(r: CheckResult): string {
  const facts: string[] = []
  if (r.status === 'failed') {
    facts.push(r.failureCount > 0 ? `${r.failureCount} failing` : `exit ${r.exitCode ?? '?'}`)
  } else if (r.status !== 'passed') {
    facts.push(r.status)
  }
  if (r.durationMs !== undefined) facts.push(seconds(r.durationMs))
  if (r.note) facts.push(r.note)
  return clip(`${MARK[r.status]} ${r.name}${facts.length ? ` (${facts.join(', ')})` : ''}`)
}

/** The detail lines a failed check could show, best first. */
function detail(r: CheckResult): string[] {
  if (r.failures.length > 0) return r.failures.map((f) => clip(`  ${formatFailure(f)}`))
  return (r.summary ?? []).map((l) => clip(`  ${l}`))
}

/**
 * Build the digest. The header and one line per check always show; the rest
 * of the budget is shared out across failed checks in order, each keeping at
 * least one line, with a "… N more" line where a list is cut.
 */
export function buildDigest(run: CheckRun, maxLines = DIGEST_MAX_LINES): string {
  const failed = run.results.filter(isFailedResult)
  const verdict =
    run.status === 'passed'
      ? 'passed'
      : run.status === 'cancelled'
        ? 'cancelled'
        : run.status === 'queued'
          ? 'queued'
          : `failed: ${failed.length} of ${run.results.length}`
  const header = [`Checks ${verdict} (${run.stage}, ${seconds(run.durationMs) || 'running'}).`]
  if (run.sharedCheckout) header.push(`Note: this run ${SHARED_CHECKOUT_LABEL}.`)

  const details = new Map(failed.map((r) => [r, detail(r)]))
  let budget = maxLines - header.length - run.results.length
  // Share the budget fairly: a check takes no more than its slice, and what
  // a short list leaves over goes to the ones after it.
  const shown = new Map<CheckResult, string[]>()
  failed.forEach((r, i) => {
    const lines = details.get(r) ?? []
    const slice = Math.max(1, Math.floor(budget / (failed.length - i)))
    if (lines.length <= slice) {
      shown.set(r, lines)
      budget -= lines.length
      return
    }
    const keep = Math.max(0, slice - 1)
    const more = r.failureCount > 0 ? r.failureCount - keep : lines.length - keep
    shown.set(r, [...lines.slice(0, keep), `  … and ${more} more`])
    budget -= keep + 1
  })

  const body = run.results.flatMap((r) => [headline(r), ...(shown.get(r) ?? [])])
  return [...header, ...body].slice(0, maxLines).join('\n')
}
